---
title: "Asset loading scene"
description: "Display loading progress before entering a chapter, with engine-owned error and retry states."
order: 20
---

## Setup and responsibilities

`AssetLoadingPlugin` from `@quajs/plugin-asset-loading` holds loading state in the engine and publishes a projection for the UI. Renderers display the title, phase, progress, and error, then send player retry intents back through the plugin's retry event.

```ts
import { AssetLoadingPlugin } from '@quajs/plugin-asset-loading'

const loading = new AssetLoadingPlugin()
engine.use(loading)
// Run after engine.init() completes; downloadChapter is your project's own loader task.
await loading.run('Preparing the next chapter', async (report) => {
  report({ phase: 'preparing', progress: null })
  return await downloadChapter(report)
})
// Only enter the target chapter after run() finishes.
```

In this snippet, `engine` and `downloadChapter` stand for your project's own objects. Actual byte downloads, signature verification, bundle mounting, and asset preloading stay in QuaAssets and `RuntimeContentManager`.

## Failures and retries

When a loading task fails, the plugin keeps the error state visible and waits for the player to trigger a retry. Because retrying runs the same task function again, keep download and mount steps idempotent so repeated requests for the same bundle are safe. One plugin instance can run only one loading scene at a time. Calling `onBeforeJump()`, `onBeforeRollback()`, `onBeforeLoad()`, or `destroy()` cancels pending loading waits and renderer preparations, so a late-finishing task never writes stale state back into a new or restored scene.

## Versioned Web assets

Keep entry HTML, asset indexes, and QPK bundle versions aligned. When shipping an update, upload the new bundles before switching the entry point to the new index so older pages never request mismatched files. See [Web resource loading pipeline](/docs/en/design/web-asset-loading) for the full flow and contracts.

## Target wiring

Mount the matching loading screen for your active rendering target. A renderer must not jump to the next scene on its own just because a progress bar reached 100%; the engine host always decides when preparation is complete and when to switch scenes.

When a destination scene needs local QPK images decoded into GPU residency before reveal, call `loading.prepareRenderer(title, images, onPrepared?)`. Each batch accepts up to 12 unique local images (`{ assetType: 'images' | 'characters', assetName, provenance? }`), tracks GPU upload acknowledgements over `asset-loading/renderer-progress`, and passes `{ presented: boolean }` to `onPrepared` once preparation and any minimum visible window finish:

```ts
await loading.prepareRenderer('Warming scene textures', [
  { assetType: 'images', assetName: 'bg/station-night.webp' },
  { assetType: 'characters', assetName: 'alice/base.png' },
], async ({ presented }) => {
  if (presented) {
    // Run an outro transition only when the loader actually reached the display.
  }
})
```

## Optional startup orchestration

Projects can go straight to an existing scene entry. When you want a staged startup sequence, register your scenes in the game entrypoint and call `defineBootstrap().start(engine)` once. Calling the same bootstrap repeatedly on the same engine shares the in-flight startup task. The loading screen always renders on the `asset-loading` system overlay layer, and your project chooses the first scene once preparation finishes. Register both main menus and studio openings as normal scenes.

```ts
import { scene } from '@quajs/engine'
import { AssetLoadingPlugin, defineBootstrap } from '@quajs/plugin-asset-loading'

const startup = defineBootstrap({
  title: 'Loading',
  prepare: async (report) => {
    await assets.loadBundle('main.qpk', { expected: mainIdentity, onState: report })
  },
  entry: () => scene(showOpening ? 'studio-pv' : 'main-menu'),
})

engine.use(new AssetLoadingPlugin())
await engine.init()
// Register studio-pv and main-menu here, then connect the active target's renderer.
// Add startup.surface to that renderer's feature surfaces.
await startup.start(engine)
```

Omitting `prepare` enters `entry` directly. When `prepare` is provided, the plugin publishes loading state first and evaluates `entry` after preparation succeeds. The target scene's `init` can build menu layout while the loading overlay is still up, and `run` starts after the overlay closes. Scenes that may wait for player input should start after a renderer is connected. On Native, the synchronous host entrypoint must return first and leave work that requires rendered frames to the frame loop.

The default surface renders phase, progress, errors, and a retry button. Return a QUI root node from `loadingSurface(state, context)` to replace the appearance. Project from `state.visible`, `phase`, `progress`, `loaded`, and `total`; when the total size is unknown, display loaded bytes or indeterminate progress. A custom retry button emits `ui/intent` with `action` set to `asset-loading-retry`. Fonts and images required for the first frame must be present in assets available at startup.

## Native desktop cold start

Standalone windows prepare resources offscreen. The host starts its clock when the first complete loading frame is ready. Content that finishes first appears immediately, and errors always reveal the retry screen. Set `nativeStartup` when registering the plugin to change the timing.

| Option | Default | When measurement starts |
| --- | --- | --- |
| `revealAfterMs` | 400 ms | The first complete loading frame starts the wait before considering a reveal. |
| `minVisibleMs` | 450 ms | The first successful loading presentation starts the minimum visible time before handoff. |
| `handoffGraceMs` | 450 ms | GPU completion gives the game time to publish the destination view. |

Each field accepts non-negative integer milliseconds; omit any field to keep its default. `revealAfterMs` and `handoffGraceMs` can overlap before the loader is shown: if GPU preparation finishes early, `handoffGraceMs` gives the game a grace window to publish the destination view directly without flashing the loading screen. Set both `revealAfterMs` and `handoffGraceMs` to `0` to show a complete loading frame as soon as possible. Set `nativeStartup: 'skip'` to wait for content or an error.

For decisions based on actual progress, supply a synchronous `strategy`. This example checks after 300 ms and gives a nearly complete task another 120 ms at a time, up to 900 ms.

```ts
import { AssetLoadingPlugin } from '@quajs/plugin-asset-loading'

const loading = new AssetLoadingPlugin({
  nativeStartup: {
    revealAfterMs: 300,
    minVisibleMs: 500,
    handoffGraceMs: 200,
    strategy({ elapsedMs, progress, finishing }) {
      if (finishing)
        return 'skip'
      if (elapsedMs < 900 && progress !== null && progress >= 0.8)
        return { waitMs: Math.min(120, 900 - elapsedMs) }
      return 'show'
    },
  },
})
engine.use(loading)
```

The host requests a decision only when it could reveal the loader. The callback receives `title`, `attempt`, `phase`, `progress` (0 to 1 or `null`), `elapsedMs` and `finishing`. The host measures elapsed time from the first complete loading frame. Return `'show'`, `'skip'` or an object with a positive integer `waitMs` for a later check. Invalid results or exceptions restore normal timing. Scripts, resource preparation and GPU uploads continue during the wait.

The `prepareRenderer` callback receives `presented: true` only for a loading screen that reached the display. Use it to decide whether to fade out. This policy applies only to the first reveal of a standalone desktop window. Later chapters, Web, editor previews and mobile hosts keep their own presentation behavior.

## Opening videos, menus, and story scenes

For an opening video scene, choose a distinct `playbackId` and call the background plugin's `setVideoBackground(assetName, { playbackId, loop: false, muted: true })`. Subscribe to `video/result` on `@quajs/pipeline`, match that playback's `id`, and handle `ended` or `error` in game code. Route both the skip button and natural playback end to the same run-once transition, and remove the listener when leaving the scene. A menu scene can use a `loop: true` video background beneath a QUI menu with transparent regions. The demo project enables this flow with `VITE_QUA_OPENING=1`.

QuaScript represents scene-stack navigation as explicit steps. The two snippets below belong to a story scene and a phone overlay scene:

```qs
@PushScene(scene('phone'), { presentation: 'overlay' })
The call ended.
@GotoScene(scene('main-menu'))
```

```qs
@PopScene()
```

`gotoScene` replaces the top of the stack, `pushScene` stores the return position, and `popScene` resumes after the calling step. The logic layer also provides `resetTo(scene(...))` to clear the stack and switch the root scene. Any scene that can be returned to must register a factory; state that needs to persist across instances can be returned from `captureState()` and read from `context.initialState` inside `init(context)`. The scene stack is serialized with saves, and runtime package dependencies stay attached to saved return points.

Native release builds can set `targets.native.build.startupAssets` to the full QPK member paths required for the first frame. The bundler automatically includes the game entry script and emits a separate startup bundle. Remaining content packages are verified against the manifest's pinned SHA-256 on first read and then reused by the process. Cocos, Godot, and Unity game entrypoints can export `deferStartupAssets = true` and call the host-provided `prepareStartupAssets(report)` inside `onRendererReady` once the renderer is running, so bundle loading happens behind a visible UI.
