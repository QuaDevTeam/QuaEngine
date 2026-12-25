//! Live audio effects of QuaEngine.
//!
//! A [`Chain`] runs the steps of one effect on one track, and an [`EffectRack`] all effects of
//! a track. Native, Godot and Unity link this crate; Web runs its chains as WASM inside an
//! `AudioWorklet`. It is therefore the only implementation of the steps, and the same effect
//! sounds the same everywhere.
//!
//! Building a chain allocates. Processing does not, and gives the same samples for any
//! block size.

mod oversample;
mod rack;
mod spec;
mod steps;
#[cfg(target_arch = "wasm32")]
mod wasm;

pub use rack::{
    hash_name, Curve, EffectControls, EffectRack, NoCurve, TrackEffect, MAX_TRACK_EFFECTS,
};
pub use spec::{
    noise_color, EffectSpec, Field, ParamSpec, StepKind, StepSpec, Value, MAX_CHANNELS, MAX_PARAMS,
    MAX_STEPS, STEPS,
};

use steps::{db, DelayLine, Segment, Step};

/// Frames between two updates of the parameters.
pub(crate) const TICK: usize = 32;
/// Time in which a changed value or a whole effect fades in, in seconds.
pub const SMOOTHING_SECONDS: f32 = 0.02;

/// A value on its way to a target.
#[derive(Clone, Copy, Debug)]
struct Ramp {
    value: f32,
    target: f32,
    step: f32,
    left: usize,
}

impl Ramp {
    fn new(value: f32) -> Self {
        Self {
            value,
            target: value,
            step: 0.0,
            left: 0,
        }
    }

    fn to(&mut self, target: f32, frames: usize) {
        if target != self.target {
            self.target = target;
            self.left = frames.max(1);
            self.step = (target - self.value) / self.left as f32;
        }
    }

    fn advance(&mut self, frames: usize) -> f32 {
        if frames >= self.left {
            self.left = 0;
            self.value = self.target;
        } else {
            self.left -= frames;
            self.value += self.step * frames as f32;
        }
        self.value
    }
}

struct ChainStep {
    dsp: Step,
    fields: Vec<Value>,
    /// Frequencies move on a logarithmic scale.
    logarithmic: Vec<bool>,
    values: Vec<f32>,
}

pub struct Chain {
    sample_rate: f64,
    channels: usize,
    params: Vec<(ParamSpec, Ramp)>,
    amount: Ramp,
    /// Target and frames for the next tick, because both ramps are read within a tick.
    next_amount: Option<(f32, usize)>,
    /// Blend from the sound without the effect, so that it can join and leave a playing track.
    presence: Ramp,
    leaving: bool,
    input_gain: f32,
    output_gain: f32,
    steps: Vec<ChainStep>,
    clean: DelayLine,
    latency: usize,
    /// Frames of the current tick that are done.
    at: usize,
    raw: Vec<f32>,
    delayed: Vec<f32>,
    wet: Vec<f32>,
}

impl Chain {
    /// Build the effect, or return nothing if the specification or the format is invalid.
    /// `join` fades it in on a track that already plays.
    pub fn new(
        spec: &EffectSpec,
        sample_rate: u32,
        channels: usize,
        seed: u32,
        join: bool,
    ) -> Option<Self> {
        if !spec.is_valid()
            || !(8_000..=384_000).contains(&sample_rate)
            || !(1..=MAX_CHANNELS).contains(&channels)
        {
            return None;
        }
        let rate = f64::from(sample_rate);
        let params: Vec<_> = spec
            .params
            .iter()
            .map(|param| (*param, Ramp::new(param.value)))
            .collect();
        let steps: Vec<_> = spec
            .steps
            .iter()
            .enumerate()
            .map(|(index, step)| {
                let names = STEPS.iter().find(|(_, kind, _)| *kind == step.kind)?.2;
                let logarithmic: Vec<_> = names.iter().map(|f| f.name == "frequency").collect();
                let values: Vec<_> = step
                    .fields
                    .iter()
                    .zip(&logarithmic)
                    .map(|(field, log)| evaluate(*field, *log, &params))
                    .collect();
                Some(ChainStep {
                    dsp: Step::new(
                        step.kind,
                        &values,
                        rate,
                        channels,
                        seed.wrapping_add(index as u32),
                    ),
                    fields: step.fields.clone(),
                    logarithmic,
                    values,
                })
            })
            .collect::<Option<_>>()?;
        let latency = steps.iter().map(|step| step.dsp.latency()).sum();
        let mut presence = Ramp::new(if join { 0.0 } else { 1.0 });
        presence.to(1.0, smoothing(rate));
        Some(Self {
            sample_rate: rate,
            channels,
            params,
            amount: Ramp::new(spec.amount),
            next_amount: None,
            presence,
            leaving: false,
            input_gain: db(spec.input_db),
            output_gain: db(spec.level_db - spec.input_db),
            steps,
            clean: DelayLine::new(channels, latency),
            latency,
            at: 0,
            raw: vec![0.0; channels * TICK],
            delayed: vec![0.0; channels * TICK],
            wet: vec![0.0; channels * TICK],
        })
    }

    /// Move a parameter to a value over a time. Shorter times are smoothed.
    pub fn set_param(&mut self, index: usize, value: f32, seconds: f32) {
        let frames = self.ramp_frames(seconds);
        if let Some((spec, ramp)) = self.params.get_mut(index) {
            if value.is_finite() {
                ramp.to(value.clamp(spec.min, spec.max), frames);
            }
        }
    }

    pub fn set_amount(&mut self, value: f32, seconds: f32) {
        if value.is_finite() {
            self.next_amount = Some((value.clamp(0.0, 1.0), self.ramp_frames(seconds)));
        }
    }

    /// Fade the effect out. The chain can be dropped when [`Chain::has_left`] is true.
    pub fn leave(&mut self) {
        self.leaving = true;
    }

    pub fn has_left(&self) -> bool {
        self.presence.target == 0.0 && self.presence.left == 0
    }

    /// Forget the sound that went through, after a seek.
    pub fn reset(&mut self) {
        for step in &mut self.steps {
            step.dsp.reset();
        }
        self.clean.clear();
    }

    /// Delay of the treated sound in frames. The clean part has the same delay.
    pub fn latency(&self) -> usize {
        self.latency
    }

    /// Frames that can still be heard after the last sample of the source.
    pub fn tail_frames(&self) -> usize {
        self.latency
            + self.steps.iter().map(|step| step.dsp.tail()).sum::<usize>()
            + smoothing(self.sample_rate)
    }

    /// Process one block with a slice per channel. `active` is false once the source has
    /// ended and only the tail is left.
    pub fn process(&mut self, block: &mut [&mut [f32]], active: bool) {
        let frames = block.iter().map(|channel| channel.len()).min().unwrap_or(0);
        if block.len() != self.channels {
            return;
        }
        let mut done = 0;
        while done < frames {
            let count = (TICK - self.at).min(frames - done);
            for (channel, samples) in block.iter().enumerate() {
                self.wet[channel * TICK..][..count].copy_from_slice(&samples[done..done + count]);
            }
            self.run(count, active, |channel, frame, sample| {
                block[channel][done + frame] = sample;
            });
            done += count;
        }
    }

    /// Process one frame with a sample per channel.
    pub fn process_frame(&mut self, frame: &mut [f32], active: bool) {
        if frame.len() != self.channels {
            return;
        }
        for (channel, sample) in frame.iter().enumerate() {
            self.wet[channel * TICK] = *sample;
        }
        self.run(1, active, |channel, _, sample| frame[channel] = sample);
    }

    /// Treat `wet`, which holds up to the rest of the current tick.
    fn run(&mut self, frames: usize, active: bool, mut write: impl FnMut(usize, usize, f32)) {
        if self.at == 0 {
            self.tick();
        }
        // The clean sound goes into the line first, because the steps work in place.
        let (channels, latency) = (self.channels, self.latency);
        let start = self.at;
        let amount = Line::new(&self.amount);
        let presence = Line::new(&self.presence);
        for frame in 0..frames {
            for channel in 0..channels {
                let at = channel * TICK + frame;
                let sample = &mut self.wet[at];
                if !sample.is_finite() {
                    *sample = 0.0;
                }
                self.raw[at] = *sample;
                self.clean.write(channel, *sample);
                self.delayed[at] = self.clean.read(channel, latency);
                *sample *= self.input_gain;
            }
            self.clean.advance();
        }
        let mut segment = Segment {
            samples: &mut self.wet,
            start,
            frames,
            active,
        };
        for step in &mut self.steps {
            step.dsp.run(&mut segment, channels);
        }
        let mut healthy = true;
        for channel in 0..channels {
            for frame in 0..frames {
                let at = channel * TICK + frame;
                let mut wet = self.wet[at] * self.output_gain;
                if !wet.is_finite() {
                    healthy = false;
                    wet = 0.0;
                }
                let clean = self.delayed[at];
                // Written this way, both ends of a blend are exact.
                let blend = |a: f32, b: f32, share: f32| a * (1.0 - share) + b * share;
                let mixed = blend(clean, wet, amount.at(start + frame));
                write(
                    channel,
                    frame,
                    blend(self.raw[at], mixed, presence.at(start + frame)),
                );
            }
        }
        if !healthy {
            self.reset();
        }
        self.at += frames;
        if self.at == TICK {
            self.at = 0;
            self.amount.advance(TICK);
            self.presence.advance(TICK);
        }
    }

    /// Bring every field to its value at the end of the next tick.
    fn tick(&mut self) {
        if let Some((amount, frames)) = self.next_amount.take() {
            self.amount.to(amount, frames);
        }
        if self.leaving {
            self.presence.to(0.0, smoothing(self.sample_rate));
        }
        for (_, ramp) in &mut self.params {
            ramp.advance(TICK);
        }
        for step in &mut self.steps {
            for ((value, field), logarithmic) in step
                .values
                .iter_mut()
                .zip(&step.fields)
                .zip(&step.logarithmic)
            {
                *value = evaluate(*field, *logarithmic, &self.params);
            }
            step.dsp.set(&step.values, self.sample_rate);
        }
    }

    fn ramp_frames(&self, seconds: f32) -> usize {
        ((f64::from(seconds.max(0.0)) * self.sample_rate) as usize).max(smoothing(self.sample_rate))
    }
}

/// The part of a ramp that belongs to the current tick.
struct Line {
    from: f32,
    step: f32,
    left: usize,
    target: f32,
}

impl Line {
    fn new(ramp: &Ramp) -> Self {
        Self {
            from: ramp.value,
            step: ramp.step,
            left: ramp.left,
            target: ramp.target,
        }
    }

    #[inline(always)]
    fn at(&self, frame: usize) -> f32 {
        if frame + 1 >= self.left {
            self.target
        } else {
            self.from + self.step * (frame + 1) as f32
        }
    }
}

fn smoothing(sample_rate: f64) -> usize {
    (f64::from(SMOOTHING_SECONDS) * sample_rate) as usize
}

fn evaluate(value: Value, logarithmic: bool, params: &[(ParamSpec, Ramp)]) -> f32 {
    match value {
        Value::Fixed(value) => value,
        Value::Param { index, from, to } => {
            let (spec, ramp) = &params[index];
            let position = (ramp.value - spec.min) / (spec.max - spec.min);
            if logarithmic {
                from * (to / from).powf(position)
            } else {
                from + (to - from) * position
            }
        }
    }
}
