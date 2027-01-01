import type { AssetChange, AssetType, QuaAssets } from '@quajs/assets'
import type { Pipeline } from '@quajs/pipeline'
import type {
  Live2DAssetSource,
  Live2DLipSyncConfig,
  Live2DLookAtConfig,
  Live2DModel3Manifest,
  Live2DMotionProjection,
  Live2DParameterOverride,
  Live2DStagePlane,
  Live2DViewProjection,
} from '@quajs/plugin-live2d/contracts'
import type { DomEmbedHandler } from '@quajs/quaui/web'
import type { QuaViewProjection, ViewCharacterProjection } from '@quajs/render-core'
import type { QuaWebRendererController, QuaWebRendererPluginContext } from '../controller'
import type { QuaWebDomLayerContext, QuaWebDomRendererPlugin } from './core'
import type { CubismCoreDriverOptions, CubismCoreRuntimeLike } from './cubism-webgl'
import type { DynamicBundle } from './dynamic-2d-bundles'
import { projectLive2DInstance } from '@quajs/plugin-live2d/animation'
import {
  emitLive2DRenderToLogic,
  LIVE2D_PLUGIN_ID,
  Live2DRenderToLogicEvents,
  parseLive2DModel3Manifest,
  resolveCharacterLive2DProjection,
  resolveModelRelativeAssetPath,
} from '@quajs/plugin-live2d/contracts'
import { defineQuiEmbed } from '@quajs/quaui'
import { runtimePackageCandidatesFromMetadata, subscribeWebAssetChanges } from '../assets'
import { readDevicePixelRatio, readStagePixelRatio, resolveStageLayout } from '../layout'
import { registerWebCharacterVisualRenderer } from './character'
import { defineWebRendererPlugin } from './core'
import { createCubismCoreWebModel, isCubismCoreDriverOptions, isCubismCoreRuntime } from './cubism-webgl'
import { DynamicBundleCache } from './dynamic-2d-bundles'
import {
  applyDynamicCharacterContainerStyles,
  applyDynamicStageInstanceStyles,
  collectDynamicAssetTypes,
  collectDynamicCanvasesInSubtree,
  collectDynamicPackageCandidates,
  escapeDynamicAttrSelector,
  findDynamicCanvasByKey,
  loadFirstDynamicAssetMatch,
  loadFirstDynamicJsonMatch,
  prioritizeDynamicAssetTypes,
  resolveDynamicSpeakingCharacter,
  sizeDynamicCanvas,
} from './dynamic-2d-helpers'
import { sampleWebDialogueLipSync } from './dynamic-lip-sync'
import { assignData } from './shared'

const LIVE2D_CANVAS_KEY_ATTR = 'data-qua-live2d-key'
const LIVE2D_MODEL_ATTR = 'data-live2d-model'
const LIVE2D_PACKAGES_ATTR = 'data-live2d-packages'

export interface Live2DLoadedTextureAsset {
  path: string
  bytes: Uint8Array
  mimeType?: string
}

export interface Live2DLoadedMotionAsset {
  file: string
  name?: string
  fadeInTime?: number
  fadeOutTime?: number
  sound?: string
  json: unknown
}

export interface Live2DLoadedModelBundle {
  modelPath: string
  manifest: Live2DModel3Manifest
  rawManifest: unknown
  mocBytes: Uint8Array
  textures: readonly Live2DLoadedTextureAsset[]
  physicsJson?: unknown
  poseJson?: unknown
  displayInfoBytes?: Uint8Array
  expressions: Readonly<Record<string, unknown>>
  motions: Readonly<Record<string, readonly Live2DLoadedMotionAsset[]>>
}

export interface Live2DWebMotionCompletion {
  playbackId: string
  group: string
  index?: number
  name?: string
}

export interface Live2DWebModelSyncState {
  targetKind: 'instance' | 'character'
  targetId: string
  visible: boolean
  width: number
  height: number
  expression?: string
  motion?: Live2DMotionProjection
  params?: readonly Live2DParameterOverride[]
  lipSync?: Live2DLipSyncConfig
  lipSyncValues?: Readonly<Record<string, number>>
  autoBlink?: boolean
  autoBreath?: boolean
  physics?: boolean
  lookAt?: Live2DLookAtConfig
}

export interface Live2DWebModelHandle {
  /** Runs after the canvas bitmap was resized. `devicePixelRatio` means the same as in the mount context. */
  resize?: (width: number, height: number, devicePixelRatio?: number) => void
  sync?: (state: Readonly<Live2DWebModelSyncState>) => void
  playMotion?: (
    motion: Readonly<Live2DMotionProjection>,
    callbacks: {
      onComplete: () => void
      onError?: (error: unknown) => void
    },
  ) => void | Promise<void>
  stopMotion?: () => void
  setExpression?: (expression: string | undefined) => void
  setParameterValue?: (id: string, value: number, weight?: number) => void
  setLookAt?: (x: number, y: number) => void
  update?: (deltaSeconds: number, nowMs: number) => Live2DWebMotionCompletion | void
  render?: () => void
  dispose: () => void
}

export interface Live2DWebDriverMountContext {
  canvas: HTMLCanvasElement
  bundle: Live2DLoadedModelBundle
  /** Logical size. The canvas bitmap is this size times `devicePixelRatio`. */
  width: number
  height: number
  /** Physical pixels per logical pixel: the screen's DPR times the scale of the fitted stage. */
  devicePixelRatio: number
  targetKind: 'instance' | 'character'
  targetId: string
}

export interface Live2DWebDriver {
  readonly name?: string
  mount: (context: Live2DWebDriverMountContext) => Promise<Live2DWebModelHandle> | Live2DWebModelHandle
}

export interface Live2DCubismStartMotionOptions {
  loop?: boolean
  fadeInMs?: number
  fadeOutMs?: number
  speed?: number
}

export interface Live2DCubismRuntimeModel {
  setExpression?: (name: string) => void
  resetExpression?: () => void
  startMotion?: (
    group: string,
    index: number,
    priority?: number,
    onFinish?: () => void,
    options?: Live2DCubismStartMotionOptions,
  ) => number | boolean | void | Promise<unknown>
  stopAllMotions?: () => void
  setParameterValueById?: (id: string, value: number, weight?: number) => void
  setDragging?: (x: number, y: number) => void
  setAutoBlinkEnabled?: (enabled: boolean) => void
  setAutoBreathEnabled?: (enabled: boolean) => void
  setPhysicsEnabled?: (enabled: boolean) => void
  resize?: (width: number, height: number, devicePixelRatio?: number) => void
  update?: (deltaSeconds: number) => void
  draw?: (gl?: WebGLRenderingContext | WebGL2RenderingContext | null) => void
  destroy?: () => void
  release?: () => void
}

export interface Live2DCubismRuntimeAdapter {
  loadModelFromBundle?: (
    canvas: HTMLCanvasElement,
    bundle: Live2DLoadedModelBundle,
    options: { width: number, height: number, devicePixelRatio: number },
  ) => Promise<Live2DCubismRuntimeModel> | Live2DCubismRuntimeModel
  createModelFromMoc?: (options: {
    canvas: HTMLCanvasElement
    mocBytes: Uint8Array
    textures: readonly Live2DLoadedTextureAsset[]
    manifest: Live2DModel3Manifest
    rawManifest: unknown
    expressions: Readonly<Record<string, unknown>>
    motions: Readonly<Record<string, readonly Live2DLoadedMotionAsset[]>>
    physicsJson?: unknown
    poseJson?: unknown
    width: number
    height: number
    devicePixelRatio: number
  }) => Promise<Live2DCubismRuntimeModel> | Live2DCubismRuntimeModel
}

export interface Live2DWebRendererPluginOptions {
  driver?: Live2DWebDriver
  defaultInstanceSize?: { width: number, height: number }
  defaultCharacterSize?: { width: number, height: number }
}

interface MountedLive2DTargetState {
  targetKind: 'instance' | 'character'
  targetId: string
  targetCharacterId?: string
  targetCharacterName?: string
  source: Live2DAssetSource
  extraPackages: readonly string[]
  visible: boolean
  width: number
  height: number
  expression?: string
  motion?: Live2DMotionProjection
  params?: readonly Live2DParameterOverride[]
  lipSync?: Live2DLipSyncConfig
  autoBlink?: boolean
  autoBreath?: boolean
  physics?: boolean
  lookAt?: Live2DLookAtConfig
}

interface Live2DMountRecord {
  key: string
  canvas: HTMLCanvasElement
  sourceSignature: string
  mountEpoch: number
  state: MountedLive2DTargetState
  /** Physical pixels per logical pixel that the canvas is sized for. */
  pixelRatio: number
  bundle?: Live2DLoadedModelBundle
  /** Where `bundle` came from, to match asset changes against. */
  loaded?: DynamicBundle<Live2DLoadedModelBundle>
  handle?: Live2DWebModelHandle
  lastStartedMotionPlaybackId?: string
  completedMotionPlaybackIds: Set<string>
  lipSyncValues: Map<string, number>
  loading: boolean
  /** Loading failed; only a change to its assets is worth another try. */
  failed?: boolean
}

const DEFAULT_INSTANCE_SIZE = { width: 512, height: 512 }
const DEFAULT_CHARACTER_SIZE = { width: 512, height: 768 }

export type { CubismCoreDriverOptions, CubismCoreMocLike, CubismCoreModelLike, CubismCoreRuntimeLike } from './cubism-webgl'

export type Live2DCubismDriverInput
  = | Live2DCubismRuntimeAdapter
    | CubismCoreRuntimeLike
    | CubismCoreDriverOptions

export function createCubismWebDriver(cubism: Live2DCubismDriverInput): Live2DWebDriver {
  const coreOptions = isCubismCoreDriverOptions(cubism)
    ? cubism
    : isCubismCoreRuntime(cubism)
      ? { core: cubism }
      : undefined
  const adapter = coreOptions ? undefined : (cubism as Live2DCubismRuntimeAdapter)

  return {
    name: 'cubism-web',
    async mount(context) {
      const model = coreOptions
        ? await createCubismCoreWebModel(context.canvas, context.bundle, coreOptions)
        : adapter?.loadModelFromBundle
          ? await adapter.loadModelFromBundle(context.canvas, context.bundle, {
              width: context.width,
              height: context.height,
              devicePixelRatio: context.devicePixelRatio,
            })
          : adapter?.createModelFromMoc
            ? await adapter.createModelFromMoc({
                canvas: context.canvas,
                mocBytes: context.bundle.mocBytes,
                textures: context.bundle.textures,
                manifest: context.bundle.manifest,
                rawManifest: context.bundle.rawManifest,
                expressions: context.bundle.expressions,
                motions: context.bundle.motions,
                physicsJson: context.bundle.physicsJson,
                poseJson: context.bundle.poseJson,
                width: context.width,
                height: context.height,
                devicePixelRatio: context.devicePixelRatio,
              })
            : undefined
      const gl = coreOptions
        ? null
        : (context.canvas.getContext('webgl2') || context.canvas.getContext('webgl'))

      if (!model) {
        throw new Error('Cubism adapter requires loadModelFromBundle or createModelFromMoc.')
      }

      let lastExpression: string | undefined
      let lastAutoBlink: boolean | undefined
      let lastAutoBreath: boolean | undefined
      let lastPhysics: boolean | undefined

      return {
        resize: (width, height, dpr) => {
          model.resize?.(width, height, dpr)
        },
        sync: (state) => {
          if (state.expression !== lastExpression) {
            lastExpression = state.expression
            if (state.expression) {
              model.setExpression?.(state.expression)
            }
            else {
              model.resetExpression?.()
            }
          }
          if (state.autoBlink !== undefined && state.autoBlink !== lastAutoBlink) {
            lastAutoBlink = state.autoBlink
            model.setAutoBlinkEnabled?.(state.autoBlink)
          }
          if (state.autoBreath !== undefined && state.autoBreath !== lastAutoBreath) {
            lastAutoBreath = state.autoBreath
            model.setAutoBreathEnabled?.(state.autoBreath)
          }
          if (state.physics !== undefined && state.physics !== lastPhysics) {
            lastPhysics = state.physics
            model.setPhysicsEnabled?.(state.physics)
          }
          if (state.lookAt) {
            if (state.lookAt.enabled === false) {
              model.setDragging?.(0, 0)
            }
            else {
              model.setDragging?.(state.lookAt.x ?? 0, state.lookAt.y ?? 0)
            }
          }
          for (const param of state.params || []) {
            model.setParameterValueById?.(param.id, param.value, param.weight ?? 1)
          }
          if (state.lipSyncValues) {
            for (const [id, value] of Object.entries(state.lipSyncValues)) {
              model.setParameterValueById?.(id, value, 1)
            }
          }
        },
        playMotion: async (motion, { onComplete }) => {
          const index = resolveMotionIndex(context.bundle, motion)
          let completed = false
          const completeOnce = () => {
            if (completed) {
              return
            }
            completed = true
            onComplete()
          }
          await model.startMotion?.(motion.group, index, motion.priority ?? 2, completeOnce, {
            loop: motion.loop,
            fadeInMs: motion.fadeInMs,
            fadeOutMs: motion.fadeOutMs,
            speed: motion.speed,
          })
        },
        stopMotion: () => {
          model.stopAllMotions?.()
        },
        setExpression: (expression) => {
          if (expression) {
            model.setExpression?.(expression)
          }
          else {
            model.resetExpression?.()
          }
        },
        setParameterValue: (id, value, weight) => {
          model.setParameterValueById?.(id, value, weight ?? 1)
        },
        setLookAt: (x, y) => {
          model.setDragging?.(x, y)
        },
        update: (deltaSeconds) => {
          model.update?.(deltaSeconds)
        },
        render: () => {
          model.draw?.(gl)
        },
        dispose: () => {
          model.destroy?.()
          model.release?.()
        },
      }
    },
  }
}

export async function loadLive2DModelBundle(
  assets: QuaAssets,
  source: Readonly<Live2DAssetSource>,
  extraPackages: readonly string[] = [],
): Promise<Live2DLoadedModelBundle> {
  const packages = collectDynamicPackageCandidates(source, extraPackages)
  const candidateTypes = collectDynamicAssetTypes(source.assetType)
  const rawManifest = await loadFirstDynamicJsonMatch(assets, candidateTypes, source.model, packages, 'Live2D')
  const manifest = parseLive2DModel3Manifest(rawManifest)

  const mocPath = resolveModelRelativeAssetPath(source.model, manifest.moc)
  const mocMatch = await loadFirstDynamicAssetMatch(assets, candidateTypes, mocPath, packages, 'Live2D')
  const prioritizedTypes = prioritizeDynamicAssetTypes(mocMatch.type, candidateTypes)

  const textures = await Promise.all(
    manifest.textures.map(async (relativeTexture) => {
      const texturePath = resolveModelRelativeAssetPath(source.model, relativeTexture)
      const loaded = await loadFirstDynamicAssetMatch(assets, prioritizedTypes, texturePath, packages, 'Live2D')
      return {
        path: texturePath,
        bytes: loaded.asset.data,
        ...(loaded.asset.mimeType ? { mimeType: loaded.asset.mimeType } : {}),
      }
    }),
  )

  const physicsJson = manifest.physics
    ? await loadFirstDynamicJsonMatch(assets, prioritizedTypes, resolveModelRelativeAssetPath(source.model, manifest.physics), packages, 'Live2D')
    : undefined
  const poseJson = manifest.pose
    ? await loadFirstDynamicJsonMatch(assets, prioritizedTypes, resolveModelRelativeAssetPath(source.model, manifest.pose), packages, 'Live2D')
    : undefined
  const displayInfoBytes = manifest.displayInfo
    ? (await loadFirstDynamicAssetMatch(assets, prioritizedTypes, resolveModelRelativeAssetPath(source.model, manifest.displayInfo), packages, 'Live2D')).asset.data
    : undefined

  const expressions: Record<string, unknown> = {}
  for (const [name, relativeFile] of Object.entries(manifest.expressions)) {
    const path = resolveModelRelativeAssetPath(source.model, relativeFile)
    expressions[name] = await loadFirstDynamicJsonMatch(assets, prioritizedTypes, path, packages, 'Live2D')
  }

  const motions: Record<string, Live2DLoadedMotionAsset[]> = {}
  for (const [group, refs] of Object.entries(manifest.motions)) {
    const loadedGroup: Live2DLoadedMotionAsset[] = []
    for (const ref of refs) {
      const path = resolveModelRelativeAssetPath(source.model, ref.file)
      const json = await loadFirstDynamicJsonMatch(assets, prioritizedTypes, path, packages, 'Live2D')
      loadedGroup.push({
        file: path,
        ...(ref.name ? { name: ref.name } : {}),
        ...(ref.fadeInTime !== undefined ? { fadeInTime: ref.fadeInTime } : {}),
        ...(ref.fadeOutTime !== undefined ? { fadeOutTime: ref.fadeOutTime } : {}),
        ...(ref.sound ? { sound: ref.sound } : {}),
        json,
      })
    }
    motions[group] = loadedGroup
  }

  return {
    modelPath: source.model,
    manifest,
    rawManifest,
    mocBytes: mocMatch.asset.data,
    textures,
    ...(physicsJson !== undefined ? { physicsJson } : {}),
    ...(poseJson !== undefined ? { poseJson } : {}),
    ...(displayInfoBytes !== undefined ? { displayInfoBytes } : {}),
    expressions,
    motions,
  }
}

export class Live2DWebMountManager {
  private readonly mounts = new Map<string, Live2DMountRecord>()
  private readonly bundleCache = new DynamicBundleCache<Live2DLoadedModelBundle>()
  private pipeline?: Pipeline
  private assets?: QuaAssets
  private assetUnsubscriber?: () => void
  private reportErrorFn?: QuaWebRendererController['reportError']
  private currentView?: Readonly<QuaViewProjection>
  private warnedMissingDriver = false
  private frameHandle?: number
  private frameTimer?: ReturnType<typeof setTimeout>
  private lastTickMs?: number
  private destroyed = false

  constructor(private readonly options: Live2DWebRendererPluginOptions = {}) {}

  bindPluginContext(context: QuaWebRendererPluginContext): void {
    this.destroyed = false
    this.pipeline = context.getPipeline()
    this.reportErrorFn = context.reportError
    this.currentView = context.getViewState()
    this.syncAssetsSubscription(context.getAssets())
  }

  syncContext(controller: QuaWebRendererController, view: Readonly<QuaViewProjection>): void {
    this.destroyed = false
    this.pipeline = controller.getPipeline()
    this.reportErrorFn = (error, payload) => controller.reportError(error, payload)
    this.currentView = view
    this.syncAssetsSubscription(controller.getAssets())
  }

  syncExternalContext(options: {
    assets?: QuaAssets
    pipeline?: Pipeline
    onError?: QuaWebRendererController['reportError']
  }): void {
    this.destroyed = false
    if (options.pipeline)
      this.pipeline = options.pipeline
    if (options.onError)
      this.reportErrorFn = options.onError
    this.syncAssetsSubscription(options.assets)
  }

  mountTarget(
    document: Document,
    key: string,
    state: MountedLive2DTargetState,
    previousCanvas?: HTMLCanvasElement | null,
  ): HTMLCanvasElement {
    const sourceSignature = createSourceSignature(state.source, state.extraPackages)
    const existing = this.mounts.get(key)
    let canvas: HTMLCanvasElement
    if (
      previousCanvas
      && existing
      && existing.canvas === previousCanvas
      && existing.sourceSignature === sourceSignature
    ) {
      canvas = previousCanvas
      this.configureCanvas(canvas, key, sourceSignature, state, existing.pixelRatio, Boolean(existing.handle))
      existing.state = state
      if (existing.handle) {
        this.syncHandle(existing)
      }
      else if (!existing.loading && !existing.failed && this.assets && this.options.driver) {
        void this.activateMount(existing)
      }
      this.ensureLoop()
      return canvas
    }

    if (existing) {
      this.disposeMount(key)
    }

    canvas = document.createElement('canvas')
    canvas.className = 'qua-live2d-canvas'
    const pixelRatio = existing?.pixelRatio ?? readDevicePixelRatio(document.documentElement)
    this.configureCanvas(canvas, key, sourceSignature, state, pixelRatio)

    const record: Live2DMountRecord = {
      key,
      canvas,
      sourceSignature,
      mountEpoch: 1,
      state,
      pixelRatio,
      completedMotionPlaybackIds: new Set(),
      lipSyncValues: new Map(),
      loading: false,
    }
    this.mounts.set(key, record)
    void this.activateMount(record)
    this.ensureLoop()
    return canvas
  }

  disposeRetiredSubtree(root: Node): void {
    for (const canvas of collectDynamicCanvasesInSubtree(root, LIVE2D_CANVAS_KEY_ATTR)) {
      const key = canvas.getAttribute(LIVE2D_CANVAS_KEY_ATTR)
      if (key) {
        this.disposeMountIfCanvasMatches(key, canvas)
      }
    }
  }

  disposeMountIfCanvasMatches(key: string, canvas: HTMLCanvasElement): void {
    const existing = this.mounts.get(key)
    if (existing && existing.canvas === canvas) {
      this.disposeMount(key)
    }
  }

  disposeMount(key: string): void {
    const existing = this.mounts.get(key)
    if (!existing) {
      return
    }
    this.mounts.delete(key)
    existing.mountEpoch += 1
    this.disposeHandle(existing)
    if (this.mounts.size === 0) {
      this.stopLoop()
    }
  }

  private disposeHandle(record: Live2DMountRecord): void {
    try {
      record.handle?.dispose()
    }
    catch (error) {
      this.reportRuntimeError(error, 'Failed to dispose Live2D model handle.', {
        targetKind: record.state.targetKind,
        targetId: record.state.targetId,
      })
    }
    record.handle = undefined
  }

  destroy(): void {
    this.destroyed = true
    this.stopLoop()
    for (const key of [...this.mounts.keys()]) {
      this.disposeMount(key)
    }
    this.assetUnsubscriber?.()
    this.assetUnsubscriber = undefined
    this.assets = undefined
    this.bundleCache.clear()
  }

  private configureCanvas(
    canvas: HTMLCanvasElement,
    key: string,
    sourceSignature: string,
    state: MountedLive2DTargetState,
    pixelRatio: number,
    hasHandle = false,
  ): void {
    canvas.setAttribute(LIVE2D_CANVAS_KEY_ATTR, key)
    canvas.setAttribute(LIVE2D_MODEL_ATTR, state.source.model)
    canvas.setAttribute(LIVE2D_PACKAGES_ATTR, sourceSignature)
    sizeDynamicCanvas(canvas, state.width, state.height, pixelRatio)
    canvas.style.width = '100%'
    canvas.style.height = '100%'
    canvas.style.display = 'block'
    if (!this.options.driver) {
      canvas.setAttribute('data-live2d-status', 'missing-driver')
    }
    else if (hasHandle) {
      canvas.setAttribute('data-live2d-status', 'ready')
    }
    else {
      canvas.removeAttribute('data-live2d-status')
    }
  }

  /** Follow the stage scale and DPR. Draw right after this, because resizing clears the canvas. */
  private syncPixelRatio(record: Live2DMountRecord): void {
    const pixelRatio = readStagePixelRatio(record.canvas)
    if (pixelRatio === undefined || pixelRatio === record.pixelRatio) {
      return
    }
    record.pixelRatio = pixelRatio
    const { width, height } = record.state
    sizeDynamicCanvas(record.canvas, width, height, pixelRatio)
    record.handle?.resize?.(width, height, pixelRatio)
  }

  private async activateMount(record: Live2DMountRecord): Promise<void> {
    if (!this.options.driver) {
      this.emitMissingDriverWarning(record.state.targetKind, record.state.targetId)
      return
    }
    if (!this.assets) {
      return
    }

    const epoch = record.mountEpoch
    record.loading = true
    record.failed = false
    try {
      const loaded = this.loadBundleCached(this.assets, record.state.source, record.state.extraPackages)
      record.loaded = loaded
      const bundle = record.bundle = await loaded.value
      if (this.destroyed || this.mounts.get(record.key) !== record || record.mountEpoch !== epoch) {
        return
      }
      this.syncPixelRatio(record)
      const handle = await this.options.driver.mount({
        canvas: record.canvas,
        bundle,
        width: record.state.width,
        height: record.state.height,
        devicePixelRatio: record.pixelRatio,
        targetKind: record.state.targetKind,
        targetId: record.state.targetId,
      })
      if (this.destroyed || this.mounts.get(record.key) !== record || record.mountEpoch !== epoch) {
        handle.dispose()
        return
      }
      record.handle = handle
      record.canvas.setAttribute('data-live2d-status', 'ready')
      this.syncHandle(record)
      record.handle.update?.(0, Date.now())
      record.handle.render?.()
      this.ensureLoop()
    }
    catch (error) {
      if (this.mounts.get(record.key) !== record || record.mountEpoch !== epoch)
        return
      record.failed = true
      record.canvas.setAttribute('data-live2d-status', 'error')
      this.reportRuntimeError(error, `Failed to load Live2D model "${record.state.source.model}".`, {
        targetKind: record.state.targetKind,
        targetId: record.state.targetId,
      })
    }
    finally {
      if (record.mountEpoch === epoch)
        record.loading = false
    }
  }

  private handleAssetChange(change: AssetChange): void {
    this.bundleCache.invalidate(change)
    for (const record of this.mounts.values()) {
      if (record.loaded?.isAffectedBy(change))
        void this.refreshMount(record)
    }
  }

  /** Load a mounted model again after its files may have changed, and replace it only when they did. */
  private async refreshMount(record: Live2DMountRecord): Promise<void> {
    const epoch = record.mountEpoch
    if (record.handle && this.assets) {
      const previous = record.loaded?.contentIdentity()
      const next = this.loadBundleCached(this.assets, record.state.source, record.state.extraPackages)
      // A model whose files are gone keeps its last state until the view drops it.
      if (!await next.value.then(() => true, () => false))
        return
      if (this.destroyed || this.mounts.get(record.key) !== record || record.mountEpoch !== epoch)
        return
      record.loaded = next
      if (previous !== undefined && previous === next.contentIdentity())
        return
      this.disposeHandle(record)
      record.lastStartedMotionPlaybackId = undefined
    }
    record.mountEpoch += 1
    await this.activateMount(record)
  }

  private loadBundleCached(
    assets: QuaAssets,
    source: Live2DAssetSource,
    extraPackages: readonly string[],
  ): DynamicBundle<Live2DLoadedModelBundle> {
    const key = createSourceSignature(source, extraPackages)
    return this.bundleCache.load(key, assets, reader => loadLive2DModelBundle(reader, source, extraPackages))
  }

  private syncHandle(record: Live2DMountRecord, nowMs = Date.now()): void {
    const handle = record.handle
    if (!handle) {
      return
    }
    const { state } = record
    handle.resize?.(state.width, state.height, record.pixelRatio)

    const lipSyncValues = this.computeLipSyncValues(record, nowMs)
    handle.sync?.({
      targetKind: state.targetKind,
      targetId: state.targetId,
      visible: state.visible,
      width: state.width,
      height: state.height,
      expression: state.expression,
      motion: state.motion,
      params: state.params,
      lipSync: state.lipSync,
      lipSyncValues,
      autoBlink: state.autoBlink,
      autoBreath: state.autoBreath,
      physics: state.physics,
      lookAt: state.lookAt,
    })

    if (handle.setExpression) {
      handle.setExpression(state.expression)
    }
    for (const param of state.params || []) {
      handle.setParameterValue?.(param.id, param.value, param.weight ?? 1)
    }
    if (lipSyncValues) {
      for (const [id, value] of Object.entries(lipSyncValues)) {
        handle.setParameterValue?.(id, value, 1)
      }
    }
    if (state.lookAt) {
      if (state.lookAt.enabled === false) {
        handle.setLookAt?.(0, 0)
      }
      else {
        handle.setLookAt?.(state.lookAt.x ?? 0, state.lookAt.y ?? 0)
      }
    }

    const motion = state.motion
    if (motion && motion.playbackId !== record.lastStartedMotionPlaybackId && !record.completedMotionPlaybackIds.has(motion.playbackId)) {
      record.lastStartedMotionPlaybackId = motion.playbackId
      if (handle.playMotion) {
        void Promise.resolve(handle.playMotion(motion, {
          onComplete: () => {
            this.handleMotionCompleted(record, {
              playbackId: motion.playbackId,
              group: motion.group,
              index: motion.index,
              name: motion.name,
            }, motion.loop)
          },
          onError: (error) => {
            this.reportRuntimeError(error, `Live2D motion "${motion.group}" failed.`, {
              targetKind: state.targetKind,
              targetId: state.targetId,
            })
          },
        })).catch((error) => {
          this.reportRuntimeError(error, `Live2D motion "${motion.group}" failed.`, {
            targetKind: state.targetKind,
            targetId: state.targetId,
          })
        })
      }
    }
    else if (!motion && record.lastStartedMotionPlaybackId) {
      record.lastStartedMotionPlaybackId = undefined
      handle.stopMotion?.()
    }
  }

  private computeLipSyncValues(record: Live2DMountRecord, nowMs: number): Record<string, number> | undefined {
    const lipSync = record.state.lipSync
    const manifestIds = record.bundle?.manifest.lipSyncParameterIds || []
    const parameterIds = lipSync?.parameterIds?.length
      ? lipSync.parameterIds
      : (manifestIds.length > 0 ? manifestIds : ['ParamMouthOpenY'])
    if (lipSync?.enabled === false || lipSync?.mode === 'off') {
      const min = lipSync.min ?? 0
      return Object.fromEntries(parameterIds.map(id => [id, min]))
    }
    if (!this.pipeline || !this.currentView) {
      return undefined
    }
    const targetCharacterId = lipSync?.targetCharacterId ?? record.state.targetCharacterId
    const primaryId = parameterIds[0] || 'ParamMouthOpenY'
    const previousValue = record.lipSyncValues.get(primaryId)
    const value = sampleWebDialogueLipSync({
      view: this.currentView,
      pipeline: this.pipeline,
      targetCharacterId,
      targetCharacterName: record.state.targetCharacterName,
      enabled: lipSync?.enabled,
      mode: lipSync?.mode,
      gain: lipSync?.gain,
      min: lipSync?.min,
      max: lipSync?.max,
      smoothing: lipSync?.smoothing,
      previousValue,
      now: nowMs,
    })
    const result: Record<string, number> = {}
    for (const id of parameterIds) {
      record.lipSyncValues.set(id, value)
      result[id] = value
    }
    return result
  }

  private handleMotionCompleted(
    record: Live2DMountRecord,
    completion: Live2DWebMotionCompletion,
    loop?: boolean,
  ): void {
    if (loop || record.completedMotionPlaybackIds.has(completion.playbackId)) {
      return
    }
    record.completedMotionPlaybackIds.add(completion.playbackId)
    if (!this.pipeline) {
      return
    }
    void emitLive2DRenderToLogic(this.pipeline, Live2DRenderToLogicEvents.MOTION_ENDED, {
      targetKind: record.state.targetKind,
      targetId: record.state.targetId,
      playbackId: completion.playbackId,
      group: completion.group,
      ...(completion.index !== undefined ? { index: completion.index } : {}),
      ...(completion.name !== undefined ? { name: completion.name } : {}),
    }).catch(() => {})
  }

  private ensureLoop(): void {
    if (this.destroyed || this.mounts.size === 0 || !this.options.driver) {
      return
    }
    if (this.frameHandle !== undefined || this.frameTimer !== undefined) {
      return
    }
    this.lastTickMs = Date.now()
    const step = () => {
      this.frameHandle = undefined
      this.frameTimer = undefined
      if (this.destroyed || this.mounts.size === 0) {
        return
      }
      const now = Date.now()
      const dtSec = Math.max(0, Math.min(0.1, (now - (this.lastTickMs ?? now)) / 1000))
      this.lastTickMs = now
      for (const record of this.mounts.values()) {
        if (!record.handle) {
          continue
        }
        this.syncPixelRatio(record)
        const lipSyncValues = this.computeLipSyncValues(record, now)
        if (lipSyncValues) {
          for (const [id, value] of Object.entries(lipSyncValues)) {
            record.handle.setParameterValue?.(id, value, 1)
          }
          record.handle.sync?.({
            targetKind: record.state.targetKind,
            targetId: record.state.targetId,
            visible: record.state.visible,
            width: record.state.width,
            height: record.state.height,
            expression: record.state.expression,
            motion: record.state.motion,
            params: record.state.params,
            lipSync: record.state.lipSync,
            lipSyncValues,
            autoBlink: record.state.autoBlink,
            autoBreath: record.state.autoBreath,
            physics: record.state.physics,
            lookAt: record.state.lookAt,
          })
        }
        const completion = record.handle.update?.(dtSec, now)
        if (completion) {
          this.handleMotionCompleted(record, completion, record.state.motion?.loop)
        }
        record.handle.render?.()
      }
      this.scheduleNextTick(step)
    }
    this.scheduleNextTick(step)
  }

  private scheduleNextTick(step: () => void): void {
    if (this.destroyed || this.mounts.size === 0) {
      return
    }
    if (typeof requestAnimationFrame === 'function') {
      this.frameHandle = requestAnimationFrame(() => step())
    }
    else {
      this.frameTimer = setTimeout(step, 16)
    }
  }

  private stopLoop(): void {
    if (this.frameHandle !== undefined && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.frameHandle)
    }
    if (this.frameTimer !== undefined) {
      clearTimeout(this.frameTimer)
    }
    this.frameHandle = undefined
    this.frameTimer = undefined
    this.lastTickMs = undefined
  }

  private syncAssetsSubscription(nextAssets: QuaAssets | undefined): void {
    if (this.assets === nextAssets) {
      return
    }
    this.assetUnsubscriber?.()
    this.assetUnsubscriber = undefined
    this.assets = nextAssets
    this.bundleCache.clear()
    for (const record of this.mounts.values())
      record.failed = false
    if (nextAssets) {
      this.assetUnsubscriber = subscribeWebAssetChanges(nextAssets, change => this.handleAssetChange(change))
    }
  }

  private emitMissingDriverWarning(targetKind: 'instance' | 'character', targetId: string): void {
    if (this.warnedMissingDriver) {
      return
    }
    this.warnedMissingDriver = true
    const message = 'Live2DWebRendererPlugin rendered a Live2D model without an injected Live2DWebDriver; pass { driver } from your licensed Cubism runtime adapter.'
    console.warn(`[quajs:renderer-web/live2d] ${message}`)
    this.reportRuntimeError(new Error(message), message, {
      targetKind,
      targetId,
    })
  }

  private reportRuntimeError(
    error: unknown,
    message: string,
    target?: { targetKind: 'instance' | 'character', targetId: string },
  ): void {
    if (this.pipeline) {
      void emitLive2DRenderToLogic(this.pipeline, Live2DRenderToLogicEvents.ERROR, {
        message,
        error,
        ...(target ? { targetKind: target.targetKind, targetId: target.targetId } : {}),
      }).catch(() => {})
    }
    void this.reportErrorFn?.(error, {
      message,
      phase: 'live2d:render',
      pluginName: '@quajs/renderer-web/live2d',
      metadata: target,
    })
  }
}

export function createLive2DWebRendererPlugin(options: Live2DWebRendererPluginOptions = {}): QuaWebDomRendererPlugin {
  const manager = new Live2DWebMountManager(options)
  let unregisterCharacterVisual: (() => void) | undefined

  const renderCharacterVisual = (
    context: {
      controller: QuaWebRendererController
      document: Document
      view: Readonly<QuaViewProjection>
      previousElement?: Element | null
    },
    character: Readonly<ViewCharacterProjection>,
  ): HTMLElement | null | undefined => {
    const resolved = resolveCharacterLive2DProjection(character, getLive2DViewProjection(context.view))
    if (!resolved) {
      return undefined
    }
    manager.syncContext(context.controller, context.view)

    const key = `character:${character.id}`
    const width = resolved.width ?? options.defaultCharacterSize?.width ?? DEFAULT_CHARACTER_SIZE.width
    const height = resolved.height ?? options.defaultCharacterSize?.height ?? DEFAULT_CHARACTER_SIZE.height
    const previousCanvas = findDynamicCanvasByKey(context.previousElement, LIVE2D_CANVAS_KEY_ATTR, key)
    const canvas = manager.mountTarget(context.document, key, {
      targetKind: 'character',
      targetId: character.id,
      targetCharacterId: character.id,
      targetCharacterName: character.name,
      source: {
        model: resolved.model,
        assetType: resolved.assetType,
        contentPackageId: resolved.contentPackageId,
        requiredRuntimePackages: resolved.requiredRuntimePackages,
        metadata: resolved.metadata,
      },
      extraPackages: resolved.requiredRuntimePackages,
      visible: character.visible !== false,
      width,
      height,
      expression: resolved.expression,
      motion: resolved.motion,
      params: resolved.params,
      lipSync: resolved.lipSync,
      autoBlink: resolved.autoBlink,
      autoBreath: resolved.autoBreath,
      physics: resolved.physics,
      lookAt: resolved.lookAt,
    }, previousCanvas)

    const container = context.document.createElement('div')
    container.className = 'qua-character-live2d'
    container.setAttribute('data-character-live2d-id', character.id)
    container.setAttribute('data-live2d-model', resolved.model)
    assignData(container, 'data-live2d-expression', resolved.expression)
    assignData(container, 'data-live2d-status', canvas.getAttribute('data-live2d-status'))
    applyDynamicCharacterContainerStyles(container, resolved, width, height)

    container.append(canvas)
    return container
  }

  const makePlaneLayer = (plane: Live2DStagePlane, id: string, order: number) => ({
    id,
    order,
    plane,
    render: (context: QuaWebDomLayerContext, previous?: Node) => renderLive2DStandaloneLayer(context, plane, manager, options, previous),
    update: (context: QuaWebDomLayerContext, node: Node) => updateLive2DStandaloneLayer(context, plane, node, options),
    dispose: (node: Node) => {
      manager.disposeRetiredSubtree(node)
    },
  })

  return defineWebRendererPlugin({
    name: '@quajs/renderer-web/live2d',
    setup(pluginContext) {
      const webContext = pluginContext as QuaWebRendererPluginContext
      manager.bindPluginContext(webContext)
      unregisterCharacterVisual?.()
      unregisterCharacterVisual = registerWebCharacterVisualRenderer(pluginContext.getPipeline(), {
        id: 'live2d',
        canRender: (character, view) => Boolean(resolveCharacterLive2DProjection(character, getLive2DViewProjection(view))),
        render: renderCharacterVisual,
        dispose: node => manager.disposeRetiredSubtree(node),
      })
    },
    destroy() {
      unregisterCharacterVisual?.()
      unregisterCharacterVisual = undefined
      manager.destroy()
    },
    layers: [
      makePlaneLayer('scene', 'live2d-scene', 18),
      makePlaneLayer('subject', 'live2d-subject', 28),
      makePlaneLayer('stage', 'live2d-stage', 35),
    ],
  })
}

export const live2dWebRendererPlugin = createLive2DWebRendererPlugin()

export const LIVE2D_QUI_TAG = 'live2d'

export interface Live2DQuiProps {
  model: string
  assetType?: AssetType
  expression?: string
  motion?: Live2DMotionProjection
  params?: readonly Live2DParameterOverride[]
  lipSync?: Live2DLipSyncConfig
  autoBlink?: boolean
  autoBreath?: boolean
  physics?: boolean
  lookAt?: Live2DLookAtConfig
  contentPackageId?: string
  requiredRuntimePackages?: readonly string[]
  metadata?: Record<string, unknown>
}

/** Typed TSX `<Live2DEmbed />` component wrapping `<Embed type="live2d" />` with full QSS styling. */
export const Live2DEmbed = defineQuiEmbed<Live2DQuiProps>(LIVE2D_QUI_TAG)

export interface Live2DQuiEmbedOptions extends Live2DWebRendererPluginOptions {
  assets?: QuaAssets
  getAssets?: () => QuaAssets | undefined
  pipeline?: Pipeline
  onError?: QuaWebRendererController['reportError']
}

/** Create a `@quajs/quaui/web` `embeds.live2d` handler mounting Live2D canvases inside `<Embed />`. */
export function createLive2DQuiEmbed(options: Live2DQuiEmbedOptions = {}): DomEmbedHandler {
  const manager = new Live2DWebMountManager(options)
  let sequence = 0

  const toTargetState = (
    embed: Parameters<DomEmbedHandler>[1],
    context: Parameters<DomEmbedHandler>[2],
  ): MountedLive2DTargetState | undefined => {
    const embedProps = embed.props || {}
    const model = typeof embedProps.model === 'string' && embedProps.model.trim()
      ? embedProps.model.trim()
      : (typeof embed.src === 'string' ? embed.src.trim() : '')
    if (!model)
      return undefined
    const width = Math.max(1, context.contentBounds.width || context.node.bounds.width || options.defaultInstanceSize?.width || DEFAULT_INSTANCE_SIZE.width)
    const height = Math.max(1, context.contentBounds.height || context.node.bounds.height || options.defaultInstanceSize?.height || DEFAULT_INSTANCE_SIZE.height)
    const metadata = typeof embedProps.metadata === 'object' && embedProps.metadata !== null && !Array.isArray(embedProps.metadata)
      ? embedProps.metadata as Record<string, unknown>
      : undefined
    const requiredRuntimePackages = Array.isArray(embedProps.requiredRuntimePackages)
      ? embedProps.requiredRuntimePackages.filter((item): item is string => typeof item === 'string' && item.length > 0)
      : context.provenance?.requiredRuntimePackages
    return {
      targetKind: 'instance',
      targetId: context.node.id,
      source: {
        model,
        assetType: typeof embedProps.assetType === 'string' ? embedProps.assetType as AssetType : undefined,
        contentPackageId: typeof embedProps.contentPackageId === 'string' ? embedProps.contentPackageId : context.provenance?.contentPackageId,
        requiredRuntimePackages,
        metadata,
      },
      extraPackages: requiredRuntimePackages || runtimePackageCandidatesFromMetadata(metadata) || [],
      visible: context.node.visible !== false,
      width,
      height,
      expression: typeof embedProps.expression === 'string' ? embedProps.expression : undefined,
      motion: typeof embedProps.motion === 'object' && embedProps.motion !== null ? embedProps.motion as Live2DMotionProjection : undefined,
      params: Array.isArray(embedProps.params) ? embedProps.params as readonly Live2DParameterOverride[] : undefined,
      lipSync: typeof embedProps.lipSync === 'object' && embedProps.lipSync !== null ? embedProps.lipSync as Live2DLipSyncConfig : undefined,
      autoBlink: typeof embedProps.autoBlink === 'boolean' ? embedProps.autoBlink : undefined,
      autoBreath: typeof embedProps.autoBreath === 'boolean' ? embedProps.autoBreath : undefined,
      physics: typeof embedProps.physics === 'boolean' ? embedProps.physics : undefined,
      lookAt: typeof embedProps.lookAt === 'object' && embedProps.lookAt !== null ? embedProps.lookAt as Live2DLookAtConfig : undefined,
    }
  }

  const applyCanvasFit = (canvas: HTMLCanvasElement, context: Parameters<DomEmbedHandler>[2]) => {
    canvas.style.objectFit = context.node.style?.objectFit || 'contain'
    if (context.node.style?.objectPosition) {
      canvas.style.objectPosition = `${context.node.style.objectPosition.x * 100}% ${context.node.style.objectPosition.y * 100}%`
    }
  }

  return (container, embed, initialContext) => {
    const mountKey = `qui:${initialContext.node.id}:${++sequence}`
    let mountedCanvas: HTMLCanvasElement | null = null

    const syncMount = (nextEmbed: Parameters<DomEmbedHandler>[1], context: Parameters<DomEmbedHandler>[2]) => {
      manager.syncExternalContext({
        assets: options.getAssets?.() ?? options.assets,
        pipeline: options.pipeline,
        onError: options.onError,
      })
      const state = toTargetState(nextEmbed, context)
      if (!state) {
        if (mountedCanvas) {
          manager.disposeMountIfCanvasMatches(mountKey, mountedCanvas)
          mountedCanvas.remove()
          mountedCanvas = null
        }
        return
      }
      const nextCanvas = manager.mountTarget(container.ownerDocument, mountKey, state, mountedCanvas)
      applyCanvasFit(nextCanvas, context)
      if (nextCanvas !== mountedCanvas) {
        container.replaceChildren(nextCanvas)
        mountedCanvas = nextCanvas
      }
    }

    syncMount(embed, initialContext)
    return {
      update(nextEmbed, nextContext) {
        syncMount(nextEmbed, nextContext)
      },
      dispose() {
        if (mountedCanvas) {
          manager.disposeMountIfCanvasMatches(mountKey, mountedCanvas)
          mountedCanvas.remove()
          mountedCanvas = null
        }
      },
    }
  }
}

function renderLive2DStandaloneLayer(
  context: QuaWebDomLayerContext,
  plane: Live2DStagePlane,
  manager: Live2DWebMountManager,
  options: Live2DWebRendererPluginOptions,
  previous?: Node,
): Node | undefined {
  manager.syncContext(context.controller, context.view)
  const projection = getLive2DViewProjection(context.view)
  const now = Date.now()
  const instances = Object.values(projection?.instances || {})
    .filter(instance => instance.plane === plane && instance.visible !== false)
    .map(instance => projectLive2DInstance(instance, context.view.animations, now))

  if (instances.length === 0) {
    return undefined
  }

  const stageLayout = resolveStageLayout(context.view.layout)
  const layer = context.document.createElement('div')
  layer.className = `qua-live2d-layer qua-live2d-layer--${plane}`
  layer.setAttribute('data-live2d-plane', plane)
  layer.style.position = 'absolute'
  layer.style.inset = '0'
  layer.style.pointerEvents = 'none'

  for (const instance of instances) {
    const key = `instance:${instance.id}`
    const width = instance.width ?? options.defaultInstanceSize?.width ?? DEFAULT_INSTANCE_SIZE.width
    const height = instance.height ?? options.defaultInstanceSize?.height ?? DEFAULT_INSTANCE_SIZE.height
    const speaker = resolveDynamicSpeakingCharacter(context.view, instance.lipSync?.targetCharacterId, instance.speakingCharacterId)
    const previousCanvas = findDynamicCanvasByKey(previous, LIVE2D_CANVAS_KEY_ATTR, key)
    const canvas = manager.mountTarget(context.document, key, {
      targetKind: 'instance',
      targetId: instance.id,
      targetCharacterId: speaker?.id ?? instance.lipSync?.targetCharacterId ?? instance.speakingCharacterId,
      targetCharacterName: speaker?.name,
      source: {
        model: instance.model,
        assetType: instance.assetType,
        contentPackageId: instance.contentPackageId,
        requiredRuntimePackages: instance.requiredRuntimePackages,
        metadata: instance.metadata,
      },
      extraPackages: runtimePackageCandidatesFromMetadata(instance.metadata) || [],
      visible: instance.visible !== false,
      width,
      height,
      expression: instance.expression,
      motion: instance.motion,
      params: instance.params,
      lipSync: instance.lipSync,
      autoBlink: instance.autoBlink,
      autoBreath: instance.autoBreath,
      physics: instance.physics,
      lookAt: instance.lookAt,
    }, previousCanvas)

    const wrapper = context.document.createElement('div')
    wrapper.className = 'qua-live2d-instance'
    wrapper.setAttribute('data-live2d-id', instance.id)
    wrapper.setAttribute('data-live2d-plane', plane)
    wrapper.setAttribute('data-live2d-model', instance.model)
    assignData(wrapper, 'data-live2d-expression', instance.expression)
    assignData(wrapper, 'data-live2d-status', canvas.getAttribute('data-live2d-status'))
    applyDynamicStageInstanceStyles(wrapper, instance, stageLayout.logicalWidth, stageLayout.logicalHeight, width, height)
    wrapper.append(canvas)
    layer.append(wrapper)
  }

  return layer
}

function updateLive2DStandaloneLayer(
  context: QuaWebDomLayerContext,
  plane: Live2DStagePlane,
  node: Node,
  options: Live2DWebRendererPluginOptions,
): void {
  if (!(node instanceof HTMLElement)) {
    return
  }
  const projection = getLive2DViewProjection(context.view)
  if (!projection) {
    return
  }
  const stageLayout = resolveStageLayout(context.view.layout)
  const now = Date.now()
  for (const instance of Object.values(projection.instances || {})) {
    if (instance.plane !== plane) {
      continue
    }
    const wrapper = node.querySelector(`[data-live2d-id="${escapeDynamicAttrSelector(instance.id)}"]`)
    if (!(wrapper instanceof HTMLElement)) {
      continue
    }
    const projected = projectLive2DInstance(instance, context.view.animations, now)
    const width = projected.width ?? options.defaultInstanceSize?.width ?? DEFAULT_INSTANCE_SIZE.width
    const height = projected.height ?? options.defaultInstanceSize?.height ?? DEFAULT_INSTANCE_SIZE.height
    applyDynamicStageInstanceStyles(wrapper, projected, stageLayout.logicalWidth, stageLayout.logicalHeight, width, height)
  }
}

function getLive2DViewProjection(view: Readonly<QuaViewProjection>): Live2DViewProjection | undefined {
  return view.plugins?.[LIVE2D_PLUGIN_ID] as Live2DViewProjection | undefined
}

function createSourceSignature(source: Readonly<Live2DAssetSource>, extraPackages: readonly string[]): string {
  return JSON.stringify({
    model: source.model,
    assetType: source.assetType || '',
    packages: collectDynamicPackageCandidates(source, extraPackages) || [],
  })
}

function resolveMotionIndex(bundle: Live2DLoadedModelBundle, motion: Readonly<Live2DMotionProjection>): number {
  if (typeof motion.index === 'number' && Number.isFinite(motion.index) && motion.index >= 0) {
    return motion.index
  }
  if (motion.name) {
    const groupMotions = bundle.motions[motion.group] || []
    const matched = groupMotions.findIndex(item => item.name === motion.name)
    if (matched >= 0) {
      return matched
    }
  }
  return 0
}
