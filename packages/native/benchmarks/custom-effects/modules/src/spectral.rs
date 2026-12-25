//! Heavy: a formant shift with a Fourier transform of 1024 samples, four times overlapped.
//! All its work falls on every second block.

use crate::{Effect, BLOCK};
use std::f32::consts::TAU;

const SIZE: usize = 1024;
const HOP: usize = SIZE / 4;
const HALF: usize = SIZE / 2;
/// Bins on each side that the envelope averages.
const SPREAD: usize = 8;
/// The formants move down to this part of their frequency.
const SHIFT: f32 = 0.8;

struct Channel {
    input: Vec<f32>,
    output: Vec<f32>,
}

pub struct Spectral {
    channels: Vec<Channel>,
    window: Vec<f32>,
    turns: Vec<(f32, f32)>,
    real: Vec<f32>,
    imaginary: Vec<f32>,
    sums: Vec<f32>,
    envelope: Vec<f32>,
    at: usize,
}

impl Spectral {
    fn transform(&mut self, inverse: bool) {
        let (real, imaginary) = (&mut self.real, &mut self.imaginary);
        for index in 0..SIZE {
            let other = index.reverse_bits() >> (usize::BITS - SIZE.trailing_zeros());
            if other > index {
                real.swap(index, other);
                imaginary.swap(index, other);
            }
        }
        let mut length = 2;
        while length <= SIZE {
            let half = length / 2;
            for start in (0..SIZE).step_by(length) {
                for offset in 0..half {
                    let (cos, sin) = self.turns[offset * (SIZE / length)];
                    let sin = if inverse { -sin } else { sin };
                    let (a, b) = (start + offset, start + offset + half);
                    let turned = (
                        real[b] * cos - imaginary[b] * sin,
                        real[b] * sin + imaginary[b] * cos,
                    );
                    real[b] = real[a] - turned.0;
                    imaginary[b] = imaginary[a] - turned.1;
                    real[a] += turned.0;
                    imaginary[a] += turned.1;
                }
            }
            length *= 2;
        }
    }

    fn hop(&mut self, channel: usize) {
        for index in 0..SIZE {
            let sample = self.channels[channel].input[(self.at + index) % SIZE];
            self.real[index] = sample * self.window[index];
            self.imaginary[index] = 0.0;
        }
        self.transform(false);
        for bin in 0..=HALF {
            let size = (self.real[bin].powi(2) + self.imaginary[bin].powi(2)).sqrt();
            self.sums[bin + 1] = self.sums[bin] + size;
        }
        for bin in 0..=HALF {
            let (low, high) = (bin.saturating_sub(SPREAD), (bin + SPREAD + 1).min(HALF + 1));
            self.envelope[bin] = (self.sums[high] - self.sums[low]) / (high - low) as f32 + 1e-6;
        }
        for bin in 0..=HALF {
            let source = bin as f32 / SHIFT;
            let index = source as usize;
            let gain = if index < HALF {
                let part = source - index as f32;
                let moved = self.envelope[index] * (1.0 - part) + self.envelope[index + 1] * part;
                (moved / self.envelope[bin]).min(8.0)
            } else {
                0.0
            };
            self.real[bin] *= gain;
            self.imaginary[bin] *= gain;
            if bin > 0 && bin < HALF {
                self.real[SIZE - bin] = self.real[bin];
                self.imaginary[SIZE - bin] = -self.imaginary[bin];
            }
        }
        self.transform(true);
        let output = &mut self.channels[channel].output;
        for index in 0..SIZE {
            // The squared windows of four overlapping parts add up to 1.5.
            output[(self.at + index) % SIZE] +=
                self.real[index] * self.window[index] / (1.5 * SIZE as f32);
        }
    }
}

impl Effect for Spectral {
    fn new(_sample_rate: f32, channels: usize) -> Self {
        let angle = |index: usize| TAU * index as f32 / SIZE as f32;
        Self {
            channels: (0..channels)
                .map(|_| Channel {
                    input: vec![0.0; SIZE],
                    output: vec![0.0; SIZE],
                })
                .collect(),
            window: (0..SIZE).map(|i| 0.5 - 0.5 * angle(i).cos()).collect(),
            turns: (0..HALF)
                .map(|i| (angle(i).cos(), -angle(i).sin()))
                .collect(),
            real: vec![0.0; SIZE],
            imaginary: vec![0.0; SIZE],
            sums: vec![0.0; HALF + 2],
            envelope: vec![0.0; HALF + 1],
            at: 0,
        }
    }

    fn process(&mut self, block: &mut [f32], frames: usize) {
        for frame in 0..frames {
            for (channel, state) in self.channels.iter_mut().enumerate() {
                let sample = &mut block[channel * BLOCK + frame];
                state.input[self.at] = *sample;
                *sample = std::mem::take(&mut state.output[self.at]);
            }
            self.at = (self.at + 1) % SIZE;
            if self.at.is_multiple_of(HOP) {
                for channel in 0..self.channels.len() {
                    self.hop(channel);
                }
            }
        }
    }

    fn reset(&mut self) {
        for channel in &mut self.channels {
            channel.input.fill(0.0);
            channel.output.fill(0.0);
        }
        self.at = 0;
    }

    fn latency(&self) -> usize {
        SIZE
    }
}
