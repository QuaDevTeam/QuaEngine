//! Measures what a custom effect costs on this device.
//!
//! Each effect runs on four voices, once as fast as possible and once like an audio callback:
//! the thread wakes up, does its work and sleeps again. A phone lowers its clock between the
//! callbacks, so the second number is the one that counts.

mod engines;
mod thread;

use custom_effect_modules::{Ring, Spectral, Vocoder, BLOCK};
#[cfg(feature = "jit")]
use engines::Wasmtime;
use engines::{Block, Native, Result, Voice, Wasmi, RATE};
use std::ffi::{c_char, c_void, CString};
use std::time::{Duration, Instant};
use weak_signal::WeakSignal;

const VOICES: usize = 4;
/// Blocks of one callback, 10.7 ms.
const BLOCKS: usize = 4;
const CALLBACKS: usize = 225;
const WARM_UP: usize = 25;
/// The engines take turns, and the worse round counts: a phone moves work between cores.
const ROUNDS: usize = 2;

/// Limits for all four voices, set before the first measurement on a phone. Decoding,
/// placement, rooms and the built-in effects need the same thread.
const MEAN_LIMIT: f64 = 10.0;
const PEAK_LIMIT: f64 = 30.0;

type Load = Box<dyn Fn() -> Result<Vec<Box<dyn Voice>>>>;

macro_rules! sample {
    ($file:literal, $effect:ty) => {{
        const WASM: &[u8] = include_bytes!(concat!(env!("SAMPLES"), "/", $file, ".wasm"));
        let native = || {
            Ok((0..VOICES)
                .map(|_| Box::new(Native::<$effect>::new()) as Box<dyn Voice>)
                .collect())
        };
        let engines: Vec<(&str, Load)> = vec![
            ("rust", Box::new(native)),
            ("wasmi", Box::new(|| Wasmi::voices(WASM, VOICES))),
            #[cfg(feature = "jit")]
            ("jit", Box::new(|| Wasmtime::voices(WASM, VOICES))),
        ];
        ($file, engines)
    }};
}

/// One second that is similar to speech: a buzz with noise, in syllables.
fn speech() -> Vec<Block> {
    let mut noise = 1_u32;
    let mut samples = (0..RATE).map(|index| {
        let time = index as f32 / RATE as f32;
        noise = noise.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        let hiss = noise as f32 / u32::MAX as f32 - 0.5;
        let buzz = 2.0 * (time * 140.0).fract() - 1.0;
        let syllable = (time * 4.0 * std::f32::consts::PI).sin().max(0.0);
        (0.3 * buzz + 0.1 * hiss) * syllable
    });
    (0..RATE as usize / BLOCK)
        .map(|_| std::array::from_fn(|_| samples.next().unwrap_or(0.0)))
        .collect()
}

struct Numbers {
    load_ms: f64,
    /// Percent of one core at full speed.
    flat: f64,
    /// Percent of the time between two callbacks.
    mean: f64,
    high: f64,
    peak: f64,
    output: Vec<f32>,
}

impl Numbers {
    fn keep_worse(&mut self, other: &Self) {
        self.load_ms = self.load_ms.max(other.load_ms);
        self.flat = self.flat.max(other.flat);
        self.mean = self.mean.max(other.mean);
        self.high = self.high.max(other.high);
        self.peak = self.peak.max(other.peak);
    }

    fn row(&self, engine: &str, expected: &[f32]) -> String {
        let verdict = if difference(expected, &self.output) > 1e-3 {
            "WRONG SOUND"
        } else if self.mean > MEAN_LIMIT || self.high > PEAK_LIMIT {
            "slow"
        } else {
            "ok"
        };
        format!(
            " {engine:<7}{:>7.2}{:>6.2}{:>6.1}{:>6.1}{:>3.0}ms {verdict}",
            self.flat, self.mean, self.high, self.peak, self.load_ms
        )
    }
}

fn measure(load: &Load, input: &[Block]) -> Result<Numbers> {
    let start = Instant::now();
    let mut voices = load()?;
    let load_ms = start.elapsed().as_secs_f64() * 1_000.0;

    // One second at full speed. The output shows whether the engine calculates correctly.
    let mut output = Vec::with_capacity(input.len() * BLOCK);
    let start = Instant::now();
    for block in input {
        for (index, voice) in voices.iter_mut().enumerate() {
            let mut block = *block;
            voice.process(&mut block)?;
            if index == 0 {
                output.extend_from_slice(&block);
            }
        }
    }
    let audio = (input.len() * BLOCK) as f64 / f64::from(RATE);
    let flat = start.elapsed().as_secs_f64() / audio * 100.0;

    let period = Duration::from_secs_f64((BLOCKS * BLOCK) as f64 / f64::from(RATE));
    let mut times = Vec::with_capacity(CALLBACKS);
    let mut blocks = input.iter().cycle();
    let begin = Instant::now();
    for callback in 0..WARM_UP + CALLBACKS {
        let due = begin + period * callback as u32;
        std::thread::sleep(due.saturating_duration_since(Instant::now()));
        let start = Instant::now();
        for block in blocks.by_ref().take(BLOCKS) {
            for voice in &mut voices {
                let mut block = *block;
                voice.process(&mut block)?;
                std::hint::black_box(&block);
            }
        }
        if callback >= WARM_UP {
            times.push(start.elapsed().as_secs_f64() / period.as_secs_f64() * 100.0);
        }
    }
    times.sort_by(f64::total_cmp);
    Ok(Numbers {
        load_ms,
        flat,
        mean: times.iter().sum::<f64>() / times.len() as f64,
        high: times[times.len() * 99 / 100],
        peak: times[times.len() - 1],
        output,
    })
}

/// Largest difference between two engines. The math functions of a platform differ a little.
fn difference(a: &[f32], b: &[f32]) -> f32 {
    a.iter()
        .zip(b)
        .map(|(a, b)| (a - b).abs())
        .fold(0.0, f32::max)
}

/// Run everything on a thread of its own and report line by line.
pub fn run(mut line: impl FnMut(String) + Send + 'static) {
    let work = move || {
        let callback = (BLOCKS * BLOCK) as f64 / f64::from(RATE);
        let priority = thread::become_audio_thread(callback);
        let input = speech();
        line(format!(
            "{VOICES} voices, callback {:.1} ms, {priority}",
            callback * 1_000.0
        ));
        line("Percent of one core:".into());
        for (name, engines) in [
            sample!("ring", Ring),
            sample!("vocoder", Vocoder),
            sample!("spectral", Spectral),
            sample!("weak_signal", WeakSignal),
        ] {
            line(String::new());
            line(format!("{name:<11} full  mean   p99   max load"));
            let mut results: Vec<Result<Numbers>> = Vec::new();
            for round in 0..ROUNDS {
                for (index, (_, load)) in engines.iter().enumerate() {
                    let next = measure(load, &input);
                    if round == 0 {
                        results.push(next);
                    } else if let (Ok(worst), Ok(next)) = (&mut results[index], &next) {
                        worst.keep_worse(next);
                    }
                }
            }
            let expected = match &results[0] {
                Ok(numbers) => numbers.output.clone(),
                Err(_) => Vec::new(),
            };
            for ((engine, _), result) in engines.iter().zip(results) {
                line(match result {
                    Ok(numbers) => numbers.row(engine, &expected),
                    Err(error) => format!(" {engine:<6} failed: {error}"),
                });
            }
        }
        line(String::new());
        line(format!(
            "ok: mean up to {MEAN_LIMIT} %, p99 up to {PEAK_LIMIT} %"
        ));
    };
    std::thread::Builder::new()
        .name("audio".into())
        .stack_size(4 << 20)
        .spawn(work)
        .expect("no thread")
        .join()
        .expect("the test stopped");
}

struct Context(*mut c_void);
// Safety: the caller of `custom_effects_run` accepts calls from another thread.
unsafe impl Send for Context {}

/// For the iOS app. Returns after the last line; `line` is called from another thread.
///
/// # Safety
/// `line` must be callable with `context` until this function returns.
#[no_mangle]
pub unsafe extern "C" fn custom_effects_run(
    line: extern "C" fn(*const c_char, *mut c_void),
    context: *mut c_void,
) {
    let context = Context(context);
    run(move |text| {
        let context = &context;
        let text = CString::new(text).unwrap_or_default();
        line(text.as_ptr(), context.0);
    });
}
