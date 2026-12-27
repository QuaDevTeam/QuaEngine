import type { EventListener } from '@quajs/pipeline'
import type { QuaGameSavePreviewWriteInput } from '@quajs/store'
import type {
  ActiveAnimationProjection,
  DialogueTypewriterProjection,
  EventPayload,
  FlowControlMode,
  FlowControlPolicy,
  LogicToRenderEvents,
  QuaViewProjection,
  RenderToLogicEvents,
  RuntimePackageFaultPayload,
  RuntimePackageUpgradeRequiredPayload,
  SavePreviewCapturePolicy,
  SavePreviewCaptureResultPayload,
  ViewFlowControlProjection,
} from '../events/events'
import type { SceneTransitionOptions } from '../managers/scene-manager'
import type {
  EngineContext,
  EnginePlugin,
  PluginConstructor,
  PluginConstructorOptions,
} from '../plugins/core/types'
import type { RuntimeSessionState } from '../runtime-content/manager'
import type { RuntimeStateJournal } from '../runtime-content/state-journal'
import type { RollbackStoreSaveData, SerializedRollbackJournal } from './rollback'
import type {
  BackgroundIntent,
  CharacterIntent,
  ChoiceIntent,
  ChoiceJumpOptions,
  ChoicePresentation,
  ChoiceTarget,
  CreateCheckpointOptions,
  DefineScopeOptions,
  DialogueIntent,
  DialogueOptions,
  DisabledTargetRecord,
  DisableRuntimeTargetOptions,
  EffectIntent,
  EnableRuntimeTargetOptions,
  EndGameOptions,
  EngineCheckpoint,
  EngineCompatibilityShims,
  EngineConfig,
  EngineFlowControlProgressState,
  EngineGameOverState,
  EngineLifecycleHooks,
  EnginePlaytimeState,
  EngineProjectInfo,
  EngineReportErrorOptions,
  EngineScopeRecord,
  EngineState,
  EngineTimerManagerInterface,
  EnsureLocalePacksOptions,
  EvictDormantPackagesOptions,
  FlowControlRuntimeOptions,
  GameStep,
  GameStepFactory,
  GameStepScope,
  GameStepSource,
  HostActionHandler,
  JsonSerializable,
  JsonSerializableRecord,
  JumpContext,
  JumpOptions,
  JumpTarget,
  LoadLifecycleContext,
  LoadResolution,
  LoadResolveContext,
  LoadSlotOptions,
  OptionalGameStepFactory,
  PackageApiHandler,
  QuaEngineInterface,
  ReplacedBackgrounds,
  ResolvedStoryAsset,
  ResolvedStoryJump,
  RollbackAnchor,
  RollbackAnchorReason,
  RollbackConfig,
  RollbackConfigPatch,
  RollbackContext,
  RollbackEntry,
  RollbackNavigationOptions,
  RollbackResolution,
  RollbackResolveContext,
  RollbackSnapshotSet,
  RollbackTarget,
  RollbackTargetInfo,
  RuntimeCompatibilityContext,
  RuntimePackageDisableDirective,
  RuntimePackageDisableTargetKind,
  RuntimePackageEnableDirective,
  RuntimePackageFaultRecord,
  RuntimePackageLoadOptions,
  RuntimePackageManifest,
  RuntimePackagePluginManifest,
  RuntimePackageStateRecord,
  RuntimePackageStopReason,
  RuntimePackageStoreMigrationManifest,
  RuntimePackageUnloadOptions,
  RuntimePackageUpgradeOptions,
  RuntimeScriptModuleRecord,
  RuntimeScriptModuleRunFromOptions,
  RuntimeScriptModuleRunOptions,
  SaveLifecycleContext,
  SaveResolution,
  SaveToSlotOptions,
  Scene,
  SceneChoiceTarget,
  SceneEnterContext,
  SceneFactory,
  ScenePushOptions,
  ScopeChangeListener,
  ScopeDescriptor,
  ScopedRandom,
  SetLocaleOptions,
  SlotMetadata,
  StepContext,
  StoryAssetRef,
  StoryPoint,
  StoryTargetResolveContext,
  StoryTargetResolver,
  SuspendedScene,
  TranslateInput,
  UiIntent,
  ViewLayoutInput,
  ViewUiSceneHostProjection,
} from './types'
import { assertValidAppVersion, normalizeLocale, normalizeTranslateOptions, QuaAssets } from '@quajs/assets'
import { getPackageLogger } from '@quajs/logger'
import { Pipeline } from '@quajs/pipeline'
import { splitGraphemes } from '@quajs/render-core'
import { createStore, QuaStore, QuaStoreManager, StorageManager } from '@quajs/store'
import { generateId } from '@quajs/utils'
import {
  createFlowControlProjection,
  createQuaErrorPayload,
  createViewLayoutProjection,
  emitLogicToRender,
  emitRenderToLogic,
  LogicToRenderEvents as L2R,
  RenderToLogicEvents as R2L,
  richTextToPlainText,
  waitForPipelineEvent,
} from '../events/events'
import { GameManager } from '../managers/game-manager'
import { SceneManager } from '../managers/scene-manager'
import { PluginContextImpl } from '../plugins/core/context'
import { getPluginRegistry } from '../plugins/core/registry'
import { RuntimeContentManager } from '../runtime-content/manager'
import { collectUpcomingAssetHints } from './asset-hints'
import { createRollbackConfig, isSerializedRollbackJournal, RollbackController } from './rollback'
import {
  assertJsonSerializableRecord,
  cloneJsonValue,
  cloneUnknownRecord,
  cloneUnknownValue,
  createDisabledTargetKey,
  createScopedRandomGenerator,
  EngineTimerManager,
  estimateJsonByteSize,
  getScopePathValue,
  PackageApiRegistry,
  PackagePipelineListenerTracker,
  ScopeRegistry,
} from './runtime-primitives'
import {
  collectRuntimePackagesFromUnknown,
  editBackground,
  editContent,
  editEffect,
  editRecord,
  getMetadataRequiredRuntimePackages,
  getRecordRuntimePackages,
  mergeRequiredRuntimePackages,
  mergeRuntimePackageMetadata,
  recordHasNoPackageIndependentCollections,
  recordOwnedByPackage,
  recordRequiresPackage,
  revertEffectEdits,
  revertRuntimePackageEdits,
  revertRuntimePackageRecordEdits,
  trackReplacedBackground,
  withdrawBackground,
} from './runtime-provenance'
import { resolveGameStepsAsync } from './script'
import { assertSerializableSceneState, isChoiceTarget } from './story-targets'
import { createInitialEngineState } from './types'

const logger = getPackageLogger('engine')

interface FlowControlAdvancePlan {
  delayMs: number
  mode: Exclude<FlowControlMode, 'normal'>
  source: string
}

type FlowControlProjectionPatch = FlowControlRuntimeOptions & {
  mode?: FlowControlMode
  lastAdvance?: ViewFlowControlProjection['lastAdvance']
}

interface ExecuteStepOptions {
  rollbackReplay?: boolean
}

type SaveReason = NonNullable<SaveToSlotOptions['reason']>

interface CheckpointStateSnapshot {
  checkpoints: EngineCheckpoint[]
  currentCheckpointId?: string
  rollbackJournal: SerializedRollbackJournal
}

export class QuaEngine {
  private static instance: QuaEngine | null = null
  private readonly store: QuaStore
  private readonly assets: QuaAssets
  private readonly pipeline: Pipeline
  private readonly plugins: Map<string, EnginePlugin> = new Map()
  private readonly pluginContext: PluginContextImpl = new PluginContextImpl()
  private readonly flowControlDisposers: Array<() => void> = []
  private readonly storyTargetResolvers: StoryTargetResolver[] = []
  private readonly sceneFactories = new Map<string, SceneFactory>()
  private readonly runtimeContentManager: RuntimeContentManager
  private readonly rollbackController: RollbackController
  private readonly scopeRegistry = new ScopeRegistry((error, scopeId, ownerPackageId) => {
    void (ownerPackageId
      ? this.quarantineRuntimePackage(ownerPackageId, 'scope-listener', error, { scopeId })
      : this.reportErrorOnce(error, {
          message: `Listener of scope "${scopeId}" failed.`,
          source: 'engine',
          phase: 'scope:listener',
          metadata: { scopeId },
        }))
  })

  private readonly timerManager: EngineTimerManager
  private readonly packageApiRegistry = new PackageApiRegistry()
  private readonly pipelineListenerTracker = new PackagePipelineListenerTracker()
  private readonly hostActions = new Map<string, HostActionHandler>()
  private readonly lifecycleHooks = new Set<EngineLifecycleHooks>()
  private readonly handledErrors = new WeakSet<object>()
  private readonly stepAbortControllers: AbortController[] = []
  private readonly destroyAbortController = new AbortController()
  private initPromise?: Promise<void>
  private destroyPromise?: Promise<void>
  private persistenceChain: Promise<void> = Promise.resolve()
  private flowControlAdvanceTimer?: ReturnType<typeof setTimeout>

  private get currentStepAbortController(): AbortController | undefined {
    return this.stepAbortControllers[this.stepAbortControllers.length - 1]
  }

  private abortActiveSteps(): void {
    for (const controller of [...this.stepAbortControllers]) {
      controller.abort()
    }
    this.stepAbortControllers.length = 0
  }

  private async withStorePersistenceLock<T>(operation: () => Promise<T>): Promise<T> {
    const task = this.persistenceChain.catch(() => {}).then(operation)
    this.persistenceChain = task.then(() => {}, () => {})
    return await task
  }

  private checkpointCounter = 0
  private navigationVersion = 0
  private sceneRequest = 0
  private resumeCursor?: { stepId: string, after: boolean }
  private renderEventSuppressionDepth = 0
  private isInitialized = false
  private isDestroyed = false

  public readonly gameManager: GameManager
  public readonly sceneManager: SceneManager
  public readonly timers: EngineTimerManagerInterface

  constructor(private config: EngineConfig = {}) {
    if (!config.isolated && QuaEngine.instance) {
      throw new Error('QuaEngine is a singleton. Use QuaEngine.getInstance() instead.')
    }
    if (!config.assets) {
      throw new Error('QuaEngine requires assets config with an adapter')
    }
    this.config = {
      ...config,
      appVersion: config.appVersion || config.project?.version,
      rollback: createRollbackConfig(config.rollback),
    }
    assertValidAppVersion(this.config.appVersion)

    const storeOptions = {
      state: {
        engine: createInitialEngineState(config.layout, config.flowControl),
      },
      mutations: createEngineMutations(),
      serializer: config.store?.serializer,
      storage: config.store?.storage,
    }
    this.store = config.isolated
      ? new QuaStore('quaengine-main', {
          ...storeOptions,
          ...(config.store?.storage ? {} : { storageManager: new StorageManager() }),
        })
      : createStore({
          name: 'quaengine-main',
          ...storeOptions,
        })
    this.assets = new QuaAssets({
      ...config.assets,
      appVersion: config.assets.appVersion || this.config.appVersion,
    })
    if (config.compatibilityShims?.assetAliases) {
      this.assets.setAssetAliases(config.compatibilityShims.assetAliases)
    }
    if (config.lifecycle) {
      this.lifecycleHooks.add(config.lifecycle)
    }
    for (const [actionName, handler] of Object.entries(config.hostActions || {})) {
      this.hostActions.set(actionName, handler)
    }
    this.pipeline = new Pipeline()
    this.timerManager = new EngineTimerManager({
      onPackageTimerError: (packageId, error, timerId) =>
        this.quarantineRuntimePackage(packageId, 'timer', error, { timerId }).then(() => {}),
      onHostTimerError: (error, timerId) =>
        this.reportErrorOnce(error, {
          message: `Engine timer "${timerId}" failed.`,
          source: 'engine',
          phase: 'engine:timer',
          metadata: { timerId },
        }).then(() => {}),
      getOwnerLimit: packageId => this.runtimeContentManager.getPackageTrustGrant(packageId)?.sideEffectLimits.maxActiveTimers,
      isPackageDisabled: packageId => this.isRuntimeTargetDisabled('package', packageId),
    })
    this.timers = this.timerManager
    this.sceneManager = new SceneManager(this)
    this.gameManager = new GameManager(this)
    this.runtimeContentManager = new RuntimeContentManager(
      this,
      config.runtimeModuleLoader,
      config.trustPolicy,
      config.runtimePackageRegistry,
    )
    this.rollbackController = new RollbackController(
      createRollbackConfig(this.config.rollback),
      {
        ensureRuntimePackages: packageIds => this.ensureRuntimePackages(packageIds),
        resolveStep: entry => this.resolveRollbackStep(entry),
        replayEntry: async (_entry, step) => {
          await this.executeStep(step, { rollbackReplay: true })
        },
        notifyRollback: (hook, context) => this.notifyPlugins(hook, this.createEngineContext(context.target.stepId, {
          point: context.target.point,
          rollback: context,
        })),
        emitFinalProjection: point => this.emitRollbackFinalProjection(point),
        hydrateCheckpoints: (checkpoints, currentCheckpointId) => this.hydrateCheckpoints(checkpoints, currentCheckpointId),
        getProtectedCheckpointIds: () => this.getProtectedRollbackCheckpointIds(),
        prepareStateRestore: () => this.prepareRuntimeReconciliation(),
        canProvideRuntimePackages: packageIds => this.runtimeContentManager.canProvideRuntimePackages(packageIds),
      },
    )
    this.rollbackController.registerStore(this.store.getName(), this.store)

    this.setupAssetForwarding()
    this.setupRendererErrorForwarding()
    this.setupFlowControlIntents()
    this.setupSaveLoadIntents()
    logger.info('QuaEngine initialized')
  }

  static getInstance(config?: EngineConfig): QuaEngine {
    if (!QuaEngine.instance) {
      if (!config) {
        throw new Error('QuaEngine config is required for first initialization')
      }
      QuaEngine.instance = new QuaEngine(config)
    }
    return QuaEngine.instance
  }

  static peekInstance(): QuaEngine | null {
    return QuaEngine.instance
  }

  static resetInstance(): void {
    QuaEngine.instance = null
  }

  hasBeenDestroyed(): boolean {
    return this.isDestroyed
  }

  async init(): Promise<void> {
    if (this.isInitialized) {
      logger.warn('Engine already initialized')
      return
    }
    this.assertNotDestroyed()
    if (this.initPromise) {
      return await this.initPromise
    }

    this.initPromise = (async () => {
      let pluginsInitializationStarted = false
      try {
        await this.assets.initialize()
        if (this.isDestroyed || this.destroyPromise) {
          throw new Error('Engine was destroyed during initialization')
        }
        pluginsInitializationStarted = true
        await this.initializePlugins()
        if (this.isDestroyed || this.destroyPromise) {
          throw new Error('Engine was destroyed during initialization')
        }
      }
      catch (error) {
        if (!this.isDestroyed && !this.destroyPromise) {
          await this.reportErrorOnce(error, {
            message: pluginsInitializationStarted
              ? 'QuaEngine initialization failed during plugin setup.'
              : 'QuaEngine initialization failed during asset setup.',
            source: 'engine',
            phase: pluginsInitializationStarted ? 'engine:init:plugins' : 'engine:init:assets',
            metadata: {
              pluginsInitializationStarted,
            },
          })
          await this.cleanupFailedInit(error, {
            pluginsInitializationStarted,
          })
        }
        throw error
      }

      this.isInitialized = true
      if (this.config.playtime?.autoStart !== false) {
        this.store.commit('resumePlaytime', { now: Date.now(), reason: 'engine:init' })
      }
      await this.emitLogicToRender(L2R.SYSTEM_MESSAGE, {
        type: 'engine_ready',
        message: 'QuaEngine initialized successfully',
      })
      await this.emitViewUpdate()
    })().finally(() => {
      this.initPromise = undefined
    })

    await this.initPromise
  }

  use<_T extends EnginePlugin>(
    PluginClass: PluginConstructor,
    options?: PluginConstructorOptions
  ): this
  use<T extends EnginePlugin>(plugin: T): this
  use<T extends EnginePlugin>(
    pluginOrClass: PluginConstructor | T,
    options?: PluginConstructorOptions,
  ): this {
    const plugin = typeof pluginOrClass === 'function'
      ? new (pluginOrClass as PluginConstructor)(options || {})
      : pluginOrClass

    const registered = this.registerPluginInstance(plugin)
    if (!registered) {
      return this
    }

    if (this.isInitialized) {
      this.initializePlugin(plugin).catch((error) => {
        void this.reportError(error, {
          message: `Failed to initialize plugin "${plugin.name}".`,
          source: 'plugin',
          phase: 'engine-plugin:init',
          metadata: { pluginName: plugin.name },
        })
      })
    }

    return this
  }

  async useRuntimePlugin(plugin: EnginePlugin, ownerPackageId?: string): Promise<boolean> {
    const registered = this.registerPluginInstance(plugin)
    if (registered && this.isInitialized) {
      try {
        await this.initializePlugin(plugin, ownerPackageId)
      }
      catch (error) {
        this.plugins.delete(plugin.name)
        this.pluginContext.unregisterPlugin(plugin)
        await this.reportError(error, {
          message: `Failed to initialize runtime plugin "${plugin.name}".`,
          source: 'plugin',
          phase: 'runtime-plugin:init',
          metadata: { pluginName: plugin.name, ...(ownerPackageId ? { packageId: ownerPackageId } : {}) },
        })
        throw error
      }
    }
    return registered
  }

  async unuse(pluginName: string): Promise<void> {
    const plugin = this.plugins.get(pluginName)
    if (!plugin) {
      return
    }
    await this.destroyPlugin(plugin, 'unuse')
    this.plugins.delete(pluginName)
    this.pluginContext.unregisterPlugin(plugin)
  }

  getPlugin<T extends EnginePlugin = EnginePlugin>(name: string): T | undefined {
    return this.pluginContext.getPlugin<T>(name)
  }

  getPluginById<T extends EnginePlugin = EnginePlugin>(id: string): T | undefined {
    return this.pluginContext.getPluginById<T>(id)
  }

  getAllPlugins(): Map<string, EnginePlugin> {
    return this.pluginContext.getAllPlugins()
  }

  hasPlugin(name: string): boolean {
    return this.pluginContext.hasPlugin(name)
  }

  async loadRuntimePackage(source: string | Uint8Array, options: RuntimePackageLoadOptions = {}): Promise<RuntimePackageStateRecord> {
    this.assertInitialized()
    const shouldDeferActivation = options.activate === false
    if (shouldDeferActivation) {
      return await this.runtimeContentManager.loadRuntimePackage(source, options)
    }
    const loaded = await this.runtimeContentManager.loadRuntimePackage(source, {
      ...options,
      activate: false,
    })
    if (loaded.state === 'incompatible-suspended' || loaded.state === 'disabled') {
      return loaded
    }
    const manifestActivationMode = options.activationMode ?? loaded.activationMode ?? 'eager'
    if (options.activate === undefined && manifestActivationMode === 'on-demand') {
      return loaded
    }
    try {
      return await this.activateRuntimePackage(loaded.id)
    }
    catch (error) {
      await this.runtimeContentManager.unloadRuntimePackage(loaded.id, { force: true }).catch(() => {})
      await this.reportError(error, {
        message: `Failed to activate runtime package "${loaded.id}".`,
        source: 'runtime',
        phase: 'runtime-package:activate',
        metadata: { packageId: loaded.id, source: typeof source === 'string' ? source : '<bytes>' },
      })
      throw error
    }
  }

  async loadRuntimePackageFromBytes(
    bytes: Uint8Array,
    sourceName: string,
    options: RuntimePackageLoadOptions = {},
  ): Promise<RuntimePackageStateRecord> {
    this.assertInitialized()
    const loaded = await this.runtimeContentManager.loadRuntimePackageFromBytes(bytes, sourceName, {
      ...options,
      activate: false,
    })
    if (options.activate === false || loaded.state === 'incompatible-suspended' || loaded.state === 'disabled') {
      return loaded
    }
    const manifestActivationMode = options.activationMode ?? loaded.activationMode ?? 'eager'
    if (options.activate === undefined && manifestActivationMode === 'on-demand') {
      return loaded
    }
    try {
      return await this.activateRuntimePackage(loaded.id)
    }
    catch (error) {
      await this.runtimeContentManager.unloadRuntimePackage(loaded.id, { force: true }).catch(() => {})
      throw error
    }
  }

  async upgradeRuntimePackage(
    packageId: string,
    nextSource: string | Uint8Array,
    options: RuntimePackageUpgradeOptions = {},
  ): Promise<RuntimePackageStateRecord> {
    this.assertInitialized()
    const state = await this.runtimeContentManager.upgradeRuntimePackage(packageId, nextSource, options)
    if (state.state === 'active') {
      await this.anchorRuntimePackageChange('activate', packageId, [packageId])
    }
    return state
  }

  async wakeRuntimePackage(packageId: string): Promise<RuntimePackageStateRecord> {
    this.assertInitialized()
    return await this.runtimeContentManager.wakeRuntimePackage(packageId)
  }

  async evictDormantPackages(options?: EvictDormantPackagesOptions): Promise<string[]> {
    this.assertInitialized()
    return await this.runtimeContentManager.evictDormantPackages(options)
  }

  async getPackageSourceSnapshot(packageId: string): Promise<Record<string, unknown> | undefined> {
    this.assertInitialized()
    return await this.runtimeContentManager.getPackageSourceSnapshot(packageId)
  }

  getRuntimePackageManifest(packageId: string): RuntimePackageManifest | undefined {
    return this.runtimeContentManager.getPackageManifest(packageId)
  }

  getCompatibilityContext(): RuntimeCompatibilityContext {
    const pluginContracts: Record<string, string> = {
      ...(this.config.contracts?.pluginContracts || {}),
    }
    for (const plugin of this.plugins.values()) {
      if (plugin.version) {
        if (plugin.id && !(plugin.id in pluginContracts)) {
          pluginContracts[plugin.id] = plugin.version
        }
        if (!(plugin.name in pluginContracts)) {
          pluginContracts[plugin.name] = plugin.version
        }
      }
    }
    return {
      appVersion: this.getAppVersion(),
      engineContractVersion: this.config.contracts?.engineContractVersion ?? '1.0.0',
      hostContractVersion: this.config.contracts?.hostContractVersion,
      pluginContracts,
    }
  }

  getCompatibilityShims(): EngineCompatibilityShims | undefined {
    return this.config.compatibilityShims
  }

  disposePackagePipelineListeners(packageId: string): void {
    this.pipelineListenerTracker.disposePackage(this.pipeline, packageId)
    this.scopeRegistry.releaseOwner(packageId)
  }

  unregisterPackageApis(packageId: string): void {
    this.packageApiRegistry.unregisterPackage(packageId)
  }

  clearPackageFaultAndIncompatibility(packageId: string): void {
    const key = createDisabledTargetKey('package', packageId)
    const current = this.getRuntimeState().disabledTargets?.[key]
    if (current && (current.source === 'fault-quarantine' || current.source === 'incompatible')) {
      this.store.commit('removeDisabledTarget', key)
    }
    this.store.commit('removeRuntimeFault', packageId)
  }

  async disableRuntimeTarget(
    directive: RuntimePackageDisableDirective,
    options: DisableRuntimeTargetOptions = {},
  ): Promise<void> {
    this.assertInitialized()
    const callerPackageId = options.disabledBy && options.disabledBy !== 'host' && options.disabledBy !== 'engine:fault-boundary'
      ? options.disabledBy
      : this.getCurrentRuntimePackageId()
    if (callerPackageId && directive.targetKind === 'plugin' && !this.runtimeContentManager.getPluginOwnerPackageId(directive.targetId)) {
      throw new Error(`Runtime package "${callerPackageId}" cannot disable non-dynamic host plugin "${directive.targetId}".`)
    }
    const key = createDisabledTargetKey(directive.targetKind, directive.targetId)
    const record: DisabledTargetRecord = {
      targetKind: directive.targetKind,
      targetId: directive.targetId,
      disabledBy: options.disabledBy || this.getCurrentRuntimePackageId() || 'host',
      source: options.source || 'manual',
      ...(directive.reason ? { reason: directive.reason } : {}),
      ...(directive.replacedBy ? { replacedBy: directive.replacedBy } : {}),
      disabledAt: Date.now(),
    }
    this.store.commit('upsertDisabledTarget', { key, record })
    if (directive.targetKind === 'package') {
      await this.runtimeContentManager.markPackageDisabled(directive.targetId)
    }
    for (const plugin of this.plugins.values()) {
      if (plugin.onRuntimePackageDisable) {
        await Promise.resolve(plugin.onRuntimePackageDisable(record)).catch(() => {})
      }
    }
  }

  async enableRuntimeTarget(
    directive: RuntimePackageEnableDirective,
    _options: EnableRuntimeTargetOptions = {},
  ): Promise<void> {
    this.assertInitialized()
    const key = createDisabledTargetKey(directive.targetKind, directive.targetId)
    this.store.commit('removeDisabledTarget', key)
    if (directive.targetKind === 'package') {
      this.store.commit('removeRuntimeFault', directive.targetId)
      await this.runtimeContentManager.markPackageEnabled(directive.targetId)
    }
    for (const plugin of this.plugins.values()) {
      if (plugin.onRuntimePackageEnable) {
        await Promise.resolve(plugin.onRuntimePackageEnable({
          targetKind: directive.targetKind,
          targetId: directive.targetId,
        })).catch(() => {})
      }
    }
  }

  isRuntimeTargetDisabled(targetKind: RuntimePackageDisableTargetKind, targetId: string): boolean {
    const key = createDisabledTargetKey(targetKind, targetId)
    return Boolean(this.getRuntimeState().disabledTargets?.[key])
  }

  getDisabledTargets(): DisabledTargetRecord[] {
    return Object.values(this.getRuntimeState().disabledTargets || {}).map(record => ({ ...record }))
  }

  async quarantineRuntimePackage(
    packageId: string,
    phase: string,
    error: unknown,
    metadata?: Record<string, unknown>,
  ): Promise<RuntimePackageFaultRecord> {
    const message = error instanceof Error ? error.message : String(error)
    const fault: RuntimePackageFaultRecord = {
      packageId,
      phase,
      message,
      quarantined: true,
      ...(typeof metadata?.surfaceId === 'string' ? { surfaceId: metadata.surfaceId } : {}),
      timestamp: Date.now(),
      ...(metadata ? { metadata: cloneUnknownRecord(metadata) } : {}),
    }
    this.store.commit('upsertRuntimeFault', fault)
    const key = createDisabledTargetKey('package', packageId)
    const disabledRecord: DisabledTargetRecord = {
      targetKind: 'package',
      targetId: packageId,
      disabledBy: 'engine:fault-boundary',
      source: 'fault-quarantine',
      reason: `${phase}: ${message}`,
      disabledAt: fault.timestamp,
    }
    this.store.commit('upsertDisabledTarget', { key, record: disabledRecord })
    await this.runtimeContentManager.markPackageDisabled(packageId, fault)

    for (const plugin of this.plugins.values()) {
      if (plugin.onRuntimePackageDisable) {
        await Promise.resolve(plugin.onRuntimePackageDisable(disabledRecord)).catch(() => {})
      }
      if (plugin.onRuntimePackageFault) {
        await Promise.resolve(plugin.onRuntimePackageFault(fault)).catch(() => {})
      }
    }

    await this.emitRuntimePackageFault({
      packageId: fault.packageId,
      phase: fault.phase,
      message: fault.message,
      quarantined: true,
      ...(fault.surfaceId ? { surfaceId: fault.surfaceId } : {}),
      timestamp: fault.timestamp,
      ...(fault.metadata ? { metadata: fault.metadata } : {}),
    })
    await this.reportErrorOnce(error, {
      message: `Runtime package "${packageId}" quarantined after fault in "${phase}": ${message}`,
      source: 'runtime-package',
      phase: `fault-quarantine:${phase}`,
      recoverable: true,
      metadata: {
        packageId,
        quarantined: true,
        ...(metadata || {}),
      },
    })
    return fault
  }

  async recoverFromFaultedPackage(packageId: string): Promise<void> {
    this.assertInitialized()
    await this.enableRuntimeTarget({ targetKind: 'package', targetId: packageId })
  }

  getRuntimePackageFaults(): RuntimePackageFaultRecord[] {
    return Object.values(this.getRuntimeState().faults || {}).map(fault => ({ ...fault }))
  }

  registerLifecycleHooks(hooks: EngineLifecycleHooks): () => void {
    this.lifecycleHooks.add(hooks)
    return () => {
      this.lifecycleHooks.delete(hooks)
    }
  }

  registerHostAction(action: string, handler: HostActionHandler): () => void {
    this.hostActions.set(action, handler)
    return () => {
      if (this.hostActions.get(action) === handler) {
        this.hostActions.delete(action)
      }
    }
  }

  async requestHostAction<TResult = unknown>(action: string, payload?: unknown, callerPackageId?: string): Promise<TResult> {
    const handler = this.hostActions.get(action)
    if (!handler) {
      throw new Error(`Host action "${action}" is not registered.`)
    }
    return await handler(payload, { engine: this, packageId: callerPackageId ?? this.getCurrentRuntimePackageId() }) as TResult
  }

  registerPackageApi(packageId: string, apiName: string, handler: PackageApiHandler): () => void {
    return this.packageApiRegistry.register(packageId, apiName, handler)
  }

  async callPackageApi<TResult = unknown>(packageId: string, apiName: string, ...args: unknown[]): Promise<TResult> {
    this.assertInitialized()
    if (this.isRuntimeTargetDisabled('package', packageId)) {
      throw new Error(`Cannot call API "${packageId}.${apiName}" because package "${packageId}" is disabled.`)
    }
    let handler = this.packageApiRegistry.resolve(packageId, apiName, this.config.compatibilityShims)
    if (!handler) {
      const existing = this.getRuntimePackages().find(pkg => pkg.id === packageId)
      if (existing && (existing.state === 'dormant' || existing.state === 'loaded')) {
        await this.wakeRuntimePackage(packageId)
        handler = this.packageApiRegistry.resolve(packageId, apiName, this.config.compatibilityShims)
      }
    }
    if (!handler) {
      throw new Error(`Package API "${packageId}.${apiName}" is not registered.`)
    }
    try {
      return await this.withRuntimePackageContext(packageId, () => handler!(...args)) as TResult
    }
    catch (error) {
      if (this.runtimeContentManager.getPackageManifest(packageId)) {
        await this.quarantineRuntimePackage(packageId, 'api', error, { apiName })
      }
      throw error
    }
  }

  createScopedRandom(scopeId: string, seed?: number): ScopedRandom {
    return createScopedRandomGenerator(
      scopeId,
      () => this.getRuntimeState().randomStreams?.[scopeId],
      nextState => this.store.commit('setRandomStreamState', { scopeId, value: nextState }),
      seed,
    )
  }

  defineScope<T extends JsonSerializableRecord = JsonSerializableRecord>(
    scopeId: string,
    options: DefineScopeOptions<T>,
    callerPackageId?: string,
  ): T {
    assertJsonSerializableRecord(options.initialState, `Scope "${scopeId}" initialState`)
    const ownerPackageId = callerPackageId
    const existing = this.getEngineState().scopes?.[scopeId]
    if (existing && ownerPackageId && existing.ownerPackageId !== ownerPackageId) {
      throw new Error(`Runtime package "${ownerPackageId}" cannot redefine existing scope "${scopeId}" owned by "${existing.ownerPackageId || 'host'}".`)
    }
    const externalAccess = options.externalAccess ?? 'private'
    const version = options.version ?? 1
    this.scopeRegistry.register(scopeId, {
      id: scopeId,
      ownerPackageId: existing?.ownerPackageId ?? ownerPackageId,
      version,
      initialState: cloneJsonValue(options.initialState),
      externalAccess,
      lifecycle: options.lifecycle as DefineScopeOptions['lifecycle'],
      schema: options.schema,
      description: options.description,
    })

    if (existing) {
      let migratedData = existing.data
      if (existing.version !== version) {
        const adapter = this.config.compatibilityShims?.scopeAdapters?.[scopeId]
        if (adapter) {
          migratedData = cloneJsonValue(adapter(cloneJsonValue(existing.data), existing.version))
          this.store.commit('upsertScope', {
            ...existing,
            version,
            externalAccess,
            data: migratedData,
            updatedAt: Date.now(),
          })
        }
      }
      return cloneJsonValue(migratedData) as T
    }

    const record: EngineScopeRecord = {
      id: scopeId,
      ...(ownerPackageId ? { ownerPackageId } : {}),
      version,
      externalAccess,
      data: cloneJsonValue(options.initialState),
      updatedAt: Date.now(),
    }
    this.assertScopeWriteBudget(ownerPackageId, record.data)
    this.store.commit('upsertScope', record)
    return cloneJsonValue(record.data) as T
  }

  getScopeState<T extends JsonSerializableRecord = JsonSerializableRecord>(
    scopeId: string,
    callerPackageId?: string,
  ): T | undefined {
    const record = this.getEngineState().scopes?.[scopeId]
    if (!record) {
      return undefined
    }
    this.assertScopeReadPermission(scopeId, record, callerPackageId)
    return cloneJsonValue(record.data) as T
  }

  getScopeValue<T = unknown>(scopeId: string, path: string, callerPackageId?: string): T | undefined {
    const data = this.getScopeState(scopeId, callerPackageId)
    return getScopePathValue<T>(data, path)
  }

  setScopeState<T extends JsonSerializableRecord = JsonSerializableRecord>(
    scopeId: string,
    next: T,
    callerPackageId?: string,
  ): T {
    assertJsonSerializableRecord(next, `Scope "${scopeId}" state`)
    const existing = this.getEngineState().scopes?.[scopeId]
    if (!existing) {
      return this.defineScope(scopeId, { initialState: next }, callerPackageId)
    }
    this.assertScopeWritePermission(scopeId, existing, 'write', callerPackageId)
    const clonedNext = cloneJsonValue(next)
    this.assertScopeWriteBudget(callerPackageId ?? existing.ownerPackageId, clonedNext)
    const previous = cloneJsonValue(existing.data)
    this.store.commit('upsertScope', {
      ...existing,
      data: clonedNext,
      updatedAt: Date.now(),
    })
    this.scopeRegistry.notifyChange(scopeId, clonedNext, previous)
    return cloneJsonValue(clonedNext) as T
  }

  patchScopeState<T extends JsonSerializableRecord = JsonSerializableRecord>(
    scopeId: string,
    patch: Partial<T>,
    callerPackageId?: string,
  ): T {
    assertJsonSerializableRecord(patch, `Scope "${scopeId}" patch`)
    const existing = this.getEngineState().scopes?.[scopeId]
    if (!existing) {
      throw new Error(`Scope "${scopeId}" is not defined. Call defineScope() first.`)
    }
    this.assertScopeWritePermission(scopeId, existing, 'write', callerPackageId)
    const merged = cloneJsonValue({ ...existing.data, ...patch }) as JsonSerializableRecord
    this.assertScopeWriteBudget(callerPackageId ?? existing.ownerPackageId, merged)
    const previous = cloneJsonValue(existing.data)
    this.store.commit('upsertScope', {
      ...existing,
      data: merged,
      updatedAt: Date.now(),
    })
    this.scopeRegistry.notifyChange(scopeId, merged, previous)
    return cloneJsonValue(merged) as T
  }

  appendScopeEntry<T = JsonSerializable>(
    scopeId: string,
    field: string,
    item: T,
    callerPackageId?: string,
  ): T[] {
    const existing = this.getEngineState().scopes?.[scopeId]
    if (!existing) {
      throw new Error(`Scope "${scopeId}" is not defined. Call defineScope() first.`)
    }
    this.assertScopeWritePermission(scopeId, existing, 'append', callerPackageId)
    const currentField = existing.data[field]
    if (currentField !== undefined && !Array.isArray(currentField)) {
      throw new TypeError(`Scope "${scopeId}" field "${field}" is not an array.`)
    }
    const nextList = [...(Array.isArray(currentField) ? cloneJsonValue(currentField) : []), cloneJsonValue(item)]
    const merged = {
      ...cloneJsonValue(existing.data),
      [field]: nextList,
    } as JsonSerializableRecord
    this.assertScopeWriteBudget(callerPackageId ?? existing.ownerPackageId, merged)
    const previous = cloneJsonValue(existing.data)
    this.store.commit('upsertScope', {
      ...existing,
      data: merged,
      updatedAt: Date.now(),
    })
    this.scopeRegistry.notifyChange(scopeId, merged, previous)
    return cloneJsonValue(nextList) as T[]
  }

  onScopeChange<T extends JsonSerializableRecord = JsonSerializableRecord>(
    scopeId: string,
    listener: ScopeChangeListener<T>,
    callerPackageId?: string,
  ): () => void {
    const existing = this.getEngineState().scopes?.[scopeId]
    if (callerPackageId) {
      if (existing)
        this.assertScopeReadPermission(scopeId, existing, callerPackageId)
      return this.scopeRegistry.onChange<T>(scopeId, (next, previous, id) => {
        const current = this.getEngineState().scopes?.[id]
        if (current && this.canReadScope(id, current, callerPackageId))
          listener(next, previous, id)
      }, callerPackageId)
    }
    return this.scopeRegistry.onChange(scopeId, listener, callerPackageId)
  }

  getScopeDescriptors(): ScopeDescriptor[] {
    return this.scopeRegistry.getDescriptors(this.getEngineState().scopes || {})
  }

  private assertScopeReadPermission(scopeId: string, record: EngineScopeRecord, callerPackageId?: string): void {
    if (!this.canReadScope(scopeId, record, callerPackageId))
      throw new Error(`Runtime package "${callerPackageId}" is not allowed to read private scope "${scopeId}".`)
  }

  private canReadScope(scopeId: string, record: EngineScopeRecord, callerPackageId?: string): boolean {
    if (!callerPackageId || callerPackageId === record.ownerPackageId || record.externalAccess !== 'private')
      return true
    return this.runtimeContentManager.getPackageTrustGrant(callerPackageId)?.writableExternalScopes.includes(scopeId) === true
  }

  private assertScopeWritePermission(
    scopeId: string,
    record: EngineScopeRecord,
    operation: 'write' | 'append',
    callerPackageId?: string,
  ): void {
    if (!callerPackageId || callerPackageId === record.ownerPackageId) {
      return
    }
    const grant = this.runtimeContentManager.getPackageTrustGrant(callerPackageId)
    if (grant?.writableExternalScopes.includes(scopeId)) {
      return
    }
    if (record.externalAccess === 'write') {
      return
    }
    if (operation === 'append' && record.externalAccess === 'append') {
      return
    }
    throw new Error(`Runtime package "${callerPackageId}" is not allowed to ${operation} external scope "${scopeId}" (externalAccess: "${record.externalAccess}").`)
  }

  private assertScopeWriteBudget(ownerPackageId: string | undefined, data: JsonSerializableRecord): void {
    if (!ownerPackageId) {
      return
    }
    const maxBytes = this.runtimeContentManager.getPackageTrustGrant(ownerPackageId)?.sideEffectLimits.maxScopeBytes
    if (typeof maxBytes !== 'number') {
      return
    }
    const size = estimateJsonByteSize(data)
    if (size > maxBytes) {
      throw new Error(`Runtime package "${ownerPackageId}" exceeded maxScopeBytes limit (${size} > ${maxBytes}).`)
    }
  }

  async activateRuntimePackage(packageId: string): Promise<RuntimePackageStateRecord> {
    this.assertInitialized()
    const wasActive = this.getRuntimePackages().some(pkg => pkg.id === packageId && pkg.state === 'active')
    try {
      const state = await this.runtimeContentManager.activateRuntimePackage(packageId)
      if (!wasActive && state.state === 'active') {
        await this.anchorRuntimePackageChange('activate', packageId, [packageId])
      }
      return state
    }
    catch (error) {
      await this.reportError(error, {
        message: `Failed to activate runtime package "${packageId}".`,
        source: 'runtime',
        phase: 'runtime-package:activate',
        metadata: { packageId },
      })
      throw error
    }
  }

  async unloadRuntimePackage(packageId: string, options?: RuntimePackageUnloadOptions): Promise<void> {
    this.assertInitialized()
    const wasLoaded = this.getRuntimePackages().some(pkg => pkg.id === packageId && pkg.state !== 'unloaded')
    try {
      await this.runtimeContentManager.unloadRuntimePackage(packageId, options)
      this.removeActiveLocalePackId(packageId)
      if (wasLoaded) {
        await this.anchorRuntimePackageChange('unload', packageId)
      }
    }
    catch (error) {
      await this.reportError(error, {
        message: `Failed to unload runtime package "${packageId}".`,
        source: 'runtime',
        phase: 'runtime-package:unload',
        metadata: { packageId },
      })
      throw error
    }
  }

  getRuntimePackages(): RuntimePackageStateRecord[] {
    return this.runtimeContentManager.getRuntimePackages()
  }

  registerScriptModule(record: RuntimeScriptModuleRecord): void {
    this.runtimeContentManager.registerScriptModule(record)
  }

  async runScriptModule<TScope>(moduleId: string, scope?: TScope, options?: RuntimeScriptModuleRunOptions): Promise<void> {
    this.assertInitialized()
    try {
      await this.runtimeContentManager.runScriptModule(moduleId, scope, options)
    }
    catch (error) {
      await this.reportError(error, {
        message: `Runtime script module "${moduleId}" failed.`,
        source: 'script',
        phase: 'runtime-script:run',
        metadata: { moduleId },
      })
      throw error
    }
  }

  async runScriptModuleFrom<TScope>(moduleId: string, options: RuntimeScriptModuleRunFromOptions<TScope> = {}): Promise<void> {
    this.assertInitialized()
    try {
      await this.runtimeContentManager.runScriptModuleFrom(moduleId, options)
    }
    catch (error) {
      await this.reportError(error, {
        message: `Runtime script module "${moduleId}" failed from target entry.`,
        source: 'script',
        phase: 'runtime-script:run-from',
        metadata: {
          moduleId,
          nodeId: options.nodeId,
          labelId: options.labelId,
          entryId: options.entryId,
          stepId: options.stepId,
          packageId: options.packageId,
        },
      })
      throw error
    }
  }

  async ensureRuntimePackages(packageIds: readonly string[]): Promise<void> {
    this.assertInitialized()
    await this.runtimeContentManager.ensureRuntimePackages(packageIds)
  }

  async emitRuntimePackageRendererPlugins(packageId: string, plugins: RuntimePackagePluginManifest[]): Promise<void> {
    await this.emitLogicToRender(L2R.RUNTIME_PACKAGE_PLUGIN, { packageId, plugins })
  }

  async emitRuntimePackageUnload(packageId: string, bundleName?: string): Promise<void> {
    await this.emitLogicToRender(L2R.RUNTIME_PACKAGE_UNLOAD, { packageId, bundleName })
  }

  async emitRuntimePackageFault(payload: RuntimePackageFaultPayload): Promise<void> {
    await this.emitLogicToRender(L2R.RUNTIME_PACKAGE_FAULT, payload)
  }

  async emitRuntimePackageUpgradeRequired(payload: RuntimePackageUpgradeRequiredPayload): Promise<void> {
    await this.emitLogicToRender(L2R.RUNTIME_PACKAGE_UPGRADE_REQUIRED, payload)
  }

  getLocale(): string {
    return this.assets.getLocale()
  }

  async ensureLocalePacks(locale: string, options: EnsureLocalePacksOptions = {}): Promise<RuntimePackageStateRecord[]> {
    this.assertInitialized()
    const normalizedLocale = normalizeLocale(locale)
    const packages = await this.runtimeContentManager.ensureLocalePacks(normalizedLocale, options)
    this.store.commit('setActiveLocalePacks', {
      locale: normalizedLocale,
      packageIds: this.runtimeContentManager.getActiveLocalePackIds(normalizedLocale, options),
    })
    return packages
  }

  async setLocale(locale: string, options: SetLocaleOptions = {}): Promise<void> {
    this.assertNotDestroyed()
    const normalizedLocale = normalizeLocale(locale)
    if (options.ensurePacks) {
      this.assertInitialized()
      await this.ensureLocalePacks(normalizedLocale, options)
    }
    else {
      this.store.commit('setActiveLocalePacks', {
        locale: normalizedLocale,
        packageIds: this.isInitialized
          ? this.runtimeContentManager.getActiveLocalePackIds(normalizedLocale, options)
          : [],
      })
    }
    this.assets.setLocale(normalizedLocale)
  }

  getRuntimePackageEngine(packageId?: string, journal?: RuntimeStateJournal): QuaEngineInterface {
    return packageId ? createRuntimePackageEngineFacade(this, packageId, journal) : this
  }

  async withRuntimePackageContext<T>(
    packageId: string | undefined,
    operation: (engine: QuaEngineInterface) => T | Promise<T>,
    journal?: RuntimeStateJournal,
  ): Promise<T> {
    return await operation(this.getRuntimePackageEngine(packageId, journal))
  }

  getPackageTrustGrant(packageId: string) {
    return this.runtimeContentManager.getPackageTrustGrant(packageId)
  }

  createScopedPackagePipeline(packageId: string) {
    const grant = this.runtimeContentManager.getPackageTrustGrant(packageId)
    return this.pipelineListenerTracker.createScopedPipeline(this.pipeline, packageId, {
      maxEventListeners: grant?.sideEffectLimits.maxEventListeners,
      isDisabled: () => this.isRuntimeTargetDisabled('package', packageId),
      onError: (error, event) => this.quarantineRuntimePackage(packageId, 'pipeline-listener', error, { event }).then(() => {}),
    })
  }

  createScopedPackageTimers(packageId: string): EngineTimerManagerInterface {
    return this.timerManager.createScopedView(packageId)
  }

  async reportError(error: unknown, options: EngineReportErrorOptions = {}): Promise<ReturnType<typeof createQuaErrorPayload>> {
    const payload = createQuaErrorPayload(error, {
      source: 'engine',
      severity: 'error',
      recoverable: true,
      ...options,
      metadata: {
        ...(options.metadata || {}),
        currentScene: this.getCurrentSceneName(),
        currentStepId: this.getCurrentStepId(),
      },
    })
    this.markErrorHandled(error)
    logger.error(`[${payload.source || 'engine'}] ${payload.message}`, error)
    if (!this.isDestroyed && !this.shouldSuppressRenderEvents()) {
      await emitLogicToRender(this.pipeline, L2R.SYSTEM_ERROR, payload).catch((emitError) => {
        logger.error('Failed to emit system error:', emitError)
      })
    }
    return payload
  }

  registerScene(sceneId: string, factory: SceneFactory): () => void {
    this.sceneFactories.set(sceneId, factory)
    return () => {
      if (this.sceneFactories.get(sceneId) === factory) {
        this.sceneFactories.delete(sceneId)
      }
    }
  }

  hasScene(sceneId: string): boolean {
    return this.sceneFactories.has(sceneId)
  }

  async gotoScene(target: SceneChoiceTarget, onReady?: () => Promise<void>): Promise<void> {
    await this.navigateScene(target, 'replace', {}, undefined, onReady)
  }

  async resetTo(target: SceneChoiceTarget): Promise<void> {
    await this.navigateScene(target, 'reset')
  }

  async pushScene(target: SceneChoiceTarget, options: ScenePushOptions = {}): Promise<void> {
    await this.navigateScene(target, 'push', options)
  }

  async popScene(): Promise<void> {
    const stack = this.getRuntimeState().sceneStack
    const frame = stack?.[stack.length - 1]
    if (!frame)
      throw new Error('Cannot pop the root scene.')
    await this.navigateScene(frame.target, 'pop', {}, frame)
  }

  /** Returns a check that turns false once the player went somewhere else, for work that waited on a load. */
  createNavigationGuard(): () => boolean {
    const { navigationVersion } = this
    return () => navigationVersion === this.navigationVersion && !this.isDestroyed
  }

  private async navigateScene(target: SceneChoiceTarget, operation: 'replace' | 'reset' | 'push' | 'pop', options: ScenePushOptions = {}, returning?: SuspendedScene, onReady?: () => Promise<void>, choice?: { resolved: ResolvedStoryJump, choiceId?: string, reason: string, beforeEnter: () => Promise<void> }): Promise<void> {
    this.assertInitialized()
    if (target?.kind !== 'scene')
      throw new Error('Scene navigation requires a scene target.')
    const request = ++this.sceneRequest
    const resolved = choice?.resolved ?? await this.resolveStoryTarget(target, { source: operation })
    const targetSceneId = resolved.scene?.sceneId || target.sceneId
    if (this.isRuntimeTargetDisabled('scene', targetSceneId)) {
      throw new Error(`Scene "${targetSceneId}" is currently disabled.`)
    }
    const factory = resolved.scene && this.sceneFactories.get(resolved.scene.sceneId)
    if (!factory)
      throw new Error(`Unknown scene "${target.sceneId}".`)
    const required = mergeRequiredRuntimePackages(target.requiredRuntimePackages, resolved.requiredRuntimePackages, returning?.requiredRuntimePackages)
    await this.ensureRuntimePackages(required)
    const next = await factory()
    if (request !== this.sceneRequest || this.isDestroyed) {
      await next.destroy?.()
      return
    }
    await choice?.beforeEnter()

    const runtime = this.getRuntimeState()
    let stack = [...(runtime.sceneStack ?? [])]
    const fromPoint = this.getStoryPoint()
    if (operation === 'push') {
      const parent = runtime.sceneRoute ?? (runtime.currentScene ? { kind: 'scene' as const, sceneId: runtime.currentScene } : undefined)
      if (!parent || !this.hasScene(parent.sceneId))
        throw new Error('Pushing a scene needs a registered return scene.')
      const state = this.sceneManager.getCurrentScene()?.captureState?.() ?? parent.state
      assertSerializableSceneState(state)
      const { background, characters, dialogue, choices, ui, effects, animations } = this.getViewState()
      stack.push({
        target: { ...parent, state },
        point: fromPoint,
        afterStepId: this.currentStepAbortController ? this.getCurrentStepId() : undefined,
        view: { background, characters, dialogue, choices, ui, effects, animations },
        replacedBackgrounds: runtime.replacedBackgrounds,
        requiredRuntimePackages: mergeRequiredRuntimePackages(parent.requiredRuntimePackages, this.getRequiredRuntimePackagesForPoint(fromPoint), this.getRequiredRuntimePackagesForCurrentView()),
      })
    }
    else if (operation === 'pop') {
      stack.pop()
    }
    else if (operation === 'reset') {
      stack = []
    }

    const context: SceneEnterContext = {
      ...resolved.scene!,
      target: choice?.resolved.target ?? target,
      reason: choice?.reason ?? operation,
      choiceId: choice?.choiceId,
      fromScene: runtime.currentScene ?? undefined,
      fromPoint,
      initialState: target.state,
      requiredRuntimePackages: required,
      presentation: options.presentation ?? 'scene',
      resumeAfterStepId: returning?.afterStepId,
    }
    await this.sceneManager.loadScene(next, target.transition, context, () => {
      this.abortActiveSteps()
      this.navigationVersion++
      this.resumeCursor = returning?.afterStepId ? { stepId: returning.afterStepId, after: true } : undefined
      this.clearFlowControlAdvance()
      this.store.commit('enterSceneRoute', {
        target: { ...target, requiredRuntimePackages: required },
        stack,
        view: returning?.view,
        replacedBackgrounds: returning ? returning.replacedBackgrounds : options.presentation === 'overlay' ? runtime.replacedBackgrounds : undefined,
        overlay: options.presentation === 'overlay',
        point: returning?.point ?? { ...resolved.point, sceneId: target.sceneId, stepId: resolved.point?.stepId ?? target.sceneId, requiredRuntimePackages: required },
      })
    }, async () => {
      await onReady?.()
      await this.emitViewUpdate()
    })
  }

  async loadScene(scene: Scene, transition?: SceneTransitionOptions, enterContext?: SceneEnterContext): Promise<void> {
    this.assertInitialized()
    try {
      this.sceneRequest++
      await this.sceneManager.loadScene(scene, transition, enterContext)
    }
    catch (error) {
      await this.reportError(error, {
        message: `Scene "${scene.name}" failed to load.`,
        source: 'scene',
        phase: 'scene:load',
        metadata: { sceneName: scene.name, sceneId: enterContext?.sceneId },
      })
      throw error
    }
  }

  async dialogue(steps: GameStep[]): Promise<void>
  async dialogue<TScope>(steps: OptionalGameStepFactory<TScope>, scope?: TScope): Promise<void>
  async dialogue<TScope>(steps: GameStepFactory<TScope>, scope: TScope): Promise<void>
  async dialogue<TScope = GameStepScope>(steps: GameStepSource<TScope>, scope?: TScope): Promise<void> {
    this.assertInitialized()
    try {
      const navigationVersion = this.navigationVersion
      let resolvedSteps = await resolveGameStepsAsync(steps, scope)
      if (navigationVersion !== this.navigationVersion)
        return
      if (this.resumeCursor) {
        const cursor = this.resumeCursor
        const index = resolvedSteps.findIndex(step => step.uuid === cursor.stepId)
        if (index === -1)
          throw new Error(`Cannot resume scene after missing QS step "${cursor.stepId}".`)
        this.resumeCursor = undefined
        resolvedSteps = resolvedSteps.slice(index + Number(cursor.after))
      }
      let previousAssetHints = ''
      for (const [index, step] of resolvedSteps.entries()) {
        if (this.navigationVersion !== navigationVersion) {
          break
        }
        const hints = collectUpcomingAssetHints(resolvedSteps, index)
        const hintKey = JSON.stringify(hints)
        if (hintKey !== previousAssetHints) {
          previousAssetHints = hintKey
          // Preparation is optional and must never decide or delay progression.
          void this.pipeline.emit('assets/preload', { hints }).catch(() => {})
        }
        await this.executeStep(step)
        if (this.navigationVersion !== navigationVersion) {
          break
        }
      }
    }
    catch (error) {
      await this.reportErrorOnce(error, {
        message: 'Dialogue sequence failed.',
        source: 'script',
        phase: 'dialogue:run',
      })
      throw error
    }
  }

  async executeStep(step: GameStep, options: ExecuteStepOptions = {}): Promise<void> {
    this.assertInitialized()

    const runtime = this.getRuntimeState()
    const previousStepId = runtime.currentStepId || undefined
    const point = this.resolveStepPoint(step)
    const stepHistory = [...runtime.stepHistory, step.uuid]
    const abortController = new AbortController()
    this.stepAbortControllers.push(abortController)

    try {
      const rollbackStep = this.config.store?.enableSnapshots === false || options.rollbackReplay
        ? undefined
        : await this.rollbackController.beginStep(step, point)
      const rollbackSnapshotSet = rollbackStep?.anchorReason
        ? await this.rollbackController.createSnapshotSet(step.uuid)
        : undefined

      this.store.commit('setCurrentStep', {
        stepId: step.uuid,
        stepHistory,
      })
      this.store.commit('setStoryPoint', point)

      if (rollbackStep?.anchorReason) {
        const checkpoint = await this.createCheckpointInternal({
          id: step.uuid,
          kind: 'step',
          point,
          metadata: {
            ...(step.metadata || {}),
            requiredRuntimePackages: mergeRequiredRuntimePackages(
              step.metadata?.requiredRuntimePackages,
              this.getRequiredRuntimePackagesForPoint(point),
            ),
          },
        }, rollbackSnapshotSet)
        this.rollbackController.registerStepAnchor(checkpoint, rollbackStep.anchorReason, rollbackSnapshotSet!, {
          requiredRuntimePackages: checkpoint.metadata?.requiredRuntimePackages,
        })
      }

      const stepContext: StepContext = {
        engine: this,
        stepId: step.uuid,
        previousStepId,
        point,
        signal: abortController.signal,
        store: this.store,
        assets: this.assets,
        pipeline: this.pipeline,
        t: (key, options) => this.translate(key, options),
      }
      // Code of a package works through its own view of the engine, which applies its limits
      // and ties timers and listeners to the package. Plugins keep the context above.
      const scriptPackageId = step.metadata?.runtimePackage?.packageId
      const scriptContext: StepContext = scriptPackageId && this.runtimeContentManager.getPackageManifest(scriptPackageId)
        ? {
            ...stepContext,
            engine: this.getRuntimePackageEngine(scriptPackageId),
            pipeline: this.createScopedPackagePipeline(scriptPackageId),
          }
        : stepContext

      await this.notifyPlugins('onStepStart', this.createEngineContext(step.uuid, { point }))
      await this.notifyPluginsOnStep(stepContext)
      await step.run(scriptContext)
      if (abortController.signal.aborted) {
        logger.debug(`Step execution cancelled: ${step.uuid}`)
        return
      }
      await this.notifyPlugins('onStepComplete', this.createEngineContext(step.uuid, { point }))
      if (!options.rollbackReplay) {
        await this.emitViewUpdate()
      }
    }
    catch (error) {
      if (abortController.signal.aborted) {
        logger.debug(`Step execution cancelled: ${step.uuid}`)
        return
      }
      await this.reportErrorOnce(error, {
        message: `Step "${step.uuid}" failed.`,
        source: 'script',
        phase: 'step:run',
        metadata: {
          stepId: step.uuid,
          storyPoint: point,
        },
      })
      throw error
    }
    finally {
      if (!options.rollbackReplay) {
        this.rollbackController.completeStep()
      }
      const controllerIndex = this.stepAbortControllers.lastIndexOf(abortController)
      if (controllerIndex !== -1) {
        this.stepAbortControllers.splice(controllerIndex, 1)
      }
    }
  }

  async rewind(stepUUID: string): Promise<void> {
    this.assertInitialized()
    if (this.rollbackController.hasTarget(stepUUID)) {
      await this.rollback(stepUUID, { reason: 'rewind' })
      return
    }
    await this.jumpTo(stepUUID, { reason: 'rewind', force: true })
  }

  async showDialogue(payload: DialogueIntent): Promise<void> {
    this.assertInitialized()
    const dialogue = this.withCurrentRuntimeDialogueMetadata(this.withDialogueDefaults(payload))
    this.store.commit('setDialogue', dialogue)
    const projectedDialogue = this.getEngineState().view.dialogue
    await this.emitLogicToRender(L2R.DIALOGUE_SHOW, {
      characterId: projectedDialogue.characterId,
      characterName: projectedDialogue.characterName,
      avatar: projectedDialogue.avatar,
      speaker: projectedDialogue.speaker,
      speakerStyle: projectedDialogue.speakerStyle,
      text: projectedDialogue.text,
      mode: projectedDialogue.mode,
      typewriter: projectedDialogue.typewriter,
      metadata: projectedDialogue.metadata,
    })
    await this.emitViewUpdate()
    this.scheduleFlowControlAdvance()
  }

  async hideDialogue(): Promise<void> {
    this.assertInitialized()
    this.clearFlowControlAdvance()
    this.store.commit('hideDialogue')
    await this.emitLogicToRender(L2R.DIALOGUE_HIDE, {})
    await this.emitViewUpdate()
  }

  async showChoices(choices: ChoiceIntent[]): Promise<void> {
    this.assertInitialized()
    const normalized = choices.map((choice) => {
      const projected = this.withCurrentRuntimeContentMetadata(choice)
      const contentPackageId = this.getCurrentRuntimePackageId()
      const presentation = contentPackageId && projected.presentation
        ? tagChoicePresentationWithRuntimePackage(projected.presentation, contentPackageId)
        : projected.presentation
      const projectedChoice = {
        ...projected,
        presentation,
      }
      return {
        ...projectedChoice,
        enabled: choice.enabled !== false,
        metadata: normalizeChoiceMetadata(projectedChoice),
      }
    })
    this.store.commit('setChoices', normalized)
    if (normalized.length > 0) {
      await this.createInternalRollbackAnchor('choice', {
        requiredRuntimePackages: this.getRequiredRuntimePackagesForCurrentState(this.getStoryPoint()),
      })
    }
    await this.emitLogicToRender(L2R.DIALOGUE_CHOICE, { choices: normalized })
    this.clearFlowControlAdvance()
    const flowControl = this.getEngineState().view.flowControl
    if (normalized.length > 0 && flowControl.stopAtChoices && flowControl.mode !== 'normal') {
      this.store.commit('setFlowControl', createFlowControlProjection({
        ...flowControl,
        revision: flowControl.revision + 1,
        mode: 'normal',
      }))
    }
    await this.emitViewUpdate()
  }

  async clearChoices(): Promise<void> {
    this.assertInitialized()
    this.store.commit('setChoices', [])
    await this.emitViewUpdate()
    this.scheduleFlowControlAdvance()
  }

  async showCharacter(payload: CharacterIntent): Promise<void> {
    this.assertInitialized()
    this.store.commit('upsertCharacter', { character: payload, contentPackageId: this.getCurrentRuntimePackageId() })
    const { metadata } = this.getEngineState().view.characters.find(character => character.id === payload.id)!
    const character = { ...payload, visible: payload.visible !== false, ...(metadata ? { metadata } : {}) }
    await this.emitLogicToRender(L2R.CHARACTER_SHOW, character)
    await this.emitViewUpdate()
  }

  async hideCharacter(id: string): Promise<void> {
    this.assertInitialized()
    this.store.commit('hideCharacter', id)
    await this.emitLogicToRender(L2R.CHARACTER_HIDE, { id })
    await this.emitViewUpdate()
  }

  async moveCharacter(id: string, position: CharacterIntent['position']): Promise<void> {
    this.assertInitialized()
    this.store.commit('moveCharacter', { id, position, contentPackageId: this.getCurrentRuntimePackageId() })
    await this.emitLogicToRender(L2R.CHARACTER_MOVE, { id, position })
    await this.emitViewUpdate()
  }

  async setCharacterExpression(id: string, expression?: string): Promise<void> {
    this.assertInitialized()
    this.store.commit('setCharacterExpression', { id, expression, contentPackageId: this.getCurrentRuntimePackageId() })
    await this.emitLogicToRender(L2R.CHARACTER_EXPRESSION, { id, expression })
    await this.emitViewUpdate()
  }

  async setCharacterSprite(id: string, sprite?: string): Promise<void> {
    this.assertInitialized()
    this.store.commit('setCharacterSprite', { id, sprite, contentPackageId: this.getCurrentRuntimePackageId() })
    await this.emitLogicToRender(L2R.CHARACTER_SPRITE, { id, sprite })
    await this.emitViewUpdate()
  }

  async setBackgroundProjection(background?: BackgroundIntent): Promise<void> {
    this.assertInitialized()
    const packageId = this.getCurrentRuntimePackageId()
    const { runtime, view } = this.getEngineState()
    const projectedBackground = background
      ? editBackground(view.background, background, packageId)
      : undefined
    this.store.commit('setBackground', {
      background: projectedBackground,
      replaced: trackReplacedBackground(runtime.replacedBackgrounds, view.background, projectedBackground, packageId),
    })
    if (projectedBackground) {
      await this.emitLogicToRender(L2R.BACKGROUND_SET, projectedBackground)
    }
    else {
      await this.emitLogicToRender(L2R.BACKGROUND_CLEAR, {})
    }
    await this.emitViewUpdate()
  }

  async clearRuntimePackageBackground(packageId: string): Promise<void> {
    this.assertInitialized()
    const previous = this.getEngineState().view.background
    this.store.commit('clearBackgroundByRuntimePackage', packageId)
    const background = this.getEngineState().view.background
    if (!background)
      await this.emitLogicToRender(L2R.BACKGROUND_CLEAR, {})
    else if (background !== previous)
      await this.emitLogicToRender(L2R.BACKGROUND_SET, background)
    await this.emitViewUpdate()
  }

  async setAnimationProjection(animation: ActiveAnimationProjection): Promise<void> {
    this.assertInitialized()
    this.store.commit('upsertAnimation', animation)
    await this.emitViewUpdate()
  }

  async removeAnimationProjection(id: string): Promise<void> {
    this.assertInitialized()
    this.store.commit('removeAnimation', id)
    await this.emitViewUpdate()
  }

  async clearAnimationProjections(): Promise<void> {
    this.assertInitialized()
    this.store.commit('clearAnimations')
    await this.emitViewUpdate()
  }

  async setPluginProjection<T = unknown>(pluginId: string, projection?: T): Promise<void> {
    this.assertInitialized()
    const current = this.getEngineState().view.plugins?.[pluginId]
    // Changing something in a projection the host already has does not hand the projection over.
    const belongsToHost = shouldTagPluginProjectionWithRuntimePackage(current)
    const projected = !belongsToHost && shouldTagPluginProjectionWithRuntimePackage(projection)
      ? this.withCurrentRuntimeContentConfig(projection as Readonly<Record<string, unknown>>) as T
      : projection
    this.store.commit('setPluginProjection', { pluginId, projection: projected })
    await this.emitViewUpdate()
  }

  async getAssetMetadata(type: 'audio' | 'images' | 'characters' | 'video' | 'fonts' | 'scripts' | 'data', assetName: string): Promise<unknown> {
    this.assertInitialized()
    return await this.assets.getMediaMetadata(type, assetName)
  }

  async resolveStoryAssetRef(ref: StoryAssetRef): Promise<ResolvedStoryAsset> {
    this.assertInitialized()
    const targetPackageId = ref.runtimePackageId
    if (targetPackageId) {
      await this.ensureRuntimePackages([targetPackageId])
    }
    const asset = await this.assets.getAsset(ref.type, ref.name, targetPackageId ? { targetPackageId } : undefined)
      .catch((error) => {
        // Packages may refer to base game art without bundling a copy of it.
        if (!targetPackageId || (error as { code?: unknown })?.code !== 'ASSET_NOT_FOUND')
          throw error
        return this.assets.getAsset(ref.type, ref.name)
      })
    const contentPackageId = ref.runtimePackageId || targetPackageId || getAssetRuntimePackageId(asset)
    return {
      ref: cloneStoryAssetRef(ref),
      asset,
      contentPackageId,
      requiredRuntimePackages: contentPackageId ? [contentPackageId] : [],
    }
  }

  async showUI(elementId: string, config: Record<string, unknown> = {}): Promise<void> {
    this.assertInitialized()
    const projectedConfig = this.withCurrentRuntimeContentConfig(config)
    this.store.commit('upsertUiOverlay', { elementId, config: projectedConfig, contentPackageId: this.getCurrentRuntimePackageId() })
    await this.emitLogicToRender(L2R.UI_SHOW, { elementId, config: projectedConfig })
    await this.emitViewUpdate()
  }

  async hideUI(elementId: string): Promise<void> {
    this.assertInitialized()
    this.store.commit('removeUiOverlay', elementId)
    await this.emitLogicToRender(L2R.UI_HIDE, { elementId })
    await this.emitViewUpdate()
  }

  async updateUI(elementId: string, config: Record<string, unknown>): Promise<void> {
    this.assertInitialized()
    const projectedConfig = this.withCurrentRuntimeContentConfig(config)
    this.store.commit('upsertUiOverlay', { elementId, config: projectedConfig, contentPackageId: this.getCurrentRuntimePackageId() })
    await this.emitLogicToRender(L2R.UI_UPDATE, { elementId, config: projectedConfig })
    await this.emitViewUpdate()
  }

  async applyEffect(effect: EffectIntent): Promise<void> {
    this.assertInitialized()
    const effectOptions = (effect.options || this.getCurrentRuntimePackageId())
      ? this.withCurrentRuntimeContentConfig(effect.options || {})
      : undefined
    const next = {
      ...effect,
      id: effect.id || `${effect.type}:${Date.now()}`,
      options: effectOptions,
    }
    this.store.commit('upsertEffect', { effect: next, contentPackageId: this.getCurrentRuntimePackageId() })
    const eventMap: Partial<Record<string, LogicToRenderEvents>> = {
      fade_in: L2R.EFFECT_FADE_IN,
      fade_out: L2R.EFFECT_FADE_OUT,
      shake: L2R.EFFECT_SHAKE,
      flash: L2R.EFFECT_FLASH,
    }
    const eventType = eventMap[next.type]
    if (eventType) {
      await this.emitLogicToRender(eventType, next)
    }
    await this.emitViewUpdate()
  }

  async clearEffect(id: string): Promise<void> {
    this.assertInitialized()
    this.store.commit('removeEffect', id)
    await this.emitViewUpdate()
  }

  getAssets(): QuaAssets {
    return this.assets
  }

  getAppVersion(): string | undefined {
    return this.config.appVersion || this.config.assets?.appVersion
  }

  getProjectInfo(): EngineProjectInfo | undefined {
    return this.config.project ? { ...this.config.project } : undefined
  }

  getGameOverState(): EngineGameOverState | undefined {
    return cloneGameOverState(this.getRuntimeState().gameOver)
  }

  async endGame(options: EndGameOptions = {}): Promise<EngineGameOverState> {
    this.assertInitialized()
    this.clearFlowControlAdvance()
    this.abortActiveSteps()

    const point = this.getStoryPoint()
    const gameOver = createGameOverState({
      options,
      endedAt: Date.now(),
      currentScene: this.getCurrentSceneName(),
      currentStepId: this.getCurrentStepId(),
      storyPoint: point,
      requiredRuntimePackages: this.getRequiredRuntimePackagesForCurrentState(point),
    })
    const shouldEmitViewUpdate = this.getEngineState().view.flowControl.mode !== 'normal'
    if (shouldEmitViewUpdate) {
      this.updateFlowControl({ mode: 'normal' })
    }
    this.store.commit('setGameOver', gameOver)
    await this.pausePlaytime('game-over')
    if (shouldEmitViewUpdate) {
      await this.emitViewUpdate()
    }
    const payload = createGameOverPayload(gameOver)
    await this.emitLogicToRender(L2R.GAME_OVER, payload)
    return cloneGameOverState(gameOver)!
  }

  getPipeline(): Pipeline {
    return this.pipeline
  }

  async translate(key: string, options?: TranslateInput): Promise<string> {
    this.assertInitialized()
    return await this.assets.translate(key, this.withCurrentTranslationTarget(options))
  }

  getStore(): QuaStore {
    return this.store
  }

  getViewState() {
    return cloneViewProjection(this.getEngineState().view)
  }

  getFlowControlState(): ViewFlowControlProjection {
    return cloneFlowControlProjection(this.getEngineState().view.flowControl)
  }

  async setFlowControlOptions(options: FlowControlRuntimeOptions): Promise<void> {
    this.assertNotDestroyed()
    this.updateFlowControl(options)
    if (this.isInitialized) {
      await this.emitViewUpdate()
      this.scheduleFlowControlAdvance()
    }
  }

  async setDialogueOptions(options: DialogueOptions): Promise<void> {
    this.assertNotDestroyed()
    this.config = {
      ...this.config,
      dialogue: {
        ...(this.config.dialogue || {}),
        ...options,
      },
    }
  }

  async setFlowControlMode(mode: FlowControlMode): Promise<void> {
    this.assertInitialized()
    this.updateFlowControl({ mode })
    await this.emitViewUpdate()
    this.scheduleFlowControlAdvance()
  }

  async setFlowControlPolicy(policy: FlowControlPolicy): Promise<void> {
    this.assertInitialized()
    this.updateFlowControl({ policy })
    await this.emitViewUpdate()
    this.scheduleFlowControlAdvance()
  }

  async resetFlowControlPolicy(): Promise<void> {
    this.assertInitialized()
    const current = this.getEngineState().view.flowControl
    this.updateFlowControl({ policy: current.defaultPolicy }, { replacePolicy: true })
    await this.emitViewUpdate()
    this.scheduleFlowControlAdvance()
  }

  async startAuto(): Promise<void> {
    await this.setFlowControlMode('auto')
  }

  async stopAuto(): Promise<void> {
    this.assertInitialized()
    if (this.getEngineState().view.flowControl.mode === 'auto') {
      await this.setFlowControlMode('normal')
    }
  }

  async startSkip(): Promise<void> {
    await this.setFlowControlMode('skip')
  }

  async stopSkip(): Promise<void> {
    this.assertInitialized()
    if (this.getEngineState().view.flowControl.mode === 'skip') {
      await this.setFlowControlMode('normal')
    }
  }

  async startFastForward(): Promise<void> {
    await this.setFlowControlMode('fast-forward')
  }

  async stopFastForward(): Promise<void> {
    this.assertInitialized()
    if (this.getEngineState().view.flowControl.mode === 'fast-forward') {
      await this.setFlowControlMode('normal')
    }
  }

  async setUiVisible(visible: boolean): Promise<void> {
    this.assertInitialized()
    this.store.commit('setUiVisible', visible)
    this.scheduleFlowControlAdvance()
    await this.emitViewUpdate()
  }

  async setLayoutProjection(layout: ViewLayoutInput): Promise<void> {
    this.assertInitialized()
    this.store.commit('setLayout', createViewLayoutProjection(layout))
    await this.emitViewUpdate()
  }

  async setRendererOptions(options: { targetFrameRate?: number }): Promise<void> {
    this.assertNotDestroyed()
    this.store.commit('setRenderer', options.targetFrameRate != null
      ? { targetFrameRate: Math.round(options.targetFrameRate) }
      : undefined)
    if (this.isInitialized) {
      await this.emitViewUpdate()
    }
  }

  getPluginProjection<T = unknown>(pluginId: string): T | undefined {
    return cloneUnknownValue(this.getEngineState().view.plugins[pluginId]) as T | undefined
  }

  getStoryPoint(): StoryPoint | undefined {
    const point = this.getRuntimeState().currentStoryPoint
    return point ? { ...point } : undefined
  }

  async setStoryPoint(point: StoryPoint): Promise<void> {
    this.assertInitialized()
    this.store.commit('setStoryPoint', cloneStoryPoint(point))
    await this.emitViewUpdate()
  }

  async createCheckpoint(options: CreateCheckpointOptions = {}): Promise<EngineCheckpoint> {
    this.syncPlaytime()
    const point = cloneStoryPoint(options.point || this.getStoryPoint() || this.createCurrentStoryPoint())
    const id = options.id || this.createCheckpointId(options.kind || 'manual', point)
    const checkpointState = this.captureCheckpointStateSnapshot()
    const snapshotSet = await this.rollbackController.createSnapshotSet(id)
    try {
      const checkpoint = await this.createCheckpointInternal({ ...options, id, point }, snapshotSet)
      const currentEntryIndex = this.rollbackController.getCurrentEntryIndex()
      this.rollbackController.registerStepAnchor(checkpoint, checkpoint.kind, snapshotSet, {
        requiredRuntimePackages: checkpoint.metadata?.requiredRuntimePackages,
      }, currentEntryIndex === undefined ? undefined : currentEntryIndex + 1, !this.rollbackController.hasActiveEntry())
      return checkpoint
    }
    catch (error) {
      await this.cleanupCheckpointState(checkpointState, snapshotSet)
      throw error
    }
  }

  private async createCheckpointInternal(options: CreateCheckpointOptions = {}, snapshotSet?: RollbackSnapshotSet): Promise<EngineCheckpoint> {
    this.assertInitialized()
    if (!snapshotSet) {
      this.syncPlaytime()
    }
    const point = cloneStoryPoint(options.point || this.getStoryPoint() || this.createCurrentStoryPoint())
    const id = options.id || this.createCheckpointId(options.kind || 'manual', point)
    const metadata = createCheckpointMetadata(
      {
        ...(options.metadata || {}),
        ...(snapshotSet ? { rollbackSnapshotSet: cloneRollbackSnapshotSet(snapshotSet) } : {}),
      },
      this.getRequiredRuntimePackagesForCurrentState(point),
    )
    const resolvedSnapshotSet = snapshotSet || await this.rollbackController.createSnapshotSet(id)
    const snapshotId = resolvedSnapshotSet.storeSnapshots[this.store.getName()]
      || Object.values(resolvedSnapshotSet.storeSnapshots)[0]
    const checkpoint: EngineCheckpoint = {
      id,
      point,
      snapshotId,
      kind: options.kind || 'manual',
      metadata,
    }

    await this.notifyPlugins('onBeforeCheckpoint', this.createEngineContext(point.stepId, { point, checkpoint }))
    this.store.commit('upsertCheckpoint', checkpoint)
    await this.notifyPlugins('onAfterCheckpoint', this.createEngineContext(point.stepId, { point, checkpoint }))
    return cloneCheckpoint(checkpoint)
  }

  getCheckpoint(id: string): EngineCheckpoint | undefined {
    const checkpoint = this.getEngineState().checkpoints[id]
    return checkpoint ? cloneCheckpoint(checkpoint) : undefined
  }

  getRollbackConfig(): RollbackConfig {
    return this.rollbackController.getConfig()
  }

  setRollbackConfig(patch: RollbackConfigPatch): RollbackConfig {
    const config = this.rollbackController.setConfig(patch)
    this.config = {
      ...this.config,
      rollback: config,
    }
    return config
  }

  getRollbackTargets(): RollbackTargetInfo[] {
    return this.rollbackController.getTargets()
  }

  canRollback(): boolean {
    return this.rollbackController.canRollback()
  }

  canRollForward(): boolean {
    return this.rollbackController.canRollForward()
  }

  async rollback(target?: RollbackTarget, options: RollbackNavigationOptions = {}): Promise<void> {
    await this.executeRollbackNavigation('rollback', target, options)
  }

  async rollForward(target?: RollbackTarget, options: RollbackNavigationOptions = {}): Promise<void> {
    await this.executeRollbackNavigation('forward', target, options)
  }

  private async executeRollbackNavigation(
    direction: 'rollback' | 'forward',
    target: RollbackTarget | undefined,
    options: RollbackNavigationOptions,
  ): Promise<void> {
    this.assertInitialized()

    const runDefault = async (
      overrideTarget: RollbackTarget | undefined = target,
      overrideOptions: RollbackNavigationOptions = options,
    ) => {
      const beforeScopes = cloneJsonValue(this.getEngineState().scopes || {})
      let rollbackContext: RollbackContext | undefined
      const captureHook = this.registerLifecycleCaptureForRollback((ctx) => {
        rollbackContext = ctx
      })
      try {
        this.abortActiveSteps()
        this.navigationVersion++
        this.clearFlowControlAdvance()
        await this.withSuppressedRenderEvents(async () => {
          if (direction === 'rollback') {
            await this.rollbackController.rollback(overrideTarget, overrideOptions)
          }
          else {
            await this.rollbackController.rollForward(overrideTarget, overrideOptions)
          }
        })
        this.applyScopeRollbackLifecycles(beforeScopes, rollbackContext)
      }
      finally {
        captureHook()
      }
    }

    const resolveContext: RollbackResolveContext = {
      engine: this,
      direction,
      target,
      options,
      currentSceneName: this.getCurrentSceneName(),
      currentStepId: this.getCurrentStepId(),
      currentPoint: this.getStoryPoint(),
      runDefault,
    }

    // 1. Check current Scene rollbackPolicy / onRollback
    const currentScene = this.sceneManager.getCurrentScene()
    if (currentScene) {
      const sceneOwnerPackageId = this.runtimeContentManager.getSceneOwnerPackageId(currentScene.name)
      if (currentScene.rollbackPolicy === 'block' && !options.force) {
        throw new Error(`Rollback is blocked by scene "${currentScene.name}".`)
      }
      if (currentScene.onRollback) {
        let sceneResolution: RollbackResolution | void
        try {
          sceneResolution = await currentScene.onRollback(resolveContext)
        }
        catch (error) {
          if (sceneOwnerPackageId) {
            await this.quarantineRuntimePackage(sceneOwnerPackageId, 'scene', error, { sceneName: currentScene.name, hook: 'onRollback' })
            sceneResolution = undefined
          }
          else {
            throw error
          }
        }
        if (await this.applyRollbackResolution(sceneResolution, resolveContext, options.force === true, Boolean(sceneOwnerPackageId))) {
          return
        }
      }
    }

    // 2. Check registered EngineConfig / registerLifecycleHooks onResolveRollback
    for (const hookSet of this.lifecycleHooks) {
      if (!hookSet.onResolveRollback) {
        continue
      }
      const resolution = await hookSet.onResolveRollback(resolveContext)
      if (await this.applyRollbackResolution(resolution, resolveContext, options.force === true, false)) {
        return
      }
    }

    // 3. Check active plugins' onResolveRollback
    for (const plugin of this.plugins.values()) {
      if (!plugin.onResolveRollback || this.isPluginDisabled(plugin)) {
        continue
      }
      const ownerPackageId = this.runtimeContentManager.getPluginOwnerPackageId(plugin.name)
      let resolution: RollbackResolution | void
      try {
        resolution = await plugin.onResolveRollback(resolveContext)
      }
      catch (error) {
        if (ownerPackageId) {
          await this.quarantineRuntimePackage(ownerPackageId, 'plugin-hook', error, { pluginName: plugin.name, hook: 'onResolveRollback' })
          continue
        }
        throw error
      }
      if (await this.applyRollbackResolution(resolution, resolveContext, options.force === true, Boolean(ownerPackageId))) {
        return
      }
    }

    await runDefault()
  }

  private async applyRollbackResolution(
    resolution: RollbackResolution | void,
    context: RollbackResolveContext,
    force: boolean,
    isPackageOwned: boolean,
  ): Promise<boolean> {
    if (!resolution || resolution === 'default') {
      return false
    }
    if (resolution.mode === 'block') {
      if (force && isPackageOwned) {
        return false
      }
      throw new Error(resolution.reason || 'Rollback is blocked by lifecycle policy.')
    }
    if (resolution.mode === 'redirect') {
      await context.runDefault(resolution.target, context.options)
      return true
    }
    if (resolution.mode === 'custom') {
      await resolution.handler(context)
      return true
    }
    return false
  }

  private lastRollbackCapture?: (ctx: RollbackContext) => void

  private registerLifecycleCaptureForRollback(capture: (ctx: RollbackContext) => void): () => void {
    const prev = this.lastRollbackCapture
    this.lastRollbackCapture = capture
    return () => {
      this.lastRollbackCapture = prev
    }
  }

  private applyScopeRollbackLifecycles(
    beforeScopes: Record<string, EngineScopeRecord>,
    rollbackContext: RollbackContext | undefined,
  ): void {
    const afterScopes = this.getEngineState().scopes || {}
    for (const def of this.scopeRegistry.getAllDefinitions()) {
      const policy = def.lifecycle?.onRollback
      const prevRecord = beforeScopes[def.id]
      const targetRecord = afterScopes[def.id]
      if (!policy || policy === 'restore') {
        const nextData = targetRecord?.data ?? def.initialState
        if (JSON.stringify(prevRecord?.data) !== JSON.stringify(nextData)) {
          this.scopeRegistry.notifyChange(def.id, nextData, prevRecord?.data)
        }
        continue
      }
      let nextData: JsonSerializableRecord | undefined
      if (policy === 'preserve') {
        nextData = prevRecord ? cloneJsonValue(prevRecord.data) : undefined
      }
      else if (policy === 'reset') {
        nextData = cloneJsonValue(def.initialState)
      }
      else if (typeof policy === 'function') {
        const ctx: RollbackContext = rollbackContext || {
          direction: 'rollback',
          target: {
            entryIndex: 0,
            stepId: this.getCurrentStepId() || '',
            point: this.getStoryPoint() || this.createCurrentStoryPoint(),
            segmentId: '',
            fixed: false,
            decision: false,
            requiredRuntimePackages: [],
          },
          anchor: {
            id: '',
            entryIndex: 0,
            replayStartEntryIndex: 0,
            segmentId: '',
            reason: 'rollback',
            snapshotSet: { id: '', storeSnapshots: {}, createdAt: Date.now() },
          },
          replayedEntries: [],
        }
        nextData = cloneJsonValue(policy(
          cloneJsonValue(prevRecord?.data ?? def.initialState),
          cloneJsonValue(targetRecord?.data ?? def.initialState),
          ctx,
        ))
      }
      if (nextData) {
        const baseRecord: EngineScopeRecord = targetRecord || prevRecord || {
          id: def.id,
          ...(def.ownerPackageId ? { ownerPackageId: def.ownerPackageId } : {}),
          version: def.version,
          externalAccess: def.externalAccess,
          data: nextData,
          updatedAt: Date.now(),
        }
        this.store.commit('upsertScope', {
          ...baseRecord,
          data: nextData,
          updatedAt: Date.now(),
        })
        this.scopeRegistry.notifyChange(def.id, nextData, targetRecord?.data)
      }
    }
  }

  async createRollbackAnchor(reason: RollbackAnchorReason | string = 'developer', metadata?: Record<string, unknown>): Promise<RollbackAnchor | undefined> {
    this.assertInitialized()
    const anchor = await this.createInternalRollbackAnchor(reason, metadata)
    if (!anchor) {
      if (this.rollbackController.isReplaying()) {
        return undefined
      }
      throw new Error('Unable to create rollback anchor without an active rollback entry.')
    }
    return anchor
  }

  private async createInternalRollbackAnchor(
    reason: RollbackAnchorReason | string = 'developer',
    metadata?: Record<string, unknown>,
    replayStart: 'current-entry' | 'after-current-entry' = 'after-current-entry',
  ): Promise<RollbackAnchor | undefined> {
    const manual = await this.rollbackController.createManualAnchor(reason, metadata)
    if (!manual) {
      return undefined
    }
    const currentEntryIndex = this.rollbackController.getCurrentEntryIndex()
    const point = this.getStoryPoint() || this.createCurrentStoryPoint()
    const checkpointState = this.captureCheckpointStateSnapshot()
    this.syncPlaytime()
    const snapshotSet = await this.rollbackController.createSnapshotSet(`rollback-anchor:${String(reason)}:${point.stepId}`)
    try {
      const checkpoint = await this.createCheckpointInternal({
        kind: reason === 'choice' ? 'choice' : 'manual',
        point,
        metadata: {
          ...(metadata || {}),
          rollbackAnchorReason: reason,
        },
      }, snapshotSet)
      const anchor = this.rollbackController.registerStepAnchor(
        checkpoint,
        manual.reason,
        snapshotSet,
        metadata,
        currentEntryIndex === undefined
          ? undefined
          : replayStart === 'current-entry'
            ? currentEntryIndex
            : currentEntryIndex + 1,
        replayStart === 'current-entry' || !this.rollbackController.hasActiveEntry(),
      )
      if (!anchor) {
        throw new Error('Unable to register rollback anchor.')
      }
      return anchor
    }
    catch (error) {
      await this.cleanupCheckpointState(checkpointState, snapshotSet)
      throw error
    }
  }

  async markRollbackBoundary(reason = 'developer', metadata?: Record<string, unknown>): Promise<void> {
    this.assertInitialized()
    await this.createInternalRollbackAnchor(reason, {
      ...(metadata || {}),
      rollbackBoundaryReason: reason,
    }, 'current-entry')
    await this.rollbackController.markBoundary(reason, metadata)
  }

  async fixRollback(metadata?: Record<string, unknown>): Promise<void> {
    this.assertInitialized()
    this.rollbackController.fixRollback(metadata)
  }

  /**
   * Keep a rewind anchor for the state around a package change. Packages stream in
   * and out while the player reads, so this must never cut the history they already
   * have. Hosts that want a cut call `markRollbackBoundary()`.
   */
  private async anchorRuntimePackageChange(operation: 'activate' | 'unload', packageId: string, requiredRuntimePackages: string[] = []): Promise<void> {
    // A step that is still running cannot be resumed halfway, so its own anchors stay authoritative.
    if (!this.rollbackController.isEnabled() || this.rollbackController.hasActiveEntry()) {
      return
    }
    await this.createInternalRollbackAnchor('runtime-package', {
      operation,
      packageId,
      ...(requiredRuntimePackages.length > 0 ? { requiredRuntimePackages } : {}),
    })
  }

  /** Returns a callback that aligns freshly restored story state with the running packages. */
  private prepareRuntimeReconciliation(): () => Promise<void> {
    const session = this.runtimeContentManager.captureSessionState()
    return async () => {
      await this.runtimeContentManager.reconcileRestoredState(session, 'story')
      for (const def of this.scopeRegistry.getAllDefinitions()) {
        if (this.getEngineState().scopes?.[def.id])
          continue
        this.store.commit('upsertScope', {
          id: def.id,
          ...(def.ownerPackageId ? { ownerPackageId: def.ownerPackageId } : {}),
          version: def.version,
          externalAccess: def.externalAccess,
          data: cloneJsonValue(def.initialState),
          updatedAt: Date.now(),
        })
      }
      await this.runtimeContentManager.applyMissingStoreMigrations()
    }
  }

  registerRollbackStore(name: string, store: QuaStore): void {
    this.rollbackController.registerStore(name, store)
  }

  unregisterRollbackStore(name: string): void {
    this.rollbackController.unregisterStore(name)
  }

  registerPluginStore(name: string, store: QuaStore): void {
    this.rollbackController.registerStore(name, store)
  }

  unregisterPluginStore(name: string): void {
    this.rollbackController.unregisterStore(name)
  }

  waitFor<T extends LogicToRenderEvents | RenderToLogicEvents>(
    event: T,
    matcher?: (payload: EventPayload<T>) => boolean,
    options?: { timeout?: number, signal?: any },
  ): Promise<EventPayload<T>> {
    if (this.rollbackController.isReplaying()) {
      const payload = this.rollbackController.consumeReplayInput(event, matcher)
      return this.pipeline.receive({ type: String(event), payload }).then(() => payload)
    }
    if (this.isDestroyed || this.destroyAbortController.signal.aborted) {
      return Promise.reject(new Error(`Waiting for ${event} was cancelled`))
    }
    const baseSignal = options?.signal || this.currentStepAbortController?.signal
    if (baseSignal?.aborted) {
      return Promise.reject(new Error(`Waiting for ${event} was cancelled`))
    }
    const { signal, cleanup } = combineWithDestroySignal(baseSignal, this.destroyAbortController.signal)
    const waiting = waitForPipelineEvent(this.pipeline, event, matcher, { ...options, signal })
      .then((payload) => {
        this.rollbackController.recordInput(event, payload)
        return payload
      })
      .finally(cleanup)
    if (event === R2L.USER_ADVANCE && this.flowControlAdvanceTimer === undefined) {
      this.scheduleFlowControlAdvance()
    }
    return waiting
  }

  registerStoryTargetResolver(resolver: StoryTargetResolver): () => void {
    this.storyTargetResolvers.push(resolver)
    return () => {
      const index = this.storyTargetResolvers.indexOf(resolver)
      if (index !== -1) {
        this.storyTargetResolvers.splice(index, 1)
      }
    }
  }

  async jumpToChoice(choiceId: string, options: ChoiceJumpOptions = {}): Promise<void> {
    this.assertInitialized()
    try {
      const isCurrent = this.createNavigationGuard()
      const choice = this.getViewState().choices.find(item => item.id === choiceId)
      if (!choice) {
        throw new Error(`Unable to resolve choice "${choiceId}" from current engine-owned choices.`)
      }
      if (choice.enabled === false) {
        throw new Error(`Cannot jump through disabled choice "${choiceId}".`)
      }
      const target = (choice as { target?: ChoiceTarget }).target || getChoiceMetadataTarget(choice.metadata)
      if (!target) {
        throw new Error(`Choice "${choiceId}" does not declare a structured jump target.`)
      }

      const resolved = await this.resolveStoryTarget(target, {
        choiceId,
        source: 'choice',
      })
      const requiredRuntimePackages = mergeRequiredRuntimePackages(
        target.requiredRuntimePackages as string[] | undefined,
        resolved.requiredRuntimePackages as string[] | undefined,
        getMetadataRequiredRuntimePackages(choice.metadata as Record<string, unknown> | undefined),
      )
      if (requiredRuntimePackages.length > 0) {
        await this.ensureRuntimePackages(requiredRuntimePackages)
      }

      // Load the target before leaving: when that fails the player still has the choices.
      const { script } = resolved
      const steps = script && options.runTarget !== false
        ? await this.runtimeContentManager.prepareScriptSteps(script.moduleId, {
            locale: this.getLocale(),
            nodeId: script.nodeId,
            labelId: script.labelId,
            entryId: script.entryId,
            stepId: script.stepId,
            packageId: script.packageId,
            scope: script.scope,
          })
        : undefined
      if (!isCurrent())
        return

      if (resolved.scene) {
        await this.enterResolvedScene(resolved, choiceId, options)
        return
      }
      if (resolved.checkpoint) {
        await this.jumpTo(resolved.checkpoint, options)
      }
      else if (resolved.point) {
        await this.jumpTo(resolved.point, options)
      }
      if (options.clearChoices !== false && this.getViewState().choices.length > 0) {
        await this.clearChoices()
      }
      if (steps) {
        await this.dialogue(steps)
      }
    }
    catch (error) {
      await this.reportErrorOnce(error, {
        message: `Choice jump "${choiceId}" failed.`,
        source: 'engine',
        phase: 'choice:jump',
        metadata: { choiceId },
      })
      throw error
    }
  }

  async resolveStoryTarget(target: ChoiceTarget, context: Partial<StoryTargetResolveContext> = {}): Promise<ResolvedStoryJump> {
    this.assertInitialized()
    const resolvedContext: StoryTargetResolveContext = {
      engine: this,
      assets: this.assets,
      target,
      currentPoint: context.currentPoint || this.getStoryPoint(),
      currentSceneId: context.currentSceneId || this.getCurrentSceneName(),
      choiceId: context.choiceId,
      source: context.source,
    }
    const resolve = async () => await this.resolveBuiltInStoryTarget(target, resolvedContext)
      || await this.resolveStoryTargetFromResolvers(target, resolvedContext)

    const mounted = await resolve()
    if (mounted) {
      return mounted
    }
    // The target may be in a package that is not running yet. A registry can know it by target only.
    let unavailable: unknown
    const mayHaveChanged = await this.runtimeContentManager.ensureStoryTargetPackages(target).catch((error) => {
      unavailable = error
      return false
    })
    if (mayHaveChanged) {
      const woken = await resolve()
      if (woken) {
        return woken
      }
    }
    if (await this.runtimeContentManager.resolveStoryTargetFromRegistry(target, resolvedContext)) {
      const loaded = await resolve()
      if (loaded) {
        return loaded
      }
    }

    throw unavailable ?? new Error(`Unable to resolve story target: ${JSON.stringify(target)}`)
  }

  private async resolveBuiltInStoryTarget(target: ChoiceTarget, context: StoryTargetResolveContext): Promise<ResolvedStoryJump | undefined> {
    switch (target.kind) {
      case 'checkpoint': {
        const checkpoint = this.getCheckpoint(target.id)
        return checkpoint
          ? {
              target,
              checkpoint,
              point: checkpoint.point,
              requiredRuntimePackages: getMetadataRequiredRuntimePackages(checkpoint.metadata),
            }
          : undefined
      }
      case 'scene': {
        assertSerializableSceneState(target.state)
        if (!this.sceneFactories.has(target.sceneId)) {
          return undefined
        }
        return {
          target,
          requiredRuntimePackages: mergeRequiredRuntimePackages(target.requiredRuntimePackages, this.runtimeContentManager.sceneOwner(target.sceneId)),
          scene: {
            sceneId: target.sceneId,
            entry: target.entry,
            initialState: target.state,
            transition: target.transition,
          },
          point: {
            ...createSceneTargetBasePoint(context.currentPoint),
            sceneId: target.sceneId,
            entryId: target.entry,
            stepId: target.entry || target.sceneId,
          },
        }
      }
      case 'script': {
        assertSerializableSceneState(target.scope)
        if (!this.runtimeContentManager.hasScriptModule(target.moduleId)) {
          return undefined
        }
        return {
          target,
          requiredRuntimePackages: mergeRequiredRuntimePackages(
            target.requiredRuntimePackages as string[] | undefined,
            target.packageId ? [target.packageId] : [],
          ),
          point: {
            ...(context.currentPoint || {}),
            nodeId: target.nodeId || context.currentPoint?.nodeId,
            labelId: target.labelId || context.currentPoint?.labelId,
            entryId: target.entryId || context.currentPoint?.entryId,
            stepId: target.stepId || target.labelId || target.nodeId || target.entryId || target.moduleId,
            contentPackageId: target.packageId || context.currentPoint?.contentPackageId,
            scriptModuleId: target.moduleId,
          },
          script: {
            moduleId: target.moduleId,
            nodeId: target.nodeId,
            labelId: target.labelId,
            entryId: target.entryId,
            stepId: target.stepId,
            packageId: target.packageId,
            scope: target.scope,
          },
        }
      }
      default:
        return undefined
    }
  }

  private async resolveStoryTargetFromResolvers(target: ChoiceTarget, context: StoryTargetResolveContext): Promise<ResolvedStoryJump | undefined> {
    for (let index = this.storyTargetResolvers.length - 1; index >= 0; index--) {
      const resolved = await this.storyTargetResolvers[index](target, context)
      if (resolved) {
        return resolved
      }
    }
    return undefined
  }

  private async enterResolvedScene(resolved: ResolvedStoryJump, choiceId: string | undefined, options: ChoiceJumpOptions): Promise<void> {
    const sceneTarget = resolved.scene
    if (!sceneTarget) {
      return
    }

    assertSerializableSceneState(sceneTarget.initialState)
    const factory = this.sceneFactories.get(sceneTarget.sceneId)
    if (!factory) {
      throw new Error(`Scene target "${sceneTarget.sceneId}" resolved, but no scene factory is registered.`)
    }

    const reason = options.reason || 'choice-scene-jump'
    // Only once the scene exists: a scene that fails to load must not cut the rewind history.
    const beforeEnter = () => this.rollbackController.markBoundary('scene', {
      reason,
      choiceId,
      target: resolved.target,
      requiredRuntimePackages: resolved.requiredRuntimePackages,
    })
    const target: SceneChoiceTarget = {
      kind: 'scene',
      sceneId: sceneTarget.sceneId,
      entry: sceneTarget.entry,
      state: sceneTarget.initialState,
      transition: sceneTarget.transition,
      requiredRuntimePackages: resolved.requiredRuntimePackages,
    }
    await this.navigateScene(target, 'replace', {}, undefined, undefined, { resolved, choiceId, reason, beforeEnter })
  }

  async jumpTo(target: JumpTarget, options: JumpOptions = {}): Promise<void> {
    this.assertInitialized()
    try {
      const checkpoint = this.resolveJumpCheckpoint(target)
      const point = checkpoint?.point || this.resolveJumpPoint(target)
      if (!point) {
        throw new Error(`Unable to resolve jump target: ${typeof target === 'string' ? target : JSON.stringify(target)}`)
      }
      await this.ensureRuntimeDependencies(point, checkpoint?.metadata)

      const jump: JumpContext = {
        target,
        checkpoint,
        point,
        options: {
          reason: options.reason,
          resume: options.resume || 'pause',
          mode: options.mode || (checkpoint ? 'restore' : 'fresh'),
          force: options.force,
          audio: options.audio || 'restore',
          animation: options.animation || 'clear-active',
          effects: options.effects || 'clear-active',
          ui: options.ui || 'clear-transient',
        },
      }

      this.abortActiveSteps()
      this.navigationVersion++
      this.clearFlowControlAdvance()
      const preservedReadKeys = this.getFlowControlReadKeys()
      await this.notifyPlugins('onBeforeJump', this.createEngineContext(point.stepId, { point, checkpoint, jump }))

      if (jump.options.mode === 'restore' && checkpoint) {
        await this.restoreCheckpointSnapshot(checkpoint, { force: options.force ?? true })
      }
      else {
        this.store.commit('setStoryPoint', point)
        this.store.commit('setCurrentStep', {
          stepId: point.stepId,
          stepHistory: this.truncateStepHistory(point.stepId),
        })
      }

      this.store.commit('setChoices', [])
      if (jump.options.animation === 'clear-active') {
        this.store.commit('clearAnimations')
      }
      if (jump.options.effects === 'clear-active') {
        this.store.commit('clearEffects')
      }
      if (jump.options.ui === 'clear-transient') {
        this.store.commit('clearUiOverlays')
        this.store.commit('setUiSceneHost', undefined)
      }
      this.store.commit('setStoryPoint', point)
      if (checkpoint) {
        this.store.commit('upsertCheckpoint', checkpoint)
        this.store.commit('setCurrentCheckpoint', checkpoint.id)
      }
      this.store.commit('mergeFlowControlReadKeys', preservedReadKeys)

      await this.emitLogicToRender(L2R.SCENE_INIT, {
        sceneId: point.sceneId || this.getRuntimeState().currentScene || 'unknown',
        stepId: point.stepId,
      })
      await this.notifyPlugins('onAfterJump', this.createEngineContext(point.stepId, { point, checkpoint, jump }))
      await this.emitViewUpdate()
    }
    catch (error) {
      await this.reportErrorOnce(error, {
        message: 'Jump failed.',
        source: 'engine',
        phase: 'jump',
        metadata: { target: cloneUnknownValue(target as unknown) as Record<string, unknown> | string },
      })
      throw error
    }
  }

  async saveToSlot(slotId: string, metadata: SlotMetadata = {}, options: SaveToSlotOptions = {}): Promise<void> {
    this.assertInitialized()
    const playtime = this.syncPlaytime()
    const reason: SaveReason = options.reason || 'save'
    const pluginSaveData: Record<string, unknown> = {}
    let extraMetadataPatch: Record<string, unknown> = {}
    const saveContext: SaveLifecycleContext = {
      engine: this,
      slotId,
      reason,
      metadata: { ...metadata },
      options,
      pluginSaveData,
    }

    const applySaveResolution = (res: SaveResolution | void, ownerKey?: string) => {
      if (!res || res === 'allow') {
        return
      }
      if (res.mode === 'block') {
        throw new Error(res.reason || `Save to slot "${slotId}" is blocked.`)
      }
      if (res.mode === 'custom') {
        if (res.metadataPatch) {
          extraMetadataPatch = { ...extraMetadataPatch, ...cloneUnknownRecord(res.metadataPatch) }
        }
        if (res.extraData) {
          if (ownerKey) {
            pluginSaveData[ownerKey] = cloneUnknownValue(res.extraData)
          }
          else {
            Object.assign(pluginSaveData, cloneUnknownRecord(res.extraData))
          }
        }
      }
    }

    const currentScene = this.sceneManager.getCurrentScene()
    const currentSceneOwnerPackageId = currentScene
      ? this.runtimeContentManager.getSceneOwnerPackageId(currentScene.name)
      : undefined
    if (currentScene?.onBeforeSave) {
      try {
        applySaveResolution(await currentScene.onBeforeSave(saveContext), `scene:${currentScene.name}`)
      }
      catch (error) {
        if (currentSceneOwnerPackageId) {
          await this.quarantineRuntimePackage(currentSceneOwnerPackageId, 'scene', error, { sceneName: currentScene.name, hook: 'onBeforeSave' })
        }
        else {
          throw error
        }
      }
    }
    for (const hookSet of this.lifecycleHooks) {
      if (hookSet.onBeforeSave) {
        applySaveResolution(await hookSet.onBeforeSave(saveContext))
      }
    }
    for (const plugin of this.plugins.values()) {
      if (!plugin.onBeforeSave || this.isPluginDisabled(plugin)) {
        continue
      }
      const ownerPackageId = this.runtimeContentManager.getPluginOwnerPackageId(plugin.name)
      let resolution: SaveResolution | void
      try {
        resolution = await plugin.onBeforeSave(saveContext)
      }
      catch (error) {
        if (ownerPackageId) {
          await this.quarantineRuntimePackage(ownerPackageId, 'plugin-hook', error, { pluginName: plugin.name, hook: 'onBeforeSave' })
          continue
        }
        throw error
      }
      applySaveResolution(resolution, plugin.id || plugin.name)
    }

    const rollbackConfig = this.rollbackController.getConfig()
    const saveNavigationVersion = this.navigationVersion
    const checkpointState = this.captureCheckpointStateSnapshot()
    let checkpoint: EngineCheckpoint | undefined
    let savedSlot: Awaited<ReturnType<QuaStore['saveToSlot']>> | undefined
    let resolvedPreview: Awaited<ReturnType<typeof this.resolveSavePreview>> | undefined
    try {
      checkpoint = await this.createCheckpoint({
        id: `save:${slotId}`,
        kind: 'save',
        metadata: {
          ...metadata,
          locale: this.getLocale(),
          requiredRuntimePackages: this.getRequiredRuntimePackagesForCurrentState(this.getStoryPoint(), metadata),
        },
      })
      const rollbackJournal = rollbackConfig.saves.includeRollbackHistory
        ? this.rollbackController.serialize()
        : undefined
      // Decoupled from includeRollbackHistory: registered plugin/extra stores ALWAYS persist in saves.
      const extraStoreData = await this.rollbackController.exportStoreSaveData(
        this.store.getName(),
        Object.values(this.getEngineState().checkpoints),
      )
      const rollbackStoreData = rollbackConfig.saves.includeRollbackHistory ? extraStoreData : undefined
      const hasExtraStoreData = Object.keys(extraStoreData).length > 0

      // Apply per-scope onSave lifecycle ('include' | 'exclude' | transform)
      const excludedScopeIds: string[] = []
      const scopeSaveOverrides: Record<string, JsonSerializableRecord> = {}
      const scopePolicies = this.scopeRegistry.getAllDefinitions().filter(def => def.lifecycle?.onSave && def.lifecycle.onSave !== 'include')
      const projectScopeSave = (serialized: ReturnType<QuaStore['serializeState']>, current = false) => {
        if (!scopePolicies.length)
          return serialized
        const state = this.store.deserializeState(serialized)
        const engine = state.engine as { scopes?: Record<string, EngineScopeRecord> } | undefined
        if (!engine?.scopes)
          return serialized
        const scopes = { ...engine.scopes }
        for (const def of scopePolicies) {
          const record = scopes[def.id]
          if (!record)
            continue
          const policy = def.lifecycle?.onSave
          const data = typeof policy === 'function' ? policy(cloneJsonValue(record.data), saveContext) : undefined
          if (data === undefined) {
            delete scopes[def.id]
            if (current)
              excludedScopeIds.push(def.id)
          }
          else {
            scopes[def.id] = { ...record, data: cloneJsonValue(data) }
            if (current)
              scopeSaveOverrides[def.id] = scopes[def.id].data
          }
        }
        return this.store.getSerializer().serialize({ ...state, engine: { ...engine, scopes } })
      }
      const baseStoreData = await this.store.exportSaveData({
        includeSnapshot: this.rollbackController.createSnapshotFilter(this.store.getName(), Object.values(this.getEngineState().checkpoints)),
      })
      baseStoreData.state = projectScopeSave(baseStoreData.state, true)
      if (scopePolicies.length)
        baseStoreData.snapshots = baseStoreData.snapshots.map(snapshot => ({ ...snapshot, data: projectScopeSave(snapshot.data) }))

      const requiredRuntimePackages = this.getRequiredRuntimePackagesForCurrentState(this.getStoryPoint(), metadata)
      const storyPoint = this.getStoryPoint()
      const sceneRoute = this.getRuntimeState().sceneRoute
      const sceneState = sceneRoute && this.sceneManager.getCurrentScene()?.captureState?.()
      assertSerializableSceneState(sceneState)
      const mergedMetadata = {
        ...(sceneRoute && { sceneResume: {
          sceneId: sceneRoute.sceneId,
          state: sceneState ?? sceneRoute.state,
          stepId: this.currentStepAbortController ? this.getCurrentStepId() : undefined,
        } }),
        ...metadata,
        ...extraMetadataPatch,
        ...(rollbackJournal ? { rollbackJournal } : {}),
        ...(rollbackStoreData && Object.keys(rollbackStoreData).length > 0 ? { rollbackStoreData } : {}),
        ...(hasExtraStoreData ? { pluginStoreData: extraStoreData } : {}),
        ...(Object.keys(pluginSaveData).length > 0 ? { pluginSaveData } : {}),
        ...(excludedScopeIds.length > 0 ? { excludedScopeIds } : {}),
        ...(Object.keys(scopeSaveOverrides).length > 0 ? { scopeSaveOverrides } : {}),
        sceneName: metadata.sceneName || this.getCurrentSceneName() || storyPoint?.sceneId,
        stepId: metadata.stepId || this.getCurrentStepId(),
        chapterId: metadata.chapterId || storyPoint?.chapterId,
        routeId: metadata.routeId || storyPoint?.routeId,
        nodeId: metadata.nodeId || storyPoint?.nodeId,
        lineId: metadata.lineId || storyPoint?.lineId,
        playtime,
        locale: this.getLocale(),
        checkpointId: checkpoint.id,
        storyPoint,
        requiredRuntimePackages,
        timestamp: Date.now(),
      }
      const slotName = metadata.name || this.createDefaultSaveSlotName(slotId, reason, mergedMetadata)
      resolvedPreview = await this.resolveSavePreview(slotId, reason, options)
      savedSlot = await this.withStorePersistenceLock(() => this.store.saveToSlot({
        slotId,
        name: slotName,
        saveOpId: resolvedPreview!.saveOpId,
        previewStatus: resolvedPreview!.previewStatus,
        preview: resolvedPreview!.preview,
        metadata: {
          ...mergedMetadata,
          name: slotName,
        },
        storeData: baseStoreData,
      }))
    }
    catch (error) {
      const failedSnapshotSet = getRollbackSnapshotSet(checkpoint?.metadata?.rollbackSnapshotSet)
      if (this.navigationVersion === saveNavigationVersion && !this.isDestroyed) {
        await this.cleanupCheckpointState(checkpointState, failedSnapshotSet)
      }
      else if (failedSnapshotSet) {
        await this.rollbackController.deleteSnapshotSet(failedSnapshotSet).catch((cleanupError) => {
          logger.warn('Failed to clean up rollback snapshot set after checkpoint failure.', cleanupError)
        })
      }
      throw error
    }

    if (currentScene?.onAfterSave) {
      try {
        await currentScene.onAfterSave(saveContext)
      }
      catch (error) {
        if (currentSceneOwnerPackageId) {
          await this.quarantineRuntimePackage(currentSceneOwnerPackageId, 'scene', error, { sceneName: currentScene.name, hook: 'onAfterSave' })
        }
        else {
          throw error
        }
      }
    }
    for (const hookSet of this.lifecycleHooks) {
      if (hookSet.onAfterSave) {
        await hookSet.onAfterSave(saveContext)
      }
    }
    for (const plugin of this.plugins.values()) {
      if (!plugin.onAfterSave || this.isPluginDisabled(plugin)) {
        continue
      }
      const ownerPackageId = this.runtimeContentManager.getPluginOwnerPackageId(plugin.name)
      try {
        await plugin.onAfterSave(saveContext)
      }
      catch (error) {
        if (ownerPackageId) {
          await this.quarantineRuntimePackage(ownerPackageId, 'plugin-hook', error, { pluginName: plugin.name, hook: 'onAfterSave' })
          continue
        }
        throw error
      }
    }

    await this.emitLogicToRender(L2R.SLOT_UPDATED, {
      slotId,
      revision: savedSlot.index.revision,
      previewStatus: savedSlot.index.previewStatus,
      source: reason,
    }).catch((error) => {
      void this.reportErrorOnce(error, {
        message: `Failed to emit save slot update for slot "${slotId}".`,
        source: 'engine',
        phase: 'save:slot-updated',
        metadata: { slotId, revision: savedSlot.index.revision, previewStatus: savedSlot.index.previewStatus, reason },
      })
    })
    await this.emitLogicToRender(L2R.GAME_SAVE, { slotId }).catch((error) => {
      void this.reportErrorOnce(error, {
        message: `Failed to emit game save event for slot "${slotId}".`,
        source: 'engine',
        phase: 'save:complete',
        metadata: { slotId, reason },
      })
    })
    if (resolvedPreview?.pending) {
      void this.finishAsyncSavePreview(slotId, resolvedPreview.pending).catch((error) => {
        void this.reportErrorOnce(error, {
          message: `Failed to patch async save preview for slot "${slotId}".`,
          source: 'engine',
          phase: 'save-preview:async-patch',
          metadata: { slotId, saveOpId: resolvedPreview.pending?.saveOpId },
        })
      })
    }
  }

  async loadFromSlot(slotId: string, options: LoadSlotOptions = {}): Promise<void> {
    this.assertInitialized()
    const request = ++this.sceneRequest
    const slot = await this.store.getSlot(slotId)
    const slotMetadata = slot?.index.metadata
    const savedPluginData = (slotMetadata?.pluginSaveData && typeof slotMetadata.pluginSaveData === 'object')
      ? slotMetadata.pluginSaveData as Record<string, unknown>
      : undefined
    const loadContext: LoadLifecycleContext = {
      engine: this,
      slotId,
      options,
      force: options.force === true,
      slotMetadata: slotMetadata ? cloneUnknownRecord(slotMetadata) : undefined,
      pluginSaveData: savedPluginData ? cloneUnknownRecord(savedPluginData) : undefined,
    }

    const executeDefaultLoad = async () => {
      if (request !== this.sceneRequest || this.isDestroyed)
        return
      const beforeScopes = cloneJsonValue(this.getEngineState().scopes || {})
      const slotPoint = isStoryPoint(slotMetadata?.storyPoint) ? cloneStoryPoint(slotMetadata.storyPoint) : undefined
      const slotLocale = typeof slotMetadata?.locale === 'string'
        ? normalizeLocale(slotMetadata.locale)
        : undefined
      const rollbackJournal = isSerializedRollbackJournal(slotMetadata?.rollbackJournal)
        ? slotMetadata.rollbackJournal
        : undefined
      const extraStoreData = isRollbackStoreSaveDataRecord(slotMetadata?.pluginStoreData)
        ? slotMetadata.pluginStoreData
        : isRollbackStoreSaveDataRecord(slotMetadata?.rollbackStoreData)
          ? slotMetadata.rollbackStoreData
          : undefined
      await this.ensureRuntimeDependencies(slotPoint, slotMetadata, { suspendIfIncompatible: true })
      if (request !== this.sceneRequest || this.isDestroyed)
        return
      const beforeJump = slotPoint
        ? this.createLoadJumpContext(slotPoint, options)
        : undefined

      this.abortActiveSteps()
      this.navigationVersion++
      this.clearFlowControlAdvance()
      const preservedReadKeys = this.getFlowControlReadKeys()
      if (beforeJump) {
        await this.notifyPlugins('onBeforeJump', this.createEngineContext(beforeJump.point.stepId, {
          point: beforeJump.point,
          checkpoint: beforeJump.checkpoint,
          jump: beforeJump,
        }))
      }
      if (request !== this.sceneRequest || this.isDestroyed)
        return

      const hadManagedScene = Boolean(this.getRuntimeState().sceneRoute)
      this.resumeCursor = undefined
      const session = this.runtimeContentManager.captureSessionState()
      await this.withStorePersistenceLock(() => this.store.loadFromSlot(slotId, options))
      if (request !== this.sceneRequest || this.isDestroyed)
        return
      await this.runtimeContentManager.reconcileRestoredState(session, 'load')
      if (hadManagedScene)
        await this.sceneManager.destroy()
      this.normalizePlaytimeAfterRestore()
      await this.rollbackController.importStoreSaveData(extraStoreData, options)

      // Re-apply scopeSaveOverrides, compatibility scopeAdapters, and per-scope onLoad lifecycle
      this.applyScopeLoadLifecycles(beforeScopes, slotMetadata, loadContext)
      await this.runtimeContentManager.applyMissingStoreMigrations()

      const restoredLocale = this.getRuntimeState().locale || slotLocale
      if (restoredLocale) {
        this.assets.setLocale(restoredLocale)
      }
      if (rollbackJournal) {
        this.rollbackController.hydrate(rollbackJournal, Object.values(this.getEngineState().checkpoints))
        this.rollbackController.hydrateKnownCheckpoints()
      }
      else {
        this.rollbackController.hydrate(undefined)
      }
      this.store.commit('mergeFlowControlReadKeys', preservedReadKeys)
      const point = this.getStoryPoint() || slotPoint
      if (point && !this.getStoryPoint()) {
        this.store.commit('setStoryPoint', point)
      }
      const checkpointId = this.getRuntimeState().currentCheckpointId
      const checkpoint = checkpointId ? this.getCheckpoint(checkpointId) : undefined
      const jump: JumpContext | undefined = point
        ? this.createLoadJumpContext(point, options, checkpoint)
        : undefined
      if (jump) {
        await this.notifyPlugins('onAfterJump', this.createEngineContext(jump.point.stepId, {
          point: jump.point,
          checkpoint: jump.checkpoint,
          jump,
        }))
      }
      await this.emitViewUpdate()
      const route = this.getRuntimeState().sceneRoute
      const resume = slotMetadata?.sceneResume as { sceneId?: string, state?: SceneEnterContext['initialState'], stepId?: string } | undefined
      if (route && resume?.sceneId === route.sceneId) {
        const factory = this.sceneFactories.get(route.sceneId)
        if (!factory)
          throw new Error(`Saved scene "${route.sceneId}" has no registered factory.`)
        assertSerializableSceneState(resume.state)
        const instance = await factory()
        if (request !== this.sceneRequest || this.isDestroyed) {
          await instance.destroy?.()
          return
        }
        this.resumeCursor = resume.stepId ? { stepId: resume.stepId, after: false } : undefined
        await this.sceneManager.restoreScene(instance, {
          sceneId: route.sceneId,
          entry: route.entry,
          initialState: resume.state ?? route.state,
          target: route,
          reason: 'load',
          requiredRuntimePackages: route.requiredRuntimePackages,
        }, (error) => { void this.reportErrorOnce(error, { source: 'scene', phase: 'scene:restore' }) })
        if (instance.onRestore) {
          const restoredSceneOwner = this.runtimeContentManager.getSceneOwnerPackageId(route.sceneId)
          try {
            await instance.onRestore(loadContext)
          }
          catch (error) {
            if (restoredSceneOwner) {
              await this.quarantineRuntimePackage(restoredSceneOwner, 'scene-hook', error, {
                sceneId: route.sceneId,
                hook: 'onRestore',
              })
            }
            else {
              throw error
            }
          }
        }
      }

      for (const hookSet of this.lifecycleHooks) {
        if (hookSet.onAfterLoad) {
          await hookSet.onAfterLoad(loadContext)
        }
      }
      for (const plugin of this.plugins.values()) {
        if (!plugin.onAfterLoad || this.isPluginDisabled(plugin)) {
          continue
        }
        const ownerPackageId = this.runtimeContentManager.getPluginOwnerPackageId(plugin.name)
        try {
          await plugin.onAfterLoad(loadContext)
        }
        catch (error) {
          if (ownerPackageId) {
            await this.quarantineRuntimePackage(ownerPackageId, 'plugin-hook', error, { pluginName: plugin.name, hook: 'onAfterLoad' })
            continue
          }
          throw error
        }
      }

      await this.emitLogicToRender(L2R.GAME_LOAD, { slotId }).catch((error) => {
        void this.reportErrorOnce(error, {
          message: `Failed to emit game load event for slot "${slotId}".`,
          source: 'engine',
          phase: 'load:complete',
          metadata: { slotId, reason: options.reason },
        })
      })
    }

    const resolveLoadContext: LoadResolveContext = {
      ...loadContext,
      runDefault: executeDefaultLoad,
    }

    const handleLoadResolution = async (resolution: LoadResolution | void, isPackageOwned: boolean): Promise<boolean> => {
      if (!resolution || resolution === 'default') {
        return false
      }
      if (resolution.mode === 'block') {
        // Player sovereignty: force: true ALWAYS overrides package-level load blocks.
        if (options.force === true && isPackageOwned) {
          return false
        }
        throw new Error(resolution.reason || `Loading slot "${slotId}" is blocked.`)
      }
      if (resolution.mode === 'custom') {
        await resolution.handler(resolveLoadContext)
        return true
      }
      return false
    }

    const currentScene = this.sceneManager.getCurrentScene()
    if (currentScene?.onBeforeLoad) {
      const sceneOwnerPackageId = this.runtimeContentManager.getSceneOwnerPackageId(currentScene.name)
      let sceneResolution: LoadResolution | void
      try {
        sceneResolution = await currentScene.onBeforeLoad(loadContext)
      }
      catch (error) {
        if (sceneOwnerPackageId) {
          await this.quarantineRuntimePackage(sceneOwnerPackageId, 'scene', error, { sceneName: currentScene.name, hook: 'onBeforeLoad' })
          sceneResolution = undefined
        }
        else {
          throw error
        }
      }
      if (await handleLoadResolution(sceneResolution, Boolean(sceneOwnerPackageId))) {
        return
      }
    }
    for (const hookSet of this.lifecycleHooks) {
      if (hookSet.onBeforeLoad) {
        if (await handleLoadResolution(await hookSet.onBeforeLoad(loadContext), false)) {
          return
        }
      }
    }
    for (const plugin of this.plugins.values()) {
      if (!plugin.onBeforeLoad || this.isPluginDisabled(plugin)) {
        continue
      }
      const ownerPackageId = this.runtimeContentManager.getPluginOwnerPackageId(plugin.name)
      let resolution: LoadResolution | void
      try {
        resolution = await plugin.onBeforeLoad(loadContext)
      }
      catch (error) {
        if (ownerPackageId) {
          await this.quarantineRuntimePackage(ownerPackageId, 'plugin-hook', error, { pluginName: plugin.name, hook: 'onBeforeLoad' })
          continue
        }
        throw error
      }
      if (await handleLoadResolution(resolution, Boolean(ownerPackageId))) {
        return
      }
    }

    await executeDefaultLoad()
  }

  private applyScopeLoadLifecycles(
    beforeScopes: Record<string, EngineScopeRecord>,
    slotMetadata: Record<string, unknown> | undefined,
    loadContext: LoadLifecycleContext,
  ): void {
    const scopeSaveOverrides = (slotMetadata?.scopeSaveOverrides && typeof slotMetadata.scopeSaveOverrides === 'object')
      ? slotMetadata.scopeSaveOverrides as Record<string, JsonSerializableRecord>
      : {}
    const loadedScopes = this.getEngineState().scopes || {}

    // 1. Apply save overrides & compatibility scopeAdapters on loaded scopes
    for (const [scopeId, record] of Object.entries(loadedScopes)) {
      let data = scopeSaveOverrides[scopeId] ? cloneJsonValue(scopeSaveOverrides[scopeId]) : record.data
      const adapter = this.config.compatibilityShims?.scopeAdapters?.[scopeId]
      const def = this.scopeRegistry.getDefinition(scopeId)
      // A scope nobody defined yet is adapted by `defineScope()`, which knows the version to record.
      if (adapter && def && record.version !== def.version) {
        data = cloneJsonValue(adapter(cloneJsonValue(data), record.version))
      }
      if (data !== record.data || (def && record.version !== def.version)) {
        this.store.commit('upsertScope', {
          ...record,
          version: def?.version ?? record.version,
          data,
          updatedAt: Date.now(),
        })
      }
    }

    // 2. Apply registered scope onLoad lifecycles ('restore' | 'preserve' | 'merge' | fn)
    const currentLoadedScopes = this.getEngineState().scopes || {}
    for (const def of this.scopeRegistry.getAllDefinitions()) {
      const policy = def.lifecycle?.onLoad
      const beforeRecord = beforeScopes[def.id]
      const savedRecord = currentLoadedScopes[def.id]
      // Prefer the already-adapted savedRecord.data from step 1 so compatibility scopeAdapters are preserved.
      const savedData = savedRecord?.data
        ?? (scopeSaveOverrides[def.id] ? cloneJsonValue(scopeSaveOverrides[def.id]) : undefined)

      if (!policy || policy === 'restore') {
        if (savedData) {
          this.scopeRegistry.notifyChange(def.id, savedData, beforeRecord?.data)
        }
        else {
          // Scope was excluded on save (or absent in older save); restore initialState cleanly.
          const initialData = cloneJsonValue(def.initialState)
          this.store.commit('upsertScope', {
            id: def.id,
            ...(def.ownerPackageId ? { ownerPackageId: def.ownerPackageId } : {}),
            version: def.version,
            externalAccess: def.externalAccess,
            data: initialData,
            updatedAt: Date.now(),
          })
          this.scopeRegistry.notifyChange(def.id, initialData, beforeRecord?.data)
        }
        continue
      }
      let nextData: JsonSerializableRecord | undefined
      if (policy === 'preserve') {
        nextData = beforeRecord ? cloneJsonValue(beforeRecord.data) : cloneJsonValue(def.initialState)
      }
      else if (policy === 'merge') {
        nextData = cloneJsonValue({
          ...(beforeRecord?.data ?? def.initialState),
          ...(savedData ?? {}),
        }) as JsonSerializableRecord
      }
      else if (typeof policy === 'function') {
        nextData = cloneJsonValue(policy(
          cloneJsonValue(beforeRecord?.data ?? def.initialState),
          cloneJsonValue(savedData ?? def.initialState),
          loadContext,
        ))
      }
      if (nextData) {
        const baseRecord: EngineScopeRecord = savedRecord || beforeRecord || {
          id: def.id,
          ...(def.ownerPackageId ? { ownerPackageId: def.ownerPackageId } : {}),
          version: def.version,
          externalAccess: def.externalAccess,
          data: nextData,
          updatedAt: Date.now(),
        }
        this.store.commit('upsertScope', {
          ...baseRecord,
          data: nextData,
          updatedAt: Date.now(),
        })
        this.scopeRegistry.notifyChange(def.id, nextData, beforeRecord?.data)
      }
    }
  }

  async quickSave(metadata: SlotMetadata = {}, options: SaveToSlotOptions = {}): Promise<void> {
    await this.saveToSlot('quicksave', { name: 'Quick Save', ...metadata }, { ...options, reason: 'quickSave' })
  }

  async quickLoad(): Promise<void> {
    await this.loadFromSlot('quicksave', { force: true, reason: 'quick-load' })
  }

  async autoSave(metadata: SlotMetadata = {}, options: SaveToSlotOptions = {}): Promise<void> {
    await this.saveToSlot('autosave', { name: 'Auto Save', ...metadata }, { ...options, reason: 'autoSave' })
  }

  private createDefaultSaveSlotName(
    slotId: string,
    reason: SaveReason,
    metadata: SlotMetadata,
  ): string {
    if (reason === 'quickSave' || slotId === 'quicksave') {
      return 'Quick Save'
    }
    if (reason === 'autoSave' || slotId === 'autosave') {
      return 'Auto Save'
    }

    const storyPoint = isStoryPoint(metadata.storyPoint) ? metadata.storyPoint : this.getStoryPoint()
    const chapter = readableSaveNamePart(storyPoint?.chapterId)
    const scene = readableSaveNamePart(metadata.sceneName || storyPoint?.sceneId)
    const route = readableSaveNamePart(storyPoint?.routeId || storyPoint?.laneId)
    const titleParts = [
      chapter ? `Chapter ${chapter}` : undefined,
      scene,
      route && route !== scene ? route : undefined,
    ].filter(Boolean)

    if (titleParts.length > 0) {
      return titleParts.join(' · ')
    }

    return `Save ${readableSaveNamePart(slotId) || 'Slot'}`
  }

  async listSaveSlots() {
    return await this.store.listSlots()
  }

  async deleteSaveSlot(slotId: string): Promise<void> {
    await this.withStorePersistenceLock(() => this.store.deleteSlot(slotId))
    await this.emitLogicToRender(L2R.SLOT_UPDATED, {
      slotId,
      revision: 0,
      previewStatus: 'none',
      source: 'delete',
    })
  }

  getCurrentSceneName(): string | undefined {
    return this.getRuntimeState().currentScene || undefined
  }

  getCurrentStepId(): string | undefined {
    return this.getRuntimeState().currentStepId || undefined
  }

  getRuntimeStateSnapshot() {
    const runtime = this.getRuntimeState()
    const playtime = this.getPlaytimeState()
    return {
      ...runtime,
      locale: runtime.locale || this.assets.getLocale(),
      activeLocalePackIds: [...(runtime.activeLocalePackIds || [])],
      currentStoryPoint: runtime.currentStoryPoint ? cloneStoryPoint(runtime.currentStoryPoint) : undefined,
      gameOver: cloneGameOverState(runtime.gameOver),
      sceneStack: runtime.sceneStack && cloneUnknownValue(runtime.sceneStack) as SuspendedScene[] | undefined,
      sceneRoute: runtime.sceneRoute && cloneUnknownValue(runtime.sceneRoute) as SceneChoiceTarget | undefined,
      replacedBackgrounds: runtime.replacedBackgrounds && cloneUnknownValue(runtime.replacedBackgrounds) as ReplacedBackgrounds | undefined,
      sceneHistory: [...(runtime.sceneHistory || [])],
      stepHistory: [...(runtime.stepHistory || [])],
      checkpointHistory: [...(runtime.checkpointHistory || [])],
      runtimePackages: { ...(runtime.runtimePackages || {}) },
      appliedRuntimeMigrations: [...(runtime.appliedRuntimeMigrations || [])],
      playtime,
    }
  }

  getPlaytimeMs(): number {
    return calculatePlaytimeMs(this.getRuntimeState().playtime, Date.now())
  }

  getPlaytimeState(): EnginePlaytimeState {
    return clonePlaytimeState({
      ...this.getRuntimeState().playtime,
      elapsedMs: this.getPlaytimeMs(),
    })
  }

  async pausePlaytime(reason = 'manual'): Promise<void> {
    const wasPaused = this.getRuntimeState().playtime.paused
    this.store.commit('pausePlaytime', { now: Date.now(), reason })
    if (wasPaused || !this.getRuntimeState().playtime.paused) {
      return
    }
    await this.emitLogicToRender(L2R.GAME_PAUSE, {}).catch((error) => {
      void this.reportErrorOnce(error, {
        message: 'Failed to emit game pause event.',
        source: 'engine',
        phase: 'playtime:pause',
        metadata: { reason },
      })
    })
  }

  async resumePlaytime(reason = 'manual'): Promise<void> {
    const wasPaused = this.getRuntimeState().playtime.paused
    this.store.commit('resumePlaytime', { now: Date.now(), reason })
    if (!wasPaused || this.getRuntimeState().playtime.paused) {
      return
    }
    await this.emitLogicToRender(L2R.GAME_RESUME, {}).catch((error) => {
      void this.reportErrorOnce(error, {
        message: 'Failed to emit game resume event.',
        source: 'engine',
        phase: 'playtime:resume',
        metadata: { reason },
      })
    })
  }

  getRuntimeViewRequiredPackageIds(): string[] {
    return this.getRequiredRuntimePackagesForActiveView()
  }

  async clearRuntimePackageViewState(packageId: string): Promise<void> {
    this.store.commit('removeCharactersByRuntimePackage', packageId)
    this.store.commit('clearDialogueByRuntimePackage', packageId)
    this.store.commit('clearBackgroundByRuntimePackage', packageId)
    this.store.commit('removeChoicesByRuntimePackage', packageId)
    this.store.commit('removeEffectsByRuntimePackage', packageId)
    this.store.commit('removeAnimationsByRuntimePackage', packageId)
    this.store.commit('removeUiOverlaysByRuntimePackage', packageId)
    this.store.commit('removePluginProjectionsByRuntimePackage', packageId)
    await this.emitViewUpdate()
  }

  async destroy(): Promise<void> {
    if (this.isDestroyed)
      return
    if (this.destroyPromise)
      return await this.destroyPromise

    this.destroyPromise = (async () => {
      this.sceneRequest++
      this.navigationVersion++
      this.destroyAbortController.abort()
      this.store.commit('pausePlaytime', { now: Date.now(), reason: 'engine:destroy' })
      this.abortActiveSteps()
      this.clearFlowControlAdvance()
      while (this.flowControlDisposers.length > 0) {
        try {
          this.flowControlDisposers.pop()?.()
        }
        catch (error) {
          await this.reportErrorOnce(error, {
            message: 'Engine flow-control disposer failed during destroy.',
            source: 'plugin',
            phase: 'engine:destroy:flow-control-disposer',
          })
        }
      }
      this.timerManager.clearAll()
      this.pipelineListenerTracker.clear()
      this.packageApiRegistry.clear()
      this.scopeRegistry.clear()
      this.lifecycleHooks.clear()
      this.hostActions.clear()
      await this.runtimeContentManager.destroy()
      await this.sceneManager.destroy()
      await this.destroyRegisteredPlugins('destroy')
      this.gameManager.destroy()
      await this.assets.cleanup()
      this.plugins.clear()
      this.pluginContext.clear()
      this.isDestroyed = true
      this.isInitialized = false
      if (!this.config.isolated) {
        QuaStoreManager.unregister(this.store.getName(), this.store)
      }
      if (QuaEngine.instance === this)
        QuaEngine.instance = null
    })()

    await this.destroyPromise
  }

  private assertInitialized(): void {
    if (!this.isInitialized) {
      throw new Error('Engine not initialized. Call init() first.')
    }
    this.assertNotDestroyed()
  }

  private assertNotDestroyed(): void {
    if (this.isDestroyed) {
      throw new Error('Engine has been destroyed')
    }
  }

  private async initializePlugins(): Promise<void> {
    const failures: unknown[] = []
    for (const plugin of this.plugins.values()) {
      try {
        await this.initializePlugin(plugin)
      }
      catch (error) {
        await this.reportErrorOnce(error, {
          message: `Failed to initialize plugin "${plugin.name}".`,
          source: 'plugin',
          phase: 'engine-plugin:init',
          metadata: { pluginName: plugin.name },
        })
        failures.push(error)
      }
    }

    if (failures.length > 0) {
      throw failures[0]
    }
  }

  private async cleanupFailedInit(
    cause: unknown,
    options: {
      pluginsInitializationStarted: boolean
    },
  ): Promise<void> {
    await this.assets.cleanup().catch((cleanupError) => {
      void this.reportError(cleanupError, {
        message: 'Failed to clean up assets after engine initialization failure.',
        source: 'engine',
        phase: 'engine:init:cleanup',
        metadata: { cause: createSerializableErrorSummary(cause) },
      })
    })
    if (options.pluginsInitializationStarted) {
      await this.destroyRegisteredPlugins('init-rollback')
      this.plugins.clear()
      this.pluginContext.clear()
    }
    this.isInitialized = false
  }

  private async initializePlugin(plugin: EnginePlugin, ownerPackageId?: string): Promise<void> {
    const baseContext = this.createEngineContext()
    const context = ownerPackageId
      ? {
          ...baseContext,
          engine: createRuntimePackageEngineFacade(this, ownerPackageId),
          pipeline: this.createScopedPackagePipeline(ownerPackageId),
        }
      : baseContext
    await plugin.init(context)
  }

  private async destroyRegisteredPlugins(reason: 'destroy' | 'init-rollback'): Promise<void> {
    for (const plugin of Array.from(this.plugins.values()).reverse()) {
      await this.destroyPlugin(plugin, reason)
    }
  }

  private async destroyPlugin(plugin: EnginePlugin, reason: 'destroy' | 'init-rollback' | 'unuse'): Promise<void> {
    try {
      await plugin.destroy?.()
    }
    catch (error) {
      await this.reportErrorOnce(error, {
        message: `Failed to destroy plugin "${plugin.name}"${reason === 'unuse' ? ' during unuse' : reason === 'init-rollback' ? ' during init rollback' : ''}.`,
        source: 'plugin',
        phase: 'engine-plugin:destroy',
        metadata: { pluginName: plugin.name, reason },
      })
    }
    finally {
      getPluginRegistry().unregisterPlugin(plugin.name)
    }
  }

  private registerPluginInstance(plugin: EnginePlugin): boolean {
    if (this.plugins.has(plugin.name)) {
      logger.warn(`Plugin ${plugin.name} already registered, skipping`)
      return false
    }

    this.plugins.set(plugin.name, plugin)
    this.pluginContext.registerPlugin(plugin)
    return true
  }

  private async notifyPluginsOnStep(stepContext: StepContext): Promise<void> {
    await this.notifyPluginsSequential(
      'onStep',
      stepContext.stepId,
      stepContext.point,
      plugin => plugin.onStep,
      (plugin, context) => plugin.onStep!(context),
    )
  }

  private async notifyPlugins(
    hook: 'onStepStart' | 'onStepComplete' | 'onBeforeCheckpoint' | 'onAfterCheckpoint' | 'onBeforeJump' | 'onAfterJump' | 'onBeforeRollback' | 'onAfterRollback' | 'onRuntimePackageActivate' | 'onRuntimePackageDeactivate' | 'onRuntimePackageUnload' | 'onRuntimePackageMigrate',
    context: EngineContext,
  ): Promise<void> {
    await this.notifyPluginsSequential(
      hook,
      context.stepId,
      context.point,
      plugin => plugin[hook],
      (plugin, nextContext) => plugin[hook]!(nextContext),
      context,
    )
  }

  private isPluginDisabled(plugin: EnginePlugin): boolean {
    if (this.isRuntimeTargetDisabled('plugin', plugin.name)) {
      return true
    }
    if (plugin.id && this.isRuntimeTargetDisabled('plugin', plugin.id)) {
      return true
    }
    const ownerPackageId = this.runtimeContentManager.getPluginOwnerPackageId(plugin.name)
    if (ownerPackageId && this.isRuntimeTargetDisabled('package', ownerPackageId)) {
      return true
    }
    return false
  }

  private async notifyPluginsSequential(
    hook: string,
    stepId: string | undefined,
    point: StoryPoint | undefined,
    predicate: (plugin: EnginePlugin) => unknown,
    invoke: (plugin: EnginePlugin, context: EngineContext) => Promise<void> | void,
    baseContext?: EngineContext,
  ): Promise<void> {
    if ((hook === 'onBeforeRollback' || hook === 'onAfterRollback') && baseContext?.rollback) {
      this.lastRollbackCapture?.(baseContext.rollback)
    }
    const failures: unknown[] = []
    for (const plugin of this.plugins.values()) {
      if (!predicate(plugin) || this.isPluginDisabled(plugin)) {
        continue
      }

      const ownerPackageId = this.runtimeContentManager.getPluginOwnerPackageId(plugin.name)
      const context = baseContext || this.createEngineContext(stepId, { point })
      const effectiveContext = ownerPackageId
        ? {
            ...context,
            engine: createRuntimePackageEngineFacade(this, ownerPackageId),
            pipeline: this.createScopedPackagePipeline(ownerPackageId),
          }
        : context
      try {
        await invoke(plugin, effectiveContext)
      }
      catch (error) {
        const isSelfActivationHook = hook === 'onRuntimePackageActivate'
          && baseContext?.runtimePackage?.package.id === ownerPackageId
        if (ownerPackageId && !isSelfActivationHook) {
          await this.quarantineRuntimePackage(ownerPackageId, 'plugin-hook', error, {
            pluginName: plugin.name,
            hook,
            stepId,
            sceneName: point?.sceneId,
          })
          continue
        }
        await this.reportErrorOnce(error, {
          message: `Plugin "${plugin.name}" failed during "${hook}".`,
          source: 'plugin',
          phase: `engine-plugin:${hook}`,
          metadata: {
            pluginName: plugin.name,
            hook,
            stepId,
            sceneName: point?.sceneId,
          },
        })
        failures.push(error)
      }
    }

    if (failures.length > 0) {
      throw failures[0]
    }
  }

  async notifyRuntimePackageActivate(runtimePackage: RuntimePackageManifest, bundleName?: string): Promise<void> {
    await this.notifyPlugins('onRuntimePackageActivate', this.createEngineContext(undefined, {
      runtimePackage: { package: runtimePackage, bundleName },
    }))
  }

  async notifyRuntimePackageDeactivate(runtimePackage: RuntimePackageManifest, bundleName: string | undefined, reason: RuntimePackageStopReason): Promise<void> {
    await this.notifyPlugins('onRuntimePackageDeactivate', this.createEngineContext(undefined, {
      runtimePackage: { package: runtimePackage, bundleName, reason },
    }))
  }

  async notifyRuntimePackageUnload(runtimePackage: RuntimePackageManifest, bundleName?: string): Promise<void> {
    await this.notifyPlugins('onRuntimePackageUnload', this.createEngineContext(undefined, {
      runtimePackage: { package: runtimePackage, bundleName },
    }))
  }

  async notifyRuntimePackageMigrate(
    runtimePackage: RuntimePackageManifest,
    bundleName: string | undefined,
    migration: RuntimePackageStoreMigrationManifest,
  ): Promise<void> {
    await this.notifyPlugins('onRuntimePackageMigrate', this.createEngineContext(undefined, {
      runtimePackage: { package: runtimePackage, bundleName },
      runtimeMigration: migration,
    }))
  }

  private createEngineContext(
    stepId?: string,
    extras: Pick<EngineContext, 'point' | 'checkpoint' | 'jump' | 'rollback' | 'runtimePackage' | 'runtimeMigration'> = {},
  ): EngineContext {
    return {
      engine: this,
      store: this.store,
      assets: this.assets,
      pipeline: this.pipeline,
      stepId,
      ...extras,
      plugins: this.pluginContext,
    }
  }

  private hydrateCheckpoints(checkpoints: EngineCheckpoint[], currentCheckpointId?: string): void {
    this.store.commit('hydrateCheckpoints', {
      checkpoints,
      currentCheckpointId,
    })
  }

  private captureCheckpointStateSnapshot(): CheckpointStateSnapshot {
    const runtime = this.getRuntimeState()
    const checkpointMap = this.getEngineState().checkpoints
    const checkpoints = runtime.checkpointHistory
      .map(id => checkpointMap[id])
      .filter((checkpoint): checkpoint is EngineCheckpoint => Boolean(checkpoint))
      .map(cloneCheckpoint)

    return {
      checkpoints,
      currentCheckpointId: runtime.currentCheckpointId,
      rollbackJournal: this.rollbackController.serialize(),
    }
  }

  private async cleanupCheckpointState(
    snapshot: CheckpointStateSnapshot,
    snapshotSet?: RollbackSnapshotSet,
  ): Promise<void> {
    this.store.commit('hydrateCheckpoints', {
      checkpoints: snapshot.checkpoints,
      currentCheckpointId: snapshot.currentCheckpointId,
    })
    this.rollbackController.hydrate(snapshot.rollbackJournal, snapshot.checkpoints)
    if (snapshotSet) {
      await this.rollbackController.deleteSnapshotSet(snapshotSet).catch((error) => {
        logger.warn('Failed to clean up rollback snapshot set after checkpoint failure.', error)
      })
    }
  }

  private getProtectedRollbackCheckpointIds(): ReadonlySet<string> {
    const protectedIds = new Set<string>()
    collectCheckpointIdsFromUnknown(this.getEngineState().view.plugins, protectedIds)
    collectCheckpointIdsFromUnknown(this.getEngineState().view.ui, protectedIds)
    return protectedIds
  }

  private async restoreCheckpointSnapshot(checkpoint: EngineCheckpoint, options: { force?: boolean } = {}): Promise<void> {
    const snapshotSet = getRollbackSnapshotSet(checkpoint.metadata?.rollbackSnapshotSet)
    const reconcile = this.prepareRuntimeReconciliation()
    if (snapshotSet) {
      await this.rollbackController.restoreSnapshotSet(snapshotSet)
      this.rollbackController.hydrateKnownCheckpoints()
    }
    else {
      await this.store.restore(checkpoint.snapshotId, { force: options.force ?? true })
    }
    await reconcile()
  }

  private async resolveRollbackStep(entry: RollbackEntry): Promise<GameStep | undefined> {
    return await this.runtimeContentManager.resolveRollbackStep(entry)
  }

  private setupAssetForwarding(): void {
    this.assets.on('asset:changed', (change) => {
      this.emitLogicToRender(L2R.ASSET_CHANGED, change).catch((error) => {
        void this.reportErrorOnce(error, {
          message: 'Failed to forward asset change.',
          source: 'asset',
          phase: 'asset:changed',
        })
      })
    })
  }

  private setupRendererErrorForwarding(): void {
    // A renderer can start long after packages activated, so tell it what is running now.
    this.flowControlDisposers.push(this.onRenderIntent(R2L.RENDER_READY, async () => {
      if (!this.isInitialized || this.isDestroyed)
        return
      await this.runtimeContentManager.announceRendererPlugins()
      await this.emitViewUpdate()
    }))
    this.flowControlDisposers.push(this.onRenderIntent(R2L.RENDER_ERROR, async (payload) => {
      await this.reportError(payload.error || payload.message, {
        ...payload,
        source: payload.source || 'renderer',
        phase: payload.phase || 'renderer:error',
        message: payload.message,
        metadata: {
          ...(payload.metadata || {}),
          rendererId: payload.rendererId,
          pluginName: payload.pluginName,
        },
      })
    }))
  }

  private setupFlowControlIntents(): void {
    this.flowControlDisposers.push(this.onRenderIntent(R2L.USER_INPUT_COMMAND, async (payload) => {
      await this.stopAutoForUserInteraction((payload as { command?: unknown }).command)
    }))
    this.flowControlDisposers.push(this.onRenderIntent(R2L.USER_CLICK, () => this.stopAutoForUserInteraction()))
    this.flowControlDisposers.push(this.onRenderIntent(R2L.USER_KEY_PRESS, () => this.stopAutoForUserInteraction()))
    this.flowControlDisposers.push(this.onRenderIntent(R2L.USER_CHOICE_SELECT, () => this.stopAutoForUserInteraction()))
    this.flowControlDisposers.push(this.onRenderIntent(R2L.FLOW_CONTROL_SET_MODE_REQUEST, async (payload) => {
      const mode = isFlowControlMode((payload as { mode?: unknown }).mode)
        ? (payload as { mode: FlowControlMode }).mode
        : 'normal'
      await this.setFlowControlMode(mode)
    }))
    this.flowControlDisposers.push(this.onRenderIntent(R2L.FLOW_CONTROL_START_AUTO_REQUEST, () => this.startAuto()))
    this.flowControlDisposers.push(this.onRenderIntent(R2L.FLOW_CONTROL_STOP_AUTO_REQUEST, () => this.stopAuto()))
    this.flowControlDisposers.push(this.onRenderIntent(R2L.FLOW_CONTROL_START_SKIP_REQUEST, () => this.startSkip()))
    this.flowControlDisposers.push(this.onRenderIntent(R2L.FLOW_CONTROL_STOP_SKIP_REQUEST, () => this.stopSkip()))
    this.flowControlDisposers.push(this.onRenderIntent(R2L.FLOW_CONTROL_START_FAST_FORWARD_REQUEST, () => this.startFastForward()))
    this.flowControlDisposers.push(this.onRenderIntent(R2L.FLOW_CONTROL_STOP_FAST_FORWARD_REQUEST, () => this.stopFastForward()))
    this.flowControlDisposers.push(this.onRenderIntent(R2L.USER_ADVANCE, async (payload) => {
      await this.stopAutoForUserInteraction(undefined, (payload as { source?: unknown }).source)
      this.clearFlowControlAdvance()
      this.markCurrentStoryPointRead()
    }))
    this.flowControlDisposers.push(this.onRenderIntent(R2L.WINDOW_BLUR, async () => {
      if (this.config.playtime?.pauseOnWindowBlur === false) {
        return
      }
      await this.pausePlaytime('window-blur')
    }))
    this.flowControlDisposers.push(this.onRenderIntent(R2L.WINDOW_FOCUS, async () => {
      if (this.config.playtime?.pauseOnWindowBlur === false) {
        return
      }
      await this.resumePlaytime('window-blur')
    }))
  }

  private setupSaveLoadIntents(): void {
    this.flowControlDisposers.push(this.onRenderIntent(R2L.GAME_SAVE_REQUEST, async (payload) => {
      await this.stopAutoForUserInteraction()
      const slotId = typeof (payload as { slotId?: unknown }).slotId === 'string'
        ? (payload as { slotId: string }).slotId
        : 'quicksave'
      if (slotId === 'quicksave') {
        await this.quickSave({}, { preview: (payload as { preview?: SaveToSlotOptions['preview'] }).preview })
        return
      }
      await this.saveToSlot(slotId, {}, { preview: (payload as { preview?: SaveToSlotOptions['preview'] }).preview })
    }))
    this.flowControlDisposers.push(this.onRenderIntent(R2L.GAME_LOAD_REQUEST, async (payload) => {
      await this.stopAutoForUserInteraction()
      const slotId = typeof (payload as { slotId?: unknown }).slotId === 'string'
        ? (payload as { slotId: string }).slotId
        : 'quicksave'
      if (slotId === 'quicksave') {
        await this.quickLoad()
        return
      }
      await this.loadFromSlot(slotId, { force: true, reason: 'renderer-load' })
    }))
  }

  private onRenderIntent<T extends RenderToLogicEvents>(
    event: T,
    handler: (payload: EventPayload<T>) => void | Promise<void>,
  ): () => void {
    const listener: EventListener<EventPayload<T>> = async (context) => {
      try {
        await handler(context.event.payload)
      }
      catch (error) {
        await this.reportErrorOnce(error, {
          message: `Failed to handle renderer intent "${event}".`,
          source: 'engine',
          phase: 'renderer-intent',
          metadata: {
            event,
            payload: cloneUnknownValue(context.event.payload),
          },
        })
        throw error
      }
    }
    this.pipeline.on(event, listener as EventListener)
    return () => this.pipeline.off(event, listener as EventListener)
  }

  private getSavePreviewDefaults(reason: SaveReason): NonNullable<SaveToSlotOptions['preview']> {
    const previewConfig = this.config.saves?.preview
    const defaults = previewConfig?.defaults || {}
    const reasonConfig = reason === 'save'
      ? previewConfig?.save || {}
      : reason === 'quickSave'
        ? previewConfig?.quickSave || {}
        : previewConfig?.autoSave || {}
    const fallbackByReason: Record<SaveReason, SaveToSlotOptions['preview']> = {
      save: {
        mode: 'renderer-capture',
        transaction: 'sync',
        policy: {
          uiMode: 'hide-overlays',
          format: 'image/webp',
          quality: 0.72,
          maxWidth: 480,
        },
      },
      quickSave: {
        mode: 'renderer-capture',
        transaction: 'sync',
        policy: {
          uiMode: 'hide-overlays',
          format: 'image/webp',
          quality: 0.72,
          maxWidth: 480,
        },
      },
      autoSave: {
        mode: 'renderer-capture',
        transaction: 'async-clone',
        policy: {
          uiMode: 'scene-only',
          format: 'image/webp',
          quality: 0.58,
          maxWidth: 320,
        },
      },
    }
    return {
      ...(fallbackByReason[reason] || {}),
      ...defaults,
      ...reasonConfig,
      policy: {
        ...(fallbackByReason[reason]?.policy || {}),
        ...(defaults.policy || {}),
        ...(reasonConfig.policy || {}),
      },
    }
  }

  private async resolveSavePreview(
    slotId: string,
    reason: SaveReason,
    options: SaveToSlotOptions,
  ): Promise<{
    saveOpId?: string
    previewStatus: 'none' | 'pending' | 'ready' | 'error'
    preview?: QuaGameSavePreviewWriteInput
    pending?: {
      saveOpId: string
      requestId: string
      policy: NonNullable<NonNullable<SaveToSlotOptions['preview']>['policy']>
      response: Promise<SavePreviewCaptureResultPayload | undefined>
    }
  }> {
    const previewOptions = {
      ...this.getSavePreviewDefaults(reason),
      ...(options.preview || {}),
      policy: {
        ...(this.getSavePreviewDefaults(reason)?.policy || {}),
        ...(options.preview?.policy || {}),
      },
    }

    if (previewOptions.mode === 'disabled') {
      return {
        previewStatus: 'none',
      }
    }

    if (previewOptions.mode === 'provided') {
      return {
        saveOpId: `save:${slotId}:${generateId()}`,
        previewStatus: previewOptions.image ? 'ready' : 'none',
        preview: previewOptions.image
          ? this.createPreviewWriteInput(previewOptions.image, previewOptions.policy)
          : undefined,
      }
    }

    const saveOpId = `save:${slotId}:${generateId()}`
    const requestId = `save-preview:${generateId()}`
    const policy = previewOptions.policy || {}
    if (previewOptions.transaction === 'async-clone') {
      const response = this.waitForSavePreviewResponse(requestId, policy.timeoutMs || 5000, false)
      await this.emitLogicToRender(L2R.SAVE_PREVIEW_CAPTURE_REQUEST, {
        requestId,
        saveOpId,
        slotId,
        reason,
        transaction: 'async-clone',
        policy,
      })
      return {
        saveOpId,
        previewStatus: 'pending',
        pending: {
          saveOpId,
          requestId,
          policy,
          response,
        },
      }
    }

    const result = await this.requestSavePreviewCapture({
      requestId,
      saveOpId,
      slotId,
      reason,
      transaction: 'sync',
      policy,
    }, previewOptions.strict === true)

    if (!result) {
      return {
        saveOpId,
        previewStatus: previewOptions.strict ? 'error' : 'none',
      }
    }

    return {
      saveOpId,
      previewStatus: 'ready',
      preview: this.createCapturedPreviewWriteInput(result, policy),
    }
  }

  private async requestSavePreviewCapture(
    request: {
      requestId: string
      saveOpId: string
      slotId: string
      reason: SaveReason
      transaction: 'sync' | 'async-clone'
      policy: NonNullable<NonNullable<SaveToSlotOptions['preview']>['policy']>
    },
    strict: boolean,
  ) {
    const timeoutMs = request.policy?.timeoutMs || 5000
    const response = this.waitForSavePreviewResponse(request.requestId, timeoutMs, strict)
    await this.emitLogicToRender(L2R.SAVE_PREVIEW_CAPTURE_REQUEST, request)
    return await response
  }

  private async waitForSavePreviewResponse(requestId: string, timeoutMs: number, strict: boolean) {
    const controller = new AbortController()
    const resultPromise = this.waitFor(R2L.SAVE_PREVIEW_CAPTURE_RESULT, payload => payload.requestId === requestId, {
      timeout: timeoutMs,
      signal: controller.signal,
    }).then(payload => ({ kind: 'result' as const, payload }))
    const errorPromise = this.waitFor(R2L.SAVE_PREVIEW_CAPTURE_ERROR, payload => payload.requestId === requestId, {
      timeout: timeoutMs,
      signal: controller.signal,
    }).then(payload => ({ kind: 'error' as const, payload }))

    try {
      const race = await Promise.race([resultPromise, errorPromise])
      controller.abort()
      if (race.kind === 'result') {
        return race.payload
      }
      if (strict) {
        throw new Error(race.payload.message)
      }
      return undefined
    }
    catch (error) {
      controller.abort()
      if (strict) {
        throw error
      }
      return undefined
    }
  }

  private async finishAsyncSavePreview(
    slotId: string,
    pending: {
      saveOpId: string
      requestId: string
      policy: NonNullable<NonNullable<SaveToSlotOptions['preview']>['policy']>
      response: Promise<SavePreviewCaptureResultPayload | undefined>
    },
  ): Promise<void> {
    if (this.isDestroyed || this.destroyPromise)
      return
    const result = await pending.response
    if (this.isDestroyed || this.destroyPromise)
      return

    if (!result) {
      const patched = await this.withStorePersistenceLock(() => this.store.patchSlotPreview(slotId, {
        expectedSaveOpId: pending.saveOpId,
        previewStatus: 'error',
      }))
      if (patched && !this.isDestroyed && !this.destroyPromise) {
        await this.emitLogicToRender(L2R.SLOT_UPDATED, {
          slotId,
          revision: patched.revision,
          previewStatus: patched.previewStatus,
          source: 'save-patch',
        })
      }
      return
    }

    const patched = await this.withStorePersistenceLock(() => this.store.patchSlotPreview(slotId, {
      expectedSaveOpId: pending.saveOpId,
      previewStatus: 'ready',
      preview: this.createCapturedPreviewWriteInput(result, pending.policy),
    }))
    if (patched && !this.isDestroyed && !this.destroyPromise) {
      await this.emitLogicToRender(L2R.SLOT_UPDATED, {
        slotId,
        revision: patched.revision,
        previewStatus: patched.previewStatus,
        source: 'save-patch',
      })
    }
  }

  private createPreviewWriteInput(
    preview: NonNullable<NonNullable<SaveToSlotOptions['preview']>['image']>,
    policy?: SavePreviewCapturePolicy,
  ): QuaGameSavePreviewWriteInput {
    if (preview.kind === 'bytes') {
      return {
        kind: 'bytes',
        bytes: preview.bytes,
        mimeType: preview.mimeType,
        width: preview.width,
        height: preview.height,
        capturedAt: preview.capturedAt,
        policySummary: this.createSavePreviewPolicySummary(policy),
      }
    }

    return {
      kind: 'data-url',
      dataUrl: preview.dataUrl,
      mimeType: preview.mimeType,
      width: preview.width,
      height: preview.height,
      capturedAt: preview.capturedAt,
      policySummary: this.createSavePreviewPolicySummary(policy),
    }
  }

  private createCapturedPreviewWriteInput(
    result: SavePreviewCaptureResultPayload,
    policy?: SavePreviewCapturePolicy,
  ): QuaGameSavePreviewWriteInput {
    const image = result.image
    if (image.kind === 'bytes') {
      return {
        kind: 'bytes',
        bytes: image.bytes,
        mimeType: result.mimeType,
        width: result.width,
        height: result.height,
        capturedAt: result.capturedAt,
        policySummary: this.createSavePreviewPolicySummary(policy),
      }
    }

    return {
      kind: 'data-url',
      dataUrl: image.dataUrl,
      mimeType: result.mimeType,
      width: result.width,
      height: result.height,
      capturedAt: result.capturedAt,
      policySummary: this.createSavePreviewPolicySummary(policy),
    }
  }

  private createSavePreviewPolicySummary(
    policy?: SavePreviewCapturePolicy,
  ): Readonly<Record<string, unknown>> | undefined {
    if (!policy) {
      return undefined
    }

    const summary: Record<string, unknown> = {}
    const assignNumber = (key: string, value: number | undefined) => {
      if (typeof value === 'number' && Number.isFinite(value)) {
        summary[key] = value
      }
    }

    if (policy.uiMode !== undefined) {
      summary.uiMode = policy.uiMode
    }
    if (policy.format !== undefined) {
      summary.format = policy.format
    }
    assignNumber('quality', policy.quality)
    assignNumber('maxWidth', policy.maxWidth)
    assignNumber('maxHeight', policy.maxHeight)
    assignNumber('pixelRatio', policy.pixelRatio)
    if (policy.background !== undefined) {
      summary.background = policy.background
    }
    assignNumber('timeoutMs', policy.timeoutMs)

    return Object.keys(summary).length > 0 ? summary : undefined
  }

  private scheduleFlowControlAdvance(): void {
    if (this.shouldSuppressRenderEvents()) {
      return
    }
    this.clearFlowControlAdvance()
    const view = this.getEngineState().view
    if (!view.ui.visible || !view.dialogue.visible || view.choices.length > 0) {
      return
    }

    if (
      view.flowControl.mode === 'skip'
      && view.flowControl.skipMode === 'read'
      && !this.isCurrentStoryPointRead()
    ) {
      this.updateFlowControl({ mode: 'normal' })
      this.emitViewUpdate().catch((error) => {
        void this.reportErrorOnce(error, {
          message: 'Failed to stop read-only skip mode.',
          source: 'engine',
          phase: 'flow-control:stop-read-skip',
        })
      })
      return
    }

    const plan = resolveFlowControlAdvancePlan(view.flowControl)
    if (!plan) {
      return
    }
    const resolvedPlan = plan.mode === 'auto'
      ? {
          ...plan,
          delayMs: plan.delayMs + resolveDialogueReadinessDelayMs(view),
        }
      : plan

    this.flowControlAdvanceTimer = setTimeout(() => {
      this.flowControlAdvanceTimer = undefined
      this.emitFlowControlAdvance(resolvedPlan).catch((error) => {
        void this.reportErrorOnce(error, {
          message: 'Failed to advance flow control.',
          source: 'engine',
          phase: 'flow-control:advance',
          metadata: { mode: resolvedPlan.mode, source: resolvedPlan.source },
        })
      })
    }, resolvedPlan.delayMs)
  }

  private clearFlowControlAdvance(): void {
    if (this.flowControlAdvanceTimer === undefined) {
      return
    }
    clearTimeout(this.flowControlAdvanceTimer)
    this.flowControlAdvanceTimer = undefined
  }

  private async stopAutoForUserInteraction(command?: unknown, source?: unknown): Promise<void> {
    if (this.getEngineState().view.flowControl.mode !== 'auto') {
      return
    }
    if (source === 'flow-control:auto') {
      return
    }
    if (command === 'auto:start' || command === 'auto:toggle') {
      return
    }
    await this.stopAuto()
  }

  private async emitFlowControlAdvance(plan: FlowControlAdvancePlan): Promise<void> {
    this.updateFlowControl({
      lastAdvance: {
        mode: plan.mode,
        source: plan.source,
        timestamp: Date.now(),
      },
    })
    await this.emitViewUpdate()
    await emitRenderToLogic(this.pipeline, R2L.USER_ADVANCE, { source: plan.source })
  }

  private updateFlowControl(
    patch: FlowControlProjectionPatch,
    options: { replacePolicy?: boolean, replaceDefaultPolicy?: boolean } = {},
  ): void {
    const current = this.getEngineState().view.flowControl
    const policy = patch.policy
      ? options.replacePolicy
        ? patch.policy
        : { ...current.policy, ...patch.policy }
      : current.policy
    const defaultPolicy = patch.defaultPolicy
      ? options.replaceDefaultPolicy
        ? patch.defaultPolicy
        : { ...current.defaultPolicy, ...patch.defaultPolicy }
      : current.defaultPolicy

    this.store.commit('setFlowControl', createFlowControlProjection({
      ...current,
      revision: current.revision + 1,
      mode: patch.mode ?? current.mode,
      skipMode: patch.skipMode ?? current.skipMode,
      policy,
      defaultPolicy,
      timings: patch.timings ? { ...current.timings, ...patch.timings } : current.timings,
      stopAtChoices: patch.stopAtChoices ?? current.stopAtChoices,
      lastAdvance: patch.lastAdvance ?? current.lastAdvance,
    }))
  }

  private markCurrentStoryPointRead(): void {
    if (!this.getEngineState().view.dialogue.visible) {
      return
    }
    const key = createStoryPointReadKey(this.getStoryPoint())
    if (!key) {
      return
    }
    this.store.commit('markFlowControlReadKey', key)
  }

  private isCurrentStoryPointRead(): boolean {
    const key = createStoryPointReadKey(this.getStoryPoint())
    return Boolean(key && this.getEngineState().flowControlProgress.readKeys.includes(key))
  }

  private async emitViewUpdate(): Promise<void> {
    if (this.shouldSuppressRenderEvents()) {
      return
    }
    await this.forceEmitViewUpdate()
  }

  private async forceEmitViewUpdate(): Promise<void> {
    await emitLogicToRender(this.pipeline, L2R.VIEW_UPDATE, { view: this.getViewState() })
  }

  private async emitLogicToRender<T extends LogicToRenderEvents>(
    event: T,
    payload: EventPayload<T>,
  ): Promise<void> {
    if (this.shouldSuppressRenderEvents()) {
      return
    }
    await emitLogicToRender(this.pipeline, event, payload)
  }

  private markErrorHandled(error: unknown): void {
    if (error && typeof error === 'object') {
      this.handledErrors.add(error)
    }
  }

  private hasHandledError(error: unknown): boolean {
    return Boolean(error && typeof error === 'object' && this.handledErrors.has(error))
  }

  private async reportErrorOnce(error: unknown, options: EngineReportErrorOptions = {}): Promise<void> {
    if (this.hasHandledError(error)) {
      return
    }
    await this.reportError(error, options)
  }

  private shouldSuppressRenderEvents(): boolean {
    return this.renderEventSuppressionDepth > 0 || this.rollbackController.isReplaying()
  }

  private async withSuppressedRenderEvents<T>(operation: () => Promise<T>): Promise<T> {
    this.renderEventSuppressionDepth++
    try {
      return await operation()
    }
    finally {
      this.renderEventSuppressionDepth--
    }
  }

  private async emitRollbackFinalProjection(point: StoryPoint): Promise<void> {
    await emitLogicToRender(this.pipeline, L2R.SCENE_INIT, {
      sceneId: point.sceneId || this.getRuntimeState().currentScene || 'unknown',
      stepId: point.stepId,
    })
    await this.forceEmitViewUpdate()
  }

  private getRuntimeState() {
    return this.getEngineState().runtime
  }

  private getFlowControlReadKeys(): string[] {
    return [...(this.getEngineState().flowControlProgress.readKeys || [])]
  }

  private syncPlaytime(now = Date.now()): number {
    this.store.commit('syncPlaytime', now)
    return calculatePlaytimeMs(this.getRuntimeState().playtime, now)
  }

  private normalizePlaytimeAfterRestore(now = Date.now()): void {
    this.store.commit('hydratePlaytimeAfterRestore', now)
  }

  private getEngineState() {
    return this.store.state.engine as ReturnType<typeof createInitialEngineState>
  }

  private resolveStepPoint(step: GameStep): StoryPoint {
    const previous = this.getStoryPoint()
    const point = step.metadata?.point
    const nextContentPackageId = point?.contentPackageId
      ?? step.metadata?.runtimePackage?.packageId
      ?? this.getCallingPackageId()
      ?? this.runtimeContentManager.getSceneOwnerPackageId(this.getCurrentSceneName() || '')
    // The story keeps its place in the scene when it moves on to other content, but not
    // the identity of the script and package it came from.
    const current = previous && previous.contentPackageId !== nextContentPackageId
      ? createSceneTargetBasePoint(previous)
      : previous
    const carryCurrentRequiredPackages = previous?.contentPackageId === nextContentPackageId
      && !point?.requiredRuntimePackages
      && !step.metadata?.requiredRuntimePackages
    const requiredRuntimePackages = mergeRequiredRuntimePackages(
      carryCurrentRequiredPackages ? current?.requiredRuntimePackages : undefined,
      point?.requiredRuntimePackages,
      step.metadata?.requiredRuntimePackages,
    )
    return {
      ...(current || {}),
      ...(point || {}),
      contentPackageId: nextContentPackageId,
      sceneId: point?.sceneId || current?.sceneId || this.getCurrentSceneName(),
      stepId: step.uuid,
      requiredRuntimePackages: requiredRuntimePackages.length > 0 ? requiredRuntimePackages : undefined,
    }
  }

  private async ensureRuntimeDependencies(
    point?: StoryPoint,
    metadata?: Record<string, unknown>,
    options: { suspendIfIncompatible?: boolean } = {},
  ): Promise<void> {
    const required = mergeRequiredRuntimePackages(
      getMetadataRequiredRuntimePackages(metadata),
      this.getRequiredRuntimePackagesForPoint(point),
    )
    if (required.length > 0) {
      await this.runtimeContentManager.ensureRuntimePackages(required, options)
    }
  }

  private getRequiredRuntimePackagesForPoint(point?: StoryPoint): string[] {
    return mergeRequiredRuntimePackages(
      point?.contentPackageId ? [point.contentPackageId] : [],
      point?.requiredRuntimePackages,
    )
  }

  getCurrentRuntimePackageId(): string | undefined {
    return this.getStoryPoint()?.contentPackageId
  }

  /** The package whose code made this call. Package engines answer with their own id. */
  private getCallingPackageId(): string | undefined {
    return undefined
  }

  private getRequiredRuntimePackagesForCurrentState(
    point?: StoryPoint,
    metadata?: Record<string, unknown>,
  ): string[] {
    return mergeRequiredRuntimePackages(
      getMetadataRequiredRuntimePackages(metadata),
      this.getRequiredRuntimePackagesForPoint(point),
      this.getCurrentCheckpointRequiredRuntimePackages(point),
      this.getActiveLocalePackIds(),
      this.getRuntimeState().sceneRoute?.requiredRuntimePackages,
      ...(this.getRuntimeState().sceneStack ?? []).map(frame => frame.requiredRuntimePackages),
      this.getRequiredRuntimePackagesForCurrentView(),
    )
  }

  private withCurrentTranslationTarget(options?: TranslateInput): TranslateInput | undefined {
    const currentPackageId = this.getCurrentRuntimePackageId()
    if (!currentPackageId) {
      return options
    }
    const normalized = normalizeTranslateOptions(options)
    return {
      ...normalized,
      targetPackageId: normalized.targetPackageId || currentPackageId,
    }
  }

  private getActiveLocalePackIds(): string[] {
    return [...(this.getRuntimeState().activeLocalePackIds || [])]
  }

  private removeActiveLocalePackId(packageId: string): void {
    const runtime = this.getRuntimeState()
    if (!runtime.activeLocalePackIds?.includes(packageId)) {
      return
    }
    this.store.commit('setActiveLocalePacks', {
      locale: runtime.locale || this.assets.getLocale(),
      packageIds: runtime.activeLocalePackIds.filter(id => id !== packageId),
    })
  }

  private getRequiredRuntimePackagesForCurrentView(): string[] {
    return collectRuntimePackagesFromUnknown(this.getEngineState().view)
  }

  private getRequiredRuntimePackagesForActiveView(): string[] {
    return collectRuntimePackagesFromActiveView(this.getEngineState().view)
  }

  private getCurrentCheckpointRequiredRuntimePackages(point?: StoryPoint): string[] {
    const checkpointId = this.getRuntimeState().currentCheckpointId
    const checkpoint = checkpointId ? this.getCheckpoint(checkpointId) : undefined
    if (!checkpoint || !point || !storyPointsHaveSameReadIdentity(checkpoint.point, point)) {
      return []
    }
    return getMetadataRequiredRuntimePackages(checkpoint.metadata)
  }

  private withCurrentRuntimeContentMetadata<T extends { metadata?: Readonly<Record<string, unknown>> }>(value: T): T {
    const packageId = this.getCurrentRuntimePackageId()
    if (!packageId) {
      return value
    }
    return {
      ...value,
      metadata: mergeRuntimePackageMetadata(value.metadata, packageId),
    }
  }

  private withDialogueDefaults(payload: DialogueIntent): DialogueIntent {
    const typewriter = normalizeDialogueTypewriter(
      payload.typewriter,
      this.config.dialogue?.typewriter,
      this.resolveActiveDialogueVoiceDurationMs(),
    )
    return {
      ...payload,
      ...(typewriter ? { typewriter } : {}),
    }
  }

  private resolveActiveDialogueVoiceDurationMs(): number | undefined {
    return resolveActiveDialogueVoiceDurationMs(this.getEngineState().view.plugins.audio)
  }

  private withCurrentRuntimeDialogueMetadata<T extends DialogueIntent>(payload: T): T {
    const packageId = this.getCurrentRuntimePackageId()
    const projected = this.withCurrentRuntimeContentMetadata(payload)
    const typewriter = projected.typewriter && typeof projected.typewriter === 'object'
      ? projected.typewriter
      : undefined
    if (!packageId) {
      return projected
    }
    const next: DialogueIntent = {
      ...projected,
    }
    if (projected.avatar) {
      next.avatar = tagDialogueAvatarWithRuntimePackage(projected.avatar, packageId)
    }
    if (typewriter?.sound) {
      next.typewriter = {
        ...typewriter,
        sound: tagDialogueTypewriterSoundWithRuntimePackage(typewriter.sound, packageId),
      }
    }
    return next as T
  }

  private withCurrentRuntimeContentConfig<T extends Readonly<Record<string, unknown>>>(value: T): Record<string, unknown> {
    const packageId = this.getCurrentRuntimePackageId()
    if (
      !packageId
      || value.contentPackageId
      || getMetadataRequiredRuntimePackages(value as Record<string, unknown>).length > 0
    ) {
      return cloneUnknownRecord(value)
    }
    return {
      ...cloneUnknownRecord(value),
      contentPackageId: packageId,
    }
  }

  private createCurrentStoryPoint(): StoryPoint {
    return {
      sceneId: this.getCurrentSceneName(),
      stepId: this.getCurrentStepId() || 'unknown',
    }
  }

  private createCheckpointId(kind: EngineCheckpoint['kind'], point: StoryPoint): string {
    let id: string
    do {
      id = `${kind}:${point.stepId}:${++this.checkpointCounter}`
    } while (this.getEngineState().checkpoints[id])
    return id
  }

  private resolveJumpCheckpoint(target: JumpTarget): EngineCheckpoint | undefined {
    if (typeof target === 'string') {
      return this.getCheckpoint(target)
    }
    if ('snapshotId' in target) {
      return cloneCheckpoint(target)
    }
    return Object.values(this.getEngineState().checkpoints).find(checkpoint => storyPointMatches(checkpoint.point, target))
  }

  private resolveJumpPoint(target: JumpTarget): StoryPoint | undefined {
    if (typeof target === 'string') {
      const checkpoint = this.getCheckpoint(target)
      if (checkpoint) {
        return checkpoint.point
      }
      return this.getRuntimeState().stepHistory.includes(target)
        ? { ...this.createCurrentStoryPoint(), stepId: target }
        : undefined
    }
    if ('snapshotId' in target) {
      return cloneStoryPoint(target.point)
    }
    return cloneStoryPoint(target)
  }

  private truncateStepHistory(stepId: string): string[] {
    const history = this.getRuntimeState().stepHistory
    const index = history.indexOf(stepId)
    return index === -1 ? [...history, stepId] : history.slice(0, index + 1)
  }

  private createLoadJumpContext(point: StoryPoint, options: LoadSlotOptions, checkpoint?: EngineCheckpoint): JumpContext {
    return {
      target: point,
      checkpoint,
      point,
      options: {
        reason: options.reason || 'load',
        resume: 'pause',
        mode: 'restore',
        force: options.force,
        audio: 'restore',
        animation: 'restore',
        effects: 'restore',
        ui: 'restore',
      },
    }
  }
}

function createEngineMutations() {
  return {
    enterSceneRoute(state: any, payload: { target: SceneChoiceTarget, stack: SuspendedScene[], point: StoryPoint, view?: SuspendedScene['view'], replacedBackgrounds?: ReplacedBackgrounds, overlay: boolean }) {
      const { runtime, view } = state.engine
      runtime.sceneRoute = payload.target
      runtime.sceneStack = payload.stack
      runtime.currentStoryPoint = payload.point
      runtime.currentStepId = payload.point.stepId
      runtime.currentCheckpointId = undefined
      runtime.gameOver = undefined
      runtime.replacedBackgrounds = payload.replacedBackgrounds
      const initial = createInitialEngineState().view
      state.engine.view = {
        ...view,
        background: payload.overlay ? view.background : initial.background,
        characters: payload.overlay ? view.characters : [],
        dialogue: initial.dialogue,
        choices: [],
        ui: initial.ui,
        effects: [],
        animations: [],
        ...payload.view,
      }
    },
    setCurrentScene(state: any, sceneName: string | null) {
      if (state.engine.runtime.currentScene && state.engine.runtime.currentScene !== sceneName) {
        state.engine.runtime.sceneHistory = [
          ...state.engine.runtime.sceneHistory,
          state.engine.runtime.currentScene,
        ].slice(-50)
      }
      state.engine.runtime.sceneRoute = undefined
      state.engine.runtime.sceneStack = []
      state.engine.runtime.currentScene = sceneName
    },
    clearSceneHistory(state: any) {
      state.engine.runtime.sceneHistory = []
    },
    setCurrentStep(state: any, payload: { stepId: string, stepHistory: string[] }) {
      state.engine.runtime.currentStepId = payload.stepId
      state.engine.runtime.stepHistory = [...payload.stepHistory]
      state.engine.runtime.gameOver = undefined
    },
    setStoryPoint(state: any, payload: StoryPoint) {
      state.engine.runtime.currentStoryPoint = cloneStoryPoint(payload)
      state.engine.runtime.currentStepId = payload.stepId
      state.engine.runtime.gameOver = undefined
    },
    setGameOver(state: any, payload: EngineGameOverState) {
      state.engine.runtime.gameOver = cloneGameOverState(payload)
    },
    setActiveLocalePacks(state: any, payload: { locale: string, packageIds: string[] }) {
      state.engine.runtime.locale = payload.locale
      state.engine.runtime.activeLocalePackIds = [...payload.packageIds]
    },
    upsertCheckpoint(state: any, payload: EngineCheckpoint) {
      state.engine.checkpoints = {
        ...(state.engine.checkpoints || {}),
        [payload.id]: cloneCheckpoint(payload),
      }
      state.engine.runtime.currentCheckpointId = payload.id
      state.engine.runtime.checkpointHistory = [
        ...(state.engine.runtime.checkpointHistory || []).filter((id: string) => id !== payload.id),
        payload.id,
      ]
    },
    hydrateCheckpoints(state: any, payload: { checkpoints: EngineCheckpoint[], currentCheckpointId?: string }) {
      state.engine.checkpoints = Object.fromEntries(payload.checkpoints.map(checkpoint => [checkpoint.id, cloneCheckpoint(checkpoint)]))
      state.engine.runtime.checkpointHistory = payload.checkpoints.map(checkpoint => checkpoint.id)
      state.engine.runtime.currentCheckpointId = payload.currentCheckpointId
    },
    setCurrentCheckpoint(state: any, checkpointId: string) {
      state.engine.runtime.currentCheckpointId = checkpointId
    },
    upsertRuntimePackage(state: any, payload: RuntimePackageStateRecord) {
      state.engine.runtime.runtimePackages = {
        ...(state.engine.runtime.runtimePackages || {}),
        [payload.id]: {
          ...payload,
          dependencies: [...payload.dependencies],
          scriptModuleIds: [...payload.scriptModuleIds],
          sceneIds: [...payload.sceneIds],
          pluginIds: [...payload.pluginIds],
          ...(payload.uiSurfaceIds ? { uiSurfaceIds: [...payload.uiSurfaceIds] } : {}),
          migrationIds: [...payload.migrationIds],
          localePack: cloneRuntimeLocalePack(payload.localePack),
          ...(payload.incompatibilityReasons ? { incompatibilityReasons: [...payload.incompatibilityReasons] } : {}),
          ...(payload.fault ? { fault: { ...payload.fault } } : {}),
        },
      }
    },
    removeRuntimePackage(state: any, packageId: string) {
      const runtimePackages = {
        ...(state.engine.runtime.runtimePackages || {}),
      }
      delete runtimePackages[packageId]
      state.engine.runtime.runtimePackages = runtimePackages
    },
    setRuntimeSessionState(state: any, payload: RuntimeSessionState & { runtimePackages: RuntimePackageStateRecord[] }) {
      state.engine.runtime.runtimePackages = Object.fromEntries(payload.runtimePackages.map(item => [item.id, cloneUnknownValue(item)]))
      state.engine.runtime.disabledTargets = cloneUnknownValue(payload.disabledTargets)
      state.engine.runtime.faults = cloneUnknownValue(payload.faults)
    },
    markRuntimeMigrationApplied(state: any, migrationKey: string) {
      state.engine.runtime.appliedRuntimeMigrations = Array.from(new Set([
        ...(state.engine.runtime.appliedRuntimeMigrations || []),
        migrationKey,
      ]))
    },
    upsertScope(state: any, payload: EngineScopeRecord) {
      state.engine.scopes = {
        ...(state.engine.scopes || {}),
        [payload.id]: {
          ...payload,
          data: cloneJsonValue(payload.data),
        },
      }
    },
    removeScope(state: any, scopeId: string) {
      const next = { ...(state.engine.scopes || {}) }
      delete next[scopeId]
      state.engine.scopes = next
    },
    setRandomStreamState(state: any, payload: { scopeId: string, value: number }) {
      state.engine.runtime.randomStreams = {
        ...(state.engine.runtime.randomStreams || {}),
        [payload.scopeId]: payload.value,
      }
    },
    upsertDisabledTarget(state: any, payload: { key: string, record: DisabledTargetRecord }) {
      state.engine.runtime.disabledTargets = {
        ...(state.engine.runtime.disabledTargets || {}),
        [payload.key]: { ...payload.record },
      }
    },
    removeDisabledTarget(state: any, key: string) {
      const next = { ...(state.engine.runtime.disabledTargets || {}) }
      delete next[key]
      state.engine.runtime.disabledTargets = next
    },
    upsertRuntimeFault(state: any, payload: RuntimePackageFaultRecord) {
      state.engine.runtime.faults = {
        ...(state.engine.runtime.faults || {}),
        [payload.packageId]: { ...payload },
      }
    },
    removeRuntimeFault(state: any, packageId: string) {
      const next = { ...(state.engine.runtime.faults || {}) }
      delete next[packageId]
      state.engine.runtime.faults = next
    },
    syncPlaytime(state: any, now: number) {
      const playtime = ensurePlaytimeState(state.engine.runtime.playtime)
      if (!playtime.paused && playtime.runningSince !== undefined) {
        playtime.elapsedMs += Math.max(0, now - playtime.runningSince)
        playtime.runningSince = now
      }
      playtime.updatedAt = now
      state.engine.runtime.playtime = playtime
    },
    pausePlaytime(state: any, payload: { now: number, reason?: string }) {
      const playtime = ensurePlaytimeState(state.engine.runtime.playtime)
      const now = payload.now
      const reason = payload.reason || 'manual'
      const pauseReasons = addPlaytimePauseReason(playtime, reason)
      if (playtime.paused) {
        playtime.pauseReasons = pauseReasons
        playtime.pauseReason = pauseReasons[0] || playtime.pauseReason
        playtime.pausedAt = playtime.pausedAt || now
        playtime.updatedAt = now
        state.engine.runtime.playtime = playtime
        return
      }
      if (playtime.runningSince !== undefined) {
        playtime.elapsedMs += Math.max(0, now - playtime.runningSince)
      }
      playtime.runningSince = undefined
      playtime.paused = true
      playtime.pausedAt = now
      playtime.pauseReasons = pauseReasons
      playtime.pauseReason = pauseReasons[0] || reason
      playtime.updatedAt = now
      state.engine.runtime.playtime = playtime
    },
    resumePlaytime(state: any, payload: { now: number, reason?: string }) {
      const playtime = ensurePlaytimeState(state.engine.runtime.playtime)
      const now = payload.now
      const reason = payload.reason || 'manual'
      if (playtime.startedAt <= 0) {
        playtime.startedAt = now
      }
      if (!playtime.paused && playtime.runningSince !== undefined) {
        playtime.updatedAt = now
        state.engine.runtime.playtime = playtime
        return
      }
      const pauseReasons = removePlaytimePauseReason(playtime, reason)
      if (pauseReasons.length > 0) {
        playtime.runningSince = undefined
        playtime.paused = true
        playtime.pausedAt = playtime.pausedAt || now
        playtime.pauseReason = pauseReasons[0]
        playtime.pauseReasons = pauseReasons
        playtime.updatedAt = now
        state.engine.runtime.playtime = playtime
        return
      }
      playtime.runningSince = now
      playtime.paused = false
      playtime.pausedAt = undefined
      playtime.pauseReason = undefined
      playtime.pauseReasons = []
      playtime.updatedAt = now
      state.engine.runtime.playtime = playtime
    },
    hydratePlaytimeAfterRestore(state: any, now: number) {
      const playtime = ensurePlaytimeState(state.engine.runtime.playtime)
      if (playtime.startedAt <= 0) {
        playtime.startedAt = now
      }
      playtime.runningSince = playtime.paused ? undefined : now
      playtime.pausedAt = playtime.paused ? now : undefined
      playtime.pauseReasons = playtime.paused ? normalizePlaytimePauseReasons(playtime) : []
      playtime.updatedAt = now
      state.engine.runtime.playtime = playtime
    },
    setLayout(state: any, layout: ViewLayoutInput) {
      state.engine.view.layout = createViewLayoutProjection(layout)
    },
    setRenderer(state: any, renderer: { targetFrameRate?: number } | undefined) {
      state.engine.view.renderer = renderer ?? undefined
    },
    setFlowControl(state: any, flowControl: ViewFlowControlProjection) {
      state.engine.view.flowControl = cloneFlowControlProjection(flowControl)
    },
    markFlowControlReadKey(state: any, key: string) {
      const current = state.engine.flowControlProgress?.readKeys || []
      if (current.includes(key)) {
        return
      }
      state.engine.flowControlProgress = {
        readKeys: [...current, key],
      } satisfies EngineFlowControlProgressState
    },
    mergeFlowControlReadKeys(state: any, keys: string[]) {
      state.engine.flowControlProgress = {
        readKeys: Array.from(new Set([
          ...(state.engine.flowControlProgress?.readKeys || []),
          ...keys,
        ])),
      } satisfies EngineFlowControlProgressState
    },
    setPluginProjection(state: any, payload: { pluginId: string, projection?: unknown }) {
      const plugins = {
        ...(state.engine.view.plugins || {}),
      }
      if (payload.projection === undefined) {
        delete plugins[payload.pluginId]
      }
      else {
        plugins[payload.pluginId] = cloneUnknownValue(payload.projection)
      }
      state.engine.view.plugins = plugins
    },
    removePluginProjectionsByRuntimePackage(state: any, packageId: string) {
      const plugins = { ...(state.engine.view.plugins || {}) }
      for (const [pluginId, projection] of Object.entries(plugins)) {
        if (recordRemovableByRuntimePackage(projection, packageId)) {
          delete plugins[pluginId]
        }
      }
      state.engine.view.plugins = plugins
    },
    setUiVisible(state: any, visible: boolean) {
      state.engine.view.ui = { ...state.engine.view.ui, visible }
    },
    upsertUiOverlay(state: any, payload: { elementId: string, config?: Record<string, unknown>, contentPackageId?: string }) {
      const existing = state.engine.view.ui.overlays?.[payload.elementId]
      const config = payload.config || {}
      const overlays = {
        ...(state.engine.view.ui.overlays || {}),
        [payload.elementId]: existing ? editRecord(existing, config, payload.contentPackageId) : config,
      }
      state.engine.view.ui = {
        ...state.engine.view.ui,
        overlays,
      } satisfies UiIntent
    },
    removeUiOverlay(state: any, elementId: string) {
      const overlays = { ...(state.engine.view.ui.overlays || {}) }
      delete overlays[elementId]
      state.engine.view.ui = {
        ...state.engine.view.ui,
        overlays,
      } satisfies UiIntent
    },
    clearUiOverlays(state: any) {
      state.engine.view.ui = {
        ...state.engine.view.ui,
        overlays: {},
      } satisfies UiIntent
    },
    setUiSceneHost(state: any, host?: ViewUiSceneHostProjection) {
      state.engine.view.ui = {
        ...state.engine.view.ui,
        host: host ? cloneUiSceneHostProjection(host) : undefined,
      } satisfies UiIntent
    },
    removeUiOverlaysByRuntimePackage(state: any, packageId: string) {
      const overlays = { ...(state.engine.view.ui.overlays || {}) }
      for (const [elementId, config] of Object.entries(overlays)) {
        const restored = revertRuntimePackageRecordEdits(config as Record<string, unknown>, packageId)
        if (recordRequiresPackage(restored, packageId))
          delete overlays[elementId]
        else
          overlays[elementId] = restored
      }
      state.engine.view.ui = {
        ...state.engine.view.ui,
        overlays,
      } satisfies UiIntent
    },
    upsertEffect(state: any, payload: { effect: EffectIntent, contentPackageId?: string }) {
      const { effect } = payload
      const existing = state.engine.view.effects.find((item: EffectIntent) => item.id === effect.id)
      state.engine.view.effects = [
        ...state.engine.view.effects.filter((item: EffectIntent) => item !== existing),
        existing ? editEffect(existing, effect, payload.contentPackageId) : effect,
      ]
    },
    removeEffect(state: any, id: string) {
      state.engine.view.effects = state.engine.view.effects.filter((effect: EffectIntent) => effect.id !== id)
    },
    clearEffects(state: any) {
      state.engine.view.effects = []
    },
    removeEffectsByRuntimePackage(state: any, packageId: string) {
      state.engine.view.effects = (state.engine.view.effects || [])
        .map((effect: EffectIntent) => revertEffectEdits(effect, packageId))
        .filter((effect: EffectIntent) => !recordRequiresPackage(effect.options, packageId))
    },
    setBackground(state: any, payload: { background?: BackgroundIntent, replaced?: ReplacedBackgrounds }) {
      state.engine.view.background = payload.background
      state.engine.runtime.replacedBackgrounds = payload.replaced
    },
    clearBackgroundByRuntimePackage(state: any, packageId: string) {
      const { runtime, view } = state.engine as EngineState
      const { background, replaced } = withdrawBackground(
        view.background,
        runtime.replacedBackgrounds,
        packageId,
        id => runtime.runtimePackages[id]?.state === 'active',
      )
      view.background = background
      runtime.replacedBackgrounds = replaced
    },
    upsertAnimation(state: any, payload: ActiveAnimationProjection) {
      const animations = state.engine.view.animations || []
      state.engine.view.animations = [
        ...animations.filter((animation: ActiveAnimationProjection) => animation.id !== payload.id),
        payload,
      ]
    },
    removeAnimation(state: any, id: string) {
      state.engine.view.animations = (state.engine.view.animations || []).filter((animation: ActiveAnimationProjection) => animation.id !== id)
    },
    clearAnimations(state: any) {
      state.engine.view.animations = []
    },
    removeAnimationsByRuntimePackage(state: any, packageId: string) {
      state.engine.view.animations = (state.engine.view.animations || []).filter((animation: ActiveAnimationProjection) =>
        !recordRequiresPackage(animation, packageId),
      )
    },
    setDialogue(state: any, payload: DialogueIntent) {
      const currentRevision = typeof state.engine.view.dialogue?.revision === 'number'
        ? state.engine.view.dialogue.revision
        : 0
      state.engine.view.dialogue = {
        revision: payload.revision ?? currentRevision + 1,
        visible: true,
        characterId: payload.characterId,
        characterName: payload.characterName,
        avatar: payload.avatar !== undefined ? cloneUnknownValue(payload.avatar) as DialogueIntent['avatar'] : undefined,
        speaker: payload.speaker !== undefined ? cloneUnknownValue(payload.speaker) as DialogueIntent['speaker'] : undefined,
        speakerStyle: payload.speakerStyle !== undefined ? cloneUnknownValue(payload.speakerStyle) as DialogueIntent['speakerStyle'] : undefined,
        text: cloneUnknownValue(payload.text) as DialogueIntent['text'],
        mode: payload.mode || (payload.characterId || payload.characterName || payload.speaker !== undefined ? 'say' : 'narration'),
        typewriter: payload.typewriter ? cloneUnknownValue(payload.typewriter) as DialogueTypewriterProjection : undefined,
        metadata: payload.metadata,
      }
    },
    hideDialogue(state: any) {
      state.engine.view.dialogue = { visible: false, text: '' }
    },
    clearDialogueByRuntimePackage(state: any, packageId: string) {
      const dialogue = state.engine.view.dialogue as DialogueIntent | undefined
      if (recordRequiresPackage(dialogue, packageId)) {
        state.engine.view.dialogue = { visible: false, text: '' }
      }
    },
    setChoices(state: any, choices: ChoiceIntent[]) {
      state.engine.view.choices = choices.map(choice => ({
        id: choice.id,
        text: choice.text,
        enabled: choice.enabled !== false,
        target: choice.target ? cloneUnknownValue(choice.target) : undefined,
        unavailable: choice.unavailable ? cloneUnknownValue(choice.unavailable) : undefined,
        presentation: choice.presentation ? cloneUnknownValue(choice.presentation) : undefined,
        metadata: choice.metadata,
      }))
    },
    removeChoicesByRuntimePackage(state: any, packageId: string) {
      state.engine.view.choices = (state.engine.view.choices || []).filter((choice: ChoiceIntent) =>
        !recordRequiresPackage(choice.metadata, packageId),
      )
    },
    upsertCharacter(state: any, payload: { character: CharacterIntent, contentPackageId?: string }) {
      const characters: CharacterIntent[] = [...state.engine.view.characters]
      const index = characters.findIndex(character => character.id === payload.character.id)
      const existing = characters[index]
      const next: CharacterIntent = {
        ...existing,
        ...payload.character,
        name: payload.character.name || payload.character.id,
        visible: payload.character.visible !== false,
      }
      if (existing) {
        characters[index] = editContent(existing, next, payload.contentPackageId)
      }
      else {
        characters.push(payload.contentPackageId
          ? { ...next, metadata: mergeRuntimePackageMetadata(next.metadata, payload.contentPackageId) }
          : next)
      }
      state.engine.view.characters = characters
    },
    removeCharactersByRuntimePackage(state: any, packageId: string) {
      state.engine.view.characters = (state.engine.view.characters || [])
        .map((character: CharacterIntent) => revertRuntimePackageEdits(character, packageId))
        .filter((character: CharacterIntent) => !recordRequiresPackage(character.metadata, packageId))
    },
    hideCharacter(state: any, id: string) {
      state.engine.view.characters = state.engine.view.characters.map((character: CharacterIntent) =>
        character.id === id ? { ...character, visible: false } : character,
      )
    },
    moveCharacter(state: any, payload: { id: string, position: CharacterIntent['position'], contentPackageId?: string }) {
      editCharacter(state, payload, { position: payload.position })
    },
    setCharacterExpression(state: any, payload: { id: string, expression?: string, contentPackageId?: string }) {
      editCharacter(state, payload, { expression: payload.expression })
    },
    setCharacterSprite(state: any, payload: { id: string, sprite?: string, contentPackageId?: string }) {
      editCharacter(state, payload, { sprite: payload.sprite })
    },
  }
}

function editCharacter(
  state: any,
  target: { id: string, contentPackageId?: string },
  patch: Partial<CharacterIntent>,
): void {
  state.engine.view.characters = state.engine.view.characters.map((character: CharacterIntent) =>
    character.id === target.id
      ? editContent(character, { ...character, ...patch }, target.contentPackageId)
      : character,
  )
}

function resolveFlowControlAdvancePlan(flowControl: ViewFlowControlProjection): FlowControlAdvancePlan | undefined {
  switch (flowControl.mode) {
    case 'auto':
      return flowControl.policy.autoAdvanceable
        ? {
            delayMs: flowControl.timings.autoAdvanceDelayMs,
            mode: 'auto',
            source: 'flow-control:auto',
          }
        : undefined
    case 'skip':
      return flowControl.policy.skippable
        ? {
            delayMs: flowControl.timings.skipAdvanceDelayMs,
            mode: 'skip',
            source: 'flow-control:skip',
          }
        : undefined
    case 'fast-forward':
      return flowControl.policy.fastForwardable
        ? {
            delayMs: flowControl.timings.fastForwardAdvanceDelayMs,
            mode: 'fast-forward',
            source: 'flow-control:fast-forward',
          }
        : undefined
    case 'normal':
      return undefined
  }
}

const DEFAULT_DIALOGUE_TYPEWRITER_CHARACTERS_PER_SECOND = 36

function normalizeDialogueTypewriter(
  input: DialogueIntent['typewriter'] | undefined,
  defaults: DialogueIntent['typewriter'] | undefined,
  voiceDurationMs?: number,
): DialogueTypewriterProjection | undefined {
  const source = input !== undefined ? input : defaults
  if (source === undefined || source === false) {
    return undefined
  }

  const projection: DialogueTypewriterProjection = source === true
    ? { enabled: true }
    : {
        ...source,
        metadata: source.metadata ? cloneUnknownRecord(source.metadata) : undefined,
        sound: source.sound
          ? {
              ...source.sound,
              metadata: source.sound.metadata ? cloneUnknownRecord(source.sound.metadata) : undefined,
            }
          : undefined,
      }

  if (projection.enabled === false) {
    return undefined
  }

  projection.enabled = true
  if (
    voiceDurationMs !== undefined
    && projection.syncWithVoice !== false
    && !isPositiveFiniteNumber(projection.durationMs)
  ) {
    projection.durationMs = voiceDurationMs
  }
  return projection
}

function resolveDialogueReadinessDelayMs(view: QuaViewProjection): number {
  if (!view.dialogue.visible) {
    return 0
  }

  return Math.max(
    resolveDialogueTypewriterDurationMs(view.dialogue),
    resolveActiveDialogueVoiceDurationMs(view.plugins.audio) ?? 0,
  )
}

function resolveDialogueTypewriterDurationMs(dialogue: QuaViewProjection['dialogue']): number {
  const typewriter = dialogue.typewriter
  if (!typewriter?.enabled) {
    return 0
  }
  if (isPositiveFiniteNumber(typewriter.durationMs)) {
    return typewriter.durationMs
  }
  const textLength = splitGraphemes(richTextToPlainText(dialogue.text)).length
  if (textLength <= 0) {
    return 0
  }
  const charactersPerSecond = isPositiveFiniteNumber(typewriter.charactersPerSecond)
    ? typewriter.charactersPerSecond
    : DEFAULT_DIALOGUE_TYPEWRITER_CHARACTERS_PER_SECOND
  return Math.ceil((textLength / charactersPerSecond) * 1000)
}

function resolveActiveDialogueVoiceDurationMs(audioProjection: unknown): number | undefined {
  if (!audioProjection || typeof audioProjection !== 'object' || Array.isArray(audioProjection)) {
    return undefined
  }
  const audio = audioProjection as Record<string, unknown>
  const voices = Array.isArray(audio.voices) ? audio.voices : []
  const currentLineId = typeof audio.currentLineId === 'string' ? audio.currentLineId : undefined
  const activeVoices = voices.filter(isActiveVoiceTrackRecord)
  const voice = currentLineId
    ? [...activeVoices].reverse().find(track => track.lineId === currentLineId) || activeVoices[activeVoices.length - 1]
    : activeVoices[activeVoices.length - 1]
  if (!voice || !isPositiveFiniteNumber(voice.durationMs)) {
    return undefined
  }
  const offsetMs = isPositiveFiniteNumber(voice.seekMs)
    ? voice.seekMs
    : isPositiveFiniteNumber(voice.offsetMs)
      ? voice.offsetMs
      : 0
  return Math.max(0, voice.durationMs - offsetMs)
}

function isActiveVoiceTrackRecord(value: unknown): value is Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false
  }
  const record = value as Record<string, unknown>
  return record.kind === 'voice'
    && record.state !== 'stopped'
    && record.state !== 'stopping'
}

function isPositiveFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function isFlowControlMode(value: unknown): value is FlowControlMode {
  return value === 'normal' || value === 'auto' || value === 'skip' || value === 'fast-forward'
}

function ensurePlaytimeState(value: Partial<EnginePlaytimeState> | undefined): EnginePlaytimeState {
  const pauseReasons = normalizePlaytimePauseReasons(value)
  return {
    startedAt: typeof value?.startedAt === 'number' ? value.startedAt : 0,
    elapsedMs: typeof value?.elapsedMs === 'number' ? Math.max(0, value.elapsedMs) : 0,
    runningSince: typeof value?.runningSince === 'number' ? value.runningSince : undefined,
    paused: typeof value?.paused === 'boolean' ? value.paused : true,
    pausedAt: typeof value?.pausedAt === 'number' ? value.pausedAt : undefined,
    pauseReason: pauseReasons[0] || (typeof value?.pauseReason === 'string' ? value.pauseReason : undefined),
    pauseReasons,
    updatedAt: typeof value?.updatedAt === 'number' ? value.updatedAt : 0,
  }
}

function normalizePlaytimePauseReasons(value: Partial<EnginePlaytimeState> | undefined): string[] {
  const reasons = new Set<string>()
  if (Array.isArray(value?.pauseReasons)) {
    value.pauseReasons.forEach((reason) => {
      if (typeof reason === 'string' && reason.length > 0 && reason !== 'not-started') {
        reasons.add(reason)
      }
    })
  }
  if (typeof value?.pauseReason === 'string' && value.pauseReason.length > 0 && value.pauseReason !== 'not-started') {
    reasons.add(value.pauseReason)
  }
  return [...reasons]
}

function addPlaytimePauseReason(playtime: EnginePlaytimeState, reason: string): string[] {
  return [...new Set([...normalizePlaytimePauseReasons(playtime), reason].filter(Boolean))]
}

function removePlaytimePauseReason(playtime: EnginePlaytimeState, reason: string): string[] {
  return normalizePlaytimePauseReasons(playtime).filter(activeReason => activeReason !== reason)
}

function calculatePlaytimeMs(playtime: EnginePlaytimeState | undefined, now: number): number {
  const normalized = ensurePlaytimeState(playtime)
  if (normalized.paused || normalized.runningSince === undefined) {
    return normalized.elapsedMs
  }
  return normalized.elapsedMs + Math.max(0, now - normalized.runningSince)
}

function clonePlaytimeState(playtime: EnginePlaytimeState): EnginePlaytimeState {
  return { ...ensurePlaytimeState(playtime) }
}

function cloneDialogueProjection(dialogue: QuaViewProjection['dialogue']): QuaViewProjection['dialogue'] {
  return {
    ...(dialogue.revision !== undefined ? { revision: dialogue.revision } : {}),
    visible: dialogue.visible,
    text: cloneUnknownValue(dialogue.text) as DialogueIntent['text'],
    ...(dialogue.characterId !== undefined ? { characterId: dialogue.characterId } : {}),
    ...(dialogue.characterName !== undefined ? { characterName: dialogue.characterName } : {}),
    ...(dialogue.avatar !== undefined ? { avatar: cloneUnknownValue(dialogue.avatar) as DialogueIntent['avatar'] } : {}),
    ...(dialogue.speaker !== undefined ? { speaker: cloneUnknownValue(dialogue.speaker) as DialogueIntent['speaker'] } : {}),
    ...(dialogue.speakerStyle !== undefined ? { speakerStyle: cloneUnknownValue(dialogue.speakerStyle) as DialogueIntent['speakerStyle'] } : {}),
    ...(dialogue.mode !== undefined ? { mode: dialogue.mode } : {}),
    ...(dialogue.typewriter ? { typewriter: cloneUnknownValue(dialogue.typewriter) as DialogueTypewriterProjection } : {}),
    ...(dialogue.metadata ? { metadata: cloneUnknownRecord(dialogue.metadata) } : {}),
  }
}

function cloneViewProjection(view: QuaViewProjection): QuaViewProjection {
  return {
    layout: createViewLayoutProjection(view.layout),
    background: view.background
      ? {
          ...view.background,
          ...(view.background.characterLighting ? { characterLighting: cloneUnknownValue(view.background.characterLighting) as typeof view.background.characterLighting } : {}),
          transition: view.background.transition ? { ...view.background.transition } : undefined,
          video: view.background.video
            ? {
                ...view.background.video,
                transition: view.background.video.transition ? { ...view.background.video.transition } : undefined,
                metadata: view.background.video.metadata ? cloneUnknownRecord(view.background.video.metadata) : undefined,
              }
            : undefined,
          layers: view.background.layers?.map(layer => ({
            ...layer,
            video: layer.video ? cloneUnknownValue(layer.video) as typeof layer.video : undefined,
            composition: layer.composition ? cloneUnknownRecord(layer.composition) : undefined,
            transition: layer.transition ? { ...layer.transition } : undefined,
            metadata: layer.metadata ? cloneUnknownRecord(layer.metadata) : undefined,
          })),
          composition: view.background.composition ? cloneUnknownRecord(view.background.composition) : undefined,
          metadata: view.background.metadata ? cloneUnknownRecord(view.background.metadata) : undefined,
        }
      : undefined,
    characters: view.characters.map(character => ({
      ...character,
      position: character.position ? { ...character.position } : undefined,
      metadata: character.metadata ? { ...character.metadata } : undefined,
    })),
    dialogue: cloneDialogueProjection(view.dialogue),
    choices: view.choices.map(choice => ({
      ...choice,
      metadata: choice.metadata ? { ...choice.metadata } : undefined,
    })),
    ui: {
      ...view.ui,
      host: view.ui.host
        ? cloneUiSceneHostProjection(view.ui.host)
        : undefined,
      overlays: view.ui.overlays
        ? (Object.fromEntries(
            Object.entries(view.ui.overlays).map(([overlayId, overlay]) => [
              overlayId,
              { ...overlay },
            ]),
          ) as QuaViewProjection['ui']['overlays'])
        : undefined,
    },
    flowControl: cloneFlowControlProjection(view.flowControl),
    effects: view.effects.map(effect => ({
      ...effect,
      options: effect.options ? cloneUnknownRecord(effect.options) : undefined,
    })),
    animations: (view.animations || []).map(animation => ({
      ...animation,
      bindings: animation.bindings ? { ...animation.bindings } : undefined,
      resolvedTracks: animation.resolvedTracks.map(track => ({
        ...track,
        keyframes: track.keyframes.map(keyframe => ({ ...keyframe })),
      })),
    })),
    plugins: cloneUnknownRecord(view.plugins || {}),
    renderer: view.renderer ? { ...view.renderer } : undefined,
  }
}

function cloneFlowControlProjection(flowControl: ViewFlowControlProjection): ViewFlowControlProjection {
  return createFlowControlProjection({
    ...flowControl,
    policy: flowControl.policy,
    defaultPolicy: flowControl.defaultPolicy,
    timings: flowControl.timings,
    lastAdvance: flowControl.lastAdvance ? { ...flowControl.lastAdvance } : undefined,
  })
}

function cloneUiSceneHostProjection(host: ViewUiSceneHostProjection): ViewUiSceneHostProjection {
  return {
    sceneId: host.sceneId,
    sceneActive: host.sceneActive,
    sources: [...host.sources],
    returnCheckpointId: host.returnCheckpointId,
    reason: host.reason,
  }
}

function cloneCheckpoint(checkpoint: EngineCheckpoint): EngineCheckpoint {
  return {
    ...checkpoint,
    point: cloneStoryPoint(checkpoint.point),
    metadata: checkpoint.metadata ? cloneUnknownRecord(checkpoint.metadata) : undefined,
  }
}

function cloneRollbackSnapshotSet(snapshotSet: RollbackSnapshotSet): RollbackSnapshotSet {
  return {
    ...snapshotSet,
    storeSnapshots: { ...snapshotSet.storeSnapshots },
  }
}

function getRollbackSnapshotSet(value: unknown): RollbackSnapshotSet | undefined {
  if (!value || typeof value !== 'object') {
    return undefined
  }
  const candidate = value as Partial<RollbackSnapshotSet>
  if (
    typeof candidate.id !== 'string'
    || typeof candidate.createdAt !== 'number'
    || !candidate.storeSnapshots
    || typeof candidate.storeSnapshots !== 'object'
  ) {
    return undefined
  }
  const storeSnapshots: Record<string, string> = {}
  for (const [storeName, snapshotId] of Object.entries(candidate.storeSnapshots)) {
    if (typeof snapshotId === 'string') {
      storeSnapshots[storeName] = snapshotId
    }
  }
  return {
    id: candidate.id,
    createdAt: candidate.createdAt,
    storeSnapshots,
  }
}

function cloneStoryPoint(point: StoryPoint): StoryPoint {
  return { ...point }
}

function createGameOverState(input: {
  options: EndGameOptions
  endedAt: number
  currentScene?: string
  currentStepId?: string
  storyPoint?: StoryPoint
  requiredRuntimePackages: string[]
}): EngineGameOverState {
  const metadata = input.options.metadata ? cloneUnknownRecord(input.options.metadata) : undefined
  return {
    endedAt: input.endedAt,
    ending: input.options.ending,
    title: input.options.title,
    message: input.options.message,
    reason: input.options.reason || 'completed',
    currentScene: input.currentScene,
    currentStepId: input.currentStepId,
    storyPoint: input.storyPoint ? cloneStoryPoint(input.storyPoint) : undefined,
    requiredRuntimePackages: input.requiredRuntimePackages.length > 0 ? [...input.requiredRuntimePackages] : undefined,
    metadata,
  }
}

function createGameOverPayload(state: EngineGameOverState): import('../events/events').GameOverPayload {
  return {
    ...state,
    storyPoint: state.storyPoint ? cloneUnknownRecord(state.storyPoint as unknown as Record<string, unknown>) : undefined,
    requiredRuntimePackages: state.requiredRuntimePackages ? [...state.requiredRuntimePackages] : undefined,
    metadata: state.metadata ? cloneUnknownRecord(state.metadata) : undefined,
  }
}

function cloneGameOverState(state: EngineGameOverState | undefined): EngineGameOverState | undefined {
  if (!state) {
    return undefined
  }
  return {
    ...state,
    storyPoint: state.storyPoint ? cloneStoryPoint(state.storyPoint) : undefined,
    requiredRuntimePackages: state.requiredRuntimePackages ? [...state.requiredRuntimePackages] : undefined,
    metadata: state.metadata ? cloneUnknownRecord(state.metadata) : undefined,
  }
}

function cloneStoryAssetRef(ref: StoryAssetRef): StoryAssetRef {
  return {
    ...ref,
    focalPoint: ref.focalPoint ? { ...ref.focalPoint } : undefined,
    metadata: ref.metadata ? cloneUnknownRecord(ref.metadata) : undefined,
  }
}

function createSceneTargetBasePoint(point: StoryPoint | undefined): Partial<StoryPoint> {
  if (!point) {
    return {}
  }
  const {
    entryId,
    labelId,
    lineId,
    nodeId,
    scriptModuleId,
    scriptModuleLocale,
    scriptModuleVersion,
    stepId,
    contentPackageId,
    ...base
  } = point
  void entryId
  void labelId
  void lineId
  void nodeId
  void scriptModuleId
  void scriptModuleLocale
  void scriptModuleVersion
  void stepId
  void contentPackageId
  return base
}

function createStoryPointReadKey(point: StoryPoint | undefined): string | undefined {
  if (!point?.stepId) {
    return undefined
  }

  const fields: Array<keyof StoryPoint> = [
    'storyId',
    'chapterId',
    'sceneId',
    'contentPackageId',
    'scriptModuleId',
    'laneId',
    'routeId',
    'timelineId',
    'protagonistId',
    'nodeId',
    'stepId',
    'lineId',
  ]
  return fields
    .map(field => `${field}:${String(point[field] ?? '')}`)
    .join('|')
}

function readableSaveNamePart(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined
  }
  const normalized = value.trim()
  if (!normalized || isInternalSaveNamePart(normalized)) {
    return undefined
  }
  return normalized
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[-_:/\\]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\b\w/g, char => char.toUpperCase())
}

function isInternalSaveNamePart(value: string): boolean {
  return value.startsWith('@quajs/')
    || value.includes('/ui-overlay-host')
    || value.includes(':ui-overlay-host')
    || /^slot-\d+$/i.test(value)
    || value === 'quicksave'
    || value === 'autosave'
}

function storyPointsHaveSameReadIdentity(left: StoryPoint, right: StoryPoint): boolean {
  return createStoryPointReadKey(left) === createStoryPointReadKey(right)
}

function storyPointMatches(point: StoryPoint, partial: StoryPoint): boolean {
  return Object.entries(partial).every(([key, value]) =>
    value === undefined || point[key as keyof StoryPoint] === value,
  )
}

function isStoryPoint(value: unknown): value is StoryPoint {
  return Boolean(value)
    && typeof value === 'object'
    && typeof (value as { stepId?: unknown }).stepId === 'string'
}

function isRollbackStoreSaveDataRecord(value: unknown): value is Record<string, RollbackStoreSaveData> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false
  }
  return Object.values(value as Record<string, unknown>).every((item) => {
    if (!item || typeof item !== 'object') {
      return false
    }
    return 'state' in item && Array.isArray((item as { snapshots?: unknown }).snapshots)
  })
}

function normalizeChoiceMetadata(choice: ChoiceIntent): Record<string, unknown> | undefined {
  const next = choice.metadata ? cloneUnknownRecord(choice.metadata) : {}
  if (choice.target) {
    next.jumpTarget = cloneUnknownValue(choice.target)
  }
  if (choice.presentation) {
    next.presentation = cloneUnknownValue(choice.presentation)
  }
  if (choice.unavailable) {
    next.unavailable = cloneUnknownValue(choice.unavailable)
  }
  const requiredRuntimePackages = mergeRequiredRuntimePackages(
    getMetadataRequiredRuntimePackages(next),
    choice.target?.requiredRuntimePackages as string[] | undefined,
  )
  if (requiredRuntimePackages.length > 0) {
    next.requiredRuntimePackages = requiredRuntimePackages
  }
  return Object.keys(next).length > 0 ? next : undefined
}

function tagChoicePresentationWithRuntimePackage(presentation: ChoicePresentation, packageId: string): ChoicePresentation {
  return {
    ...presentation,
    thumbnail: presentation.thumbnail ? tagStoryAssetRefWithRuntimePackage(presentation.thumbnail, packageId) : undefined,
    background: presentation.background ? tagStoryAssetRefWithRuntimePackage(presentation.background, packageId) : undefined,
    image: presentation.image ? tagStoryAssetRefWithRuntimePackage(presentation.image, packageId) : undefined,
  }
}

function tagDialogueTypewriterSoundWithRuntimePackage(
  sound: NonNullable<DialogueTypewriterProjection['sound']>,
  packageId: string,
): NonNullable<DialogueTypewriterProjection['sound']> {
  if (sound.contentPackageId || getRecordRuntimePackages(sound.metadata).length > 0) {
    return {
      ...sound,
      metadata: sound.metadata ? cloneUnknownRecord(sound.metadata) : undefined,
    }
  }
  return {
    ...sound,
    contentPackageId: packageId,
    metadata: sound.metadata ? cloneUnknownRecord(sound.metadata) : undefined,
  }
}

function tagDialogueAvatarWithRuntimePackage(
  avatar: NonNullable<DialogueIntent['avatar']>,
  packageId: string,
): NonNullable<DialogueIntent['avatar']> {
  if (avatar.runtimePackageId || getRecordRuntimePackages(avatar.metadata).length > 0) {
    return {
      ...avatar,
      metadata: avatar.metadata ? cloneUnknownRecord(avatar.metadata) : undefined,
    }
  }
  return {
    ...avatar,
    runtimePackageId: packageId,
    metadata: avatar.metadata ? cloneUnknownRecord(avatar.metadata) : undefined,
  }
}

function tagStoryAssetRefWithRuntimePackage(ref: StoryAssetRef, packageId: string): StoryAssetRef {
  return ref.runtimePackageId
    ? cloneStoryAssetRef(ref)
    : {
        ...cloneStoryAssetRef(ref),
        runtimePackageId: packageId,
      }
}

function getChoiceMetadataTarget(metadata: Readonly<Record<string, unknown>> | undefined): ChoiceTarget | undefined {
  const target = metadata?.jumpTarget
  return isChoiceTarget(target) ? target : undefined
}

function getAssetRuntimePackageId(asset: { runtimePackageId?: string, bundleName?: string }): string | undefined {
  return asset.runtimePackageId || (asset.bundleName?.startsWith('runtime.') ? asset.bundleName : undefined)
}

function recordRemovableByRuntimePackage(value: unknown, packageId: string): boolean {
  if (recordOwnedByPackage(value, packageId)) {
    return true
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false
  }
  const record = value as Record<string, unknown>
  return recordRequiresPackage(record, packageId)
    && recordHasNoPackageIndependentCollections(record)
}

function shouldTagPluginProjectionWithRuntimePackage(value: unknown): value is Readonly<Record<string, unknown>> {
  return Boolean(value)
    && typeof value === 'object'
    && !Array.isArray(value)
    && collectRuntimePackagesFromUnknown(value).length === 0
}

function createRuntimePackageEngineFacade(engine: QuaEngine, packageId: string, journal?: RuntimeStateJournal): QuaEngineInterface {
  const scopedTimers = engine.createScopedPackageTimers(packageId)
  const scopedPipeline = engine.createScopedPackagePipeline(packageId)
  const assertSaveAllowed = () => {
    const limits = engine.getPackageTrustGrant(packageId)?.sideEffectLimits
    if (limits?.allowSaveMutations === false) {
      throw new Error(`Runtime package "${packageId}" is not permitted to mutate save slots.`)
    }
  }
  const assertDisableAllowed = () => {
    const limits = engine.getPackageTrustGrant(packageId)?.sideEffectLimits
    if (limits?.allowDisableTargets === false) {
      throw new Error(`Runtime package "${packageId}" is not permitted to disable or enable runtime targets.`)
    }
  }
  const assertOverlayLimit = (elementId: string) => {
    const maxOverlays = engine.getPackageTrustGrant(packageId)?.sideEffectLimits.maxActiveOverlays
    if (typeof maxOverlays !== 'number') {
      return
    }
    const overlays = engine.getViewState().ui.overlays || {}
    if (elementId in overlays) {
      return
    }
    const ownedCount = Object.values(overlays).filter(cfg =>
      cfg && typeof cfg === 'object' && (cfg as Record<string, unknown>).contentPackageId === packageId,
    ).length
    if (ownedCount >= maxOverlays) {
      throw new Error(`Runtime package "${packageId}" exceeded maxActiveOverlays limit (${maxOverlays}).`)
    }
  }

  const facade = new Proxy(engine as unknown as QuaEngineInterface, {
    get(target, property, receiver) {
      if (property === 'getCurrentRuntimePackageId' || property === 'getCallingPackageId') {
        return () => packageId
      }
      if (property === 'getRuntimePackageEngine') {
        return () => facade
      }
      // Engine methods called through this facade write to `this.store`. `getStore()` still
      // returns the real store because plugins use it as an identity key.
      if (property === 'store' && journal) {
        return journal.store
      }
      if (property === 'getStore' && journal) {
        return () => engine.getStore()
      }
      if (property === 'timers') {
        return scopedTimers
      }
      if (property === 'getPipeline') {
        return () => scopedPipeline
      }
      if (property === 'defineScope') {
        return (scopeId: string, options: DefineScopeOptions<any>) => engine.defineScope.call(receiver, scopeId, options, packageId)
      }
      if (property === 'getScopeState') {
        return (scopeId: string) => engine.getScopeState(scopeId, packageId)
      }
      if (property === 'getScopeValue') {
        return (scopeId: string, path: string) => engine.getScopeValue(scopeId, path, packageId)
      }
      if (property === 'setScopeState') {
        return (scopeId: string, next: any) => engine.setScopeState.call(receiver, scopeId, next, packageId)
      }
      if (property === 'patchScopeState') {
        return (scopeId: string, patch: any) => engine.patchScopeState.call(receiver, scopeId, patch, packageId)
      }
      if (property === 'appendScopeEntry') {
        return (scopeId: string, field: string, item: any) => engine.appendScopeEntry.call(receiver, scopeId, field, item, packageId)
      }
      if (property === 'onScopeChange') {
        return (scopeId: string, listener: any) => engine.onScopeChange(scopeId, listener, packageId)
      }
      if (property === 'requestHostAction') {
        return (action: string, payload?: unknown) => engine.requestHostAction(action, payload, packageId)
      }
      if (property === 'registerPackageApi') {
        return (targetPackageId: string, apiName: string, handler: PackageApiHandler) => {
          if (targetPackageId !== packageId) {
            throw new Error(`Runtime package "${packageId}" cannot register API "${apiName}" under another package id "${targetPackageId}".`)
          }
          return engine.registerPackageApi(packageId, apiName, handler)
        }
      }
      if (property === 'saveToSlot' || property === 'quickSave' || property === 'autoSave' || property === 'deleteSaveSlot') {
        return (...args: unknown[]) => {
          assertSaveAllowed()
          return (Reflect.get(target, property, receiver) as (...a: unknown[]) => unknown).apply(receiver, args)
        }
      }
      if (property === 'disableRuntimeTarget' || property === 'enableRuntimeTarget') {
        return (...args: unknown[]) => {
          assertDisableAllowed()
          return (Reflect.get(target, property, receiver) as (...a: unknown[]) => unknown).apply(receiver, args)
        }
      }
      if (property === 'showUI') {
        return async (elementId: string, config?: Record<string, unknown>) => {
          assertOverlayLimit(elementId)
          const tagged = mergeRuntimePackageMetadata(config, packageId)
          return await engine.showUI.call(receiver, elementId, tagged)
        }
      }
      if (property === 'updateUI') {
        return async (elementId: string, config: Record<string, unknown>) => {
          assertOverlayLimit(elementId)
          const tagged = mergeRuntimePackageMetadata(config, packageId)
          return await engine.updateUI.call(receiver, elementId, tagged)
        }
      }
      const value = Reflect.get(target, property, receiver)
      return typeof value === 'function' ? value.bind(receiver) : value
    },
  })
  return facade
}

function collectCheckpointIdsFromUnknown(value: unknown, output: Set<string>, seen = new Set<object>()): void {
  if (!value || typeof value !== 'object') {
    return
  }
  if (seen.has(value)) {
    return
  }
  seen.add(value)

  if (Array.isArray(value)) {
    for (const item of value) {
      collectCheckpointIdsFromUnknown(item, output, seen)
    }
    return
  }

  const record = value as Record<string, unknown>
  if (typeof record.checkpointId === 'string') {
    output.add(record.checkpointId)
  }
  for (const item of Object.values(record)) {
    collectCheckpointIdsFromUnknown(item, output, seen)
  }
}

function collectRuntimePackagesFromActiveView(view: QuaViewProjection): string[] {
  return mergeRequiredRuntimePackages(
    collectRuntimePackagesFromUnknown(view.background),
    collectRuntimePackagesFromUnknown(view.characters),
    collectRuntimePackagesFromUnknown(view.dialogue),
    collectRuntimePackagesFromUnknown(view.choices),
    collectRuntimePackagesFromUnknown(view.ui),
    collectRuntimePackagesFromUnknown(view.effects),
    collectRuntimePackagesFromUnknown(view.animations),
    collectRuntimePackagesFromPluginProjectionRoots(view.plugins),
  )
}

function collectRuntimePackagesFromPluginProjectionRoots(plugins: QuaViewProjection['plugins']): string[] {
  return mergeRequiredRuntimePackages(
    ...Object.values(plugins || {}).map(projection => getRecordRuntimePackages(projection)),
  )
}

function createCheckpointMetadata(
  metadata: Record<string, unknown> | undefined,
  pointPackages: readonly string[],
): Record<string, unknown> | undefined {
  const next = metadata ? cloneUnknownRecord(metadata) : {}
  const requiredRuntimePackages = mergeRequiredRuntimePackages(
    getMetadataRequiredRuntimePackages(metadata),
    pointPackages,
  )
  if (requiredRuntimePackages.length > 0) {
    next.requiredRuntimePackages = requiredRuntimePackages
  }
  return Object.keys(next).length > 0 ? next : undefined
}

function cloneRuntimeLocalePack(
  localePack: RuntimePackageStateRecord['localePack'] | undefined,
): RuntimePackageStateRecord['localePack'] | undefined {
  return localePack
    ? {
        ...localePack,
        targets: localePack.targets.map(target => ({ ...target })),
        resourceTypes: [...localePack.resourceTypes],
        fallbackLocales: localePack.fallbackLocales ? [...localePack.fallbackLocales] : undefined,
      }
    : undefined
}

function createSerializableErrorSummary(error: unknown): Record<string, unknown> {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      stack: error.stack,
    }
  }
  return {
    message: typeof error === 'string' ? error : String(error),
  }
}

function combineWithDestroySignal(
  baseSignal: AbortSignal | undefined,
  destroySignal: AbortSignal,
): { signal: AbortSignal, cleanup: () => void } {
  if (!baseSignal) {
    return { signal: destroySignal, cleanup: () => {} }
  }
  const combined = new AbortController()
  const onAbort = () => combined.abort()
  if (baseSignal.aborted || destroySignal.aborted) {
    combined.abort()
    return { signal: combined.signal, cleanup: () => {} }
  }
  baseSignal.addEventListener('abort', onAbort, { once: true })
  destroySignal.addEventListener('abort', onAbort, { once: true })
  return {
    signal: combined.signal,
    cleanup: () => {
      baseSignal.removeEventListener('abort', onAbort)
      destroySignal.removeEventListener('abort', onAbort)
    },
  }
}
