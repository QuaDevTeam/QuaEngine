//! Transient DSP only: controls are engine projections, history belongs to the decoder.
use super::effects::{EffectControls, EffectRack};
use quajs_audio_hrtf::{
    DistanceModel, HrtfProcessor, ListenerParams, PanningModel, RoomParams, SpatialParams,
};
use quajs_wgpu_renderer::projection::audio::{
    AudioAutomationCurveProjection, AudioEqBandProjection, AudioListenerProjection,
    AudioProcessingStageProjection, AudioSpatialProjection,
};
use quajs_wgpu_renderer::projection::audio_processing::eq_property;
use quajs_wgpu_renderer::projection_runtime::ease_progress;
use rodio::{ChannelCount, SampleRate, Source};
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

#[derive(Clone)]
pub(super) struct StageControl {
    projection: AudioProcessingStageProjection,
    started: Instant,
}

#[derive(Clone, Default)]
pub(super) struct SpatialControl {
    spatial: Option<AudioSpatialProjection>,
    listener: Option<AudioListenerProjection>,
}

#[derive(Clone, Default)]
pub(super) struct ProcessingControls {
    stages: Arc<Mutex<BTreeMap<String, StageControl>>>,
    spatial: Arc<Mutex<BTreeMap<String, SpatialControl>>>,
}
impl ProcessingControls {
    pub fn update(&self, stages: &[AudioProcessingStageProjection]) {
        let mut controls = self.stages.lock().unwrap_or_else(|e| e.into_inner());
        for projection in stages {
            let started = controls
                .get(&projection.id)
                .filter(|old| old.projection.automation == projection.automation)
                .map(|old| old.started)
                .unwrap_or_else(Instant::now);
            controls.insert(
                projection.id.clone(),
                StageControl {
                    projection: projection.clone(),
                    started,
                },
            );
        }
    }
    pub fn update_spatial(
        &self,
        track_id: &str,
        spatial: Option<&AudioSpatialProjection>,
        listener: Option<&AudioListenerProjection>,
    ) {
        let mut guard = self.spatial.lock().unwrap_or_else(|e| e.into_inner());
        guard.insert(
            track_id.to_string(),
            SpatialControl {
                spatial: spatial.cloned(),
                listener: listener.cloned(),
            },
        );
    }
    pub fn retain(&self, ids: &[String]) {
        self.stages
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .retain(|id, _| ids.contains(id));
    }
    pub fn retain_tracks(&self, track_ids: &[String]) {
        self.spatial
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .retain(|id, _| track_ids.contains(id));
    }
}

fn to_hrtf_spatial(spatial: Option<&AudioSpatialProjection>) -> SpatialParams {
    let Some(s) = spatial else {
        return SpatialParams::default();
    };
    SpatialParams {
        enabled: s.enabled,
        panning_model: if s.panning_model == "equalpower" {
            PanningModel::EqualPower
        } else {
            PanningModel::Hrtf
        },
        distance_model: match s.distance_model.as_str() {
            "linear" => DistanceModel::Linear,
            "exponential" => DistanceModel::Exponential,
            _ => DistanceModel::Inverse,
        },
        position: [s.x, s.y, s.z],
        orientation: [s.orientation_x, s.orientation_y, s.orientation_z],
        ref_distance: s.ref_distance,
        max_distance: s.max_distance,
        rolloff_factor: s.rolloff_factor,
        cone_inner_angle: s.cone_inner_angle,
        cone_outer_angle: s.cone_outer_angle,
        cone_outer_gain: s.cone_outer_gain,
        baked_binaural: s.baked_binaural,
        room: s.room.as_ref().map(|room| {
            RoomParams::new(
                room.size_meters,
                room.decay_ms / 1000.0,
                room.damping,
                room.level,
            )
        }),
    }
}

fn to_hrtf_listener(listener: Option<&AudioListenerProjection>) -> ListenerParams {
    let Some(l) = listener else {
        return ListenerParams::default();
    };
    ListenerParams {
        position: [l.position_x, l.position_y, l.position_z],
        forward: [l.forward_x, l.forward_y, l.forward_z],
        up: [l.up_x, l.up_y, l.up_z],
    }
}

#[derive(Clone, Copy, Debug)]
pub(super) struct Biquad {
    b: [f64; 3],
    a: [f64; 2],
}
impl Biquad {
    pub fn new(band: &AudioEqBandProjection, sample_rate: f64) -> Self {
        let frequency = (band.frequency * 2.0_f64.powf(band.detune.unwrap_or(0.0) / 1200.0))
            .clamp(0.0001, sample_rate * 0.499999);
        let w = std::f64::consts::TAU * frequency / sample_rate;
        let (s, c) = w.sin_cos();
        let kind = band.band_type.as_deref().unwrap_or("peaking");
        // WebAudio low/highpass Q is dB; other resonant filters use linear Q.
        let q = band.q.unwrap_or(1.0);
        let alpha = s
            / (2.0
                * if matches!(kind, "lowpass" | "highpass") {
                    10.0_f64.powf(q / 20.0)
                } else {
                    q.max(0.0001)
                });
        let gain = 10.0_f64.powf(band.gain_db.unwrap_or(0.0) / 40.0);
        let shelf_alpha = s / 2.0 * 2.0_f64.sqrt();
        let t = 2.0 * gain.sqrt() * shelf_alpha;
        let (b, a) = match kind {
            "lowpass" => (
                [(1.0 - c) / 2.0, 1.0 - c, (1.0 - c) / 2.0],
                [1.0 + alpha, -2.0 * c, 1.0 - alpha],
            ),
            "highpass" => (
                [(1.0 + c) / 2.0, -(1.0 + c), (1.0 + c) / 2.0],
                [1.0 + alpha, -2.0 * c, 1.0 - alpha],
            ),
            "bandpass" => ([alpha, 0.0, -alpha], [1.0 + alpha, -2.0 * c, 1.0 - alpha]),
            "notch" => ([1.0, -2.0 * c, 1.0], [1.0 + alpha, -2.0 * c, 1.0 - alpha]),
            "allpass" => (
                [1.0 - alpha, -2.0 * c, 1.0 + alpha],
                [1.0 + alpha, -2.0 * c, 1.0 - alpha],
            ),
            "lowshelf" => (
                [
                    gain * ((gain + 1.0) - (gain - 1.0) * c + t),
                    2.0 * gain * ((gain - 1.0) - (gain + 1.0) * c),
                    gain * ((gain + 1.0) - (gain - 1.0) * c - t),
                ],
                [
                    (gain + 1.0) + (gain - 1.0) * c + t,
                    -2.0 * ((gain - 1.0) + (gain + 1.0) * c),
                    (gain + 1.0) + (gain - 1.0) * c - t,
                ],
            ),
            "highshelf" => (
                [
                    gain * ((gain + 1.0) + (gain - 1.0) * c + t),
                    -2.0 * gain * ((gain - 1.0) + (gain + 1.0) * c),
                    gain * ((gain + 1.0) + (gain - 1.0) * c - t),
                ],
                [
                    (gain + 1.0) - (gain - 1.0) * c + t,
                    2.0 * ((gain - 1.0) - (gain + 1.0) * c),
                    (gain + 1.0) - (gain - 1.0) * c - t,
                ],
            ),
            _ => (
                [1.0 + alpha * gain, -2.0 * c, 1.0 - alpha * gain],
                [1.0 + alpha / gain, -2.0 * c, 1.0 - alpha / gain],
            ),
        };
        Self {
            b: b.map(|v| v / a[0]),
            a: [a[1] / a[0], a[2] / a[0]],
        }
    }
    pub fn sample(&self, x: f64, history: &mut [f64; 2]) -> f64 {
        let y = self.b[0] * x + history[0];
        history[0] = self.b[1] * x - self.a[0] * y + history[1];
        history[1] = self.b[2] * x - self.a[1] * y;
        y
    }
}

pub(super) fn curve_value(
    curve: &AudioAutomationCurveProjection,
    elapsed: f64,
    gain: bool,
) -> Option<f64> {
    let points = &curve.points;
    let first = points.first()?;
    let duration = curve.duration.unwrap_or(points.last()?.at);
    let time = if curve.looped && duration > 0.0 {
        elapsed.rem_euclid(duration)
    } else {
        elapsed
    };
    let convert = |v: f64| if gain { 10.0_f64.powf(v / 20.0) } else { v };
    if time < first.at {
        return None;
    }
    for pair in points.windows(2) {
        if time < pair[1].at {
            let p = ease_progress(
                (time - pair[0].at) / (pair[1].at - pair[0].at),
                pair[1].easing.as_deref(),
            );
            let a = convert(pair[0].value);
            return Some(a + (convert(pair[1].value) - a) * p);
        }
    }
    Some(convert(points.last()?.value))
}

struct StageDsp {
    id: String,
    gain: f64,
    filters: Vec<Biquad>,
    history: Vec<Vec<[f64; 2]>>,
}

impl StageDsp {
    fn filter(&mut self, mut sample: f64, channel: usize) -> f64 {
        for (filter, history) in self.filters.iter().zip(&mut self.history) {
            sample = filter.sample(sample, &mut history[channel]);
        }
        sample
    }
}

/// Shared with the backend, so that a track ends for the engine with its last sample
/// while its echoes and its room still ring.
#[derive(Clone, Default)]
pub(super) struct TrackTail {
    cut: Arc<AtomicBool>,
    ringing: Arc<AtomicBool>,
}

impl TrackTail {
    /// Drop the rest of the source and only let the echoes ring out.
    pub fn cut(&self) {
        self.cut.store(true, Ordering::Relaxed);
    }

    /// The source has played to its end or was cut.
    pub fn is_ringing(&self) -> bool {
        self.ringing.load(Ordering::Relaxed)
    }
}

pub(super) struct ProcessedSource<S> {
    source: S,
    controls: ProcessingControls,
    spatial_track_id: Option<String>,
    hrtf: HrtfProcessor,
    tail: TrackTail,
    /// Frames that effects and then the room may still ring, once the source is over.
    tail_frames: Option<(usize, usize)>,
    /// The track, its bus and the master. Effects run between the EQ and the gain of the
    /// track, so that a fade also takes their noise along.
    stages: Vec<StageDsp>,
    effects: EffectRack,
    channel: usize,
    frames: usize,
    input_channels: usize,
    output_channels: usize,
    pending_right: Option<rodio::Sample>,
    sample_rate: f64,
}
impl<S: Source> ProcessedSource<S> {
    #[allow(dead_code)]
    pub fn new(
        source: S,
        stages: &[AudioProcessingStageProjection],
        controls: ProcessingControls,
    ) -> Self {
        let input_channels = source.channels().get() as usize;
        let sample_rate = source.sample_rate().get() as f64;
        Self {
            source,
            controls,
            spatial_track_id: None,
            hrtf: HrtfProcessor::new(sample_rate.round() as u32),
            tail: TrackTail::default(),
            tail_frames: None,
            effects: EffectRack::new(EffectControls::default()),
            stages: stages
                .iter()
                .map(|s| StageDsp {
                    id: s.id.clone(),
                    gain: 1.0,
                    filters: Vec::new(),
                    history: Vec::new(),
                })
                .collect(),
            input_channels,
            output_channels: input_channels,
            pending_right: None,
            sample_rate,
            channel: 0,
            frames: 0,
        }
    }

    pub fn new_for_track(
        source: S,
        track_id: &str,
        stages: &[AudioProcessingStageProjection],
        controls: ProcessingControls,
        tail: TrackTail,
        effects: EffectControls,
    ) -> Self {
        let input_channels = source.channels().get() as usize;
        // Mono and stereo tracks always emit stereo when tracked so HRTF can engage/move live without restarting.
        let output_channels = if input_channels <= 2 {
            2
        } else {
            input_channels
        };
        let sample_rate = source.sample_rate().get() as f64;
        if input_channels <= 2 {
            effects.set_format(sample_rate, input_channels);
        }
        let mut instance = Self {
            source,
            controls,
            spatial_track_id: Some(track_id.to_string()),
            hrtf: HrtfProcessor::new(sample_rate.round() as u32),
            tail,
            tail_frames: None,
            effects: EffectRack::new(effects),
            stages: stages
                .iter()
                .map(|s| StageDsp {
                    id: s.id.clone(),
                    gain: 1.0,
                    filters: Vec::new(),
                    history: Vec::new(),
                })
                .collect(),
            input_channels,
            output_channels,
            pending_right: None,
            sample_rate,
            channel: 0,
            frames: 0,
        };
        instance.refresh();
        instance
    }

    /// Next stereo frame after the source, until nothing is left to hear.
    fn next_tail_frame(&mut self) -> Option<[f32; 2]> {
        let (effects, room) = self.tail_frames.unwrap_or_else(|| {
            self.tail.ringing.store(true, Ordering::Relaxed);
            (self.effects.tail_frames(), self.hrtf.tail_frames())
        });
        if effects > 0 {
            self.tail_frames = Some((effects - 1, room));
            let [left, right] = self.process_track_frame([0.0; 2], false);
            return Some(self.hrtf.process_frame(left, right));
        }
        if room == 0 || self.hrtf.tail_is_silent() {
            self.tail_frames = Some((0, 0));
            return None;
        }
        self.tail_frames = Some((0, room - 1));
        Some(self.hrtf.process_frame(0.0, 0.0))
    }

    fn refresh(&mut self) {
        if let Ok(controls) = self.controls.stages.try_lock() {
            for stage in &mut self.stages {
                let Some(control) = controls.get(&stage.id) else {
                    continue;
                };
                let projection = &control.projection;
                let time = control.started.elapsed().as_secs_f64() * 1000.0;
                stage.gain = 10.0_f64.powf(projection.gain_db / 20.0);
                let mut bands = projection.eq.clone();
                for automation in &projection.automation {
                    if let Some(value) = curve_value(
                        &automation.curve,
                        time,
                        automation.property_path == "gainDb",
                    ) {
                        if automation.property_path == "gainDb" {
                            stage.gain = value;
                        } else if let Some((i, property)) = eq_property(&automation.property_path) {
                            if let Some(band) = bands.get_mut(i) {
                                match property {
                                    "gainDb" => band.gain_db = Some(value),
                                    "frequency" => band.frequency = value,
                                    "q" => band.q = Some(value),
                                    "detune" => band.detune = Some(value),
                                    _ => {}
                                }
                            }
                        }
                    }
                }
                stage.filters = bands
                    .iter()
                    .map(|band| Biquad::new(band, self.sample_rate))
                    .collect();
                stage
                    .history
                    .resize_with(stage.filters.len(), || vec![[0.0; 2]; self.input_channels]);
            }
        }
        if let Some(track_id) = &self.spatial_track_id {
            if let Ok(spatial_map) = self.controls.spatial.try_lock() {
                if let Some(ctrl) = spatial_map.get(track_id) {
                    self.hrtf.update(
                        to_hrtf_spatial(ctrl.spatial.as_ref()),
                        to_hrtf_listener(ctrl.listener.as_ref()),
                    );
                }
            }
        }
    }

    #[inline]
    fn process_eq_sample(&mut self, mut sample: f64, channel_idx: usize) -> f64 {
        for stage in &mut self.stages {
            sample = stage.filter(sample * stage.gain, channel_idx);
        }
        finite(sample)
    }

    /// One frame of a mono or stereo track before its placement.
    fn process_track_frame(&mut self, mut frame: [f64; 2], active: bool) -> [f32; 2] {
        let channels = self.input_channels.min(2);
        let first = self.stages.len().min(1);
        let (track, buses) = self.stages.split_at_mut(first);
        for stage in track.iter_mut() {
            for (channel, sample) in frame[..channels].iter_mut().enumerate() {
                *sample = stage.filter(*sample, channel);
            }
        }
        let gain = track.first().map_or(1.0, |stage| stage.gain);
        if !self.effects.is_empty() {
            let mut treated = frame.map(|sample| sample as f32);
            self.effects.process(&mut treated[..channels], active);
            frame = treated.map(f64::from);
        }
        for (channel, sample) in frame[..channels].iter_mut().enumerate() {
            *sample *= gain;
            for stage in buses.iter_mut() {
                *sample = stage.filter(*sample * stage.gain, channel);
            }
        }
        if channels == 1 {
            frame[1] = frame[0];
        }
        frame.map(|sample| finite(sample) as f32)
    }
}

fn finite(sample: f64) -> f64 {
    if sample.is_finite() {
        sample
    } else {
        0.0
    }
}
impl<S: Source> Iterator for ProcessedSource<S> {
    type Item = rodio::Sample;
    fn next(&mut self) -> Option<Self::Item> {
        if self.spatial_track_id.is_some() && self.output_channels == 2 && self.input_channels <= 2
        {
            if let Some(right) = self.pending_right.take() {
                self.frames += 1;
                return Some(right);
            }
            let raw_l = if self.tail_frames.is_some() || self.tail.cut.load(Ordering::Relaxed) {
                None
            } else {
                if self.frames % 64 == 0 {
                    self.refresh();
                    self.effects.refresh();
                }
                self.source.next()
            };
            let Some(raw_l) = raw_l else {
                let [out_l, out_r] = self.next_tail_frame()?;
                self.pending_right = Some(out_r);
                return Some(out_l);
            };
            let raw_l = f64::from(raw_l);
            let raw_r = if self.input_channels == 2 {
                self.source.next().unwrap_or(0.0) as f64
            } else {
                raw_l
            };
            let [left, right] = self.process_track_frame([raw_l, raw_r], true);
            let [out_l, out_r] = self.hrtf.process_frame(left, right);
            self.pending_right = Some(out_r);
            return Some(out_l);
        }

        if self.channel == 0 && self.frames % 64 == 0 {
            self.refresh();
        }
        let raw = self.source.next()? as f64;
        let sample = self.process_eq_sample(raw, self.channel);
        self.channel += 1;
        if self.channel == self.input_channels {
            self.channel = 0;
            self.frames += 1;
        }
        Some(sample as rodio::Sample)
    }
    fn size_hint(&self) -> (usize, Option<usize>) {
        // A track may be cut at any moment, and its room may outlast the source.
        if self.spatial_track_id.is_some() {
            (0, None)
        } else {
            self.source.size_hint()
        }
    }
}
impl<S: Source> Source for ProcessedSource<S> {
    fn current_span_len(&self) -> Option<usize> {
        // The output format of a track never changes, and an exhausted source would
        // report an empty span here and cut the room off.
        if self.spatial_track_id.is_some() {
            None
        } else {
            self.source.current_span_len()
        }
    }
    fn channels(&self) -> ChannelCount {
        ChannelCount::new(self.output_channels as u16).unwrap_or_else(|| self.source.channels())
    }
    fn sample_rate(&self) -> SampleRate {
        self.source.sample_rate()
    }
    fn total_duration(&self) -> Option<Duration> {
        self.source.total_duration()
    }
    fn try_seek(&mut self, pos: Duration) -> Result<(), rodio::source::SeekError> {
        self.source.try_seek(pos)?;
        self.pending_right = None;
        self.channel = 0;
        self.tail_frames = None;
        self.tail.ringing.store(false, Ordering::Relaxed);
        self.hrtf.reset();
        self.effects.reset();
        for stage in &mut self.stages {
            for channel in stage.history.iter_mut().flatten() {
                *channel = [0.0; 2];
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests;
