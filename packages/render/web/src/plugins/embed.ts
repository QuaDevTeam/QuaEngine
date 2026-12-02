import type { NativeUiSurfaceEmbedProjection } from '@quajs/quaui/runtime'
import type {
  DomEmbedBinding,
  DomEmbedHandle,
  DomEmbedMountContext,
  DomEmbedTarget,
} from '@quajs/quaui/web'
import type { QuaViewProjection, ViewCharacterProjection } from '@quajs/render-core'
import type { QuaWebRendererPluginContext } from '../controller'
import type { QuaWebDomLayerContext, QuaWebDomRendererPlugin } from './core'
import { resolveStageLayout } from '../layout'
import { registerWebCharacterVisualRenderer } from './character'
import { defineWebRendererPlugin } from './core'
import {
  applyDynamicCharacterContainerStyles,
  applyDynamicStageInstanceStyles,
} from './dynamic-2d-helpers'

export type EmbedStagePlane = 'scene' | 'subject' | 'stage' | 'safe' | 'overlay' | 'screen'

export interface EmbedStageLayerItem {
  id: string
  type?: string
  src?: string
  plane?: EmbedStagePlane
  visible?: boolean
  x?: number
  y?: number
  xPercent?: number
  yPercent?: number
  width?: number
  height?: number
  anchorX?: number
  anchorY?: number
  scale?: number
  scaleX?: number
  scaleY?: number
  rotation?: number
  opacity?: number
  zIndex?: number
  props?: Record<string, unknown>
  contentPackageId?: string
  requiredRuntimePackages?: readonly string[]
}

export interface CharacterEmbedMetadata {
  type?: string
  src?: string
  width?: number
  height?: number
  scale?: number
  scaleX?: number
  scaleY?: number
  offsetX?: number
  offsetY?: number
  anchorX?: number
  anchorY?: number
  flipX?: boolean
  flipY?: boolean
  props?: Record<string, unknown>
  contentPackageId?: string
  requiredRuntimePackages?: readonly string[]
}

export interface EmbedWebRendererPluginOptions {
  embeds?: Readonly<Record<string, DomEmbedBinding>>
  resolveEmbed?: (embed: Readonly<NativeUiSurfaceEmbedProjection>, context: DomEmbedMountContext) => DomEmbedBinding | undefined
  defaultSize?: { width: number, height: number }
  defaultCharacterSize?: { width: number, height: number }
}

export interface EmbedWebRendererPlugin extends QuaWebDomRendererPlugin {
  setEmbed: (key: string, binding: DomEmbedBinding | undefined) => void
  clearEmbeds: () => void
}

const DEFAULT_SIZE = { width: 512, height: 512 }

interface MountedEmbedRecord {
  binding: DomEmbedBinding
  key: string
  wrapper: HTMLElement
  element?: DomEmbedTarget
  handle?: DomEmbedHandle
}

interface ActiveEmbedTargetRecord {
  key: string
  doc: Document
  targetId: string
  embed: NativeUiSurfaceEmbedProjection
  provenance: DomEmbedMountContext['provenance']
  width: number
  height: number
  x: number
  y: number
  visible: boolean
  wrapperClass: string
  styleWrapper: (wrapper: HTMLElement) => void
  warnTarget: string
  wrapper: HTMLElement
}

const PLANES: ReadonlyArray<{ plane: EmbedStagePlane, id: string, order: number }> = [
  { plane: 'scene', id: 'embed-scene', order: 17 },
  { plane: 'subject', id: 'embed-subject', order: 27 },
  { plane: 'stage', id: 'embed-stage', order: 34 },
  { plane: 'safe', id: 'embed-safe', order: 45 },
  { plane: 'overlay', id: 'embed-overlay', order: 75 },
  { plane: 'screen', id: 'embed-screen', order: 95 },
]

function isDomEmbedTarget(value: unknown): value is DomEmbedTarget {
  return typeof value === 'object' && value !== null && 'nodeType' in value && (value as { nodeType?: unknown }).nodeType === 1 && 'style' in value
}

function applyEmbedElementFill(target: DomEmbedTarget): void {
  target.style.width = '100%'
  target.style.height = '100%'
  target.style.display = 'block'
}

/** Render plugin-published `view.plugins.embedLayers` and `character.metadata.embed` using arbitrary DOM elements or handlers. */
export function createEmbedWebRendererPlugin(options: EmbedWebRendererPluginOptions = {}): EmbedWebRendererPlugin {
  const mounted = new Map<string, MountedEmbedRecord>()
  const activeTargets = new Map<string, ActiveEmbedTargetRecord>()
  const embedBindings = new Map<string, DomEmbedBinding>(Object.entries(options.embeds ?? {}))
  const warnedMissing = new Set<string>()
  let unregisterCharacterVisual: (() => void) | undefined

  const disposeMount = (key: string) => {
    const existing = mounted.get(key)
    if (!existing)
      return
    mounted.delete(key)
    try {
      existing.handle?.dispose?.()
    }
    finally {
      if (existing.element && existing.element.parentElement === existing.wrapper)
        existing.element.remove()
    }
  }

  const disposeKey = (key: string) => {
    disposeMount(key)
    const active = activeTargets.get(key)
    if (active) {
      activeTargets.delete(key)
      active.wrapper.remove()
    }
  }

  const disposeKeysMatching = (predicate: (key: string) => boolean) => {
    for (const key of new Set([...mounted.keys(), ...activeTargets.keys()])) {
      if (predicate(key))
        disposeKey(key)
    }
  }

  const resolveBinding = (
    id: string,
    embed: Readonly<NativeUiSurfaceEmbedProjection>,
    context: DomEmbedMountContext,
  ): DomEmbedBinding | undefined => {
    return (embed.src ? embedBindings.get(embed.src) : undefined)
      ?? embedBindings.get(id)
      ?? (embed.type ? embedBindings.get(embed.type) : undefined)
      ?? options.resolveEmbed?.(embed, context)
  }

  const syncTarget = (
    doc: Document,
    key: string,
    targetId: string,
    embed: NativeUiSurfaceEmbedProjection,
    provenance: DomEmbedMountContext['provenance'],
    width: number,
    height: number,
    x: number,
    y: number,
    visible: boolean,
    wrapperClass: string,
    styleWrapper: (wrapper: HTMLElement) => void,
    warnTarget: string,
  ): HTMLElement => {
    const mountCtx: DomEmbedMountContext = {
      node: {
        id: targetId,
        kind: 'Embed',
        visible,
        bounds: { x, y, width, height },
        embed,
        ...(provenance ? { provenance } : {}),
      },
      provenance,
      contentBounds: { x: 0, y: 0, width, height },
    }
    const binding = resolveBinding(targetId, embed, mountCtx)
    const mountSig = `${embed.type ?? ''}\0${embed.src ?? ''}`
    const existing = mounted.get(key)
    if (existing && binding && existing.binding === binding && existing.key === mountSig) {
      activeTargets.set(key, { key, doc, targetId, embed, provenance, width, height, x, y, visible, wrapperClass, styleWrapper, warnTarget, wrapper: existing.wrapper })
      styleWrapper(existing.wrapper)
      if (existing.element) {
        if (existing.element.parentElement !== existing.wrapper)
          existing.wrapper.append(existing.element)
        applyEmbedElementFill(existing.element)
      }
      existing.handle?.update?.(embed, mountCtx)
      return existing.wrapper
    }

    const wrapper = activeTargets.get(key)?.wrapper ?? existing?.wrapper ?? doc.createElement('div')
    disposeMount(key)
    activeTargets.set(key, { key, doc, targetId, embed, provenance, width, height, x, y, visible, wrapperClass, styleWrapper, warnTarget, wrapper })
    wrapper.className = wrapperClass
    if (embed.type)
      wrapper.dataset.quaEmbedType = embed.type
    else
      delete wrapper.dataset.quaEmbedType
    if (embed.src)
      wrapper.dataset.quaEmbedSrc = embed.src
    else
      delete wrapper.dataset.quaEmbedSrc
    styleWrapper(wrapper)

    if (!binding) {
      if (!warnedMissing.has(warnTarget)) {
        warnedMissing.add(warnTarget)
        console.warn(`[quajs:renderer-web/embed] No embed target registered for ${warnTarget}.`)
      }
      return wrapper
    }

    const record: MountedEmbedRecord = {
      binding,
      key: mountSig,
      wrapper,
    }
    try {
      if (isDomEmbedTarget(binding)) {
        applyEmbedElementFill(binding)
        wrapper.append(binding)
        record.element = binding
      }
      else if (typeof binding === 'function') {
        const result = binding(wrapper, embed, mountCtx)
        if (isDomEmbedTarget(result)) {
          applyEmbedElementFill(result)
          if (result.parentElement !== wrapper)
            wrapper.append(result)
          record.element = result
        }
        else if (typeof result === 'function') {
          record.handle = { dispose: result }
        }
        else if (result && typeof result === 'object') {
          record.handle = result
          if (result.element && isDomEmbedTarget(result.element)) {
            applyEmbedElementFill(result.element)
            if (result.element.parentElement !== wrapper)
              wrapper.append(result.element)
            record.element = result.element
          }
        }
      }
      else if (typeof binding === 'object') {
        record.handle = binding
        if (binding.element && isDomEmbedTarget(binding.element)) {
          applyEmbedElementFill(binding.element)
          if (binding.element.parentElement !== wrapper)
            wrapper.append(binding.element)
          record.element = binding.element
        }
        binding.update?.(embed, mountCtx)
      }
      mounted.set(key, record)
    }
    catch (error) {
      try {
        record.handle?.dispose?.()
      }
      finally {
        if (record.element && record.element.parentElement === wrapper)
          record.element.remove()
      }
      throw error
    }
    return wrapper
  }

  const syncStageItem = (
    context: QuaWebDomLayerContext,
    plane: EmbedStagePlane,
    item: EmbedStageLayerItem,
    logicalWidth: number,
    logicalHeight: number,
    layer: HTMLElement,
  ) => {
    const key = `stage:${plane}:${item.id}`
    const width = item.width ?? options.defaultSize?.width ?? DEFAULT_SIZE.width
    const height = item.height ?? options.defaultSize?.height ?? DEFAULT_SIZE.height
    const embed: NativeUiSurfaceEmbedProjection = {
      ...(item.type ? { type: item.type } : {}),
      ...(item.src ? { src: item.src } : {}),
      ...(item.props ? { props: item.props } : {}),
    }
    const provenance = item.contentPackageId || item.requiredRuntimePackages?.length
      ? {
          ...(item.contentPackageId ? { contentPackageId: item.contentPackageId } : {}),
          ...(item.requiredRuntimePackages?.length ? { requiredRuntimePackages: item.requiredRuntimePackages } : {}),
        }
      : undefined

    const wrapper = syncTarget(
      context.document,
      key,
      item.id,
      embed,
      provenance,
      width,
      height,
      item.x ?? 0,
      item.y ?? 0,
      item.visible !== false,
      'qua-embed-stage-layer',
      (el) => {
        el.dataset.quaEmbedLayerId = item.id
        applyDynamicStageInstanceStyles(el, item, logicalWidth, logicalHeight, width, height)
      },
      `stage embed "${item.id}" (type=${item.type || '-'}, src=${item.src || '-'})`,
    )
    if (wrapper.parentElement !== layer)
      layer.append(wrapper)
  }

  const renderPlane = (context: QuaWebDomLayerContext, plane: EmbedStagePlane, previous?: Node): Node | undefined => {
    const items = readEmbedLayerItems(context.view).filter(item => (item.plane ?? 'stage') === plane && item.visible !== false)
    const planePrefix = `stage:${plane}:`
    if (items.length === 0) {
      disposeKeysMatching(key => key.startsWith(planePrefix))
      return undefined
    }
    const layer = previous instanceof HTMLElement && previous.dataset.quaEmbedPlane === plane
      ? previous
      : context.document.createElement('div')
    layer.className = `qua-embed-layer qua-embed-layer--${plane}`
    layer.dataset.quaEmbedPlane = plane
    layer.style.position = 'absolute'
    layer.style.inset = '0'
    layer.style.pointerEvents = 'none'

    const layout = resolveStageLayout(context.view.layout)
    const activeKeys = new Set<string>()
    for (const item of items) {
      const key = `${planePrefix}${item.id}`
      activeKeys.add(key)
      syncStageItem(context, plane, item, layout.logicalWidth, layout.logicalHeight, layer)
    }
    disposeKeysMatching(key => key.startsWith(planePrefix) && !activeKeys.has(key))
    return layer
  }

  const renderCharacterVisual = (
    context: { document: Document, view: Readonly<QuaViewProjection> },
    character: Readonly<ViewCharacterProjection>,
  ): HTMLElement | null | undefined => {
    const meta = resolveCharacterEmbedMetadata(character)
    if (!meta)
      return undefined
    const width = meta.width ?? options.defaultCharacterSize?.width ?? DEFAULT_SIZE.width
    const height = meta.height ?? options.defaultCharacterSize?.height ?? DEFAULT_SIZE.height
    const embed: NativeUiSurfaceEmbedProjection = {
      ...(meta.type ? { type: meta.type } : {}),
      ...(meta.src ? { src: meta.src } : {}),
      ...(meta.props ? { props: meta.props } : {}),
    }
    const provenance = meta.contentPackageId || meta.requiredRuntimePackages?.length
      ? {
          ...(meta.contentPackageId ? { contentPackageId: meta.contentPackageId } : {}),
          ...(meta.requiredRuntimePackages?.length ? { requiredRuntimePackages: meta.requiredRuntimePackages } : {}),
        }
      : undefined
    return syncTarget(
      context.document,
      `character:${character.id}`,
      character.id,
      embed,
      provenance,
      width,
      height,
      0,
      0,
      character.visible,
      'qua-character-embed',
      (el) => {
        el.setAttribute('data-character-embed-id', character.id)
        applyDynamicCharacterContainerStyles(el, meta, width, height)
      },
      `character embed "${character.id}" (type=${meta.type || '-'}, src=${meta.src || '-'})`,
    )
  }

  const resyncActiveTargets = () => {
    warnedMissing.clear()
    for (const target of [...activeTargets.values()]) {
      syncTarget(
        target.doc,
        target.key,
        target.targetId,
        target.embed,
        target.provenance,
        target.width,
        target.height,
        target.x,
        target.y,
        target.visible,
        target.wrapperClass,
        target.styleWrapper,
        target.warnTarget,
      )
    }
  }

  const plugin = defineWebRendererPlugin({
    name: '@quajs/renderer-web/embed',
    setup(pluginContext) {
      const webContext = pluginContext as QuaWebRendererPluginContext
      unregisterCharacterVisual?.()
      unregisterCharacterVisual = registerWebCharacterVisualRenderer(webContext.getPipeline(), {
        id: 'embed',
        canRender: character => Boolean(resolveCharacterEmbedMetadata(character)),
        render: renderCharacterVisual,
        dispose: (node) => {
          const characterId = node instanceof HTMLElement ? node.getAttribute('data-character-embed-id') : undefined
          if (characterId)
            disposeKey(`character:${characterId}`)
        },
      })
    },
    destroy() {
      unregisterCharacterVisual?.()
      unregisterCharacterVisual = undefined
      disposeKeysMatching(() => true)
    },
    layers: PLANES.map(entry => ({
      id: entry.id,
      order: entry.order,
      plane: entry.plane,
      render: (context, previous) => renderPlane(context, entry.plane, previous),
      update: (context, node) => {
        renderPlane(context, entry.plane, node)
      },
      dispose: () => {
        const prefix = `stage:${entry.plane}:`
        disposeKeysMatching(key => key.startsWith(prefix))
      },
    })),
  })

  return Object.assign(plugin, {
    setEmbed(key: string, binding: DomEmbedBinding | undefined) {
      if (binding === undefined)
        embedBindings.delete(key)
      else
        embedBindings.set(key, binding)
      resyncActiveTargets()
    },
    clearEmbeds() {
      embedBindings.clear()
      resyncActiveTargets()
    },
  })
}

export const embedWebRendererPlugin = createEmbedWebRendererPlugin()

export function readEmbedLayerItems(view: Readonly<QuaViewProjection>): EmbedStageLayerItem[] {
  const raw = view.plugins?.embedLayers
  if (!raw || typeof raw !== 'object')
    return []
  if (Array.isArray(raw))
    return raw.filter(isEmbedLayerItem)
  const record = raw as { items?: unknown, layers?: unknown }
  const collection = record.items ?? record.layers ?? raw
  if (Array.isArray(collection))
    return collection.filter(isEmbedLayerItem)
  if (collection && typeof collection === 'object')
    return Object.values(collection as Record<string, unknown>).filter(isEmbedLayerItem)
  return []
}

export function resolveCharacterEmbedMetadata(
  character: Readonly<ViewCharacterProjection>,
): CharacterEmbedMetadata | undefined {
  const raw = character.metadata?.embed
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    return undefined
  const record = raw as Record<string, unknown>
  const type = typeof record.type === 'string' && record.type.trim().length > 0 ? record.type.trim() : undefined
  const src = typeof record.src === 'string' && record.src.trim().length > 0 ? record.src.trim() : undefined
  const props = typeof record.props === 'object' && record.props !== null && !Array.isArray(record.props)
    ? record.props as Record<string, unknown>
    : undefined
  return {
    ...(type ? { type } : {}),
    ...(src ? { src } : {}),
    ...(typeof record.width === 'number' && Number.isFinite(record.width) ? { width: record.width } : {}),
    ...(typeof record.height === 'number' && Number.isFinite(record.height) ? { height: record.height } : {}),
    ...(typeof record.scale === 'number' && Number.isFinite(record.scale) ? { scale: record.scale } : {}),
    ...(typeof record.scaleX === 'number' && Number.isFinite(record.scaleX) ? { scaleX: record.scaleX } : {}),
    ...(typeof record.scaleY === 'number' && Number.isFinite(record.scaleY) ? { scaleY: record.scaleY } : {}),
    ...(typeof record.offsetX === 'number' && Number.isFinite(record.offsetX) ? { offsetX: record.offsetX } : {}),
    ...(typeof record.offsetY === 'number' && Number.isFinite(record.offsetY) ? { offsetY: record.offsetY } : {}),
    ...(typeof record.anchorX === 'number' && Number.isFinite(record.anchorX) ? { anchorX: record.anchorX } : {}),
    ...(typeof record.anchorY === 'number' && Number.isFinite(record.anchorY) ? { anchorY: record.anchorY } : {}),
    ...(typeof record.flipX === 'boolean' ? { flipX: record.flipX } : {}),
    ...(typeof record.flipY === 'boolean' ? { flipY: record.flipY } : {}),
    ...(props ? { props } : {}),
    ...(typeof record.contentPackageId === 'string' ? { contentPackageId: record.contentPackageId } : {}),
    ...(Array.isArray(record.requiredRuntimePackages)
      ? { requiredRuntimePackages: record.requiredRuntimePackages.filter((item): item is string => typeof item === 'string' && item.length > 0) }
      : {}),
  }
}

function isEmbedLayerItem(value: unknown): value is EmbedStageLayerItem {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return false
  const record = value as Record<string, unknown>
  return typeof record.id === 'string' && record.id.length > 0
}
