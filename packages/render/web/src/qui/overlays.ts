import type { QuaAssets } from '@quajs/assets'
import type { Pipeline } from '@quajs/pipeline'
import type { NativeUiSurfaceEmbedProjection, NativeUiSurfaceNodeProjection } from '@quajs/quaui/runtime'
import type { DomEmbedBinding, DomEmbedMountContext } from '@quajs/quaui/web'
import type { QuaViewProjection, UiFeatureSurfaceEntry, UiFeatureSurfaceOverlay } from '@quajs/render-core'
import { PageTransition } from '@quajs/quaui/runtime'
import { createDomPointer } from '@quajs/quaui/web'
import { createUiFeatureSurfaceOverlays, matchesQuiSurfaceKey, resolveUiOverlayStackPlacement, viewAllowsHudChrome } from '@quajs/render-core'
import { registerQuiGamepadHost } from './gamepad'
import { createQuiWebSurface } from './surface'

export interface QuiWebOverlayHostOptions {
  container: HTMLElement
  windowId?: string
  pipeline: Pipeline
  assets?: QuaAssets
  /** Explicit opt-in for static surface keys. Unregistered static keys are left to other renderer plugins. */
  surfaceKeys?: readonly string[]
  /** Optional prefix opt-ins (e.g. `['custom/']`). */
  surfaceKeyPrefixes?: readonly string[]
  /** Allow dynamic QPK runtime surfaces (`runtime/<packageId>/<surfaceId>`). Defaults to `true`. */
  allowRuntimeSurfaces?: boolean
  features?: readonly UiFeatureSurfaceEntry[]
  embeds?: Readonly<Record<string, DomEmbedBinding>>
  resolveEmbed?: (embed: Readonly<NativeUiSurfaceEmbedProjection>, context: DomEmbedMountContext) => DomEmbedBinding | undefined
}

/** Framework-neutral lifecycle, asset leases and stack placement for QUI overlays. */
export function createQuiWebOverlayHost(options: QuiWebOverlayHostOptions) {
  const unregisterGamepadHost = registerQuiGamepadHost(options.pipeline, options.container)
  interface MountedSurface {
    host: HTMLElement
    surfaceKey: string
    renderer: ReturnType<typeof createQuiWebSurface>
    duration: number
    fade?: PageTransition
    exiting?: boolean
  }
  const surfaces = new Map<string, MountedSurface>()
  const win = options.container.ownerDocument.defaultView
  let frame: number | undefined
  let initialized = false
  function remove(id: string, surface: MountedSurface) {
    surface.renderer.dispose()
    surface.host.remove()
    surfaces.delete(id)
  }
  function paintPages(now: number) {
    let pending = false
    for (const [id, surface] of surfaces) {
      if (!surface.fade)
        continue
      if (!surface.fade.done(now)) {
        surface.renderer.setPageOpacity(surface.fade.opacity(now))
        pending = true
      }
      else if (surface.exiting) {
        remove(id, surface)
      }
      else {
        surface.fade = undefined
        surface.renderer.setPageOpacity(1)
      }
    }
    if (pending && frame === undefined && win) {
      frame = win.requestAnimationFrame((time) => {
        frame = undefined
        paintPages(time)
      })
    }
  }
  const pointer = createDomPointer()
  const embedOverrides = new Map<string, DomEmbedBinding | undefined>()
  const dynamicSurfaceKeys = new Set<string>(options.surfaceKeys || [])
  let clearedAllEmbeds = false
  return {
    registerSurfaceKey(key: string) {
      if (key)
        dynamicSurfaceKeys.add(key)
    },
    unregisterSurfaceKey(key: string) {
      dynamicSurfaceKeys.delete(key)
    },
    setEmbed(key: string, binding: DomEmbedBinding | undefined) {
      embedOverrides.set(key, binding)
      for (const surface of surfaces.values())
        surface.renderer.setEmbed(key, binding)
    },
    clearEmbeds() {
      clearedAllEmbeds = true
      embedOverrides.clear()
      for (const surface of surfaces.values())
        surface.renderer.clearEmbeds()
    },
    update(view: Readonly<QuaViewProjection>) {
      const effectiveKeys = Array.from(dynamicSurfaceKeys)
      const overlays: UiFeatureSurfaceOverlay[] = [
        ...Object.entries(view.ui.overlays || {}).flatMap(([elementId, overlay]) =>
          overlay.surface && matchesQuiSurfaceKey(overlay.surface.key, {
            surfaceKeys: effectiveKeys.length > 0 ? effectiveKeys : options.surfaceKeys,
            surfaceKeyPrefixes: options.surfaceKeyPrefixes,
            allowRuntimeSurfaces: options.allowRuntimeSurfaces,
            contentPackageId: typeof overlay.contentPackageId === 'string' ? overlay.contentPackageId : undefined,
          })
            ? [{ ...overlay, renderMode: 'render-only' as const, elementId, surface: overlay.surface }]
            : []),
        ...createUiFeatureSurfaceOverlays(view as unknown as Record<string, unknown>, options.features),
      ]
      const now = win?.performance.now() ?? 0
      const loading = overlays.some(o => o.elementId === 'asset-loading' && o.visible !== false)
      const animate = initialized && view.ui.visible && !loading && Boolean(win?.requestAnimationFrame)
        && !win?.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      const seen = new Set<string>()
      for (const overlay of overlays) {
        if (overlay.visible === false || !view.ui.visible || !overlay.surface.root)
          continue
        const page = overlay.surface.pageTransition
        const id = JSON.stringify([overlay.elementId, page?.key])
        const duration = page && Number.isFinite(page.durationMs) ? Math.max(0, page.durationMs) : 0
        seen.add(id)
        let surface = surfaces.get(id)
        if (surface && surface.surfaceKey !== overlay.surface.key) {
          remove(id, surface)
          surface = undefined
        }
        if (!surface) {
          const container = options.container.ownerDocument.createElement('div')
          container.style.cssText = 'position:absolute;inset:0;pointer-events:none;'
          container.dataset.quiSurface = overlay.elementId
          container.dataset.quaSurfaceKey = overlay.surface.key
          if (typeof overlay.contentPackageId === 'string') {
            container.dataset.quaPackageId = overlay.contentPackageId
          }
          options.container.append(container)
          const renderer = createQuiWebSurface({
            ...options,
            pointer,
            embeds: clearedAllEmbeds ? undefined : options.embeds,
            container,
            elementId: overlay.elementId,
            surfaceKey: overlay.surface.key,
          })
          for (const [key, binding] of embedOverrides)
            renderer.setEmbed(key, binding)
          surface = { host: container, surfaceKey: overlay.surface.key, renderer, duration }
          if (animate && duration)
            surface.fade = PageTransition.enter(now, duration)
          surfaces.set(id, surface)
        }
        else if (surface.exiting) {
          surface.exiting = false
          surface.fade = surface.fade?.reverse(now, duration)
          surface.host.inert = false
          surface.host.removeAttribute('aria-hidden')
          surface.host.dataset.quiSurface = overlay.elementId
          options.container.append(surface.host)
        }
        surface.duration = duration
        if (!animate || !duration) {
          surface.fade = undefined
          surface.renderer.setPageOpacity(1)
        }
        const anchor = overlay.surface.safeAreaAnchor
        if (anchor && anchor.length === 2 && anchor.every(Number.isFinite)) {
          const displacement = (axis: string, extent: string, factor: number) =>
            `calc((var(--qua-layout-safe-${axis}, 0) - var(--qua-layout-aspect-safe-${axis}, 0) + (var(--qua-layout-safe-${extent}, 0) - var(--qua-layout-aspect-safe-${extent}, 0)) * ${Math.max(0, Math.min(1, factor))}) * 1px)`
          surface.host.style.translate = `${displacement('x', 'width', anchor[0])} ${displacement('y', 'height', anchor[1])}`
        }
        else {
          surface.host.style.translate = ''
        }
        const placement = resolveUiOverlayStackPlacement({ overlayStack: overlay.overlayStack, stackPriority: overlay.stackPriority, zIndex: overlay.zIndex })
        surface.host.style.zIndex = String(placement.stackPriority * 10000 + placement.zIndex)
        surface.host.toggleAttribute('data-qui-gamepad-modal', overlay.interactive === true || !viewAllowsHudChrome(view))
        surface.renderer.update(overlay.surface.root as NativeUiSurfaceNodeProjection)
      }
      for (const [id, surface] of surfaces) {
        if (seen.has(id))
          continue
        if (!animate || !surface.duration || surface.host.dataset.quaPackageId) {
          remove(id, surface)
        }
        else if (!surface.exiting) {
          // Keep the page's image leases and paint while excluding it from
          // pointer, keyboard, assistive technology and gamepad routing.
          surface.host.inert = true
          surface.host.setAttribute('aria-hidden', 'true')
          delete surface.host.dataset.quiSurface
          surface.exiting = true
          surface.fade = surface.fade?.reverse(now) ?? PageTransition.exit(now, surface.duration)
        }
      }
      initialized = view.ui.visible && !loading
      paintPages(now)
    },
    dispose() {
      if (frame !== undefined)
        win?.cancelAnimationFrame(frame)
      unregisterGamepadHost()
      for (const surface of surfaces.values()) {
        surface.renderer.dispose()
        surface.host.remove()
      }
      surfaces.clear()
    },
  }
}
