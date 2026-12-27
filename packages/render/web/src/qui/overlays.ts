import type { QuaAssets } from '@quajs/assets'
import type { Pipeline } from '@quajs/pipeline'
import type { NativeUiSurfaceEmbedProjection, NativeUiSurfaceNodeProjection } from '@quajs/quaui/runtime'
import type { DomEmbedBinding, DomEmbedMountContext } from '@quajs/quaui/web'
import type { QuaViewProjection, UiFeatureSurfaceEntry, UiFeatureSurfaceOverlay } from '@quajs/render-core'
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
  const surfaces = new Map<string, { host: HTMLElement, surfaceKey: string, renderer: ReturnType<typeof createQuiWebSurface> }>()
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
      const seen = new Set<string>()
      for (const overlay of overlays) {
        if (overlay.visible === false || !view.ui.visible || !overlay.surface.root)
          continue
        seen.add(overlay.elementId)
        let surface = surfaces.get(overlay.elementId)
        if (surface && surface.surfaceKey !== overlay.surface.key) {
          surface.renderer.dispose()
          surface.host.remove()
          surfaces.delete(overlay.elementId)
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
          surface = { host: container, surfaceKey: overlay.surface.key, renderer }
          surfaces.set(overlay.elementId, surface)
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
        if (!seen.has(id)) {
          surface.renderer.dispose()
          surface.host.remove()
          surfaces.delete(id)
        }
      }
    },
    dispose() {
      unregisterGamepadHost()
      for (const surface of surfaces.values()) {
        surface.renderer.dispose()
        surface.host.remove()
      }
      surfaces.clear()
    },
  }
}
