# @quajs/plugin-background

Background projection plugin for QuaEngine. It provides image backgrounds, video backgrounds, layered backgrounds, transitions, CG overlays, and QuaScript decorators.

The plugin writes engine-owned background projections; Web, Native wgpu, and scene-host renderers (Cocos, Godot, and Unity) draw from that projection without owning background state.

See [Background composition and animation](../../../docs/design/background-composition-animation.md) for the cross-package design.

## Installation

```ts
import { QuaEngine } from '@quajs/engine'
import { BackgroundPlugin } from '@quajs/plugin-background'

const engine = new QuaEngine()
const background = new BackgroundPlugin()

engine.use(background)
await engine.init()
```

Renderer entries: `@quajs/renderer-{web,vue,react,svelte}/plugins/background` (Web DOM & framework adapters) and `@quajs/renderer-{cocos,godot,unity}/plugins/background` (scene hosts; Native wgpu consumes `view.background` directly in Rust).

## Image And Video Backgrounds

```ts
await background.setBackground('bg/station-night.jpg', {
  fit: 'cover',
  origin: 'center center',
  transition: { type: 'fade', duration: 400 },
})

await background.setVideoBackground('rain-loop.webm', {
  loop: true,
  muted: true,
  fit: 'cover',
})

await background.clearBackground()
```

## Default And Custom Background Transitions

Replacing a picture defaults to a 300 ms crossfade after the incoming assets are ready. The old picture remains visible during preparation. Use `transition: { type: 'instant' }` for an immediate replacement, or import `defineBackgroundTransition` to author reusable incoming/outgoing keyframes and custom GLSL/WGSL shaders. QuaScript accepts the same definitions and shader parameters through `@SetBackground(asset, { transition })`.

See [Background transitions](../../../docs/design/background-transitions.md) for numeric properties, shader sampling/uniforms, cancellation, runtime package ownership, and validation.

## Layered Backgrounds And Stage Placement

```ts
await background.setBackground('backgrounds/room.webp')
await background.addLayer({
  id: 'letter',
  assetName: 'inserts/letter.png',
  x: 320,
  y: 180,
  width: 480,
  height: 320,
  fit: 'contain',
  rotation: -6,
  opacity: 0.9,
  zIndex: 10,
})
await background.updateLayer('letter', { x: 700 })
await background.removeLayer('letter')

await background.setLayeredBackground([], {
  fit: 'cover',
  transition: { type: 'crossfade', duration: 500 },
})
await background.addLayer({
  id: 'fog',
  assetName: 'fx/fog.png',
  opacity: 0.55,
  zIndex: 20,
  composition: {
    blendMode: 'screen',
    filter: { blur: 4 },
    mask: { assetName: 'fx/fog-mask.png' },
  },
})
await background.transitionLayer('fog', {
  type: 'fade-out',
  duration: 300,
})
```

Coordinates and dimensions use logical stage units measured from the top-left (1920 × 1080 for landscape) unless an option explicitly names another unit. Multiple ids add multiple images; reusing an id replaces that layer. Layers belong to the background composition behind characters, ordered by `zIndex`. Adding or clearing layers preserves the base image/video background, while `clearBackground()` removes everything. Placed scene layers remain visible in screenshot mode.

QuaScript accepts the same layer options:

```qs
@BackgroundLayer('letter', 'inserts/letter.png', { x: 320, y: 180, width: 480, height: 320, fit: 'contain', zIndex: 10 })
Narrator: A letter rests on the desk.

@RemoveBackgroundLayer('letter')
Narrator: She puts it away.
```

## CG Overlays

```ts
await background.showCgOverlay('cg/unit7-memory.jpg', {
  duration: 500,
  zIndex: 80,
})

await background.hideCgOverlay({ duration: 350 })
```

CG overlays are modeled as projection layers. They can cover character layers or coexist with them depending on z-order.

## Animating Backgrounds And Placed Layers

Register `AnimationPlugin` from `@quajs/plugin-animation` before `engine.init()`. `@quajs/plugin-background/animation` provides presets such as `kenBurns()` targeting `background:main` as well as `createBackgroundMotionTimeline()` for placed `backgroundLayer:<id>` targets:

```ts
import { AnimationPlugin } from '@quajs/plugin-animation'
import {
  createBackgroundMotionTimeline,
  kenBurns,
} from '@quajs/plugin-background/animation'

const animation = new AnimationPlugin()
engine.use(animation)
await engine.init()

await animation.playTimeline(kenBurns({
  target: 'background:main',
  duration: 4000,
  to: 1.12,
  x: 40,
}))

await background.addLayer({
  id: 'letter',
  assetName: 'inserts/letter.png',
  x: 320,
  y: 180,
  width: 480,
  height: 320,
  fit: 'contain',
})
const playback = await animation.playTimeline(createBackgroundMotionTimeline('backgroundLayer:letter', [
  { at: 0, x: 320, y: 180, width: 480, height: 320, scale: 1, rotation: -6, opacity: 0 },
  { at: 800, x: 700, y: 260, width: 600, height: 400, scale: 1.1, rotation: 0, opacity: 1, easing: 'easeOutCubic' },
], { duration: 800 }))
await animation.wait(playback.id)
```

Position and numeric dimensions use logical stage units; rotation is in degrees and opacity is 0–1. Standard animation controls apply (`pause`, `resume`, `seek`, `stop`, playback rate, and loops), and named timelines can bind `self` to `backgroundLayer:letter`. The default `commit: 'final'` writes completed values into engine state while preserving the base background and other layers. Pass `{ wait: true }` to `playTimeline` to wait inline, or omit it to continue dialogue during playback. Screenshot mode hides UI while these scene animations keep playing.

QuaScript with background and animation decorators enabled:

```qs
@BackgroundLayer('letter', 'inserts/letter.png', { x: 320, y: 180, width: 480, height: 320, fit: 'contain', opacity: 0 })

@AnimationTimeline(800, true)
@Key('backgroundLayer:letter', 'x', 0, 320)
@Key('backgroundLayer:letter', 'x', 800, 700, 'easeOutCubic')
@Key('backgroundLayer:letter', 'opacity', 0, 0)
@Key('backgroundLayer:letter', 'opacity', 800, 1)
Narrator: The letter slides into view.
```

## QuaScript Decorators

The package publishes decorator metadata and compiler lowering through `@quajs/plugin-background/script-compiler`.

```qs
@SetBackground('bg/station-night.jpg', { transition: { type: 'fade', duration: 400 } })
Narrator: The station returns as a blue outline.

@BackgroundLayer('fog', 'fx/fog.png', { opacity: 0.5, zIndex: 20 })
Narrator: Static pools around the platform.

@ShowCgOverlay('cg/unit7-memory.jpg', { duration: 500 })
Narrator: A recovered frame fills the screen.

@HideCgOverlay({ duration: 350 })
```

Decorators include `@SetBackground`, `@ClearBackground`, `@VideoBackground`, `@SetLayeredBackground`, `@BackgroundLayer`, `@RemoveBackgroundLayer`, `@ClearBackgroundLayers`, `@BackgroundTransition`, `@BackgroundLayerTransition`, `@ShowCgOverlay`, and `@HideCgOverlay`.

## Runtime Packages

Background projections preserve package provenance where asset references come from runtime packages. Unloading a runtime package removes the backgrounds and layers it owns. If it only changed or added to a background it does not own, those changes are undone and the background stays.
