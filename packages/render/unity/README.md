# @quajs/renderer-unity

Thin Unity adapter over `@quajs/renderer-scene`, consuming `SceneHost` from `@quajs/unity-host`. `QuaUnityRendererController`, the visual-novel preset, `./qui`, and aligned `./plugins/*` subentries re-export shared projection behavior. No independent narrative state, layout math, event bus, or media policy lives here.

Construct `QuaUnityRendererController({ host, assets, pipeline, initialView, plugins })`, await `start()`, and call `destroy()` on teardown. Generated bootstraps wire this through the sole `unity-core-resolver`; inactive Web, Cocos, Godot, and Native cores are rejected.

Optional `./plugins/*` subentries cover `core`, `preset`, `input`, `fonts`, `background`, `sprite`, `character`, `effects`, `dialogue`, `choices`, `audio`, `scene`, `embed`, `live2d`, `spine`, `ui`, `settings`, `backlog`, `gallery`, `achievement`, and `save-preview`. Subentry availability does not imply every optional native capability is implemented; see [Unity Host](../../platform/unity-host/README.md) for initial uGUI limits, UPM embedding, and unverified SDK scopes. Existing engine and plugin decorators work without Unity-specific syntax, and projections preserve QPK provenance.

Run package test/typecheck/build and shared renderer-scene regressions. Adapter tests verify identity and plugin mappings; real Unity Editor/Player input, media and visual acceptance are separate.
