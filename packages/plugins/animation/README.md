# @quajs/plugin-animation

Cross-plugin timeline animation APIs for engine-owned visual projections. The plugin can animate character, background, layered background, UI, and effect targets without giving the renderer authority over game state.

Renderer packages consume animation projection data and interpolate in logical stage space where the target is coordinate-bearing.

## Installation

```ts
import { QuaEngine } from '@quajs/engine'
import { AnimationPlugin } from '@quajs/plugin-animation'

const engine = new QuaEngine()
const animation = new AnimationPlugin()

engine.use(animation)
await engine.init()
```

If `@quajs/plugin-settings` is installed, `ANIMATION_SETTINGS_SCOPE` (`'@quajs/plugin-animation'`) registers the `strictAdapters` developer validation setting (default `false`, warning once instead of throwing when a target adapter or target is missing).

## Timeline Model

```ts
await animation.playTimeline({
  id: 'bg-push',
  duration: 1200,
  tracks: [
    {
      target: 'background:main',
      property: 'scale',
      keyframes: [
        { at: 0, value: 1 },
        { at: 1200, value: 1.08, easing: 'easeOutCubic' },
      ],
    },
    {
      target: 'character:unit7',
      property: 'opacity',
      keyframes: [
        { at: 0, value: 0 },
        { at: 300, value: 1 },
      ],
    },
  ],
})
```

Built-in target selectors include `background:main`, `backgroundLayer:<layerId>`, `character:<id>`, `stage:main`, `camera:main`, `dialogue:main`, `choices:main`, `choice:<id>`, `ui:<id>`, `effect:<id>`, `audioBus:<bus>`, and `audioTrack:<trackId>` (plus `richText:*` selectors).

Discrete fields such as `fit`, `origin`, and `composition.blendMode` should use `step` or `discrete` interpolation.

## WGSL layer animation

Call `animation.playLayerShader(shader, timing)` directly or pass a reusable shader timeline from `defineLayerShaderAnimation` to `playTimeline` / `playTimelineWithEngine`. On the Native wgpu renderer, the shader samples the selected subtree's pixels after it paints, while the timeline drives delay, easing, direction, loops, seeking, pause, and resume. (When an external Runtime QPK module calls `playLayerShaderWithEngine` on Native, expose `@quajs/plugin-animation` in the host's `jsHelperModules`.)

```ts
import { defineLayerShaderAnimation, playTimelineWithEngine } from '@quajs/plugin-animation'

const desaturate = defineLayerShaderAnimation({
  target: { kind: 'node', overlay: 'menu', id: 'card' },
  wgsl: `fn effect(uv: vec2<f32>) -> vec4<f32> {
    let c = sampleLayer(uv);
    let gray = dot(c.rgb, vec3<f32>(0.2126, 0.7152, 0.0722));
    return vec4(mix(c.rgb, vec3<f32>(gray), progress), c.a);
  }`,
}, { duration: 600, easing: 'ease-in-out' })
await playTimelineWithEngine(engine, desaturate, { wait: true })
```

| Target kind | Scope                                                                                                        |
| ----------- | ------------------------------------------------------------------------------------------------------------ |
| `plane`     | A complete `scene`, `subject`, `stage`, `safe`, `overlay` or `screen` render pass. QuaUI paints on `screen`. |
| `group`     | An existing compositing group by ID, such as `background:root` for a layered background.                     |
| `element`   | One draw element by ID, such as `background:layer:fog`.                                                      |
| `node`      | A QuaUI element and all painted descendants, addressed by overlay and node ID.                               |

The shader receives normalized top-left UVs, premultiplied RGBA from `sampleLayer(uv)`, a normalized `progress`, and four optional numeric `params`. Effects on the same target run in declaration order. The default fill releases the effect at completion. Set `fill: 'forwards'` to retain its endpoint and call `stopAnimationWithEngine(engine, playback.id)` to release it. QuaUI also accepts static `shaders` on TSX and Rust nodes. DOM renderers support their existing two-image GLSL background transitions. General WGSL effects require the native wgpu backend.

## Reusable Animations

```ts
import {
  defineAnimation,
} from '@quajs/plugin-animation'

await animation.registerAnimation(defineAnimation({
  id: 'fade-in',
  duration: 300,
  tracks: [{
    target: 'self',
    property: 'opacity',
    keyframes: [{ at: 0, value: 0 }, { at: 300, value: 1 }],
  }],
}))

const playback = await animation.playAnimation('fade-in', {
  bindings: { self: 'character:heroine' },
})
```

Runtime packages and the host may register the same animation id. A call plays the caller's own definition, then the host's, then the newest one of another package. When a runtime package is deactivated (`onRuntimePackageDeactivate`) or unloaded (`onRuntimePackageUnload`), active playbacks and registered definitions owned by or dependent on that package are stopped and removed automatically.

The package also exports `visualNovelMotionPresets` (`characterEnter`, `characterExit`, `characterHop`, `characterBreath`, `characterBlink`, `stageShake`, `stageFlash`, `stageFade`, `dialogueTransition`, `choicesStagger`, `backgroundCrossfade`) for common stage and UI motions.

## Playback API

```ts
await animation.pause(playback.id)
await animation.resume(playback.id)
await animation.seek(playback.id, 180)
await animation.wait(playback.id)
await animation.stop(playback.id)
// Or stop/wait by target selector or definition ID:
// await animation.stop('character:heroine', 'fade-in')
```

## QuaScript Decorators

The package publishes decorator metadata and compiler lowering through `@quajs/plugin-animation/script-compiler`.

```qs
@AnimationTimeline(600)
@Key('character:unit7', 'opacity', 0, 0)
@Key('character:unit7', 'opacity', 600, 1)
Narrator: Unit-7 steps out of the noise.
```

Decorators include `@DefineAnimation`, `@AnimationTimeline`, `@Key`, and `@PlayAnimation`.

## Background Motion Helpers

`@quajs/plugin-background/animation` provides presets such as `kenBurns()` that return animation timelines. Those helpers still use this animation plugin and do not create a second animation system.

See [Background composition and animation](../../../docs/design/background-composition-animation.md).
