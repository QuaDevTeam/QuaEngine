# @quajs/renderer-scene

Host-independent scene projection runtime shared by the Cocos, Godot, and Unity adapters. `@quajs/scene-host` supplies runtime, node, asset, font, audio, input, capture, storage, scheduler, and optional dynamic-2D/`<Embed>` contracts. Narrative and render state stay in engine/store; the renderer reads projections and emits pipeline intents.

Use `QuaSceneRendererController`, `defineSceneRendererPlugin` (`context.scene`), and optional `plugins/*` or `qui` subentries. Published builds inline stateless plugin contract, animation, and settings-form helpers so games can load `@quajs/renderer-scene` without installing unused `@quajs/plugin-*` packages, while keeping plugin runtimes external. This package never imports a target bootstrap adapter and preserves package-aware asset identity and logical stage coordinates.

## What stays on screen

Backgrounds, characters, Live2D/Spine/embed character models, dialogue avatars, choices and UI overlays keep their nodes between renders. A picture stays until its replacement is loaded. Frames that only move or fade something call `syncSceneBackgroundMotion`, `syncSceneCharacterMotion`, `syncSceneChoicesMotion` or `syncSceneUiMotion`, which load nothing. The last three return `false` when something entered, left or looks different, and the matching `renderScene*` call is needed as well. A custom choices `render` runs only when the choices themselves change.

A `SceneCharacterVisualRenderer` gets the same `node` for as long as the character stays. Update what you added below it, and do not add it again. `render` is not called for frames that only move or fade the character. `reconcile` receives the characters this renderer still draws.

## Asset changes

A projection made with `createSceneProjectionTask` runs again only when a change can affect an asset it read, so mounting an unrelated package leaves the screen alone. Read assets through the `scene` passed to the task: `scene.resolveAsset` and `scene.assets` are followed automatically. When you cache something made from an asset, compare `scene.trackAsset(type, name)`, which returns the revision of the last change that can affect it. A resource is reused while its content hash stays the same, or without a hash while no change can have affected it.

A renderer started after a package was activated needs only the current view as `initialView` and the same `QuaAssets`. Runtime renderer plugins are not loaded on this target.

## Shared QUI surfaces

`@quajs/renderer-scene/qui` projects compiled QuaUI trees across scene hosts with a shared focus, pointer, modal, and form-control session (buttons, text inputs, checkboxes, radios, range sliders, switches, and selects). Mixed-style `<Span>` runs and inline links lay out continuously through `host.nodes.measureText` width and baseline metrics; sticky boxes and tables preserve layout offsets inside scroll containers. Runtime-supplied UI overlays remain blocked unless `allowRuntimeSurfaces` is explicitly enabled in the QUI plugin options.

`<Embed>` slots (`./qui` and `./plugins/embed`), including `Live2DEmbed` and `SpineEmbed` from `./plugins/live2d` and `./plugins/spine`, retain their host mounts across UI tree updates and swap bindings without tearing down surrounding nodes when `host.embed`, `host.live2d`, or `host.spine` is registered. On the audio layer, `@quajs/renderer-scene/plugins/audio` forwards 3D spatial placement, room acoustics, and live audio effect chains to `host.audio`, and fades out detached voice handles smoothly when an active voice stops or is replaced.
