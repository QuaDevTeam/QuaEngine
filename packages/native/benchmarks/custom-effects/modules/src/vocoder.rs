//! Medium: a robot voice with 16 bands, which is 32 band-pass filters per sample.

use crate::{Effect, BLOCK};
use std::f32::consts::TAU;

const BANDS: usize = 16;

#[derive(Clone, Copy, Default)]
struct BandPass {
    b0: f32,
    a1: f32,
    a2: f32,
    z1: f32,
    z2: f32,
}

impl BandPass {
    fn new(frequency: f32, q: f32, sample_rate: f32) -> Self {
        let (sin, cos) = (TAU * frequency / sample_rate).sin_cos();
        let alpha = sin / (2.0 * q);
        Self {
            b0: alpha / (1.0 + alpha),
            a1: -2.0 * cos / (1.0 + alpha),
            a2: (1.0 - alpha) / (1.0 + alpha),
            ..Self::default()
        }
    }

    fn run(&mut self, input: f32) -> f32 {
        let output = self.b0 * input + self.z1;
        self.z1 = self.z2 - self.a1 * output;
        self.z2 = -self.b0 * input - self.a2 * output;
        output
    }
}

#[derive(Clone, Copy, Default)]
struct Band {
    voice: BandPass,
    carrier: BandPass,
    level: f32,
}

pub struct Vocoder {
    channels: Vec<[Band; BANDS]>,
    phase: f32,
    step: f32,
    attack: f32,
    release: f32,
}

impl Effect for Vocoder {
    fn new(sample_rate: f32, channels: usize) -> Self {
        let mut bands = [Band::default(); BANDS];
        for (index, band) in bands.iter_mut().enumerate() {
            let frequency = 120.0 * 60.0_f32.powf(index as f32 / (BANDS - 1) as f32);
            band.voice = BandPass::new(frequency, 5.0, sample_rate);
            band.carrier = band.voice;
        }
        Self {
            channels: vec![bands; channels],
            phase: 0.0,
            step: 110.0 / sample_rate,
            attack: 1.0 - (-1.0 / (0.004 * sample_rate)).exp(),
            release: 1.0 - (-1.0 / (0.03 * sample_rate)).exp(),
        }
    }

    fn process(&mut self, block: &mut [f32], frames: usize) {
        for frame in 0..frames {
            self.phase += self.step;
            if self.phase >= 1.0 {
                self.phase -= 1.0;
            }
            let saw = 2.0 * self.phase - 1.0;
            for (channel, bands) in self.channels.iter_mut().enumerate() {
                let sample = &mut block[channel * BLOCK + frame];
                let mut sum = 0.0;
                for band in bands {
                    let level = band.voice.run(*sample).abs();
                    let speed = if level > band.level {
                        self.attack
                    } else {
                        self.release
                    };
                    band.level += (level - band.level) * speed;
                    sum += band.carrier.run(saw) * band.level;
                }
                *sample = sum * 6.0;
            }
        }
    }

    fn reset(&mut self) {
        self.phase = 0.0;
        for band in self.channels.iter_mut().flatten() {
            band.level = 0.0;
            for filter in [&mut band.voice, &mut band.carrier] {
                (filter.z1, filter.z2) = (0.0, 0.0);
            }
        }
    }
}
