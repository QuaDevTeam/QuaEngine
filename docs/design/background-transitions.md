# Background transitions

`@quajs/plugin-background` replaces an existing background with a 300 ms crossfade by default. Pass `transition: { type: 'instant' }` to switch immediately; the initial background is prepared and shown without a replacement animation.

- **Compositing**: Web and Native composite each complete picture at its authored opacity first, then mix premultiplied RGBA by timeline progress, preserving opaque coverage and cutout transparency. Other renderers can consume the numeric layer tracks.
- **Superseding and layer edits**: A superseded whole-background fade transfers its current sampled opacity to the outgoing picture before the next clock starts, and reversing the same CG starts from its sampled opacity. Layer edits requested during a whole-background replacement apply once the destination becomes current.
- **Save/load settlement**: Restoring a saved in-flight fade or CG hide settles directly to its engine-owned destination through the background plugin's jump hooks and releases its private playback.
- **Group shaders**: On Native, a shader targeting the layered background group (`background:root`) applies to the combined result throughout an ordinary dissolve.

During preparation, the engine publishes a preparation token and destination while keeping the outgoing picture visible:

- **Preparation and `background/ready`**: Web resolves and pins package-scoped object URLs and decodes incoming images; the interactive Native host decodes, premultiplies, generates mipmaps, and uploads textures on a bounded worker. Once ready, the renderer returns `background/ready` through the pipeline and the engine starts its animation timeline, keeping the final sample attached until the destination is published. Each preparation owns its progress track and removes it after handoff.
- **Video and poster readiness**: A Native video decoder must publish the first frame texture for each participating background video; hosts configured for poster-only rendering acknowledge once the authored poster upload is ready.
- **Interruption and failure handling**: Interrupting preparation keeps the source picture, whereas interrupting active playback starts the next replacement from the prepared destination. Missing assets, shader errors, and preparation timeouts reject the API call and preserve the old background; clear, supersession, and package eviction cancel stale in-flight work.

## Reusable numeric definitions

```ts
import { defineBackgroundTransition } from '@quajs/plugin-background'

export const drift = defineBackgroundTransition({
  type: 'custom',
  duration: 600,
  easing: 'ease-in-out',
  incoming: {
    opacity: [{ offset: 0, value: 0 }, { offset: 1, value: 1 }],
    x: [{ offset: 0, value: 80 }, { offset: 1, value: 0 }],
    scale: [{ offset: 0, value: 1.04 }, { offset: 1, value: 1 }],
    'composition.filter.blur': [{ offset: 0, value: 6 }, { offset: 1, value: 0 }],
  },
  outgoing: {
    opacity: [{ offset: 0, value: 1 }, { offset: 1, value: 0 }],
  },
})
```

`offset` is normalized time (0–1). Tracks support opacity, x/y, scale, rotation, blur, brightness, contrast, saturate, grayscale, sepia, hueRotate and invert. Rotation/hue are degrees; geometry and blur use logical stage units. Opacity values multiply the picture's authored opacity. Other values are absolute. Per-keyframe easing overrides the definition easing. An omitted side gets the default opacity fade; a supplied side contains only its specified tracks.

## Custom shaders

A definition contains both GLSL ES 3.0 for WebGL 2 and WGSL for native wgpu. This keeps one serializable authoring definition while using each platform's shader language. Each source defines `transition(uv)`; do not include a version declaration, vertex/fragment entry points or binding declarations.

```ts
export const wipe = defineBackgroundTransition({
  type: 'shader',
  duration: 650,
  shader: {
    params: [0.04, 0, 0, 0],
    glsl: `vec4 transition(vec2 uv) {
      float amount = smoothstep(uv.x - params.x, uv.x + params.x, progress);
      return mix(sampleFrom(uv), sampleTo(uv), amount);
    }`,
    wgsl: `fn transition(uv: vec2<f32>) -> vec4<f32> {
      let amount = smoothstep(uv.x - params.x, uv.x + params.x, progress);
      return mix(sampleFrom(uv), sampleTo(uv), amount);
    }`,
  },
})
```

Both languages expose `sampleFrom(uv)`, `sampleTo(uv)`, `progress` and `params` (four finite floats). UVs are normalized to the logical stage with a top-left origin. Samples and returned colors are premultiplied RGBA. The source can displace UVs, implement noise/dissolve, page deformation or any other fragment calculation. Make the endpoints return the outgoing/incoming image respectively. Shader definitions and numeric tracks are alternative transition modes; a shader owns its per-pixel transforms.

Web requires WebGL 2 for shaders; unsupported contexts and compilation errors reject preparation instead of silently substituting another effect. It polls asynchronous compilation when `KHR_parallel_shader_compile` is available; drivers without that extension may block during shader compilation. Default fades and numeric transitions use the regular renderer and do not need WebGL. Native shader compilation runs off the interactive frame thread and caches one completed definition; offscreen/fixed-frame audits prepare synchronously. The native subtree compositor supplies the composed incoming and outgoing pictures, keeping the rest of the scene outside the shader. Web renders the prepared background layers into its input textures. Native video layers retain their decoder through preparation, animation and settlement using the original playback slot, asset and package identity.

The shader receives each picture after its layers have been placed in their CSS containing box. Percentage dimensions follow the parent. Scaling and rotation use the authored transform origin, and the default object position centers the media within its box. Filters apply before masks. Raster masks support alpha and luminance, positioning, intrinsic or explicit sizes, and independent repetition on both axes. Static input pictures are prepared once. The Web DOM and Vue renderers retain each video element across a view refresh, temporary transition layer IDs and the final handoff. WebGL samples the current decoded frames from these players. A playback slot and source identify independent players when two layers use the same file. The default crossfade uses isolated DOM groups with `plus-lighter` or the native two-image mixer. Custom numeric transitions follow the individual layer tracks.

Run `node scripts/native-render-audit/background-transitions.mjs --web-only` to compare shader endpoints with Chromium CSS pixels. Run `node scripts/native-render-audit/background.mjs --offscreen` for paired Chromium and wgpu captures of the same Demo assets. The offscreen report includes a comparison slider and per-scene tolerances.

## QuaScript

Keep reusable code in a TypeScript module and import it in a script block:

```qs
<script setup lang="ts">
import { drift, wipe } from './background-transitions'
</script>

@SetBackground('backgrounds/room.webp', { transition: drift })
Narrator: The room comes into focus.

@SetBackground('backgrounds/street.webp', {
  transition: { ...wipe, duration: 800, shader: { ...wipe.shader, params: [0.08, 0, 0, 0] } }
})
Narrator: A line of light moves across the street.
```

`@BackgroundTransition(definition)` applies a custom definition to the current picture. The positional visibility form (`'fade-in'`/`'fade-out'`, duration, easing) remains available. No grammar extension or renderer-side game mutation is involved.

Definitions in dynamic content ship in the trusted QPK script module. Asset references retain their package provenance; the temporary projection guards dependencies from both backgrounds until completion. Do not load loose shader files or introduce a separate renderer event bus.

## Validation

Run background, animation, render-core, Web/Vue and native bridge tests and typechecks. Native coverage includes queued image cancellation, shader compilation failure and background composition. `node scripts/native-render-audit/background-transitions.mjs` checks real Chrome WebGL pixels, delayed asset preparation and rollback through the Web plugin, then native GPU captures at three progress values. The native binary must be built with `native-window,native-audio-rodio,hermes-aot`; `--web-only` skips native captures. GPU readback evidence is separate from OS-visible window acceptance and broad frame-time measurements.
