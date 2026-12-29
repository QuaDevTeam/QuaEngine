# quajs_audio_effects

Build real-time effect chains for mono or multichannel PCM. The same Rust implementation runs in QuaEngine native hosts and in the WebAssembly processor shipped by [@quajs/audio-effects](https://www.npmjs.com/package/@quajs/audio-effects).

```sh
cargo add quajs_audio_effects
```

```rust
use quajs_audio_effects::{Chain, EffectSpec, StepSpec, Value};

let drive = StepSpec::new("drive", |field| {
    (field == "gainDb").then_some(Value::Fixed(6.0))
}).unwrap();
let effect = EffectSpec {
    params: vec![], amount: 1.0, input_db: 0.0, level_db: 0.0, steps: vec![drive],
};
let mut chain = Chain::new(&effect, 48_000, 1, 1, false).unwrap();
let mut mono = [0.0_f32; 128];
chain.process(&mut [&mut mono], true);
```

Create chains outside the audio callback. Reuse them across blocks to preserve filter state, delays and parameter ramps. See `STEPS` for parameter names and limits.
