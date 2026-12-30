# @quajs/plugin-live2d

**English** · [简体中文](./README.zh-CN.md)

Engine-owned Live2D Cubism projection plugin for QuaEngine. It manages standalone stage instances, `@quajs/character` model bindings, motion groups, expressions, parameter overrides, lip sync, QuaScript decorators, and Editor inspection panels while keeping Cubism runtime handles inside target renderers.

## Subpath Exports And Renderer Entries

| Subpath                                | Purpose                                                                                       |
| -------------------------------------- | --------------------------------------------------------------------------------------------- |
| `@quajs/plugin-live2d`                 | `Live2DPlugin`, `*Live2D*WithEngine` helpers, singleton wrappers, and `LIVE2D_SETTINGS_SCOPE` |
| `@quajs/plugin-live2d/contracts`       | Projection types, `.model3.json` manifest helpers, and `Live2DRenderToLogicEvents`            |
| `@quajs/plugin-live2d/animation`       | `live2dInstance` target adapter for `@quajs/plugin-animation`                                 |
| `@quajs/plugin-live2d/script-compiler` | QuaScript decorator metadata and compiler lowering                                            |
| `@quajs/plugin-live2d/editor`          | `live2dEditorPlugin` inspector panel for QuaEngine Editor                                     |
| `@quajs/plugin-live2d/indexer`         | `live2dEditorIndexer` background `.model3.json` and script usage indexer                      |
| `@quajs/plugin-live2d/editor.css`      | Stylesheet for the Editor Live2D panel                                                        |

Renderer entries: `@quajs/renderer-{web,vue,react,svelte}/plugins/live2d` (Web DOM & framework adapters) and `@quajs/renderer-{cocos,godot,unity}/plugins/live2d` (scene hosts).

## Installation

```ts
import { QuaEngine } from '@quajs/engine'
import { Live2DPlugin } from '@quajs/plugin-live2d'

const engine = new QuaEngine()
const live2d = new Live2DPlugin({
  defaultAutoBlink: true,
  defaultAutoBreath: true,
  defaultPhysics: true,
  defaultLipSync: true,
})

engine.use(live2d)
await engine.init()
```

The plugin ID is `'live2d'` (`LIVE2D_PLUGIN_ID`). State projects to `view.plugins.live2d` (`Live2DViewProjection`), containing `instances` and `characters`. On targets supporting `<Embed>` slots, Live2D models can also composite through `Live2DEmbed` (`view.embedLayers` and `character.metadata`).

## Plugin API And `*WithEngine` Helpers

Call instance methods on `Live2DPlugin` in game setup, or use the exported `*WithEngine` helpers in compiled steps and multi-engine utilities:

| `Live2DPlugin` method                                  | `*WithEngine` helper                                                           | Purpose                                                                                                             |
| ------------------------------------------------------ | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `getProjection()`                                      | `getLive2DProjection(engine)`                                                  | Read a cloned `Live2DViewProjection` snapshot                                                                       |
| `showInstance(id, modelOrOptions, options?)`           | `showLive2DWithEngine(engine, id, modelOrOptions, options?)`                   | Create or update a visible standalone stage instance                                                                |
| `updateInstance(id, patch)`                            | `updateLive2DWithEngine(engine, id, patch)`                                    | Patch transform, model, expression, parameters, or flags on an existing instance                                    |
| `hideInstance(id)`                                     | `hideLive2DWithEngine(engine, id)`                                             | Set `visible: false` while retaining instance state                                                                 |
| `removeInstance(id)`                                   | `removeLive2DWithEngine(engine, id)`                                           | Delete a standalone instance and settle pending motion waiters                                                      |
| `clear()`                                              | `clearLive2DWithEngine(engine)`                                                | Clear all Live2D instances, character bindings, and pending motion waiters                                          |
| `bindCharacter(characterId, modelOrOptions, options?)` | `bindCharacterLive2DWithEngine(engine, characterId, modelOrOptions, options?)` | Bind a `.model3.json` asset to render an `@quajs/character` entity                                                  |
| `unbindCharacter(characterId)`                         | `unbindCharacterLive2DWithEngine(engine, characterId)`                         | Remove a character's Live2D binding                                                                                 |
| `playMotion(target, group, options?)`                  | `playLive2DMotionWithEngine(engine, target, group, options?)`                  | Trigger a motion group (`index`, `name`, `priority`, `loop`, `fadeInMs`, `fadeOutMs`, `speed`, `wait`, `timeoutMs`) |
| `setExpression(target, expression?, options?)`         | `setLive2DExpressionWithEngine(engine, target, expression?, options?)`         | Set active expression (also syncs `engine.setCharacterExpression` for visible characters)                           |
| `setParams(target, params, options?)`                  | `setLive2DParamsWithEngine(engine, target, params, options?)`                  | Merge parameter overrides (`{ id, value, weight?, blend? }`), or replace all with `{ replace: true }`               |
| `setLipSync(target, config, options?)`                 | `setLive2DLipSyncWithEngine(engine, target, config, options?)`                 | Configure `'audio'`, `'dialogue'`, `'manual'`, or `'off'` lip sync                                                  |
| `removeRuntimePackage(packageId)`                      | `removeRuntimePackageLive2DWithEngine(engine, packageId)`                      | Remove instances and bindings owned by or dependent on a runtime package                                            |

```ts
await live2d.bindCharacter('haru', 'live2d/haru/haru.model3.json', {
  lipSync: { mode: 'audio', audioChannel: 'voice', gain: 1.2 },
})

await live2d.playMotion('haru', 'TapBody', { index: 0, wait: true })
await live2d.setExpression('haru', 'smile')
await live2d.setParams('haru', [{ id: 'ParamAngleX', value: 12, blend: 'add' }])
```

When `playMotion` runs with `{ wait: true }` on a non-looping motion, the plugin waits for `Live2DRenderToLogicEvents.MOTION_ENDED` (`live2d/motion-ended`) matching `playbackId`. Superseding the motion, removing the target, changing scenes (excluding `@quajs/engine/ui-overlay-host`), jumping, rolling back, loading a save, or destroying the plugin settles pending waiters cleanly. Renderers report load or Cubism failures via `Live2DRenderToLogicEvents.ERROR` (`live2d/error`).

## QuaScript Decorators

`@quajs/plugin-live2d/script-compiler` provides 11 decorators. Character and mutation decorators omit `character` / `target` on dialogue lines to target the active speaker.

| Decorator                | Signature                                 | Lowered helper                    |
| ------------------------ | ----------------------------------------- | --------------------------------- |
| `@ShowLive2D`            | `(id, modelOrOptions, options?)`          | `showLive2DWithEngine`            |
| `@UpdateLive2D`          | `(id, patch)`                             | `updateLive2DWithEngine`          |
| `@HideLive2D`            | `(id)`                                    | `hideLive2DWithEngine`            |
| `@RemoveLive2D`          | `(id)`                                    | `removeLive2DWithEngine`          |
| `@ClearLive2D`           | `()`                                      | `clearLive2DWithEngine`           |
| `@BindCharacterLive2D`   | `([character,] modelOrOptions, options?)` | `bindCharacterLive2DWithEngine`   |
| `@UnbindCharacterLive2D` | `([character])`                           | `unbindCharacterLive2DWithEngine` |
| `@PlayLive2DMotion`      | `([target,] group, options?)`             | `playLive2DMotionWithEngine`      |
| `@SetLive2DExpression`   | `([target,] expression?)`                 | `setLive2DExpressionWithEngine`   |
| `@SetLive2DParams`       | `([target,] params, options?)`            | `setLive2DParamsWithEngine`       |
| `@SetLive2DLipSync`      | `([target,] config)`                      | `setLive2DLipSyncWithEngine`      |

```qs
@BindCharacterLive2D('haru', 'live2d/haru/haru.model3.json')
@ShowCharacter('haru', { position: { x: 960, y: 980 } })

@PlayLive2DMotion('TapBody', { index: 0 })
@SetLive2DExpression('smile')
Haru: Ready for inspection.
```

## Timeline Animation And Settings

- **Animation target adapter (`@quajs/plugin-live2d/animation`)**: exports `LIVE2D_ANIMATION_TARGET_KIND` (`'live2dInstance'`), `live2dInstanceTarget(instanceId)`, `registerLive2DAnimationAdapter(registerAdapter)`, and `projectLive2DInstance(instance, animations, now)`. When `@quajs/plugin-animation` is installed, `Live2DPlugin` registers the `live2dInstance:<id>` adapter automatically during `setup()`.
- **Settings scope**: when `@quajs/plugin-settings` is installed, `LIVE2D_SETTINGS_SCOPE` (`'@quajs/plugin-live2d'`) registers developer defaults (`defaultAutoBlink`, `defaultAutoBreath`, `defaultPhysics`, `defaultLipSync`). It exposes no player UI fields.

## Editor And Indexer Integration

`package.json` declares `quajs.extension` (`id: 'qua.live2d.runtime'`) with devtools entrypoints:

- `@quajs/plugin-live2d/indexer` (`live2dEditorIndexer`): scans project `.model3.json` files (up to 128 models / 8 MiB budget) for MOC3 status, textures, `.exp3.json` expressions, `.motion3.json` groups, physics/pose/CDI3 references, parameter groups, and up to 200 script call/decorator usages.
- `@quajs/plugin-live2d/editor` (`live2dEditorPlugin`) + `@quajs/plugin-live2d/editor.css`: mounts the `live2d` inspector panel in QuaEngine Editor with texture thumbnails, one-click `@ShowLive2D` / `@BindCharacterLive2D` / `@SetLive2DExpression` / `@PlayLive2DMotion` snippet copying, and source jump links.

## Runtime Packages

Standalone instances and character bindings stamp `contentPackageId` and `requiredRuntimePackages` from the active runtime package context. Both `onRuntimePackageDeactivate` and `onRuntimePackageUnload` invoke `removeRuntimePackageLive2DWithEngine`, removing package-dependent instances and bindings, releasing motion waiters, and clearing `view.plugins.live2d` to `undefined` when no entries remain.
