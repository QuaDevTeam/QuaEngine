//! The effects of one track while it plays. The host changes them through [`EffectControls`];
//! the audio thread only runs them in an [`EffectRack`], so that it never allocates or waits.
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Instant;

use crate::{Chain, EffectSpec};

pub const MAX_TRACK_EFFECTS: usize = 4;

/// The course of a value over time, for hosts that do not calculate it themselves.
pub trait Curve: PartialEq + Send {
    fn value(&self, elapsed_ms: f64) -> Option<f32>;
}

/// For hosts that send every value of a course.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum NoCurve {}

impl Curve for NoCurve {
    fn value(&self, _: f64) -> Option<f32> {
        match *self {}
    }
}

/// An effect as a track wants it.
#[derive(Clone, Debug, PartialEq)]
pub struct TrackEffect<C = NoCurve> {
    /// [`hash_name`] of the effect, because two effects may have the same steps.
    pub name: u32,
    pub spec: EffectSpec,
    /// How long a playing track takes to reach the values.
    pub seconds: f32,
    /// Index of the parameter, or nothing for the amount.
    pub curves: Vec<(Option<usize>, C)>,
}

impl TrackEffect {
    /// Read `trackSeed, count, (name, seconds, effect)*` as `packAudioLiveEffects` of
    /// `@quajs/audio-effects` writes it.
    pub fn from_packed(numbers: &[f64]) -> Option<(u32, Vec<Self>)> {
        let mut numbers = numbers.iter().copied();
        let seed = numbers.next()? as u32;
        let count = numbers.next()? as usize;
        if count > MAX_TRACK_EFFECTS {
            return None;
        }
        let effects = (0..count)
            .map(|_| {
                let (name, seconds) = (numbers.next()? as u32, numbers.next()? as f32);
                let spec = EffectSpec::read(&mut numbers)?;
                (seconds >= 0.0 && spec.is_valid()).then_some(Self {
                    name,
                    spec,
                    seconds,
                    curves: Vec::new(),
                })
            })
            .collect::<Option<_>>()?;
        numbers.next().is_none().then_some((seed, effects))
    }
}

impl<C> TrackEffect<C> {
    fn value(&self, param: Option<usize>) -> f32 {
        param.map_or(self.spec.amount, |index| self.spec.params[index].value)
    }

    fn has_curve(&self, param: Option<usize>) -> bool {
        self.curves.iter().any(|(index, _)| *index == param)
    }

    /// Whether the same processor can run both.
    fn has_same_structure(&self, other: &Self) -> bool {
        self.name == other.name && self.spec.has_same_structure(&other.spec)
    }
}

/// Start of the noise and the gaps of a track. Web hashes UTF-16 units as well.
pub fn hash_name(name: &str) -> u32 {
    name.encode_utf16().fold(0x811C_9DC5, |hash: u32, unit| {
        (hash ^ u32::from(unit)).wrapping_mul(0x0100_0193)
    })
}

/// Shared by the host and the audio thread, which never waits for it.
pub struct EffectControls<C = NoCurve>(Arc<Mutex<Shared<C>>>);

struct Shared<C> {
    /// Sample rate and channels of the source. Without them, the track stays clean.
    format: Option<(f64, usize)>,
    /// When the audio thread took the first frame.
    started: Option<Instant>,
    /// In the order in which they run, including those on their way out.
    slots: Vec<Slot<C>>,
    incoming: Vec<Incoming>,
    /// Processors that come back to be dropped outside the audio thread.
    finished: Vec<Chain>,
    next_id: u32,
}

struct Slot<C> {
    id: u32,
    effect: TrackEffect<C>,
    speed: f32,
    end: End,
    /// When each curve of the effect began.
    since: Vec<Instant>,
    /// Parameter, value and time in seconds, for the audio thread to pass on.
    changes: Vec<(Option<usize>, f32, f32)>,
}

#[derive(Clone, Copy, PartialEq)]
enum End {
    None,
    /// Fade out first.
    Leave,
    Drop,
    /// The audio thread has given the processor back.
    Done,
}

struct Incoming {
    id: u32,
    after: Option<u32>,
    chain: Chain,
}

impl<C> Clone for EffectControls<C> {
    fn clone(&self) -> Self {
        Self(self.0.clone())
    }
}

impl<C> Default for EffectControls<C> {
    fn default() -> Self {
        Self(Arc::new(Mutex::new(Shared {
            format: None,
            started: None,
            slots: Vec::new(),
            incoming: Vec::new(),
            finished: Vec::new(),
            next_id: 0,
        })))
    }
}

impl<C: Curve> EffectControls<C> {
    fn lock(&self) -> MutexGuard<'_, Shared<C>> {
        self.0.lock().unwrap_or_else(|error| error.into_inner())
    }

    pub fn set_format(&self, sample_rate: f64, channels: usize) {
        self.lock().format = Some((sample_rate, channels));
    }

    /// Bring the effects to the state of the track. A track that plays already fades new
    /// effects in and old ones out. `speed` is how much faster the result is played later.
    pub fn sync(&self, track_seed: u32, effects: Vec<TrackEffect<C>>, speed: f32) {
        let mut shared = self.lock();
        let finished = std::mem::take(&mut shared.finished);
        let playing = shared.started.is_some();
        let Some((sample_rate, channels)) = shared.format else {
            return;
        };
        let mut previous: Vec<_> = std::mem::take(&mut shared.slots)
            .into_iter()
            .filter(|slot| slot.end != End::Done)
            .map(Some)
            .collect();
        let mut slots: Vec<Slot<C>> = Vec::new();
        for effect in effects {
            let known = previous.iter_mut().find(|slot| {
                slot.as_ref().is_some_and(|slot| {
                    slot.end == End::None
                        && slot.speed == speed
                        && slot.effect.has_same_structure(&effect)
                })
            });
            if let Some(mut slot) = known.and_then(Option::take) {
                slot.update(effect, playing);
                slots.push(slot);
                continue;
            }
            // A processor counts in the time in which its result is played.
            let rate = (sample_rate * f64::from(speed)).round() as u32;
            let mut slot = Slot::new(shared.next_id, effect, speed);
            let spec = slot.first_spec(playing);
            let Some(chain) = Chain::new(&spec, rate, channels, track_seed, playing) else {
                continue;
            };
            shared.next_id += 1;
            shared.incoming.push(Incoming {
                id: slot.id,
                after: slots.last().map(|slot| slot.id),
                chain,
            });
            slots.push(slot);
        }
        for (index, slot) in previous.into_iter().enumerate() {
            if let Some(mut slot) = slot {
                slot.end = if playing { End::Leave } else { End::Drop };
                slots.insert(index.min(slots.len()), slot);
            }
        }
        // The audio thread moves processors into this list.
        shared.finished.reserve(slots.len());
        shared.slots = slots;
        drop(shared);
        drop(finished);
    }
}

impl<C: Curve> Slot<C> {
    fn new(id: u32, effect: TrackEffect<C>, speed: f32) -> Self {
        Self {
            id,
            since: vec![Instant::now(); effect.curves.len()],
            effect,
            speed,
            end: End::None,
            changes: Vec::new(),
        }
    }

    /// On a playing track, an effect with a duration comes in from the clean sound.
    fn first_spec(&mut self, playing: bool) -> EffectSpec {
        let mut spec = self.effect.spec.clone();
        if playing && self.effect.seconds > 0.0 {
            self.changes.push((None, spec.amount, self.effect.seconds));
            spec.amount = 0.0;
        }
        spec
    }

    fn update(&mut self, effect: TrackEffect<C>, playing: bool) {
        let previous = std::mem::replace(&mut self.effect, effect);
        let effect = &self.effect;
        let seconds = if playing { effect.seconds } else { 0.0 };
        for param in (0..effect.spec.params.len()).map(Some).chain([None]) {
            let value = effect.value(param);
            let changed = previous.value(param) != value || previous.has_curve(param);
            if changed && !effect.has_curve(param) {
                self.changes.push((param, value, seconds));
            }
        }
        // Curves that stay the same go on; others begin now.
        let now = Instant::now();
        self.since = effect
            .curves
            .iter()
            .map(|curve| {
                previous
                    .curves
                    .iter()
                    .position(|old| old == curve)
                    .filter(|_| previous.value(curve.0) == effect.value(curve.0))
                    .map_or(now, |index| self.since[index])
            })
            .collect();
    }
}

struct Running {
    id: u32,
    chain: Chain,
}

/// The side of the audio thread.
pub struct EffectRack<C = NoCurve> {
    controls: EffectControls<C>,
    running: Vec<Running>,
    started: bool,
}

impl<C: Curve> EffectRack<C> {
    pub fn new(controls: EffectControls<C>) -> Self {
        Self {
            controls,
            running: Vec::with_capacity(16),
            started: false,
        }
    }

    pub fn is_empty(&self) -> bool {
        self.running.is_empty()
    }

    /// Take over what changed. Called between two frames of the source.
    pub fn refresh(&mut self) {
        let Ok(mut shared) = self.controls.0.try_lock() else {
            return;
        };
        let shared = &mut *shared;
        for Incoming { id, after, chain } in shared.incoming.drain(..) {
            let at = self
                .running
                .iter()
                .position(|running| Some(running.id) == after)
                .map_or(0, |index| index + 1);
            self.running.insert(at, Running { id, chain });
        }
        if !self.started {
            self.started = true;
            shared.started = Some(Instant::now());
        }
        for slot in &mut shared.slots {
            let Some(index) = self.running.iter().position(|item| item.id == slot.id) else {
                continue;
            };
            let chain = &mut self.running[index].chain;
            if slot.end == End::Leave {
                chain.leave();
            }
            if slot.end == End::Drop || (slot.end == End::Leave && chain.has_left()) {
                slot.end = End::Done;
                shared.finished.push(self.running.remove(index).chain);
                continue;
            }
            for (param, value, seconds) in slot.changes.drain(..) {
                set(chain, param, value, seconds);
            }
            let Some(started) = shared.started else {
                continue;
            };
            for ((param, curve), since) in slot.effect.curves.iter().zip(&slot.since) {
                let elapsed = (*since).max(started).elapsed().as_secs_f64() * 1000.0;
                if let Some(value) = curve.value(elapsed) {
                    set(chain, *param, value, 0.0);
                }
            }
        }
    }

    /// Treat one frame. `active` is false once the source is over.
    pub fn process(&mut self, frame: &mut [f32], active: bool) {
        for running in &mut self.running {
            running.chain.process_frame(frame, active);
        }
    }

    /// Frames until the last echo is gone. Each effect also passes on those before it.
    pub fn tail_frames(&self) -> usize {
        self.running
            .iter()
            .map(|running| running.chain.tail_frames())
            .sum()
    }

    pub fn reset(&mut self) {
        for running in &mut self.running {
            running.chain.reset();
        }
    }
}

fn set(chain: &mut Chain, param: Option<usize>, value: f32, seconds: f32) {
    match param {
        Some(index) => chain.set_param(index, value, seconds),
        None => chain.set_amount(value, seconds),
    }
}
