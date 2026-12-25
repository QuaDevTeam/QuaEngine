//! Light: a ring modulator with a gentle low-pass, about ten operations per sample.

use crate::{Effect, BLOCK};
use std::f32::consts::TAU;

pub struct Ring {
    turn: (f32, f32),
    phase: (f32, f32),
    smooth: f32,
    low: Vec<f32>,
}

impl Effect for Ring {
    fn new(sample_rate: f32, channels: usize) -> Self {
        let step = TAU * 45.0 / sample_rate;
        Self {
            turn: (step.cos(), step.sin()),
            phase: (1.0, 0.0),
            smooth: 1.0 - (-TAU * 5_000.0 / sample_rate).exp(),
            low: vec![0.0; channels],
        }
    }

    fn process(&mut self, block: &mut [f32], frames: usize) {
        for frame in 0..frames {
            let (cos, sin) = self.phase;
            self.phase = (
                cos * self.turn.0 - sin * self.turn.1,
                sin * self.turn.0 + cos * self.turn.1,
            );
            for (channel, low) in self.low.iter_mut().enumerate() {
                let sample = &mut block[channel * BLOCK + frame];
                *low += (*sample * sin - *low) * self.smooth;
                *sample = 0.3 * *sample + 0.7 * *low;
            }
        }
        // Rounding would let the oscillator drift.
        let length = self.phase.0.hypot(self.phase.1);
        self.phase = (self.phase.0 / length, self.phase.1 / length);
    }

    fn reset(&mut self) {
        self.phase = (1.0, 0.0);
        self.low.fill(0.0);
    }
}
