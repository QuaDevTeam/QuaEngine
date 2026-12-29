# Background Composition And Animation

This design defines how QuaEngine fits a fixed logical stage into different containers and projects multi-layer backgrounds.

## Ownership

- Engine view projection owns layout and background state.
- `@quajs/plugin-background` writes background projection state through engine APIs.
- `@quajs/plugin-animation` owns timeline playback and active animation projection.
- Renderers read projected state and active animations, then draw. They may hold only transient platform resources—such as DOM refs, object URLs, `ResizeObserver`, and `requestAnimationFrame` handles on Web, or GPU texture caches and host node leases on Native and scene hosts.

## Adaptive Stage

`view.layout` is the authoritative stage layout. `layout.aspectRatio` fixes the scene ratio; renderers contain that ratio inside the measured host container and center the viewport. Unmatched space becomes black bars. `layout.minAspectRatio` and `layout.maxAspectRatio` describe supported content margins; they do not change the scene ratio or logical width.

Default presets:

- `landscape`: fixed 1920x1080 scene at 16:9, with a centered 16:10 content-safe width.
- `portrait`: fixed 1080x2340 scene at 9:19.5, with a centered 9:21 content-safe width.

The base logical height is `layout.height`; logical width is `layout.height * layout.aspectRatio`. Scale is `min(containerWidth / logicalWidth, containerHeight / layout.height)`. Keep critical UI inside the safe area and allow backgrounds/effects to use the full fixed stage. Resizing must not crop the scene, widen its logical coordinates or alter narrative state.

The renderer exposes layout CSS variables such as `--qua-layout-width`, `--qua-layout-height`, and safe-area variables for theme authors. Structural positioning is built into official renderers and does not depend on optional theme styles. Official Web renderers keep full-bleed backgrounds in `.qua-stage-scene-content`, camera-transformed foreground subjects in `.qua-stage-subject`, full-screen effects in `.qua-stage-plane`, and readable/interactable UI in `.qua-stage-safe`. See [Mobile Rendering Adaptation](mobile-rendering-adaptation.md) for the complete coordinate and safe-area standard.

## Background Projection

Single image, video, and layered backgrounds share the same projection language:

- `fit`: CSS object-fit behavior.
- `origin`: transform origin.
- `width` / `height`: logical stage px when numeric across all targets; raw CSS length strings apply only to Web DOM renderers.
- `x` / `y` / `scale` / `rotation` / `opacity`: stage logical-space transform.
- `composition.blendMode`: CSS `mix-blend-mode`.
- `composition.filter`: CSS filter projection.
- `composition.mask`: CSS mask projection resolved through the asset runtime when an asset name is present.

Layered backgrounds default each layer to a full-stage box. Image and video layers use the same sizing and transform behavior. For incoming/outgoing transition tracks and custom GLSL/WGSL transition shaders when replacing backgrounds, see [Background transitions](background-transitions.md).

## Animation Targets

Background motion is expressed through `@quajs/plugin-animation` only:

- `background:main`: the whole background projection.
- `backgroundLayer:<layerId>`: one background layer.

Common numeric paths:

- `x`
- `y`
- `width`
- `height`
- `scale`
- `rotation`
- `opacity`
- `composition.filter.blur`
- `composition.filter.brightness`
- `composition.filter.contrast`
- `composition.filter.saturate`
- `composition.filter.hueRotate`
- `composition.filter.grayscale`
- `composition.filter.sepia`
- `composition.filter.invert`

Discrete paths such as `fit`, `origin`, `composition.blendMode`, and `composition.mask.*` should use `step` or `discrete` interpolation.

## Authoring Examples

```ts
await setLayeredBackgroundWithEngine(engine, [{
  id: 'sky',
  assetName: 'sky.png',
  fit: 'cover',
  zIndex: 0,
}, {
  id: 'fog',
  assetName: 'fog.png',
  zIndex: 10,
  opacity: 0.6,
  composition: {
    blendMode: 'screen',
    filter: { blur: 4 },
    mask: { assetName: 'fog-mask.png', mode: 'alpha' },
  },
}])
```

```ts
await playTimelineWithEngine(engine, {
  duration: 3000,
  tracks: [{
    target: 'background:main',
    property: 'scale',
    keyframes: [{ at: 0, value: 1 }, { at: 3000, value: 1.12 }],
  }, {
    target: 'backgroundLayer:fog',
    property: 'x',
    keyframes: [{ at: 0, value: 0 }, { at: 3000, value: 80 }],
  }],
})
```

QuaScript decorators use object options:

```qs
@SetBackground('room.png', { fit: 'cover', origin: 'center center' })
@BackgroundLayer('fog', 'fog.png', {
  zIndex: 20,
  opacity: 0.6,
  composition: { blendMode: 'screen', filter: { blur: 4 } }
})
```
