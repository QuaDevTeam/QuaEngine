---
title: "Unity adaptation and UPM embedding"
description: "Generate Unity 6.3 LTS (6000.3) projects or embed the UPM story module in an existing Canvas, with native bridge and verification boundaries."
order: 5
---

## Current adaptation scope

Unity is a standalone `unity-core` target. `@quajs/unity-host` projects scenes onto C# uGUI and Unity media components, with each component instance owning an isolated JavaScript VM (Hermes) in a Rust plugin. `@quajs/renderer-unity` builds on `@quajs/renderer-scene`, and `@quajs/scene-runtime` shares byte loading, asset leases, input scheduling, and file persistence with Godot. No Node server, browser, or WebView is required at runtime.

The initial target line is **Unity 6.3 LTS (6000.3)**, with the default generated project pinned to **6000.3.28f1**. Configuration accepts stable patch releases in the same 6000.3 line and rejects other major versions or prereleases; exact declarations are written into `qua-host-compatibility.json`. Because this is an initial desktop/UPM adaptation, **live verification in real Unity Editor and Player builds has not been completed yet** (Unity Editor is not installed in the current build environment, so native-bridge and recording-host tests validate protocol and lifecycle logic only—they do not substitute for C# compilation or real rendering tests).

## Generate a project from source

Install Node.js 22.x (≥22.22.2), pnpm 12.30.1, Rust/Cargo, and a C compiler. Also [build the Hermes SDK](/docs/en/platforms/godot#choose-the-javascript-engine) once. Merge the block below into your existing `qua.project.yaml`, keeping your project identity and other targets:

```yaml
targets:
  unity:
    enabled: true
    editorVersion: 6000.3.28f1
    projectDir: dist/unity/workspace
    layout: landscape
    build:
      entry: src/targets/unity/main.ts
      viteConfig: vite.unity.config.ts
      profile: debug
```

`build.jsEngine` selects Hermes bytecode (default) or QuickJS and works as on [Godot](/docs/en/platforms/godot#choose-the-javascript-engine).

Your entry module must export an async `bootstrap(services)` function returning the initialized `engine` and `destroy()`. `services` supplies `host`, `assets`, `adapter`, `store`, `project`, `layout`, static-bundle trust policy, and a loader that rejects dynamic modules. Shared QUI surfaces, features, dialogue, and choice projections are reused alongside Godot and Cocos—see the [demo Unity entry](https://github.com/QuaDevTeam/QuaEngine/blob/main/demo/src/targets/unity/main.ts) and [shared scene bootstrap](https://github.com/QuaDevTeam/QuaEngine/blob/main/demo/src/targets/scene/main.ts). Do not import target cores inside ordinary plugins.

```sh
pnpm exec quack project build --target unity --all
```

For the repository demo, run `pnpm --dir demo build:unity`. Output contains `ProjectSettings/ProjectVersion.txt`, `Packages/manifest.json`, the target manifest, compatibility JSON, and `Packages/com.quajs.unity-host`. The built native plugin matches the build host's OS and CPU architecture—rebuild on each target OS before distributing there. Failed builds preserve the previous output, and the generator refuses to overwrite authored project or source directories.

Open the generated directory with the pinned Unity Editor version. The Editor helper matched by `.qua-generated.json` creates `Assets/QuaEngine/Main.unity` automatically; open that scene and enter Play Mode. A real `Packages/packages-lock.json` is generated only after Unity imports the project for the first time (review and commit it once generated). Always verify C# compilation, Play Mode execution, and Player builds in a real Editor before shipping.

## Embed in an existing Unity project

In your existing Unity project, install **`Packages/com.quajs.unity-host`** from the generated output as a local package in Unity Package Manager. Never copy the entire generated project over your own `Packages`, `ProjectSettings`, or scenes. The auto-scene Editor helper runs only inside standalone generated projects marked with `.qua-generated.json` and leaves parent projects untouched.

Create a `RectTransform` with non-zero dimensions under your parent Canvas and attach `QuaEngineHost`. Set `autoStart` to `false`, assign the exported `contentPrefix` and a per-account `storageNamespace`, and start the module explicitly:

```csharp
module.autoStart = false;
module.contentPrefix = "QuaContent/<id-from-generated-output>";
module.storageNamespace = "account-42";
module.Ready += OnReady;
module.Closed += OnClosed;
module.Failed += OnFailure;
module.StartModule();
// Before navigating away, switching accounts, or destroying the parent container:
module.StopModule();
```

Call all lifecycle methods on the Unity main thread. `Ready`, `Closed`, and `Failed` are dispatched outside the native tick loop so reverse P/Invoke does not cause re-entrancy. Stopping a module frees only its own projected nodes, JavaScript VM, media handles, and timers—it never calls `Application.Quit` or overrides global frame-rate settings by default. Cameras, Canvases, navigation, and error recovery stay under the parent project's control.

Closing a module releases its media handles, while Unity imported-asset cache eviction stays owned by the parent project (the module never calls `Resources.UnloadUnusedAssets` globally). Shutdown promise draining enforces bounded time and iteration limits, so plugins should not rely on long delays during teardown; timeouts or errors report failures and release the native VM.

Clicking inside the module grants keyboard focus; clicking outside or backgrounding the app releases focus. A drag that starts inside keeps reporting outside the module until the button is released. Pointer positions convert to container-local coordinates before the shared renderer maps them to logical stage coordinates. Multiple `QuaEngineHost` components stay isolated with separate VMs and separate `storageNamespace` keys. Setting a component inactive or invisible does not pause story progression or media playback—define background pause/resume policy in the parent game.

## Assets and capability boundaries

During build, regular images and character sprites convert to PNG, audio converts to WAV, and video converts to MP4 while keeping authored logical asset names. Images decode directly from QPK bytes; audio, video, and TTF/OTF fonts also emit content-hashed Unity imported copies derived from the build-time QPK (not a loose dynamic push channel). Keep `Runtime/Resources` intact inside the UPM package so runtime loading preserves QPK identity and hash checks.

The Unity target supports build-time static QPKs only—no dynamic Runtime Packages, runtime script modules, or dynamic plugin activation. Existing QuaScript syntax and logic plugins work without Unity-specific script extensions.

The base uGUI host supports transforms and opacity, fixed-aspect logical stage letterboxing, text and fonts, image quads, solid rectangles and per-edge borders, pointer and keyboard input, `AudioSource` multi-bus/volume/loop/seek/playback-rate playback, `VideoPlayer`, and atomic file storage. Tracks can have a placement with a room and [live effects](/docs/en/plugins/audio#live-effects), which run in Rust on the audio thread; their echoes end with the clip, and this code has not run in Unity yet. The host also draws QSS `filter` on UI nodes and their children, and clips the children of rotated nodes. That code compiles against the Unity 6000.3 assemblies but has not run in an Editor or Player yet. Bold, italic and mixed-style text are implemented too, but have been neither compiled against Unity nor run there. `QuaEngineHost.cs` also reserves `RegisterEmbed` / `UnregisterEmbed`, `live2d_*`, `spine_*`, `embed_*`, and `EmitEmbedEvent` bridge hooks (wired to `@quajs/renderer-unity` and `RenderToLogicEvents.EMBED_EVENT`). Visual effects, frame capture, complex text shaping, and full UI widgets are not yet aligned with other hosts: letter spacing, text shaping, blur of scene images and backdrops, masks, blend modes, gradients, shadows, border radius, and editable text inputs remain incomplete. Unsupported effects log warnings, and frame capture is not exposed yet.

Android, iOS, WebGL, IL2CPP, and Unity-as-a-Library distribution have not been verified on target builds. Unity-as-a-Library embeds Unity itself inside a native app and is a separate integration model from installing this UPM package.

## Verification entry points

Quack's consumer test fixtures generate a complete Unity workspace and run the generated bundle through the real native plugin on both JavaScript engines to verify startup, dialogue projection, and shutdown (using a recording draw bridge, which does not replace Unity's C# compiler or real rendering/input testing):

```sh
pnpm exec turbo run build typecheck test --filter=@quajs/unity-host --filter=@quajs/renderer-unity --filter=@quajs/scene-runtime --filter=@quajs/native-contracts --filter=@quajs/quack
cargo test --locked --manifest-path packages/platform/unity-host/runtime/Cargo.toml
```

In a real Unity Editor environment, test package import and C# compilation, Play Mode execution, dialogue and choices, save/load across restarts, fonts and audio/video playback, repeated start/stop cycles, container resizing and focus handoff, two parallel modules, parent-project survival after module exit, and target Player builds. Record the exact Editor version, OS and CPU architecture, Scripting Backend (Mono / IL2CPP), and asset versions in your acceptance notes. See [Unity host and UPM package](/docs/en/reference/unity-host), [Unity renderer adapter](/docs/en/reference/renderer-unity), and [Embedding in existing apps](/docs/en/guides/embedding) for full contracts.
