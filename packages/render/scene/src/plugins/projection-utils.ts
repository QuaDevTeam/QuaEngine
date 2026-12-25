import type { SceneHostInputEvent } from '@quajs/scene-host'
import type { SceneRendererPluginContext } from '../types'
import { clientPointToStageLogical, LogicToRenderEvents } from '@quajs/render-core'

export const INTERACTIVE_CONTROL_METADATA_KEYS = [
  'choiceId',
  'settingsScope',
  'backlogEntryId',
  'galleryEntryId',
  'achievementId',
  'elementId',
  'uiAction',
  'settingsAction',
  'settingsPathKey',
  'backlogAction',
  'galleryAction',
  'achievementAction',
] as const
export function syncProjectionLayer(
  context: SceneRendererPluginContext,
  options: {
    pluginName: string
    projectionKey: string
    layerId: string
    layerKind: string
    order: number
    itemKey?: string
    itemKind?: string
    itemLabel?: (item: Record<string, unknown>, index: number) => string
    itemMetadata?: (item: Record<string, unknown>, index: number) => Record<string, unknown>
  },
): void {
  const sync = () => {
    const projection = readPluginProjection(context, options.projectionKey)
    const layer = context.scene.getLayerNode(options.layerId, options.layerKind, options.order)
    context.scene.host.nodes.clearChildren(layer)
    context.scene.host.nodes.setNodeMetadata?.(layer, {
      plugin: options.projectionKey,
      projection,
    })
    const items = options.itemKey ? arrayRecords(projection?.[options.itemKey]) : []
    const safeArea = context.scene.getStageLayout().safeArea
    items.forEach((item, index) => {
      const node = context.scene.host.nodes.createNode(options.itemKind || `${options.projectionKey}-item`, {
        parent: layer,
        name: String(item.id || item.achievementId || item.entryId || item.scope || index),
      })
      context.scene.host.nodes.setNodeText(node, options.itemLabel?.(item, index) || defaultItemLabel(item, index), { fontSize: 24 })
      context.scene.host.nodes.setNodeTransform(node, {
        x: safeArea.x,
        y: safeArea.y + index * 56,
        width: safeArea.width,
        height: 48,
        zIndex: index,
      })
      context.scene.host.nodes.setNodeMetadata?.(node, {
        plugin: options.projectionKey,
        item,
        ...(options.itemMetadata?.(item, index) || {}),
      })
    })
  }
  context.addDisposer(context.onLogicToRender(LogicToRenderEvents.VIEW_UPDATE, sync))
  sync()
}

export function bindProjectionIntent(
  context: SceneRendererPluginContext,
  options: {
    pluginKey: string
    metadataKey: string
    eventType: string
    payload: (metadata: Record<string, unknown>) => Record<string, unknown> | undefined
  },
): void {
  context.addDisposer(context.scene.host.input.onInput(async (event) => {
    const metadata = resolveInputMetadata(context, event, options.metadataKey)
    if (!metadata || metadata.plugin !== options.pluginKey)
      return
    const payload = options.payload(metadata)
    if (payload) {
      await context.getPipeline().emit(options.eventType, payload)
    }
  }))
}

export function readPluginProjection(context: SceneRendererPluginContext, key: string): Record<string, unknown> | undefined {
  const value = context.getViewState().plugins[key]
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

export function arrayRecords(value: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(value)) {
    return value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
  }
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>)
      .filter((entry): entry is [string, Record<string, unknown>] => Boolean(entry[1]) && typeof entry[1] === 'object' && !Array.isArray(entry[1]))
      .map(([key, item]) => ({ scope: key, ...item }))
  }
  return []
}

export function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/** Only the primary button and a finger activate what they press. */
export function isPrimaryPress({ kind, metadata, phase }: SceneHostInputEvent): boolean {
  return kind === 'pointer' && phase === 'down' && !Number(metadata?.button)
}

export function resolveInputMetadata(
  context: SceneRendererPluginContext,
  event: SceneHostInputEvent,
  metadataKey: string,
): Record<string, unknown> | undefined {
  if (!isPrimaryPress(event))
    return undefined
  if (event.targetNode) {
    const metadata = context.scene.host.nodes.getNodeMetadata?.(event.targetNode)
    if (metadata?.[metadataKey] !== undefined)
      return metadata
  }
  const point = clientPointToStageLogical(context.scene.getStageLayout(), {
    clientX: event.x ?? 0,
    clientY: event.y ?? 0,
  })
  if (!point.insideStage)
    return undefined
  const metadata = context.scene.host.nodes.hitTest?.(context.scene.getRootNode(), point, { metadataKeys: INTERACTIVE_CONTROL_METADATA_KEYS })?.metadata
  return metadata?.[metadataKey] !== undefined ? metadata : undefined
}

export function resolveInputMetadataAny(
  context: SceneRendererPluginContext,
  event: SceneHostInputEvent,
  metadataKeys: readonly string[],
): Record<string, unknown> | undefined {
  if (!isPrimaryPress(event))
    return undefined
  if (hasAnyMetadataKey(event.metadata, metadataKeys))
    return event.metadata
  if (event.targetNode) {
    const metadata = context.scene.host.nodes.getNodeMetadata?.(event.targetNode)
    if (hasAnyMetadataKey(metadata, metadataKeys))
      return metadata
  }
  const point = clientPointToStageLogical(context.scene.getStageLayout(), {
    clientX: event.x ?? 0,
    clientY: event.y ?? 0,
  })
  if (!point.insideStage)
    return undefined
  const metadata = context.scene.host.nodes.hitTest?.(context.scene.getRootNode(), point, { metadataKeys: INTERACTIVE_CONTROL_METADATA_KEYS })?.metadata
  return hasAnyMetadataKey(metadata, metadataKeys) ? metadata : undefined
}

function hasAnyMetadataKey(metadata: Record<string, unknown> | undefined, keys: readonly string[]): metadata is Record<string, unknown> {
  return Boolean(metadata && keys.some(key => metadata[key] !== undefined))
}

function defaultItemLabel(item: Record<string, unknown>, index: number): string {
  return stringValue(item.title)
    || stringValue(item.label)
    || stringValue(item.text)
    || stringValue(item.id)
    || String(index + 1)
}
