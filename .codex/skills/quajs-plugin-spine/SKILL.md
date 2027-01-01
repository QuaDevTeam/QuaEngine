---
name: quajs-plugin-spine
description: Use, document, or modify @quajs/plugin-spine and Spine renderer plugins. Covers Apache-2.0 WebGL/Canvas driver injection, .skel/.json and .atlas bundle loading, composite skins, multi-track queues, standalone/character takeover, lip-sync, QuaScript decorators, QPK provenance, and validation.
---

# @quajs/plugin-spine

Use this skill for `packages/plugins/spine`, Spine skeleton/track/skin APIs, WebGL/Canvas driver injection, Spine QuaScript decorators, or Spine renderer entries across Web/Vue/React/Svelte/Scene/Cocos/Godot/Unity.

## Responsibility

`@quajs/plugin-spine` owns engine-side Spine projection state under `view.plugins.spine` (`SpineViewProjection`), managing standalone stage skeletons (`instances`) and character-bound skeletons (`characters`), skins/composite skins, multi-track playback/queues, and runtime package provenance.

Renderer entries project `view.plugins.spine`, `character.metadata.spine`, dialogue/WebAudio lip-sync, and `QuaAssets` Spine bundles without owning authoritative game state:

- `@quajs/renderer-web/plugins/spine`
- `@quajs/renderer-vue/plugins/spine`
- `@quajs/renderer-react/plugins/spine`
- `@quajs/renderer-svelte/plugins/spine`
- `@quajs/renderer-scene/plugins/spine`
- `@quajs/renderer-cocos/plugins/spine`
- `@quajs/renderer-godot/plugins/spine`
- `@quajs/renderer-unity/plugins/spine`

## Package Entries

- `@quajs/plugin-spine`: `SpinePlugin` (`Plugin` default alias), engine helpers (`showSpineWithEngine`, `updateSpineWithEngine`, `hideSpineWithEngine`, `removeSpineWithEngine`, `clearSpineWithEngine`, `bindCharacterSpineWithEngine`, `unbindCharacterSpineWithEngine`, `playSpineAnimationWithEngine`, `clearSpineTrackWithEngine`, `setSpineSkinWithEngine`, `setSpineLipSyncWithEngine`, `getSpineProjection`), and `SPINE_SETTINGS_SCOPE`.
- `@quajs/plugin-spine/contracts`: projection types, `inferSpineAtlasPath`, `parseSpineAtlasPages`, `resolveSpineRelativeAssetPath`, `resolveCharacterSpineProjection`, and pipeline helpers (`SpineRenderToLogicEvents.ANIMATION_ENDED`, `ERROR`, `emitSpineRenderToLogic`, `onSpineRenderToLogic`).
- `@quajs/plugin-spine/animation`: `SPINE_ANIMATION_TARGET_KIND` (`'spineInstance'`), `spineInstanceTarget(id)`, `projectSpineInstance`.
- `@quajs/plugin-spine/script-compiler`: `spineDecoratorMappings`, `createSpineDecoratorCompiler`, and script asset preloading hints.
- `@quajs/plugin-spine/editor`, `@quajs/plugin-spine/indexer`, `@quajs/plugin-spine/editor.css`: Editor devtools plugin (`spineEditorPlugin`, `spineEditorIndexer`) bundled in the official marketplace catalog (`catalog.json` / `official-packages.json`) for Spine `.json`/`.skel`/`.atlas` inspection and preview alongside Assets Browser `'model'` entries, Character Browser `dynamicBindings`, and Animation Editor `spineInstance:<id>` tracks.

## Apache-2.0 Driver-Injection Setup

QuaEngine includes no proprietary Spine runtime npm packages. Games provide their licensed `@esotericsoftware/spine-webgl` / `spine-canvas` runtime at startup using `createSpineWebGLDriver(spine)`, `createSpineCanvasDriver(spine)`, or a custom `SpineWebDriver`:

```ts
import { QuaEngine } from '@quajs/engine'
import { SpinePlugin } from '@quajs/plugin-spine'
import { createSpineWebGLDriver, createSpineWebRendererPlugin } from '@quajs/renderer-web/plugins/spine'

const engine = QuaEngine.getInstance()
engine.use(new SpinePlugin())

const spineWeb = createSpineWebRendererPlugin({
  driver: createSpineWebGLDriver(spineWebglAdapter),
})
```

- When no `driver` (or native `SceneHost.spine`) is supplied, renderers render placeholder metadata (`data-spine-status="missing-driver"` / `spineStatus: 'unsupported'`) and emit a one-time diagnostic without crashing.

## Standalone, Multi-Track, Composite Skins & Character APIs

```ts
import {
  bindCharacterSpineWithEngine,
  clearSpineTrackWithEngine,
  playSpineAnimationWithEngine,
  setSpineSkinWithEngine,
  showSpineWithEngine,
} from '@quajs/plugin-spine'

// Standalone instance (.json or .skel; .atlas inferred when omitted)
await showSpineWithEngine(engine, 'pet', 'spine/pet/pet.json', {
  plane: 'subject',
  x: 1400,
  y: 780,
  skins: ['body/default', 'acc/hat'],
  animation: 'idle',
  loop: true,
})

// Overlay track + queue promotion
await playSpineAnimationWithEngine(engine, 'pet', 'jump', { trackIndex: 1, loop: false, wait: true })
await playSpineAnimationWithEngine(engine, 'pet', 'wave', { trackIndex: 1, queue: true, loop: true })
await clearSpineTrackWithEngine(engine, 'pet', 1)

// Character takeover without static character.sprite
await bindCharacterSpineWithEngine(engine, 'knight', 'spine/knight/knight.skel', {
  expressionMap: {
    angry: { skins: ['armor', 'helm'], animation: 'glare', trackIndex: 1, loop: true },
  },
  lipSync: { mode: 'auto', animation: 'talk', trackIndex: 8 },
})
await setSpineSkinWithEngine(engine, 'knight', ['armor', 'cape'], { targetKind: 'character' })
```

## QuaScript Decorators

- `@ShowSpine(id, skeletonOrOptions?, options?)`
- `@UpdateSpine(id, patch)`
- `@HideSpine(id)`
- `@RemoveSpine(id)`
- `@ClearSpine()`
- `@BindCharacterSpine(character?, skeletonOrOptions?, options?)` (defaults to current dialogue `@Speaker` inside dialogue blocks)
- `@UnbindCharacterSpine(character?)`
- `@PlaySpineAnimation(target, animation, options?)`
- `@ClearSpineTrack(target, trackIndex?, options?)`
- `@SetSpineSkin(target, skinOrSkins?, options?)`
- `@SetSpineLipSync(target, config, options?)`

## Renderer & State Boundary

- Coordinates use logical stage units (`QuaViewProjection.layout`).
- `loadSpineSkeletonBundle` loads `.skel` binary bytes or `.json` text, resolves `.atlas`, and parses official Spine 3.x/4.x `.atlas` pages via `parseSpineAtlasPages` + `QuaAssets` package provenance.
- Track queues promote server/engine-side in `@quajs/plugin-spine` upon `SpineRenderToLogicEvents.ANIMATION_ENDED` so saves/loads/rollbacks restore exact track and queue state consistently.
- On the Web, `SpineWebMountManager` owns canvas density for characters, stage instances and embeds. Its frame loop reads the stage scale times DPR, resizes the bitmap, calls `resize`, then draws in the same frame. `devicePixelRatio` in the driver contract is that combined ratio, and `width`/`height` stay logical. Never size a model canvas from `window.devicePixelRatio` alone.
- Drawing without fitted bounds (the 2D `SkeletonRenderer`, or a skeleton without `getBounds` in WebGL) keeps one skeleton unit per logical pixel.
- Web/Vue reuse `<canvas data-qua-spine-key="...">` elements across renders; Scene adapters delegate character takeover via `registerSceneCharacterVisualRenderer` (Cocos `@quajs/cocos-host` supplies a default `cc.sp?.Skeleton` bridge with optional `CocosSpineHost` override; Godot `host.gd` probes `SpineSprite` / `register_embed('spine', ...)`; Unity `QuaEngineHost.cs` provides `spine_*` hooks — Unity C#/Editor runtime checks require an installed Unity Editor).
- QuaUI embed tags and stage layers: use `SpineEmbed` / `createSpineQuiEmbed` in `@quajs/renderer-web/plugins/spine` (`embeds` / `resolveEmbed` on `createQuiWebOverlayHost` or `createEmbedWebRendererPlugin`), `presentEmbed` / `createEmbedSceneRendererPlugin` in Scene, Godot, Cocos (`@quajs/renderer-cocos/plugins/embed`, `CocosEmbedHost`), and Unity (`RegisterEmbed` + `RenderToLogicEvents.EMBED_EVENT`), and `NativeEmbedRenderProvider` (`embed_type: Some("spine")`) in `quajs_wgpu_renderer` for zero-copy GPU rendering inside styled `<Embed />`, `view.embedLayers`, and `character.embed`. `quajs_native_runtime` registers `@quajs/plugin-spine`'s `*WithEngine` script helpers for Hermes. Host embed events forward to `RenderToLogicEvents.EMBED_EVENT` (`'embed/event'`).

## Runtime Package Provenance

- Runtime QPK activation stamps `contentPackageId` and merges `requiredRuntimePackages` on instances, bindings, and `SpineViewProjection`.
- `onRuntimePackageUnload` calls `removeRuntimePackageSpineWithEngine` after guarded unload or `{ force: true }` eviction, and `onRuntimePackageDeactivate` does so when a package is disabled, dormant, upgraded or fails to activate. Both preserve base-game instances and bindings.
- Steps of a runtime package receive a package-scoped engine facade as `ctx.engine`, possibly a new one per step. Key plugin state (defaults, pending waits) by `engine.getStore()`, never by the engine object.

## Validation

```bash
pnpm --filter @quajs/plugin-spine build
pnpm --filter @quajs/plugin-spine typecheck
pnpm --filter @quajs/plugin-spine exec vitest run
pnpm --filter @quajs/renderer-web exec vitest run test/live2d-spine.test.ts
pnpm --filter @quajs/renderer-scene exec vitest run test/live2d-spine.test.ts
```

After canvas, layout or driver changes, run `pnpm --filter @quajs/example-live2d-spine smoke`. It draws official sample models in Chrome and checks that each canvas matches the physical pixels of several window sizes and pixel ratios.

## Review Checklist

- Does `@quajs/plugin-spine` avoid installing any proprietary `@esotericsoftware/spine-*` package in `package.json` or `pnpm-lock.yaml`?
- Does each canvas bitmap match its on-screen size at several stage scales and DPRs, with no blank frame while resizing?
- Do `.atlas` multi-page textures and `.skel`/`.json` skeletons resolve through `QuaAssets` with runtime package priority?
- Do composite skins, multi-track states, and queued tracks serialize cleanly across save/load/rollback?
- Are `wait: true` animations and queue promotions driven exclusively by `playbackId`-correlated `ANIMATION_ENDED` pipeline events?
