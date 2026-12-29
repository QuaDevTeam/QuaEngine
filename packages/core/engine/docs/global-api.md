# Global API Reference

The global API provides a convenient way to interact with the QuaEngine without directly managing engine instances. All functions operate on a singleton engine instance that must be initialized before use.

## Initialization

### `initEngine(config?: EngineConfig): Promise<void>`

Initializes the global QuaEngine instance with configuration.

**Parameters:**

- `config` (optional): `EngineConfig` object for the engine (`assets` is required on first initialization)

**Returns:** Promise that resolves when initialization is complete

**Example:**

```typescript
import { initEngine } from '@quajs/engine'

await initEngine({
  assets: { adapter },
})
```

## Scene Management

### `loadScene(scene: Scene, transition?: SceneTransitionOptions, enterContext?: SceneEnterContext): Promise<void>`

Loads and activates a new scene in the game.

**Parameters:**

- `scene`: Scene object containing scene data and configuration
- `transition` (optional): Scene transition intent. Set `waitForRenderer: true` to wait for a renderer `scene/ready` acknowledgement before running the scene.
- `enterContext` (optional): Entry metadata passed to `scene.init(ctx)` and `scene.run(ctx)`.

**Returns:** Promise that resolves when the scene is loaded

**Example:**

```typescript
import { loadScene, Scene } from '@quajs/engine'

class OpeningScene extends Scene {
  readonly name = 'opening'

  init(): void {}

  async run(): Promise<void> {
    // Run scene dialogue and staging here.
  }
}

await loadScene(new OpeningScene())
```

### `getCurrentSceneName(): string | undefined`

Gets the name of the currently active scene.

**Returns:** Current scene name or undefined if no scene is loaded

## Dialogue System

### `dialogue(steps: GameStep[] | GameStepFactory<TScope>, scope?: TScope): Promise<void>`

Executes a sequence of dialogue steps, a step factory, or an imported `.qs` module.

**Parameters:**

- `steps`: Array of `GameStep` objects or a `GameStepFactory` (such as an imported `.qs` scene)
- `scope` (optional): Input scope passed to a `GameStepFactory`

**Returns:** Promise that resolves when the dialogue sequence completes

**Example:**

```typescript
import { dialogue } from '@quajs/engine'
import opening from './scenes/opening.qs'

await dialogue(opening, { playerName: 'Player' })

// Or pass explicit GameStep objects directly:
await dialogue([
  {
    uuid: 'step-1',
    run: async (ctx) => {
      await ctx.engine.showDialogue({
        characterId: 'protagonist',
        characterName: 'Protagonist',
        text: 'Hello world!',
      })
    },
  },
])
```

### `rewind(stepUUID: string): Promise<void>`

Rewinds the game state to a specific step.

**Parameters:**

- `stepUUID`: Unique identifier of the step to rewind to

**Returns:** Promise that resolves when rewind is complete

### `getCurrentStepId(): string | undefined`

Gets the ID of the current dialogue step.

**Returns:** Current step ID or undefined if no step is active

## Flow Control

Flow control is engine-owned narrative execution behavior. Renderers may request modes through `@quajs/pipeline`, but skip, fast-forward, and auto-advance decisions are resolved by engine state.

### `setFlowControlMode(mode: 'normal' | 'auto' | 'skip' | 'fast-forward'): Promise<void>`

Sets the active flow mode. `skip`, `fast-forward`, and `auto` synthesize `user/advance` only when the current flow policy allows it.

### `setFlowControlPolicy(policy: FlowControlPolicy): Promise<void>`

Sets per-segment flow policy.

```typescript
await setFlowControlPolicy({
  skippable: false,
  fastForwardable: false,
})
```

### `setFlowControlOptions(options: FlowControlRuntimeOptions): Promise<void>`

Sets engine-level flow control options such as `skipMode` and auto-advance timing. `skipMode: 'read'` only skips previously advanced story points; `skipMode: 'all'` skips any skippable segment.

QuaScript supports flow control decorators:

```typescript
qs`
@Skippable(false)
@NoSkip
@Forwardable(false)
@NoForward
Alice: This line cannot be skipped or fast-forwarded.

@ResetFlowControlPolicy
Alice: Flow control policy resets here.
`
```

## Audio Plugin

Audio playback is no longer an engine-core API. Engine state only carries the plugin projection lane under `view.plugins.audio`, while real Web decoding and playback live in `@quajs/renderer-web/audio` and framework adapters such as `@quajs/renderer-vue/plugins/audio`, `@quajs/renderer-react/plugins/audio`, and `@quajs/renderer-svelte/plugins/audio`.

For chapter-aware BGM, voice playback, SFX, ambient audio, spatialization, room acoustics, and live effects, use `@quajs/plugin-audio` decorators and helpers such as `@AudioChapter`, `@PlayVoice`, `@PlayBGM`, `@PlaySFX`, `@PlayAmbient`, `@SetAudioGain`, `@SetAudioEq`, `@SetAudioPlaybackRate`, `@SetAudioAutomation`, `@SetAudioSpatial`, `@SetAudioListener`, `@SetAudioRoom`, `@SetAudioEffect`, and `@ClearAudioEffect`.

**Example:**

```typescript
import { AudioPlugin, playBGMWithEngine } from '@quajs/plugin-audio'

const audio = new AudioPlugin()
engine.use(audio)
await engine.init()

await playBGMWithEngine(engine, 'bgm/theme.ogg', { loop: true, fadeInMs: 500 })
```

## Story Graph And Chapter Select

Story graph behavior is provided by `@quajs/plugin-story-graph`, not engine core. Use it for route/lane/timeline metadata, story events, jump resolution, node unlock state, and chapter select projection.

```typescript
import {
  StoryGraphPlugin,
} from '@quajs/plugin-story-graph'

const storyGraph = new StoryGraphPlugin()
engine.use(storyGraph)
await engine.init()

const chapterSelect = storyGraph.getChapterSelectProjection()
await storyGraph.jumpToChapterSelectNode('opening')
```

Chapter select is derived from graph nodes marked with `chapterSelect` plus `unlockedNodes`; it is not an engine-core UI. The story graph package owns spoiler-safe locked projections and entry locking, while renderers only display the projected chapter select nodes.

## Inventory Plugin

Inventory behavior is provided by `@quajs/plugin-inventory`, not engine core. It stores item definitions in plugin runtime state and profile quantities in `QuaStore` profile snapshots that do not roll back with story saves.

```typescript
import {
  InventoryPlugin,
} from '@quajs/plugin-inventory'

const inventory = new InventoryPlugin()
engine.use(inventory)
await engine.init()

await inventory.registerItem({ id: 'old-key', title: 'Old Key' })
await inventory.grantItem('old-key')
```

## Save System

### `saveToSlot(slotId: string, metadata?: SlotMetadata, options?: SaveToSlotOptions): Promise<void>`

Saves the current game state to a specific save slot.

**Parameters:**

- `slotId`: Unique identifier for the save slot
- `metadata` (optional): Save file metadata (`SlotMetadata`) including:
  - `name?: string` - Display name for the save
  - `sceneName?: string` - Current scene name
  - `stepId?: string` - Current step ID
  - `playtime?: number` - Total playtime in milliseconds
  - `[key: string]: unknown` - Additional custom metadata
- `options` (optional): Save behavior overrides (`SaveToSlotOptions`) including:
  - `reason?: 'save' | 'quickSave' | 'autoSave'`
  - `preview?: { mode?: 'disabled' | 'provided' | 'renderer-capture'; transaction?: 'sync' | 'async-clone'; policy?: { uiMode?: 'full' | 'hide-overlays' | 'scene-only' | 'custom'; format?: 'image/webp' | 'image/png' | 'image/jpeg'; quality?: number; maxWidth?: number; maxHeight?: number; pixelRatio?: number; background?: string | null; timeoutMs?: number }; image?: { kind: 'bytes' | 'data-url'; ... } }`

**Returns:** Promise that resolves when save is complete

**Example:**

```typescript
import { saveToSlot } from '@quajs/engine'

await saveToSlot('slot1', {
  name: 'Chapter 1 Complete',
  playtime: 3600000, // 1 hour
  sceneName: 'ending_scene',
}, {
  preview: {
    mode: 'renderer-capture',
    transaction: 'sync',
    policy: {
      uiMode: 'hide-overlays',
      format: 'image/webp',
      maxWidth: 480,
    },
  },
})
```

### `loadFromSlot(slotId: string, options?: LoadSlotOptions): Promise<void>`

Loads a game state from a save slot.

**Parameters:**

- `slotId`: Unique identifier for the save slot to load
- `options` (optional): Loading options (`LoadSlotOptions`)
  - `force?: boolean` - Force load even if validation fails
  - `reason?: string` - Optional reason tag recorded for load lifecycle observers

**Returns:** Promise that resolves when load is complete

**Example:**

```typescript
import { loadFromSlot } from '@quajs/engine'

await loadFromSlot('slot1', { force: false })
```

Additional global save helpers exported by `@quajs/engine` include `quickSave`, `quickLoad`, `autoSave`, `listSaveSlots`, and `deleteSaveSlot`.

## Additional Global API Groups

`@quajs/engine` also exports global singleton shortcuts for:

- **Scene & Script Modules**: `registerScene`, `registerScriptModule`, `runScriptModule`, `runScriptModuleFrom`
- **Runtime QPK Packages**: `loadRuntimePackage`, `activateRuntimePackage`, `unloadRuntimePackage`, `getRuntimePackages` (with instance methods `loadRuntimePackageFromBytes`, `upgradeRuntimePackage`, `wakeRuntimePackage`, `evictDormantPackages`, `disableRuntimeTarget`, `enableRuntimeTarget`, `isRuntimeTargetDisabled`, `getDisabledTargets`, `quarantineRuntimePackage`, `recoverFromFaultedPackage`, `getRuntimePackageFaults` on `QuaEngine`)
- **Scoped State, Timers & Extensible Actions**: `QuaEngine` instances expose `defineScope` / `getScopeState` / `getScopeValue` / `setScopeState` / `patchScopeState` / `appendScopeEntry` / `onScopeChange` / `getScopeDescriptors`, `timers` (`setTimeout`/`setInterval`/`clearByOwner`/`advance`), `createScopedRandom`, `registerHostAction` / `requestHostAction`, `registerPackageApi` / `callPackageApi`, and `registerLifecycleHooks`
- **Story Points, Checkpoints & Jumping**: `getStoryPoint`, `setStoryPoint`, `createCheckpoint`, `getCheckpoint`, `jumpTo`, `jumpToChoice`, `resolveStoryTarget`, `registerStoryTargetResolver`, `resolveStoryAssetRef`
- **Rollback**: `getRollbackConfig`, `setRollbackConfig`, `getRollbackTargets`, `canRollback`, `canRollForward`, `rollback`, `rollForward`, `createRollbackAnchor`, `markRollbackBoundary`, `fixRollback`, `registerRollbackStore`, `unregisterRollbackStore`
- **Dialogue, Choices & Flow Control**: `showDialogue`, `hideDialogue`, `showChoices`, `clearChoices`, `setDialogueOptions`, `getFlowControlState`, `resetFlowControlPolicy`, `startAuto`/`stopAuto`, `startSkip`/`stopSkip`, `startFastForward`/`stopFastForward`
- **Localization & Accessors**: `getLocale`, `setLocale`, `ensureLocalePacks`, `translate`, `t`, `getAssets`, `getPipeline`, `getViewState`, `setLayoutProjection`, `setRendererOptions`, `getPluginProjection`, `setPluginProjection`, `waitFor`, `reportError`

## Asset Management

### `getAssetMetadata(type: AssetType, assetName: string): Promise<any>`

Retrieves metadata for a specific asset.

**Parameters:**

- `type`: Asset type (`'audio' | 'images' | 'characters' | 'video' | 'fonts' | 'scripts' | 'data'`)
- `assetName`: Name of the asset

**Returns:** Promise that resolves with the asset metadata

**Example:**

```typescript
import { getAssetMetadata } from '@quajs/engine'

const audioMeta = await getAssetMetadata('audio', 'bgm_theme')
const imageMeta = await getAssetMetadata('images', 'character_portrait')
```

## State Management

### `getStore()`

Gets the engine's store instance for direct state access.

**Returns:** Store instance

**Example:**

```typescript
import { getStore } from '@quajs/engine'

const store = getStore()
const currentState = store.getState()
```

## Error Handling

All global API functions will throw an error if the engine has not been initialized. Always call `initEngine()` before using any other global API functions.

```typescript
import { initEngine, loadScene } from '@quajs/engine'

try {
  await initEngine({ assets: { adapter } })
  await loadScene(myScene)
}
catch (error) {
  console.error('Engine error:', error)
}
```

## Type Definitions

The global API uses several TypeScript interfaces:

- `Scene`: Scene configuration object
- `GameStep`: Individual dialogue/game step
- `ViewPluginProjectionMap`: Plugin-owned view projection map
- `Audio` behavior: use `@quajs/plugin-audio`
- `Story graph` behavior: use `@quajs/plugin-story-graph`
- `Inventory` behavior: use `@quajs/plugin-inventory`
- `UI Surface` behavior: use `@quajs/plugin-ui-surface` for logic-layer QuaUI TSX/QSS surface projections

These types are exported from the core engine types module.
