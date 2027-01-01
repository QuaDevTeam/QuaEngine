---
name: quajs-plugin-live2d
description: Use, document, or modify @quajs/plugin-live2d and Live2D renderer plugins. Covers Apache-2.0 Cubism driver injection, standalone scene/subject/stage rendering, @quajs/character takeover, motions with wait: true, expressions, dialogue/WebAudio lip-sync, QuaScript decorators, QPK provenance, and validation.
---

# @quajs/plugin-live2d

Use this skill for `packages/plugins/live2d`, Live2D stage/character runtime APIs, Cubism driver injection, Live2D QuaScript decorators, or Live2D renderer entries across Web/Vue/React/Svelte/Scene/Cocos/Godot/Unity.

## Responsibility

`@quajs/plugin-live2d` owns dynamic Live2D projection state under `view.plugins.live2d` (`Live2DViewProjection`), including standalone stage instances (`instances`) and character bindings (`characters`), without storing WebGL contexts, `<canvas>` elements, decoded textures, or rAF loops in engine state.

Renderer entries project `view.plugins.live2d`, `character.metadata.live2d`, `view.dialogue`, WebAudio PCM telemetry, and `QuaAssets` Live2D bundles as transient implementation state:

- `@quajs/renderer-web/plugins/live2d`
- `@quajs/renderer-vue/plugins/live2d`
- `@quajs/renderer-react/plugins/live2d`
- `@quajs/renderer-svelte/plugins/live2d`
- `@quajs/renderer-scene/plugins/live2d`
- `@quajs/renderer-cocos/plugins/live2d`
- `@quajs/renderer-godot/plugins/live2d`
- `@quajs/renderer-unity/plugins/live2d`

## Package Entries

- `@quajs/plugin-live2d`: `Live2DPlugin` (`Plugin` default alias), engine helpers (`showLive2DWithEngine`, `updateLive2DWithEngine`, `hideLive2DWithEngine`, `removeLive2DWithEngine`, `clearLive2DWithEngine`, `bindCharacterLive2DWithEngine`, `unbindCharacterLive2DWithEngine`, `playLive2DMotionWithEngine`, `setLive2DExpressionWithEngine`, `setLive2DParamsWithEngine`, `setLive2DLipSyncWithEngine`, `getLive2DProjection`), and developer settings scope (`LIVE2D_SETTINGS_SCOPE`).
- `@quajs/plugin-live2d/contracts`: platform-neutral projection types, `parseLive2DModel3Manifest`, `resolveCharacterLive2DProjection`, `resolveModelRelativeAssetPath`, and pipeline helpers (`Live2DRenderToLogicEvents.MOTION_ENDED`, `ERROR`, `emitLive2DRenderToLogic`, `onLive2DRenderToLogic`).
- `@quajs/plugin-live2d/animation`: `LIVE2D_ANIMATION_TARGET_KIND` (`'live2dInstance'`), `live2dInstanceTarget(id)`, `projectLive2DInstance`.
- `@quajs/plugin-live2d/script-compiler`: `live2dDecoratorMappings`, `createLive2DDecoratorCompiler`, and script asset preloading hints.
- `@quajs/plugin-live2d/editor`, `@quajs/plugin-live2d/indexer`, `@quajs/plugin-live2d/editor.css`: Editor devtools plugin (`live2dEditorPlugin`, `live2dEditorIndexer`) bundled in the official marketplace catalog (`catalog.json` / `official-packages.json`) for `.model3.json` / Live2D inspection and interactive preview alongside Assets Browser `'model'` entries, Character Browser `dynamicBindings`, and Animation Editor `live2dInstance:<id>` tracks.

## Apache-2.0 Driver-Injection Setup

QuaEngine distributes zero proprietary Live2D Cubism SDK binaries or dependencies. Games load `live2dcubismcore` / Cubism SDK externally under their own Live2D license and inject a `Live2DWebDriver` (or wrap it with `createCubismWebDriver(adapter)`):

```ts
import { QuaEngine } from '@quajs/engine'
import { Live2DPlugin } from '@quajs/plugin-live2d'
import { createCubismWebDriver, createLive2DWebRendererPlugin } from '@quajs/renderer-web/plugins/live2d'

const engine = QuaEngine.getInstance()
engine.use(new Live2DPlugin())

const live2dWeb = createLive2DWebRendererPlugin({
  driver: createCubismWebDriver({
    loadModelFromBundle: (canvas, bundle, opts) => createGameCubismModel(canvas, bundle, opts),
  }),
})
```

- When no `driver` (or native `SceneHost.live2d`) is provided and Live2D models are projected, renderers render semantic placeholder containers/metadata (`data-live2d-status="missing-driver"` / `live2dStatus: 'unsupported'`) and emit a one-time diagnostic without crashing.

## Standalone & Character APIs

```ts
import {
  bindCharacterLive2DWithEngine,
  playLive2DMotionWithEngine,
  setLive2DExpressionWithEngine,
  showLive2DWithEngine,
} from '@quajs/plugin-live2d'
import { createCharacter } from '@quajs/character'

// 1. Standalone stage instance (plane: 'scene' | 'subject' | 'stage')
await showLive2DWithEngine(engine, 'mascot', 'live2d/mascot/mascot.model3.json', {
  plane: 'stage',
  x: 1500,
  y: 820,
  width: 480,
  height: 520,
})

// 2. Attach to a character explicitly or via character.metadata.live2d (no static sprite required)
const heroine = createCharacter({
  id: 'heroine',
  name: 'Heroine',
  metadata: {
    live2d: {
      model: 'live2d/heroine/heroine.model3.json',
      expressionMap: {
        smile: 'f01',
        excited: { expression: 'f02', motion: { group: 'TapBody', index: 0 } },
      },
      lipSync: { mode: 'auto', parameterIds: ['ParamMouthOpenY'] },
    },
  },
})

await heroine.expression('smile') // auto-shows metadata-backed dynamic character
await bindCharacterLive2DWithEngine(engine, 'heroine', { scale: 1.05 })
await playLive2DMotionWithEngine(engine, 'heroine', 'TapBody', { targetKind: 'character', wait: true })
await setLive2DExpressionWithEngine(engine, 'mascot', 'happy')
```

## QuaScript Decorators

- `@ShowLive2D(id, modelOrOptions?, options?)`
- `@UpdateLive2D(id, patch)`
- `@HideLive2D(id)`
- `@RemoveLive2D(id)`
- `@ClearLive2D()`
- `@BindCharacterLive2D(character?, modelOrOptions?, options?)` (defaults to current dialogue `@Speaker` inside dialogue blocks)
- `@UnbindCharacterLive2D(character?)`
- `@PlayLive2DMotion(target, group, options?)`
- `@SetLive2DExpression(target, expression?, options?)`
- `@SetLive2DParams(target, params, options?)`
- `@SetLive2DLipSync(target, config, options?)`

## Renderer & State Boundary

- Coordinates (`x`, `y`, `width`, `height`, `offsetX`, `offsetY`) use logical stage units (`QuaViewProjection.layout`).
- Web/Vue renderers delegate character rendering through `registerWebCharacterVisualRenderer` and `characterLightingSvg`, reusing `<canvas data-qua-live2d-key="...">` elements across `VIEW_UPDATE` re-renders so WebGL contexts and playing motions do not reset.
- On the Web, `Live2DWebMountManager` owns canvas density for characters, stage instances and embeds. Its frame loop reads the stage scale times DPR, resizes the bitmap, calls `resize`, then draws in the same frame. `devicePixelRatio` in the driver contract is that combined ratio, and `width`/`height` stay logical. Never size a model canvas from `window.devicePixelRatio` alone.
- Scene renderers (`@quajs/renderer-scene/plugins/live2d` and `@quajs/renderer-{cocos,godot,unity}/plugins/live2d`) delegate character takeover through `registerSceneCharacterVisualRenderer` and invoke optional `SceneHost.live2d.mountModel` (Creator `CocosLive2DHost`, Godot `host.gd` `GDCubismUserModel` / `register_embed('live2d', ...)`, Unity `QuaEngineHost.cs` `live2d_*` hooks — Unity C#/Editor runtime checks require an installed Unity Editor and are not implied by Rust/JS tests).
- QuaUI embed tags and stage layers: use `Live2DEmbed` / `createLive2DQuiEmbed` in `@quajs/renderer-web/plugins/live2d` (with `embeds` / `resolveEmbed` on `createQuiWebOverlayHost` or `createEmbedWebRendererPlugin`), `presentEmbed` / `createEmbedSceneRendererPlugin` in Scene, Godot, Cocos (`@quajs/renderer-cocos/plugins/embed`, `CocosEmbedHost`), and Unity (`RegisterEmbed` + `RenderToLogicEvents.EMBED_EVENT`), and `NativeEmbedRenderProvider` (`embed_type: Some("live2d")`) in `quajs_wgpu_renderer` for zero-copy GPU rendering inside styled `<Embed />`, `view.embedLayers`, and `character.embed`. `quajs_native_runtime` registers `@quajs/plugin-live2d`'s `*WithEngine` script helpers for Hermes.
- `wait: true` on non-looping motions resolves via `Live2DRenderToLogicEvents.MOTION_ENDED` over `@quajs/pipeline` (correlated by `playbackId`). Host embed interactions forward to `RenderToLogicEvents.EMBED_EVENT` (`'embed/event'`).

## Runtime Package Provenance

- Runtime QPK activation stamps `contentPackageId` and merges `requiredRuntimePackages` into `view.plugins.live2d`, individual instances/bindings, and `bundleCache` lookups.
- Guarded `unloadRuntimePackage(packageId)` rejects active Live2D references; `{ force: true }` invokes `Live2DPlugin.onRuntimePackageUnload` -> `removeRuntimePackageLive2DWithEngine` to evict only projections belonging to that package while keeping base-game items intact. `onRuntimePackageDeactivate` runs the same eviction when a package is disabled, dormant, upgraded or fails to activate.
- Steps of a runtime package receive a package-scoped engine facade as `ctx.engine`, possibly a new one per step. Key plugin state (defaults, pending waits) by `engine.getStore()`, never by the engine object.

## Validation

```bash
pnpm --filter @quajs/plugin-live2d build
pnpm --filter @quajs/plugin-live2d typecheck
pnpm --filter @quajs/plugin-live2d exec vitest run
pnpm --filter @quajs/renderer-web exec vitest run test/live2d-spine.test.ts
pnpm --filter @quajs/renderer-scene exec vitest run test/live2d-spine.test.ts
```

After canvas, layout or driver changes, run `pnpm --filter @quajs/example-live2d-spine smoke`. It draws official sample models in Chrome and checks that each canvas matches the physical pixels of several window sizes and pixel ratios.

## Review Checklist

- Does `@quajs/plugin-live2d` avoid installing any third-party Cubism SDK dependency in `package.json` or `pnpm-lock.yaml`?
- Do `<canvas>` nodes survive unrelated `VIEW_UPDATE` renders without tearing down WebGL handles?
- Does each canvas bitmap match its on-screen size at several stage scales and DPRs, with no blank frame while resizing?
- Are character bindings merged cleanly with `character.metadata.live2d` without requiring a static `sprite`?
- Are `wait: true` motions correlated strictly by `playbackId` over `@quajs/pipeline`?
- Do runtime QPK saves, loads, rollbacks, and `{ force: true }` evictions preserve base items and clean up unloaded package items?
