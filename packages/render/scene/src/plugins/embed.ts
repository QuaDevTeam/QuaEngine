import type { QuaViewProjection, ViewCharacterProjection } from '@quajs/render-core'
import type { SceneHostEmbedHandle, SceneHostEmbedMountOptions, SceneHostNode } from '@quajs/scene-host'
import { RenderToLogicEvents } from '@quajs/render-core'
import { registerSceneCharacterVisualRenderer } from '../projection'
import { renderEach, throwProjectionFailures } from '../projection-failures'
import { defineSceneRendererPlugin } from './core'
import { projectSceneCharacterDynamicNodeTransform, projectSceneDynamicTransform } from './dynamic-2d-helpers'
import { createSceneProjectionTask, subscribeSceneProjection } from './projection-task'

export type EmbedSceneStagePlane = 'scene' | 'subject' | 'stage' | 'safe' | 'overlay' | 'screen'

export interface EmbedSceneStageLayerItem {
  id: string
  type?: string
  src?: string
  plane?: EmbedSceneStagePlane
  visible?: boolean
  x?: number
  y?: number
  xPercent?: number
  yPercent?: number
  width?: number
  height?: number
  scale?: number
  scaleX?: number
  scaleY?: number
  rotation?: number
  anchorX?: number
  anchorY?: number
  flipX?: boolean
  flipY?: boolean
  opacity?: number
  zIndex?: number
  props?: Record<string, unknown>
  contentPackageId?: string
  requiredRuntimePackages?: readonly string[]
}

export interface CharacterSceneEmbedMetadata {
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

export interface EmbedSceneRendererPluginOptions {
  defaultSize?: { width: number, height: number }
  defaultCharacterSize?: { width: number, height: number }
}

interface MountedEmbedRecord {
  node: SceneHostNode
  /** The character node it was added to. */
  parent?: SceneHostNode
  plane?: EmbedSceneStagePlane
  type?: string
  src?: string
  handle?: SceneHostEmbedHandle
  disposeEvent?: () => void
}

const PLANE_LAYERS: ReadonlyArray<{ plane: EmbedSceneStagePlane, id: string, kind: string, order: number }> = [
  { plane: 'scene', id: 'embed-scene', kind: 'embed-scene-layer', order: 17 },
  { plane: 'subject', id: 'embed-subject', kind: 'embed-subject-layer', order: 27 },
  { plane: 'stage', id: 'embed-stage', kind: 'embed-stage-layer', order: 34 },
  { plane: 'safe', id: 'embed-safe', kind: 'embed-safe-layer', order: 45 },
  { plane: 'overlay', id: 'embed-overlay', kind: 'embed-overlay-layer', order: 75 },
  { plane: 'screen', id: 'embed-screen', kind: 'embed-screen-layer', order: 95 },
]

export function createEmbedSceneRendererPlugin(options: EmbedSceneRendererPluginOptions = {}) {
  return defineSceneRendererPlugin({
    name: '@quajs/renderer-scene/embed',
    setup(context) {
      const stageRecords = new Map<string, MountedEmbedRecord>()
      const characterRecords = new Map<string, MountedEmbedRecord>()
      const warnedTargets = new Set<string>()
      let disposed = false

      const disposeRecord = async (record: MountedEmbedRecord, destroyNode: boolean) => {
        record.disposeEvent?.()
        try {
          await record.handle?.dispose()
        }
        finally {
          if (destroyNode)
            context.scene.host.nodes.destroyNode(record.node)
        }
      }

      const mountOrUpdate = async (
        scene: typeof context.scene,
        records: Map<string, MountedEmbedRecord>,
        recordKey: string,
        node: SceneHostNode,
        plane: EmbedSceneStagePlane | undefined,
        mountOptions: SceneHostEmbedMountOptions,
        destroyOnReplace: boolean,
        warnTarget: string,
        parent?: SceneHostNode,
      ) => {
        const existing = records.get(recordKey)
        if (existing && existing.node === node && existing.type === mountOptions.type && existing.src === mountOptions.src) {
          await existing.handle?.update?.(mountOptions)
          return
        }
        if (existing) {
          records.delete(recordKey)
          await disposeRecord(existing, destroyOnReplace && existing.node !== node)
        }

        let handle: SceneHostEmbedHandle | undefined
        let disposeEvent: (() => void) | undefined
        if (scene.host.embed?.mountEmbed) {
          try {
            handle = await scene.host.embed.mountEmbed(node, mountOptions)
          }
          catch (error) {
            context.scene.host.nodes.destroyNode(node)
            throw error
          }
          disposeEvent = handle?.onEvent?.((event, payload) => {
            if (disposed)
              return
            void scene.emitRenderToLogic(RenderToLogicEvents.EMBED_EVENT, {
              mountId: mountOptions.id || recordKey,
              ...(mountOptions.nodeId ? { nodeId: mountOptions.nodeId } : {}),
              targetKind: plane ? 'stage' : 'character',
              ...(plane ? { plane } : {}),
              ...(mountOptions.type ? { type: mountOptions.type } : {}),
              ...(mountOptions.src ? { src: mountOptions.src } : {}),
              event,
              ...(payload !== undefined ? { payload } : {}),
            }).catch(() => {})
          })
        }
        else if (!warnedTargets.has(warnTarget)) {
          warnedTargets.add(warnTarget)
          scene.reportWarning(`Scene host does not provide embed capability for "${warnTarget}".`, {
            plugin: 'embed',
            type: mountOptions.type,
            src: mountOptions.src,
            targetId: mountOptions.nodeId || mountOptions.id,
          })
        }

        if (disposed) {
          disposeEvent?.()
          await handle?.dispose()
          if (destroyOnReplace)
            scene.host.nodes.destroyNode(node)
          return
        }
        records.set(recordKey, { node, parent, plane, type: mountOptions.type, src: mountOptions.src, handle, disposeEvent })
      }

      const project = createSceneProjectionTask(context, 'embed-layers', async (scene) => {
        if (disposed)
          return
        const view = scene.getViewState()
        const items = readEmbedLayerItems(view).filter(item => item.visible !== false)
        const activeKeys = new Set<string>()
        const defaultW = options.defaultSize?.width ?? 512
        const defaultH = options.defaultSize?.height ?? 512
        const failures: unknown[] = []

        for (const descriptor of PLANE_LAYERS) {
          const planeItems = items.filter(item => (item.plane ?? 'stage') === descriptor.plane)
          if (planeItems.length === 0) {
            scene.clearLayer(descriptor.id)
            continue
          }
          const layer = scene.getLayerNode(descriptor.id, descriptor.kind, descriptor.order)
          failures.push(...await renderEach(planeItems, async (item) => {
            const key = `${descriptor.plane}:${item.id}`
            activeKeys.add(key)
            const width = item.width ?? defaultW
            const height = item.height ?? defaultH
            const mountOptions: SceneHostEmbedMountOptions = {
              id: `stage:${key}`,
              nodeId: item.id,
              ...(item.type ? { type: item.type } : {}),
              ...(item.src ? { src: item.src } : {}),
              width,
              height,
              ...(item.props ? { props: item.props } : {}),
              ...(item.contentPackageId ? { contentPackageId: item.contentPackageId } : {}),
              ...(item.requiredRuntimePackages?.length ? { requiredRuntimePackages: item.requiredRuntimePackages } : {}),
            }

            const existing = stageRecords.get(key)
            const reusable = existing && existing.type === item.type && existing.src === item.src
            const node = reusable
              ? existing.node
              : scene.host.nodes.createNode('embed', { parent: layer, name: item.id })
            if (reusable)
              scene.host.nodes.appendChild(layer, node)
            scene.host.nodes.setNodeTransform(node, projectSceneDynamicTransform(scene, item, defaultW, defaultH))
            scene.host.nodes.setNodeMetadata?.(node, {
              embedLayerId: item.id,
              embedType: item.type,
              embedSrc: item.src,
              embedPlane: descriptor.plane,
            })

            await mountOrUpdate(
              scene,
              stageRecords,
              key,
              node,
              descriptor.plane,
              mountOptions,
              true,
              item.type || item.src || item.id,
            )
          }))
        }

        for (const [key, record] of [...stageRecords.entries()]) {
          if (!activeKeys.has(key)) {
            stageRecords.delete(key)
            await disposeRecord(record, true)
          }
        }
        throwProjectionFailures(failures)
      })

      const unregisterCharacter = registerSceneCharacterVisualRenderer(context.scene.host, {
        id: 'embed',
        canRender: (_scene, character) => Boolean(resolveSceneCharacterEmbedMetadata(character)),
        render: async (scene, characterNode, character, boxSize) => {
          const meta = resolveSceneCharacterEmbedMetadata(character)
          if (!meta)
            return
          const existing = characterRecords.get(`character:${character.id}`)
          const visualNode = existing?.parent === characterNode
            ? existing.node
            : scene.host.nodes.createNode('embed-character', { parent: characterNode, name: character.id })
          const size = projectSceneCharacterDynamicNodeTransform(meta, scene, visualNode, boxSize ?? options.defaultCharacterSize)
          await mountOrUpdate(
            scene,
            characterRecords,
            `character:${character.id}`,
            visualNode,
            undefined,
            {
              id: `character:${character.id}`,
              nodeId: character.id,
              ...(meta.type ? { type: meta.type } : {}),
              ...(meta.src ? { src: meta.src } : {}),
              width: size.width,
              height: size.height,
              ...(meta.props ? { props: meta.props } : {}),
              ...(meta.contentPackageId ? { contentPackageId: meta.contentPackageId } : {}),
              ...(meta.requiredRuntimePackages?.length ? { requiredRuntimePackages: meta.requiredRuntimePackages } : {}),
            },
            false,
            meta.type || meta.src || character.id,
            characterNode,
          )
        },
        reconcile: async (_scene, activeCharacterIds) => {
          for (const [key, record] of [...characterRecords.entries()]) {
            const characterId = key.replace(/^character:/, '')
            if (!activeCharacterIds.has(characterId)) {
              characterRecords.delete(key)
              await disposeRecord(record, false)
            }
          }
        },
      })

      let previousIdentity = ''
      const sync = () => {
        const nextIdentity = JSON.stringify([
          context.getViewState().plugins?.embedLayers ?? null,
          context.scene.getStageLayout(),
        ])
        if (nextIdentity === previousIdentity)
          return
        previousIdentity = nextIdentity
        void project()
      }

      context.addDisposer(subscribeSceneProjection(context, sync))
      context.addDisposer(() => {
        disposed = true
        unregisterCharacter()
        for (const record of stageRecords.values())
          void disposeRecord(record, true)
        stageRecords.clear()
        for (const record of characterRecords.values())
          void disposeRecord(record, false)
        characterRecords.clear()
      })
      sync()
    },
  })
}

export const embedSceneRendererPlugin = createEmbedSceneRendererPlugin()

export function readEmbedLayerItems(view: Readonly<QuaViewProjection>): EmbedSceneStageLayerItem[] {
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

export function resolveSceneCharacterEmbedMetadata(
  character: Readonly<ViewCharacterProjection>,
): CharacterSceneEmbedMetadata | undefined {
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

function isEmbedLayerItem(value: unknown): value is EmbedSceneStageLayerItem {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return false
  const record = value as Record<string, unknown>
  return typeof record.id === 'string' && record.id.length > 0
}
