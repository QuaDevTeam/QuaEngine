# @quajs/renderer-scene

Host-independent scene projection runtime shared by Cocos, Godot, and Unity adapters. `@quajs/scene-host` supplies node, resource, font, audio, input, capture, and storage contracts. Narrative and render state stay in engine/store; the renderer reads projections and emits pipeline intents.

Use `QuaSceneRendererController`, `defineSceneRendererPlugin` (`context.scene`) and optional `plugins/*` or `qui` entries. This package must not import any target bootstrap adapter. Preserve package-aware asset identity and logical stage coordinates.

## What stays on screen

Backgrounds, characters, Live2D/Spine/embed character models, dialogue avatars, choices and UI overlays keep their nodes between renders. A picture stays until its replacement is loaded. Frames that only move or fade something call `syncSceneBackgroundMotion`, `syncSceneCharacterMotion`, `syncSceneChoicesMotion` or `syncSceneUiMotion`, which load nothing. The last three return `false` when something entered, left or looks different, and the matching `renderScene*` call is needed as well. A custom choices `render` runs only when the choices themselves change.

A `SceneCharacterVisualRenderer` gets the same `node` for as long as the character stays. Update what you added below it, and do not add it again. `render` is not called for frames that only move or fade the character. `reconcile` receives the characters this renderer still draws.

## Asset changes

A projection made with `createSceneProjectionTask` runs again only when a change can affect an asset it read, so mounting an unrelated package leaves the screen alone. Read assets through the `scene` passed to the task: `scene.resolveAsset` and `scene.assets` are followed automatically. When you cache something made from an asset, compare `scene.trackAsset(type, name)`, which returns the revision of the last change that can affect it. A resource is reused while its content hash stays the same, or without a hash while no change can have affected it.

A renderer started after a package was activated needs only the current view as `initialView` and the same `QuaAssets`. Runtime renderer plugins are not loaded on this target.
