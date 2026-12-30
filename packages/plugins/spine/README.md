# @quajs/plugin-spine

**English** · [简体中文](./README.zh-CN.md)

Engine-owned Spine 2D skeletal animation projection plugin for QuaEngine. It manages standalone stage skeletons, `@quajs/character` bindings, multi-track animation mixing and queues, single or composite skins, lip sync, QuaScript decorators, and Editor atlas/skeleton inspection panels while keeping Spine runtime instances inside target renderers.

## Subpath Exports And Renderer Entries

| Subpath                               | Purpose                                                                                    |
| ------------------------------------- | ------------------------------------------------------------------------------------------ |
| `@quajs/plugin-spine`                 | `SpinePlugin`, `*Spine*WithEngine` helpers, singleton wrappers, and `SPINE_SETTINGS_SCOPE` |
| `@quajs/plugin-spine/contracts`       | Projection types, `.atlas` parser/path helpers, and `SpineRenderToLogicEvents`             |
| `@quajs/plugin-spine/animation`       | `spineInstance` target adapter for `@quajs/plugin-animation`                               |
| `@quajs/plugin-spine/script-compiler` | QuaScript decorator metadata and compiler lowering                                         |
| `@quajs/plugin-spine/editor`          | `spineEditorPlugin` skeleton and atlas inspector panel for QuaEngine Editor                |
| `@quajs/plugin-spine/indexer`         | `spineEditorIndexer` background `.atlas`/`.json`/`.skel` and script usage indexer          |
| `@quajs/plugin-spine/editor.css`      | Stylesheet for the Editor Spine panel                                                      |

Renderer entries: `@quajs/renderer-{web,vue,react,svelte}/plugins/spine` (Web DOM & framework adapters) and `@quajs/renderer-{cocos,godot,unity}/plugins/spine` (scene hosts).

## Installation

```ts
import { QuaEngine } from '@quajs/engine'
import { SpinePlugin } from '@quajs/plugin-spine'

const engine = new QuaEngine()
const spine = new SpinePlugin({
  defaultMix: 0.2,
  defaultTimeScale: 1,
  defaultPremultipliedAlpha: true,
  defaultLipSync: true,
})

engine.use(spine)
await engine.init()
```

The plugin ID is `'spine'` (`SPINE_PLUGIN_ID`). State projects to `view.plugins.spine` (`SpineViewProjection`), containing `instances` and `characters`. On targets supporting `<Embed>` slots, Spine skeletons can also composite through `SpineEmbed` (`view.embedLayers` and `character.metadata`).

## Plugin API And `*WithEngine` Helpers

Call instance methods on `SpinePlugin` in game setup, or use the exported `*WithEngine` helpers in compiled steps and multi-engine utilities:

| `SpinePlugin` method                                      | `*WithEngine` helper                                                             | Purpose                                                                                                                                                 |
| --------------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `getProjection()`                                         | `getSpineProjection(engine)`                                                     | Read a cloned `SpineViewProjection` snapshot                                                                                                            |
| `showInstance(id, skeletonOrOptions, options?)`           | `showSpineWithEngine(engine, id, skeletonOrOptions, options?)`                   | Create or update a standalone skeleton instance (auto-infers `.atlas` via `inferSpineAtlasPath` when omitted)                                           |
| `updateInstance(id, patch)`                               | `updateSpineWithEngine(engine, id, patch)`                                       | Patch transform, skeleton/atlas, skin, tracks, or playback flags on an existing instance                                                                |
| `hideInstance(id)`                                        | `hideSpineWithEngine(engine, id)`                                                | Set `visible: false` while retaining track and skin state                                                                                               |
| `removeInstance(id)`                                      | `removeSpineWithEngine(engine, id)`                                              | Delete a standalone instance and settle pending track waiters                                                                                           |
| `clear()`                                                 | `clearSpineWithEngine(engine)`                                                   | Clear all Spine instances, character bindings, and pending animation waiters                                                                            |
| `bindCharacter(characterId, skeletonOrOptions, options?)` | `bindCharacterSpineWithEngine(engine, characterId, skeletonOrOptions, options?)` | Bind a `.skel` or `.json` skeleton to render an `@quajs/character` entity                                                                               |
| `unbindCharacter(characterId)`                            | `unbindCharacterSpineWithEngine(engine, characterId)`                            | Remove a character's Spine binding                                                                                                                      |
| `playAnimation(target, animation, options?)`              | `playSpineAnimationWithEngine(engine, target, animation, options?)`              | Play or queue (`queue: true`) an animation on `trackIndex` (default `0`) with `loop`, `delay`, `mixDuration`, `timeScale`, `alpha`, `wait`, `timeoutMs` |
| `clearTrack(target, trackIndex?, options?)`               | `clearSpineTrackWithEngine(engine, target, trackIndex?, options?)`               | Clear a track entry (default `trackIndex = 0`) and settle its waiter                                                                                    |
| `setSkin(target, skinOrSkins?, options?)`                 | `setSpineSkinWithEngine(engine, target, skinOrSkins?, options?)`                 | Apply a single skin name or a composite `readonly string[]` skin list                                                                                   |
| `setLipSync(target, config, options?)`                    | `setSpineLipSyncWithEngine(engine, target, config, options?)`                    | Configure `'audio'`, `'dialogue'`, `'manual'`, or `'off'` lip sync                                                                                      |
| `removeRuntimePackage(packageId)`                         | `removeRuntimePackageSpineWithEngine(engine, packageId)`                         | Remove instances and bindings owned by or dependent on a runtime package                                                                                |

```ts
await spine.bindCharacter('sentinel', 'spine/sentinel/sentinel.skel', {
  animation: 'idle',
  loop: true,
})

await spine.setSkin('sentinel', ['base', 'coat-winter'])
await spine.playAnimation('sentinel', 'salute', {
  trackIndex: 1,
  mixDuration: 0.15,
  wait: true,
})
await spine.clearTrack('sentinel', 1)
```

When `playAnimation` runs with `{ wait: true }` on a non-looping track (`loop` defaults to `false` when `wait: true`, otherwise `trackIndex === 0`), the plugin waits for `SpineRenderToLogicEvents.ANIMATION_ENDED` (`spine/animation-ended`) matching `playbackId`. Replacing a non-queued track entry, clearing the track, removing the target, changing scenes (excluding `@quajs/engine/ui-overlay-host`), jumping, rolling back, loading a save, or destroying the plugin settles pending waiters cleanly. Renderers report asset or runtime errors via `SpineRenderToLogicEvents.ERROR` (`spine/error`).

## QuaScript Decorators

`@quajs/plugin-spine/script-compiler` provides 11 decorators. Character and track/skin decorators omit `character` / `target` on dialogue lines to target the active speaker.

| Decorator               | Signature                                    | Lowered helper                   |
| ----------------------- | -------------------------------------------- | -------------------------------- |
| `@ShowSpine`            | `(id, skeletonOrOptions, options?)`          | `showSpineWithEngine`            |
| `@UpdateSpine`          | `(id, patch)`                                | `updateSpineWithEngine`          |
| `@HideSpine`            | `(id)`                                       | `hideSpineWithEngine`            |
| `@RemoveSpine`          | `(id)`                                       | `removeSpineWithEngine`          |
| `@ClearSpine`           | `()`                                         | `clearSpineWithEngine`           |
| `@BindCharacterSpine`   | `([character,] skeletonOrOptions, options?)` | `bindCharacterSpineWithEngine`   |
| `@UnbindCharacterSpine` | `([character])`                              | `unbindCharacterSpineWithEngine` |
| `@PlaySpineAnimation`   | `([target,] animation, options?)`            | `playSpineAnimationWithEngine`   |
| `@ClearSpineTrack`      | `([target,] trackIndex?)`                    | `clearSpineTrackWithEngine`      |
| `@SetSpineSkin`         | `([target,] skinOrSkins?)`                   | `setSpineSkinWithEngine`         |
| `@SetSpineLipSync`      | `([target,] config)`                         | `setSpineLipSyncWithEngine`      |

```qs
@BindCharacterSpine('sentinel', 'spine/sentinel/sentinel.skel', { animation: 'idle' })
@ShowCharacter('sentinel', { position: { x: 960, y: 980 } })

@SetSpineSkin(['base', 'visor-open'])
@PlaySpineAnimation('wave', { trackIndex: 1, loop: false })
Sentinel: Gate clearance confirmed.
```

## Timeline Animation And Settings

- **Animation target adapter (`@quajs/plugin-spine/animation`)**: exports `SPINE_ANIMATION_TARGET_KIND` (`'spineInstance'`), `spineInstanceTarget(instanceId)`, `registerSpineAnimationAdapter(registerAdapter)`, and `projectSpineInstance(instance, animations, now)`. When `@quajs/plugin-animation` is installed, `SpinePlugin` registers the `spineInstance:<id>` adapter automatically during `setup()`.
- **Settings scope**: when `@quajs/plugin-settings` is installed, `SPINE_SETTINGS_SCOPE` (`'@quajs/plugin-spine'`) registers developer defaults (`defaultMix` `0..5`, `defaultTimeScale` `0.1..5`, `defaultPremultipliedAlpha`, `defaultLipSync`). It exposes no player UI fields.

## Editor And Indexer Integration

`package.json` declares `quajs.extension` (`id: 'qua.spine.runtime'`) with devtools entrypoints:

- `@quajs/plugin-spine/indexer` (`spineEditorIndexer` and `parseSpineAtlasText`): scans `.atlas` files (up to 128 skeletons / 8 MiB budget), pairs sibling `.json` or binary `.skel` files, extracts atlas pages, PMA flags, region bounds, Spine version, bone/slot counts, skin names, estimated JSON animation durations, and up to 200 script call/decorator usages.
- `@quajs/plugin-spine/editor` (`spineEditorPlugin`) + `@quajs/plugin-spine/editor.css`: mounts the `spine` inspector panel in QuaEngine Editor with interactive atlas region highlighting on canvas, one-click `@ShowSpine` / `@BindCharacterSpine` / `@SetSpineSkin` / `@PlaySpineAnimation` snippet copying, and source jump links.

## Runtime Packages

Standalone instances and character bindings stamp `contentPackageId` and `requiredRuntimePackages` from the active runtime package context. Both `onRuntimePackageDeactivate` and `onRuntimePackageUnload` invoke `removeRuntimePackageSpineWithEngine`, removing package-dependent instances and bindings, releasing track waiters, and clearing `view.plugins.spine` to `undefined` when no entries remain.
