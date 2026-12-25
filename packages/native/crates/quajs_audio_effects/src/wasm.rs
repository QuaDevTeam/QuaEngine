//! Plain exports for `@quajs/audio-effects/processor`. Nothing is imported, so the module
//! has no access to anything but its own memory.

use crate::{Chain, EffectSpec};

/// Largest block of one call.
const BLOCK: usize = 128;

pub struct Handle {
    chain: Chain,
    channels: usize,
    block: Vec<f32>,
}

/// Room for `length` numbers, used to pass a specification.
#[no_mangle]
pub extern "C" fn qfx_alloc(length: usize) -> *mut f32 {
    Box::into_raw(vec![0.0_f32; length].into_boxed_slice()).cast()
}

/// # Safety
/// `pointer` and `length` must come from [`qfx_alloc`].
#[no_mangle]
pub unsafe extern "C" fn qfx_free(pointer: *mut f32, length: usize) {
    drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(
        pointer, length,
    )));
}

/// Read the numbers of [`EffectSpec::read`]. Returns null for an invalid effect.
///
/// # Safety
/// `spec` must point to `length` numbers.
#[no_mangle]
pub unsafe extern "C" fn qfx_create(
    spec: *const f32,
    length: usize,
    sample_rate: u32,
    channels: usize,
    seed: u32,
    join: u32,
) -> *mut Handle {
    let numbers = std::slice::from_raw_parts(spec, length);
    EffectSpec::read(&mut numbers.iter().map(|number| f64::from(*number)))
        .and_then(|spec| Chain::new(&spec, sample_rate, channels, seed, join != 0))
        .map_or(std::ptr::null_mut(), |chain| {
            Box::into_raw(Box::new(Handle {
                chain,
                channels,
                block: vec![0.0; channels * BLOCK],
            }))
        })
}

/// # Safety
/// `handle` must come from [`qfx_create`] and must not be used again.
#[no_mangle]
pub unsafe extern "C" fn qfx_destroy(handle: *mut Handle) {
    drop(Box::from_raw(handle));
}

/// Samples of the channels, `BLOCK` numbers each.
#[no_mangle]
pub extern "C" fn qfx_block(handle: &mut Handle) -> *mut f32 {
    handle.block.as_mut_ptr()
}

#[no_mangle]
pub extern "C" fn qfx_process(handle: &mut Handle, frames: usize, active: u32) {
    let mut channels: [&mut [f32]; crate::MAX_CHANNELS] = Default::default();
    for (channel, samples) in channels.iter_mut().zip(handle.block.chunks_mut(BLOCK)) {
        *channel = &mut samples[..frames.min(BLOCK)];
    }
    handle
        .chain
        .process(&mut channels[..handle.channels], active != 0);
}

/// The index -1 is `amount`.
#[no_mangle]
pub extern "C" fn qfx_set(handle: &mut Handle, index: i32, value: f32, seconds: f32) {
    match usize::try_from(index) {
        Ok(index) => handle.chain.set_param(index, value, seconds),
        Err(_) => handle.chain.set_amount(value, seconds),
    }
}

#[no_mangle]
pub extern "C" fn qfx_leave(handle: &mut Handle) {
    handle.chain.leave();
}

#[no_mangle]
pub extern "C" fn qfx_has_left(handle: &Handle) -> u32 {
    handle.chain.has_left().into()
}

#[no_mangle]
pub extern "C" fn qfx_reset(handle: &mut Handle) {
    handle.chain.reset();
}

#[no_mangle]
pub extern "C" fn qfx_latency(handle: &Handle) -> usize {
    handle.chain.latency()
}

#[no_mangle]
pub extern "C" fn qfx_tail(handle: &Handle) -> usize {
    handle.chain.tail_frames()
}
