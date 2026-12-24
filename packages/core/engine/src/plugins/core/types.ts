import type { QuaAssets } from '@quajs/assets'
import type { Pipeline } from '@quajs/pipeline'
import type { QuaStore } from '@quajs/store'
import type {
  DisabledTargetRecord,
  EngineCheckpoint,
  JumpContext,
  LoadLifecycleContext,
  LoadResolution,
  QuaEngineInterface,
  RollbackContext,
  RollbackResolution,
  RollbackResolveContext,
  RuntimePackageContext,
  RuntimePackageFaultRecord,
  RuntimePackageStoreMigrationManifest,
  SaveLifecycleContext,
  SaveResolution,
  StoryPoint,
} from '../../core/types'
import type { PluginAPIRegistration } from './registry'
import { getPluginRegistry } from './registry'

/**
 * Plugin interaction interface for accessing other plugins
 */
export interface PluginContext {
  /**
   * Get a plugin instance by name
   */
  getPlugin: <T extends EnginePlugin = EnginePlugin>(name: string) => T | undefined

  /**
   * Get a plugin instance by ID
   */
  getPluginById: <T extends EnginePlugin = EnginePlugin>(id: string) => T | undefined

  /**
   * Get all registered plugins
   */
  getAllPlugins: () => Map<string, EnginePlugin>

  /**
   * Check if a plugin is registered
   */
  hasPlugin: (name: string) => boolean
}

/**
 * Context object passed to engine plugins
 */
export interface EngineContext {
  engine: QuaEngineInterface
  store: QuaStore
  assets: QuaAssets
  pipeline: Pipeline
  stepId?: string
  point?: StoryPoint
  checkpoint?: EngineCheckpoint
  jump?: JumpContext
  rollback?: RollbackContext
  runtimePackage?: RuntimePackageContext
  runtimeMigration?: RuntimePackageStoreMigrationManifest
  plugins: PluginContext
}

/**
 * Base interface for all engine plugins
 */
export interface EnginePlugin {
  readonly name: string
  readonly id?: string
  readonly version?: string
  readonly description?: string

  /**
   * Initialize the plugin with the engine context
   */
  init: (ctx: EngineContext) => void | Promise<void>

  /**
   * Called when a game step is executed
   * This is where most logic plugins will do their work
   */
  onStep?: (ctx: EngineContext) => void | Promise<void>

  onStepStart?: (ctx: EngineContext) => void | Promise<void>

  onStepComplete?: (ctx: EngineContext) => void | Promise<void>

  onBeforeCheckpoint?: (ctx: EngineContext) => void | Promise<void>

  onAfterCheckpoint?: (ctx: EngineContext) => void | Promise<void>

  onBeforeJump?: (ctx: EngineContext) => void | Promise<void>

  onAfterJump?: (ctx: EngineContext) => void | Promise<void>

  onBeforeRollback?: (ctx: EngineContext) => void | Promise<void>

  onAfterRollback?: (ctx: EngineContext) => void | Promise<void>

  onResolveRollback?: (ctx: RollbackResolveContext) => RollbackResolution | void | Promise<RollbackResolution | void>

  onBeforeSave?: (ctx: SaveLifecycleContext) => SaveResolution | void | Promise<SaveResolution | void>

  onAfterSave?: (ctx: SaveLifecycleContext) => void | Promise<void>

  onBeforeLoad?: (ctx: LoadLifecycleContext) => LoadResolution | void | Promise<LoadResolution | void>

  onAfterLoad?: (ctx: LoadLifecycleContext) => void | Promise<void>

  onRuntimePackageActivate?: (ctx: EngineContext) => void | Promise<void>

  /**
   * The package stops running: it was disabled or quarantined, goes dormant, gives way to an
   * upgrade, unloads, or failed to activate (`ctx.runtimePackage.reason`). Release what its code
   * drives and registers, such as audio, animations and callbacks. It can activate again later,
   * so keep player history and profile data.
   */
  onRuntimePackageDeactivate?: (ctx: EngineContext) => void | Promise<void>

  /** The package leaves the game. Runs after `onRuntimePackageDeactivate`; remove the content it added. */
  onRuntimePackageUnload?: (ctx: EngineContext) => void | Promise<void>

  onRuntimePackageMigrate?: (ctx: EngineContext) => void | Promise<void>

  onRuntimePackageDisable?: (record: DisabledTargetRecord) => void | Promise<void>

  onRuntimePackageEnable?: (target: { targetKind: DisabledTargetRecord['targetKind'], targetId: string }) => void | Promise<void>

  onRuntimePackageFault?: (fault: RuntimePackageFaultRecord) => void | Promise<void>

  /**
   * Called when the engine is destroyed
   */
  destroy?: () => void | Promise<void>

  /**
   * Register plugin APIs and decorators (optional)
   * Called during plugin registration to publish API metadata and decorators.
   * JS code should call initialized plugin instance methods through engine/plugin context.
   */
  registerAPIs?: () => PluginAPIRegistration | Promise<PluginAPIRegistration>
}

/**
 * Plugin constructor options
 */
export type PluginConstructorOptions = Record<string, unknown>

/**
 * Plugin class constructor
 */
export interface PluginConstructor {
  new(options?: PluginConstructorOptions): EnginePlugin
}

/**
 * Base class for engine plugins - minimal and clean
 * Developers have full control over state management and communication
 */
export abstract class BaseEnginePlugin implements EnginePlugin {
  abstract readonly name: string
  readonly id?: string
  readonly version?: string
  readonly description?: string

  protected ctx?: EngineContext
  private _apiRegistered = false

  constructor(protected options: PluginConstructorOptions = {}) { }

  /**
   * Initialize the plugin
   * Stores the context and calls the setup method
   */
  async init(ctx: EngineContext): Promise<void> {
    this.ctx = ctx

    // Register APIs if not already done and plugin provides them
    if (!this._apiRegistered && this.registerAPIs) {
      const registration = await this.registerAPIs()
      getPluginRegistry().registerPlugin(registration)
      this._apiRegistered = true
    }

    await this.setup?.(ctx)
  }

  /**
   * Setup method to be implemented by subclasses
   * Called during initialization
   */
  protected setup?(ctx: EngineContext): void | Promise<void>

  /**
   * Called when a game step is executed
   */
  async onStep?(ctx: EngineContext): Promise<void>

  async onStepStart?(ctx: EngineContext): Promise<void>

  async onStepComplete?(ctx: EngineContext): Promise<void>

  async onBeforeCheckpoint?(ctx: EngineContext): Promise<void>

  async onAfterCheckpoint?(ctx: EngineContext): Promise<void>

  async onBeforeJump?(ctx: EngineContext): Promise<void>

  async onAfterJump?(ctx: EngineContext): Promise<void>

  async onBeforeRollback?(ctx: EngineContext): Promise<void>

  async onAfterRollback?(ctx: EngineContext): Promise<void>

  onResolveRollback?(ctx: RollbackResolveContext): RollbackResolution | void | Promise<RollbackResolution | void>

  onBeforeSave?(ctx: SaveLifecycleContext): SaveResolution | void | Promise<SaveResolution | void>

  onAfterSave?(ctx: SaveLifecycleContext): void | Promise<void>

  onBeforeLoad?(ctx: LoadLifecycleContext): LoadResolution | void | Promise<LoadResolution | void>

  onAfterLoad?(ctx: LoadLifecycleContext): void | Promise<void>

  async onRuntimePackageActivate?(ctx: EngineContext): Promise<void>

  async onRuntimePackageDeactivate?(ctx: EngineContext): Promise<void>

  async onRuntimePackageUnload?(ctx: EngineContext): Promise<void>

  async onRuntimePackageMigrate?(ctx: EngineContext): Promise<void>

  onRuntimePackageDisable?(record: DisabledTargetRecord): void | Promise<void>

  onRuntimePackageEnable?(target: { targetKind: DisabledTargetRecord['targetKind'], targetId: string }): void | Promise<void>

  onRuntimePackageFault?(fault: RuntimePackageFaultRecord): void | Promise<void>

  /**
   * Register plugin APIs and decorators (optional)
   * Override this method to provide custom APIs and QuaScript decorators
   * JS code should call initialized plugin instance methods through engine/plugin context.
   */
  registerAPIs?(): PluginAPIRegistration | Promise<PluginAPIRegistration>

  /**
   * Cleanup method to be implemented by subclasses
   */
  async destroy?(): Promise<void> {
    // Unregister APIs when plugin is destroyed
    if (this._apiRegistered) {
      getPluginRegistry().unregisterPlugin(this.name)
      this._apiRegistered = false
    }
    this.ctx = undefined
  }

  /**
   * Get the initialized engine instance for developer-facing plugin methods.
   */
  protected getEngine(): QuaEngineInterface {
    if (!this.ctx) {
      throw new Error(`Plugin ${this.name} not initialized`)
    }
    return this.ctx.engine
  }

  // No predefined state management or communication helpers
  // Developers access ctx.store, ctx.pipeline, ctx.assets directly for maximum flexibility
  // Full freedom to implement their own patterns and abstractions
}
