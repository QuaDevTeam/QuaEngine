import type {
  DynamicBundleRecord,
  RuntimePackageContentMode,
  RuntimePackageManifest,
  RuntimePackagePluginManifest,
  RuntimePackageSceneManifest,
  RuntimePackageScriptVariantManifest,
  RuntimePackageStoreMigrationManifest,
  RuntimePackageUiSurfaceManifest,
} from '@quajs/assets'
import type { QuaSerializedState } from '@quajs/store'
import type { QuaEngine } from '../core/engine'
import type {
  ChoiceTarget,
  DisabledTargetRecord,
  EnsureLocalePacksOptions,
  EvictDormantPackagesOptions,
  GameStep,
  QuaEngineInterface,
  RollbackEntry,
  RuntimeLoadedPluginModule,
  RuntimeLoadedSceneModule,
  RuntimeLoadedScriptModule,
  RuntimeLoadedUiSurfaceModule,
  RuntimeModuleLoader,
  RuntimePackageExecutionMode,
  RuntimePackageFaultRecord,
  RuntimePackageLoadOptions,
  RuntimePackageRegistry,
  RuntimePackageRegistryEntry,
  RuntimePackageSideEffectLimits,
  RuntimePackageStateRecord,
  RuntimePackageUnloadOptions,
  RuntimePackageUpgradeOptions,
  RuntimeScriptModuleRecord,
  RuntimeScriptModuleRunFromOptions,
  RuntimeScriptModuleRunOptions,
  RuntimeStoreMigrationHandler,
  RuntimeTrustPolicy,
  RuntimeTrustVerificationResult,
  Scene,
  SceneFactory,
  StoryTargetResolveContext,
} from '../core/types'
import type { EnginePlugin } from '../plugins/core/types'
import {
  createLocaleFallbackChain,
  detectAdditiveAssetCollisions,
  evaluateCompatibility,
  normalizeLocale,
} from '@quajs/assets'
import { resolveGameStepsAsync } from '../core/script'

export interface RuntimeTrustGrant {
  keyId?: string
  trustLevel: 'trusted' | 'sandboxed'
  executionMode: RuntimePackageExecutionMode
  contentPolicy: RuntimePackageContentMode
  writableExternalScopes: readonly string[]
  sideEffectLimits: RuntimePackageSideEffectLimits
}

interface LoadedRuntimePackage {
  bundle: DynamicBundleRecord
  manifest: RuntimePackageManifest
  state: RuntimePackageStateRecord
  trustGrant: RuntimeTrustGrant
  activatedEnginePluginNames: string[]
  sceneDisposers: Array<() => void>
  uiSurfacesActivated: boolean
}

interface ActivationRollbackState {
  serializedState: QuaSerializedState
  runtimeState: RuntimePackageStateRecord
  activatedEnginePluginCount: number
  sceneDisposerCount: number
}

interface ResolvedScriptVariant {
  locale: string
  record: RuntimeScriptModuleRecord
  packageId: string
}

type RuntimeStoryGraphDelta = NonNullable<RuntimePackageManifest['storyGraphDeltas']>[number]

interface StoryGraphRuntimePlugin extends EnginePlugin {
  registerDelta: (
    delta: RuntimeStoryGraphDelta,
    options?: { packageId?: string, contentPolicy?: RuntimePackageContentMode },
  ) => Promise<void>
  clearRuntimePackage: (packageId: string) => Promise<void>
}

interface UiSurfaceRuntimePlugin extends EnginePlugin {
  activatePackageSurfaces: (
    packageId: string,
    surfaces: readonly RuntimePackageUiSurfaceManifest[],
    loader: (surface: RuntimePackageUiSurfaceManifest) => Promise<RuntimeLoadedUiSurfaceModule>,
    options?: { bundleName?: string, contentPolicy?: RuntimePackageContentMode },
  ) => Promise<void>
  deactivatePackageSurfaces?: (packageId: string) => Promise<void>
  syncWithProjectionState?: () => Promise<void>
  clearRuntimePackage: (packageId: string) => Promise<void>
  onTargetDisabled?: (record: DisabledTargetRecord) => Promise<void>
  onTargetEnabled?: (target: { targetKind: DisabledTargetRecord['targetKind'], targetId: string }) => Promise<void>
}

type RuntimePackageScopedEngine = QuaEngineInterface & Pick<QuaEngine, | 'useRuntimePlugin'
  | 'notifyRuntimePackageActivate'
  | 'notifyRuntimePackageUnload'
  | 'notifyRuntimePackageMigrate'
  | 'clearRuntimePackageViewState'>

export class RuntimeContentManager {
  private readonly packages = new Map<string, LoadedRuntimePackage>()
  private readonly scripts = new Map<string, RuntimeScriptModuleRecord>()
  private readonly loadedScriptModules = new Map<string, RuntimeLoadedScriptModule>()
  private readonly activations = new Map<string, Promise<RuntimePackageStateRecord>>()
  private readonly pluginOwners = new Map<string, string>()
  private readonly sceneOwners = new Map<string, string>()
  private readonly inFlightEnsures = new Map<string, Promise<void>>()

  constructor(
    private readonly engine: QuaEngine,
    private readonly loader?: RuntimeModuleLoader,
    private readonly trustPolicy: RuntimeTrustPolicy = {},
    private readonly registry?: RuntimePackageRegistry,
  ) {}

  async loadRuntimePackage(
    source: string | Uint8Array,
    options: RuntimePackageLoadOptions = {},
  ): Promise<RuntimePackageStateRecord> {
    return await this.loadPackageSource(source, options.bundleName, options)
  }

  async loadRuntimePackageFromBytes(bytes: Uint8Array, sourceName: string, options: RuntimePackageLoadOptions = {}) {
    return await this.loadPackageSource(bytes, sourceName, options)
  }

  private async loadPackageSource(
    source: string | Uint8Array,
    sourceName: string | undefined,
    options: RuntimePackageLoadOptions,
    expectedId?: string,
    resolvedUpgrade = false,
  ): Promise<RuntimePackageStateRecord> {
    return await this.withVerifiedBundle(source, sourceName, options, expectedId, false, (bundle, grant, release) =>
      this.finalizeLoadedBundle(bundle, options, grant, resolvedUpgrade, release))
  }

  private readonly pendingMounts = new Set<string>()

  private async withVerifiedBundle(
    source: string | Uint8Array,
    sourceName: string | undefined,
    options: RuntimePackageLoadOptions,
    expectedId: string | undefined,
    upgrading: boolean,
    apply: (bundle: DynamicBundleRecord, grant: RuntimeTrustGrant, release: () => void) => Promise<RuntimePackageStateRecord>,
  ): Promise<RuntimePackageStateRecord> {
    const assets = this.engine.getAssets()
    let grant: RuntimeTrustGrant | undefined
    let locks: string[] = []
    const release = () => {
      for (const key of locks) this.pendingMounts.delete(key)
      locks = []
    }
    const beforeMount = async (bundle: DynamicBundleRecord) => {
      const manifest = bundle.manifest.runtimePackage!
      if (expectedId && expectedId !== manifest.id)
        throw new Error(`Runtime package loader resolved "${expectedId}" to package "${manifest.id}".`)
      const keys = [`id:${manifest.id}`, `bundle:${bundle.bundleName}`]
      if (keys.some(key => this.pendingMounts.has(key)))
        throw new Error(`Runtime package "${manifest.id}" is already being mounted.`)
      locks = keys
      for (const key of keys) this.pendingMounts.add(key)
      const existing = this.packages.get(manifest.id)
      if (!upgrading && existing && existing.state.state !== 'unloaded')
        throw new Error(`Runtime package "${manifest.id}" is already ${existing.state.state}. Unload it or call upgradeRuntimePackage() instead.`)
      grant = await this.verifyPackage(bundle, manifest)
      if (upgrading)
        this.assertCompatibleRuntimePackage(bundle, manifest)
      const mounted = await assets.getMountedBundles()
      if (mounted.some(item => (item.logicalName || item.name) === bundle.bundleName && item.manifest.runtimePackage?.id !== manifest.id))
        throw new Error(`Bundle name "${bundle.bundleName}" is owned by another package.`)
      if (grant.contentPolicy === 'additive') {
        const collisions = detectAdditiveAssetCollisions(bundle.manifest, mounted)
        if (collisions.length)
          throw new Error(`Additive runtime package "${manifest.id}" cannot overwrite existing assets: ${collisions.map(c => `${c.type}/${c.name}`).join(', ')}`)
      }
    }
    const mountOptions = { bundleName: options.bundleName, priority: options.priority, appVersion: this.engine.getAppVersion(), allowIncompatible: true, beforeMount }
    try {
      const bundle = typeof source === 'string'
        ? await assets.loadDynamicBundle(source, mountOptions)
        : await assets.loadDynamicBundleFromBytes(source, sourceName || 'runtime.qpk', mountOptions)
      if (!grant)
        throw new Error('Runtime package was not verified before mounting.')
      return await apply(bundle, grant, release)
    }
    finally {
      release()
    }
  }

  private async finalizeLoadedBundle(
    bundle: DynamicBundleRecord,
    options: RuntimePackageLoadOptions,
    trustGrant: RuntimeTrustGrant,
    resolvedUpgrade: boolean,
    release: () => void,
  ): Promise<RuntimePackageStateRecord> {
    const manifest = bundle.manifest.runtimePackage!
    const compat = this.evaluateRuntimePackageCompatibility(bundle, manifest)
    if (!compat.compatible) {
      if (!resolvedUpgrade && compat.upgradeCandidate && this.registry?.resolvePackageUpgrade) {
        const snapshot = await this.readBundleSourceSnapshot(bundle, manifest).catch(() => undefined)
        let resolution
        try {
          resolution = await this.registry.resolvePackageUpgrade(manifest.id, {
            engine: this.engine,
            assets: this.engine.getAssets(),
            packageId: manifest.id,
            currentVersion: manifest.version,
            manifest,
            incompatibilityReasons: compat.failures.map(f => f.message),
            sourceSnapshot: snapshot,
          })
        }
        catch (error) {
          await this.engine.getAssets().unloadDynamicBundle(bundle.bundleVersionKey || bundle.bundleName)
          throw error
        }
        if (resolution) {
          const next = normalizeUpgradeResolution(resolution)
          await this.engine.getAssets().unloadDynamicBundle(bundle.bundleVersionKey || bundle.bundleName)
          release()
          return await this.loadPackageSource(next.source, next.options?.bundleName, {
            ...options,
            ...next.options,
            suspendIfIncompatible: false,
          }, manifest.id, true)
        }
      }

      if (options.suspendIfIncompatible) {
        const reasons = compat.failures.map(f => f.message)
        const state: RuntimePackageStateRecord = {
          ...createPackageState(bundle, manifest, 'incompatible-suspended', trustGrant),
          incompatibilityReasons: reasons,
        }
        const suspendedRecord: LoadedRuntimePackage = {
          bundle,
          manifest,
          state,
          trustGrant,
          activatedEnginePluginNames: [],
          sceneDisposers: [],
          uiSurfacesActivated: false,
        }
        this.packages.set(manifest.id, suspendedRecord)
        this.engine.getStore().commit('upsertRuntimePackage', state)
        await this.engine.emitRuntimePackageUpgradeRequired({
          packageId: manifest.id,
          currentVersion: manifest.version,
          appVersion: this.engine.getAppVersion(),
          reasons,
          hasSourceSnapshot: Boolean(manifest.sourceSnapshotAssetName),
          suspended: true,
          timestamp: Date.now(),
        })
        return { ...state }
      }

      await this.engine.getAssets().unloadDynamicBundle(bundle.bundleVersionKey || bundle.bundleName)
      throw new Error(compat.failures.map(f => f.message).join(' '))
    }

    try {
      if (manifest.localePack) {
        await this.ensureRuntimePackages(manifest.dependencies || [])
      }
    }
    catch (error) {
      await this.engine.getAssets().unloadDynamicBundle(bundle.bundleVersionKey || bundle.bundleName).catch(() => {})
      throw error
    }
    try {
      this.assertPackageScriptIdsAvailable(manifest)
    }
    catch (error) {
      await this.engine.getAssets().unloadDynamicBundle(bundle.bundleVersionKey || bundle.bundleName).catch(() => {})
      throw error
    }

    const activationMode = options.activationMode ?? manifest.activationMode ?? 'eager'
    const shouldStayDormant = options.activate === false || (options.activate === undefined && activationMode === 'on-demand')
    const initialState: RuntimePackageStateRecord['state'] = shouldStayDormant && activationMode === 'on-demand'
      ? 'dormant'
      : 'loaded'

    let record: LoadedRuntimePackage | undefined
    try {
      this.validatePackageScriptsCanRegister(manifest)
      const state = createPackageState(bundle, manifest, initialState, trustGrant)
      record = {
        bundle,
        manifest,
        state,
        trustGrant,
        activatedEnginePluginNames: [],
        sceneDisposers: [],
        uiSurfacesActivated: false,
      }
      this.registerPackageScripts(bundle, manifest)
      this.packages.set(manifest.id, record)
      this.engine.getStore().commit('upsertRuntimePackage', state)
    }
    catch (error) {
      this.rollbackLoadedPackageRegistration(manifest.id, record, bundle)
      await this.engine.getAssets().unloadDynamicBundle(bundle.bundleVersionKey || bundle.bundleName).catch(() => {})
      throw error
    }

    if (!shouldStayDormant) {
      try {
        return await this.activateRuntimePackage(manifest.id)
      }
      catch (error) {
        await this.unloadRuntimePackage(manifest.id, { force: true }).catch(() => {})
        throw error
      }
    }
    return { ...record.state }
  }

  async activateRuntimePackage(packageId: string): Promise<RuntimePackageStateRecord> {
    const record = this.requirePackage(packageId)
    if (record.state.state === 'active') {
      record.state = { ...record.state, lastAccessedAt: Date.now() }
      return { ...record.state }
    }
    if (record.state.state === 'incompatible-suspended') {
      return { ...record.state }
    }
    if (this.engine.isRuntimeTargetDisabled('package', packageId)) {
      record.state = { ...record.state, state: 'disabled' }
      this.engine.getStore().commit('upsertRuntimePackage', record.state)
      return { ...record.state }
    }

    this.assertCompatibleRuntimePackage(record.bundle, record.manifest)
    const active = this.activations.get(packageId)
    if (active)
      return await active
    this.assertNoDependencyCycle(packageId)
    const task = this.activateRecord(record)
    this.activations.set(packageId, task)
    try {
      return await task
    }
    finally { this.activations.delete(packageId) }
  }

  private assertNoDependencyCycle(packageId: string): void {
    const visiting = new Set<string>()
    const visited = new Set<string>()
    const visit = (id: string) => {
      if (visiting.has(id))
        throw new Error(`Runtime package dependency cycle detected while activating "${id}".`)
      const record = this.packages.get(id)
      if (visited.has(id) || !record || record.state.state === 'unloaded')
        return
      visiting.add(id)
      for (const dep of record.manifest.dependencies || []) visit(dep)
      visiting.delete(id)
      visited.add(id)
    }
    visit(packageId)
  }

  private async activateRecord(record: LoadedRuntimePackage): Promise<RuntimePackageStateRecord> {
    const packageId = record.manifest.id
    let rollback: ActivationRollbackState | undefined
    try {
      await this.ensureRuntimePackages(record.manifest.dependencies || [])
      rollback = this.createActivationRollbackState(record)

      await this.engine.withRuntimePackageContext(packageId, async (engine) => {
        const scopedEngine = engine as RuntimePackageScopedEngine
        await this.activateEnginePlugins(record, scopedEngine)
        await this.activateSceneFactories(record, scopedEngine)
        await this.activateUiSurfaces(record)
        await this.applyStoryGraphDeltas(record, engine)
        await this.applyStoreMigrations(record, engine)
        await this.applyPackageEnableDisableDirectives(record, engine)
      })

      const now = Date.now()
      record.state = {
        ...record.state,
        state: 'active',
        activatedAt: now,
        lastAccessedAt: now,
      }
      this.engine.getStore().commit('upsertRuntimePackage', record.state)
      await this.engine.withRuntimePackageContext(packageId, async (engine) => {
        await (engine as RuntimePackageScopedEngine).notifyRuntimePackageActivate(record.manifest, record.bundle.bundleName)
      })
      await this.engine.emitRuntimePackageRendererPlugins(
        packageId,
        (record.manifest.plugins || []).filter(plugin => plugin.kind === 'renderer'),
      )
      return { ...record.state }
    }
    catch (error) {
      if (rollback) {
        await this.rollbackActivation(record, rollback)
        await this.rollbackStoryGraphDeltas(record)
        await this.rollbackUiSurfaces(record)
      }
      throw error
    }
  }

  async wakeRuntimePackage(packageId: string): Promise<RuntimePackageStateRecord> {
    const record = this.requirePackage(packageId)
    if (record.state.state === 'active') {
      record.state = { ...record.state, lastAccessedAt: Date.now() }
      return { ...record.state }
    }
    if (record.state.state === 'dormant' || record.state.state === 'loaded') {
      return await this.activateRuntimePackage(packageId)
    }
    return { ...record.state }
  }

  async evictDormantPackages(options: EvictDormantPackagesOptions = {}): Promise<string[]> {
    const maxActive = options.maxActive ?? 16
    const keepSet = new Set(options.keepPackageIds || [])
    const activeRecords = Array.from(this.packages.values())
      .filter(record => record.state.state === 'active')
      .sort((a, b) => (a.state.lastAccessedAt ?? a.state.activatedAt ?? a.state.loadedAt) - (b.state.lastAccessedAt ?? b.state.activatedAt ?? b.state.loadedAt))

    if (activeRecords.length <= maxActive) {
      return []
    }

    const evicted: string[] = []
    let remainingActive = activeRecords.length
    for (const record of activeRecords) {
      if (remainingActive <= maxActive) {
        break
      }
      const packageId = record.manifest.id
      if (keepSet.has(packageId)) {
        continue
      }
      if (this.isPackagePinnedInCurrentRuntimeState(packageId) || this.hasActiveDependents(packageId)) {
        continue
      }
      await this.demotePackageToDormant(record)
      evicted.push(packageId)
      remainingActive--
    }
    return evicted
  }

  async upgradeRuntimePackage(
    packageId: string,
    nextSource: string | Uint8Array,
    options: RuntimePackageUpgradeOptions = {},
  ): Promise<RuntimePackageStateRecord> {
    return await this.withVerifiedBundle(nextSource, options.bundleName, options, packageId, true, async (nextBundle, nextTrustGrant, release) => {
      const existing = this.packages.get(packageId)
      if (!existing || existing.state.state === 'unloaded')
        return await this.finalizeLoadedBundle(nextBundle, { ...options, activate: true }, nextTrustGrant, true, release)
      if (isSameLoadedBundle(existing, nextBundle))
        return { ...existing.state }
      return await this.replaceLoadedPackage(existing, nextBundle, nextTrustGrant)
    })
  }

  private async replaceLoadedPackage(existing: LoadedRuntimePackage, nextBundle: DynamicBundleRecord, nextTrustGrant: RuntimeTrustGrant): Promise<RuntimePackageStateRecord> {
    const nextManifest = nextBundle.manifest.runtimePackage!
    const packageId = nextManifest.id
    const previousBundleKey = existing.bundle.bundleVersionKey || existing.bundle.bundleName
    const nextBundleKey = nextBundle.bundleVersionKey || nextBundle.bundleName
    const previousStateSnapshot = this.engine.getStore().serializeState()
    const previousPackageState = { ...existing.state }
    const wasActive = existing.state.state === 'active'

    // Tear down transient runtime resources of the previous package version while preserving scopes & save history.
    await this.teardownPackageRuntimeHandlers(existing, { preserveViewOnUpgrade: false, clearStoryGraph: true })
    this.removeRegisteredPackageScripts(packageId, existing.bundle.bundleName)
    this.engine.clearPackageFaultAndIncompatibility(packageId)

    const upgradedState = createPackageState(nextBundle, nextManifest, 'loaded', nextTrustGrant)
    const nextRecord: LoadedRuntimePackage = {
      bundle: nextBundle,
      manifest: nextManifest,
      state: upgradedState,
      trustGrant: nextTrustGrant,
      activatedEnginePluginNames: [],
      sceneDisposers: [],
      uiSurfacesActivated: false,
    }

    try {
      this.validatePackageScriptsCanRegister(nextManifest)
      this.registerPackageScripts(nextBundle, nextManifest)
      this.packages.set(packageId, nextRecord)
      this.engine.getStore().commit('upsertRuntimePackage', upgradedState)

      const activated = await this.activateRuntimePackage(packageId)
      if (previousBundleKey !== nextBundleKey) {
        await this.engine.getAssets().unloadDynamicBundle(previousBundleKey).catch(() => {})
      }
      return activated
    }
    catch (error) {
      // Atomic rollback to previous package version on upgrade failure
      await this.teardownPackageRuntimeHandlers(nextRecord, { preserveViewOnUpgrade: false }).catch(() => {})
      this.removeRegisteredPackageScripts(packageId, nextBundle.bundleName)
      if (previousBundleKey !== nextBundleKey) {
        await this.engine.getAssets().unloadDynamicBundle(nextBundleKey).catch(() => {})
      }
      this.engine.getStore().restoreSerializedState(previousStateSnapshot)
      this.packages.set(packageId, existing)
      this.registerPackageScripts(existing.bundle, existing.manifest)
      if (wasActive) {
        existing.state = { ...previousPackageState, state: 'loaded' }
        try {
          await this.activateRuntimePackage(packageId)
          // Rebinding hooks can initialize state. Restore the exact player progress again.
          this.engine.getStore().restoreSerializedState(previousStateSnapshot)
          existing.state = previousPackageState
          await this.engine.getPluginById<UiSurfaceRuntimePlugin>('ui-surface')?.syncWithProjectionState?.()
        }
        catch (recoveryError) {
          this.engine.getStore().restoreSerializedState(previousStateSnapshot)
          await this.engine.quarantineRuntimePackage(packageId, 'upgrade-recovery', recoveryError)
          throw Object.assign(new Error(`Runtime package "${packageId}" upgrade and recovery both failed.`), {
            cause: recoveryError,
            upgradeError: error,
          })
        }
      }
      throw error
    }
  }

  async unloadRuntimePackage(packageId: string, options: RuntimePackageUnloadOptions = {}): Promise<void> {
    const record = this.requirePackage(packageId)
    if (record.state.state === 'unloaded') {
      return
    }
    const dependents = Array.from(this.packages.values())
      .filter(candidate =>
        candidate.manifest.id !== packageId
        && candidate.state.state === 'active'
        && (candidate.manifest.dependencies || []).includes(packageId),
      )
      .map(candidate => candidate.manifest.id)
    if (dependents.length > 0 && !options.force) {
      throw new Error(`Cannot unload runtime package "${packageId}" because active packages depend on it: ${dependents.join(', ')}`)
    }
    for (const dependentPackageId of dependents) {
      await this.unloadRuntimePackage(dependentPackageId, { force: true })
    }
    if (!options.force) {
      this.assertPackageNotReferencedByCurrentRuntimeState(packageId)
    }

    await this.runRuntimePackageCleanup(packageId, 'runtime-package:unload:notify', () =>
      this.engine.notifyRuntimePackageUnload(record.manifest, record.bundle.bundleName))
    await this.teardownPackageRuntimeHandlers(record, { preserveViewOnUpgrade: false })
    this.removeRegisteredPackageScripts(packageId, record.bundle.bundleName)

    await this.runRuntimePackageCleanup(packageId, 'runtime-package:unload:assets', () =>
      this.engine.getAssets().unloadDynamicBundle(record.bundle.bundleVersionKey || record.bundle.bundleName))
    record.state = {
      ...record.state,
      state: 'unloaded',
    }
    this.engine.getStore().commit('upsertRuntimePackage', record.state)
  }

  async markPackageDisabled(packageId: string, fault?: RuntimePackageFaultRecord): Promise<void> {
    const record = this.packages.get(packageId)
    if (!record || record.state.state === 'unloaded') {
      return
    }
    await this.teardownPackageRuntimeHandlers(record, { preserveViewOnUpgrade: false })
    record.state = {
      ...record.state,
      state: 'disabled',
      ...(fault ? { fault } : {}),
    }
    this.engine.getStore().commit('upsertRuntimePackage', record.state)
  }

  async markPackageEnabled(packageId: string): Promise<void> {
    const record = this.packages.get(packageId)
    if (!record || record.state.state !== 'disabled') {
      return
    }
    record.state = {
      ...record.state,
      state: 'loaded',
      fault: undefined,
    }
    this.engine.getStore().commit('upsertRuntimePackage', record.state)
    await this.activateRuntimePackage(packageId)
  }

  getRuntimePackages(): RuntimePackageStateRecord[] {
    return Array.from(this.packages.values()).map(record => ({ ...record.state }))
  }

  getPackageManifest(packageId: string): RuntimePackageManifest | undefined {
    return this.packages.get(packageId)?.manifest
  }

  getPackageTrustGrant(packageId: string): RuntimeTrustGrant | undefined {
    return this.packages.get(packageId)?.trustGrant
  }

  getPluginOwnerPackageId(pluginName: string): string | undefined {
    return this.pluginOwners.get(pluginName)
  }

  getSceneOwnerPackageId(sceneName: string): string | undefined {
    return this.sceneOwners.get(sceneName)
  }

  async getPackageSourceSnapshot(packageId: string): Promise<Record<string, unknown> | undefined> {
    const record = this.packages.get(packageId)
    if (!record) {
      return undefined
    }
    return await this.readBundleSourceSnapshot(record.bundle, record.manifest)
  }

  registerScriptModule(record: RuntimeScriptModuleRecord): void {
    const existing = this.scripts.get(record.id)
    if (existing && existing.packageId !== record.packageId) {
      throw new Error(`Runtime script module "${record.id}" is already registered by package "${existing.packageId}".`)
    }
    this.scripts.set(record.id, { ...record })
  }

  async runScriptModule<TScope>(moduleId: string, scope?: TScope, options: RuntimeScriptModuleRunOptions = {}): Promise<void> {
    const record = this.scripts.get(moduleId)
    if (!record) {
      throw new Error(`Runtime script module "${moduleId}" is not registered.`)
    }
    if (this.engine.isRuntimeTargetDisabled('package', record.packageId)) {
      throw new Error(`Runtime package "${record.packageId}" is disabled; cannot execute script module "${moduleId}".`)
    }
    if (this.engine.isRuntimeTargetDisabled('script', moduleId)) {
      throw new Error(`Runtime script module "${moduleId}" is disabled.`)
    }
    if (this.packages.get(record.packageId)?.state.state === 'incompatible-suspended') {
      throw new Error(`Runtime package "${record.packageId}" is incompatible-suspended; cannot execute script module "${moduleId}".`)
    }

    await this.ensureRuntimePackages([record.packageId])

    const scriptVariant = this.resolveScriptVariant(record, options.locale || this.engine.getAssets().getLocale())
    await this.ensureRuntimePackages(unique([record.packageId, scriptVariant.packageId]))
    const factory = await this.resolveScriptFactory(scriptVariant.record, scriptVariant.locale, scriptVariant.packageId)
    const steps = await resolveGameStepsAsync(factory as any, scope)
    const requiredPackages = unique([
      record.packageId,
      scriptVariant.packageId,
    ])
    await this.engine.dialogue(steps.map(step => ({
      ...step,
      metadata: {
        ...step.metadata,
        point: {
          ...(step.metadata?.point || {}),
          contentPackageId: record.packageId,
          scriptModuleId: record.id,
          scriptModuleVersion: scriptVariant.record.version,
          scriptModuleLocale: scriptVariant.locale,
        },
        runtimePackage: {
          packageId: record.packageId,
          scriptModuleId: record.id,
          scriptModuleVersion: scriptVariant.record.version,
          scriptModuleLocale: scriptVariant.locale,
        },
        requiredRuntimePackages: unique([
          ...requiredPackages,
          ...(step.metadata?.requiredRuntimePackages || []),
        ]),
      },
    })))
  }

  async runScriptModuleFrom<TScope>(moduleId: string, options: RuntimeScriptModuleRunFromOptions<TScope> = {}): Promise<void> {
    const record = this.scripts.get(moduleId)
    if (!record) {
      throw new Error(`Runtime script module "${moduleId}" is not registered.`)
    }
    if (this.engine.isRuntimeTargetDisabled('package', record.packageId)) {
      throw new Error(`Runtime package "${record.packageId}" is disabled; cannot execute script module "${moduleId}".`)
    }
    if (this.engine.isRuntimeTargetDisabled('script', moduleId)) {
      throw new Error(`Runtime script module "${moduleId}" is disabled.`)
    }
    if (this.packages.get(record.packageId)?.state.state === 'incompatible-suspended') {
      throw new Error(`Runtime package "${record.packageId}" is incompatible-suspended; cannot execute script module "${moduleId}".`)
    }
    if (options.packageId && record.packageId !== options.packageId) {
      await this.ensureRuntimePackages([options.packageId])
    }

    await this.ensureRuntimePackages([record.packageId])
    const scriptVariant = this.resolveScriptVariant(record, options.locale || this.engine.getAssets().getLocale())
    await this.ensureRuntimePackages(unique([record.packageId, scriptVariant.packageId, ...(options.packageId ? [options.packageId] : [])]))
    const factory = await this.resolveScriptFactory(scriptVariant.record, scriptVariant.locale, scriptVariant.packageId)
    const steps = this.sliceScriptSteps(await resolveGameStepsAsync(factory as any, options.scope), options)
    const requiredPackages = unique([
      record.packageId,
      scriptVariant.packageId,
      ...(options.packageId ? [options.packageId] : []),
    ])
    await this.engine.dialogue(steps.map(step => ({
      ...step,
      metadata: {
        ...step.metadata,
        point: {
          ...(step.metadata?.point || {}),
          contentPackageId: record.packageId,
          scriptModuleId: record.id,
          scriptModuleVersion: scriptVariant.record.version,
          scriptModuleLocale: scriptVariant.locale,
        },
        runtimePackage: {
          packageId: record.packageId,
          scriptModuleId: record.id,
          scriptModuleVersion: scriptVariant.record.version,
          scriptModuleLocale: scriptVariant.locale,
        },
        requiredRuntimePackages: unique([
          ...requiredPackages,
          ...(step.metadata?.requiredRuntimePackages || []),
        ]),
      },
    })))
  }

  async resolveStoryTargetFromRegistry(target: ChoiceTarget, context: StoryTargetResolveContext): Promise<boolean> {
    if (!this.registry?.resolveStoryTarget) {
      return false
    }

    const resolved = await this.registry.resolveStoryTarget(target, {
      engine: this.engine,
      assets: this.engine.getAssets(),
      target,
      currentPoint: context.currentPoint,
      currentSceneId: context.currentSceneId,
      activePackageIds: Array.from(this.packages.values())
        .filter(record => record.state.state === 'active')
        .map(record => record.manifest.id),
    })
    if (!resolved) {
      return false
    }

    const entries = Array.isArray(resolved) ? resolved : [resolved]
    for (const entryValue of entries) {
      const entry = normalizeRegistryEntry(entryValue)
      await this.loadRuntimePackage(entry.source, {
        ...entry.options,
        activate: true,
      })
    }
    return entries.length > 0
  }

  async resolveRollbackStep(entry: RollbackEntry): Promise<GameStep | undefined> {
    const moduleId = entry.source?.scriptModuleId
    if (!moduleId) {
      return undefined
    }
    const record = this.scripts.get(moduleId)
    if (!record) {
      return undefined
    }

    await this.ensureRuntimePackages([record.packageId])
    const scriptVariant = this.resolveScriptVariant(record, entry.source?.scriptModuleLocale || this.engine.getAssets().getLocale())
    await this.ensureRuntimePackages(unique([record.packageId, scriptVariant.packageId]))
    if (
      entry.source?.scriptModuleVersion
      && scriptVariant.record.version
      && entry.source.scriptModuleVersion !== scriptVariant.record.version
    ) {
      throw new Error(`Rollback step "${entry.stepId}" requires script module "${moduleId}" version "${entry.source.scriptModuleVersion}", but "${scriptVariant.record.version}" is available.`)
    }
    const factory = await this.resolveScriptFactory(scriptVariant.record, scriptVariant.locale, scriptVariant.packageId)
    const step = (await resolveGameStepsAsync(factory as any)).find(candidate => candidate.uuid === entry.stepId)
    if (!step) {
      return undefined
    }
    return {
      ...step,
      metadata: {
        ...step.metadata,
        point: {
          ...(step.metadata?.point || {}),
          contentPackageId: record.packageId,
          scriptModuleId: record.id,
          scriptModuleVersion: scriptVariant.record.version,
          scriptModuleLocale: scriptVariant.locale,
        },
        runtimePackage: {
          packageId: record.packageId,
          scriptModuleId: record.id,
          scriptModuleVersion: scriptVariant.record.version,
          scriptModuleLocale: scriptVariant.locale,
        },
        requiredRuntimePackages: unique([
          record.packageId,
          scriptVariant.packageId,
          ...(step.metadata?.requiredRuntimePackages || []),
        ]),
      },
    }
  }

  /**
   * Ensure all requested runtime packages are active (waking dormant ones and
   * loading missing ones from the registry). Independent packages resolve in
   * parallel while respecting DAG dependency order and in-flight deduplication.
   */
  async ensureRuntimePackages(
    packageIds: readonly string[],
    options: { suspendIfIncompatible?: boolean } = {},
  ): Promise<void> {
    const ids = unique(packageIds)
    if (ids.length === 0) {
      return
    }
    for (const packageId of ids) await this.ensureSingleRuntimePackage(packageId, options)
  }

  private async ensureSingleRuntimePackage(
    packageId: string,
    options: { suspendIfIncompatible?: boolean },
  ): Promise<void> {
    const record = this.packages.get(packageId)
    if (record?.state.state === 'active') {
      record.state = { ...record.state, lastAccessedAt: Date.now() }
      return
    }
    if (record?.state.state === 'disabled' || record?.state.state === 'incompatible-suspended') {
      if (options.suspendIfIncompatible) {
        return
      }
      throw new Error(`Required runtime package "${packageId}" is currently ${record.state.state}.`)
    }
    const existingPromise = this.inFlightEnsures.get(packageId)
    if (existingPromise) {
      await existingPromise
      return
    }

    const work = (async () => {
      const current = this.packages.get(packageId)
      if (current && current.state.state !== 'unloaded') {
        await this.activateRuntimePackage(packageId)
        return
      }
      if (await this.loadRequiredPackageFromRegistry(packageId, options)) {
        return
      }
      throw new Error(`Required runtime package "${packageId}" is not active.`)
    })().finally(() => {
      this.inFlightEnsures.delete(packageId)
    })

    this.inFlightEnsures.set(packageId, work)
    await work
  }

  async ensureLocalePacks(locale: string, options: EnsureLocalePacksOptions = {}): Promise<RuntimePackageStateRecord[]> {
    const normalizedLocale = normalizeLocale(locale)
    const fallbackChain = createLocaleFallbackChain(normalizedLocale)
    const targetPackageIds = new Set(options.targetPackageIds || [])
    if (!this.registry?.resolveLocalePacks) {
      return this.getActiveLocalePackRecords(normalizedLocale, options).map(record => ({ ...record.state }))
    }

    const activePackageIds = Array.from(this.packages.values())
      .filter(record => record.state.state === 'active')
      .map(record => record.manifest.id)
    const resolved = await this.registry.resolveLocalePacks(normalizedLocale, {
      engine: this.engine,
      assets: this.engine.getAssets(),
      locale: normalizedLocale,
      activePackageIds,
      targetPackageIds: options.targetPackageIds ? [...options.targetPackageIds] : undefined,
    })
    const entries = resolved || []
    const loaded: RuntimePackageStateRecord[] = []
    const loadedThisCall: string[] = []
    try {
      for (const entryValue of entries) {
        const entry = normalizeRegistryEntry(entryValue)
        const state = await this.loadRuntimePackage(entry.source, {
          ...entry.options,
          activate: true,
        })
        loadedThisCall.push(state.id)
        const record = this.requirePackage(state.id)
        if (!record.manifest.localePack) {
          await this.unloadRuntimePackage(state.id, { force: true }).catch(() => {})
          loadedThisCall.pop()
          throw new Error(`Runtime package registry resolved locale "${normalizedLocale}" to non-locale package "${state.id}".`)
        }
        if (!fallbackChain.includes(normalizeLocale(record.manifest.localePack.locale))) {
          await this.unloadRuntimePackage(state.id, { force: true }).catch(() => {})
          loadedThisCall.pop()
          throw new Error(`Runtime package registry resolved locale "${normalizedLocale}" to locale "${record.manifest.localePack.locale}".`)
        }
        if (
          targetPackageIds.size > 0
          && !record.manifest.localePack.targets.some(target =>
            target.kind === 'runtimePackage'
            && targetPackageIds.has(target.id),
          )
        ) {
          await this.unloadRuntimePackage(state.id, { force: true }).catch(() => {})
          loadedThisCall.pop()
          throw new Error(`Runtime package registry resolved locale "${normalizedLocale}" to package "${state.id}" that does not target the requested runtime package.`)
        }
        loaded.push(state)
      }
    }
    catch (error) {
      for (const packageId of loadedThisCall.reverse()) {
        await this.unloadRuntimePackage(packageId, { force: true }).catch(() => {})
      }
      throw error
    }
    return uniqueRecords([
      ...this.getActiveLocalePackRecords(normalizedLocale, options).map(record => record.state),
      ...loaded,
    ])
  }

  getActiveLocalePackIds(locale: string, options: EnsureLocalePacksOptions = {}): string[] {
    return this.getActiveLocalePackRecords(locale, options).map(record => record.manifest.id)
  }

  async destroy(): Promise<void> {
    const pending = new Set(Array.from(this.packages.values())
      .filter(record => record.state.state !== 'unloaded')
      .map(record => record.manifest.id))

    while (pending.size > 0) {
      const unloadable = Array.from(pending).filter(packageId =>
        !Array.from(pending).some((otherPackageId) => {
          if (otherPackageId === packageId) {
            return false
          }
          const other = this.packages.get(otherPackageId)
          return other?.state.state === 'active' && (other.manifest.dependencies || []).includes(packageId)
        }),
      )
      if (unloadable.length === 0) {
        throw new Error(`Runtime package dependency cycle prevents unload: ${Array.from(pending).join(', ')}`)
      }
      for (const packageId of unloadable) {
        await this.unloadRuntimePackage(packageId, { force: true })
        pending.delete(packageId)
      }
    }
  }

  private async verifyPackage(bundle: DynamicBundleRecord, manifest: RuntimePackageManifest): Promise<RuntimeTrustGrant> {
    const isProduction = (globalThis as typeof globalThis & {
      process?: { env?: { NODE_ENV?: string } }
    }).process?.env?.NODE_ENV === 'production'
    const requireSignature = isProduction
      ? true
      : this.trustPolicy.requireSignature ?? this.trustPolicy.allowUnsignedInDevelopment !== true

    if (requireSignature && !manifest.signature?.value) {
      throw new Error(`Runtime package "${manifest.id}" is missing a required signature.`)
    }
    if (requireSignature && !manifest.integrity?.hash) {
      throw new Error(`Runtime package "${manifest.id}" is missing required integrity metadata.`)
    }
    if (manifest.integrity?.hash) {
      this.verifyPackageIntegrity(bundle, manifest)
    }
    if (requireSignature && !this.trustPolicy.verifyPackage) {
      throw new Error(`Runtime package "${manifest.id}" requires a trust policy verifier.`)
    }

    const rawResult = await this.trustPolicy.verifyPackage?.({ package: manifest, bundle })
    if (rawResult === false || (requireSignature && rawResult !== true && !rawResult?.trusted)) {
      throw new Error(`Runtime package "${manifest.id}" failed trust verification.`)
    }
    const verification = rawResult && typeof rawResult === 'object' ? rawResult : undefined
    if (verification && !verification.trusted)
      throw new Error(verification.reason || `Runtime package "${manifest.id}" failed trust verification.`)
    const grant = normalizeTrustGrant(verification, manifest, this.trustPolicy)
    if (grant.executionMode === 'sandboxed' && manifest.plugins?.some(plugin => plugin.kind === 'renderer'))
      throw new Error(`Runtime package "${manifest.id}" requires an isolated renderer plugin loader.`)
    return grant
  }

  private verifyPackageIntegrity(bundle: DynamicBundleRecord, manifest: RuntimePackageManifest): void {
    const algorithm = manifest.integrity?.algorithm || 'sha256'
    if (algorithm !== 'sha256') {
      throw new Error(`Runtime package "${manifest.id}" uses unsupported integrity algorithm "${algorithm}".`)
    }
    if (!bundle.manifest.merkleRoot) {
      throw new Error(`Runtime package "${manifest.id}" is missing bundle merkle root integrity metadata.`)
    }
    if (manifest.integrity?.hash !== bundle.manifest.merkleRoot) {
      throw new Error(`Runtime package "${manifest.id}" integrity hash mismatch.`)
    }
  }

  private evaluateRuntimePackageCompatibility(bundle: DynamicBundleRecord, manifest: RuntimePackageManifest) {
    const context = this.engine.getCompatibilityContext()
    const bundleEval = evaluateCompatibility(bundle.manifest.compatibility, context, `Bundle "${bundle.bundleName}"`)
    const pkgEval = evaluateCompatibility(manifest.compatibility, context, `Runtime package "${manifest.id}"`)
    const failures = [...bundleEval.failures, ...pkgEval.failures]
    const bundleUpgradeable = bundleEval.failures.length === 0 || bundleEval.upgradeCandidate
    const pkgUpgradeable = pkgEval.failures.length === 0 || pkgEval.upgradeCandidate
    return {
      compatible: failures.length === 0,
      upgradeCandidate: failures.length > 0 && bundleUpgradeable && pkgUpgradeable,
      failures,
    }
  }

  private assertCompatibleRuntimePackage(bundle: DynamicBundleRecord, manifest: RuntimePackageManifest): void {
    const evaluation = this.evaluateRuntimePackageCompatibility(bundle, manifest)
    if (!evaluation.compatible) {
      throw new Error(evaluation.failures.map(failure => failure.message).join(' '))
    }
  }

  private async readBundleSourceSnapshot(
    bundle: DynamicBundleRecord,
    manifest: RuntimePackageManifest,
  ): Promise<Record<string, unknown> | undefined> {
    const snapshotAssetName = manifest.sourceSnapshotAssetName
    if (!snapshotAssetName) {
      return undefined
    }
    return await this.engine.getAssets().getJSON<Record<string, unknown>>('data', snapshotAssetName, {
      bundleName: bundle.bundleName,
      bundleVersionKey: bundle.bundleVersionKey,
      targetPackageId: manifest.id,
      ignoreCompatibility: true,
    })
  }

  private registerPackageScripts(bundle: DynamicBundleRecord, manifest: RuntimePackageManifest): void {
    if (manifest.localePack) {
      this.registerLocalePackScriptVariants(bundle, manifest)
      return
    }
    for (const script of manifest.scripts || []) {
      this.registerScriptModule({
        ...script,
        packageId: manifest.id,
        bundleName: bundle.bundleName,
      })
    }
  }

  private validatePackageScriptsCanRegister(manifest: RuntimePackageManifest): void {
    if (!manifest.localePack) {
      return
    }
    for (const script of manifest.scripts || []) {
      const existing = this.scripts.get(script.id)
      if (!existing) {
        throw new Error(`Locale pack "${manifest.id}" declares script variant "${script.id}", but the base script is not registered.`)
      }
    }
  }

  private rollbackLoadedPackageRegistration(
    packageId: string,
    record: LoadedRuntimePackage | undefined,
    bundle: DynamicBundleRecord,
  ): void {
    if (record) {
      this.disposeSceneFactories(record)
    }
    this.packages.delete(packageId)
    this.engine.getStore().commit('removeRuntimePackage', packageId)
    this.removeRegisteredPackageScripts(packageId, bundle.bundleName)
  }

  private removeRegisteredPackageScripts(packageId: string, bundleName?: string): void {
    for (const [moduleId, moduleRecord] of this.scripts.entries()) {
      if (moduleRecord.packageId === packageId) {
        this.scripts.delete(moduleId)
        this.deleteLoadedScriptModuleCache(moduleId)
        continue
      }
      const nextVariants = removeScriptVariantsOwnedByPackage(moduleRecord.variants, packageId)
      if (nextVariants !== moduleRecord.variants) {
        this.scripts.set(moduleId, {
          ...moduleRecord,
          variants: nextVariants,
        })
        this.deleteLoadedScriptModuleCache(moduleId, packageId, bundleName)
      }
    }
  }

  private deleteLoadedScriptModuleCache(moduleId: string, packageId?: string, bundleName?: string): void {
    for (const cacheKey of this.loadedScriptModules.keys()) {
      if (cacheKey === moduleId || cacheKey.startsWith(`${moduleId}::`)) {
        if (!packageId || cacheKey.includes(`::${packageId}::`) || (bundleName && cacheKey.includes(`::${bundleName}::`))) {
          this.loadedScriptModules.delete(cacheKey)
        }
      }
    }
  }

  private registerLocalePackScriptVariants(bundle: DynamicBundleRecord, manifest: RuntimePackageManifest): void {
    const localePack = manifest.localePack
    if (!localePack) {
      return
    }
    const locale = normalizeLocale(localePack.locale)
    for (const script of manifest.scripts || []) {
      const existing = this.scripts.get(script.id)
      if (!existing) {
        throw new Error(`Locale pack "${manifest.id}" declares script variant "${script.id}", but the base script is not registered.`)
      }
      const variant: RuntimePackageScriptVariantManifest = {
        assetName: script.assetName,
        version: script.version || manifest.version,
        exportName: script.exportName,
        runtimePackageId: manifest.id,
        bundleName: bundle.bundleName,
        metadata: {
          ...(script.metadata || {}),
          localePackPackageId: manifest.id,
          localePackBundleName: bundle.bundleName,
        },
      }
      this.scripts.set(script.id, {
        ...existing,
        variants: {
          ...(existing.variants || {}),
          [locale]: variant,
        },
      })
    }
  }

  private assertPackageScriptIdsAvailable(manifest: RuntimePackageManifest): void {
    const seen = new Set<string>()
    const localePackTargetPackageIds = getLocalePackRuntimeTargetIds(manifest)
    for (const script of manifest.scripts || []) {
      if (seen.has(script.id)) {
        throw new Error(`Runtime package "${manifest.id}" declares duplicate script module "${script.id}".`)
      }
      seen.add(script.id)
      const existing = this.scripts.get(script.id)
      if (manifest.localePack && existing && localePackTargetPackageIds.includes(existing.packageId)) {
        continue
      }
      if (existing && existing.packageId !== manifest.id) {
        throw new Error(`Runtime script module "${script.id}" is already registered by package "${existing.packageId}".`)
      }
    }
  }

  private assertPackageSceneIdsAvailable(record: LoadedRuntimePackage): void {
    const seen = new Set<string>()
    for (const scene of record.manifest.scenes || []) {
      if (seen.has(scene.id)) {
        throw new Error(`Runtime package "${record.manifest.id}" declares duplicate scene "${scene.id}".`)
      }
      seen.add(scene.id)
      if (this.isSceneOwnedByAnotherActivePackage(scene.id, record.manifest.id)) {
        throw new Error(`Runtime scene "${scene.id}" is already registered by another active runtime package.`)
      }
      if (this.engine.hasScene(scene.id)) {
        throw new Error(`Runtime scene "${scene.id}" conflicts with an already registered scene factory.`)
      }
    }
  }

  sceneOwner(sceneId: string): string[] {
    for (const record of this.packages.values()) {
      if (record.state.state === 'active' && record.manifest.scenes?.some(scene => scene.id === sceneId))
        return [record.manifest.id]
    }
    return []
  }

  private isSceneOwnedByAnotherActivePackage(sceneId: string, packageId: string): boolean {
    return Array.from(this.packages.values()).some(candidate =>
      candidate.manifest.id !== packageId
      && candidate.state.state === 'active'
      && (candidate.manifest.scenes || []).some(scene => scene.id === sceneId),
    )
  }

  private async activateEnginePlugins(record: LoadedRuntimePackage, engine: RuntimePackageScopedEngine = this.engine): Promise<void> {
    for (const plugin of record.manifest.plugins || []) {
      if (plugin.kind !== 'engine') {
        continue
      }

      const loaded = await this.loadEnginePluginModule(plugin, record)
      const pluginExport = selectExport(loaded, plugin.exportName, ['Plugin', 'default'])
      const pluginInstance = instantiateEnginePlugin(pluginExport)
      if (!pluginInstance) {
        throw new Error(`Runtime package plugin "${plugin.id}" did not export an engine plugin.`)
      }
      const registered = await engine.useRuntimePlugin(pluginInstance, record.manifest.id)
      if (!registered) {
        throw new Error(`Runtime package plugin "${plugin.id}" conflicts with already registered engine plugin "${pluginInstance.name}".`)
      }
      this.pluginOwners.set(pluginInstance.name, record.manifest.id)
      if (pluginInstance.id) {
        this.pluginOwners.set(pluginInstance.id, record.manifest.id)
      }
      record.activatedEnginePluginNames.push(pluginInstance.name)
    }
  }

  private async activateSceneFactories(record: LoadedRuntimePackage, engine: RuntimePackageScopedEngine = this.engine): Promise<void> {
    this.assertPackageSceneIdsAvailable(record)
    for (const scene of record.manifest.scenes || []) {
      const loaded = await this.loadSceneModule(scene, record)
      const sceneExport = selectExport(loaded, scene.exportName, ['createScene', 'Scene', 'default'])
      const factory = createSceneFactory(scene, sceneExport)
      if (!factory) {
        throw new Error(`Runtime package scene "${scene.id}" did not export a Scene or Scene factory.`)
      }
      const disposeScene = engine.registerScene(scene.id, factory)
      this.sceneOwners.set(scene.id, record.manifest.id)
      record.sceneDisposers.push(() => {
        if (this.sceneOwners.get(scene.id) === record.manifest.id) {
          this.sceneOwners.delete(scene.id)
        }
        disposeScene()
      })
    }
  }

  private async activateUiSurfaces(record: LoadedRuntimePackage): Promise<void> {
    const surfaces = record.manifest.uiSurfaces || []
    if (surfaces.length === 0) {
      return
    }
    const uiSurface = this.engine.getPluginById<UiSurfaceRuntimePlugin>('ui-surface')
    if (!uiSurface) {
      throw new TypeError('Runtime package includes uiSurfaces, but @quajs/plugin-ui-surface is not installed.')
    }
    record.uiSurfacesActivated = true
    await uiSurface.activatePackageSurfaces(
      record.manifest.id,
      surfaces,
      surface => this.loadUiSurfaceModule(surface, record),
      {
        bundleName: record.bundle.bundleName,
        contentPolicy: record.trustGrant.contentPolicy,
      },
    )
  }

  private async applyPackageEnableDisableDirectives(record: LoadedRuntimePackage, engine: QuaEngineInterface): Promise<void> {
    const disables = record.manifest.disables || []
    const enables = record.manifest.enables || []
    if (disables.length === 0 && enables.length === 0) {
      return
    }
    if (record.trustGrant.sideEffectLimits.allowDisableTargets === false) {
      throw new Error(`Runtime package "${record.manifest.id}" is not permitted to disable/enable targets under active trust policy.`)
    }
    for (const directive of disables) {
      if (directive.targetKind === 'package' && directive.targetId === record.manifest.id) {
        throw new Error(`Runtime package "${record.manifest.id}" cannot disable itself in its own manifest.`)
      }
      if (directive.targetKind === 'plugin' && !this.pluginOwners.has(directive.targetId)) {
        throw new Error(`Runtime package "${record.manifest.id}" cannot disable non-dynamic host plugin "${directive.targetId}".`)
      }
      await engine.disableRuntimeTarget(directive, {
        disabledBy: record.manifest.id,
        source: 'package-directive',
      })
    }
    for (const directive of enables) {
      await engine.enableRuntimeTarget(directive, {
        enabledBy: record.manifest.id,
      })
    }
  }

  private async demotePackageToDormant(record: LoadedRuntimePackage): Promise<void> {
    await this.teardownPackageRuntimeHandlers(record, { preserveViewOnUpgrade: true })
    record.state = {
      ...record.state,
      state: 'dormant',
      activatedAt: undefined,
    }
    this.engine.getStore().commit('upsertRuntimePackage', record.state)
  }

  private async teardownPackageRuntimeHandlers(
    record: LoadedRuntimePackage,
    options: { preserveViewOnUpgrade: boolean, clearStoryGraph?: boolean },
  ): Promise<void> {
    const packageId = record.manifest.id
    await this.runRuntimePackageCleanup(packageId, 'runtime-package:unload:renderer-plugins', () =>
      this.engine.emitRuntimePackageUnload(packageId, record.bundle.bundleName))
    this.engine.timers.clearByOwner(packageId)
    this.engine.disposePackagePipelineListeners(packageId)
    this.engine.unregisterPackageApis(packageId)

    if (options.clearStoryGraph && record.manifest.storyGraphDeltas?.length) {
      const storyGraph = this.engine.getPluginById<StoryGraphRuntimePlugin>('storyGraph')
      if (storyGraph) {
        await this.runRuntimePackageCleanup(packageId, 'runtime-package:unload:story-graph', () =>
          storyGraph.clearRuntimePackage(packageId))
      }
    }

    if (record.uiSurfacesActivated) {
      const uiSurface = this.engine.getPluginById<UiSurfaceRuntimePlugin>('ui-surface')
      if (uiSurface) {
        await this.runRuntimePackageCleanup(packageId, 'runtime-package:unload:ui-surfaces', () =>
          options.preserveViewOnUpgrade && uiSurface.deactivatePackageSurfaces
            ? uiSurface.deactivatePackageSurfaces(packageId)
            : uiSurface.clearRuntimePackage(packageId))
      }
      record.uiSurfacesActivated = false
    }

    if (!options.preserveViewOnUpgrade) {
      await this.runRuntimePackageCleanup(packageId, 'runtime-package:unload:clear-view', () =>
        this.engine.clearRuntimePackageViewState(packageId))
    }

    for (const pluginName of record.activatedEnginePluginNames.reverse()) {
      this.pluginOwners.delete(pluginName)
      const pluginInstance = this.engine.getPlugin(pluginName)
      if (pluginInstance?.id) {
        this.pluginOwners.delete(pluginInstance.id)
      }
      await this.runRuntimePackageCleanup(packageId, 'runtime-package:unload:engine-plugin', () =>
        this.engine.unuse(pluginName), { pluginName })
    }
    record.activatedEnginePluginNames = []

    await this.runRuntimePackageCleanup(packageId, 'runtime-package:unload:scene-factories', () =>
      this.disposeSceneFactories(record))
  }

  private disposeSceneFactories(record: LoadedRuntimePackage, fromIndex = 0): void {
    const disposers = record.sceneDisposers.splice(fromIndex).reverse()
    const failures: unknown[] = []
    for (const dispose of disposers) {
      try {
        dispose()
      }
      catch (error) {
        failures.push(error)
      }
    }
    if (failures.length > 0) {
      throw failures[0]
    }
  }

  private async rollbackActivatedEnginePlugins(record: LoadedRuntimePackage, fromIndex: number): Promise<void> {
    const pluginNames = record.activatedEnginePluginNames.splice(fromIndex).reverse()
    for (const pluginName of pluginNames) {
      this.pluginOwners.delete(pluginName)
      const pluginId = this.engine.getPlugin(pluginName)?.id
      if (pluginId)
        this.pluginOwners.delete(pluginId)
      await this.engine.unuse(pluginName)
    }
  }

  private createActivationRollbackState(record: LoadedRuntimePackage): ActivationRollbackState {
    return {
      serializedState: this.engine.getStore().serializeState(),
      runtimeState: { ...record.state },
      activatedEnginePluginCount: record.activatedEnginePluginNames.length,
      sceneDisposerCount: record.sceneDisposers.length,
    }
  }

  private async rollbackActivation(record: LoadedRuntimePackage, rollback: ActivationRollbackState): Promise<void> {
    this.engine.timers.clearByOwner(record.manifest.id)
    this.engine.disposePackagePipelineListeners(record.manifest.id)
    this.engine.unregisterPackageApis(record.manifest.id)
    this.disposeSceneFactories(record, rollback.sceneDisposerCount)
    await this.rollbackActivatedEnginePlugins(record, rollback.activatedEnginePluginCount)
    this.engine.getStore().restoreSerializedState(rollback.serializedState)
    record.state = {
      ...rollback.runtimeState,
      state: 'loaded',
      activatedAt: undefined,
    }
    this.engine.getStore().commit('upsertRuntimePackage', record.state)
  }

  private async rollbackStoryGraphDeltas(record: LoadedRuntimePackage): Promise<void> {
    const storyGraph = this.engine.getPluginById<StoryGraphRuntimePlugin>('storyGraph')
    if (storyGraph) {
      await storyGraph.clearRuntimePackage(record.manifest.id)
    }
  }

  private async rollbackUiSurfaces(record: LoadedRuntimePackage): Promise<void> {
    if (!record.uiSurfacesActivated) {
      return
    }
    const uiSurface = this.engine.getPluginById<UiSurfaceRuntimePlugin>('ui-surface')
    if (uiSurface) {
      await uiSurface.clearRuntimePackage(record.manifest.id).catch(() => {})
    }
    record.uiSurfacesActivated = false
  }

  private async runRuntimePackageCleanup(
    packageId: string,
    phase: string,
    action: () => Promise<void> | void,
    metadata: Readonly<Record<string, unknown>> = {},
  ): Promise<void> {
    try {
      await action()
    }
    catch (error) {
      await this.engine.reportError(error, {
        message: `Runtime package "${packageId}" cleanup failed during unload.`,
        source: 'runtime-package',
        phase,
        recoverable: true,
        metadata: {
          packageId,
          ...metadata,
        },
      })
    }
  }

  private createLoadContext(record: LoadedRuntimePackage, locale?: string) {
    return {
      assets: this.engine.getAssets(),
      package: record.manifest,
      bundle: record.bundle,
      locale,
      executionMode: record.trustGrant.executionMode,
      contentPolicy: record.trustGrant.contentPolicy,
      sideEffectLimits: record.trustGrant.sideEffectLimits,
    }
  }

  private async loadEnginePluginModule(
    plugin: RuntimePackagePluginManifest,
    record: LoadedRuntimePackage,
  ): Promise<RuntimeLoadedPluginModule> {
    if (!this.loader?.loadEnginePluginModule) {
      throw new Error(`Runtime plugin "${plugin.id}" requires a runtime module loader.`)
    }
    return await this.loader.loadEnginePluginModule(plugin, this.createLoadContext(record))
  }

  private async loadSceneModule(
    scene: RuntimePackageSceneManifest,
    record: LoadedRuntimePackage,
  ): Promise<RuntimeLoadedSceneModule> {
    if (!this.loader?.loadSceneModule) {
      throw new Error(`Runtime scene "${scene.id}" requires a runtime module loader.`)
    }
    return await this.loader.loadSceneModule(scene, this.createLoadContext(record))
  }

  private async loadUiSurfaceModule(
    surface: RuntimePackageUiSurfaceManifest,
    record: LoadedRuntimePackage,
  ): Promise<RuntimeLoadedUiSurfaceModule> {
    if (!this.loader?.loadUiSurfaceModule) {
      throw new Error(`Runtime UI surface "${surface.id}" requires a runtime module loader with loadUiSurfaceModule.`)
    }
    return await this.loader.loadUiSurfaceModule(surface, this.createLoadContext(record))
  }

  private async applyStoryGraphDeltas(record: LoadedRuntimePackage, engine: QuaEngineInterface = this.engine): Promise<void> {
    const deltas = record.manifest.storyGraphDeltas || []
    if (deltas.length === 0) {
      return
    }

    const storyGraph = engine.getPluginById<StoryGraphRuntimePlugin>('storyGraph')
    if (!storyGraph) {
      throw new TypeError('Runtime package includes story graph deltas, but @quajs/plugin-story-graph is not installed.')
    }

    for (const delta of deltas) {
      if (record.trustGrant.contentPolicy === 'additive' && delta.operation === 'remove') {
        throw new Error(`Additive runtime package "${record.manifest.id}" cannot execute storyGraph delta remove "${delta.id}". Use disables[] instead.`)
      }
      await storyGraph.registerDelta(delta, {
        packageId: record.manifest.id,
        ...(record.trustGrant.contentPolicy === 'additive' ? { contentPolicy: 'additive' as const } : {}),
      })
    }
  }

  private async applyStoreMigrations(record: LoadedRuntimePackage, engine: QuaEngineInterface = this.engine): Promise<void> {
    const applied = new Set(engine.getRuntimeStateSnapshot().appliedRuntimeMigrations)
    for (const migration of record.manifest.storeMigrations || []) {
      const migrationKey = createMigrationKey(record.manifest.id, migration)
      if (applied.has(migrationKey)) {
        continue
      }
      const handler = await this.resolveMigrationHandler(migration, record)
      await (engine as RuntimePackageScopedEngine).notifyRuntimePackageMigrate(record.manifest, record.bundle.bundleName, migration)
      await handler({
        engine,
        store: engine.getStore(),
        assets: engine.getAssets(),
        pipeline: engine.getPipeline(),
        package: record.manifest,
        migration,
      })
      engine.getStore().commit('markRuntimeMigrationApplied', migrationKey)
      applied.add(migrationKey)
    }
  }

  private async resolveMigrationHandler(
    migration: RuntimePackageStoreMigrationManifest,
    record: LoadedRuntimePackage,
  ): Promise<RuntimeStoreMigrationHandler> {
    if (!this.loader?.loadStoreMigrationModule) {
      throw new Error(`Runtime migration "${migration.id}" requires a runtime module loader.`)
    }
    const loaded = await this.loader.loadStoreMigrationModule(migration, this.createLoadContext(record))
    const handler = selectExport(loaded, migration.exportName, ['default'])
    if (typeof handler !== 'function') {
      throw new TypeError(`Runtime migration "${migration.id}" did not export a migration handler.`)
    }
    return handler as RuntimeStoreMigrationHandler
  }

  private resolveScriptVariant(
    record: RuntimeScriptModuleRecord,
    preferredLocale: string,
  ): ResolvedScriptVariant {
    const variants = Object.fromEntries(
      Object.entries(record.variants || {}).map(([locale, variant]) => [normalizeLocale(locale), variant]),
    )
    for (const locale of createLocaleFallbackChain(preferredLocale)) {
      const variant = variants[locale]
      if (!variant) {
        continue
      }
      return {
        locale,
        packageId: variant.runtimePackageId || record.packageId,
        record: {
          ...record,
          packageId: variant.runtimePackageId || record.packageId,
          bundleName: variant.bundleName || record.bundleName,
          assetName: variant.assetName,
          exportName: variant.exportName || record.exportName,
          version: variant.version || record.version,
          metadata: {
            ...(record.metadata || {}),
            ...(variant.metadata || {}),
          },
        },
      }
    }

    return {
      locale: 'default',
      packageId: record.packageId,
      record,
    }
  }

  private sliceScriptSteps<TScope>(steps: GameStep[], options: RuntimeScriptModuleRunFromOptions<TScope>): GameStep[] {
    const startIndex = this.findScriptStepIndex(steps, options)
    return startIndex === -1 ? steps : steps.slice(startIndex)
  }

  private findScriptStepIndex<TScope>(steps: GameStep[], options: RuntimeScriptModuleRunFromOptions<TScope>): number {
    if (options.stepId) {
      return steps.findIndex(step => step.uuid === options.stepId || step.metadata?.point?.stepId === options.stepId)
    }
    if (options.nodeId) {
      return steps.findIndex(step => step.metadata?.point?.nodeId === options.nodeId)
    }
    if (options.labelId) {
      return steps.findIndex(step => step.metadata?.point?.labelId === options.labelId || step.metadata?.point?.nodeId === options.labelId)
    }
    if (options.entryId) {
      return steps.findIndex(step => step.metadata?.point?.entryId === options.entryId || step.metadata?.point?.nodeId === options.entryId)
    }
    return 0
  }

  private async resolveScriptFactory(record: RuntimeScriptModuleRecord, locale = 'default', packageId = record.packageId) {
    if (record.factory) {
      return record.factory
    }
    if (record.module) {
      return selectScriptFactory(record, record.module)
    }

    const cacheKey = createScriptModuleCacheKey(record.id, locale, packageId, record.version)
    const cached = this.loadedScriptModules.get(cacheKey)
    if (cached) {
      return selectScriptFactory(record, cached)
    }
    if (!this.loader?.loadScriptModule) {
      throw new Error(`Runtime script module "${record.id}" requires a runtime module loader.`)
    }

    const packageRecord = this.requirePackage(packageId)
    const loaded = await this.loader.loadScriptModule(record, this.createLoadContext(packageRecord, locale))
    this.loadedScriptModules.set(cacheKey, loaded)
    return selectScriptFactory(record, loaded)
  }

  private requirePackage(packageId: string): LoadedRuntimePackage {
    const record = this.packages.get(packageId)
    if (!record) {
      throw new Error(`Runtime package "${packageId}" is not loaded.`)
    }
    return record
  }

  private getActiveLocalePackRecords(locale: string, options: EnsureLocalePacksOptions = {}): LoadedRuntimePackage[] {
    const fallbackChain = createLocaleFallbackChain(locale)
    const targetPackageIds = new Set(options.targetPackageIds || [])
    return Array.from(this.packages.values()).filter((record) => {
      const localePack = record.manifest.localePack
      if (record.state.state !== 'active' || !localePack) {
        return false
      }
      if (!fallbackChain.includes(normalizeLocale(localePack.locale))) {
        return false
      }
      if (targetPackageIds.size === 0) {
        return true
      }
      return localePack.targets.some(target =>
        target.kind === 'runtimePackage'
        && targetPackageIds.has(target.id),
      )
    })
  }

  private async loadRequiredPackageFromRegistry(
    packageId: string,
    options: { suspendIfIncompatible?: boolean } = {},
  ): Promise<boolean> {
    if (!this.registry) {
      return false
    }

    const resolved = await this.registry.resolvePackage(packageId, {
      engine: this.engine,
      assets: this.engine.getAssets(),
      requestedPackageId: packageId,
    })
    if (!resolved) {
      return false
    }

    const entry = normalizeRegistryEntry(resolved)
    await this.loadPackageSource(entry.source, entry.options?.bundleName, {
      ...entry.options,
      activate: true,
      suspendIfIncompatible: options.suspendIfIncompatible ?? entry.options?.suspendIfIncompatible,
    }, packageId)
    const state = this.packages.get(packageId)?.state.state
    return state === 'active' || Boolean(options.suspendIfIncompatible && (state === 'disabled' || state === 'incompatible-suspended'))
  }

  private hasActiveDependents(packageId: string): boolean {
    return Array.from(this.packages.values()).some(candidate =>
      candidate.manifest.id !== packageId
      && candidate.state.state === 'active'
      && (candidate.manifest.dependencies || []).includes(packageId),
    )
  }

  private isPackagePinnedInCurrentRuntimeState(packageId: string): boolean {
    const point = this.engine.getStoryPoint()
    if (storyPointRequiresPackage(point, packageId)) {
      return true
    }
    const runtime = this.engine.getRuntimeStateSnapshot()
    if (runtime.sceneRoute?.requiredRuntimePackages?.includes(packageId) || runtime.sceneStack?.some(frame => frame.requiredRuntimePackages.includes(packageId))) {
      return true
    }
    const currentCheckpointId = runtime.currentCheckpointId
    const currentCheckpoint = currentCheckpointId ? this.engine.getCheckpoint(currentCheckpointId) : undefined
    if (storyPointRequiresPackage(currentCheckpoint?.point, packageId) || metadataRequiresPackage(currentCheckpoint?.metadata, packageId)) {
      return true
    }
    if (this.engine.getRuntimeViewRequiredPackageIds().includes(packageId)) {
      return true
    }
    if (runtime.activeLocalePackIds.includes(packageId)) {
      return true
    }
    return false
  }

  private assertPackageNotReferencedByCurrentRuntimeState(packageId: string): void {
    const references: string[] = []
    const point = this.engine.getStoryPoint()
    if (storyPointRequiresPackage(point, packageId)) {
      references.push('current story point')
    }

    const runtime = this.engine.getRuntimeStateSnapshot()
    if (runtime.sceneRoute?.requiredRuntimePackages?.includes(packageId) || runtime.sceneStack?.some(frame => frame.requiredRuntimePackages.includes(packageId)))
      references.push('scene navigation')

    const currentCheckpointId = runtime.currentCheckpointId
    const currentCheckpoint = currentCheckpointId ? this.engine.getCheckpoint(currentCheckpointId) : undefined
    if (
      storyPointRequiresPackage(currentCheckpoint?.point, packageId)
      || metadataRequiresPackage(currentCheckpoint?.metadata, packageId)
    ) {
      references.push(`current checkpoint "${currentCheckpointId}"`)
    }

    if (this.engine.getRuntimeViewRequiredPackageIds().includes(packageId)) {
      references.push('current view projection')
    }

    if (this.engine.getRuntimeStateSnapshot().activeLocalePackIds.includes(packageId)) {
      references.push('current locale')
    }

    if (references.length > 0) {
      throw new Error(`Cannot unload runtime package "${packageId}" because it is referenced by ${references.join(' and ')}. Pass force: true only after moving runtime state away from that package.`)
    }
  }
}

function normalizeTrustGrant(
  result: RuntimeTrustVerificationResult | undefined,
  manifest: RuntimePackageManifest,
  policy: RuntimeTrustPolicy,
): RuntimeTrustGrant {
  const trustLevel = result?.trustLevel ?? 'trusted'
  const executionMode = trustLevel === 'sandboxed' ? 'sandboxed' : result?.executionMode ?? policy.defaultExecutionMode ?? 'direct'
  const policyContentMode = result?.contentPolicy ?? policy.defaultContentPolicy ?? 'unrestricted'
  const contentPolicy: RuntimePackageContentMode
    = policyContentMode === 'additive' || manifest.contentMode === 'additive'
      ? 'additive'
      : 'unrestricted'
  return {
    keyId: result?.keyId ?? manifest.signature?.keyId,
    trustLevel,
    executionMode,
    contentPolicy,
    writableExternalScopes: result?.writableExternalScopes ? [...result.writableExternalScopes] : [],
    sideEffectLimits: {
      ...(policy.defaultSideEffectLimits || {}),
      ...(result?.sideEffectLimits || {}),
    },
  }
}

function normalizeRegistryEntry(entry: string | Uint8Array | RuntimePackageRegistryEntry): RuntimePackageRegistryEntry {
  return (typeof entry === 'string' || entry instanceof Uint8Array) ? { source: entry } : entry
}

function normalizeUpgradeResolution(entry: string | Uint8Array | { source: string | Uint8Array, options?: RuntimePackageUpgradeOptions }) {
  return (typeof entry === 'string' || entry instanceof Uint8Array) ? { source: entry } : entry
}

function uniqueRecords(records: RuntimePackageStateRecord[]): RuntimePackageStateRecord[] {
  const byId = new Map<string, RuntimePackageStateRecord>()
  for (const record of records) {
    byId.set(record.id, { ...record })
  }
  return Array.from(byId.values())
}

function getLocalePackRuntimeTargetIds(manifest: RuntimePackageManifest): string[] {
  return (manifest.localePack?.targets || [])
    .filter(target => target.kind === 'runtimePackage')
    .map(target => target.id)
}

function removeScriptVariantsOwnedByPackage(
  variants: RuntimeScriptModuleRecord['variants'],
  packageId: string,
): RuntimeScriptModuleRecord['variants'] {
  if (!variants) {
    return variants
  }
  let changed = false
  const next: NonNullable<RuntimeScriptModuleRecord['variants']> = {}
  for (const [locale, variant] of Object.entries(variants)) {
    if (variant.runtimePackageId === packageId) {
      changed = true
      continue
    }
    next[locale] = variant
  }
  return changed ? next : variants
}

function createPackageState(
  bundle: DynamicBundleRecord,
  manifest: RuntimePackageManifest,
  state: RuntimePackageStateRecord['state'],
  trustGrant: RuntimeTrustGrant,
): RuntimePackageStateRecord {
  return {
    id: manifest.id,
    version: manifest.version,
    state,
    bundleName: bundle.bundleName,
    compatibility: manifest.compatibility || bundle.compatibility,
    priority: bundle.priority,
    loadedAt: bundle.loadedAt,
    executionMode: trustGrant.executionMode,
    contentMode: trustGrant.contentPolicy,
    activationMode: manifest.activationMode ?? 'eager',
    dependencies: [...(manifest.dependencies || [])],
    scriptModuleIds: (manifest.scripts || []).map(script => script.id),
    sceneIds: (manifest.scenes || []).map(scene => scene.id),
    pluginIds: (manifest.plugins || []).map(plugin => plugin.id),
    uiSurfaceIds: (manifest.uiSurfaces || []).map(surface => surface.id),
    migrationIds: (manifest.storeMigrations || []).map(migration => createMigrationKey(manifest.id, migration)),
    localePack: manifest.localePack ? { ...manifest.localePack, targets: [...manifest.localePack.targets], resourceTypes: [...manifest.localePack.resourceTypes], fallbackLocales: manifest.localePack.fallbackLocales ? [...manifest.localePack.fallbackLocales] : undefined } : undefined,
    contract: manifest.contract,
    sourceSnapshotAssetName: manifest.sourceSnapshotAssetName,
    migrationLineage: manifest.migrationLineage,
  }
}

function selectScriptFactory(record: RuntimeScriptModuleRecord, loaded: Record<string, unknown>) {
  const factory = selectExport(loaded, record.exportName, ['default'])
  if (typeof factory !== 'function') {
    throw new TypeError(`Runtime script module "${record.id}" did not export a GameStep factory.`)
  }
  return factory
}

function isSameLoadedBundle(
  existing: LoadedRuntimePackage | undefined,
  bundle: DynamicBundleRecord,
): boolean {
  if (!existing || existing.state.state === 'unloaded') {
    return false
  }
  const existingKey = existing.bundle.bundleVersionKey || existing.bundle.bundleName
  const loadedKey = bundle.bundleVersionKey || bundle.bundleName
  return existingKey === loadedKey
}

function createSceneFactory(scene: RuntimePackageSceneManifest, value: unknown): SceneFactory | undefined {
  if (isSceneInstance(value)) {
    return () => value
  }
  if (typeof value !== 'function') {
    return undefined
  }
  return async () => {
    const created = isClassLike(value)
      ? new (value as new () => Scene)()
      : await (value as () => Scene | Promise<Scene>)()
    if (!isSceneInstance(created)) {
      throw new Error(`Runtime scene "${scene.id}" factory did not create a Scene.`)
    }
    return created
  }
}

function isSceneInstance(value: unknown): value is Scene {
  return typeof value === 'object'
    && value !== null
    && typeof (value as Scene).name === 'string'
    && typeof (value as Scene).init === 'function'
    && typeof (value as Scene).run === 'function'
}

function isClassLike(value: object): boolean {
  return /^class\s/.test(Function.prototype.toString.call(value))
}

function selectExport(moduleExports: Record<string, unknown>, preferred: string | undefined, fallbacks: string[]): unknown {
  if (preferred && preferred in moduleExports) {
    return moduleExports[preferred]
  }
  for (const fallback of fallbacks) {
    if (fallback in moduleExports) {
      return moduleExports[fallback]
    }
  }
  return undefined
}

function instantiateEnginePlugin(value: unknown): EnginePlugin | undefined {
  if (isEnginePlugin(value)) {
    return value
  }
  if (typeof value === 'function') {
    const plugin = new (value as new () => EnginePlugin)()
    return isEnginePlugin(plugin) ? plugin : undefined
  }
  return undefined
}

function isEnginePlugin(value: unknown): value is EnginePlugin {
  return typeof value === 'object'
    && value !== null
    && typeof (value as EnginePlugin).name === 'string'
    && typeof (value as EnginePlugin).init === 'function'
}

function createMigrationKey(packageId: string, migration: RuntimePackageStoreMigrationManifest): string {
  return `${packageId}:${migration.id}:${migration.version || '1'}`
}

function createScriptModuleCacheKey(moduleId: string, locale: string, packageId: string, version?: string): string {
  return `${moduleId}::${normalizeLocale(locale || 'default')}::${packageId}::${version || '0'}`
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values.filter(Boolean))]
}

function storyPointRequiresPackage(point: { contentPackageId?: string, requiredRuntimePackages?: readonly string[] } | undefined, packageId: string): boolean {
  return point?.contentPackageId === packageId
    || point?.requiredRuntimePackages?.includes(packageId) === true
}

function metadataRequiresPackage(metadata: Record<string, unknown> | undefined, packageId: string): boolean {
  const required = metadata?.requiredRuntimePackages
  return metadata?.contentPackageId === packageId
    || (Array.isArray(required) && required.includes(packageId))
}
