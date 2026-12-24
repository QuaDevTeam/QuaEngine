import type { QuaAssets } from '@quajs/assets'
import type {
  Live2DAssetSource,
  Live2DStagePlane,
  Live2DViewProjection,
} from '@quajs/plugin-live2d/contracts'
import type { ViewCharacterProjection } from '@quajs/render-core'
import type { SceneHostLive2DHandle, SceneHostLive2DModelOptions, SceneHostNode } from '@quajs/scene-host'
import type { SceneRendererHostContext } from '../types'
import { projectLive2DInstance } from '@quajs/plugin-live2d/animation'
import {
  emitLive2DRenderToLogic,
  LIVE2D_PLUGIN_ID,
  Live2DRenderToLogicEvents,
  parseLive2DModel3Manifest,
  resolveCharacterLive2DProjection,
  resolveModelRelativeAssetPath,
} from '@quajs/plugin-live2d/contracts'
import { registerSceneCharacterVisualRenderer } from '../projection'
import { renderEach, throwProjectionFailures } from '../projection-failures'
import { runtimePackageCandidatesFromMetadata } from '../utils'
import { defineSceneRendererPlugin } from './core'
import {
  collectSceneDynamicAssetTypes,
  collectSceneDynamicPackageCandidates,
  createSceneBundleCache,
  createSceneBundleReader,
  prioritizeSceneDynamicAssetTypes,
  projectSceneCharacterDynamicNodeTransform,
  projectSceneDynamicTransform,
} from './dynamic-2d-helpers'
import { createSceneProjectionTask, subscribeSceneProjection } from './projection-task'

export interface Live2DSceneRendererPluginOptions {
  defaultInstanceSize?: { width: number, height: number }
  defaultCharacterSize?: { width: number, height: number }
}

export interface Live2DSceneBundleData {
  modelPath: string
  manifestJson: unknown
  mocBytes: Uint8Array
  textures: ReadonlyArray<{ path: string, bytes: Uint8Array, mimeType?: string }>
  physicsJson?: unknown
  poseJson?: unknown
  expressions: Readonly<Record<string, unknown>>
  motions: Readonly<Record<string, readonly unknown[]>>
  /** Identifies the bytes the bundle was made from, when every file has a hash. */
  contentHash?: string
}

interface Live2DMountedRecord {
  node: SceneHostNode
  plane?: Live2DStagePlane
  /** The character node it was added to. */
  parent?: SceneHostNode
  sourceSig?: string
  bundle?: Live2DSceneBundleData
  drawn?: string
  handle?: SceneHostLive2DHandle
  disposeEnded?: () => void
  lastMotionPlaybackId?: string
}

const PLANE_LAYERS: ReadonlyArray<{ plane: Live2DStagePlane, id: string, kind: string, order: number }> = [
  { plane: 'scene', id: 'live2d-scene', kind: 'live2d-scene-layer', order: 18 },
  { plane: 'subject', id: 'live2d-subject', kind: 'live2d-subject-layer', order: 28 },
  { plane: 'stage', id: 'live2d-stage', kind: 'live2d-stage-layer', order: 35 },
]

export function createLive2DSceneRendererPlugin(options: Live2DSceneRendererPluginOptions = {}) {
  return defineSceneRendererPlugin({
    name: '@quajs/renderer-scene/live2d',
    setup(context) {
      const standaloneRecords = new Map<string, Live2DMountedRecord>()
      const characterRecords = new Map<string, Live2DMountedRecord>()
      const completedPlaybackIds = new Set<string>()
      const bundleCache = createSceneBundleCache<Live2DSceneBundleData>()
      let warnedUnsupported = false
      let disposed = false

      const warnUnsupportedOnce = (scene: SceneRendererHostContext, targetId: string) => {
        if (warnedUnsupported) {
          return
        }
        warnedUnsupported = true
        scene.reportWarning('Scene host does not provide Live2D rendering capability.', {
          plugin: 'live2d',
          targetId,
        })
      }

      const disposeRecord = async (record: Live2DMountedRecord | undefined, destroyNode: boolean) => {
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

      const wireMotionEnded = (
        record: Live2DMountedRecord,
        targetKind: 'instance' | 'character',
        targetId: string,
        motion: SceneHostLive2DModelOptions['motion'],
      ) => {
        if (!record.handle) {
          return
        }
        if (!record.disposeEnded && record.handle.onMotionEnded) {
          record.disposeEnded = record.handle.onMotionEnded((payload) => {
            if (completedPlaybackIds.has(payload.playbackId)) {
              return
            }
            completedPlaybackIds.add(payload.playbackId)
            void emitLive2DRenderToLogic(context.getPipeline(), Live2DRenderToLogicEvents.MOTION_ENDED, {
              targetKind,
              targetId,
              playbackId: payload.playbackId,
              group: payload.group,
              ...(payload.index !== undefined ? { index: payload.index } : {}),
              ...(payload.name !== undefined ? { name: payload.name } : {}),
            }).catch(() => {})
          })
        }
        if (motion && motion.playbackId !== record.lastMotionPlaybackId && !completedPlaybackIds.has(motion.playbackId)) {
          record.lastMotionPlaybackId = motion.playbackId
          if (record.handle.playMotion) {
            void Promise.resolve(record.handle.playMotion(motion, {
              onComplete: () => {
                if (motion.loop || completedPlaybackIds.has(motion.playbackId)) {
                  return
                }
                completedPlaybackIds.add(motion.playbackId)
                void emitLive2DRenderToLogic(context.getPipeline(), Live2DRenderToLogicEvents.MOTION_ENDED, {
                  targetKind,
                  targetId,
                  playbackId: motion.playbackId,
                  group: motion.group,
                  ...(motion.index !== undefined ? { index: motion.index } : {}),
                  ...(motion.name !== undefined ? { name: motion.name } : {}),
                }).catch(() => {})
              },
            })).catch(() => {})
          }
        }
      }

      const mountOrUpdateTarget = async (
        scene: SceneRendererHostContext,
        records: Map<string, Live2DMountedRecord>,
        recordKey: string,
        node: SceneHostNode,
        targetKind: 'instance' | 'character',
        targetId: string,
        source: Live2DAssetSource,
        extraPackages: readonly string[],
        modelOptions: Omit<SceneHostLive2DModelOptions, 'id' | 'modelPath' | 'mocBytes' | 'manifestJson' | 'textures' | 'physicsJson' | 'poseJson' | 'expressions' | 'motions'>,
      ) => {
        const live2dHost = scene.host.live2d
        if (!live2dHost?.mountModel) {
          warnUnsupportedOnce(scene, targetId)
          scene.host.nodes.setNodeMetadata?.(node, {
            live2dId: targetId,
            live2dModel: source.model,
            live2dStatus: 'unsupported',
          })
          return
        }
        if (!scene.assets) {
          return
        }

        const sig = sourceSignature(source, extraPackages)
        const record = records.get(recordKey)!
        const bundle = await bundleCache.load(scene, scene.assets, sig, assets => loadLive2DBundle(assets, source, extraPackages))
        if (disposed) {
          return
        }

        const fullOptions: SceneHostLive2DModelOptions = {
          id: recordKey,
          modelPath: bundle.modelPath,
          manifestJson: bundle.manifestJson,
          mocBytes: bundle.mocBytes,
          textures: bundle.textures,
          ...(bundle.physicsJson !== undefined ? { physicsJson: bundle.physicsJson } : {}),
          ...(bundle.poseJson !== undefined ? { poseJson: bundle.poseJson } : {}),
          expressions: bundle.expressions,
          motions: bundle.motions,
          ...modelOptions,
        }

        const drawn = JSON.stringify(modelOptions)
        if (record.handle && record.bundle === bundle) {
          if (record.drawn !== drawn)
            await record.handle.update?.(fullOptions)
          record.drawn = drawn
          wireMotionEnded(record, targetKind, targetId, fullOptions.motion)
          scene.host.nodes.setNodeMetadata?.(node, {
            live2dId: targetId,
            live2dModel: source.model,
            live2dExpression: fullOptions.expression,
            live2dStatus: 'ready',
          })
          return
        }

        // Hosts know a model by its id, so the old one goes before the new one arrives.
        await disposeRecord(record, false)
        const handle = await live2dHost.mountModel(node, fullOptions)
        if (disposed) {
          await handle.dispose()
          return
        }
        record.handle = handle
        record.bundle = bundle
        record.drawn = drawn
        record.lastMotionPlaybackId = undefined
        wireMotionEnded(record, targetKind, targetId, fullOptions.motion)
        scene.host.nodes.setNodeMetadata?.(node, {
          live2dId: targetId,
          live2dModel: source.model,
          live2dExpression: fullOptions.expression,
          live2dStatus: 'ready',
        })
      }

      const projectStandalone = createSceneProjectionTask(context, 'live2d', async (scene) => {
        const projection = scene.getViewState().plugins[LIVE2D_PLUGIN_ID] as Live2DViewProjection | undefined
        const now = scene.host.runtime.now()
        const animations = scene.getViewState().animations
        const activeKeys = new Set<string>()

        for (const descriptor of PLANE_LAYERS) {
          scene.getLayerNode(descriptor.id, descriptor.kind, descriptor.order)
        }

        const failures = await renderEach(Object.values(projection?.instances || {}), async (instance) => {
          if (instance.visible === false) {
            return
          }
          const projected = projectLive2DInstance(instance, animations, now)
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
            node = scene.host.nodes.createNode('live2d-instance', { parent: layer, name: projected.id })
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
            'instance',
            projected.id,
            projected,
            runtimePackageCandidatesFromMetadata(projected.metadata) || [],
            {
              width: projected.width ?? options.defaultInstanceSize?.width ?? 512,
              height: projected.height ?? options.defaultInstanceSize?.height ?? 512,
              expression: projected.expression,
              motion: projected.motion,
              params: projected.params,
              lipSync: projected.lipSync as Record<string, unknown> | undefined,
              autoBlink: projected.autoBlink,
              autoBreath: projected.autoBreath,
              physics: projected.physics,
              lookAt: projected.lookAt,
              contentPackageId: projected.contentPackageId,
              metadata: projected.metadata ? { ...projected.metadata } : undefined,
            },
          )
        })

        for (const [key, record] of [...standaloneRecords.entries()]) {
          if (!activeKeys.has(key)) {
            await disposeRecord(record, true)
            standaloneRecords.delete(key)
          }
        }
        throwProjectionFailures(failures)
      }, { subscribe: false })

      const unregisterCharacter = registerSceneCharacterVisualRenderer(context.scene.host, {
        id: 'live2d',
        canRender: (scene, character) => {
          const projection = scene.getViewState().plugins[LIVE2D_PLUGIN_ID] as Live2DViewProjection | undefined
          return Boolean(resolveCharacterLive2DProjection(character, projection))
        },
        render: async (scene, characterNode, character: Readonly<ViewCharacterProjection>, boxSize) => {
          const projection = scene.getViewState().plugins[LIVE2D_PLUGIN_ID] as Live2DViewProjection | undefined
          const resolved = resolveCharacterLive2DProjection(character, projection)
          if (!resolved) {
            return
          }
          const key = `character:${character.id}`
          let record = characterRecords.get(key)
          if (record?.parent !== characterNode) {
            await disposeRecord(record, false)
            record = {
              node: scene.host.nodes.createNode('live2d-character', { parent: characterNode, name: character.id }),
              parent: characterNode,
            }
            characterRecords.set(key, record)
          }
          const size = projectSceneCharacterDynamicNodeTransform(
            resolved,
            scene,
            record.node,
            boxSize ?? options.defaultCharacterSize,
          )
          await mountOrUpdateTarget(
            scene,
            characterRecords,
            key,
            record.node,
            'character',
            character.id,
            {
              model: resolved.model,
              assetType: resolved.assetType,
              contentPackageId: resolved.contentPackageId,
              requiredRuntimePackages: resolved.requiredRuntimePackages,
              metadata: resolved.metadata,
            },
            resolved.requiredRuntimePackages,
            {
              width: size.width,
              height: size.height,
              expression: resolved.expression,
              motion: resolved.motion,
              params: resolved.params,
              lipSync: resolved.lipSync as Record<string, unknown> | undefined,
              autoBlink: resolved.autoBlink,
              autoBreath: resolved.autoBreath,
              physics: resolved.physics,
              lookAt: resolved.lookAt,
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
        (context.getViewState().plugins[LIVE2D_PLUGIN_ID] as Live2DViewProjection | undefined)?.instances,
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

export const live2dSceneRendererPlugin = createLive2DSceneRendererPlugin()

export async function loadLive2DBundle(
  assets: QuaAssets,
  source: Readonly<Live2DAssetSource>,
  extraPackages: readonly string[],
): Promise<Live2DSceneBundleData> {
  const packages = collectSceneDynamicPackageCandidates(source, extraPackages)
  const candidateTypes = collectSceneDynamicAssetTypes(source.assetType)
  const reader = createSceneBundleReader(assets, packages, 'Live2D')
  const manifestJson = await reader.json(candidateTypes, source.model)
  const manifest = parseLive2DModel3Manifest(manifestJson)

  const mocPath = resolveModelRelativeAssetPath(source.model, manifest.moc)
  const mocMatch = await reader.asset(candidateTypes, mocPath)
  const prioritizedTypes = prioritizeSceneDynamicAssetTypes(mocMatch.type, candidateTypes)

  const textures = await Promise.all(
    manifest.textures.map(async (rel) => {
      const path = resolveModelRelativeAssetPath(source.model, rel)
      const loaded = await reader.asset(prioritizedTypes, path)
      return {
        path,
        bytes: loaded.asset.data,
        ...(loaded.asset.mimeType ? { mimeType: loaded.asset.mimeType } : {}),
      }
    }),
  )

  const physicsJson = manifest.physics
    ? await reader.json(prioritizedTypes, resolveModelRelativeAssetPath(source.model, manifest.physics))
    : undefined
  const poseJson = manifest.pose
    ? await reader.json(prioritizedTypes, resolveModelRelativeAssetPath(source.model, manifest.pose))
    : undefined

  const expressions: Record<string, unknown> = {}
  for (const [name, rel] of Object.entries(manifest.expressions)) {
    expressions[name] = await reader.json(prioritizedTypes, resolveModelRelativeAssetPath(source.model, rel))
  }

  const motions: Record<string, unknown[]> = {}
  for (const [group, refs] of Object.entries(manifest.motions)) {
    motions[group] = await Promise.all(
      refs.map(async ref => reader.json(prioritizedTypes, resolveModelRelativeAssetPath(source.model, ref.file))),
    )
  }

  return {
    modelPath: source.model,
    manifestJson,
    mocBytes: mocMatch.asset.data,
    textures,
    ...(physicsJson !== undefined ? { physicsJson } : {}),
    ...(poseJson !== undefined ? { poseJson } : {}),
    expressions,
    motions,
    contentHash: reader.contentHash(),
  }
}

function sourceSignature(source: Readonly<Live2DAssetSource>, extraPackages: readonly string[]): string {
  return JSON.stringify({
    model: source.model,
    assetType: source.assetType || '',
    packages: collectSceneDynamicPackageCandidates(source, extraPackages) || [],
  })
}
