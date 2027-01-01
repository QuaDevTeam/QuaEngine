---
title: "Core runtime API"
description: "Public TypeScript APIs for @quajs/engine, @quajs/store, @quajs/pipeline, @quajs/assets, and @quajs/plugin-discovery."
order: 1
---

This page lists the public TypeScript APIs for QuaEngine's five logic-layer core packages: `@quajs/engine`, `@quajs/store`, `@quajs/pipeline`, `@quajs/assets`, and `@quajs/plugin-discovery`.

---

## `@quajs/engine`

- **Subpath exports**: `.`, `./script-compiler`
- **See also**: [Engine global API](/docs/en/reference/engine) · [Engine plugin system](/docs/en/reference/plugin-system)

### Instantiation and lifecycle

`QuaEngine` supports both singleton access and standalone instances constructed with `new QuaEngine(...)`. Prefer standalone instances for multi-instance embedding, unit tests, and setups that avoid global state:

```ts
import { QuaEngine, initEngine } from '@quajs/engine';

// Standalone isolated instance (does not touch global singleton state)
const engine = new QuaEngine({
  isolated: true,
  assets: { adapter },
  store: { storage: myStorageConfig },
  layout: { orientation: 'landscape' },
  appVersion: '0.3.0',
  project: { id: 'my-story', name: 'My Story' }
});
await engine.init();

// Singleton mode (used by global shortcut helpers)
await initEngine({ assets: { adapter } });
const singleton = QuaEngine.getInstance();
```

| Method / static member | Signature | Notes |
| --- | --- | --- |
| `new QuaEngine(config?)` | `(config?: EngineConfig) => QuaEngine` | Creates an engine instance; `EngineConfig` accepts `isolated`, `assets`, `store` (`{ instance?, storage?, serializer? }`), `pipeline`, `layout`, `plugins`, `lifecycle`, `locale`, `runtimeModuleLoader`, `trustPolicy`, `project`, `appVersion`, and related options |
| `QuaEngine.getInstance` | `(config?: EngineConfig) => QuaEngine` | Returns or creates the global singleton |
| `QuaEngine.peekInstance` | `() => QuaEngine \| null` | Inspects the current global singleton without creating one |
| `QuaEngine.resetInstance` | `() => void` | Resets the global singleton reference (commonly used on embedded teardown and test isolation) |
| `init()` | `() => Promise<void>` | Initializes storage, asset manager, built-in and registered plugins, and event listeners |
| `destroy()` | `() => Promise<void>` | Tears down the active scene, all plugins, Runtime QPK resources, and event subscriptions |
| `hasBeenDestroyed()` | `() => boolean` | Returns whether `destroy()` has completed on this engine instance |
| `use(plugin)` | `<T extends EnginePlugin>(plugin: T) => this` | Registers an engine plugin before or after initialization |
| `useRuntimePlugin(plugin)` | `(plugin: EnginePlugin) => Promise<boolean>` | Installs and starts a plugin after the engine is already initialized |
| `unuse(pluginName)` | `(pluginName: string) => Promise<void>` | Unloads and destroys the named plugin |
| `getPlugin(name)` | `<T>(name: string) => T \| undefined` | Looks up a plugin instance by `name` |
| `getPluginById(id)` | `<T>(id: string) => T \| undefined` | Looks up a plugin instance by stable `id` (such as `'audio'` or `'background'`) |
| `getAllPlugins()` / `hasPlugin(name)` | `() => Map<string, EnginePlugin>` / `(name: string) => boolean` | Queries registered plugins |

### Scenes and resumable navigation

| Method | Signature | Notes |
| --- | --- | --- |
| `registerScene(sceneId, factory)` | `(sceneId: string, factory: SceneFactory) => () => void` | Registers a named scene factory and returns an unregister callback |
| `hasScene(sceneId)` | `(sceneId: string) => boolean` | Checks whether a named scene is registered |
| `loadScene(scene, transition?, enterContext?)` | `(scene: Scene, transition?: SceneTransitionOptions, enterContext?: SceneEnterContext) => Promise<void>` | Destroys the active scene, then initializes and runs the new `Scene` instance |
| `gotoScene(target, onReady?)` | `(target: SceneChoiceTarget, onReady?: () => Promise<void>) => Promise<void>` | Switches to a registered scene, replacing the top of the scene stack |
| `pushScene(target, options?)` | `(target: SceneChoiceTarget, options?: ScenePushOptions) => Promise<void>` | Suspends the current scene and pushes a child scene (menus, minigames, cutscenes) |
| `popScene()` | `() => Promise<void>` | Closes the pushed scene and resumes the suspended scene below it |
| `resetTo(target)` | `(target: SceneChoiceTarget) => Promise<void>` | Clears the scene stack and navigates to the given entry scene |
| `getCurrentSceneName()` | `() => string \| undefined` | Returns the current scene name |
| `getCurrentStepId()` | `() => string \| undefined` | Returns the active step UUID |

Abstract `Scene` base class:

```ts
export abstract class Scene {
  abstract readonly name: string;
  readonly rollbackPolicy?: 'allow' | 'block' | 'custom';
  abstract init(ctx?: SceneEnterContext): void | Promise<void>;
  captureState?(): JsonSerializableRecord;
  abstract run(ctx?: SceneEnterContext): void | Promise<void>;
  onRollback?(ctx: RollbackResolveContext): RollbackResolution | void | Promise<RollbackResolution | void>;
  onBeforeSave?(ctx: SaveLifecycleContext): SaveResolution | void | Promise<SaveResolution | void>;
  onAfterSave?(ctx: SaveLifecycleContext): void | Promise<void>;
  onBeforeLoad?(ctx: LoadLifecycleContext): LoadResolution | void | Promise<LoadResolution | void>;
  onRestore?(ctx: LoadLifecycleContext): void | Promise<void>;
  destroy?(): void | Promise<void>;
}
```

> `SceneManager` owns internal scene lifecycle and stack history; `GameManager` is a higher-level facade delegating scene, dialogue, and save/load calls.

### Dialogue, steps, and view projection writes

| Method | Signature | Notes |
| --- | --- | --- |
| `dialogue(steps, scope?)` | `(steps: GameStep[] \| GameStepFactory<TScope>, scope?: TScope) => Promise<void>` | Runs an array of steps or a QuaScript-compiled step factory in sequence |
| `executeStep(step, options?)` | `(step: GameStep, options?: ExecuteStepOptions) => Promise<void>` | Executes a single `GameStep` |
| `rewind(stepUUID)` | `(stepUUID: string) => Promise<void>` | Rewinds execution to a step UUID |
| `showDialogue(payload)` / `hideDialogue()` | `(payload: DialogueIntent) => Promise<void>` / `() => Promise<void>` | Writes dialogue projection (`characterId`, `characterName`, `speaker`, `text`, `avatar`, `mode`, `typewriter`) or hides the dialogue box |
| `showChoices(choices)` / `clearChoices()` | `(choices: ChoiceIntent[]) => Promise<void>` / `() => Promise<void>` | Displays or clears active choice projections |
| `setDialogueOptions(options)` | `(options: DialogueOptions) => Promise<void>` | Sets default dialogue display and typewriter options |
| `showCharacter` / `hideCharacter` / `moveCharacter` | `(payload: CharacterIntent)` / `(id: string)` / `(id, position)` | Updates character sprite projection state |
| `setCharacterExpression` / `setCharacterSprite` | `(id: string, value?: string) => Promise<void>` | Updates a character's expression or sprite variant key |
| `setBackgroundProjection(background?)` | `(background?: BackgroundIntent) => Promise<void>` | Low-level background projection write path (normally called by `@quajs/plugin-background`) |
| `setAnimationProjection` / `removeAnimationProjection` / `clearAnimationProjections` | `(animation: ActiveAnimationProjection)` / `(id: string)` / `()` | Updates active animation projections (normally called by `@quajs/plugin-animation`) |
| `showUI` / `hideUI` / `updateUI` / `setUiVisible` | `(elementId, config?)` / `(visible: boolean)` | Controls UI overlays and overall UI visibility |
| `applyEffect(effect)` / `clearEffect(id)` | `(effect: EffectIntent)` / `(id: string)` | Adds or clears fullscreen effects (fade, shake, flash, etc.) |
| `setLayoutProjection(layout)` | `(layout: ViewLayoutInput) => Promise<void>` | Sets engine-owned logical stage layout (`'landscape'`, `'portrait'`, or custom aspect ratio / safe area). Open `@quajs/plugin-ui-surface` surfaces compile again for the new stage |
| `setRendererOptions(options)` | `(options: { targetFrameRate?: number }) => Promise<void>` | Sends runtime hints such as target frame rate cap to renderers |
| `getPluginProjection<T>(pluginId)` / `setPluginProjection<T>(pluginId, projection?)` | Reads/writes `view.plugins[pluginId]` | Standard contract for feature plugins to publish readonly view projections |

### Flow control, story points, checkpoints, and jumps

| Group | Methods | Notes |
| --- | --- | --- |
| **Flow control** | `getFlowControlState()`, `setFlowControlOptions(options)`, `setFlowControlMode(mode)`, `setFlowControlPolicy(policy)`, `resetFlowControlPolicy()` | Queries and configures auto-advance, fast-forward, skip mode, and policy restrictions |
| **Flow shortcuts** | `startAuto()` / `stopAuto()`, `startSkip()` / `stopSkip()`, `startFastForward()` / `stopFastForward()` | Starts or stops auto-read, read/all skip, and fast-forward |
| **Story points and checkpoints** | `getStoryPoint()`, `setStoryPoint(point)`, `createCheckpoint(options?)`, `getCheckpoint(id)` | Reads and writes the active `StoryPoint` and named `EngineCheckpoint` records |
| **Jumps and target resolution** | `jumpTo(target, options?)`, `jumpToChoice(choiceId, options?)`, `resolveStoryTarget(target, context?)`, `registerStoryTargetResolver(resolver)` | Jumps by node, label, scene, script module, checkpoint, or package-scoped node |

Target builder helpers (exported directly from `@quajs/engine`):

```ts
import { node, label, scene, script, checkpoint, packageNode, image, defineChoice } from '@quajs/engine';

const choices = [
  defineChoice('Head to the seaside', node('seaside')),
  defineChoice('Enter branch script', script('chapters/ending-a')),
  defineChoice('Jump to DLC node', packageNode('dlc-winter', 'snow-intro')),
  defineChoice('Switch to standalone scene', scene('title'))
];
```

- `node(id, options?)`, `label(id, options?)`, `scene(sceneId, options?)`, `script(moduleId, options?)`, `checkpoint(id)`, `packageNode(packageId, nodeId, options?)`, `isChoiceTarget(value)`
- `image(name, options?)` (builds an asset reference), `resolveQuaText(text, ...)`, `assertSerializableSceneState(value, path?)`, `collectUpcomingAssetHints(...)`

### Rollback and save slots

| Group | Methods | Notes |
| --- | --- | --- |
| **Rollback** | `getRollbackConfig()`, `setRollbackConfig(patch)`, `getRollbackTargets()`, `canRollback()`, `canRollForward()`, `rollback(target?, options?)`, `rollForward(target?, options?)`, `createRollbackAnchor(reason?, metadata?)`, `markRollbackBoundary(reason?, metadata?)`, `fixRollback(metadata?)`, `registerRollbackStore(name, store)`, `unregisterRollbackStore(name)` | Manages rollback window, history anchors, irreversible boundaries, and custom-store rollback synchronization |
| **Save slots** | `saveToSlot(slotId, metadata?, options?)`, `loadFromSlot(slotId, options?)`, `quickSave(metadata?, options?)`, `quickLoad()`, `autoSave(metadata?, options?)`, `listSaveSlots()`, `deleteSaveSlot(slotId)` | Persists and restores save slots (automatically tracks `requiredRuntimePackages`, scope snapshots, disabled records, and optional preview capture) |
| **Custom lifecycle hooks** | `registerLifecycleHooks(hooks: EngineLifecycleHooks)` (and `EngineConfig.lifecycle`) | Shared custom Save, Load, and Rollback hooks for both regular games and Runtime QPKs; see [Custom save, load, and rollback](/docs/en/guides/custom-lifecycle) |
| **Scopes, timers, and RNG** | `defineScope`, `getScopeState`, `getScopeValue`, `setScopeState`, `patchScopeState`, `appendScopeEntry`, `onScopeChange`, `getScopeDescriptors`, `timers`, `createScopedRandom` | Managed scopes with `externalAccess` and `ScopeLifecycleOptions`, engine-owned timers with deterministic `advance()`, and save-synchronized RNG streams |
| **Extensible actions and package APIs** | `registerHostAction`, `requestHostAction`, `registerPackageApi`, `callPackageApi` | Host-governed domain actions and versioned cross-package API dispatch |

### Runtime QPK, script modules, localization, and system accessors

| Group | Methods | Notes |
| --- | --- | --- |
| **Runtime QPK** | `loadRuntimePackage(source, options?)`, `loadRuntimePackageFromBytes(bytes, bundleName?, options?)`, `activateRuntimePackage(packageId)`, `upgradeRuntimePackage(packageId, nextSource, options?)`, `wakeRuntimePackage(packageId)`, `evictDormantPackages(options?)`, `unloadRuntimePackage(packageId, options?)`, `getRuntimePackages()`, `getRuntimePackageManifest(packageId)`, `getPackageSourceSnapshot(packageId)`, `ensureRuntimePackages(packageIds)`, `getCurrentRuntimePackageId()`, `withRuntimePackageContext(packageId, operation)`, `getRuntimeViewRequiredPackageIds()`, `clearRuntimePackageViewState(packageId)`, `getCompatibilityContext()`, `getCompatibilityShims()` | Handles trust checks, four-tier residency, in-place atomic upgrades, incompatible suspension, provenance tracking, and guarded unloading of dynamic QPKs (rejects unloading referenced packages by default; pass `{ force: true }` only for explicit teardown or eviction) |
| **Reversible disables & Fault Boundary** | `disableRuntimeTarget(directive, options?)`, `enableRuntimeTarget(directive, options?)`, `isRuntimeTargetDisabled(kind, id)`, `getDisabledTargets()`, `quarantineRuntimePackage(packageId, phase, error, metadata?)`, `recoverFromFaultedPackage(packageId)`, `getRuntimePackageFaults()` | Target-scoped reversible disable/enable (`disable ≠ unload`) and per-package fault quarantine/recovery |
| **Script modules** | `registerScriptModule(record)`, `runScriptModule(moduleId, scope?, options?)`, `runScriptModuleFrom(moduleId, options?)` | Registers and runs compiled QuaScript modules from a given entry point |
| **Localization (i18n)** | `getLocale()`, `setLocale(locale, options?)`, `ensureLocalePacks(locale, options?)`, `translate(key, options?)` | Switches locale, loads locale packs on demand, and resolves translated strings |
| **State and system** | `getStore()`, `getAssets()`, `getPipeline()`, `getViewState()`, `getRuntimeStateSnapshot()`, `getAppVersion()`, `getProjectInfo()`, `getAssetMetadata(type, assetName)`, `resolveStoryAssetRef(ref)`, `getPlaytimeMs()`, `getPlaytimeState()`, `pausePlaytime(reason?)`, `resumePlaytime(reason?)`, `getGameOverState()`, `endGame(options?)`, `waitFor`, `reportError(error, options?)` | Accesses underlying subsystems, playtime tracking, game-over state, event awaiting, and structured error reporting |

### Global shortcuts and built-in core plugins

The `@quajs/engine` root entry also exports singleton shortcut functions: `initEngine`, `loadScene`, `registerScene`, `dialogue`, `rewind`, `showDialogue`, `hideDialogue`, `showChoices`, `clearChoices`, `setDialogueOptions`, `getStoryPoint`, `setStoryPoint`, `createCheckpoint`, `getCheckpoint`, `jumpTo`, `jumpToChoice`, `resolveStoryTarget`, `registerStoryTargetResolver`, `resolveStoryAssetRef`, `saveToSlot`, `loadFromSlot`, `quickSave`, `quickLoad`, `autoSave`, `listSaveSlots`, `deleteSaveSlot`, `getRollbackConfig`, `setRollbackConfig`, `getRollbackTargets`, `canRollback`, `canRollForward`, `rollback`, `rollForward`, `createRollbackAnchor`, `markRollbackBoundary`, `fixRollback`, `registerRollbackStore`, `unregisterRollbackStore`, `getFlowControlState`, `setFlowControlOptions`, `setFlowControlMode`, `setFlowControlPolicy`, `resetFlowControlPolicy`, `startAuto`/`stopAuto`, `startSkip`/`stopSkip`, `startFastForward`/`stopFastForward`, `loadRuntimePackage`, `activateRuntimePackage`, `unloadRuntimePackage`, `getRuntimePackages`, `registerScriptModule`, `runScriptModule`, `runScriptModuleFrom`, `getLocale`, `setLocale`, `ensureLocalePacks`, `translate`, `t`, `getAssets`, `getPipeline`, `getStore`, `getViewState`, `getAssetMetadata`, `setLayoutProjection`, `setRendererOptions`, `getPluginProjection`, `setPluginProjection`, `waitFor`, `reportError`.

Built-in plugins and plugin authoring primitives:

- `BaseEnginePlugin`, `PluginFramework`, `PluginAPIRegistry`, `getPluginRegistry`, `PluginDiscovery`, `getPluginDiscovery`, `defineAPIFunction`, `defineDecorator`
- `UiOverlayPlugin` (along with `UI_OVERLAY_HOST_SCENE_ID`, `getUiOverlayHostProjection`, `retainUiOverlayHostWithEngine`, `releaseUiOverlayHostWithEngine`)
- `ScreenshotModePlugin`
- `@quajs/engine/script-compiler`: Flow-control decorators (`@FlowControl`, `@FlowControlPolicy`, `@ResetFlowControlPolicy`, `@Skippable`, `@NoSkip`, `@Forwardable`, `@NoForward`, `@AutoAdvanceable`, `@NoAutoAdvance`) and rollback decorators (`@RollbackAnchor`, `@RollbackBoundary`, `@FixRollback`, `@NoRollback`).

---

## `@quajs/store`

- **Subpath exports**: `.`
- **See also**: [Store state and persistence](/docs/en/reference/store)

### `QuaStore`

```ts
import { createStore, configureStorage, MemoryBackend } from '@quajs/store';

configureStorage({ backend: MemoryBackend });

const flags = createStore({
  name: 'flags',
  state: { affection: 0, visitedSeaside: false },
  getters: {
    isCloseFriend: (state) => state.affection >= 5
  },
  mutations: {
    addAffection(state, amount: number) {
      state.affection += amount;
    }
  }
});

flags.commit('addAffection', 2);
const snapId = await flags.snapshot();
```

| Category | Methods | Notes |
| --- | --- | --- |
| **State and commits** | `state`, `getters`, `commit(key, payload?)`, `dispatch(key, payload?)`, `replaceState(nextState)`, `reset()`, `getName()`, `getState()` | Synchronous `mutation`, asynchronous `action`, and whole-state replacement; `getters` exposes a readonly proxy |
| **Snapshots** | `snapshot(id?)`, `restore(snapshotId, options?)`, `restoreIfExists(snapshotId, options?)`, `deleteSnapshot(snapshotId)` | Captures, restores (returning `false` from `restoreIfExists` when absent), and deletes snapshots for a single store |
| **Save slots and previews** | `saveToSlot(input)`, `patchSlotPreview(slotId, patch)`, `loadFromSlot(slotId, options?)`, `deleteSlot(slotId)`, `listSlots()`, `getSlot(slotId)`, `getSlotPreview(slotId, options?)`, `getSlotPreviews(slotIds, options?)`, `hasSlot(slotId)` | Reads and writes persisted game save slots and thumbnail previews (`Bytes` / `DataUrl`) |
| **Serialization** | `exportSaveData(options?)`, `importSaveData(data, options?)`, `serializeState()`, `deserializeState(serialized)`, `restoreSerializedState(serialized)`, `getSerializer()` | Custom state serializers (default `jsonStateSerializer`) and raw save import/export |

### `QuaStoreManager`, `StorageManager`, and global helpers

- **Static manager `QuaStoreManager`**: `configureStorage(config)`, `configureSerialization(serializer)`, `createStore(opts)`, `register(name, store)`, `unregister(name)`, `getStore(name)`, `listStores()`, `hasStore(name)`, `getStoreCount()`, `resetStore(name)`, `resetAllStores()`, `snapshot(...)` / `snapshotStore` / `snapshotStores` / `snapshotAll`, `restore(...)` / `restoreStore` / `restoreStores` / `restoreAll`, `getSnapshot`, `listSnapshots`, `deleteSnapshot`, `clearSnapshots`, `clearAllSnapshots`, `getGlobalStorageManager()`, `resetStorageManager()`.
- **Shortcut helpers**: `createStore`, `useStore(name)`, `commit('storeName/mutation', payload?)`, `dispatch('storeName/action', payload?)`, `configureStorage`, `configureSerialization`, `snapshot*`, `restore*`, `jsonStateSerializer`, `assertStateSerializer`.
- **Storage layer**: `StorageManager` (supports `transaction(mode, action)`, middleware via `addMiddleware` / `removeMiddleware`, and separate storage for slot indexes, payloads, and previews) plus the built-in `MemoryBackend`.

---

## `@quajs/pipeline`

- **Subpath exports**: `.`
- **See also**: [Pipeline event bus](/docs/en/reference/pipeline)

```ts
import { Pipeline } from '@quajs/pipeline';

const pipeline = new Pipeline();
pipeline.addMiddleware(async (ctx, next) => {
  // Intercept, log, or block events before dispatch
  await next();
});
pipeline.on('user/advance', (ctx) => {
  console.log(ctx.event.type, ctx.event.payload);
});
await pipeline.emit('user/advance', { source: 'keyboard' });
```

| Symbol | Core methods / members | Notes |
| --- | --- | --- |
| `Pipeline` | `setTransport(transport)`, `getTransport()`, `addMiddleware(mw)`, `removeMiddleware(mw)`, `clearMiddlewares()`, `use(plugin)`, `on(type, listener)`, `off(type, listener)`, `removeAllListeners(type?)`, `emit(type, payload)`, `receive(event)`, `getEventTypes()`, `getListenerCount(type)` | Supports `'*'` wildcard listeners, async middleware chains, and pluggable `PipelineTransport` implementations (such as worker or native script bridge transports) |
| `LocalPipelineTransport` | `name = 'local'` | Default in-process synchronous dispatch transport |
| `Middleware<T>` | `constructor(eventTypes?)`, `setup?(pipeline)`, `abstract handle(ctx, next)`, `toFunction()` | Class-based middleware base |
| `Plugin` | `abstract readonly name`, `abstract setup(pipeline)`, `install(pipeline)` | Pipeline plugin base class |

---

## `@quajs/assets`

- **Subpath exports**: `.` (platform-neutral, bytes-first; no browser `Blob`, `fetch`, `IndexedDB`, or WebCrypto dependencies)
- **See also**: [QuaAssets resource runtime](/docs/en/reference/assets) · [Assets and bundling guide](/docs/en/guides/assets)

```ts
import { QuaAssets } from '@quajs/assets';
import { createMemoryAssetsAdapter } from '@quajs/assets-memory';

const assets = new QuaAssets({
  adapter: createMemoryAssetsAdapter(),
  locale: 'zh-CN'
});
await assets.initialize();
await assets.loadBundle('main');
const bytes = await assets.getBytes('images', 'backgrounds/sunset.png');
```

| Group | Methods | Notes |
| --- | --- | --- |
| **Lifecycle** | `initialize()`, `cleanup()` | Initializes storage, runtime adapter, and registered asset plugins |
| **Static and workspace bundles** | `checkLatest(indexFile?)`, `loadBundle(bundleName, options?)`, `loadWorkspaceBundles(index, names?, options?)`, `getBundleManifest(name)`, `getBundleStatus(name)`, `getAllBundleStatuses()` | Loads and validates standard QPK/ZIP bundles and multi-bundle workspace indexes |
| **Dynamic Runtime QPK** | `loadDynamicBundle(bundleNameOrUrl, options?)`, `unloadDynamicBundle(bundleNameOrPackageId, options?)`, `getMountedBundles()`, `setAssetAliases(aliases)`, `addAssetAlias(from, to)`, `getAssetAliases()` | Mounts and unmounts side-by-side runtime bundles (retiring an inactive superseded `versionKey` preserves the active replacement and its asset routing; `{ promotePrevious: true }` promotes a cached version of the same logical bundle) with an O(1) asset routing index, cache-first lookup, and compatibility aliases. Dynamic bundles stay cached but inactive after a restart |
| **Signing and compatibility helpers** | `QUA_RUNTIME_SIGNATURE_ALGORITHM` (`ecdsa-p384-sha384`), `QUA_RUNTIME_SIGNATURE_RAW_BYTES` (`96`), `createRuntimePackageSignaturePayload`, `createRuntimePackageSignatureBytes`, `createRuntimeSurfaceKey`, `isValidRuntimeSurfaceKey`, `detectAdditiveAssetCollisions`, `evaluateCompatibility`, `satisfiesSemverConstraint` | Shared P-384 canonical payload encoding, colon-free `surfaceKey` checks, `additive` asset collision detection, and semver compatibility evaluation |
| **Incremental patches** | `applyPatch(patch, targetBundle, options?)`, `previewPatch(patch, targetBundle)`, `getAvailablePatches(bundle, version?)`, `canApplyPatch(patch, targetBundle)` | Applies binary diff patches to existing static bundles |
| **Byte and structured reads** | `getAsset(type, name, options?)`, `getBytes(type, name, options?)`, `getText(type, name, options?)`, `getJSON<T>(type, name, options?)`, `hasAsset(type, name, options?)`, `getMediaMetadata(type, name, options?)`, `getAssetBatch(type, names, options?)`, `getAssetManifestRecord(type, name, options?)`, `preloadAssets(requests)` | Supports package-scoped resolution via `contentPackageId` and `requiredRuntimePackages` |
| **Localization** | `setLocale(locale)`, `getLocale()`, `getI18nCatalog(namespace?, options?)`, `translate(key, input?)` | Built-in locale fallback chain (`createLocaleFallbackChain`) and catalog merging |
| **Providers and cache** | `getProvider()`, `setProvider(provider?)`, `checkAssetUpdates()`, `applyAssetUpdate(update)`, `registerPlugin(plugin)`, `clearBundleCache(name)`, `clearAllCache()`, `getCacheStats()`, `on(event, listener)`, `off(event, listener)` | Hosts dev VFS providers, decryption/warming plugins (`XORDecryptionPlugin`, `CacheWarmingPlugin`), and hot-update notifications. `isAssetAffectedByChange(change, type, name)` checks an `asset:changed` event |

Key contract types: `AssetRuntimeAdapter` (combining `AssetStorage`, `AssetFetcher`, `AssetCrypto`, `AssetCodec`), `AssetProvider`, `AssetData`, `AssetType`, `BundleManifest`, `WorkspaceBundleIndex`, `DynamicBundleRecord`, `RuntimePackageManifest`, `RuntimeLocalePackManifest`, and `QuaAssetsError` (subclasses `AssetNotFoundError`, `BundleLoadError`, `IntegrityError`).

---

## `@quajs/plugin-discovery`

- **Subpath exports**: `.`
- Used by the script compiler, Vite plugin, and language server to discover official and third-party plugins declaring a `quajs` field in project dependencies.

| Function | Signature | Notes |
| --- | --- | --- |
| `discoverPlugins` / `discoverPluginsSync` | `(projectRoot?: string) => Promise<PluginConfig[]> \| PluginConfig[]` | Scans project plugin manifests and returns normalized configurations |
| `getDiscoveredDecoratorMappings` / `getDiscoveredDecoratorMappingsSync` | `(projectRoot?: string) => Promise<DecoratorMapping> \| DecoratorMapping` | Merges QuaScript decorator mappings across all discovered plugins |
| `getDiscoveredLanguageContributions` | `(projectRoot?: string) => Promise<QuaPluginLanguageContribution>` | Collects decorator completion and hover metadata for the language server |
| `loadPlugin` / `getAvailablePlugins` | `(pluginName, projectRoot?)` / `(projectRoot?)` | Loads a single plugin config by name or lists all discovered plugins |
| `validatePluginConfig` / `mergeDecoratorMappings` | Validates plugin metadata and merges decorator mapping tables | Checks metadata completeness and flags mapping conflicts |
