---
title: "Render contracts and renderer API"
description: "Event contracts, logical stage layout, @quajs/renderer-web, framework adapters, and shared scene renderer APIs."
order: 2
---

QuaEngine's render stack has three layers: target-neutral contracts (`@quajs/render-core`), the Web or shared scene runtime, and thin adapters for UI frameworks or game engines. Renderers do not own authoritative game state—they project readonly view state from `@quajs/render-core` and send player intents back through `@quajs/pipeline`.

---

## `@quajs/render-core`

- **Subpath exports**: `.`

### Logic-to-render events (`LogicToRenderEvents`)

| Category | Enum members | Typical use |
| --- | --- | --- |
| **Scene and global** | `SCENE_INIT`, `SCENE_CHANGE`, `SCENE_DESTROY`, `GAME_OVER`, `VIEW_UPDATE` | Scene lifecycle transitions, full-frame view projection broadcasts, and game-over notifications |
| **Background and dialogue** | `BACKGROUND_SET`, `BACKGROUND_PREPARE`, `BACKGROUND_CLEAR`, `DIALOGUE_SHOW`, `DIALOGUE_HIDE`, `DIALOGUE_UPDATE`, `DIALOGUE_CHOICE` | Background preloading/switching, dialogue text updates, and choice presentation |
| **Characters and UI** | `CHARACTER_SHOW`, `CHARACTER_HIDE`, `CHARACTER_MOVE`, `CHARACTER_EXPRESSION`, `CHARACTER_SPRITE`, `UI_SHOW`, `UI_HIDE`, `UI_UPDATE` | Sprite enter/exit/move/variant switches and overlay visibility updates |
| **Effects and saves** | `EFFECT_FADE_IN`, `EFFECT_FADE_OUT`, `EFFECT_SHAKE`, `EFFECT_FLASH`, `GAME_SAVE`, `SLOT_UPDATED`, `SAVE_PREVIEW_CAPTURE_REQUEST`, `GAME_LOAD`, `GAME_PAUSE`, `GAME_RESUME` | Fullscreen transitions, save notifications, save thumbnail capture requests, and pause/resume |
| **Assets and system** | `ASSET_CHANGED`, `RUNTIME_PACKAGE_PLUGIN`, `RUNTIME_PACKAGE_UNLOAD`, `RUNTIME_PACKAGE_FAULT`, `RUNTIME_PACKAGE_UPGRADE_REQUIRED`, `SYSTEM_MESSAGE`, `SYSTEM_ERROR` | Dev hot-reloads, Runtime QPK renderer plugin load/unload/fault/upgrade-required notifications, and error reporting |

### Render-to-logic events (`RenderToLogicEvents`)

| Category | Enum members | Typical use |
| --- | --- | --- |
| **Player input and progression** | `USER_CLICK`, `USER_KEY_PRESS`, `USER_INPUT_COMMAND`, `USER_TEXT_INPUT`, `USER_ADVANCE`, `USER_CHOICE_SELECT` | Pointer clicks, key presses, gamepad/abstract input commands, text input, story advance, and choice selection |
| **Flow-control requests** | `FLOW_CONTROL_SET_MODE_REQUEST`, `FLOW_CONTROL_START_AUTO_REQUEST`, `FLOW_CONTROL_STOP_AUTO_REQUEST`, `FLOW_CONTROL_START_SKIP_REQUEST`, `FLOW_CONTROL_STOP_SKIP_REQUEST`, `FLOW_CONTROL_START_FAST_FORWARD_REQUEST`, `FLOW_CONTROL_STOP_FAST_FORWARD_REQUEST` | HUD buttons or hotkeys toggling auto-read, skip, and fast-forward modes |
| **Save and UI intents** | `GAME_SAVE_REQUEST`, `SAVE_PREVIEW_CAPTURE_RESULT`, `SAVE_PREVIEW_CAPTURE_ERROR`, `GAME_LOAD_REQUEST`, `UI_INTENT`, `UI_REQUEST_OPEN`, `UI_REQUEST_CLOSE`, `UI_REQUEST_UPDATE` | Save/load requests, captured thumbnail bytes, and overlay interaction intents |
| **Window and readiness callbacks** | `WINDOW_FOCUS`, `WINDOW_BLUR`, `ASSET_LOADED`, `ASSET_ERROR`, `RENDER_ERROR`, `RENDER_READY`, `RENDER_DESTROYED`, `SCENE_READY`, `VIDEO_RESULT`, `BACKGROUND_READY`, `EMBED_EVENT` | Focus changes, background/video/scene readiness acknowledgments, `<Embed>` slot events, and render error reports |

### Typed pipeline helpers

```ts
import {
  emitLogicToRender,
  emitRenderToLogic,
  LogicToRenderEvents,
  onLogicToRender,
  onRenderToLogic,
  RenderToLogicEvents,
  waitForPipelineEvent
} from '@quajs/render-core'

const dispose = onLogicToRender(pipeline, LogicToRenderEvents.VIEW_UPDATE, (payload) => {
  console.log(payload.view.dialogue?.text)
})

await emitRenderToLogic(pipeline, RenderToLogicEvents.USER_ADVANCE, { source: 'pointer' })
const ready = await waitForPipelineEvent(pipeline, RenderToLogicEvents.RENDER_READY, undefined, { timeout: 5000 })
dispose()
```

### Logical stage layout and coordinate conversion

All renderers share the same uniform letterboxed scaling math—never cropping the stage or changing its logical width to fill the container:

| Symbol | Signature / value | Notes |
| --- | --- | --- |
| `QUA_LANDSCAPE_LAYOUT` | `1920 × 1080` (`16:9`) | Official landscape logical stage preset |
| `QUA_PORTRAIT_LAYOUT` | `1080 × 2340` (`9:19.5`) | Official mobile-first portrait logical stage preset |
| `QUA_LAYOUT_PRESETS` | `{ landscape, portrait }` | Preset lookup map |
| `createViewLayoutProjection(input?)` | `(input?: ViewLayoutInput) => ViewLayoutProjection` | Builds an engine layout projection from a preset or custom aspect ratio |
| `resolveStageLayout(layout, container?)` | `(layout, container?) => ResolvedStageLayout` | Computes viewport offset, `scale = min(w / logicalW, h / logicalH)`, and safe area |
| `clientPointToStageLogical(layout, point, containerRect?)` | `(...) => StageHitTestPoint` | Converts client/screen coordinates to logical stage coordinates for hit testing |
| `stageLogicalToClientPoint(layout, point, containerRect?)` | `(...) => StageClientPoint` | Converts logical stage coordinates back to client coordinates |

### View projections, animation evaluation, overlays, and UI skins

- **Core view and flow-control projections**: `QuaViewProjection` (combines `layout`, `background`, `characters`, `dialogue`, `choices`, `ui`, `effects`, `animations`, `flowControl`, `renderer`, and `plugins`), `createFlowControlProjection`, `QUA_DEFAULT_FLOW_CONTROL_POLICY`, `QUA_DEFAULT_FLOW_CONTROL_TIMINGS`.
- **Renderer actions and plugin host**: `createRendererActions(getPipeline, options?)`, `RendererPluginHost`, `createNoopSavePreviewCaptureResponder`, `createTestSavePreviewCaptureResponder`.
- **Frame projection evaluators**: `projectBackground`, `projectCharacter`, `projectCharacters`, `projectDialogue`, `projectChoices`, `projectEffect`, `projectAudioProjection`, `projectLayerShaders`, `projectMotionTarget`, `projectRichText`, `projectStageMotion`, `projectUiOverlay`, `resolveBackgroundLayers`, `applyTrackValues`, `collectTrackValues`, `easeProgress`.
- **Overlay stacking and default chrome**: `DEFAULT_OVERLAY_STACK_PRIORITIES`, `DEFAULT_UI_OVERLAY_Z_INDEXES`, `OVERLAY_STACK_Z_INDEX_STRIDE`, `resolveActiveUiSceneProjection`, `resolveOverlayStackPlacement`, `resolveUiOverlayStackPlacement`, `compareOverlayStackPlacement`, `uiSceneAllowsDefaultChrome`, `uiSceneAllowsDialogueChrome`, `uiSceneAllowsHudChrome`, `viewAllowsDefaultChrome`, `viewAllowsDialogueChrome`, `viewAllowsHudChrome`.
- **Shared QUI feature surfaces and product UI helpers**: `matchesQuiSurfaceKey`, `createUiFeatureSurfaceOverlays`, `resolveUiFeatureIntent`, `UiFeatureSurfaceOverlay` (including `pageTransition` and `safeAreaAnchor`), `choice` / `save` / `settings` intent builders, `createMenuActionPresentation`, `createSaveSlotGrid`.
- **Rich text and errors**: `isRichTextDocument`, `richTextToPlainText`, `splitGraphemes`, `normalizeQuaError`, `createQuaErrorPayload`.
- **Nine-slice UI skin resolution**: `getUiSkinDefaults`, `getUiSkinProjection`, `resolveSpriteSkin`, `resolveUiSkinReference`, `resolveUiChoiceSkinReference`, `resolveUiControlSkinReference`, `resolveUiOverlaySkinReference`, `resolveUiSkinState`, `resolveUiThemeId`.

---

## `@quajs/renderer-web`

- **Subpath exports**: `.`, `./audio`, `./devtools`, `./dom`, `./framework-host`, `./input`, `./qui`, `./react`, `./save-preview`, `./save-preview-capture`, `./skin`, plus 24 `./plugins/*` subentries.
- **See also**: [Web renderer](/docs/en/reference/renderer-web)

### Root controller and host

```ts
import { createQuaWebDomRenderer } from '@quajs/renderer-web'
import { createVisualNovelWebRendererPlugins } from '@quajs/renderer-web/plugins/preset'

const renderer = createQuaWebDomRenderer({
  container: document.getElementById('app')!,
  pipeline: engine.getPipeline(),
  assets: engine.getAssets(),
  initialView: engine.getViewState(),
  plugins: createVisualNovelWebRendererPlugins()
})
await renderer.mount()
```

| Symbol | Core methods / purpose |
| --- | --- |
| `QuaWebRendererController` / `createQuaWebRendererController(options)` | Framework-neutral state controller: `start()`, `destroy()`, `getSnapshot()`, `subscribe(listener)` (compatible with React `useSyncExternalStore`), `getPipeline()`, `setPipeline()` (async), `getRuntimePlugins()`, `getAssets()`, `getViewState()`, `registerAdvanceInterceptor()`, `actions`, `refresh()`, `reportError()` |
| `QuaWebDomRenderer` / `createQuaWebDomRenderer(options)` | Native DOM stage renderer: async `mount()`, async `unmount()`, `render()`, `controller` |
| `QuaWebDomRendererHost` / `createQuaWebDomRendererHost(options)` | Shared DOM host wrapper reused by the Vue, React, and Svelte adapters |
| `createRendererInputController` & default bindings | `createDefaultRendererInputBindings`, `createDefaultKeyboardInputBindings`, `createDefaultPointerInputBindings`, `createDefaultGamepadInputBindings` |
| Stage CSS and viewport observers | `observeStageViewportEnvironment`, `readCssSafeAreaInsets`, `readDevicePixelRatio`, `rendererRootStyle`, `stageFrameStyle`, `stageViewportStyle`, `stageContentStyle`, `stageSceneStyle`, `stagePlaneStyle`, `stageSafeAreaStyle` |
| Assets, video, and QuaLix URL management | `WebAssetUrlHandle`, `bindWebVideoElementSource`, `detachWebVideoElementSource`, `getQuaLixBytesForAssetUrl`, `isQuaLixAssetUrl`, `getAssetWithTargetPackages`, `getJSONWithTargetPackages`, `getWebAssetMemoryEntries`, `getWebAssetMemoryStats`, `runtimePackageCandidatesFromMetadata` |
| Staging runtime helpers | `DialogueTypewriterRuntime`, `sliceRichTextContent`, `DialoguePresenceRuntime`, `SceneTransitionStore`, `createSceneTransitionStore` |
| Platform guard and PWA | `createPlatformGuardWebRendererPlugin`, `classifyWebDevice`, `evaluateWebPlatformSupport`, `mountUnsupportedPlatformUi`, `createPwaWebRendererPlugin` / `pwaWebRendererPlugin` |

### Feature subentries

| Subpath | Main exports | Purpose |
| --- | --- | --- |
| `@quajs/renderer-web/dom`, `/framework-host`, `/input` | `QuaWebDomRenderer`, `QuaWebDomRendererHost`, `createRendererInputController`, and default input bindings | Focused subentries for the native DOM renderer shell, the shared Vue/React/Svelte host, and framework-neutral input bindings |
| `@quajs/renderer-web/audio` | `WebAudioRendererController`, `WebAudioAudioRuntime`, `getWebAudioPlaybackEntries`, `createSpatialNodes`, `updateSpatialNodes`, `createRoomImpulse` | WebAudio multi-bus playback, fades, EQ, HRTF placement, room acoustics, live effects, and autoplay unlocking; pass `effectsWorkletUrl` when a bundler does not emit the worklet asset automatically, or reuse the spatial node helpers in authoring tools for matching previews. |
| `@quajs/renderer-web/qui` | `createQuiWebOverlayHost`, `createQuiWebSurface` | Projects QuaUI (TSX/QSS) surfaces onto the Web stage with `embeds`, `resolveEmbed`, and runtime `setEmbed` / `clearEmbeds` slot updates |
| `@quajs/renderer-web/save-preview` | `WebSaveSlotPreviewCache` | Object URL caching and cleanup for save-slot thumbnails |
| `@quajs/renderer-web/save-preview-capture` | `createWebSavePreviewCapturePlugin` | Handles `SAVE_PREVIEW_CAPTURE_REQUEST` by capturing the current stage frame |
| `@quajs/renderer-web/skin` | `spriteSkinStyle`, `applySpriteSkinStyle`, `resolveSpriteSkin`, etc. | Projects nine-slice UI skin styles |
| `@quajs/renderer-web/devtools` | `mountWebPreviewDevtools` | Mounts the inspector bridge for editor previews and debug pages |
| `@quajs/renderer-web/react` | `createReactRendererStoreAdapter` | `useSyncExternalStore` adapter bridge |
| `@quajs/renderer-web/plugins/preset` | `createVisualNovelWebRendererPlugins(options?)` | Assembles the standard visual-novel DOM renderer plugin set |
| `@quajs/renderer-web/plugins/core` | `defineWebRendererPlugin`, layer and plugin types | Authoring custom Web renderer plugins |
| `@quajs/renderer-web/plugins/<feature>` | `create<Feature>WebRendererPlugin` & `<feature>WebRendererPlugin` | Per-feature DOM plugins: `achievement`, `asset-loading`, `audio`, `background`, `backlog`, `character`, `choices`, `dialogue`, `effects`, `embed`, `fonts`, `gallery`, `input`, `live2d`, `platform-guard`, `pwa`, `scene`, `settings`, `shared`, `spine`, `sprite`, `ui` |

---

## Framework adapters (Vue, React, Svelte)

All three framework packages are thin adapters over `@quajs/renderer-web`. They reuse its Web lifecycle, object URL handling, and stage layout math, and never auto-import visual CSS:

| Package | Core components / hooks / actions | Optional styles and plugin subentries |
| --- | --- | --- |
| `@quajs/renderer-vue` | Components: `QuaRenderer`, `QuaStage`; 18 readonly composables: `useQuaRenderer`, `useQuaPipeline`, `useQuaView`, `useLayout`, `useBackground`, `useCharacters`, `useDialogue`, `useChoices`, `useFlowControl`, `usePluginProjection`, `useAudio`, `useEffects`, `useAnimations`, `useAnimationClock`, `useRendererActions`, `useAssetUrl`, `useAudioAsset`, `useUiControlSkin`; plugins: `defineVueRendererPlugin`, `sortRendererLayers` | `./save-preview`, `./styles/base.scss`, `./styles/default.scss`, `./styles/story-tree.scss`, 22 `./plugins/*` entries |
| `@quajs/renderer-react` | Component: `QuaRenderer`; context: `QuaRendererContext`; hooks: `useQuaRenderer`, `useQuaRendererSnapshot`, `useQuaView`, `useRendererActions`; plugins: `defineReactRendererPlugin`, `sortRendererLayers` | `./save-preview`, 22 `./plugins/*` entries |
| `@quajs/renderer-svelte` | Action: `quaRenderer`; host and stores: `createQuaRendererHost`, `createQuaRendererStore`, `createQuaRendererSnapshotStore`; plugins: `defineSvelteRendererPlugin`, `sortRendererLayers` | `./save-preview`, 22 `./plugins/*` entries |

---

## Shared scene renderer

Cocos Creator, Godot, and Unity share `@quajs/renderer-scene` and expose target-scoped wrappers so target dependencies stay isolated:

### `@quajs/renderer-scene`

- **Subpath exports**: `.`, `./controller`, `./defaults`, `./dialogue-typewriter`, `./overlay-placement`, `./projection`, `./qui`, `./types`, `./ui-skin`, `./utils`, plus 23 `./plugins/*` entries.
- **Standalone bundling**: Published builds inline stateless `@quajs/plugin-*/contracts|animation|form` and `@quajs/audio-effects` helpers while keeping plugin runtimes external, so consumers need not install unused optional `@quajs/plugin-*` packages to load the scene renderer.
- **Core exports**:
  - `QuaSceneRendererController`: `start()`, `destroy()`, `getSnapshot()`, `subscribe()`, `getPipeline()`, `getAssets()`, `getViewState()`, `registerAdvanceInterceptor()`, `setView()`, `setAssets()`, `refresh()`, `reportError()`.
  - `createSceneRendererActions`, `clientInputToStagePoint`, `emptySceneView`, `defineSceneRendererPlugin`.
  - `createVisualNovelSceneRendererPlugins`, `createEmbedSceneRendererPlugin`, `createFontsSceneRendererPlugin` / `fontsSceneRendererPlugin`, `createSavePreviewSceneRendererPlugin` / `savePreviewSceneRendererPlugin`.
  - Subentry helpers: `./qui` exports `createQuiSceneRendererPlugin`; `./plugins/projection-task` exports `createSceneProjectionTask` and `subscribeSceneProjection` for asset-tracked incremental projection tasks.
  - Layer projection helpers: `renderSceneAudio`, `renderSceneBackground`, `renderSceneCharacters`, `renderSceneChoices`, `renderSceneDialogue`, `renderSceneEffects`, `renderSceneUi`, `applySceneUiControlSkin`, `runtimePackageCandidatesFromMetadata`.

### Target-specific wrappers

| Package | Host contract | Subpath exports |
| --- | --- | --- |
| `@quajs/renderer-cocos` | `@quajs/cocos-host` | `.`, `./qui`, `./plugins/*` (21 entries); exports `QuaCocosRendererController`, `createVisualNovelCocosRendererPlugins`, etc. |
| `@quajs/renderer-godot` | `@quajs/godot-host` | `.`, `./qui`, `./plugins/*` (21 entries); exports `QuaGodotRendererController`, `createVisualNovelGodotRendererPlugins`, etc. |
| `@quajs/renderer-unity` | `@quajs/unity-host` | `.`, `./qui`, `./plugins/*` (21 entries); exports `QuaUnityRendererController`, `createVisualNovelUnityRendererPlugins`, etc. |
