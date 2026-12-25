//! Four times oversampling for the saturation step, from two half-band stages.

use std::f64::consts::PI;

/// Even taps on each side of the center for the steep stage and the relaxed one.
const STEEP: usize = 9;
const RELAXED: usize = 4;
const STEEP_TAPS: usize = 2 * STEEP + 2;
const RELAXED_TAPS: usize = 2 * RELAXED + 2;

/// Delay in frames: the center of the steep filters, and the relaxed ones with one
/// extra sample at double rate, which makes the sum a whole number.
pub const LATENCY: usize = (2 * STEEP + 1) + (RELAXED + 1);

/// The last `N` samples, stored twice so that they are always one slice.
#[derive(Clone, Copy)]
struct History<const N: usize, const TWICE: usize> {
    samples: [f32; TWICE],
    at: usize,
}

impl<const N: usize, const TWICE: usize> History<N, TWICE> {
    const NEW: Self = Self {
        samples: [0.0; TWICE],
        at: 0,
    };

    #[inline(always)]
    fn push(&mut self, sample: f32) {
        self.at = if self.at == 0 { N - 1 } else { self.at - 1 };
        self.samples[self.at] = sample;
        self.samples[self.at + N] = sample;
    }

    /// Newest first.
    #[inline(always)]
    fn latest(&self) -> &[f32] {
        &self.samples[self.at..self.at + N]
    }
}

#[inline(always)]
fn dot(taps: &[f32], samples: &[f32]) -> f32 {
    taps.iter().zip(samples).map(|(a, b)| a * b).sum()
}

/// One half-band filter: doubles or halves the rate.
#[derive(Clone, Copy)]
struct Doubler<const N: usize, const TWICE: usize>(History<N, TWICE>);

impl<const N: usize, const TWICE: usize> Doubler<N, TWICE> {
    #[inline(always)]
    fn run(&mut self, taps: &[f32; N], sample: f32) -> [f32; 2] {
        self.0.push(sample);
        let latest = self.0.latest();
        [2.0 * dot(taps, latest), latest[N / 2 - 1]]
    }
}

#[derive(Clone, Copy)]
struct Halver<const N: usize, const TWICE: usize> {
    even: History<N, TWICE>,
    odd: History<N, TWICE>,
}

impl<const N: usize, const TWICE: usize> Halver<N, TWICE> {
    #[inline(always)]
    fn run(&mut self, taps: &[f32; N], [first, second]: [f32; 2]) -> f32 {
        self.even.push(first);
        let result = dot(taps, self.even.latest()) + 0.5 * self.odd.latest()[N / 2 - 1];
        self.odd.push(second);
        result
    }
}

/// Filter taps, shared by all channels.
pub struct Taps {
    steep: [f32; STEEP_TAPS],
    relaxed: [f32; RELAXED_TAPS],
}

impl Taps {
    pub fn new() -> Self {
        Self {
            steep: half_band(),
            relaxed: half_band(),
        }
    }
}

/// The non-zero side taps of a Kaiser-windowed half-band filter; the center is 0.5.
fn half_band<const N: usize>() -> [f32; N] {
    let center = (N - 1) as f64;
    let mut taps = [0.0; N];
    let mut sum = 0.0;
    for (index, tap) in taps.iter_mut().enumerate() {
        let x = 2.0 * index as f64 - center;
        let window = bessel_i0(6.5 * (1.0 - (x / (center + 1.0)).powi(2)).sqrt()) / bessel_i0(6.5);
        *tap = (PI * x / 2.0).sin() / (PI * x) * window;
        sum += *tap;
    }
    taps.map(|tap| (tap * 0.5 / sum) as f32)
}

fn bessel_i0(x: f64) -> f64 {
    let mut term = 1.0;
    let mut sum = 1.0;
    for k in 1..32 {
        term *= (x / (2.0 * k as f64)).powi(2);
        sum += term;
    }
    sum
}

#[derive(Clone, Copy)]
pub struct Oversampler {
    up_steep: Doubler<STEEP_TAPS, { 2 * STEEP_TAPS }>,
    up_relaxed: Doubler<RELAXED_TAPS, { 2 * RELAXED_TAPS }>,
    down_relaxed: Halver<RELAXED_TAPS, { 2 * RELAXED_TAPS }>,
    down_steep: Halver<STEEP_TAPS, { 2 * STEEP_TAPS }>,
    delayed: f32,
}

impl Oversampler {
    pub const NEW: Self = Self {
        up_steep: Doubler(History::NEW),
        up_relaxed: Doubler(History::NEW),
        down_relaxed: Halver {
            even: History::NEW,
            odd: History::NEW,
        },
        down_steep: Halver {
            even: History::NEW,
            odd: History::NEW,
        },
        delayed: 0.0,
    };

    /// Run `shape` at four times the sample rate.
    #[inline(always)]
    pub fn run(&mut self, taps: &Taps, sample: f32, shape: impl Fn(f32) -> f32) -> f32 {
        let shaped = self.up_steep.run(&taps.steep, sample).map(|half| {
            let quarter = self.up_relaxed.run(&taps.relaxed, half).map(&shape);
            self.down_relaxed.run(&taps.relaxed, quarter)
        });
        let pair = [self.delayed, shaped[0]];
        self.delayed = shaped[1];
        self.down_steep.run(&taps.steep, pair)
    }
}
