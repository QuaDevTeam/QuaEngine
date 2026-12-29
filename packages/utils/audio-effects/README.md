# @quajs/audio-effects

The steps, limits and built-in effects that `quack audio process`, `@quajs/plugin-audio`, the Web renderer and QuaEngine Editor share, and the processor that runs them.

Games do not need this package directly. Use [live effects](../../plugins/audio/README.md#live-effects) for sound that changes during play and [`quack audio process`](../../build/quack/README.md#sound-effects-on-raw-files) for recordings.

## Data

The main entry has no dependencies and runs in browsers:

- `AUDIO_EFFECT_PRESETS`, `AUDIO_LIVE_EFFECT_PRESETS`: the built-in effects for files and for live tracks. They have the same steps; the live ones carry a gain, because a live track's loudness cannot be measured ahead of time.
- `AUDIO_EFFECT_STEP_RANGES`, `AUDIO_SHARED_STEP_RANGES`: limits and defaults of each step.
- `normalizeAudioEffect()`, `normalizeAudioLiveEffect()`: check a definition and fill in its defaults.
- `createAudioLiveEffectState()`: the complete state of an effect on a track, as it is saved and rendered.
- `packAudioLiveEffects()`: the effects of a track as numbers, for a host that links the crate. `TrackEffect::from_packed` reads them.
- `createAudioEffectsSchema()`: a JSON Schema for `audio.effects.yaml`.

## Processor

```ts
import { createAudioLiveEffectState, resolveAudioLiveEffect } from '@quajs/audio-effects'
import { createAudioEffectChain } from '@quajs/audio-effects/processor'

const state = createAudioLiveEffectState('phone', resolveAudioLiveEffect('phone'))
const chain = createAudioEffectChain(state, { sampleRate: 48000, channels: 1 })
chain.process([samples]) // changes the Float32Array in place
chain.setParam('amount', 0, 0.5)
chain.dispose()
```

The processor is the Rust crate `quajs_audio_effects` compiled to WebAssembly. Native, Godot and Unity link the same crate, and run the effects of a track in its `EffectRack`. The WebAssembly compiles synchronously, so load it in a worklet, a worker or Node, not on the page itself.

## Changing a step

1. Edit `packages/native/crates/quajs_audio_effects`, and add new fields and limits to `src/steps.ts`.
2. Run `pnpm build:wasm`. It needs the Rust target `wasm32-unknown-unknown` and writes `src/wasm-binary.generated.ts`. A test fails when that file does not match the crate.
3. When the sound of the crate changes on purpose, run `UPDATE_FIXTURES=1 cargo test -p quajs_audio_effects` and commit the fixtures.
4. Raise `RENDER_VERSION` in Quack's `src/audio/process.ts`, so that treated files are rendered again.
