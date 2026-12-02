---
name: qua-scene-runtime
description: Maintain shared scene script bridge, resource leases, ordered input, UTF-8 scheduling, static assets and typed file-store runtime.
---

# Shared scene script runtime

@quajs/scene-runtime is neutral infrastructure used by Godot and Unity. scene-host remains contracts-only. createSceneScriptHost requires injected bridge/path resolvers/ticks/capabilities. Subentries bridge/globals/assets/store/security share implementation; target packages remain thin. Never import/select target cores here.

Keep resource leases pinned through media teardown, ordered async input, pending-capture rejection and unsupported API omission. Realm primitives supply UTF-8/cancellation/timers without DOM/network emulation. Generic typed file serialization/rollback takes target format IDs/namespaces; verify dates/bytes and unrelated-save preservation. No QuaScript decorators or loose runtime content path; static hosts reject dynamic modules and consume QPK.

Run package test/typecheck/build plus Godot/Unity host regressions. Fake bridges are contracts, not SDK/filesystem evidence. Godot native media/embedding and Unity C ABI consumers cover further tiers; Unity C# Editor/Player remains separate. Update this skill and owning target skills for API/capability changes.

## Embedded module delivery

Host-specific module adapters forward only embedded_open/embedded_event and embedded-command cancel envelopes. Session authority is in @quajs/plugin-embedded, not scene-runtime, renderer or native projection maps. Preserve ordered ticks and cleanup; no eval or arbitrary host command bus.

Video background hosts report `video-result` with node and playback IDs. Route matching callbacks through `video/result` and unregister them on node release. Generated Cocos, Godot and Unity hosts accept optional deferred startup asset loading and a post-renderer-start business hook.

## QuaUI media and stacking

The scene renderer consumes the QuaUI surface and resolves each image, video or audio asset using its nearest package metadata. Reconcile video players and audio handles by stable overlay and node IDs, carry the playback projection through the host, and release handles at unmount. Preserve QuaUI paint rank, inherited clips, and logical parents when positioning host nodes for hit testing.

- `SceneHost` optional `live2d`, `spine`, and `embed` capabilities (`mountModel`/`mountSkeleton`/`mountEmbed` -> update/dispose) share the `@quajs/scene-runtime` resource lease table (`bridge.resource(source, kind)`), track tick-drained completion/embed events (`live2d-motion-ended`, `spine-animation-ended`, `embed-event`), and release active handles and file leases on unmount or `destroy()`.
