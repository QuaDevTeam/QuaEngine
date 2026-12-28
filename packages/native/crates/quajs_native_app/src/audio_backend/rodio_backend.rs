use std::collections::{BTreeMap, VecDeque};
use std::fmt::{Debug, Formatter};
use std::io::Cursor;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use quajs_wgpu_renderer::audio::{
    AudioBackendAssetLoad, AudioBackendTrackState, AudioBackendTrackStateMap,
    NativeAudioBackendError, NativeAudioBackendEvent,
};
use quajs_wgpu_renderer::projection::audio::{AudioTrackKind, AudioTrackPlaybackState};
use quajs_wgpu_renderer::resources::ResourceId;
use rodio::{ChannelCount, Decoder, Player, SampleRate, Source};
#[cfg(not(qua_desktop_audio_output))]
use rodio::{DeviceSinkBuilder, MixerDeviceSink};
use std::sync::Arc;

use super::dsp::{ProcessedSource, ProcessingControls, TrackTail};
use super::effects::{sync_effects, EffectControls};
use super::output::OutputSource;
use super::playback::{NativeAudioPlaybackBackend, NativeAudioPlaybackDriver};

pub(crate) type RodioNativeAudioBackend = NativeAudioPlaybackBackend<RodioAudioPlaybackDriver>;

impl RodioNativeAudioBackend {
    #[cfg(feature = "native-video-mp4")]
    pub(crate) fn mixer(&self) -> &rodio::mixer::Mixer {
        self.driver().sink.mixer()
    }

    #[cfg(qua_desktop_audio_output)]
    pub(crate) fn select_output(&self, payload: &str) {
        if let Ok(key) = serde_json::from_str::<String>(payload) {
            self.driver().sink.select(&key);
        }
    }
    #[cfg(qua_desktop_audio_output)]
    pub(crate) fn take_output_change(&self) -> Option<String> {
        self.driver().sink.take_change()
    }

    pub(crate) fn open_default() -> Result<Self, NativeAudioBackendError> {
        RodioAudioPlaybackDriver::open_default().map(Self::new)
    }
}

const MAX_SHARED_SFX_PCM_ENTRY_SAMPLES: usize = 256 * 1024;
const MAX_SHARED_SFX_PCM_TOTAL_BYTES: usize = 8 * 1024 * 1024;

#[derive(Clone, Debug, PartialEq, Eq)]
struct SharedSfxCacheKey {
    resource_id: ResourceId,
    content_hash: u64,
}

#[derive(Clone)]
struct SharedSfxPcmEntry {
    samples: Arc<[f32]>,
    channels: ChannelCount,
    sample_rate: SampleRate,
}

pub(crate) struct RodioAudioPlaybackDriver {
    #[cfg(qua_desktop_audio_output)]
    sink: super::devices::DesktopOutput,
    #[cfg(not(qua_desktop_audio_output))]
    sink: MixerDeviceSink,
    processing: ProcessingControls,
    players: BTreeMap<String, RodioAudioTrackRuntime>,
    /// Replaced or released tracks finishing a smooth renderer-local fade-out.
    fading_out: Vec<RodioAudioTrackRuntime>,
    /// Tracks that are over for the engine while their echoes or room still ring.
    ringing: Vec<Player>,
    sfx_pcm_cache: VecDeque<(SharedSfxCacheKey, SharedSfxPcmEntry)>,
}

impl Debug for RodioAudioPlaybackDriver {
    fn fmt(&self, formatter: &mut Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("RodioAudioPlaybackDriver")
            .field("player_count", &self.players.len())
            .finish_non_exhaustive()
    }
}

impl RodioAudioPlaybackDriver {
    fn append_track<S: Source + Send + 'static>(
        &self,
        player: &Player,
        source: S,
        track: &AudioBackendTrackState,
        tail: &TrackTail,
        effects: &EffectControls,
    ) {
        let source = ProcessedSource::new_for_track(
            source,
            &track.id,
            &track.processing,
            self.processing.clone(),
            tail.clone(),
            effects.clone(),
        );
        // The source has told its format, and the player is still paused.
        sync_effects(effects, &track.id, &track.effects, track.playback_rate);
        player.append(OutputSource::new(source));
    }

    fn open_default() -> Result<Self, NativeAudioBackendError> {
        #[cfg(qua_desktop_audio_output)]
        let sink = super::devices::DesktopOutput::open().map_err(|error| {
            NativeAudioBackendError::backend_rejected(format!("Cannot start audio worker: {error}"))
        })?;
        #[cfg(not(qua_desktop_audio_output))]
        let mut sink = DeviceSinkBuilder::open_default_sink().map_err(|error| {
            NativeAudioBackendError::backend_rejected(format!(
                "failed to open native rodio audio output: {error}"
            ))
        })?;
        #[cfg(not(qua_desktop_audio_output))]
        sink.log_on_drop(false);
        Ok(Self {
            sink,
            processing: ProcessingControls::default(),
            players: BTreeMap::new(),
            fading_out: Vec::new(),
            ringing: Vec::new(),
            sfx_pcm_cache: VecDeque::new(),
        })
    }

    fn apply_track_seek(
        player: &Player,
        track: &AudioBackendTrackState,
        apply_initial_offset: bool,
    ) -> Result<(), String> {
        if let Some(seek_ms) = track.seek_ms.or(if apply_initial_offset {
            track.offset_ms
        } else {
            None
        }) {
            if !seek_ms.is_finite() || seek_ms < 0.0 {
                return Err(format!(
                    "native audio track \"{}\" has an unsafe seek position",
                    track.id
                ));
            }
            player
                .try_seek(Duration::from_secs_f64(seek_ms / 1000.0))
                .map_err(|error| {
                    format!(
                        "failed to seek native audio track \"{}\": {error}",
                        track.id
                    )
                })?;
        }
        Ok(())
    }

    fn retain_active_processing(&self) {
        let ids: Vec<String> = self
            .players
            .values()
            .chain(self.fading_out.iter())
            .flat_map(|r| r.schedule.track.processing.iter().map(|s| s.id.clone()))
            .collect();
        self.processing.retain(&ids);
        let track_ids: Vec<String> = self
            .players
            .keys()
            .cloned()
            .chain(self.fading_out.iter().map(|r| r.schedule.track.id.clone()))
            .collect();
        self.processing.retain_tracks(&track_ids);
    }
}

impl NativeAudioPlaybackDriver for RodioAudioPlaybackDriver {
    fn start_track(
        &mut self,
        track: &AudioBackendTrackState,
        load: &AudioBackendAssetLoad,
    ) -> Result<(), String> {
        self.release_track(track)?;
        let player = Player::connect_new(self.sink.mixer());
        self.processing.update(&track.processing);
        self.processing
            .update_spatial(&track.id, track.spatial.as_ref(), track.listener.as_ref());
        player.pause();
        let tail = TrackTail::default();
        let effects = EffectControls::default();
        if let Some(source) = self.try_decode_or_reuse_quaaudio_source(track, &load.bytes)? {
            self.append_track(&player, source, track, &tail, &effects);
        } else if track.looped {
            let source = Decoder::new_looped(Cursor::new(load.bytes.clone()))
                .map_err(|error| format!("failed to decode looped native audio asset: {error}"))?;
            self.append_track(&player, source, track, &tail, &effects);
        } else {
            let source = Decoder::try_from(Cursor::new(load.bytes.clone()))
                .map_err(|error| format!("failed to decode native audio asset: {error}"))?;
            self.append_track(&player, source, track, &tail, &effects);
        }
        Self::apply_track_seek(&player, track, true)?;
        let now_ms = current_native_audio_timestamp_ms();
        let mut runtime = RodioAudioTrackRuntime::new(player, tail, effects, track, now_ms);
        runtime.apply_player_controls(now_ms);
        self.players.insert(track.id.clone(), runtime);
        Ok(())
    }

    fn update_track(&mut self, track: &AudioBackendTrackState) -> Result<(), String> {
        let Some(runtime) = self.players.get_mut(&track.id) else {
            return Err(format!(
                "cannot update native audio track \"{}\" because it is not active",
                track.id
            ));
        };
        if runtime.schedule.track.seek_ms != track.seek_ms {
            Self::apply_track_seek(&runtime.player, track, false)?;
        }
        self.processing.update(&track.processing);
        self.processing
            .update_spatial(&track.id, track.spatial.as_ref(), track.listener.as_ref());
        sync_effects(
            &runtime.effects,
            &track.id,
            &track.effects,
            track.playback_rate,
        );
        let now_ms = current_native_audio_timestamp_ms();
        runtime.update_track(track, now_ms);
        runtime.apply_player_controls(now_ms);
        Ok(())
    }

    fn stop_track(&mut self, track: &AudioBackendTrackState) -> Result<(), String> {
        if let Some(runtime) = self.players.get(&track.id) {
            runtime.stop();
        }
        Ok(())
    }

    fn release_track(&mut self, track: &AudioBackendTrackState) -> Result<(), String> {
        if let Some(mut runtime) = self.players.remove(&track.id) {
            let now_ms = current_native_audio_timestamp_ms();
            let fallback_fade_ms = if runtime.schedule.track.kind == AudioTrackKind::Voice {
                100.0
            } else {
                0.0
            };
            let fade_out_ms = runtime
                .schedule
                .fade_out_duration_ms()
                .max(fallback_fade_ms);
            if !runtime.player.is_paused()
                && !runtime.player.empty()
                && !runtime.is_stopped_after_fade()
                && now_ms >= runtime.schedule.scheduled_start_ms
                && fade_out_ms > 0.0
            {
                runtime.schedule.begin_release_fade(fade_out_ms, now_ms);
                runtime.apply_player_controls(now_ms);
                if !runtime.is_stopped_after_fade() {
                    self.fading_out.push(runtime);
                } else {
                    runtime.stop();
                    self.ringing.push(runtime.player);
                }
            } else {
                runtime.stop();
                self.ringing.push(runtime.player);
            }
        }
        self.retain_active_processing();
        Ok(())
    }

    fn drain_audio_events(
        &mut self,
        active_tracks: &AudioBackendTrackStateMap,
    ) -> Result<Vec<NativeAudioBackendEvent>, String> {
        let now_ms = current_native_audio_timestamp_ms();
        for runtime in self.players.values_mut() {
            runtime.apply_player_controls(now_ms);
        }
        let mut remaining_fading = Vec::with_capacity(self.fading_out.len());
        for mut runtime in self.fading_out.drain(..) {
            runtime.apply_player_controls(now_ms);
            if runtime.is_stopped_after_fade() || runtime.player.empty() {
                runtime.stop();
                if !runtime.player.empty() {
                    self.ringing.push(runtime.player);
                }
            } else {
                remaining_fading.push(runtime);
            }
        }
        self.fading_out = remaining_fading;
        self.ringing.retain(|player| !player.empty());
        let natural_finished_ids: Vec<String> = active_tracks
            .values()
            .filter(|track| {
                !track.looped
                    && matches!(track.playback_state, AudioTrackPlaybackState::Playing)
                    && self
                        .players
                        .get(&track.id)
                        .map(|runtime| runtime.tail.is_ringing() || runtime.player.empty())
                        .unwrap_or(false)
            })
            .map(|track| track.id.clone())
            .collect();

        let stopped_finished_ids: Vec<String> = self
            .players
            .iter()
            .filter(|(_, runtime)| runtime.is_stopped_after_fade())
            .map(|(track_id, _)| track_id.clone())
            .collect();

        let mut events =
            Vec::with_capacity(natural_finished_ids.len() + stopped_finished_ids.len());
        for track_id in natural_finished_ids {
            if let Some(runtime) = self.players.remove(&track_id) {
                self.ringing.push(runtime.player);
            }
            if let Some(track) = active_tracks.get(&track_id) {
                events.push(NativeAudioBackendEvent::TrackEnded {
                    track: track.clone(),
                    reason: "natural".to_string(),
                });
            }
        }
        for track_id in stopped_finished_ids {
            if self.players.remove(&track_id).is_some() {
                if let Some(track) = active_tracks.get(&track_id) {
                    events.push(NativeAudioBackendEvent::TrackEnded {
                        track: track.clone(),
                        reason: "stopped".to_string(),
                    });
                }
            }
        }
        self.retain_active_processing();
        Ok(events)
    }
}

struct RodioAudioTrackRuntime {
    player: Player,
    tail: TrackTail,
    effects: EffectControls,
    schedule: RodioAudioTrackSchedule,
}

impl RodioAudioTrackRuntime {
    fn new(
        player: Player,
        tail: TrackTail,
        effects: EffectControls,
        track: &AudioBackendTrackState,
        now_ms: f64,
    ) -> Self {
        Self {
            player,
            tail,
            effects,
            schedule: RodioAudioTrackSchedule::new(track, now_ms),
        }
    }

    fn update_track(&mut self, track: &AudioBackendTrackState, now_ms: f64) {
        self.schedule.update_track(track, now_ms);
    }

    fn apply_player_controls(&mut self, now_ms: f64) {
        self.schedule.apply_player_controls(&self.player, now_ms);
    }

    /// End the source. Its echoes ring out, unless the track
    /// was paused or faded to silence before.
    fn stop(&self) {
        if self.player.is_paused() || self.schedule.stopped_after_fade {
            self.player.stop();
        } else {
            self.tail.cut();
        }
    }

    fn is_stopped_after_fade(&self) -> bool {
        self.schedule.stopped_after_fade
    }
}

#[derive(Clone, Debug)]
struct RodioAudioTrackSchedule {
    track: AudioBackendTrackState,
    scheduled_start_ms: f64,
    fade_out_started_at_ms: Option<f64>,
    fade_out_initial_factor: f32,
    stopped_after_fade: bool,
}

impl RodioAudioTrackSchedule {
    fn new(track: &AudioBackendTrackState, now_ms: f64) -> Self {
        Self {
            track: track.clone(),
            scheduled_start_ms: scheduled_start_ms(track, now_ms),
            fade_out_started_at_ms: matches!(
                track.playback_state,
                AudioTrackPlaybackState::Stopping
            )
            .then_some(now_ms),
            fade_out_initial_factor: 1.0,
            stopped_after_fade: false,
        }
    }

    fn begin_release_fade(&mut self, fade_out_ms: f32, now_ms: f64) {
        if self.track.playback_state != AudioTrackPlaybackState::Stopping
            || self.fade_out_started_at_ms.is_none()
        {
            self.fade_out_initial_factor =
                if matches!(self.track.playback_state, AudioTrackPlaybackState::Playing)
                    && self.fade_in_duration_ms() > 0.0
                {
                    fade_progress(now_ms, self.scheduled_start_ms, self.fade_in_duration_ms())
                } else {
                    1.0
                };
            self.track.playback_state = AudioTrackPlaybackState::Stopping;
            self.track.fade_out_ms = Some(f64::from(fade_out_ms));
            self.fade_out_started_at_ms = Some(now_ms);
            self.stopped_after_fade = false;
        }
    }

    fn update_track(&mut self, track: &AudioBackendTrackState, now_ms: f64) {
        let previous = self.track.clone();
        self.track = track.clone();
        if previous.play_at != track.play_at
            || previous.delay_ms != track.delay_ms
            || (previous.playback_state != AudioTrackPlaybackState::Playing
                && track.playback_state == AudioTrackPlaybackState::Playing)
        {
            self.scheduled_start_ms = scheduled_start_ms(track, now_ms);
        }
        if track.playback_state == AudioTrackPlaybackState::Stopping {
            if previous.playback_state != AudioTrackPlaybackState::Stopping
                || self.fade_out_started_at_ms.is_none()
            {
                self.fade_out_initial_factor =
                    if matches!(previous.playback_state, AudioTrackPlaybackState::Playing)
                        && self.fade_in_duration_ms() > 0.0
                    {
                        fade_progress(now_ms, self.scheduled_start_ms, self.fade_in_duration_ms())
                    } else {
                        1.0
                    };
                self.fade_out_started_at_ms = Some(now_ms);
                self.stopped_after_fade = false;
            }
        } else {
            self.fade_out_started_at_ms = None;
            self.fade_out_initial_factor = 1.0;
            self.stopped_after_fade = false;
        }
    }

    fn apply_player_controls(&mut self, player: &Player, now_ms: f64) {
        player.set_volume(self.effective_volume(now_ms));
        player.set_speed(self.track.playback_rate);
        match self.track.playback_state {
            AudioTrackPlaybackState::Playing => {
                if now_ms >= self.scheduled_start_ms {
                    player.play();
                } else {
                    player.pause();
                }
            }
            AudioTrackPlaybackState::Paused => player.pause(),
            AudioTrackPlaybackState::Stopping => {
                if now_ms < self.scheduled_start_ms || self.fade_out_duration_ms() <= 0.0 {
                    player.stop();
                    self.stopped_after_fade = true;
                    return;
                }
                let fade_out_started_at_ms = *self.fade_out_started_at_ms.get_or_insert(now_ms);
                if fade_progress(now_ms, fade_out_started_at_ms, self.fade_out_duration_ms()) >= 1.0
                {
                    player.stop();
                    self.stopped_after_fade = true;
                } else {
                    player.play();
                }
            }
            AudioTrackPlaybackState::Stopped => {
                player.stop();
                self.stopped_after_fade = true;
            }
        }
    }

    fn effective_volume(&self, now_ms: f64) -> f32 {
        let mut volume = self.track.volume.max(0.0);
        // Processing stages own the full gain chain when supplied by the TS bridge.
        if !self.track.processing.is_empty() {
            volume = 1.0;
        }
        if matches!(self.track.playback_state, AudioTrackPlaybackState::Playing)
            && self.fade_in_duration_ms() > 0.0
        {
            volume *= fade_progress(now_ms, self.scheduled_start_ms, self.fade_in_duration_ms());
        }
        if matches!(self.track.playback_state, AudioTrackPlaybackState::Stopping) {
            let fade_out_ms = self.fade_out_duration_ms();
            if fade_out_ms <= 0.0 {
                return 0.0;
            }
            if let Some(started_at_ms) = self.fade_out_started_at_ms {
                volume *= self.fade_out_initial_factor
                    * (1.0 - fade_progress(now_ms, started_at_ms, fade_out_ms));
            }
        }
        volume.clamp(0.0, 16.0)
    }

    fn fade_in_duration_ms(&self) -> f32 {
        positive_duration_ms(self.track.fade_in_ms)
    }

    fn fade_out_duration_ms(&self) -> f32 {
        positive_duration_ms(self.track.fade_out_ms)
    }
}

fn scheduled_start_ms(track: &AudioBackendTrackState, now_ms: f64) -> f64 {
    if let Some(play_at) = track.play_at {
        return play_at.max(0.0);
    }
    now_ms + f64::from(positive_duration_ms(track.delay_ms))
}

fn positive_duration_ms(value: Option<f64>) -> f32 {
    value
        .filter(|value| value.is_finite() && *value > 0.0)
        .map(|value| value as f32)
        .unwrap_or(0.0)
}

fn fade_progress(now_ms: f64, started_at_ms: f64, duration_ms: f32) -> f32 {
    if duration_ms <= 0.0 {
        return 1.0;
    }
    (((now_ms - started_at_ms) / f64::from(duration_ms)) as f32).clamp(0.0, 1.0)
}

fn current_native_audio_timestamp_ms() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs_f64() * 1000.0)
        .unwrap_or(0.0)
}

pub(super) enum QuaAudioSource {
    Stream(QuaAudioStreamSource),
    Pcm(QuaAudioPcmSource),
}

impl Iterator for QuaAudioSource {
    type Item = rodio::Sample;

    fn next(&mut self) -> Option<Self::Item> {
        match self {
            Self::Stream(source) => source.next(),
            Self::Pcm(source) => source.next(),
        }
    }

    fn size_hint(&self) -> (usize, Option<usize>) {
        match self {
            Self::Stream(source) => source.size_hint(),
            Self::Pcm(source) => source.size_hint(),
        }
    }
}

impl Source for QuaAudioSource {
    fn current_span_len(&self) -> Option<usize> {
        match self {
            Self::Stream(source) => source.current_span_len(),
            Self::Pcm(source) => source.current_span_len(),
        }
    }

    fn channels(&self) -> ChannelCount {
        match self {
            Self::Stream(source) => source.channels(),
            Self::Pcm(source) => source.channels(),
        }
    }

    fn sample_rate(&self) -> SampleRate {
        match self {
            Self::Stream(source) => source.sample_rate(),
            Self::Pcm(source) => source.sample_rate(),
        }
    }

    fn total_duration(&self) -> Option<Duration> {
        match self {
            Self::Stream(source) => source.total_duration(),
            Self::Pcm(source) => source.total_duration(),
        }
    }

    fn try_seek(&mut self, pos: Duration) -> Result<(), rodio::source::SeekError> {
        match self {
            Self::Stream(source) => source.try_seek(pos),
            Self::Pcm(source) => source.try_seek(pos),
        }
    }
}

pub(super) struct QuaAudioStreamSource {
    decoder: quaaudio::QaaStreamDecoder,
    buf: Vec<f32>,
    buf_pos: usize,
    buf_len: usize,
    channels: ChannelCount,
    sample_rate: SampleRate,
    total_frames: usize,
    looped: bool,
}

impl Iterator for QuaAudioStreamSource {
    type Item = rodio::Sample;

    fn next(&mut self) -> Option<Self::Item> {
        loop {
            if self.buf_pos < self.buf_len {
                let sample = self.buf[self.buf_pos];
                self.buf_pos += 1;
                return Some(sample);
            }
            self.buf_pos = 0;
            self.buf_len = self
                .decoder
                .read_interleaved_f32(&mut self.buf)
                .unwrap_or(0);
            if self.buf_len == 0 {
                if self.looped && self.total_frames > 0 {
                    if self.decoder.seek_to_sample(0).is_err() {
                        return None;
                    }
                    self.buf_len = self
                        .decoder
                        .read_interleaved_f32(&mut self.buf)
                        .unwrap_or(0);
                    if self.buf_len == 0 {
                        return None;
                    }
                } else {
                    return None;
                }
            }
        }
    }

    fn size_hint(&self) -> (usize, Option<usize>) {
        if self.looped {
            (usize::MAX, None)
        } else {
            let ch = self.channels.get() as usize;
            let buffered_rem = self.buf_len.saturating_sub(self.buf_pos);
            let cursor_samples = self.decoder.sample_cursor() as usize;
            let stream_rem = self
                .total_frames
                .saturating_sub(cursor_samples)
                .saturating_mul(ch);
            let rem = buffered_rem.saturating_add(stream_rem);
            (rem, Some(rem))
        }
    }
}

impl Source for QuaAudioStreamSource {
    fn current_span_len(&self) -> Option<usize> {
        None
    }

    fn channels(&self) -> ChannelCount {
        self.channels
    }

    fn sample_rate(&self) -> SampleRate {
        self.sample_rate
    }

    fn total_duration(&self) -> Option<Duration> {
        if self.looped {
            None
        } else {
            Some(Duration::from_secs_f64(
                self.total_frames as f64 / f64::from(self.sample_rate.get()),
            ))
        }
    }

    fn try_seek(&mut self, pos: Duration) -> Result<(), rodio::source::SeekError> {
        let target_frame = (pos.as_secs_f64() * f64::from(self.sample_rate.get())).round() as usize;
        let frame = if self.looped && self.total_frames > 0 {
            target_frame % self.total_frames
        } else {
            target_frame.min(self.total_frames)
        };
        self.decoder.seek_to_sample(frame as u64).map_err(|_| {
            rodio::source::SeekError::NotSupported {
                underlying_source: "QuaAudioStreamSource",
            }
        })?;
        self.buf_pos = 0;
        self.buf_len = 0;
        Ok(())
    }
}

pub(super) struct QuaAudioPcmSource {
    samples: Arc<[f32]>,
    channels: ChannelCount,
    sample_rate: SampleRate,
    cursor: usize,
    looped: bool,
}

impl Iterator for QuaAudioPcmSource {
    type Item = rodio::Sample;

    fn next(&mut self) -> Option<Self::Item> {
        if self.samples.is_empty() {
            return None;
        }
        if self.cursor >= self.samples.len() {
            if self.looped {
                self.cursor = 0;
            } else {
                return None;
            }
        }
        let sample = self.samples[self.cursor];
        self.cursor += 1;
        Some(sample)
    }

    fn size_hint(&self) -> (usize, Option<usize>) {
        if self.looped {
            (usize::MAX, None)
        } else {
            let rem = self.samples.len().saturating_sub(self.cursor);
            (rem, Some(rem))
        }
    }
}

impl Source for QuaAudioPcmSource {
    fn current_span_len(&self) -> Option<usize> {
        None
    }

    fn channels(&self) -> ChannelCount {
        self.channels
    }

    fn sample_rate(&self) -> SampleRate {
        self.sample_rate
    }

    fn total_duration(&self) -> Option<Duration> {
        if self.looped {
            None
        } else {
            let frames = self.samples.len() / (self.channels.get() as usize).max(1);
            Some(Duration::from_secs_f64(
                frames as f64 / f64::from(self.sample_rate.get()),
            ))
        }
    }

    fn try_seek(&mut self, pos: Duration) -> Result<(), rodio::source::SeekError> {
        let ch = self.channels.get() as usize;
        let total_frames = self.samples.len() / ch.max(1);
        let target_frame = (pos.as_secs_f64() * f64::from(self.sample_rate.get())).round() as usize;
        let frame = if self.looped && total_frames > 0 {
            target_frame % total_frames
        } else {
            target_frame.min(total_frames)
        };
        self.cursor = frame * ch;
        Ok(())
    }
}

impl RodioAudioPlaybackDriver {
    fn try_decode_or_reuse_quaaudio_source(
        &mut self,
        track: &AudioBackendTrackState,
        bytes: &[u8],
    ) -> Result<Option<QuaAudioSource>, String> {
        let is_cacheable_sfx =
            track.kind == AudioTrackKind::Sfx && bytes.len() >= 16 && &bytes[0..4] == b"QAAP";
        if is_cacheable_sfx {
            let key = SharedSfxCacheKey {
                resource_id: track.media_resource_id.clone(),
                content_hash: fnv1a64(bytes),
            };
            if let Some(pos) = self.sfx_pcm_cache.iter().position(|(k, _)| k == &key) {
                if let Some(entry) = self.sfx_pcm_cache.remove(pos) {
                    let source = QuaAudioSource::Pcm(QuaAudioPcmSource {
                        samples: Arc::clone(&entry.1.samples),
                        channels: entry.1.channels,
                        sample_rate: entry.1.sample_rate,
                        cursor: 0,
                        looped: track.looped,
                    });
                    self.sfx_pcm_cache.push_front(entry);
                    return Ok(Some(source));
                }
            }
            let decoded = try_decode_quaaudio_source(bytes, track.looped)?;
            if let Some(QuaAudioSource::Pcm(ref pcm_src)) = decoded {
                if pcm_src.samples.len() <= MAX_SHARED_SFX_PCM_ENTRY_SAMPLES {
                    let shared_entry = SharedSfxPcmEntry {
                        samples: Arc::clone(&pcm_src.samples),
                        channels: pcm_src.channels,
                        sample_rate: pcm_src.sample_rate,
                    };
                    let entry_bytes = shared_entry.samples.len() * 4;
                    let mut total_bytes: usize = self
                        .sfx_pcm_cache
                        .iter()
                        .map(|(_, e)| e.samples.len() * 4)
                        .sum();
                    while !self.sfx_pcm_cache.is_empty()
                        && total_bytes + entry_bytes > MAX_SHARED_SFX_PCM_TOTAL_BYTES
                    {
                        if let Some((_, evicted)) = self.sfx_pcm_cache.pop_back() {
                            total_bytes = total_bytes.saturating_sub(evicted.samples.len() * 4);
                        }
                    }
                    self.sfx_pcm_cache.push_front((key, shared_entry));
                }
            }
            return Ok(decoded);
        }
        try_decode_quaaudio_source(bytes, track.looped)
    }
}

fn fnv1a64(bytes: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for &b in bytes {
        hash ^= u64::from(b);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    hash
}

fn try_decode_quaaudio_source(
    bytes: &[u8],
    looped: bool,
) -> Result<Option<QuaAudioSource>, String> {
    if quaaudio::is_qaa(bytes) {
        let raw_bytes: Arc<[u8]> = Arc::from(bytes);
        let decoder = quaaudio::QaaStreamDecoder::new(raw_bytes)
            .map_err(|error| format!("failed to open QuaAudio (.qaa) stream: {error}"))?;
        let header = decoder.header();
        let channels = ChannelCount::new(u16::from(header.channels))
            .ok_or_else(|| "invalid QuaAudio channel count".to_string())?;
        let sample_rate = SampleRate::new(header.sample_rate)
            .ok_or_else(|| "invalid QuaAudio sample rate".to_string())?;
        let total_frames = header.total_samples as usize;
        let ch = (channels.get() as usize).max(1);
        return Ok(Some(QuaAudioSource::Stream(QuaAudioStreamSource {
            decoder,
            buf: vec![0.0f32; 2048 * ch],
            buf_pos: 0,
            buf_len: 0,
            channels,
            sample_rate,
            total_frames,
            looped,
        })));
    }

    if bytes.len() >= 16 && &bytes[0..4] == b"QAAP" {
        let sr = u32::from_le_bytes(bytes[4..8].try_into().unwrap());
        let ch = u32::from_le_bytes(bytes[8..12].try_into().unwrap());
        let count = u32::from_le_bytes(bytes[12..16].try_into().unwrap()) as usize;
        if bytes.len() < 16 + count * 4 {
            return Err("truncated QuaAudio resolved QAAP buffer".to_string());
        }
        let channels =
            ChannelCount::new(ch as u16).ok_or_else(|| "invalid QAAP channel count".to_string())?;
        let sample_rate =
            SampleRate::new(sr).ok_or_else(|| "invalid QAAP sample rate".to_string())?;
        let mut pcm = Vec::with_capacity(count);
        for chunk in bytes[16..16 + count * 4].chunks_exact(4) {
            pcm.push(f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]));
        }
        return Ok(Some(QuaAudioSource::Pcm(QuaAudioPcmSource {
            samples: Arc::from(pcm),
            channels,
            sample_rate,
            cursor: 0,
            looped,
        })));
    }

    Ok(None)
}

#[cfg(test)]
mod tests {
    use quajs_wgpu_renderer::projection::audio::{
        AudioTrackKind, AudioTrackLoadMode, AudioTrackPlaybackState,
    };
    use quajs_wgpu_renderer::resources::ResourceId;

    use super::*;

    #[test]
    fn schedule_uses_play_at_before_delay() {
        let mut track = track("bgm-main");
        track.play_at = Some(2_000.0);
        track.delay_ms = Some(750.0);

        assert_eq!(scheduled_start_ms(&track, 1_000.0), 2_000.0);
    }

    #[test]
    fn schedule_resolves_delay_relative_to_command_time() {
        let mut track = track("bgm-main");
        track.delay_ms = Some(750.0);

        assert_eq!(scheduled_start_ms(&track, 1_000.0), 1_750.0);
    }

    #[test]
    fn schedule_applies_fade_in_and_fade_out_volume_curves() {
        let mut track = track("bgm-main");
        track.volume = 0.8;
        track.fade_in_ms = Some(400.0);
        let mut schedule = RodioAudioTrackSchedule::new(&track, 1_000.0);

        assert_eq!(schedule.effective_volume(1_000.0), 0.0);
        assert!((schedule.effective_volume(1_200.0) - 0.4).abs() < f32::EPSILON);
        assert!((schedule.effective_volume(1_400.0) - 0.8).abs() < f32::EPSILON);

        let mut stopping = track.clone();
        stopping.playback_state = AudioTrackPlaybackState::Stopping;
        stopping.fade_out_ms = Some(200.0);
        schedule.update_track(&stopping, 1_500.0);

        assert!((schedule.effective_volume(1_500.0) - 0.8).abs() < f32::EPSILON);
        assert!((schedule.effective_volume(1_600.0) - 0.4).abs() < f32::EPSILON);
        assert_eq!(schedule.effective_volume(1_700.0), 0.0);
    }

    #[test]
    fn decodes_and_seeks_quaaudio_qaa_and_qaap_sources_in_rodio_driver() {
        let pcm: Vec<i32> = (0..4800)
            .map(|i| ((i as f32 * 0.05).sin() * 12_000.0) as i32)
            .collect();
        let qaa =
            quaaudio::encode_lossless_qaa(&pcm, 1, 48_000, quaaudio::SamplePrecision::Int16, true)
                .unwrap();

        let mut src = try_decode_quaaudio_source(&qaa, false)
            .unwrap()
            .expect("should recognize QAA1");
        assert_eq!(src.sample_rate().get(), 48_000);
        assert_eq!(src.channels().get(), 1);
        src.try_seek(Duration::from_millis(50)).unwrap();
        let s2400 = src.next().unwrap();
        assert!((s2400 - (pcm[2400] as f32 / 32768.0)).abs() < 1e-4);
    }

    fn track(id: &str) -> AudioBackendTrackState {
        AudioBackendTrackState {
            id: id.to_string(),
            kind: AudioTrackKind::Bgm,
            asset_type: "bgm".to_string(),
            asset_name: "music/opening.ogg".to_string(),
            load_mode: AudioTrackLoadMode::Buffered,
            playback_state: AudioTrackPlaybackState::Playing,
            looped: true,
            playback_rate: 1.0,
            volume: 1.0,
            duration_ms: None,
            fade_in_ms: None,
            fade_out_ms: None,
            crossfade_ms: None,
            play_at: None,
            delay_ms: None,
            seek_ms: None,
            offset_ms: None,
            processing: Vec::new(),
            effects: Vec::new(),
            spatial: None,
            listener: None,
            package_candidates: ["runtime.audio"].into_iter().map(String::from).collect(),
            media_resource_id: ResourceId::from("audio:buffer:bgm:bgm:music/opening.ogg"),
            handle_resource_id: ResourceId::from(format!("audio:handle:bgm:bgm:{id}")),
        }
    }
}
