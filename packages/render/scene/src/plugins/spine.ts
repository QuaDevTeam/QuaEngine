import type { QuaAssets } from '@quajs/assets'
import type {
  SpineAssetSource,
  SpineStagePlane,
  SpineViewProjection,
} from '@quajs/plugin-spine/contracts'
import type { ViewCharacterProjection } from '@quajs/render-core'
import type { SceneHostNode, SceneHostSpineHandle, SceneHostSpineSkeletonOptions } from '@quajs/scene-host'
import type { SceneRendererHostContext } from '../types'
import { projectSpineInstance } from '@quajs/plugin-spine/animation'
import {
  emitSpineRenderToLogic,
  inferSpineAtlasPath,
  parseSpineAtlasPages,
  resolveCharacterSpineProjection,
  resolveSpineRelativeAssetPath,
  SPINE_PLUGIN_ID,
  SpineRenderToLogicEvents,
} from '@quajs/plugin-spine/contracts'
import { registerSceneCharacterVisualRenderer } from '../projection'
import { runtimePackageCandidatesFromMetadata } from '../utils'
import { defineSceneRendererPlugin } from './core'
import {
  collectSceneDynamicAssetTypes,
  collectSceneDynamicPackageCandidates,
  getSceneAssetMatch,
  prioritizeSceneDynamicAssetTypes,
  projectSceneCharacterDynamicNodeTransform,
  projectSceneDynamicTransform,
} from './dynamic-2d-helpers'
import { createSceneProjectionTask, subscribeSceneProjection } from './projection-task'

export interface SpineSceneRendererPluginOptions {
  defaultInstanceSize?: { width: number, height: number }
  defaultCharacterSize?: { width: number, height: number }
}

export interface SpineSceneBundleData {
  skeletonPath: string
  atlasPath: string
  format: 'binary' | 'json'
  skeletonBytes: Uint8Array
  skeletonText?: string
  atlasText: string
  pages: ReadonlyArray<{ name: string, path: string, bytes: Uint8Array, mimeType?: string }>
  premultipliedAlpha: boolean
}

interface SpineMountedRecord {
  node: SceneHostNode
  plane?: SpineStagePlane
  sourceSig: string
  handle?: SceneHostSpineHandle
  disposeEnded?: () => void
}

const PLANE_LAYERS: ReadonlyArray<{ plane: SpineStagePlane, id: string, kind: string, order: number }> = [
  { plane: 'scene', id: 'spine-scene', kind: 'spine-scene-layer', order: 19 },
  { plane: 'subject', id: 'spine-subject', kind: 'spine-subject-layer', order: 29 },
  { plane: 'stage', id: 'spine-stage', kind: 'spine-stage-layer', order: 36 },
]

export function createSpineSceneRendererPlugin(options: SpineSceneRendererPluginOptions = {}) {
  return defineSceneRendererPlugin({
    name: '@quajs/renderer-scene/spine',
    setup(context) {
      const standaloneRecords = new Map<string, SpineMountedRecord>()
      const characterRecords = new Map<string, SpineMountedRecord>()
      const completedPlaybackIds = new Set<string>()
      const bundleCache = new Map<string, Promise<SpineSceneBundleData>>()
      let cachedAssets: QuaAssets | undefined
      let cachedAssetRevision = -1
      let warnedUnsupported = false
      let disposed = false

      const clearBundleCacheIfStale = (scene: SceneRendererHostContext) => {
        const rev = scene.getAssetRevision()
        if (cachedAssets !== scene.assets || cachedAssetRevision !== rev) {
          cachedAssets = scene.assets
          cachedAssetRevision = rev
          bundleCache.clear()
        }
      }

      const loadBundleCached = (
        scene: SceneRendererHostContext,
        source: SpineAssetSource,
        extraPackages: readonly string[],
      ): Promise<SpineSceneBundleData> => {
        if (!scene.assets) {
          throw new Error('Scene renderer requires QuaAssets to load Spine skeletons.')
        }
        clearBundleCacheIfStale(scene)
        const key = sourceSignature(source, extraPackages)
        const existing = bundleCache.get(key)
        if (existing) {
          return existing
        }
        const pending = loadSpineBundle(scene.assets, source, extraPackages).catch((error) => {
          if (bundleCache.get(key) === pending) {
            bundleCache.delete(key)
          }
          throw error
        })
        bundleCache.set(key, pending)
        return pending
      }

      const warnUnsupportedOnce = (scene: SceneRendererHostContext, targetId: string) => {
        if (warnedUnsupported) {
          return
        }
        warnedUnsupported = true
        scene.reportWarning('Scene host does not provide Spine rendering capability.', {
          plugin: 'spine',
          targetId,
        })
      }

      const disposeRecord = async (record: SpineMountedRecord | undefined, destroyNode: boolean) => {
        if (!record) {
          return
        }
        record.disposeEnded?.()
        record.disposeEnded = undefined
        if (record.handle) {
          await record.handle.dispose()
          record.handle = undefined
        }
        if (destroyNode) {
          context.scene.host.nodes.destroyNode(record.node)
        }
      }

      const wireAnimationEnded = (
        record: SpineMountedRecord,
        targetKind: 'instance' | 'character',
        targetId: string,
      ) => {
        if (!record.handle || record.disposeEnded || !record.handle.onAnimationEnded) {
          return
        }
        record.disposeEnded = record.handle.onAnimationEnded((payload) => {
          if (completedPlaybackIds.has(payload.playbackId)) {
            return
          }
          completedPlaybackIds.add(payload.playbackId)
          void emitSpineRenderToLogic(context.getPipeline(), SpineRenderToLogicEvents.ANIMATION_ENDED, {
            targetKind,
            targetId,
            playbackId: payload.playbackId,
            trackIndex: payload.trackIndex,
            animation: payload.animation,
          }).catch(() => {})
        })
      }

      const mountOrUpdateTarget = async (
        scene: SceneRendererHostContext,
        records: Map<string, SpineMountedRecord>,
        recordKey: string,
        node: SceneHostNode,
        plane: SpineStagePlane | undefined,
        targetKind: 'instance' | 'character',
        targetId: string,
        source: SpineAssetSource,
        extraPackages: readonly string[],
        skeletonOptions: Omit<SceneHostSpineSkeletonOptions, 'id' | 'skeletonPath' | 'atlasPath' | 'format' | 'skeletonBytes' | 'skeletonText' | 'atlasText' | 'pages' | 'premultipliedAlpha'>,
      ) => {
        const spineHost = scene.host.spine
        if (!spineHost?.mountSkeleton) {
          warnUnsupportedOnce(scene, targetId)
          scene.host.nodes.setNodeMetadata?.(node, {
            spineId: targetId,
            spineSkeleton: source.skeleton,
            spineStatus: 'unsupported',
          })
          return
        }
        if (!scene.assets) {
          return
        }

        const sig = sourceSignature(source, extraPackages)
        const existing = records.get(recordKey)
        const bundle = await loadBundleCached(scene, source, extraPackages)
        if (disposed) {
          return
        }

        const fullOptions: SceneHostSpineSkeletonOptions = {
          id: recordKey,
          skeletonPath: bundle.skeletonPath,
          atlasPath: bundle.atlasPath,
          format: bundle.format,
          skeletonBytes: bundle.skeletonBytes,
          ...(bundle.skeletonText !== undefined ? { skeletonText: bundle.skeletonText } : {}),
          atlasText: bundle.atlasText,
          pages: bundle.pages,
          premultipliedAlpha: bundle.premultipliedAlpha,
          ...skeletonOptions,
        }

        if (existing && existing.node === node && existing.sourceSig === sig && existing.handle) {
          await existing.handle.update?.(fullOptions)
          wireAnimationEnded(existing, targetKind, targetId)
          scene.host.nodes.setNodeMetadata?.(node, {
            spineId: targetId,
            spineSkeleton: source.skeleton,
            spineSkin: fullOptions.skins?.join('+') || fullOptions.skin,
            spineStatus: 'ready',
          })
          return
        }

        if (existing) {
          await disposeRecord(existing, existing.node !== node && targetKind === 'instance')
          records.delete(recordKey)
        }

        const handle = await spineHost.mountSkeleton(node, fullOptions)
        if (disposed) {
          await handle.dispose()
          return
        }
        const record: SpineMountedRecord = {
          node,
          plane,
          sourceSig: sig,
          handle,
        }
        records.set(recordKey, record)
        wireAnimationEnded(record, targetKind, targetId)
        scene.host.nodes.setNodeMetadata?.(node, {
          spineId: targetId,
          spineSkeleton: source.skeleton,
          spineSkin: fullOptions.skins?.join('+') || fullOptions.skin,
          spineStatus: 'ready',
        })
      }

      const projectStandalone = createSceneProjectionTask(context, 'spine', async (scene) => {
        const projection = scene.getViewState().plugins[SPINE_PLUGIN_ID] as SpineViewProjection | undefined
        const now = scene.host.runtime.now()
        const animations = scene.getViewState().animations
        const activeKeys = new Set<string>()

        for (const descriptor of PLANE_LAYERS) {
          scene.getLayerNode(descriptor.id, descriptor.kind, descriptor.order)
        }

        for (const instance of Object.values(projection?.instances || {})) {
          if (instance.visible === false) {
            continue
          }
          const projected = projectSpineInstance(instance, animations, now)
          const descriptor = PLANE_LAYERS.find(item => item.plane === projected.plane) || PLANE_LAYERS[2]
          const layer = scene.getLayerNode(descriptor.id, descriptor.kind, descriptor.order)
          const key = `instance:${projected.id}`
          activeKeys.add(key)

          const existing = standaloneRecords.get(key)
          const sig = sourceSignature(projected, runtimePackageCandidatesFromMetadata(projected.metadata) || [])
          let node: SceneHostNode
          if (existing && existing.plane === projected.plane && existing.sourceSig === sig) {
            node = existing.node
          }
          else {
            if (existing) {
              await disposeRecord(existing, true)
              standaloneRecords.delete(key)
            }
            node = scene.host.nodes.createNode('spine-instance', { parent: layer, name: projected.id })
          }

          scene.host.nodes.setNodeVisible(node, true)
          scene.host.nodes.setNodeTransform(
            node,
            projectSceneDynamicTransform(
              scene,
              projected,
              options.defaultInstanceSize?.width ?? 512,
              options.defaultInstanceSize?.height ?? 512,
            ),
          )

          if (!existing || existing.node !== node) {
            standaloneRecords.set(key, {
              node,
              plane: projected.plane,
              sourceSig: sig,
            })
          }

          await mountOrUpdateTarget(
            scene,
            standaloneRecords,
            key,
            node,
            projected.plane,
            'instance',
            projected.id,
            projected,
            runtimePackageCandidatesFromMetadata(projected.metadata) || [],
            {
              width: projected.width ?? options.defaultInstanceSize?.width ?? 512,
              height: projected.height ?? options.defaultInstanceSize?.height ?? 512,
              skin: projected.skin,
              skins: projected.skins,
              defaultMix: projected.defaultMix,
              timeScale: projected.timeScale,
              tracks: projected.tracks,
              lipSync: projected.lipSync as Record<string, unknown> | undefined,
              contentPackageId: projected.contentPackageId,
              metadata: projected.metadata ? { ...projected.metadata } : undefined,
            },
          )
        }

        for (const [key, record] of [...standaloneRecords.entries()]) {
          if (!activeKeys.has(key)) {
            await disposeRecord(record, true)
            standaloneRecords.delete(key)
          }
        }
      }, { subscribe: false })

      const unregisterCharacter = registerSceneCharacterVisualRenderer(context.scene.host, {
        id: 'spine',
        canRender: (scene, character) => {
          const projection = scene.getViewState().plugins[SPINE_PLUGIN_ID] as SpineViewProjection | undefined
          return Boolean(resolveCharacterSpineProjection(character, projection))
        },
        render: async (scene, characterNode, character: Readonly<ViewCharacterProjection>, boxSize) => {
          const projection = scene.getViewState().plugins[SPINE_PLUGIN_ID] as SpineViewProjection | undefined
          const resolved = resolveCharacterSpineProjection(character, projection)
          if (!resolved) {
            return
          }
          const visualNode = scene.host.nodes.createNode('spine-character', { parent: characterNode, name: character.id })
          const size = projectSceneCharacterDynamicNodeTransform(
            resolved,
            scene,
            visualNode,
            boxSize ?? options.defaultCharacterSize,
          )
          await mountOrUpdateTarget(
            scene,
            characterRecords,
            `character:${character.id}`,
            visualNode,
            undefined,
            'character',
            character.id,
            {
              skeleton: resolved.skeleton,
              atlas: resolved.atlas,
              assetType: resolved.assetType,
              premultipliedAlpha: resolved.premultipliedAlpha,
              contentPackageId: resolved.contentPackageId,
              requiredRuntimePackages: resolved.requiredRuntimePackages,
              metadata: resolved.metadata,
            },
            resolved.requiredRuntimePackages,
            {
              width: size.width,
              height: size.height,
              skin: resolved.skin,
              skins: resolved.skins,
              defaultMix: resolved.defaultMix,
              timeScale: resolved.timeScale,
              tracks: resolved.tracks,
              lipSync: resolved.lipSync as Record<string, unknown> | undefined,
              contentPackageId: resolved.contentPackageId,
              metadata: resolved.metadata ? { ...resolved.metadata } : undefined,
            },
          )
        },
        reconcile: async (_scene, activeCharacterIds) => {
          for (const [key, record] of [...characterRecords.entries()]) {
            const characterId = key.replace(/^character:/, '')
            if (!activeCharacterIds.has(characterId)) {
              await disposeRecord(record, false)
              characterRecords.delete(key)
            }
          }
        },
      })

      const identity = () => JSON.stringify([
        (context.getViewState().plugins[SPINE_PLUGIN_ID] as SpineViewProjection | undefined)?.instances,
        context.getViewState().animations,
        context.scene.getAssetRevision(),
        context.scene.getStageLayout(),
      ])
      let previousIdentity = ''
      let previousAssets = context.scene.assets

      const syncStandalone = () => {
        const nextIdentity = identity()
        if (nextIdentity === previousIdentity && context.scene.assets === previousAssets) {
          return
        }
        previousIdentity = nextIdentity
        previousAssets = context.scene.assets
        void projectStandalone()
      }

      context.addDisposer(subscribeSceneProjection(context, syncStandalone))
      context.addDisposer(context.scene.registerAnimationSync(() => void projectStandalone()))
      context.addDisposer(() => {
        disposed = true
        unregisterCharacter()
        for (const record of standaloneRecords.values()) {
          void disposeRecord(record, true)
        }
        standaloneRecords.clear()
        for (const record of characterRecords.values()) {
          void disposeRecord(record, false)
        }
        characterRecords.clear()
        bundleCache.clear()
      })

      syncStandalone()
    },
  })
}

export const spineSceneRendererPlugin = createSpineSceneRendererPlugin()

export async function loadSpineBundle(
  assets: QuaAssets,
  source: Readonly<SpineAssetSource>,
  extraPackages: readonly string[],
): Promise<SpineSceneBundleData> {
  const packages = collectSceneDynamicPackageCandidates(source, extraPackages)
  const candidateTypes = collectSceneDynamicAssetTypes(source.assetType)
  const skeletonMatch = await getSceneAssetMatch(assets, candidateTypes, source.skeleton, packages, 'Spine')
  const prioritizedTypes = prioritizeSceneDynamicAssetTypes(skeletonMatch.type, candidateTypes)

  const format: 'binary' | 'json' = /\.skel$/i.test(source.skeleton.trim()) ? 'binary' : 'json'
  const decoder = new TextDecoder()
  const skeletonText = format === 'json' ? decoder.decode(skeletonMatch.asset.data) : undefined

  const atlasPath = source.atlas || inferSpineAtlasPath(source.skeleton)
  const atlasMatch = await getSceneAssetMatch(assets, prioritizedTypes, atlasPath, packages, 'Spine')
  const atlasText = decoder.decode(atlasMatch.asset.data)
  const pageNames = parseSpineAtlasPages(atlasText)

  const pages = await Promise.all(
    pageNames.map(async (name) => {
      const path = resolveSpineRelativeAssetPath(atlasPath, name)
      const loaded = await getSceneAssetMatch(assets, prioritizedTypes, path, packages, 'Spine')
      return {
        name,
        path,
        bytes: loaded.asset.data,
        ...(loaded.asset.mimeType ? { mimeType: loaded.asset.mimeType } : {}),
      }
    }),
  )

  return {
    skeletonPath: source.skeleton,
    atlasPath,
    format,
    skeletonBytes: skeletonMatch.asset.data,
    ...(skeletonText !== undefined ? { skeletonText } : {}),
    atlasText,
    pages,
    premultipliedAlpha: source.premultipliedAlpha ?? false,
  }
}

function sourceSignature(source: Readonly<SpineAssetSource>, extraPackages: readonly string[]): string {
  return JSON.stringify({
    skeleton: source.skeleton,
    atlas: source.atlas || inferSpineAtlasPath(source.skeleton),
    assetType: source.assetType || '',
    pma: source.premultipliedAlpha ?? false,
    packages: collectSceneDynamicPackageCandidates(source, extraPackages) || [],
  })
}
