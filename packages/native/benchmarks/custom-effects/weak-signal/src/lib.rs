//! The built-in weak-signal effect of the design document. As Rust it is what live effects
//! cost today; as WASM it shows a large module that runs a whole chain itself.

use custom_effect_modules::{Effect, BLOCK};
use quajs_audio_effects::{Chain, EffectSpec, ParamSpec, StepSpec, Value};

pub struct WeakSignal {
    chain: Chain,
    channels: usize,
}

impl Effect for WeakSignal {
    fn new(sample_rate: f32, channels: usize) -> Self {
        let follow = |from, to| Value::Param { index: 0, from, to };
        let fixed = Value::Fixed;
        let step = |name: &str, values: &[(&str, Value)]| {
            StepSpec::new(name, |field| {
                values.iter().find(|(key, _)| *key == field).map(|v| v.1)
            })
            .expect("a field is missing")
        };
        let spec = EffectSpec {
            params: vec![ParamSpec {
                min: 0.0,
                max: 1.0,
                value: 0.5,
            }],
            amount: 1.0,
            input_db: 0.0,
            level_db: 0.0,
            steps: vec![
                step(
                    "highpass",
                    &[("frequency", follow(900.0, 260.0)), ("order", fixed(2.0))],
                ),
                step(
                    "lowpass",
                    &[("frequency", follow(1500.0, 3400.0)), ("order", fixed(2.0))],
                ),
                step("drive", &[("gainDb", follow(14.0, 3.0))]),
                step(
                    "noise",
                    &[("levelDb", follow(-12.0, -38.0)), ("color", fixed(1.0))],
                ),
                step(
                    "dropout",
                    &[("amount", follow(0.6, 0.0)), ("lengthMs", fixed(60.0))],
                ),
            ],
        };
        Self {
            chain: Chain::new(&spec, sample_rate as u32, channels, 1, false)
                .expect("the effect is invalid"),
            channels,
        }
    }

    fn process(&mut self, block: &mut [f32], frames: usize) {
        let mut parts: Vec<_> = block
            .chunks_mut(BLOCK)
            .take(self.channels)
            .map(|channel| &mut channel[..frames])
            .collect();
        self.chain.process(&mut parts, true);
    }

    fn reset(&mut self) {
        self.chain.reset();
    }

    fn latency(&self) -> usize {
        self.chain.latency()
    }
}

custom_effect_modules::export!(crate::WeakSignal);
