---
name: qua-unity-renderer
description: Maintain Unity desktop host, shared renderer adapter, generated project and scoped UPM embedding package.
---

# Unity target

Pair with quaengine-development-guardrails, qua-project-configuration and quack-configuration. Unity is a fifth mutually exclusive unity-core family, selected only by unity-core-resolver.

- Source: platform/unity-host C# Runtime/Editor and Rust C ABI; render/unity thin scene adapter; platform/scene-runtime neutral bridge/storage; Quack project-unity and project-scene helpers. `QuaEngineHost.cs` exposes `RegisterEmbed`/`UnregisterEmbed`, `live2d_mount`/`update`/`motion`/`dispose`, `spine_mount`/`update`/`dispose`, `embed_mount`/`update`/`dispose`, `EmitLive2DMotionEnded`, `EmitSpineAnimationEnded`, and `EmitEmbedEvent` (forwarded to `RenderToLogicEvents.EMBED_EVENT`).
- Configure targets.unity build.entry exporting bootstrap(services), optional Vite config/profile, layout, projectDir and exact stable editorVersion. Initial series 6.3 LTS; default 6000.3.28f1. Reject other series/prereleases. Public guide is docs/content/docs/platforms/unity.md.
- Build with quack project build --target unity --all. Keep exact ProjectVersion, UPM dependencies, compatibility JSON, target and retained-module manifests. Do not fabricate Unity packages-lock or SDK test results. Atomic output protects authored projects and aliases.
- Existing applications install only Packages/com.quajs.unity-host. Parent Canvas/RectTransform is host-owned. Set autoStart=false, generated contentPrefix/account storageNamespace before StartModule. StopModule/Ready/Closed/Failed are main-thread APIs. No Application.Quit, global camera/settings mutation or implicit frame-rate override. Editor scene setup requires matching generated-project marker.
- Each component owns an independent VM from `quajs_scene_vm`, on Hermes unless `build.jsEngine` selects QuickJS (see qua-godot-renderer). `session.json` names the program file and pins its hash. C ABI uses opaque thread-bound handles, copied borrowed callback replies, bounded promise draining and exception containment. Never free callback/VM resources reentrantly. Dispatch public lifecycle events after native ticks.
- The shared scene renderer keeps background, character, model, avatar, choice and overlay nodes between renders and reloads only for asset changes that can affect them. C# must therefore accept repeated sprite, text and transform calls on one node, and keep transform values it is not sent. See `packages/render/scene/README.md`.
- Engine/store owns game/audio state; C# holds transient projections only; pipeline is the only game event channel. Static QPK/imported-media identity and hash must survive. PNG/WAV/MP4 conversion preserves authored names; QPK QuaLix `.qlx` video decodes natively via `qua_unity_qlx_*` into `Texture2D`; fonts require TTF/OTF. No Unity decorators, loose generated resources or dynamic runtime JS/packages/plugins.
- Keep capabilities honest: initial uGUI lacks capture/text/control parity and most effects, captures are absent, unsupported effects warn, and `live2d_*`/`spine_*`/`embed_*` C# hooks require a real Unity project handler or custom `SceneHost` integration. Spatial audio / HRTF (`capabilities.audioSpatial`, `capabilities.audioHrtf`) is wired via vendored `quajs_audio_hrtf` C-ABI exports (`qua_unity_hrtf_create/update/process_interleaved/reset/destroy`) and `QuaSpatialAudioFilter` (`OnAudioFilterRead`, nested inside `QuaEngineHost.cs`, with an optional `useUnitySpatializerPlugin` flag). Rust/recording-bridge tests do not prove SDK/Player/IL2CPP, Unity Audio Spatializer compilation, mobile/WebGL or Unity-as-a-Library.

Validation: package build/typecheck/test for scene-runtime, unity-host, renderer-unity, native-contracts, Quack; Rust fmt/test/clippy --locked; demo build:unity. Quack's consumer fixture runs the generated program through the C ABI on both engines with a recording drawing bridge. Separately require Unity 6000.3 Editor import/C# compilation, Play Mode, Player build and authoring-project embedding. Never label unavailable SDK gates passed. Run Godot native/embedding and Cocos regressions after shared changes. Keep plugin mappings, docs and symmetric five-target rejection tests aligned.

Creator embedding regression: demo test:cocos:embedding builds a private Creator 3.8.8 Web fixture and verifies scoped container, parent-node survival, no application exit, serial restart and input cleanup. This does not qualify Creator native embedding or OS input automation.

Standalone generation writes `Assets/AppIcon.png` when local artwork is configured. Check the first import in the marked generated project and the Standalone application icon slots in Player Settings. Check a built Player separately. An embedded UPM package must leave parent branding unchanged.

## QSS filters and rotated clips

`ProjectionGroup.cs` draws a node and its children off screen with its own camera when the node has a blur, or when it is turned and clips its children, because `RectMask2D` only clips upright. `Resources/QuaProjection.shader` applies colour matrices to an image and `Resources/QuaBlur.shader` blurs a group. Load both through `FilterShaders`, which warns once when they are missing. Hit testing goes through `ProjectionNode.Enter`, so grouped nodes keep receiving input. This code compiles against Unity 6000.3 reference assemblies but has not run in an Editor or Player.

## Embedded module delivery

Business modules: --embedded emits only scoped UPM content (no automatic Editor scene helper), module.json and compatibility. OpenStory(sessionId,parametersJson)/CancelStory and StoryMessage/StoryResult forward the bounded protocol. Queue responses across reverse P/Invoke; deliver closed after VM/media cleanup. services.embedding/onEmbeddedOpen/beforeEmbeddedResult belong to the shared logic plugin. The native protocol-smoke --embedded case checks real QPK/parameters/result/shutdown; it remains distinct from unrun C# Editor/Player gates.

Parent lifecycle subscribers are isolated per delegate: a throw cannot suppress result/closed delivery or native cleanup. Keep stopping=true through result flushing, permit restart from Closed only, and abandon the old Update after a callback replaces its VM. These source guards do not replace the pending real Editor/C# acceptance gate.

Managed C# sources live in lowercase runtime/ beside the Rust manifest; Quack copies an explicit list (`QuaEngineHost.cs`, `NativeVm.cs`, `ProjectionNode.cs`, `ProjectionGroup.cs`, the asmdef and both shaders in `Resources/`) to the generated UPM Runtime/ and gives each a stable `.meta`. Extend that list, `UNITY_IMPORTERS` and the package's lowercase files globs together. Do not rely on macOS case folding: Ubuntu packaging consumers must resolve the same source paths.
