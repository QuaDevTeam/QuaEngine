---
name: qua-scene-runtime
description: Maintain shared scene script bridge, resource leases, ordered input, UTF-8 scheduling, static assets and typed file-store runtime.
---

# Shared scene script runtime

@quajs/scene-runtime is neutral infrastructure used by Godot and Unity. scene-host remains contracts-only. createSceneScriptHost requires injected bridge/path resolvers/ticks/capabilities. Subentries bridge/globals/assets/store/security share implementation; target packages remain thin. Never import/select target cores here.

Keep resource leases pinned through media teardown, ordered async input, pending-capture rejection and unsupported API omission. Realm primitives supply UTF-8/cancellation/timers without DOM/network emulation. Generic typed file serialization/rollback takes target format IDs/namespaces; verify dates/bytes and unrelated-save preservation. No QuaScript decorators or loose runtime content path; static hosts reject dynamic modules and consume QPK.

Run package test/typecheck/build plus Godot/Unity host regressions. Fake bridges are contracts, not SDK/filesystem evidence. Godot native media/embedding and Unity C ABI consumers cover further tiers; Unity C# Editor/Player remains separate. Update this skill and owning target skills for API/capability changes.

## Distribution

The shared renderer bundles only the plugin contract, animation and settings form helpers used by scene projection. Keep plugin registration optional. Build before running `packages/render/scene/test/package.test.ts` so the isolated Node consumer imports the published entry without workspace peers.

The Vite helper in `packages/platform/scene-runtime/scripts/host-runtime.ts` stages the selected host's Cargo project under `dist/runtime`. Keep its source list and Turbo inputs in sync. Include the matching licenses and notices. Exclude Cargo output and local SDKs. The npm hosts must build with the checkout unavailable. Test both archives with `pnpm --filter @quajs/quack exec vitest run test/scene-host-package.test.ts`.

## Embedded module delivery

Host-specific module adapters forward only embedded_open/embedded_event and embedded-command cancel envelopes. Session authority is in @quajs/plugin-embedded, not scene-runtime, renderer or native projection maps. Preserve ordered ticks and cleanup; no eval or arbitrary host command bus.

Video background hosts report `video-result` with node and playback IDs. Route matching callbacks through `video/result` and unregister them on node release. Generated Cocos, Godot and Unity hosts accept optional deferred startup asset loading and a post-renderer-start business hook.

## QuaUI media and stacking

The scene renderer consumes the QuaUI surface and resolves each image, video or audio asset using its nearest package metadata. Reconcile video players and audio handles by stable overlay and node IDs, carry the playback projection through the host, and release handles at unmount. Preserve QuaUI paint rank, inherited clips, and logical parents when positioning host nodes for hit testing.

- `SceneHost` optional `live2d`, `spine`, and `embed` capabilities (`mountModel`/`mountSkeleton`/`mountEmbed` -> update/dispose) share the `@quajs/scene-runtime` resource lease table (`bridge.resource(source, kind)`), track tick-drained completion/embed events (`live2d-motion-ended`, `spine-animation-ended`, `embed-event`), and release active handles and file leases on unmount or `destroy()`.

Shared QUI in `renderer-scene/qui` uses one `SurfaceMotion` per overlay on `host.runtime.now()` and repaints only running nodes through `host.scheduler`. Hover, press, focus and running transitions are keyed by surface node ID, so they survive a new projection. Scrolling moves sticky boxes through `restick` in `qui.ts`, which must agree with a fresh render at the same offset. Mixed-style text (`Span` runs and rich dialogue) goes through `mountSceneText` from `@quajs/quaui/scene`, never through markup: `renderer-scene/text` supplies the host's font metrics and `dialogueRuns`, and the fragments arrive as `Span` nodes with `wrap: false`. A host must draw those on one line centred in their line height, honour `fontStyle` and `fontWeight`, and return `width` (counting spaces and letter spacing at the end) and `baseline` from `measureText`. Call `sceneFontsChanged` after fonts change. Links are entries of their own in `qui.ts`, one per line, sharing the run's key. Engine hosts must scale a node from its anchor together with its children (`scaleX`/`scaleY`), and repeat a `tiled` sprite at `SceneHostSpriteOptions.tile`, from the node's top-left corner. QSS `filter` reaches a host in two parts. Colours of boxes, text and indicators arrive already filtered, and `SceneHostSpriteFilter.color` lists up to eight 3x4 matrices (rows of r, g, b and offset) to apply to a sprite's or video's straight colour in order. `SceneHostTransform.blur` is a Gaussian sigma in the node's own units and applies to the node's finished picture together with its children, before its opacity. Because blur always comes last, a colour filter that clips after a blur differs slightly from CSS.

Cocos draws a blurred node through `cocos-host/src/creator-group.ts`: the node moves off screen under `qua-offstage`, a camera renders it with its children, passes alternate between layers `1<<18` and `1<<19`, and a view sprite takes its place among its siblings. The passes must not share a layer, or a camera draws the texture it renders into. Creator `Graphics` ignore cascaded opacity, so the host multiplies node and ancestor opacity into box colours, up to the nearest blurred ancestor. The SDK `VideoPlayer` is a DOM element below the canvas, so `creator-dom-video.ts` filters it with CSS, and `surroundVideos()` adds the opacity and blur of the nodes around it. A blurred node that holds one is not grouped, so its other content stays sharp.
