//! Three sample effects with the contract of the design: a module exports its memory and
//! `init`, `process`, `reset` and `latency`, and imports nothing.
//!
//! They are written plainly, without SIMD or other tuning, because that is what most games
//! would bring.

mod ring;
mod spectral;
mod vocoder;

pub use ring::Ring;
pub use spectral::Spectral;
pub use vocoder::Vocoder;

/// Frames of one call. The channels lie one after the other, `BLOCK` samples each.
pub const BLOCK: usize = 128;

pub trait Effect {
    fn new(sample_rate: f32, channels: usize) -> Self;
    fn process(&mut self, block: &mut [f32], frames: usize);
    fn reset(&mut self);
    fn latency(&self) -> usize {
        0
    }
}

/// The exports of a module. `init` returns the address of the block.
#[macro_export]
macro_rules! export {
    ($effect:ty) => {
        #[cfg(target_arch = "wasm32")]
        mod exports {
            use custom_effect_modules::{Effect, BLOCK};
            static mut STATE: Option<($effect, Vec<f32>)> = None;

            #[allow(static_mut_refs)]
            fn state() -> &'static mut ($effect, Vec<f32>) {
                unsafe { STATE.as_mut().unwrap() }
            }
            #[no_mangle]
            extern "C" fn init(sample_rate: u32, channels: u32) -> *mut f32 {
                let effect = <$effect>::new(sample_rate as f32, channels as usize);
                unsafe { STATE = Some((effect, vec![0.0; BLOCK * channels as usize])) };
                state().1.as_mut_ptr()
            }
            #[no_mangle]
            extern "C" fn process(frames: u32) {
                let (effect, block) = state();
                effect.process(block, frames as usize);
            }
            #[no_mangle]
            extern "C" fn reset() {
                state().0.reset();
            }
            #[no_mangle]
            extern "C" fn latency() -> u32 {
                state().0.latency() as u32
            }
        }
    };
}
