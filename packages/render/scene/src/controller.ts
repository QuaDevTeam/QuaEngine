import type {
  AssetChange,
  AssetData,
  AssetPipelineDomain,
  AssetType,
  BundleManifest,
  LoadAssetOptions,
  QuaAssets,
} from '@quajs/assets'
import type { Pipeline } from '@quajs/pipeline'
import type { AudioLiveEffectState, AudioTrackEventPayload } from '@quajs/plugin-audio/contracts'
import type {
  LogicToRenderPayload,
  QuaViewProjection,
  RendererAdvanceInterceptor,
  RendererPlugin,
  RendererPluginContext,
  RenderErrorPayload,
} from '@quajs/render-core'
import type { SceneHost, SceneHostAudioHandle, SceneHostAudioSpatial, SceneHostInputEvent, SceneHostNode, SceneHostResource, SceneHostResourceKind } from '@quajs/scene-host'
import type {
  SceneRendererAnimationSync,
  SceneRendererHostContext,
  SceneRendererPlugin,
  SceneRendererSnapshot,
  SceneRendererSnapshotListener,
} from './types'
import { isAssetAffectedByChange } from '@quajs/assets'
import { AudioRenderToLogicEvents, emitAudioRenderToLogic } from '@quajs/plugin-audio/contracts'
import { isQuaAudioPointer, parseQuaAudioPointer } from '@quajs/quaaudio/header'
import {
  clientPointToStageLogical,
  createQuaErrorPayload,
  createRendererActions,
  emitRenderToLogic,
  LogicToRenderEvents,
  onLogicToRender,
  onRenderToLogic,
  projectStageMotion,
  RendererPluginHost,
  RenderToLogicEvents,
  resolveStageLayout,
} from '@quajs/render-core'
import { assetLookupKey } from './asset-lookups'
import { emptySceneView } from './defaults'
import { CancelledProjection } from './projection-failures'

const SCENE_NATIVE_ASSET_DOMAINS = new Set<AssetPipelineDomain>(['images', 'characters', 'audio', 'video', 'fonts'])

export interface QuaSceneRendererOptions {
  host: SceneHost
  pipeline: Pipeline
  assets?: QuaAssets
  initialView?: QuaViewProjection
  plugins?: readonly (RendererPlugin | SceneRendererPlugin)[]
  autoReady?: boolean
  rendererId?: string
}

export class QuaSceneRendererController {
  readonly actions: ReturnType<typeof createRendererActions>

  private readonly host: SceneHost
  private pipeline: Pipeline
  private assets?: QuaAssets
  private projection: QuaViewProjection
  private revision = 0
  private assetRevision = 0
  private snapshot: SceneRendererSnapshot
  private readonly plugins: readonly (RendererPlugin | SceneRendererPlugin)[]
  private readonly autoReady: boolean
  private readonly rendererId?: string
  private readonly listeners = new Set<SceneRendererSnapshotListener>()
  private readonly advanceInterceptors = new Set<RendererAdvanceInterceptor>()
  private readonly animationSyncs = new Set<SceneRendererAnimationSync>()
  private readonly pipelineUnsubscribers: Array<() => void> = []
  private pluginHost?: RendererPluginHost
  private subscribedAssets?: QuaAssets
  private started = false
  private lifecycle = 0
  private startTask?: Promise<void>
  private stageRoot?: SceneHostNode
  private sceneRoot?: SceneHostNode
  private cameraRoot?: SceneHostNode
  private readonly layers = new Map<string, SceneHostNode>()
  private readonly layerOrders = new Map<string, number>()
  private readonly layerResources = new Map<string, Map<string, SceneHostResource>>()
  private readonly materializedResources = new Map<string, { resource: SceneHostResource, refs: number }>()
  private readonly pendingResources = new Map<string, Promise<SceneHostResource | undefined>>()
  private readonly trackedAssets = new Map<string, { type: AssetType, name: string, revision: number }>()
  private readonly resolvedAssets = new Map<string, { resourceId: string, revision: number }>()
  private readonly handledAssetChanges = new WeakSet<object>()
  private layoutDisposer?: () => void
  private readonly audioHandles = new Map<string, Map<string, SceneAudioRuntimeHandle>>()
  private readonly audioDisposals = new Set<Promise<void>>()
  private readonly warnedAudioCapabilities = new Set<string>()
  private animationFrame: number | undefined
  private audioFrame: number | undefined
  private retiringAudioSeq = 0
  private readonly pendingAssetWaitFrames = new Map<number, () => void>()
  private readonly keyInterceptors = new Set<(event: SceneHostInputEvent) => boolean | Promise<boolean>>()
  private appliedFrameRate?: number

  /** The assets and the pipeline both announce a change, with the same object. */
  private readonly refreshAssets = (change: AssetChange) => {
    if (this.handledAssetChanges.has(change))
      return
    this.handledAssetChanges.add(change)
    this.invalidateAssets(change)
    this.refresh()
  }

  constructor(options: QuaSceneRendererOptions) {
    this.host = options.host
    this.pipeline = options.pipeline
    this.assets = options.assets
    this.projection = options.initialView || emptySceneView()
    this.plugins = options.plugins || []
    this.autoReady = options.autoReady !== false
    this.rendererId = options.rendererId
    this.actions = createRendererActions(
      () => this.requirePipeline(),
      { handleAdvance: source => this.handleAdvanceInterceptors(source) },
    )
    this.snapshot = this.createSnapshot()
  }

  getSnapshot(): SceneRendererSnapshot {
    return this.snapshot
  }

  getPipeline(): Pipeline {
    return this.pipeline
  }

  getAssets(): QuaAssets | undefined {
    return this.assets
  }

  getViewState(): Readonly<QuaViewProjection> {
    return this.projection
  }

  subscribe(listener: SceneRendererSnapshotListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  registerAdvanceInterceptor(interceptor: RendererAdvanceInterceptor): () => void {
    this.advanceInterceptors.add(interceptor)
    return () => this.advanceInterceptors.delete(interceptor)
  }

  async start(): Promise<void> {
    if (this.startTask)
      return this.startTask
    if (this.started)
      return
    const task = this.startRenderer()
    this.startTask = task
    try {
      await task
    }
    finally {
      if (this.startTask === task)
        this.startTask = undefined
    }
  }

  private async startRenderer(): Promise<void> {
    this.started = true
    const lifecycle = ++this.lifecycle
    const pluginHost = new RendererPluginHost(this.plugins)
    this.pluginHost = pluginHost
    try {
      this.getRootNode()
      this.subscribePipeline()
      this.subscribeAssets()
      this.layoutDisposer = this.host.nodes.onLayoutChange?.(() => {
        if (this.started) {
          this.refresh()
          this.runAnimationSyncs()
        }
      })
      await pluginHost.init(this.createPluginContext())
      if (!this.started || this.lifecycle !== lifecycle) {
        await pluginHost.destroy()
        return
      }
      this.refresh()
      if (this.autoReady)
        await this.actions.ready()
    }
    catch (error) {
      if (this.lifecycle === lifecycle)
        await this.destroy()
      await this.reportError(error, {
        message: 'Scene renderer initialization failed.',
        phase: 'renderer-scene:start',
      })
      throw error
    }
  }

  async destroy(): Promise<void> {
    const wasStarted = this.started
    this.started = false
    this.lifecycle += 1
    this.pendingResources.clear()
    this.resolvedAssets.clear()
    this.layoutDisposer?.()
    this.layoutDisposer = undefined
    this.cleanupPipelineSubscriptions()
    this.cleanupAssetSubscription()
    this.cancelAnimationFrameLoop()
    this.cancelAudioFrameLoop()
    for (const [frameId, resolve] of [...this.pendingAssetWaitFrames.entries()]) {
      this.host.scheduler.cancelFrame(frameId)
      this.pendingAssetWaitFrames.delete(frameId)
      resolve()
    }
    await this.pluginHost?.destroy()
    this.pluginHost = undefined
    this.advanceInterceptors.clear()
    this.keyInterceptors.clear()
    this.animationSyncs.clear()
    for (const layerId of [...this.layers.keys()]) {
      this.clearLayer(layerId)
    }
    for (const layerId of [...this.audioHandles.keys()]) {
      this.releaseAudioHandles(layerId)
    }
    await Promise.all(this.audioDisposals)
    for (const layerId of [...this.layerResources.keys()])
      this.releaseLayerResources(layerId)
    // In-flight projection/audio creation owns the remaining leases and releases
    // them when cancellation completes. Do not free native assets underneath it.
    if (this.stageRoot) {
      this.host.nodes.destroyNode(this.stageRoot)
      this.stageRoot = undefined
    }
    this.sceneRoot = undefined
    this.cameraRoot = undefined

    if (wasStarted) {
      await emitRenderToLogic(this.pipeline, RenderToLogicEvents.RENDER_DESTROYED, { timestamp: this.host.runtime.now() })
    }
  }

  setView(view: QuaViewProjection): void {
    this.projection = view
    this.refresh()
  }

  setAssets(assets: QuaAssets | undefined): void {
    if (assets === this.assets)
      return
    this.cleanupAssetSubscription()
    this.assets = assets
    if (this.started) {
      this.subscribeAssets()
    }
    this.invalidateAssets()
    this.refresh()
  }

  refresh(): void {
    this.revision += 1
    const frameRate = this.projection.renderer?.targetFrameRate ?? 0
    if (this.started && frameRate !== this.appliedFrameRate) {
      this.host.runtime.setTargetFrameRate?.(frameRate)
      this.appliedFrameRate = frameRate
    }
    for (const [id, node] of this.layers) {
      if (captureRoleForLayer(id) !== 'scene')
        this.host.nodes.setNodeVisible(node, this.projection.ui.visible !== false)
    }
    if (this.started)
      this.applyStageLayout()
    this.publish()
    this.scheduleAnimationFrameLoop()
  }

  async reportError(error: unknown, payload: Partial<RenderErrorPayload> = {}): Promise<void> {
    const next = createQuaErrorPayload(error, {
      source: 'renderer',
      severity: 'error',
      recoverable: true,
      ...payload,
      metadata: {
        ...(payload.metadata || {}),
        rendererId: payload.rendererId || this.rendererId,
      },
    }) as RenderErrorPayload
    if (payload.rendererId || this.rendererId) {
      next.rendererId = payload.rendererId || this.rendererId
    }
    if (payload.pluginName) {
      next.pluginName = payload.pluginName
    }
    await emitRenderToLogic(this.requirePipeline(), RenderToLogicEvents.RENDER_ERROR, next).catch((emitError) => {
      this.host.runtime.warn?.('[quajs:renderer-scene] Failed to emit renderer error.', { error: String(emitError) })
    })
  }

  private subscribePipeline(): void {
    this.cleanupPipelineSubscriptions()
    this.pipelineUnsubscribers.push(onLogicToRender(this.pipeline, LogicToRenderEvents.VIEW_UPDATE, (payload) => {
      this.projection = payload.view
      this.refresh()
    }))
    this.pipelineUnsubscribers.push(onLogicToRender(this.pipeline, LogicToRenderEvents.ASSET_CHANGED, (change) => {
      this.refreshAssets((typeof change === 'object' && change !== null ? change : {}) as AssetChange)
    }))
    this.pipelineUnsubscribers.push(onLogicToRender(this.pipeline, LogicToRenderEvents.RUNTIME_PACKAGE_PLUGIN, (payload) => {
      this.host.runtime.warn?.('Scene renderer ignores dynamic runtime renderer plugin manifests.', {
        packageId: payload.packageId,
      })
    }))
  }

  private subscribeAssets(): void {
    this.cleanupAssetSubscription()
    if (!this.assets)
      return
    this.assets.on('asset:changed', this.refreshAssets)
    this.subscribedAssets = this.assets
  }

  private cleanupPipelineSubscriptions(): void {
    while (this.pipelineUnsubscribers.length > 0) {
      this.pipelineUnsubscribers.pop()?.()
    }
  }

  private cleanupAssetSubscription(): void {
    this.subscribedAssets?.off('asset:changed', this.refreshAssets)
    this.subscribedAssets = undefined
  }

  /** Without a change, every asset may be different. */
  private invalidateAssets(change?: AssetChange): void {
    this.assetRevision += 1
    for (const asset of this.trackedAssets.values()) {
      if (!change || isAssetAffectedByChange(change, asset.type, asset.name))
        asset.revision = this.assetRevision
    }
  }

  private trackAsset(type: AssetType, name: string): number {
    const key = assetLookupKey(type, name)
    let asset = this.trackedAssets.get(key)
    if (!asset) {
      asset = { type, name, revision: this.assetRevision }
      this.trackedAssets.set(key, asset)
    }
    return asset.revision
  }

  private publish(): void {
    this.snapshot = this.createSnapshot()
    for (const listener of this.listeners) {
      try {
        listener(this.snapshot)
      }
      catch (error) {
        void this.reportError(error, {
          message: 'Scene renderer snapshot listener failed.',
          phase: 'renderer-scene:snapshot',
        })
      }
    }
  }

  private createSnapshot(): SceneRendererSnapshot {
    return {
      pipeline: this.pipeline,
      assets: this.assets,
      view: this.projection,
      revision: this.revision,
      assetRevision: this.assetRevision,
      actions: this.actions,
      stageLayout: this.resolveStageLayout(),
    }
  }

  private createPluginContext(): Omit<RendererPluginContext, 'addDisposer'> {
    const base = {
      getPipeline: () => this.requirePipeline(),
      getViewState: () => this.projection,
      refresh: () => this.refresh(),
      emitRenderToLogic: (type, payload) => emitRenderToLogic(this.requirePipeline(), type as never, payload as never),
      onLogicToRender: (type, handler) => onLogicToRender(this.requirePipeline(), type as never, handler as never),
      onRenderToLogic: (type, handler) => onRenderToLogic(this.requirePipeline(), type as never, handler as never),
      reportError: (error, payload) => this.reportError(error, payload),
    } satisfies Omit<RendererPluginContext, 'addDisposer'>
    return {
      ...base,
      scene: this.createSceneContext(),
    } as Omit<RendererPluginContext, 'addDisposer'>
  }

  private createSceneContext(): SceneRendererHostContext {
    const getAssets = () => this.assets
    const lifecycle = this.lifecycle
    const check = () => {
      if (!this.started || this.lifecycle !== lifecycle)
        throw new CancelledProjection('Scene renderer context is no longer active.')
    }
    return {
      host: this.host,
      get assets() {
        return getAssets()
      },
      rendererId: this.rendererId,
      getAssetRevision: () => this.assetRevision,
      trackAsset: (type, name) => this.trackAsset(type, name),
      subscribe: listener => this.subscribe(listener),
      getViewState: () => this.projection,
      getActions: () => this.actions,
      registerAdvanceInterceptor: interceptor => this.registerAdvanceInterceptor(interceptor),
      registerKeyInterceptor: (interceptor) => {
        this.keyInterceptors.add(interceptor)
        return () => this.keyInterceptors.delete(interceptor)
      },
      interceptKey: async (event) => {
        for (const interceptor of this.keyInterceptors) {
          if (await interceptor(event))
            return true
        }
        return false
      },
      registerAnimationSync: sync => this.registerAnimationSync(sync),
      getStageLayout: () => this.resolveStageLayout(),
      waitForAssets: async () => {
        if (!this.started)
          return
        // Other projection tasks enqueue resource reads during this update.
        await new Promise<void>((resolve) => {
          let frameId: number | undefined
          const finish = () => {
            if (frameId !== undefined)
              this.pendingAssetWaitFrames.delete(frameId)
            resolve()
          }
          frameId = this.host.scheduler.requestFrame(finish)
          if (frameId !== undefined)
            this.pendingAssetWaitFrames.set(frameId, finish)
        })
        while (this.started && this.pendingResources.size) await Promise.allSettled([...this.pendingResources.values()])
        await Promise.resolve()
      },
      getRootNode: () => {
        check()
        return this.getRootNode()
      },
      getLayerNode: (id, kind, order) => {
        check()
        return this.getLayerNode(id, kind, order)
      },
      clearLayer: id => this.clearLayer(id),
      resolveAsset: (type, name, options) => this.resolveAsset(type, name, options),
      releaseAsset: resource => this.releaseMaterializedResource(resource.id),
      releaseLayerResources: id => this.releaseLayerResources(id),
      setLayerResource: (layerId, key, resource) => this.setLayerResource(layerId, key, resource),
      syncAudioHandle: (layerId, key, resource, options, isCurrent) => this.syncAudioHandle(layerId, key, resource, options, isCurrent),
      releaseAudioHandles: (layerId, activeKeys) => this.releaseAudioHandles(layerId, activeKeys),
      interruptAudioTracks: (kind, source) => this.interruptAudioTracks(kind, source),
      captureStage: (options, policy) => this.captureStage(options, policy),
      emitRenderToLogic: (type, payload) => emitRenderToLogic(this.requirePipeline(), type as never, payload as never),
      refresh: () => this.refresh(),
      reportWarning: (message, metadata) => this.host.runtime.warn?.(message, metadata),
      reportError: (error, payload) => this.reportError(error, payload),
    }
  }

  private requirePipeline(): Pipeline {
    return this.pipeline
  }

  private async handleAdvanceInterceptors(source?: string): Promise<boolean> {
    for (const interceptor of Array.from(this.advanceInterceptors)) {
      if (await interceptor(source))
        return true
    }
    return false
  }

  private registerAnimationSync(sync: SceneRendererAnimationSync): () => void {
    this.animationSyncs.add(sync)
    this.scheduleAnimationFrameLoop()
    return () => {
      this.animationSyncs.delete(sync)
      if (this.animationSyncs.size === 0 && !this.hasRunningAnimations()) {
        this.cancelAnimationFrameLoop()
      }
    }
  }

  private scheduleAnimationFrameLoop(): void {
    this.cancelAnimationFrameLoop()
    if (!this.started || !this.hasRunningAnimations())
      return

    this.animationFrame = this.host.scheduler.requestFrame(() => {
      this.animationFrame = undefined
      if (!this.started)
        return
      this.applyStageLayout()
      this.runAnimationSyncs()
      this.scheduleAnimationFrameLoop()
    })
  }

  private cancelAnimationFrameLoop(): void {
    if (this.animationFrame !== undefined) {
      this.host.scheduler.cancelFrame(this.animationFrame)
      this.animationFrame = undefined
    }
  }

  private runAnimationSyncs(): void {
    for (const sync of Array.from(this.animationSyncs)) {
      try {
        void Promise.resolve(sync()).catch(error => this.reportError(error, {
          message: 'Scene renderer animation sync failed.',
          phase: 'renderer-scene:animation-sync',
        }))
      }
      catch (error) {
        void this.reportError(error, {
          message: 'Scene renderer animation sync failed.',
          phase: 'renderer-scene:animation-sync',
        })
      }
    }
  }

  private hasRunningAnimations(): boolean {
    return this.projection.animations.some(animation => animation.state === 'running')
  }

  private resolveStageLayout() {
    const size = this.host.nodes.getContainerSize()
    return resolveStageLayout(this.projection.layout, {
      width: size.width,
      height: size.height,
      devicePixelRatio: this.host.nodes.getDevicePixelRatio?.(),
      safeAreaInsets: this.host.nodes.getSafeAreaInsets?.(),
    })
  }

  private applyStageLayout(): void {
    const stage = this.getRootNode()
    const layout = this.resolveStageLayout()
    const { stage: stageMotion, camera } = projectStageMotion(this.projection, this.host.runtime.now())
    this.host.nodes.setNodeTransform(stage, {
      x: layout.viewportX,
      y: layout.viewportY,
      width: layout.logicalWidth,
      height: layout.logicalHeight,
      scaleX: layout.scale,
      scaleY: layout.scale,
      clip: { x: 0, y: 0, width: layout.logicalWidth, height: layout.logicalHeight },
    })
    this.host.nodes.setNodeMetadata?.(stage, {
      logicalWidth: layout.logicalWidth,
      logicalHeight: layout.logicalHeight,
      scale: layout.scale,
      safeArea: layout.safeArea,
    })
    this.host.nodes.setNodeTransform(this.getSceneRoot(), {
      ...motionTransform(stageMotion),
      width: layout.logicalWidth,
      height: layout.logicalHeight,
    })
    const cameraX = numberOrDefault(camera?.x, 0)
    const cameraY = numberOrDefault(camera?.y, 0)
    const cameraRotation = numberOrDefault(camera?.rotation, 0)
    this.host.nodes.setNodeTransform(this.getCameraRoot(), {
      ...motionTransform(camera),
      x: -cameraX,
      y: -cameraY,
      rotation: -cameraRotation,
      width: layout.logicalWidth,
      height: layout.logicalHeight,
    })
    this.host.nodes.setNodeMetadata?.(this.getSceneRoot(), {
      motion: stageMotion,
    })
    this.host.nodes.setNodeMetadata?.(this.getCameraRoot(), {
      motion: camera,
    })
  }

  private getRootNode(): SceneHostNode {
    if (!this.stageRoot) {
      this.stageRoot = this.host.nodes.createNode('stage', {
        name: 'qua-stage',
        parent: this.host.nodes.getRootNode(),
      })
    }
    return this.stageRoot
  }

  private getSceneRoot(): SceneHostNode {
    if (!this.sceneRoot) {
      this.sceneRoot = this.host.nodes.createNode('scene', {
        name: 'qua-scene',
        parent: this.getRootNode(),
      })
      this.host.nodes.setNodeTransform(this.sceneRoot, {
        width: this.resolveStageLayout().logicalWidth,
        height: this.resolveStageLayout().logicalHeight,
      })
    }
    return this.sceneRoot
  }

  private getCameraRoot(): SceneHostNode {
    if (!this.cameraRoot) {
      this.cameraRoot = this.host.nodes.createNode('camera', {
        name: 'qua-camera',
        parent: this.getSceneRoot(),
      })
      this.host.nodes.setNodeTransform(this.cameraRoot, {
        width: this.resolveStageLayout().logicalWidth,
        height: this.resolveStageLayout().logicalHeight,
      })
    }
    return this.cameraRoot
  }

  private getLayerNode(id: string, kind = 'layer', order = 0): SceneHostNode {
    const existing = this.layers.get(id)
    if (existing) {
      // Animation frames ask again and again. What a plugin set on the layer since stays.
      if (this.layerOrders.get(id) !== order) {
        this.layerOrders.set(id, order)
        this.host.nodes.setNodeTransform(existing, { zIndex: order })
        this.host.nodes.setNodeMetadata?.(existing, { layerId: id, order, captureRole: captureRoleForLayer(id) })
      }
      if (captureRoleForLayer(id) !== 'scene')
        this.host.nodes.setNodeVisible(existing, this.projection.ui.visible !== false)
      return existing
    }
    const node = this.host.nodes.createNode(kind, {
      name: `qua-${id}`,
      parent: this.getCameraRoot(),
    })
    this.host.nodes.setNodeTransform(node, { zIndex: order })
    this.host.nodes.setNodeMetadata?.(node, { layerId: id, order, captureRole: captureRoleForLayer(id) })
    this.layers.set(id, node)
    this.layerOrders.set(id, order)
    if (captureRoleForLayer(id) !== 'scene')
      this.host.nodes.setNodeVisible(node, this.projection.ui.visible !== false)
    return node
  }

  private clearLayer(id: string): void {
    const layer = this.layers.get(id)
    if (layer) {
      this.host.nodes.destroyNode(layer)
      this.layers.delete(id)
      this.layerOrders.delete(id)
    }
    this.releaseLayerResources(id)
  }

  private async resolveAsset(
    type: AssetType,
    name: string | undefined,
    options: { targetPackageId?: string } = {},
  ): Promise<SceneHostResource | undefined> {
    if (!name || !this.assets)
      return undefined
    const lifecycle = this.lifecycle
    const revision = this.trackAsset(type, name)
    const isCurrent = () => this.started && this.lifecycle === lifecycle && this.trackAsset(type, name) === revision
    const lookup = JSON.stringify([type, name, options.targetPackageId])
    const resolved = this.resolvedAssets.get(lookup)
    const loaded = resolved?.revision === revision ? this.materializedResources.get(resolved.resourceId) : undefined
    if (loaded) {
      loaded.refs += 1
      return loaded.resource
    }
    const resource = await this.resolveNativeAsset(type, name, options, revision, isCurrent)
      || await this.resolvePackagedAsset(this.assets, type, name, options, revision, isCurrent)
    if (resource && isCurrent())
      this.resolvedAssets.set(lookup, { resourceId: resource.id, revision })
    return resource
  }

  private async resolvePackagedAsset(
    assets: QuaAssets,
    type: AssetType,
    name: string,
    options: { targetPackageId?: string },
    revision: number,
    isCurrent: () => boolean,
  ): Promise<SceneHostResource | undefined> {
    if (!isCurrent())
      return undefined
    const asset = await assets.getAsset(type, name, options)
    if (!isCurrent())
      return undefined
    let metadata: Record<string, unknown> | undefined = asset.mediaMetadata
      ? { ...(asset.mediaMetadata as unknown as Record<string, unknown>) }
      : undefined
    if (type === 'audio' && isQuaAudioPointer(asset.data)) {
      const globalBridge = globalThis as {
        __quaHasQuaAudioBank?: (key: string) => boolean
        __quaMountQuaAudioBank?: (key: string, bytes: Uint8Array) => boolean | Promise<boolean>
      }
      if (typeof globalBridge.__quaMountQuaAudioBank === 'function') {
        const ptr = parseQuaAudioPointer(asset.data)
        const bankDataName = ptr.bankPath.startsWith('data/') ? ptr.bankPath.slice(5) : ptr.bankPath
        // Every version of a package names its bank alike, so the version keeps an upgrade from playing the old one.
        const bankKey = `${asset.bundleVersionKey || options.targetPackageId || 'default'}::${ptr.bankPath}`
        if (!globalBridge.__quaHasQuaAudioBank?.(bankKey)) {
          const bankAsset = await assets.getAsset('data', bankDataName, options)
          if (!isCurrent())
            return undefined
          await globalBridge.__quaMountQuaAudioBank(bankKey, bankAsset.data)
        }
        metadata = {
          ...(metadata || {}),
          quaAudioBankKey: bankKey,
        }
      }
    }
    const cacheKey = `${asset.id}:${resourceKindForAsset(asset)}${contentVersion(asset.hash, revision)}`
    return this.acquireResource(cacheKey, () => this.host.assets.createResource(resourceKindForAsset(asset), asset.data, {
      id: cacheKey,
      source: asset.path || asset.name,
      mimeType: asset.mimeType,
      metadata,
    }))
  }

  private async acquireResource(key: string, create: () => Promise<SceneHostResource | undefined>): Promise<SceneHostResource | undefined> {
    let pending = this.pendingResources.get(key)
    if (!pending && !this.materializedResources.has(key)) {
      const lifecycle = this.lifecycle
      pending = create().then((resource) => {
        if (!resource)
          return undefined
        if (lifecycle !== this.lifecycle || !this.started) {
          this.host.assets.releaseResource(resource)
          return undefined
        }
        this.materializedResources.set(key, { resource, refs: 0 })
        return resource
      }).finally(() => {
        if (this.pendingResources.get(key) === pending)
          this.pendingResources.delete(key)
      })
      this.pendingResources.set(key, pending)
    }
    if (pending)
      await pending
    const ref = this.materializedResources.get(key)
    if (!ref)
      return undefined
    ref.refs += 1
    return ref.resource
  }

  private async resolveNativeAsset(
    type: AssetType,
    name: string,
    options: LoadAssetOptions,
    revision: number,
    isCurrent: () => boolean,
  ): Promise<SceneHostResource | undefined> {
    const assets = this.assets
    if (!assets?.getAssetManifestRecord || !assets.getBundleManifest)
      return undefined
    const record = await assets.getAssetManifestRecord(type, name, options)
    if (!record)
      return undefined
    const manifest = await assets.getBundleManifest(record.bundleVersionKey || record.bundleName || record.logicalBundleName || '')
    if (!isCurrent() || !manifest || !usesSceneNativeAsset(manifest, type))
      return undefined

    if (!this.host.assets.loadResource) {
      this.host.runtime.warn?.('Scene hybrid native asset requested but the host does not expose assets.loadResource; falling back to QPK bytes.', {
        type,
        name,
        source: record.path,
      })
      return undefined
    }

    const kind = resourceKindForAssetType(type)
    const cacheKey = `${record.id}:${kind}:native${contentVersion(record.hash, revision)}`
    let resource: SceneHostResource | undefined
    try {
      resource = await this.acquireResource(cacheKey, () => this.host.assets.loadResource!(kind, record.path, {
        id: cacheKey,
        mimeType: record.mimeType,
        metadata: record.mediaMetadata,
      }))
    }
    catch (error) {
      this.host.runtime.warn?.('Scene hybrid native asset load failed; falling back to QPK bytes.', {
        type,
        name,
        source: record.path,
        error: error instanceof Error ? error.message : String(error),
      })
      return undefined
    }
    if (!resource) {
      this.host.runtime.warn?.('Scene hybrid native asset could not be loaded by the host; falling back to QPK bytes.', {
        type,
        name,
        source: record.path,
      })
      return undefined
    }

    return resource
  }

  private setLayerResource(layerId: string, key: string, resource?: SceneHostResource): void {
    const resources = this.layerResources.get(layerId) || new Map<string, SceneHostResource>()
    const previous = resources.get(key)
    if (previous && previous.id === resource?.id) {
      this.releaseMaterializedResource(resource.id)
      return
    }
    if (previous && previous.id !== resource?.id) {
      this.releaseMaterializedResource(previous.id)
      resources.delete(key)
    }
    if (resource) {
      resources.set(key, resource)
    }
    if (resources.size > 0) {
      this.layerResources.set(layerId, resources)
    }
    else {
      this.layerResources.delete(layerId)
    }
  }

  private releaseLayerResources(layerId: string): void {
    const resources = this.layerResources.get(layerId)
    if (!resources)
      return
    for (const resource of resources.values()) {
      this.releaseMaterializedResource(resource.id)
    }
    this.layerResources.delete(layerId)
  }

  private releaseMaterializedResource(resourceId: string): void {
    const ref = this.materializedResources.get(resourceId)
    if (!ref)
      return
    ref.refs -= 1
    if (ref.refs <= 0) {
      this.materializedResources.delete(resourceId)
      this.host.assets.releaseResource(ref.resource)
    }
  }

  private async syncAudioHandle(
    layerId: string,
    key: string,
    resource: SceneHostResource,
    options: {
      loop?: boolean
      volume?: number
      playbackRate?: number
      bus?: string
      playing?: boolean
      playAt?: number
      state?: string
      fadeInMs?: number
      fadeOutMs?: number
      crossfadeMs?: number
      seekMs?: number
      offsetMs?: number
      eq?: readonly unknown[]
      effects?: readonly AudioLiveEffectState[]
      spatial?: SceneHostAudioSpatial
      automation?: readonly Record<string, unknown>[]
      interruptible?: boolean
      endedPayload?: AudioTrackEventPayload
    },
    isCurrent: () => boolean = () => true,
  ): Promise<SceneHostAudioHandle> {
    const handles = this.audioHandles.get(layerId) || new Map<string, SceneAudioRuntimeHandle>()
    const existing = handles.get(key)
    const volume = options.volume ?? 1
    const loop = options.loop ?? false
    if (existing && existing.resource.id === resource.id) {
      let newStart = false
      if (existing.releasing) {
        existing.releasing = false
        this.clearAudioReleaseTimer(existing)
        // The track had left the view, so asking for it again plays it again. A loop that is still fading out just carries on.
        newStart = !loop || Boolean(existing.interrupted) || existing.nativeState === 'ended'
        if (newStart) {
          existing.interrupted = false
          existing.endedNotified = false
        }
      }
      newStart ||= options.playAt !== existing.options.playAt
        || options.endedPayload?.lineId !== existing.endedPayload?.lineId
        || options.endedPayload?.chapterId !== existing.endedPayload?.chapterId
      if (newStart) {
        const retiredSameResource = !loop
          && options.bus === 'voice'
          && this.retireAudioHandleWithFade(layerId, key, existing, handles)
        if (!retiredSameResource) {
          await existing.handle.stop()
          if (existing.disposed || !isCurrent())
            return existing.handle
          existing.nativeState = 'stopped'
          existing.lastSeekMs = undefined
          existing.pausedPositionMs = undefined
        }
      }
      if (handles.get(key) === existing) {
        const nextSignature = audioRuntimeSignature(resource, options)
        if (existing.signature !== nextSignature) {
          existing.interrupted = false
          existing.signature = nextSignature
          if (existing.nativeState === 'ended')
            existing.nativeState = undefined
          existing.endedNotified = false
        }
        this.updateAudioRuntimeState(existing, options, volume, loop)
        existing.handle.setLoop(loop)
        this.applyAudioPlaybackRate(existing.handle, options.playbackRate ?? 1, key)
        this.applyAudioTrackEq(existing, key)
        this.applyAudioTrackEffects(existing, key)
        this.applyAudioTrackSpatial(existing, key)
        existing.endedPayload = options.endedPayload
        await this.applyAudioSeek(existing, key)
        if (existing.disposed || !isCurrent())
          return existing.handle
        this.applyAudioRuntimeVolume(existing)
        if (isCurrent())
          await this.applyAudioPlayback(existing, key)
        this.scheduleAudioFrameLoop()
        return existing.handle
      }
    }
    if (existing && handles.get(key) === existing) {
      if (!this.retireAudioHandleWithFade(layerId, key, existing, handles)) {
        handles.delete(key)
        await this.disposeAudioRecord(existing)
        this.setLayerResource(layerId, key, undefined)
      }
    }
    if (!this.started || !isCurrent())
      throw new CancelledProjection('Scene audio intent is no longer active.')
    const lifecycle = this.lifecycle
    const resourceRef = this.materializedResources.get(resource.id)
    if (resourceRef)
      resourceRef.refs += 1
    let handle: SceneHostAudioHandle
    try {
      handle = await this.host.audio.createAudioHandle(resource, {
        id: key,
        loop,
        volume,
        playbackRate: options.playbackRate,
        bus: options.bus,
        spatial: options.spatial,
      })
    }
    catch (error) {
      this.releaseMaterializedResource(resource.id)
      throw error
    }
    if (!this.started || lifecycle !== this.lifecycle || !isCurrent()) {
      try {
        await handle.stop()
      }
      finally {
        try {
          await handle.dispose()
        }
        finally {
          this.releaseMaterializedResource(resource.id)
        }
      }
      throw new CancelledProjection('Scene audio creation was cancelled by renderer teardown or a newer view.')
    }
    const record: SceneAudioRuntimeHandle = {
      handle,
      resource,
      options: { ...options, volume, loop },
      signature: audioRuntimeSignature(resource, options),
      createdAt: this.host.runtime.now(),
      endedPayload: options.endedPayload,
    }
    this.updateAudioRuntimeState(record, options, volume, loop, { created: true })
    record.endedDisposer = handle.onEnded?.(() => this.notifyAudioEnded(record))
    handles.set(key, record)
    this.audioHandles.set(layerId, handles)
    try {
      this.applyAudioPlaybackRate(handle, options.playbackRate ?? 1, key)
      this.applyAudioTrackEq(record, key)
      this.applyAudioTrackEffects(record, key)
      this.applyAudioTrackSpatial(record, key)
      await this.applyAudioSeek(record, key)
      if (!record.disposed) {
        this.applyAudioRuntimeVolume(record)
        if (isCurrent())
          await this.applyAudioPlayback(record, key)
        this.scheduleAudioFrameLoop()
      }
    }
    catch (error) {
      if (handles.get(key) === record)
        handles.delete(key)
      await this.disposeAudioRecord(record)
      this.setLayerResource(layerId, key, undefined)
      throw error
    }
    return handle
  }

  private disposeAudioRecord(record: SceneAudioRuntimeHandle): Promise<void> {
    if (record.disposal)
      return record.disposal
    record.disposed = true
    record.endedDisposer?.()
    this.clearAudioStartTimer(record)
    this.clearAudioReleaseTimer(record)
    const task = (async () => {
      try {
        try {
          await record.handle.stop()
        }
        finally {
          await record.handle.dispose()
        }
      }
      catch (error) {
        await this.reportError(error, { message: 'Scene audio disposal failed.', phase: 'renderer-scene:audio-dispose' })
      }
      finally {
        this.releaseMaterializedResource(record.resource.id)
      }
    })().finally(() => this.audioDisposals.delete(task))
    record.disposal = task
    this.audioDisposals.add(task)
    return task
  }

  private releaseAudioHandles(layerId: string, activeKeys?: readonly string[]): void {
    const handles = this.audioHandles.get(layerId)
    if (!handles)
      return
    const active = activeKeys ? new Set(activeKeys) : undefined
    for (const [key, record] of [...handles.entries()]) {
      if (active?.has(key))
        continue
      if (active && this.releaseAudioHandleWithFade(layerId, key, record, handles))
        continue
      void this.disposeAudioRecord(record)
      this.setLayerResource(layerId, key, undefined)
      handles.delete(key)
    }
    if (handles.size === 0) {
      this.audioHandles.delete(layerId)
    }
    this.scheduleAudioFrameLoop()
  }

  private releaseAudioHandleWithFade(
    layerId: string,
    key: string,
    record: SceneAudioRuntimeHandle,
    handles: Map<string, SceneAudioRuntimeHandle>,
  ): boolean {
    if (record.releasing)
      return true
    const duration = finiteNumber(record.options.crossfadeMs)
      ?? finiteNumber(record.options.fadeOutMs)
    if (!duration || duration <= 0)
      return false
    record.releasing = true
    record.options = {
      ...record.options,
      state: 'stopping',
      playing: false,
      fadeOutMs: duration,
    }
    record.fadeOutStartedAt = this.host.runtime.now()
    record.fadeOutStopped = false
    this.applyAudioRuntimeVolume(record)
    record.releaseTimer = this.host.scheduler.setTimeout(() => {
      void this.disposeAudioRecord(record)
      this.setLayerResource(layerId, key, undefined)
      handles.delete(key)
      if (handles.size === 0) {
        this.audioHandles.delete(layerId)
      }
      this.scheduleAudioFrameLoop()
    }, duration)
    this.scheduleAudioFrameLoop()
    return true
  }

  private retireAudioHandleWithFade(
    layerId: string,
    key: string,
    record: SceneAudioRuntimeHandle,
    handles: Map<string, SceneAudioRuntimeHandle>,
  ): boolean {
    if (record.disposed || record.nativeState !== 'playing' || record.fadeOutStopped)
      return false
    const now = this.host.runtime.now()
    const remainingFromActiveFade = record.fadeOutStartedAt !== undefined && (record.options.fadeOutMs ?? 0) > 0
      ? Math.max(0, record.options.fadeOutMs! - (now - record.fadeOutStartedAt))
      : undefined
    const duration = remainingFromActiveFade
      ?? finiteNumber(record.options.crossfadeMs)
      ?? finiteNumber(record.options.fadeOutMs)
    if (!duration || duration <= 0)
      return false

    if (handles.get(key) === record) {
      handles.delete(key)
      this.setLayerResource(layerId, key, undefined)
    }
    const retiringKey = `retiring:${key}:${++this.retiringAudioSeq}`
    handles.set(retiringKey, record)
    this.audioHandles.set(layerId, handles)

    this.clearAudioStartTimer(record)
    this.clearAudioReleaseTimer(record)
    record.releasing = true
    record.endedNotified = true
    record.options = {
      ...record.options,
      state: 'stopping',
      playing: false,
      fadeOutMs: record.fadeOutStartedAt !== undefined && (record.options.fadeOutMs ?? 0) > 0
        ? record.options.fadeOutMs
        : duration,
    }
    record.fadeOutStartedAt ??= now
    record.fadeOutStopped = false
    this.applyAudioRuntimeVolume(record)
    record.releaseTimer = this.host.scheduler.setTimeout(() => {
      void this.disposeAudioRecord(record)
      handles.delete(retiringKey)
      if (handles.size === 0) {
        this.audioHandles.delete(layerId)
      }
      this.scheduleAudioFrameLoop()
    }, duration)
    this.scheduleAudioFrameLoop()
    return true
  }

  private applyAudioPlaybackRate(handle: SceneHostAudioHandle, playbackRate: number, key: string): void {
    if (playbackRate === 1 || playbackRate === undefined) {
      handle.setPlaybackRate?.(1)
      return
    }
    if (handle.setPlaybackRate) {
      handle.setPlaybackRate(playbackRate)
      return
    }
    const warningKey = `playbackRate:${key}`
    if (this.warnedAudioCapabilities.has(warningKey))
      return
    this.warnedAudioCapabilities.add(warningKey)
    this.host.runtime.warn?.('Scene host does not expose audio playbackRate capability; playback rate intent was ignored.', {
      key,
      playbackRate,
    })
  }

  private applyAudioTrackEq(record: SceneAudioRuntimeHandle, key: string): void {
    const bands = projectEqBands(
      record.options.eq,
      record.options.automation,
      this.host.runtime.now(),
      record.automationStartedAt ?? record.createdAt,
    )
    if (bands.length === 0) {
      record.handle.setEq?.([])
      return
    }
    if (record.handle.setEq) {
      record.handle.setEq(bands)
      return
    }
    const warningKey = `trackEq:${key}`
    if (this.warnedAudioCapabilities.has(warningKey))
      return
    this.warnedAudioCapabilities.add(warningKey)
    this.host.runtime.warn?.('Scene host audio handle does not expose track EQ capability; track EQ intent was ignored.', {
      key,
      bands,
    })
  }

  private applyAudioTrackEffects(record: SceneAudioRuntimeHandle, key: string): void {
    const effects = record.options.effects ?? []
    if (!record.handle.setEffects) {
      if (effects.length > 0 && !this.warnedAudioCapabilities.has('effects')) {
        this.warnedAudioCapabilities.add('effects')
        this.host.runtime.warn?.('Scene host does not support live audio effects; their tracks play clean.', { key })
      }
      return
    }
    const applied = new Map(record.appliedEffects?.map(effect => [effect.name, effect.params]))
    // `durationMs` is not for values on a curve. They stay where they are until the second call.
    this.sendAudioEffects(record, key, effects.map((effect) => {
      const curves = Object.entries(this.projectAudioEffectCurves(record, effect))
        .map(([param, value]) => [param, applied.get(effect.name)?.[param] ?? value])
      return { ...effect, params: { ...effect.params, ...Object.fromEntries(curves) } }
    }))
    this.applyAudioEffectCurves(record, key)
  }

  private applyAudioEffectCurves(record: SceneAudioRuntimeHandle, key: string): void {
    const { effects, automation } = record.options
    if (!effects?.length || !hasEffectAutomation(automation))
      return
    this.sendAudioEffects(record, key, effects.map(effect => ({
      ...effect,
      params: { ...effect.params, ...this.projectAudioEffectCurves(record, effect) },
      durationMs: 0,
    })))
  }

  private projectAudioEffectCurves(record: SceneAudioRuntimeHandle, effect: AudioLiveEffectState): Record<string, number> {
    const now = this.host.runtime.now()
    const startedAt = record.automationStartedAt ?? record.createdAt
    const values: Record<string, number> = {}
    for (const param of Object.keys(effect.params)) {
      const value = projectAutomationProperty(record.options.automation, `effects.${effect.name}.${param}`, now, startedAt)
      if (value !== undefined)
        values[param] = value
    }
    return values
  }

  private sendAudioEffects(record: SceneAudioRuntimeHandle, key: string, effects: readonly AudioLiveEffectState[]): void {
    const signature = JSON.stringify(effects)
    if (signature === (record.effectsSignature ?? '[]'))
      return
    record.effectsSignature = signature
    record.appliedEffects = effects
    // The track has the same noise and gaps as on other targets.
    record.handle.setEffects?.(effects, record.options.endedPayload?.id ?? key)
  }

  private applyAudioTrackSpatial(record: SceneAudioRuntimeHandle, key: string): void {
    const spatial = record.options.spatial
    if (!spatial || !spatial.enabled) {
      record.handle.setSpatial?.(undefined)
      return
    }
    if (record.handle.setSpatial) {
      if (spatial.panningModel === 'hrtf' && this.host.capabilities?.audioHrtf === false) {
        const warningKey = `trackHrtf:${key}`
        if (!this.warnedAudioCapabilities.has(warningKey)) {
          this.warnedAudioCapabilities.add(warningKey)
          this.host.runtime.warn?.('Scene host does not support native HRTF spatial audio; falling back to host stereo panning.', {
            key,
            panningModel: spatial.panningModel,
          })
        }
      }
      if (spatial.room && !this.host.capabilities?.audioRoom && !this.warnedAudioCapabilities.has('room')) {
        this.warnedAudioCapabilities.add('room')
        this.host.runtime.warn?.('Scene host does not support room acoustics; spatial tracks stay dry.', { key })
      }
      record.handle.setSpatial(spatial)
      return
    }
    const warningKey = `trackSpatial:${key}`
    if (this.warnedAudioCapabilities.has(warningKey))
      return
    this.warnedAudioCapabilities.add(warningKey)
    this.host.runtime.warn?.('Scene host audio handle does not expose spatial audio capability; spatial intent was ignored.', {
      key,
      spatial,
    })
  }

  private notifyAudioEnded(record: SceneAudioRuntimeHandle): void {
    if (record.disposed)
      return
    record.nativeState = 'ended'
    const payload = record.endedPayload
    if (!payload || record.endedNotified)
      return
    record.endedNotified = true
    void emitAudioRenderToLogic(this.requirePipeline(), AudioRenderToLogicEvents.ENDED, payload).catch(error => this.reportError(error, {
      message: 'Scene audio ended event dispatch failed.',
      phase: 'renderer-scene:audio-ended',
      metadata: { channel: payload.channel, id: payload.id },
    }))
  }

  private async playAudioRecord(record: SceneAudioRuntimeHandle): Promise<void> {
    if (!this.started || record.disposed || record.nativeState === 'playing' || record.nativeState === 'ended')
      return
    record.nativeState = 'playing'
    try {
      await record.handle.play()
    }
    catch (error) {
      record.nativeState = undefined
      throw error
    }
  }

  private async applyAudioPlayback(record: SceneAudioRuntimeHandle, key: string): Promise<void> {
    if (record.interrupted || record.fadeOutStopped || record.options.state === 'stopped') {
      this.clearAudioStartTimer(record)
      if (record.nativeState !== 'stopped' && record.nativeState !== 'ended') {
        await record.handle.stop()
        record.nativeState = 'stopped'
      }
      return
    }
    if (record.options.playing === false) {
      this.clearAudioStartTimer(record)
      if (record.nativeState !== 'paused') {
        record.pausedPositionMs = record.handle.getPosition?.()
        await record.handle.pause()
        record.nativeState = 'paused'
      }
      return
    }
    const playAt = record.options.playAt
    const now = this.host.runtime.now()
    if (typeof playAt === 'number' && Number.isFinite(playAt) && playAt > now) {
      if (record.startTimer !== undefined && record.pendingPlayAt === playAt)
        return
      this.clearAudioStartTimer(record)
      if (record.nativeState !== 'paused') {
        await record.handle.pause()
        record.nativeState = 'paused'
      }
      record.startTimer = this.host.scheduler.setTimeout(() => {
        record.startTimer = undefined
        void this.playAudioRecord(record).catch((error: unknown) => {
          void this.reportError(error, {
            message: 'Scene delayed audio playback failed.',
            phase: 'renderer-scene:audio-play-at',
            metadata: { key, playAt },
          })
        })
      }, playAt - now)
      record.pendingPlayAt = playAt
      return
    }
    this.clearAudioStartTimer(record)
    if (record.pausedPositionMs !== undefined && record.handle.seek && record.options.seekMs === undefined && record.options.offsetMs === undefined) {
      await record.handle.seek(record.pausedPositionMs)
      record.lastSeekMs = record.pausedPositionMs
      record.pausedPositionMs = undefined
    }
    await this.playAudioRecord(record)
  }

  private clearAudioStartTimer(record: SceneAudioRuntimeHandle): void {
    if (record.startTimer !== undefined) {
      this.host.scheduler.clearTimeout(record.startTimer)
      record.startTimer = undefined
    }
    record.pendingPlayAt = undefined
  }

  private clearAudioReleaseTimer(record: SceneAudioRuntimeHandle): void {
    if (record.releaseTimer !== undefined) {
      this.host.scheduler.clearTimeout(record.releaseTimer)
      record.releaseTimer = undefined
    }
  }

  private updateAudioRuntimeState(
    record: SceneAudioRuntimeHandle,
    options: SceneAudioRuntimeHandle['options'],
    volume: number,
    loop: boolean,
    lifecycle: { created?: boolean } = {},
  ): void {
    const now = this.host.runtime.now()
    const previousState = record.options.state
    const automationSignature = audioAutomationSignature(options.automation)
    record.options = { ...options, volume, loop }
    if (lifecycle.created && (options.fadeInMs ?? 0) > 0) {
      record.fadeInStartedAt = now
    }
    if (automationSignature !== record.automationSignature) {
      record.automationSignature = automationSignature
      record.automationStartedAt = now
    }
    const state = options.state
    if (state === 'stopping' && (options.fadeOutMs ?? 0) > 0) {
      if (previousState !== 'stopping' || record.fadeOutStartedAt === undefined) {
        record.fadeOutStartedAt = now
        record.fadeOutStopped = false
      }
    }
    else {
      record.fadeOutStartedAt = undefined
      record.fadeOutStopped = false
    }
  }

  private async applyAudioSeek(record: SceneAudioRuntimeHandle, key: string): Promise<void> {
    const desired = finiteNumber(record.options.seekMs)
      ?? finiteNumber(record.options.offsetMs)
    if (desired === undefined || desired === record.lastSeekMs)
      return
    if (!record.handle.seek) {
      const warningKey = `seek:${key}`
      if (!this.warnedAudioCapabilities.has(warningKey)) {
        this.warnedAudioCapabilities.add(warningKey)
        this.host.runtime.warn?.('Scene host audio handle does not expose seek capability; seek/offset intent was ignored.', {
          key,
          positionMs: desired,
        })
      }
      return
    }
    await record.handle.seek(Math.max(0, desired))
    record.lastSeekMs = desired
    record.pausedPositionMs = undefined
  }

  private applyAudioRuntimeVolume(record: SceneAudioRuntimeHandle): void {
    const now = this.host.runtime.now()
    const automationGainDb = projectGainAutomation(record.options.automation, now, record.automationStartedAt ?? record.createdAt)
    let volume = automationGainDb === undefined
      ? record.options.volume ?? 1
      : 10 ** (automationGainDb / 20)
    const fadeInMs = record.options.fadeInMs ?? 0
    if (fadeInMs > 0 && record.fadeInStartedAt !== undefined) {
      volume *= clamp((now - record.fadeInStartedAt) / fadeInMs, 0, 1)
    }
    const fadeOutMs = record.options.fadeOutMs ?? 0
    if (fadeOutMs > 0 && record.fadeOutStartedAt !== undefined) {
      const progress = clamp((now - record.fadeOutStartedAt) / fadeOutMs, 0, 1)
      volume *= 1 - progress
      if (progress >= 1 && record.options.state === 'stopping' && !record.fadeOutStopped) {
        record.fadeOutStopped = true
        record.nativeState = 'stopped'
        void Promise.resolve(record.handle.stop()).then(() => this.notifyAudioEnded(record)).catch(error => this.reportError(error, {
          message: 'Scene audio fade-out stop failed.',
          phase: 'renderer-scene:audio-fade-out',
        }))
      }
    }
    const nextVolume = clamp(volume, 0, 1)
    record.appliedVolume = nextVolume
    record.handle.setVolume(nextVolume)
  }

  private scheduleAudioFrameLoop(): void {
    this.cancelAudioFrameLoop()
    if (!this.started || !this.hasActiveAudioRuntimeUpdates())
      return
    this.audioFrame = this.host.scheduler.requestFrame(() => {
      this.audioFrame = undefined
      if (!this.started)
        return
      for (const handles of this.audioHandles.values()) {
        for (const [key, record] of handles) {
          this.applyAudioRuntimeVolume(record)
          this.applyAudioTrackEq(record, key)
          this.applyAudioEffectCurves(record, key)
        }
      }
      this.scheduleAudioFrameLoop()
    })
  }

  private cancelAudioFrameLoop(): void {
    if (this.audioFrame !== undefined) {
      this.host.scheduler.cancelFrame(this.audioFrame)
      this.audioFrame = undefined
    }
  }

  private hasActiveAudioRuntimeUpdates(): boolean {
    const now = this.host.runtime.now()
    for (const handles of this.audioHandles.values()) {
      for (const record of handles.values()) {
        const startedAt = record.automationStartedAt ?? record.createdAt
        if (hasActiveGainAutomation(record.options.automation, now, startedAt))
          return true
        if (hasActiveEqAutomation(record.options.automation, now, startedAt))
          return true
        if (record.handle.setEffects && hasActiveEffectAutomation(record.options.automation, now, startedAt))
          return true
        if ((record.options.fadeInMs ?? 0) > 0 && record.fadeInStartedAt !== undefined && now - record.fadeInStartedAt <= record.options.fadeInMs!)
          return true
        if ((record.options.fadeOutMs ?? 0) > 0 && record.fadeOutStartedAt !== undefined && !record.fadeOutStopped)
          return true
        if (record.releasing)
          return true
      }
    }
    return false
  }

  private async interruptAudioTracks(kind: string, source?: string): Promise<void> {
    for (const [layerId, handles] of this.audioHandles.entries()) {
      for (const [key, record] of [...handles.entries()]) {
        if (
          key.startsWith('retiring:')
          || !key.startsWith(`${kind}:`)
          || record.options.interruptible === false
          || record.interrupted
          || record.releasing
          || record.options.state === 'stopping'
        ) {
          continue
        }
        record.interrupted = true
        this.clearAudioStartTimer(record)
        const payload = record.endedPayload
        const retiredWithFade = this.retireAudioHandleWithFade(
          layerId,
          key,
          record,
          handles,
        )
        if (!retiredWithFade) {
          await record.handle.stop()
        }
        if (payload) {
          await emitAudioRenderToLogic(this.requirePipeline(), AudioRenderToLogicEvents.INTERRUPTED, {
            ...payload,
            metadata: {
              ...(payload.metadata || {}),
              source,
            },
          })
        }
      }
    }
    this.scheduleAudioFrameLoop()
  }

  private async captureStage(
    options?: { mimeType?: string, quality?: number, maxWidth?: number, maxHeight?: number },
    policy?: { uiMode?: string },
  ) {
    if (!this.host.capture) {
      throw new Error('Scene host does not provide capture support.')
    }
    const hiddenLayers = this.hideLayersForCapture(policy)
    try {
      return await this.host.capture.captureNode(this.getRootNode(), options)
    }
    finally {
      for (const node of hiddenLayers) {
        this.host.nodes.setNodeVisible(node, this.projection.ui.visible !== false)
      }
    }
  }

  private hideLayersForCapture(policy?: { uiMode?: string }): SceneHostNode[] {
    const hiddenRoles = hiddenCaptureRoles(policy?.uiMode)
    if (hiddenRoles.size === 0)
      return []
    const hidden: SceneHostNode[] = []
    for (const [layerId, node] of this.layers) {
      if (!hiddenRoles.has(captureRoleForLayer(layerId)))
        continue
      this.host.nodes.setNodeVisible(node, false)
      hidden.push(node)
    }
    return hidden
  }
}

export function createSceneRendererActions(
  getPipeline: () => Pipeline,
  options?: Parameters<typeof createRendererActions>[1],
) {
  return createRendererActions(getPipeline, options)
}

export function clientInputToStagePoint(controller: QuaSceneRendererController, event: { x?: number, y?: number }) {
  const x = event.x ?? 0
  const y = event.y ?? 0
  return clientPointToStageLogical(controller.getSnapshot().stageLayout, {
    clientX: x,
    clientY: y,
  })
}

function usesSceneNativeAsset(manifest: BundleManifest, type: AssetType): boolean {
  if (!SCENE_NATIVE_ASSET_DOMAINS.has(type as AssetPipelineDomain))
    return false
  const hybrid = manifest.assetTarget?.cocos?.hybrid
  return Boolean(hybrid?.enabled && hybrid.domains[type as AssetPipelineDomain] === 'cocos-bundle')
}

/** A resource is reused for the same bytes. Without a hash, any change that can affect the asset counts as new bytes. */
function contentVersion(hash: string | undefined, revision: number): string {
  if (hash)
    return `:${hash}`
  return revision ? `:revision:${revision}` : ''
}

function resourceKindForAsset(asset: AssetData): SceneHostResourceKind {
  return resourceKindForAssetType(asset.type)
}

function resourceKindForAssetType(type: AssetType): SceneHostResourceKind {
  switch (type) {
    case 'images':
    case 'characters':
      return 'spriteFrame'
    case 'audio':
      return 'audio'
    case 'video':
      return 'video'
    case 'fonts':
      return 'font'
    default:
      return 'custom'
  }
}

function motionTransform(motion: Readonly<Record<string, unknown>>) {
  const scale = numberValue(motion.scale, 1)
  return {
    x: numberValue(motion.x, 0),
    y: numberValue(motion.y, 0),
    scaleX: numberValue(motion.scaleX, scale),
    scaleY: numberValue(motion.scaleY, scale),
    rotation: numberValue(motion.rotation, 0),
    opacity: numberValue(motion.opacity, 1),
    zIndex: numberValue(motion.zIndex, 0),
  }
}

function numberValue(value: unknown, fallback: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function numberOrDefault(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

type SceneCaptureRole = 'scene' | 'safe-ui' | 'overlay'

function captureRoleForLayer(layerId: string): SceneCaptureRole {
  if (layerId.startsWith('qui:'))
    return 'overlay'
  if (layerId === 'dialogue' || layerId === 'choices')
    return 'safe-ui'
  if (
    layerId === 'ui'
    || layerId === 'settings'
    || layerId === 'backlog'
    || layerId === 'gallery'
    || layerId === 'achievement'
  ) {
    return 'overlay'
  }
  return 'scene'
}

function hiddenCaptureRoles(uiMode: string | undefined): Set<SceneCaptureRole> {
  if (uiMode === 'hide-overlays')
    return new Set(['overlay'])
  if (uiMode === 'scene-only')
    return new Set(['overlay', 'safe-ui'])
  return new Set()
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function audioRuntimeSignature(resource: SceneHostResource, options: SceneAudioRuntimeHandle['options']): string {
  return JSON.stringify({
    resourceId: resource.id,
    state: options.state,
    playAt: options.playAt,
    seekMs: options.seekMs,
    offsetMs: options.offsetMs,
    assetKey: options.endedPayload?.assetKey,
    chapterId: options.endedPayload?.chapterId,
    lineId: options.endedPayload?.lineId,
  })
}

function audioAutomationSignature(automation: readonly Record<string, unknown>[] | undefined): string | undefined {
  return automation && automation.length > 0 ? JSON.stringify(automation) : undefined
}

function hasEffectAutomation(automation: readonly Record<string, unknown>[] | undefined): boolean {
  return Boolean(automation?.some(item => typeof item.propertyPath === 'string' && item.propertyPath.startsWith('effects.')))
}

function isAutomationCurveActive(item: Record<string, unknown>, now: number, startedAt: number): boolean {
  const curve = item.curve
  if (!isRecord(curve) || !Array.isArray(curve.points) || curve.points.length === 0)
    return false
  if (curve.loop === true)
    return true
  let maxAt = 0
  for (const point of curve.points) {
    const parsed = readAutomationPoint(point)
    if (parsed && parsed.at > maxAt)
      maxAt = parsed.at
  }
  const duration = finiteNumber(curve.duration) ?? maxAt
  return now - startedAt <= duration
}

function hasActiveGainAutomation(
  automation: readonly Record<string, unknown>[] | undefined,
  now: number,
  startedAt: number,
): boolean {
  return Boolean(automation?.some(item => item.propertyPath === 'gainDb' && isAutomationCurveActive(item, now, startedAt)))
}

function hasActiveEqAutomation(
  automation: readonly Record<string, unknown>[] | undefined,
  now: number,
  startedAt: number,
): boolean {
  return Boolean(automation?.some(item =>
    typeof item.propertyPath === 'string'
    && /^eq\[\d+\]\.(?:gainDb|frequency|q|detune)$/.test(item.propertyPath)
    && isAutomationCurveActive(item, now, startedAt),
  ))
}

function hasActiveEffectAutomation(
  automation: readonly Record<string, unknown>[] | undefined,
  now: number,
  startedAt: number,
): boolean {
  return Boolean(automation?.some(item =>
    typeof item.propertyPath === 'string'
    && item.propertyPath.startsWith('effects.')
    && isAutomationCurveActive(item, now, startedAt),
  ))
}

function projectGainAutomation(
  automation: readonly Record<string, unknown>[] | undefined,
  now: number,
  startedAt: number,
): number | undefined {
  return projectAutomationProperty(automation, 'gainDb', now, startedAt)
}

function projectEqBands(
  eq: readonly unknown[] | undefined,
  automation: readonly Record<string, unknown>[] | undefined,
  now: number,
  startedAt: number,
): readonly unknown[] {
  const bands = eq || []
  return bands.map((band, index) => {
    const next = isRecord(band) ? { ...band } : band
    if (!isRecord(next))
      return next
    for (const property of ['gainDb', 'frequency', 'q', 'detune']) {
      const value = projectAutomationProperty(automation, `eq[${index}].${property}`, now, startedAt)
      if (value !== undefined)
        next[property] = value
    }
    return next
  })
}

function projectAutomationProperty(
  automation: readonly Record<string, unknown>[] | undefined,
  propertyPath: string,
  now: number,
  startedAt: number,
): number | undefined {
  const item = automation?.find(entry => entry.propertyPath === propertyPath)
  const curve = item?.curve
  if (!curve || typeof curve !== 'object' || Array.isArray(curve))
    return undefined
  const pointsValue = (curve as Record<string, unknown>).points
  if (!Array.isArray(pointsValue))
    return undefined
  const points = pointsValue
    .map(point => readAutomationPoint(point))
    .filter((point): point is { at: number, value: number } => Boolean(point))
    .sort((left, right) => left.at - right.at)
  if (points.length === 0)
    return undefined
  const duration = finiteNumber((curve as Record<string, unknown>).duration) ?? points[points.length - 1]!.at
  const loop = (curve as Record<string, unknown>).loop === true
  let elapsed = Math.max(0, now - startedAt)
  if (loop && duration > 0) {
    elapsed %= duration
  }
  if (elapsed <= points[0]!.at)
    return points[0]!.value
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1]!
    const next = points[index]!
    if (elapsed <= next.at) {
      const progress = next.at === previous.at ? 1 : (elapsed - previous.at) / (next.at - previous.at)
      return previous.value + (next.value - previous.value) * clamp(progress, 0, 1)
    }
  }
  return points[points.length - 1]!.value
}

function readAutomationPoint(value: unknown): { at: number, value: number } | undefined {
  if (!isRecord(value))
    return undefined
  const at = finiteNumber(value.at)
  const pointValue = finiteNumber(value.value)
  return at === undefined || pointValue === undefined ? undefined : { at, value: pointValue }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export type SceneRuntimePluginPayload = LogicToRenderPayload<LogicToRenderEvents.RUNTIME_PACKAGE_PLUGIN>

interface SceneAudioRuntimeHandle {
  disposal?: Promise<void>
  nativeState?: 'playing' | 'paused' | 'stopped' | 'ended'
  endedNotified?: boolean
  disposed?: boolean
  handle: SceneHostAudioHandle
  resource: SceneHostResource
  signature: string
  createdAt: number
  options: {
    loop?: boolean
    volume?: number
    playbackRate?: number
    bus?: string
    playing?: boolean
    playAt?: number
    state?: string
    fadeInMs?: number
    fadeOutMs?: number
    crossfadeMs?: number
    seekMs?: number
    offsetMs?: number
    automation?: readonly Record<string, unknown>[]
    eq?: readonly unknown[]
    effects?: readonly AudioLiveEffectState[]
    spatial?: SceneHostAudioSpatial
    interruptible?: boolean
    endedPayload?: AudioTrackEventPayload
  }
  endedPayload?: AudioTrackEventPayload
  endedDisposer?: () => void
  startTimer?: number
  releaseTimer?: number
  pendingPlayAt?: number
  lastSeekMs?: number
  pausedPositionMs?: number
  appliedVolume?: number
  fadeInStartedAt?: number
  fadeOutStartedAt?: number
  fadeOutStopped?: boolean
  automationSignature?: string
  automationStartedAt?: number
  appliedEffects?: readonly AudioLiveEffectState[]
  effectsSignature?: string
  interrupted?: boolean
  releasing?: boolean
}
