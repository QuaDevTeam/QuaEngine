---
title: "Embedding exported modules"
description: "Export standalone story modules for Web, Godot, Creator, Unity, or Native and pass inputs and results with qua-embedded."
order: 6
---

## Export a module

When QuaEngine runs as a narrative submodule inside a larger game, the parent game owns maps, quests, accounts, navigation, and reward grants, while the QuaEngine module owns story state, choices, saves, and audio intent. The parent project provides a display region and packages the final app with its own toolchain.

```sh
pnpm exec quack project build --target web --embedded --all
pnpm exec quack project build --target godot --embedded --all
pnpm exec quack project build --target cocos --embedded --all
pnpm exec quack project build --target unity --embedded --all
pnpm exec quack project build --target native --embedded --all # currently supported on the host macOS architecture
```

Module export depends on `@quajs/plugin-embedded` (install the matching version in standalone npm projects; inside a QuaEngine monorepo checkout, build public packages first—the repository `demo` already declares this workspace dependency). For Godot and Unity, the `@quajs/godot-host` and `@quajs/unity-host` npm packages ship self-contained Rust runtime sources and `Cargo.lock` files under `dist/runtime`, so exporting requires no QuaEngine repository checkout. Each command builds one target only and defaults to `dist/embedded/<target>`, or a custom destination via `--output <dedicated-dir>` and `--result-file <file>`. Failed or cancelled builds keep the previous valid output and refuse to overwrite authored project directories—**never point `--output` at your parent project**. The Native shared library currently builds on macOS only and uses its own embedded entry separate from the standalone app entry.

Every export directory includes `module.json` (target, identity, protocol version, entry points, and file hashes), `target-bundle-manifest.json`, compatibility metadata, and a standalone README. Exported modules exclude parent startup scenes, `Game` classes, and `ProjectSettings`. Native dynamic libraries for Godot and Unity match the build host's OS and CPU architecture; cross-platform distribution requires rebuilding and verifying on each target OS.

| Parent project | Files to merge or ship | Mounting and startup entry |
| --- | --- | --- |
| Web | Full module directory plus `client.js` | SDK creates an iframe via `mountEmbeddedFrame()` |
| Godot 4.7.x | `project-files/` | Instantiate the scene named in `module.json`, call `open_story()` |
| Creator 3.8.8 | `project-files/` (plus `native/` for native media) | Call generated runtime `start()` on a parent node |
| Native C ABI 1 | `lib/`, `include/`, runtime, QPK, and manifests | Parent app creates a handle, attaches `CAMetalLayer`, and drives `tick` and `poll` |
| Unity 6000.3 | `Packages/com.quajs.unity-host` | Attach `QuaEngineHost` under a parent Canvas, call `QuaEngineHost.OpenStory()` |

When story content updates, ship the full artifact from one build together and replace files only after closing active sessions. Upgrading a native host library requires restarting the target Editor or Player and rebuilding (module export is not a native binary hot-swap mechanism). Keep parent account saves outside generated directories. Check for path and metadata collisions before merging so existing project settings are not overwritten. See [Host compatibility](/docs/en/platforms/compatibility) for version bounds and verification limits.

## Business entry: inputs, outcomes, and persistence

Scene targets (Godot, Creator, Unity) reuse `targets.<target>.build.entry`. The Web target declares a separate embedded entry and allowed parent origins:

```yaml
targets:
  web:
    build:
      embeddedEntry: src/embedded-web.ts
      embeddedViteConfig: vite.embedded.config.ts # optional
      embeddedOrigins:
        - https://game.example.test
```

The Web entry exports `bootstrap(services)` and returns the initialized `engine` and `destroy()`. Passed `services` include `assets`, `adapter`, `store`, `project`, `layout`, `container`, `signal`, and `embedding`. The exporter constructs the Web DOM renderer automatically, and your entry may return optional `rendererPlugins`. Import styles explicitly from your entry; the exporter wires generated CSS into the HTML. A full standalone Vue app entry cannot be reused as an embedded factory directly.

Godot, Creator, and Unity entries also receive `services.embedding` alongside existing services such as `host` and `assets`, and may return two optional lifecycle hooks:

```ts
export async function bootstrap(services) {
  const engine = await createStoryEngine(services) // project-defined initialization factory
  return {
    engine,
    async onEmbeddedOpen(story) {
      const questId = story.parameters.questId
      // Parameters enter project logic; progression and input still flow through engine, plugins, and pipeline.
      const accepted = await playNpcConversation(engine, questId)
      await story.complete({ questId, accepted })
    },
    async beforeEmbeddedResult(outcome) {
      // Wait for save persistence here; omit this hook if persistence is not needed.
      await engine.saveToSlot('embedded-session', {}, {
        preview: { mode: 'disabled' },
      })
    },
    async destroy() { await engine.destroy() },
  }
}
```

Your project implements `createStoryEngine` and `playNpcConversation`, and must clean up allocated resources if initialization fails. `onEmbeddedOpen` fires after both engine and renderer are ready and may return a long-running async story promise without blocking the host from obtaining the session handle. `story.parameters` is a deep-cloned JSON copy. Calling `complete(value)`, `cancel(reason)`, or `fail(error)` routes state through the logic plugin; renderers never decide business outcomes.

Inside the engine, you can also access the plugin via `engine.getPluginById('@quajs/plugin-embedded')` or emit `embedded/complete` and `embedded/cancel` events with `sessionId` over `@quajs/pipeline`. No dedicated QuaScript syntax is added; see [Embedded session plugin](/docs/en/reference/embedded) for the full API.

If a save load or rollback restores an earlier node, the session lease rebinds automatically to the current host `sessionId` and parameters rather than replaying a prior host outcome. Parent projects should still verify quest or business identity before applying results.

**Completion, cancellation, and error produce at most one terminal outcome—first wins.** The engine awaits `beforeEmbeddedResult` before delivering the outcome to the parent project. If persistence fails, the outcome becomes `error / PERSISTENCE_FAILED` so the parent game never grants rewards prematurely. Once an outcome is emitted, the session tears down automatically and emits the closed notification only after cleanup completes; closing before an outcome settles emits a cancelled result. Enforce your own timeouts and cancellation inside persistence and cleanup hooks: Godot and Unity native VMs drain with a shutdown deadline and force-release with `SHUTDOWN_TIMEOUT` on expiry; Native C ABI lets the parent app enforce a deadline and call abort without falsely confirming a save; Creator shares the parent JS realm and cannot forcibly abort arbitrary host main-thread code. Cancelling is distinct from hiding the UI, and there is no universal pause API across all plugins.

## Web parent projects

Deploy the exported Web module directory over HTTP(S), then import the generated SDK in the parent page:

```ts
import { mountEmbeddedFrame } from './story-module/client.js'

const story = mountEmbeddedFrame({
  container: document.querySelector('#story-region'), // parent page assigns concrete dimensions
  url: 'https://story.example.test/',
  sessionId: crypto.randomUUID(),
  storageNamespace: 'my-game/account-42',
  parameters: { questId: 'npc-42' },
})
await story.ready
const outcome = await story.result
await story.closed
// Validate business output only when outcome is completed, then apply idempotent host updates.
```

Both sides validate exact `origin`, `source`, `sessionId`, and message schemas. Wildcard `*`, local `file://` origins, and undeclared actions are rejected. The SDK sends only `open` and `cancel` and accepts only `ready`, `result`, `error`, and `closed`. Calling `destroy()` requests cancellation and waits for close, rejecting on timeout and removing the iframe it created; closing before initialization finishes still delivers cancellation once the child frame loads.

Even on the same origin, isolate player saves per account with `storageNamespace` and isolate asset caches per product boundary. Test user-gesture activation, media permissions, CSP, and cross-origin storage policies on your real deployment origin. If a session fails or cancels before `ready`, the `ready` promise rejects while `result` still resolves with the terminal outcome. The SDK does not expose arbitrary script evaluation, raw store writes, or loose resource injection.

## Godot parent projects

Merge the exported `project-files/` directory into your Godot parent project while keeping its directory structure intact and preserving your parent configs:

```text
addons/quaengine/                         # shared addon and host-built native library
qua_modules/<ID>/module.tscn              # instantiable Control node
qua_modules/<ID>/content/qua/             # compiled game program (runtime.hbc, or runtime.js under QuickJS) and static QPK
qua_modules/<ID>/content/target-bundle-manifest.json
```

Instantiate the scene listed under `entry.scene` in `module.json` and attach it to a parent container. Auto-start is off by default so the parent decides when to open the story:

```gdscript
var story = load("res://qua_modules/<id-from-module-json>/module.tscn").instantiate()
story.storage_namespace = "my-game/account-42"
$StoryRegion.add_child(story)
story.story_message.connect(on_story_message) # full message envelope including sessionId
story.story_result.connect(on_story_result)   # outcome Dictionary
story.module_closed.connect(on_story_closed)
story.open_story("npc-42-attempt-1", {"questId": "npc-42"})
# Cancel explicitly with: story.cancel_story()
```

Call all control methods on the main thread, and wait for `module_closed` before freeing the node or starting the next session. Calling `stop_module()` also drives cancellation settlement and resource cleanup. Because the shared addon lives at `res://addons/quaengine`, confirm matching engine versions before merging multiple story modules into one parent project so mismatched native libraries never overwrite one another.

**Merge the exported `export-filter.txt` into your parent export preset's `include_filter`.** It lists the module's compiled game program (`runtime.hbc` or `runtime.js`), QPK, and manifest paths—running in the Godot editor does not guarantee non-`.tres` files are packaged when exporting a Player. Keep your parent project's remaining export settings and install matching export templates. Internally, outcome signals dispatch outside the native tick loop, and `module_closed` emits only after native resources finish releasing.

## Creator parent projects

When merging `project-files/` into a Creator parent project, check for path and UUID conflicts and retain `.meta` files (assets currently load from their generated paths). The exporter omits standalone startup files such as `QuaBootstrap.ts`, `main.scene`, and the `Game` class.

```ts
import { start } from './qua-runtime/runtime.js'
const story = await start(storyRegion, {
  request: {
    protocol: 'qua-embedded', version: 1, type: 'open',
    sessionId: 'npc-42-attempt-1',
    storageNamespace: 'my-game/account-42',
    parameters: { questId: 'npc-42' },
  },
  input: scopedInputBridge,
  layout: containerLayoutBridge,
  onMessage: message => console.info(message.type),
})
const outcome = await story.result
await story.destroy()
// Cancel explicitly with await story.cancel(), then await destroy().
```

See [Embedding in an existing Creator project](/docs/en/platforms/cocos#embedding-in-an-existing-creator-project) for scoped input and container size bridge examples. One runtime instance runs one active session at a time; await full `destroy()` before calling `start()` again. Closing the module does not exit the parent app.

macOS native media files are extracted into `native/` alongside `integration.cmake`. Wire that CMake fragment into your parent native build and register `registerQuaCreatorAudio` and `registerQuaCreatorVideo` in your existing JSB setup without replacing your parent `Game` class. On Web, the parent project coordinates transparent Canvas backgrounds and DOM layering required for video playback. Verify native integration directly inside the target SDK parent project—Web checks do not cover native builds.

## Unity parent projects

Install the exported local UPM package in Unity Package Manager, add `QuaEngineHost` under a parent Canvas `RectTransform`, set `autoStart` to `false`, and assign `contentPrefix` from `module.json` along with the player's `storageNamespace`:

```csharp
module.StoryMessage += OnStoryMessage; // JSON envelope with sessionId and type
module.StoryResult += OnStoryResult;   // outcome JSON
module.Closed += OnStoryClosed;
module.OpenStory("npc-42-attempt-1", "{\"questId\":\"npc-42\"}");
// Cancel explicitly: module.CancelStory(); call StopModule() when navigating away.
```

Exported module packages omit Editor helpers that create standalone parent scenes. Callbacks dispatch outside native ticks, `Closed` fires after VM and media cleanup completes, and the parent's Canvas, cameras, navigation, and global settings remain untouched. Separate `QuaEngineHost` components each own an isolated VM, but never force-combine distinct exports by duplicating identical UPM package names or native plugins.

**The Unity target still awaits C# compilation, Play Mode, Player build, and IL2CPP verification inside a real Unity Editor.** Current Rust and recording-bridge tests cover protocol contracts only and do not verify Unity C# compilation or real rendering output. See [Unity integration and embedding](/docs/en/platforms/unity).

## Native parent apps

Running `--target native --embedded` builds dynamic and static libraries for the host macOS architecture backed by Hermes and wgpu/Metal. It needs the [Hermes SDK](/docs/en/platforms/native) on the build computer. Configure a dedicated embedded entry rather than reusing a standalone desktop window entry:

```yaml
icons:
  source: assets/app/icon.png # module identity metadata only; parent app keeps its own icon
targets:
  native:
    enabled: true
    platforms: [macos]
    profiles: [release]
    build:
      cargoManifest: ../QuaEngine/packages/native/Cargo.toml
      embeddedEntry: src/embedded-native.ts
      embeddedViteConfig: vite.embedded-native.config.ts # optional
```

Your source project must depend on a matching version set of `@quajs/assets-native`, `@quajs/store-native`, `@quajs/engine-native`, and `@quajs/plugin-embedded`. Return `engine`, `destroy`, and outcome hooks as shown above; passed `services` include native `host`, `assets`, `adapter`, `store`, `project`, `layout`, and `embedding`. `store` persists to disk by default. You may return a pure `projectNativeView(view)` function to customize native DTOs, or return `featureSurfaces` to use default projections. In either case, state stays in the engine and input stays on the pipeline.

The export includes `lib/libquajs_native.dylib`, `lib/libquajs_native.a`, `include/qua_native.h`, `runtime.hbc`, `qua/`, `native-module.json`, and manifests. **Ship the complete output together and pin the expected SHA-256 of `module.json` in your parent app's build config.** Pass that expected hash when creating the handle so the library verifies the manifest and all files before startup (never read the expected hash from the same writable directory, which defeats independent verification). Also check the linked SDK version in your parent release pipeline.

Follow the lifecycle sequence defined in the C header:

1. Call `qua_native_create(configJson, length, &handle)` with absolute paths for `moduleDirectory`, `moduleManifestSha256`, and a writable `storageDirectory`.
2. On the main thread, attach the parent app's `CAMetalLayer` (with `framebufferOnly = NO` and physical `drawableSize`) via `qua_native_attach_metal_layer`. The parent app keeps its `NSView`, window, and main run loop; the library never creates hidden windows or exits the process.
3. Call `qua_native_open` with a standard `open` JSON payload. Drive `qua_native_tick` from a parent timer and drain `ready`, `result`, `error`, and `closed` messages with `qua_native_poll` (avoiding re-entrant callbacks from native code back into the parent). Call `poll` with a null buffer first to query byte length, then allocate enough space for full UTF-8 without a trailing `NUL`; an undersized buffer leaves the message queued.
4. Forward pointer, advance, and focus events via `qua_native_input` only while the story view has focus. On resize, pass physical pixels and backing scale; pointer `x`/`y` use top-left view coordinates in points.
5. When navigating away, call close and keep pumping `tick` and `poll` until `closed` arrives, then destroy the handle and remove the view. If shutdown times out, the parent app decides whether to call abort explicitly; forced release does not guarantee that business outcomes or the latest save were written. Create a new handle to start another session.

Each handle is bound strictly to its creating thread, and sessions with an attached Metal layer must run exclusively on the macOS main thread. Each handle owns an independent Hermes VM, and separate player accounts should use distinct `storageNamespace` values. Exclusive file locking prevents concurrent corruption within the same module and account namespace, and record updates use atomic file replacement so saves survive process restarts (note that storage is not a cross-record database transaction and does not encrypt data automatically). If a prior crash leaves behind `session.lock` or `records.pending`, recover only after confirming the previous process is dead—never preempt a live session. Close active instances before upgrading a module, restart the parent app after upgrading the SDK, and never load two conflicting versions of the dylib with colliding install names in the same process.

For production packaging, place the dylib inside the parent app's `Frameworks` directory, configure runpaths, and sign it with your app identity (the exported ad-hoc signature is for local testing only). Verify sandbox storage entitlements, background audio policy, and OS interruption handling in your parent app.

The export includes `examples/macos-parent.m` (a standalone Cocoa/Metal parent window example) and `examples/protocol.c` (a headless protocol consumer); Cocoa build flags are documented in source comments to test host timers, resizing, and result delivery. C ABI 1 supports pointer, primary touch, standard gamepad buttons, advance, and focus input, while IME text input, scroll wheels, and custom keyboard bindings remain the parent app's responsibility. Windows, Linux, iOS, Android, and universal binary exports are not implemented yet, and `macOS 11.0` is only a build deployment target rather than a tested runtime OS. See the [Native C ABI 1 SDK](/docs/en/reference/native-sdk).

## Protocol limits and verification

The `qua-embedded` v1 protocol requires valid finite JSON: cyclic structures, getters, prototype-pollution keys, and non-JSON objects are rejected, nesting depth is capped at 24 levels, and encoded payload size is capped at 64 KiB. `sessionId` allows 1 to 128 ASCII letters, digits, underscores, dots, or hyphens; `storageNamespace` must be a safe relative namespace. Parameters are data only—never executable code, script updates, or loose asset pushes. Content updates remain bound to build-time QPKs and hash verification.

`result.outcome` takes the shape `completed` (with `value`), `cancelled` (with `reason`), or `error` (with `code` and `message`). Check `sessionId` and business result versions idempotently before granting rewards or processing purchases so replay, save loads, or retries never double-grant. Cleanup failures emit an additional error message—do not treat them as a clean close.

Repository consumer tests verify Web, Godot, Creator, and Unity export flows, target isolation, file hashes, and outcome round-trips in the real native plugin. `demo/scripts/embedded-module-smoke.mjs <parent-dir-of-four-targets>` exercises completion, cancellation, persistence failures, close-during-init, and parent survival in real Chrome and Godot; `demo/scripts/cocos-embedding-smoke.mjs <cocos-module-dir>` checks Creator Web outcomes and input cleanup; and `native-embedded-project.test.ts` checks real Hermes execution and cross-process saves, with `QUA_NATIVE_VISUAL_SMOKE=1` launching a real Cocoa parent window. After integrating into your own parent project, run through the [integration acceptance checklist](/docs/en/guides/embedding#integration-acceptance-checklist) on target devices.
