//! The steps. Each one matches the ffmpeg filter that `quack audio process` uses for it.
//!
//! Values are set once per tick. Gains move in a line across the tick; filters switch
//! to their new coefficients, which the smoothing of the parameters keeps inaudible.

use crate::oversample::{self, Oversampler, Taps};
use crate::spec::StepKind;
use crate::TICK;
use std::f64::consts::{FRAC_1_SQRT_2, PI, TAU};

/// Loudness that every chain is tuned for.
const REFERENCE_DB: f32 = -20.0;
/// Level of the generators at full scale: white, pink, brown.
const NOISE_RMS_DB: [f32; 3] = [-4.8, -14.3, -14.0];
/// Half of the longest swing of `wow`.
const WOW_SECONDS: f64 = 0.0025;
const GAP_EDGE_SECONDS: f32 = 0.003;
const GATE_SECONDS: f32 = 0.02;

/// Samples of all channels, one channel after the other, `TICK` apart.
pub struct Segment<'a> {
    pub samples: &'a mut [f32],
    /// Frames of the current tick that are already done.
    pub start: usize,
    pub frames: usize,
    /// The source still plays.
    pub active: bool,
}

impl Segment<'_> {
    fn channels(&mut self) -> impl Iterator<Item = &mut [f32]> {
        let frames = self.frames;
        self.samples
            .chunks_exact_mut(TICK)
            .map(move |channel| &mut channel[..frames])
    }
}

/// A gain that moves to its next value over one tick.
#[derive(Clone, Copy, Default)]
struct Glide {
    from: f32,
    step: f32,
    set: bool,
}

impl Glide {
    fn to(&mut self, target: f32) {
        let current = if self.set {
            self.from + self.step * TICK as f32
        } else {
            target
        };
        *self = Self {
            from: current,
            step: (target - current) / TICK as f32,
            set: true,
        };
    }

    #[inline(always)]
    fn at(&self, frame: usize) -> f32 {
        self.from + self.step * (frame + 1) as f32
    }
}

pub fn db(value: f32) -> f32 {
    10.0_f32.powf(value / 20.0)
}

struct Random(u32);

impl Random {
    fn new(seed: u32) -> Self {
        // Spread neighboring seeds; the generator must not start at zero.
        let mut mixed = seed.wrapping_add(0x9e37_79b9);
        mixed = (mixed ^ (mixed >> 16)).wrapping_mul(0x85eb_ca6b);
        mixed = (mixed ^ (mixed >> 13)).wrapping_mul(0xc2b2_ae35);
        Self((mixed ^ (mixed >> 16)).max(1))
    }

    fn next(&mut self) -> u32 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 17;
        self.0 ^= self.0 << 5;
        self.0
    }

    /// 0 to 1.
    fn unit(&mut self) -> f32 {
        (self.next() >> 8) as f32 / (1 << 24) as f32
    }
}

#[derive(Clone, Copy, Default)]
struct Coefficients {
    b: [f64; 3],
    a: [f64; 2],
}

impl Coefficients {
    fn new(kind: StepKind, frequency: f32, q: f64, gain_db: f32, sample_rate: f64) -> Self {
        let w = TAU * f64::from(frequency).min(sample_rate * 0.49) / sample_rate;
        let (sin, cos) = w.sin_cos();
        let alpha = sin / (2.0 * q);
        let gain = 10.0_f64.powf(f64::from(gain_db) / 40.0);
        let edge = 2.0 * gain.sqrt() * alpha;
        let (up, down) = (gain + 1.0, gain - 1.0);
        let plain = [1.0 + alpha, -2.0 * cos, 1.0 - alpha];
        let (b, a) = match kind {
            StepKind::Highpass => ([(1.0 + cos) / 2.0, -(1.0 + cos), (1.0 + cos) / 2.0], plain),
            StepKind::Lowpass => ([(1.0 - cos) / 2.0, 1.0 - cos, (1.0 - cos) / 2.0], plain),
            StepKind::Bandpass => ([alpha, 0.0, -alpha], plain),
            StepKind::Notch => ([1.0, -2.0 * cos, 1.0], plain),
            StepKind::Lowshelf => (
                [
                    gain * (up - down * cos + edge),
                    2.0 * gain * (down - up * cos),
                    gain * (up - down * cos - edge),
                ],
                [
                    up + down * cos + edge,
                    -2.0 * (down + up * cos),
                    up + down * cos - edge,
                ],
            ),
            StepKind::Highshelf => (
                [
                    gain * (up + down * cos + edge),
                    -2.0 * gain * (down + up * cos),
                    gain * (up + down * cos - edge),
                ],
                [
                    up - down * cos + edge,
                    2.0 * (down - up * cos),
                    up - down * cos - edge,
                ],
            ),
            _ => (
                [1.0 + alpha * gain, -2.0 * cos, 1.0 - alpha * gain],
                [1.0 + alpha / gain, -2.0 * cos, 1.0 - alpha / gain],
            ),
        };
        Self {
            b: b.map(|v| v / a[0]),
            a: [a[1] / a[0], a[2] / a[0]],
        }
    }
}

impl Coefficients {
    /// Any point between two stable filters is stable as well.
    #[inline(always)]
    fn towards(&self, next: &Self, share: f64) -> Self {
        let blend = |from: f64, to: f64| from + (to - from) * share;
        Self {
            b: std::array::from_fn(|i| blend(self.b[i], next.b[i])),
            a: std::array::from_fn(|i| blend(self.a[i], next.a[i])),
        }
    }

    #[inline(always)]
    fn sample(&self, memory: &mut [f64; 2], sample: &mut f32) {
        let x = f64::from(*sample);
        let y = self.b[0] * x + memory[0];
        memory[0] = self.b[1] * x - self.a[0] * y + memory[1];
        memory[1] = self.b[2] * x - self.a[1] * y;
        *sample = y as f32;
    }
}

pub struct Filter {
    kind: StepKind,
    sections: usize,
    /// At the start and at the end of the tick.
    coefficients: [[Coefficients; 2]; 2],
    moving: bool,
    /// Two values per section and channel.
    memory: Vec<[[f64; 2]; 2]>,
    values: [f32; 3],
}

impl Filter {
    fn set(&mut self, values: &[f32], sample_rate: f64) {
        let next = [values[0], values[1], values.get(2).copied().unwrap_or(0.0)];
        self.coefficients[0] = self.coefficients[1];
        self.moving = self.values != next && !self.values[0].is_nan();
        if self.values == next {
            return;
        }
        self.values = next;
        let cut = matches!(self.kind, StepKind::Highpass | StepKind::Lowpass);
        let (gain, q) = match self.kind {
            _ if cut => (0.0, FRAC_1_SQRT_2),
            StepKind::Bandpass | StepKind::Notch => (0.0, f64::from(next[1])),
            _ => (next[1], f64::from(next[2])),
        };
        // Butterworth: one section, or the two pole pairs of a fourth-order filter.
        let qs = if self.sections == 2 {
            [0.5412, 1.3066]
        } else {
            [q, q]
        };
        for (coefficients, q) in self.coefficients[1].iter_mut().zip(qs) {
            *coefficients = Coefficients::new(self.kind, next[0], q, gain, sample_rate);
        }
    }

    fn run(&mut self, segment: &mut Segment) {
        let start = segment.start;
        let [from, to] = &self.coefficients;
        for (channel, memory) in segment.channels().zip(&mut self.memory) {
            for ((from, to), memory) in from.iter().zip(to).zip(memory).take(self.sections) {
                let mut state = *memory;
                if self.moving {
                    for (frame, sample) in channel.iter_mut().enumerate() {
                        let share = (start + frame + 1) as f64 / TICK as f64;
                        from.towards(to, share).sample(&mut state, sample);
                    }
                } else {
                    for sample in channel.iter_mut() {
                        to.sample(&mut state, sample);
                    }
                }
                // Denormal numbers are slow on some processors.
                *memory = state.map(|v| if v.abs() < 1e-20 { 0.0 } else { v });
            }
        }
    }
}

/// `acompressor` with its defaults: RMS detection on the mean of the channels, soft knee.
pub struct Compressor {
    level: f64,
    threshold: f64,
    slope: f64,
    knee_start: f64,
    knee_stop: f64,
    attack: f64,
    release: f64,
}

/// Natural logarithm of half the knee width, 2.82843 in total.
const HALF_KNEE: f64 = 0.519_860_4;

impl Compressor {
    fn set(&mut self, values: &[f32], sample_rate: f64) {
        self.threshold = f64::from(values[0]) / 20.0 * std::f64::consts::LN_10;
        self.slope = 1.0 / f64::from(values[1]);
        self.knee_start = (2.0 * (self.threshold - HALF_KNEE)).exp();
        self.knee_stop = self.threshold + HALF_KNEE;
        let coefficient = |ms: f32| (4000.0 / (f64::from(ms) * sample_rate)).min(1.0);
        self.attack = coefficient(values[2]);
        self.release = coefficient(values[3]);
    }

    fn gain(&self) -> f32 {
        if self.level <= self.knee_start {
            return 1.0;
        }
        let input = 0.5 * self.level.ln();
        let output = if input < self.knee_stop {
            // Hermite curve from slope 1 at the start of the knee to the ratio at its end.
            let start = self.threshold - HALF_KNEE;
            let width = 2.0 * HALF_KNEE;
            let t = (input - start) / width;
            let end = self.threshold + HALF_KNEE * self.slope;
            let (t2, t3) = (t * t, t * t * t);
            (2.0 * t3 - 3.0 * t2 + 1.0) * start
                + (t3 - 2.0 * t2 + t) * width
                + (3.0 * t2 - 2.0 * t3) * end
                + (t3 - t2) * width * self.slope
        } else {
            self.threshold + (input - self.threshold) * self.slope
        };
        (output - input).exp() as f32
    }

    fn run(&mut self, segment: &mut Segment, channels: usize) {
        for frame in 0..segment.frames {
            let sum: f32 = (0..channels)
                .map(|channel| segment.samples[channel * TICK + frame].abs())
                .sum();
            let power = f64::from(sum / channels as f32).powi(2);
            let speed = if power > self.level {
                self.attack
            } else {
                self.release
            };
            self.level += (power - self.level) * speed;
            let gain = self.gain();
            for channel in 0..channels {
                segment.samples[channel * TICK + frame] *= gain;
            }
        }
    }
}

pub struct Drive {
    taps: Taps,
    gain: Glide,
    channels: Vec<Oversampler>,
}

/// Close to the exact curve within 0.0001, and the same number on every target.
#[inline(always)]
fn tanh(x: f32) -> f32 {
    let x = x.clamp(-4.97, 4.97);
    let y = x * x;
    x * (135_135.0 + y * (17_325.0 + y * (378.0 + y)))
        / (135_135.0 + y * (62_370.0 + y * (3_150.0 + y * 28.0)))
}

impl Drive {
    fn run(&mut self, segment: &mut Segment) {
        let start = segment.start;
        for (channel, oversampler) in segment.channels().zip(&mut self.channels) {
            for (frame, sample) in channel.iter_mut().enumerate() {
                let gain = self.gain.at(start + frame);
                *sample = oversampler.run(&self.taps, *sample * gain, tanh) / gain;
            }
        }
    }
}

pub struct Crush {
    levels: f64,
    rate: f64,
    phase: f64,
    held: Vec<f32>,
}

/// Part of a quantization step that is blended instead of rounded, as in `acrusher`.
const CRUSH_BLEND: f64 = 0.5;

impl Crush {
    fn quantize(&self, sample: f32) -> f32 {
        let y = f64::from(sample) * self.levels;
        let nearest = y.round();
        let flat = (1.0 - CRUSH_BLEND) / 2.0;
        let over = (y - nearest).abs() - flat;
        let blend = if over > 0.0 {
            0.5 * (1.0 - (over * PI / CRUSH_BLEND).cos()) * (y - nearest).signum()
        } else {
            0.0
        };
        ((nearest + blend) / self.levels) as f32
    }

    fn run(&mut self, segment: &mut Segment, channels: usize) {
        for frame in 0..segment.frames {
            self.phase += self.rate;
            let take = self.phase >= 1.0;
            if take {
                self.phase -= self.phase.floor();
            }
            for channel in 0..channels {
                let at = channel * TICK + frame;
                if take {
                    self.held[channel] = self.quantize(segment.samples[at]);
                }
                segment.samples[at] = self.held[channel];
            }
        }
    }
}

/// A line of past samples per channel.
pub struct DelayLine {
    samples: Vec<f32>,
    length: usize,
    at: usize,
}

impl DelayLine {
    pub fn new(channels: usize, delay: usize) -> Self {
        let length = delay + 1;
        Self {
            samples: vec![0.0; channels * length],
            length,
            at: 0,
        }
    }

    #[inline(always)]
    pub fn write(&mut self, channel: usize, sample: f32) {
        self.samples[channel * self.length + self.at] = sample;
    }

    /// A sample written `delay` frames ago; 0 is the current frame.
    #[inline(always)]
    pub fn read(&self, channel: usize, delay: usize) -> f32 {
        let at = if delay <= self.at {
            self.at - delay
        } else {
            self.at + self.length - delay
        };
        self.samples[channel * self.length + at]
    }

    #[inline(always)]
    pub fn advance(&mut self) {
        self.at = if self.at + 1 == self.length {
            0
        } else {
            self.at + 1
        };
    }

    pub fn clear(&mut self) {
        self.samples.fill(0.0);
        self.at = 0;
    }
}

pub struct Wow {
    line: DelayLine,
    center: f64,
    phase: f64,
    rate: f64,
    depth: Glide,
}

impl Wow {
    fn run(&mut self, segment: &mut Segment, channels: usize) {
        for frame in 0..segment.frames {
            let depth = f64::from(self.depth.at(segment.start + frame));
            // The swing stays inside the line and leaves room for the curve around it.
            let delay = self.center + (self.center - 2.0) * depth * (TAU * self.phase).sin();
            self.phase = (self.phase + self.rate).fract();
            let whole = delay.floor();
            let t = (delay - whole) as f32;
            let whole = whole as usize;
            for channel in 0..channels {
                let at = channel * TICK + frame;
                self.line.write(channel, segment.samples[at]);
                let [a, b, c, d] =
                    [whole - 1, whole, whole + 1, whole + 2].map(|n| self.line.read(channel, n));
                segment.samples[at] = b + 0.5
                    * t
                    * (c - a + t * (2.0 * a - 5.0 * b + 4.0 * c - d + t * (3.0 * (b - c) + d - a)));
            }
            self.line.advance();
        }
    }
}

pub struct Echo {
    line: DelayLine,
    delay: usize,
    repeats: usize,
    gain: Glide,
}

impl Echo {
    fn run(&mut self, segment: &mut Segment, channels: usize) {
        for frame in 0..segment.frames {
            let gain = self.gain.at(segment.start + frame);
            for channel in 0..channels {
                let at = channel * TICK + frame;
                self.line.write(channel, segment.samples[at]);
                let mut level = 1.0;
                for repeat in 1..=self.repeats {
                    level *= gain;
                    segment.samples[at] += level * self.line.read(channel, repeat * self.delay);
                }
            }
            self.line.advance();
        }
    }
}

pub struct Noise {
    random: Random,
    color: usize,
    memory: [f32; 7],
    gain: Glide,
    /// Noise belongs to the recording, so it fades with the end of the source.
    gate: f32,
    gate_step: f32,
}

impl Noise {
    #[inline(always)]
    fn next(&mut self) -> f32 {
        let white = 2.0 * self.random.unit() - 1.0;
        let m = &mut self.memory;
        match self.color {
            0 => white,
            1 => {
                m[0] = 0.99886 * m[0] + white * 0.0555179;
                m[1] = 0.99332 * m[1] + white * 0.0750759;
                m[2] = 0.96900 * m[2] + white * 0.153852;
                m[3] = 0.86650 * m[3] + white * 0.3104856;
                m[4] = 0.55000 * m[4] + white * 0.5329522;
                m[5] = -0.7616 * m[5] - white * 0.016898;
                let pink = m.iter().sum::<f32>() + white * 0.5362;
                m[6] = white * 0.115926;
                pink * 0.11
            }
            _ => {
                m[0] = (0.02 * white + m[0]) / 1.02;
                m[0] * 3.5
            }
        }
    }

    fn run(&mut self, segment: &mut Segment, channels: usize) {
        let target = if segment.active { 1.0 } else { 0.0 };
        for frame in 0..segment.frames {
            self.gate += (target - self.gate).clamp(-self.gate_step, self.gate_step);
            let noise = self.next() * self.gate * self.gain.at(segment.start + frame);
            for channel in 0..channels {
                segment.samples[channel * TICK + frame] += noise;
            }
        }
    }
}

pub struct Dropout {
    random: Random,
    amount: f32,
    length: f32,
    left: f32,
    lost: bool,
    gain: f32,
    edge: f32,
}

impl Dropout {
    fn run(&mut self, segment: &mut Segment, channels: usize) {
        for frame in 0..segment.frames {
            self.left -= 1.0;
            if self.left <= 0.0 {
                // Slots of half to one and a half times the length are lost by chance.
                self.left += self.length * (0.5 + self.random.unit());
                self.lost = self.random.unit() < self.amount;
            }
            let target = if self.lost { 0.0 } else { 1.0 };
            self.gain += (target - self.gain).clamp(-self.edge, self.edge);
            for channel in 0..channels {
                segment.samples[channel * TICK + frame] *= self.gain;
            }
        }
    }
}

pub enum Step {
    Filter(Filter),
    Compress(Compressor),
    Drive(Box<Drive>),
    Crush(Crush),
    Wow(Wow),
    Echo(Echo),
    Noise(Noise),
    Dropout(Dropout),
}

impl Step {
    pub fn new(
        kind: StepKind,
        values: &[f32],
        sample_rate: f64,
        channels: usize,
        seed: u32,
    ) -> Self {
        let rate = sample_rate as f32;
        match kind {
            StepKind::Compress => Self::Compress(Compressor {
                level: 0.0,
                threshold: 0.0,
                slope: 1.0,
                knee_start: 0.0,
                knee_stop: 0.0,
                attack: 1.0,
                release: 1.0,
            }),
            StepKind::Drive => Self::Drive(Box::new(Drive {
                taps: Taps::new(),
                gain: Glide::default(),
                channels: vec![Oversampler::NEW; channels],
            })),
            StepKind::Crush => Self::Crush(Crush {
                levels: 1.0,
                rate: 1.0,
                // The first sample is always taken.
                phase: 1.0,
                held: vec![0.0; channels],
            }),
            StepKind::Wow => {
                let center = (WOW_SECONDS * sample_rate).round();
                Self::Wow(Wow {
                    line: DelayLine::new(channels, 2 * center as usize + 2),
                    center,
                    phase: 0.0,
                    rate: 0.0,
                    depth: Glide::default(),
                })
            }
            StepKind::Echo => {
                let delay = ((values[0] / 1000.0 * rate).round() as usize).max(1);
                let repeats = values[2].round() as usize;
                Self::Echo(Echo {
                    line: DelayLine::new(channels, delay * repeats),
                    delay,
                    repeats,
                    gain: Glide::default(),
                })
            }
            StepKind::Noise => Self::Noise(Noise {
                random: Random::new(seed),
                color: values[1].round() as usize,
                memory: [0.0; 7],
                gain: Glide::default(),
                gate: 0.0,
                gate_step: 1.0 / (GATE_SECONDS * rate),
            }),
            StepKind::Dropout => Self::Dropout(Dropout {
                random: Random::new(seed),
                amount: 0.0,
                length: 1.0,
                left: 0.0,
                lost: false,
                gain: 1.0,
                edge: 1.0 / (GAP_EDGE_SECONDS * rate),
            }),
            _ => Self::Filter(Filter {
                kind,
                sections: if matches!(kind, StepKind::Highpass | StepKind::Lowpass)
                    && values[1].round() == 4.0
                {
                    2
                } else {
                    1
                },
                coefficients: [[Coefficients::default(); 2]; 2],
                moving: false,
                memory: vec![[[0.0; 2]; 2]; channels],
                values: [f32::NAN; 3],
            }),
        }
    }

    pub fn set(&mut self, values: &[f32], sample_rate: f64) {
        match self {
            Self::Filter(step) => step.set(values, sample_rate),
            Self::Compress(step) => step.set(values, sample_rate),
            Self::Drive(step) => step.gain.to(db(values[0])),
            Self::Crush(step) => {
                step.levels = 2.0_f64.powf(f64::from(values[0])) - 1.0;
                step.rate = (f64::from(values[1]) / sample_rate).min(1.0);
            }
            Self::Wow(step) => {
                step.rate = f64::from(values[0]) / sample_rate;
                step.depth.to(values[1]);
            }
            Self::Echo(step) => step.gain.to(db(values[1])),
            Self::Noise(step) => step
                .gain
                .to(db(REFERENCE_DB + values[0] - NOISE_RMS_DB[step.color])),
            Self::Dropout(step) => {
                step.amount = values[0];
                step.length = values[1] / 1000.0 * sample_rate as f32;
            }
        }
    }

    pub fn run(&mut self, segment: &mut Segment, channels: usize) {
        match self {
            Self::Filter(step) => step.run(segment),
            Self::Compress(step) => step.run(segment, channels),
            Self::Drive(step) => step.run(segment),
            Self::Crush(step) => step.run(segment, channels),
            Self::Wow(step) => step.run(segment, channels),
            Self::Echo(step) => step.run(segment, channels),
            Self::Noise(step) => step.run(segment, channels),
            Self::Dropout(step) => step.run(segment, channels),
        }
    }

    /// Forget the sound that went through; keep the values.
    pub fn reset(&mut self) {
        match self {
            Self::Filter(step) => step.memory.fill([[0.0; 2]; 2]),
            Self::Compress(step) => step.level = 0.0,
            Self::Drive(step) => step.channels.fill(Oversampler::NEW),
            Self::Crush(step) => {
                step.phase = 1.0;
                step.held.fill(0.0);
            }
            Self::Wow(step) => step.line.clear(),
            Self::Echo(step) => step.line.clear(),
            Self::Noise(step) => {
                step.memory = [0.0; 7];
                step.gate = 0.0;
            }
            Self::Dropout(step) => {
                step.left = 0.0;
                step.lost = false;
                step.gain = 1.0;
            }
        }
    }

    pub fn latency(&self) -> usize {
        match self {
            Self::Drive(_) => oversample::LATENCY,
            Self::Wow(step) => step.center as usize,
            _ => 0,
        }
    }

    /// Frames that are still heard after the last sample of the source.
    pub fn tail(&self) -> usize {
        match self {
            Self::Drive(_) => 2 * oversample::LATENCY,
            Self::Wow(step) => 2 * step.center as usize + 2,
            Self::Echo(step) => step.delay * step.repeats,
            _ => 0,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_saturation_curve_is_close_to_tanh() {
        for step in -600..=600 {
            let x = step as f32 / 100.0;
            assert!((tanh(x) - x.tanh()).abs() < 2e-4, "{x}");
        }
    }

    #[test]
    fn the_oversampler_delays_a_sound_and_keeps_its_level() {
        let taps = Taps::new();
        for frequency in [50.0, 1000.0, 10_000.0, 16_000.0] {
            let mut oversampler = Oversampler::NEW;
            let tone = |n: usize| (TAU * frequency * n as f64 / 48_000.0).sin() as f32;
            for n in 0..2000 {
                let out = oversampler.run(&taps, tone(n), |x| x);
                if n > 200 {
                    let expected = tone(n - oversample::LATENCY);
                    assert!(
                        (out - expected).abs() < 0.01,
                        "{frequency} Hz: {out} {expected}"
                    );
                }
            }
        }
    }
}
