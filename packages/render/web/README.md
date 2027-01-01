# @quajs/renderer-web

Framework-neutral Web renderer runtime for QuaEngine.

This package owns browser-side implementation details that are shared by Web renderers:

- pipeline lifecycle wiring through `QuaWebRendererController`
- renderer intent actions over `@quajs/pipeline`
- object URL loading and revocation for `@quajs/assets`
- animation projection helpers
- renderer input command mapping for keyboard, pointer, and gamepad devices
- optional native DOM projection layers under `@quajs/renderer-web/plugins/*`
- WebAudio runtime primitives and renderer controller under `@quajs/renderer-web/audio`
- a React-compatible external-store adapter for `useSyncExternalStore`

Framework renderers such as `@quajs/renderer-vue`, `@quajs/renderer-react`, and `@quajs/renderer-svelte` should build on this package instead of duplicating Web runtime behavior. The controller remains stateless with respect to game state: it consumes engine-owned view projections and emits user intent events only.

## Sub-entries

| Entry                                                    | Responsibility                                                                                                                                                                                                                                                                                       |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@quajs/renderer-web`                                    | Framework-neutral controller, actions, projection helpers, asset URL handles, DOM renderer shell, and shared Web runtime utilities                                                                                                                                                                   |
| `./dom`, `./framework-host`                              | Native DOM renderer shell (`QuaWebDomRenderer`) and shared lifecycle host used by the Vue, React, and Svelte adapters                                                                                                                                                                                |
| `./input`                                                | Framework-neutral input controller and default keyboard, pointer, and gamepad bindings                                                                                                                                                                                                               |
| `./audio`                                                | `WebAudioAudioRuntime`, `WebAudioRendererController`, `getWebAudioPlaybackEntries`, spatial/room helpers (`createRoomImpulse`, `createSpatialNodes`, `updateSpatialNodes`), and click-free fade-out ramps on detached nodes when an active voice stops or is replaced                                |
| `./qui`                                                  | Optional shared QuaUI DOM surface and overlay host (`createQuiWebSurface`, `createQuiWebOverlayHost`)                                                                                                                                                                                                |
| `./skin`, `./react`, `./devtools`                        | Nine-slice UI skin helpers, React `useSyncExternalStore` bridge (without a React dependency), and Web preview inspector hooks                                                                                                                                                                        |
| `./save-preview`, `./save-preview-capture`               | Save-slot thumbnail URL cache helpers and DOM stage capture responder (installed automatically by the DOM host)                                                                                                                                                                                      |
| `./plugins/core`, `./plugins/shared`, `./plugins/preset` | DOM plugin contracts/helpers, shared DOM styling and overlay utilities, and the visual-novel DOM preset (`input`, `fonts`, `background`, `sprite`, `character`, `effects`, `dialogue`, `choices`, `audio`, `scene`, `ui`, `settings`, `backlog`, `gallery`, `achievement`)                           |
| `./plugins/<feature>`                                    | Individual DOM projection plugins: `achievement`, `asset-loading` (`mountAssetLoadingScene`), `audio`, `background`, `backlog`, `character`, `choices`, `dialogue`, `effects`, `embed`, `fonts`, `gallery`, `input`, `live2d`, `platform-guard`, `pwa`, `scene`, `settings`, `spine`, `sprite`, `ui` |

The settings DOM plugin renders native browser form controls by default and publishes stable styling hooks: `.qua-settings-field-main`, `.qua-settings-field-copy`, `.qua-settings-field-control`, `.qua-settings-control`, plus field-level `data-settings-control/type/readonly/invalid` attributes. Use `renderCustomControl` for custom controls in framework-neutral DOM hosts; framework adapters can layer slots over the same projection without making the renderer authoritative for settings state. Component-library integrations such as Radix, Reka UI, or project-local design-system controls should live in app code or adapter packages, not as hard dependencies of `@quajs/renderer-web`.

## Renderer Input

`createInputWebRendererPlugin()` and `createRendererInputController()` map transient Web input into semantic renderer commands. The input layer does not own game state or decide narrative progression. It emits `RenderToLogicEvents.USER_INPUT_COMMAND` first for audit/plugin observation, then calls the existing renderer action for built-in commands such as `USER_ADVANCE`, `FLOW_CONTROL_START_SKIP_REQUEST`, or `FLOW_CONTROL_START_FAST_FORWARD_REQUEST`.

Default keyboard bindings:

- `Enter`, `Space`, `ArrowLeft`, `ArrowRight`, `PageDown`: advance
- `ControlLeft` / `ControlRight` hold: skip start/stop
- `KeyF` hold: fast-forward start/stop
- `KeyA`: auto toggle
- `ArrowUp` / `ArrowDown`: transient choice navigation command
- `Escape`: UI cancel command

Default pointer binding maps primary clicks inside `.qua-stage` to `advance`. Clicks on buttons, form controls, links, choices, overlays, settings, backlog, and elements marked with `data-qua-input-ignore` are ignored so UI controls do not accidentally advance the story. Wheel events and pointer releases already handled by a QuaUI node (such as `onWheel` or an active drag) are also ignored by input bindings. Pointer metadata uses `clientPointToStageLogical()` and carries logical `x/y` coordinates.

Default gamepad bindings map `A/Cross` to choice confirm or advance, `B/Circle` to UI cancel, D-pad up/down to choice navigation commands, right bumper hold to fast-forward, right trigger hold to skip, and Start/Menu to UI menu. Gamepad polling is renderer-local and stops when the input controller is disposed.

Use the preset option to customize or disable input:

```ts
import { createVisualNovelWebRendererPlugins } from '@quajs/renderer-web/plugins/preset'

const plugins = createVisualNovelWebRendererPlugins({
  input: {
    gamepad: false,
    bindings: [
      { source: 'keyboard', code: 'KeyN', command: 'advance', preventDefault: true },
    ],
  },
})

const pluginsWithoutInput = createVisualNovelWebRendererPlugins({ input: false })
```

## Render-Only UI Surfaces

Render-only UI surfaces use the engine-owned generic UI projection without default panel/header/close chrome. Open them with `engine.showUI()` and register a host renderer for `surface.key`:

```ts
const plugins = createVisualNovelWebRendererPlugins({
  ui: {
    renderOnlySurfaces: {
      'fx/rain-canvas': ({ document, surface }) => {
        const canvas = document.createElement('canvas')
        canvas.dataset.density = String(surface.props?.density)
        return canvas
      },
    },
  },
})

await engine.showUI('rain', {
  renderMode: 'render-only',
  interactive: false,
  surface: { key: 'fx/rain-canvas', props: { density: 0.7 } },
})
```

For a full UI scene that only mounts a renderer component, put the same projection on `scene`:

```ts
await engine.showUI('rainScene', {
  scene: {
    id: 'system:rain',
    presentation: 'scene',
    renderMode: 'render-only',
    interactive: false,
    surface: { key: 'scene/rain-canvas', props: { density: 0.9 } },
  },
})
```

The renderer receives only serializable projection data. Runtime packages may select `surface.key` and `surface.props`; host apps still pre-register the actual DOM/framework/Cocos factories. Missing surface registrations warn and render an empty root instead of falling back to menu/settings panel UI.

## Renderer Plugins From Runtime Packages

Pass `runtimePluginLoader` to load renderer plugins that runtime packages announce. Their `setup()` runs when the package activates and their disposers when it unloads. A plugin can also declare `layers`, which are drawn with the built-in ones while the package is active. Vue draws DOM layers and Vue component layers. React and Svelte draw DOM layers.

A layer binds assets through its context, and stays bound until the next render:

- `bindAssetUrl(element, type, name, attribute?, targetPackageId?)` sets the attribute.
- `watchAssetUrl(type, name, onChange, targetPackageId?)` reports the URL instead.

Both reload only when that asset changes. Mounting or unloading an unrelated package leaves the picture, the music and typed text as they are.

`setPipeline()` is asynchronous. Await it before sending events through the new pipeline.

## Stage And Background Projection

The native DOM renderer builds the adaptive aspect-interval stage structure internally. Functional positioning for `.qua-renderer`, `.qua-stage-frame`, `.qua-stage-viewport`, and `.qua-stage` does not depend on optional theme CSS.

Stage contents are separated by projection plane:

- `.qua-stage-scene` applies stage/camera motion to full-stage scene content.
- `.qua-stage-scene-content` contains full-bleed background and scene art.
- `.qua-stage-subject` contains foreground subject content such as characters. Default character staging uses the resolved safe-area center, while explicit `x/y` remain logical stage coordinates and explicit percent fields remain percent-based authoring values.
- `.qua-stage-plane` contains full-stage screen effects and transitions that are not camera transformed.
- `.qua-stage-safe` is positioned to `ResolvedStageLayout.safeArea` and contains dialogue, choices, backlog, and UI overlays.
- `.qua-stage-overlay` spans the full logical stage above `.qua-stage-safe` for full-stage UI surfaces and page transitions outside safe-area bounds.
- `.qua-screen-plane` spans the outer viewport container outside the fitted logical stage for viewport-wide chrome, backdrops, and guard or loading layers.

Default landscape layout adapts from 16:10 to 16:9. Default portrait layout uses a 9:19.5 phone reference and adapts from 9:21 to 9:16 so common mobile screens can fill without black bars.

Use `resolveStageLayout`, `clientPointToStageLogical`, `stageLogicalToClientPoint`, and `observeStageViewportEnvironment` for shared layout, pointer coordinate math, and mobile viewport changes. Pipeline payload coordinates should be logical stage coordinates unless a field explicitly names raw browser/client units.

Mobile CSS safe-area insets and `devicePixelRatio` are renderer-local inputs to layout resolution. Safe-area insets are converted from CSS pixels into logical stage pixels and intersected with the aspect safe area. DPR is exposed as physical-pixel metadata for Canvas/WebGL/screenshot paths; it does not change DOM CSS sizing.

Live2D and Spine canvases, including `<Embed>` ones, get one bitmap pixel per screen pixel and follow the stage scale and DPR while mounted. Drivers receive the logical `width` and `height`, and a `devicePixelRatio` that already includes the stage scale. The renderer resizes the canvas bitmap first, then calls `resize` and `render` in the same frame. `createSpineCanvasDriver` with a `SkeletonRenderer` draws one skeleton unit per logical pixel. A custom `createRenderer` scales its own 2D context by `devicePixelRatio`.

Background projection helpers support image, video, and layered backgrounds with shared fit, origin, transform, opacity, blend, filter, and mask semantics. Running background animations are refreshed through transient renderer animation ticks while asset object URLs remain tied to full projection updates.

See `docs/design/mobile-rendering-adaptation.md` and `docs/design/background-composition-animation.md` for the full cross-package design.

## Page transitions

Set `surface.pageTransition` to `{ key: 'settings', durationMs: 220 }` on a registered QUI overlay. Keep the key stable when updating values and change it when navigating. Outgoing pages are inert and retain their paint until the transition finishes. Reopening an exiting page reverses the fade. The host skips motion on first display, across the loading scene and with reduced motion. Keep shared art on its own stable surface and put a backdrop and its panel under a transparent layout container.

## WebAudio Autoplay

`WebAudioRendererController` attempts to unlock audio automatically when the engine-owned audio projection contains a playing BGM, voice, SFX, or ambient track. If the browser allows playback and the `AudioContext` is already running, sources start immediately and `audio/unlocked` is emitted through the pipeline.

Browser autoplay policy blocks are handled as normal Web runtime behavior, not engine audio errors. When autoplay is blocked, sources remain pending and start after the next configured user activation event. The default unlock events are `pointerdown`, `keydown`, `touchstart`, and `mousedown`; pass `autoUnlock: false` or a custom `unlockEvents` list to `createAudioWebRendererPlugin` or `WebAudioRendererController` when needed.

## Live Audio Effects

[Live effects](../../plugins/audio/README.md#live-effects) of a track run in an audio worklet, which loads when the first track needs it. The worklet is `dist/audio-effects-worklet.js`, a file without imports. Vite finds its URL and copies the file into the game; if your build tool does not, host the file yourself and pass `effectsWorkletUrl` to `createAudioWebRendererPlugin`, `WebAudioRendererController`, or `WebAudioAudioRuntime`.

Worklets need HTTPS or localhost, and the processor needs [`'wasm-unsafe-eval'`](../../../docs/security/web-security.md#live-audio-effects) in the content security policy. When the worklet cannot run, tracks play clean and the console shows one warning. `getWebAudioPlaybackEntries()` reports the effects of each track with their current values.

## Image resource memory

`WebAssetUrlHandle` shares in-flight reads and object URLs per QuaAssets resource and revision. At most four byte reads run concurrently; obsolete queued work is skipped. Idle URLs expire within 250 ms and are limited to 16 entries and 32 MiB of estimated encoded bytes plus RGBA image bytes. Visible references stay pinned. `revoke()` invalidates pending results; failed replacements release the previous URL. DOM unmount drops node references as well as resource handles.

`getWebAssetMemoryStats(assets)` reports active/idle URLs, estimated bytes and active/queued reads. These are transient implementation statistics, not browser/GPU measured memory or a limit on visible media. Use persistent Web byte storage for large packages and mount/unmount QPK content through engine lifecycle APIs.

### Authored character lighting

The character plugin projects `view.background.characterLighting` as an optional, per-character SVG material. `ambient` contains sRGB channel multipliers; `shade.color` is the far-end multiplier of a gradient from `shade.from` to `shade.to`, in normalized sprite-box coordinates. It grades the composed sprite and restores source alpha once. Absent/identity profiles use no filter. No PNG copies, object URLs, normal maps or rendering loops are created; browser/GPU filter surfaces are additional transient memory, outside the asset URL cache budget.

Author the profile with `@quajs/plugin-background` options. Do not infer it from an asset name or scene ID in a renderer. `characterLightingSvg` and `createCharacterLightingSvgElement`, exported from `./plugins/character`, share implementation with the Vue adapter. React/Svelte DOM plugins reuse Web. Native, Cocos, Godot, and Unity currently render the original colors. This is 2D color/shade grading, not depth lighting or AO. See `demo/.agents/environment-lighting.md` for the reviewed profiles and boundaries.

## Optional shared QUI surfaces

For a loading scene that precedes framework mount, use `mountAssetLoadingScene({ container, pipeline, getViewState, surface, assets })` from `@quajs/renderer-web/plugins/asset-loading` outside the application root. Supply `assets` when the shared surface includes artwork from an independently mounted startup pack. Keep progress and retry available while that pack is missing. Unrelated bundle mounts preserve the image URL. Hiding the scene releases its leases and restores input and focus. Dispose the mount on teardown.

Install `@quajs/quaui` when using the optional QUI entry. It supplies the DOM renderer and surface types. `@quajs/renderer-web/qui` projects the same resolved logical-stage TSX/QSS trees consumed by native WGPU. It is an explicit opt-in; default Web plugins and custom Vue/React/Svelte components remain available.

```ts
import { createQuiWebOverlayHost } from '@quajs/renderer-web/qui'

const ui = createQuiWebOverlayHost({
  container: logicalStageOverlayElement,
  pipeline: engine.getPipeline(),
  assets: engine.getAssets(),
  surfaceKeys: ['my-game/app'],
  features: sharedFeatureSurfaces,
})
ui.update(engine.getViewState())
// Subscribe updates through the renderer/pipeline, then call ui.dispose() on unmount.
```

Author pure components with `@quajs/quaui`; compile using the browser-safe `@quajs/quaui/runtime` and build-time QSS. Publish resolved roots through engine-owned UI overlays. Pure settings/backlog/gallery/achievement factories are exported from their plugin `/surface` entries; allowlisted intent resolution belongs in the logic session. See `demo/src/game/ui` for a complete application.

The DOM adapter supports panels, text with mixed-style `<Span>` runs and inline links, buttons, package-backed images, `<Embed>` host slots, clipping, scroll regions, sticky boxes and tables, text inputs, checkboxes, radio groups, range/select/switch controls, and resolved QSS paint/state styles. It preserves node identity, a shared modal and keyboard focus session, transient scroll offsets, wheel/context-menu/double-click/drag/resize event forwarding, canonical pipeline payload fields, and package-aware asset leases. Inside a fitted stage, `<Canvas>` bitmaps match the stage's scale and the window's DPR, including after a resize or a move to another screen. Use stable unique ids.

For `<Embed>` (`@quajs/quaui` `Embed` / `defineQuiEmbed`, plus `Live2DEmbed` from `@quajs/renderer-web/plugins/live2d` and `SpineEmbed` from `@quajs/renderer-web/plugins/spine`), supply static `embeds` or a `resolveEmbed` callback (resolved in `src -> id -> type` order), and call `setEmbed(key, binding)` / `clearEmbeds()` on `createQuiWebSurface`, `createQuiWebOverlayHost`, or `createEmbedWebRendererPlugin` (`@quajs/renderer-web/plugins/embed`) to swap bound on-screen elements dynamically without re-projecting the UI tree. This is the supported shared UI subset, not full arbitrary CSS/HTML or every native media primitive: video, canvas/custom drawing, nine-slice borders and custom shader surfaces need their target-specific plugins. Browser select popups use OS/browser chrome. No native host or target bootstrap is bundled by this entry.
