# @quajs/scene-runtime

Platform-neutral, byte-oriented runtime shared by Godot and Unity script hosts. It selects no target core and imports neither target host, while `@quajs/scene-host` remains contracts-only.

`createSceneScriptHost({ bridge, resourcePath, storagePath, onTick, capabilities })` manages transient nodes, `measureText` metrics delegation, resource leases, packed live audio effects and room acoustics transport, Live2D/Spine/`<Embed>` lifecycle event forwarding, ordered async input, frame callbacks, and pending captures. Calling `destroy()` rejects pending captures and removes listeners; unsupported capture APIs are omitted automatically based on host capabilities.

The bundled `native/` directory contains the `quajs_scene_vm` Rust crate shared by the Godot GDExtension and Unity C ABI hosts. It embeds Hermes bytecode and QuickJS backends behind a single-job-per-turn scheduler that advances `drainMicrotasks(1)` on Hermes or `JS_ExecutePendingJob` on QuickJS within the 4 ms per-frame job budget. At package build time, `scripts/host-runtime.ts` stages `quajs_scene_vm` and its companion Rust crates into each published host's `dist/runtime` directory so generated Godot and Unity projects compile standalone outside the monorepo.

Subentries `./bridge`, `./globals`, `./assets`, `./store`, and `./security` provide strict relative path validation, per-realm UTF-8/cancellation/timer scheduling, exact-byte asset hashing, typed file records with transaction rollback, and static-only trust enforcement. Godot thin adapters retain their public names and storage layout, while each target chooses its own format IDs and namespaces. No DOM/network emulation, target bootstrap, QuaScript decorators, or loose runtime content paths belong in this package.

Narrative authority remains in engine/store and renderer intents flow through `@quajs/pipeline`. Validate changes with package tests, typecheck, and build alongside Godot/Unity host tests and native regressions. Fake bridges verify scheduling, cancellation, pinned leases, and rollback logic, not SDK rendering or physical disk durability.
