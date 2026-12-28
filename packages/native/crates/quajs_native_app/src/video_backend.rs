#[cfg(feature = "native-video-mp4")]
mod movie;
use quajs_wgpu_renderer::video::backend::VideoPlaybackOutcome;
use std::collections::{BTreeMap, BTreeSet};
use std::io::Cursor;
use std::sync::Arc;
use std::time::{Duration, Instant};

use image::codecs::gif::GifDecoder;
use image::AnimationDecoder;
use quajs_wgpu_renderer::resources::ResourceId;
use quajs_wgpu_renderer::video::{
    NativeVideoBackend, NativeVideoBackendResult, VideoBackendAssetLoad, VideoBackendCommandKind,
    VideoBackendCommandPlan, VideoBackendFrameResource, VideoBackendFrameResourceMap,
    VideoBackendFrameTexture, VideoBackendStreamState,
};

const DEFAULT_GIF_FRAME_DURATION_MS: f64 = 100.0;

pub(crate) trait NativeVideoClock: std::fmt::Debug {
    fn now(&self) -> Duration;
}

#[derive(Debug)]
pub(crate) struct SystemNativeVideoClock {
    origin: Instant,
}

impl Default for SystemNativeVideoClock {
    fn default() -> Self {
        Self {
            origin: Instant::now(),
        }
    }
}

impl NativeVideoClock for SystemNativeVideoClock {
    fn now(&self) -> Duration {
        self.origin.elapsed()
    }
}

pub(crate) struct PackageVideoBackend<C = SystemNativeVideoClock> {
    clock: C,
    #[cfg(all(feature = "native-video-mp4", feature = "native-audio-rodio"))]
    mixer: Option<rodio::mixer::Mixer>,
    loaded_assets: BTreeMap<ResourceId, VideoBackendAssetLoad>,
    failed_streams: BTreeSet<String>,
    active_streams: BTreeMap<String, ActiveVideoStream>,
    pending_frames: Vec<VideoBackendFrameTexture>,
    pending_releases: Vec<ResourceId>,
    results: Vec<(String, VideoPlaybackOutcome)>,
    applied_asset_load_count: usize,
    applied_plan_count: usize,
    applied_command_count: usize,
    decoded_stream_count: usize,
    decode_failure_count: usize,
    missing_asset_count: usize,
    published_frame_count: usize,
    released_texture_count: usize,
}

impl<C: NativeVideoClock> std::fmt::Debug for PackageVideoBackend<C> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        self.diagnostics().fmt(f)
    }
}

impl PackageVideoBackend<SystemNativeVideoClock> {
    pub(crate) fn new() -> Self {
        Self::with_clock(SystemNativeVideoClock::default())
    }
}

impl Default for PackageVideoBackend<SystemNativeVideoClock> {
    fn default() -> Self {
        Self::new()
    }
}

impl<C> PackageVideoBackend<C>
where
    C: NativeVideoClock,
{
    fn with_clock(clock: C) -> Self {
        Self {
            clock,
            #[cfg(all(feature = "native-video-mp4", feature = "native-audio-rodio"))]
            mixer: None,
            loaded_assets: BTreeMap::new(),
            failed_streams: BTreeSet::new(),
            active_streams: BTreeMap::new(),
            pending_frames: Vec::new(),
            pending_releases: Vec::new(),
            results: Vec::new(),
            applied_asset_load_count: 0,
            applied_plan_count: 0,
            applied_command_count: 0,
            decoded_stream_count: 0,
            decode_failure_count: 0,
            missing_asset_count: 0,
            published_frame_count: 0,
            released_texture_count: 0,
        }
    }

    #[cfg(all(feature = "native-video-mp4", feature = "native-audio-rodio"))]
    pub(crate) fn with_audio_mixer(mut self, mixer: rodio::mixer::Mixer) -> Self {
        self.mixer = Some(mixer);
        self
    }

    pub(crate) fn diagnostics(&self) -> PackageVideoBackendDiagnostics {
        PackageVideoBackendDiagnostics {
            loaded_asset_count: self.applied_asset_load_count,
            resident_asset_count: self.loaded_assets.len(),
            applied_plan_count: self.applied_plan_count,
            applied_command_count: self.applied_command_count,
            active_stream_count: self.active_streams.len(),
            decoded_stream_count: self.decoded_stream_count,
            decode_failure_count: self.decode_failure_count,
            missing_asset_count: self.missing_asset_count,
            published_frame_count: self.published_frame_count,
            pending_frame_count: self.pending_frames.len(),
            released_texture_count: self.released_texture_count,
            pending_release_count: self.pending_releases.len(),
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct PackageVideoBackendDiagnostics {
    pub(crate) loaded_asset_count: usize,
    pub(crate) resident_asset_count: usize,
    pub(crate) applied_plan_count: usize,
    pub(crate) applied_command_count: usize,
    pub(crate) active_stream_count: usize,
    pub(crate) decoded_stream_count: usize,
    pub(crate) decode_failure_count: usize,
    pub(crate) missing_asset_count: usize,
    pub(crate) published_frame_count: usize,
    pub(crate) pending_frame_count: usize,
    pub(crate) released_texture_count: usize,
    pub(crate) pending_release_count: usize,
}

impl<C> NativeVideoBackend for PackageVideoBackend<C>
where
    C: NativeVideoClock,
{
    fn video_stream_failed(&self, stream_id: &str) -> bool {
        self.failed_streams.contains(stream_id)
    }

    fn tick_video_streams(
        &mut self,
        streams: &quajs_wgpu_renderer::video::VideoBackendStreamStateMap,
    ) {
        self.tick_streams(streams);
    }

    fn drain_playback_results(&mut self) -> Vec<(String, VideoPlaybackOutcome)> {
        std::mem::take(&mut self.results)
    }

    fn wants_video_asset_loads(&self) -> bool {
        true
    }

    fn apply_video_asset_loads(
        &mut self,
        loads: &[VideoBackendAssetLoad],
    ) -> NativeVideoBackendResult {
        self.applied_asset_load_count = self.applied_asset_load_count.saturating_add(loads.len());
        for load in loads {
            self.loaded_assets
                .insert(load.resource_id.clone(), load.clone());
        }
        Ok(())
    }

    fn apply_video_commands(&mut self, plan: &VideoBackendCommandPlan) -> NativeVideoBackendResult {
        self.applied_plan_count = self.applied_plan_count.saturating_add(1);
        self.applied_command_count = self
            .applied_command_count
            .saturating_add(plan.commands.len());
        for command in &plan.commands {
            let Some(stream) = &command.stream else {
                continue;
            };
            match command.kind {
                VideoBackendCommandKind::LoadAsset => {}
                VideoBackendCommandKind::StartStream => self.start_stream(stream),
                VideoBackendCommandKind::UpdateStream => self.update_stream(stream),
                VideoBackendCommandKind::StopStream => {}
                VideoBackendCommandKind::ReleaseDecoder => {
                    let reused = plan.commands.iter().any(|next| {
                        next.kind == VideoBackendCommandKind::StartStream
                            && next.stream.as_ref().is_some_and(|next| {
                                next.decoder_resource_id == stream.decoder_resource_id
                            })
                    }) || plan.next_streams.values().any(|next| {
                        next.id != stream.id
                            && next.decoder_resource_id == stream.decoder_resource_id
                    });
                    self.release_stream(stream, reused);
                }
            }
        }
        self.tick_streams(&plan.next_streams);
        Ok(())
    }

    fn video_frame_resources(&self) -> VideoBackendFrameResourceMap {
        self.active_streams
            .iter()
            .filter(|(_, active)| active.last_published_index.is_some())
            .map(|(stream_id, active)| {
                (
                    stream_id.clone(),
                    VideoBackendFrameResource {
                        stream_id: stream_id.clone(),
                        resource_id: active.stream.texture_ring_resource_id.clone(),
                    },
                )
            })
            .collect()
    }

    fn drain_video_frame_textures(&mut self) -> Vec<VideoBackendFrameTexture> {
        std::mem::take(&mut self.pending_frames)
    }

    fn drain_video_frame_texture_releases(&mut self) -> Vec<ResourceId> {
        std::mem::take(&mut self.pending_releases)
    }
}

impl<C> PackageVideoBackend<C>
where
    C: NativeVideoClock,
{
    fn start_stream(&mut self, stream: &VideoBackendStreamState) {
        self.failed_streams.remove(&stream.id);
        let now = self.clock.now();
        let Some(active) = self.decode_stream(stream, now) else {
            self.failed_streams.insert(stream.id.clone());
            log::warn!("Cannot open packaged video {}", stream.asset_name);
            if let Some(id) = &stream.playback_id {
                self.results.push((id.clone(), VideoPlaybackOutcome::Error));
            }
            return;
        };
        let initial_frame_index = active.frame_index_at(now).unwrap_or(0);
        let previous = self.active_streams.insert(stream.id.clone(), active);
        if let Some(previous) = previous {
            self.release_texture_resource_if_unused(previous.stream.texture_ring_resource_id);
        }
        self.publish_frame(&stream.id, initial_frame_index);
    }

    fn update_stream(&mut self, stream: &VideoBackendStreamState) {
        #[cfg(feature = "native-video-mp4")]
        if self
            .active_streams
            .get(&stream.id)
            .is_some_and(|active| active.movie.is_some() && stream.looped != active.stream.looped)
        {
            self.start_stream(stream);
            return;
        }
        if let Some(active) = self.active_streams.get_mut(&stream.id) {
            let now = self.clock.now();
            let current_position_ms = active.position_ms_at(now);
            let previous_seek_ms = active.stream.seek_ms;
            #[cfg(feature = "native-video-mp4")]
            if let Some(movie) = &mut active.movie {
                movie.project_audio(
                    stream,
                    stream
                        .seek_ms
                        .filter(|_| previous_seek_ms != stream.seek_ms),
                );
            }
            active.stream = stream.clone();
            active.anchor_at(now, current_position_ms);
            if previous_seek_ms != stream.seek_ms {
                if let Some(seek_ms) = stream.seek_ms {
                    active.seek_to(now, seek_ms);
                }
            }
            return;
        }
        self.start_stream(stream);
    }

    fn release_stream(&mut self, stream: &VideoBackendStreamState, keep_decoder: bool) {
        self.failed_streams.remove(&stream.id);
        if !keep_decoder {
            self.loaded_assets.remove(&stream.decoder_resource_id);
        }
        let Some(active) = self.active_streams.remove(&stream.id) else {
            return;
        };
        self.release_texture_resource_if_unused(active.stream.texture_ring_resource_id);
    }

    fn tick_streams(&mut self, streams: &quajs_wgpu_renderer::video::VideoBackendStreamStateMap) {
        if streams.is_empty() || self.active_streams.is_empty() {
            return;
        }
        let now = self.clock.now();
        for stream in streams.values() {
            let Some(active) = self.active_streams.get_mut(&stream.id) else {
                continue;
            };
            if !stream.looped
                && !active.terminal
                && active.position_ms_at(now) >= active.total_duration_ms
            {
                active.terminal = true;
                if let Some(id) = &stream.playback_id {
                    self.results.push((id.clone(), VideoPlaybackOutcome::Ended));
                }
            }
            let Some(frame_index) = active.frame_index_at(now) else {
                continue;
            };
            if active.last_published_index == Some(frame_index) {
                continue;
            }
            self.publish_frame(&stream.id, frame_index);
        }
    }

    fn decode_stream(
        &mut self,
        stream: &VideoBackendStreamState,
        started_at: Duration,
    ) -> Option<ActiveVideoStream> {
        let Some(load) = self.loaded_assets.get(&stream.decoder_resource_id) else {
            self.missing_asset_count = self.missing_asset_count.saturating_add(1);
            return None;
        };
        if load.bytes.starts_with(&qualix::SIGNATURE) {
            let Some(qlx) = QualixVideoStream::open(&load.bytes) else {
                self.decode_failure_count = self.decode_failure_count.saturating_add(1);
                return None;
            };
            let mut active = ActiveVideoStream::new(
                stream.clone(),
                Vec::new(),
                started_at,
                package_metadata_for_stream(stream, load),
            );
            active.total_duration_ms = qlx.duration_ms();
            active.qualix = Some(qlx);
            self.decoded_stream_count = self.decoded_stream_count.saturating_add(1);
            return Some(active);
        }
        #[cfg(feature = "native-video-mp4")]
        if load.bytes.get(4..8) == Some(b"ftyp") {
            let movie = movie::Movie::open(
                &load.bytes,
                stream,
                #[cfg(feature = "native-audio-rodio")]
                self.mixer.as_ref(),
            )?;
            log::debug!(
                "Opened AVC video {} ({} ms)",
                stream.asset_name,
                movie.duration_ms
            );
            let mut active = ActiveVideoStream::new(
                stream.clone(),
                Vec::new(),
                started_at,
                package_metadata_for_stream(stream, load),
            );
            active.total_duration_ms = movie.duration_ms;
            active.movie = Some(movie);
            self.decoded_stream_count += 1;
            return Some(active);
        }
        let Some(frames) = decode_gif_frames(load) else {
            self.decode_failure_count = self.decode_failure_count.saturating_add(1);
            return None;
        };
        let package_metadata = package_metadata_for_stream(stream, load);
        self.decoded_stream_count = self.decoded_stream_count.saturating_add(1);
        Some(ActiveVideoStream::new(
            stream.clone(),
            frames,
            started_at,
            package_metadata,
        ))
    }

    fn publish_frame(&mut self, stream_id: &str, frame_index: usize) {
        let Some(active) = self.active_streams.get_mut(stream_id) else {
            return;
        };
        let qlx_frame = if let Some(qlx) = &mut active.qualix {
            match qlx.frame(frame_index) {
                Ok(rgba) => Some((qlx.width, qlx.height, rgba)),
                Err(error) => {
                    log::warn!(
                        "Cannot decode QuaLix frame {frame_index} of {}: {error}",
                        active.stream.asset_name
                    );
                    self.failed_streams.insert(stream_id.to_string());
                    if !active.terminal {
                        active.terminal = true;
                        if let Some(id) = &active.stream.playback_id {
                            self.results.push((id.clone(), VideoPlaybackOutcome::Error));
                        }
                    }
                    return;
                }
            }
        } else {
            None
        };
        #[cfg(feature = "native-video-mp4")]
        let movie_frame = if qlx_frame.is_none() {
            if let Some(movie) = &mut active.movie {
                match movie.frame(frame_index) {
                    Ok(frame) => frame,
                    Err(()) => {
                        log::warn!(
                            "Cannot decode frame {frame_index} of {}",
                            active.stream.asset_name
                        );
                        self.failed_streams.insert(stream_id.to_string());
                        if !active.terminal {
                            active.terminal = true;
                            if let Some(id) = &active.stream.playback_id {
                                self.results.push((id.clone(), VideoPlaybackOutcome::Error));
                            }
                        }
                        return;
                    }
                }
            } else {
                None
            }
        } else {
            None
        };
        #[cfg(not(feature = "native-video-mp4"))]
        let movie_frame: Option<DecodedVideoFrame> = None;

        let mut frame = if let Some((width, height, rgba)) = qlx_frame {
            VideoBackendFrameTexture::new(
                active.stream.id.clone(),
                active.stream.texture_ring_resource_id.clone(),
                width,
                height,
                rgba,
            )
        } else {
            let Some(decoded) = movie_frame
                .as_ref()
                .or_else(|| active.frames.get(frame_index))
            else {
                return;
            };
            VideoBackendFrameTexture::new(
                active.stream.id.clone(),
                active.stream.texture_ring_resource_id.clone(),
                decoded.width,
                decoded.height,
                decoded.rgba.clone(),
            )
        };
        frame.owner_package_id = active.package_metadata.owner_package_id.clone();
        frame.required_package_ids = active.package_metadata.required_package_ids.clone();
        active.last_published_index = Some(frame_index);

        // A delayed host drain only needs the latest frame for each texture.
        self.pending_frames
            .retain(|pending| pending.resource_id != frame.resource_id);
        self.pending_frames.push(frame);
        self.published_frame_count = self.published_frame_count.saturating_add(1);
    }

    fn release_texture_resource_if_unused(&mut self, resource_id: ResourceId) {
        if !self
            .active_streams
            .values()
            .any(|active| active.stream.texture_ring_resource_id == resource_id)
        {
            // Release sync runs before upload sync: discard stale queued frames
            // so a stopped stream cannot recreate an unowned GPU texture.
            self.pending_frames
                .retain(|frame| frame.resource_id != resource_id);
            if !self.pending_releases.contains(&resource_id) {
                self.pending_releases.push(resource_id);
            }
            self.released_texture_count = self.released_texture_count.saturating_add(1);
        }
    }
}

#[derive(Debug)]
struct ActiveVideoStream {
    stream: VideoBackendStreamState,
    frames: Vec<DecodedVideoFrame>,
    qualix: Option<QualixVideoStream>,
    #[cfg(feature = "native-video-mp4")]
    movie: Option<movie::Movie>,
    terminal: bool,
    total_duration_ms: f64,
    anchor_time: Duration,
    anchor_position_ms: f64,
    last_published_index: Option<usize>,
    package_metadata: VideoFramePackageMetadata,
}

impl ActiveVideoStream {
    fn new(
        stream: VideoBackendStreamState,
        frames: Vec<DecodedVideoFrame>,
        started_at: Duration,
        package_metadata: VideoFramePackageMetadata,
    ) -> Self {
        let total_duration_ms = frames.iter().map(|frame| frame.duration_ms).sum::<f64>();
        let anchor_position_ms = stream.seek_ms.or(stream.offset_ms).unwrap_or(0.0);
        Self {
            stream,
            frames,
            qualix: None,
            total_duration_ms,
            terminal: false,
            #[cfg(feature = "native-video-mp4")]
            movie: None,
            anchor_time: started_at,
            anchor_position_ms,
            last_published_index: None,
            package_metadata,
        }
    }

    fn anchor_at(&mut self, now: Duration, position_ms: f64) {
        self.anchor_time = now;
        self.anchor_position_ms = safe_video_position_ms(position_ms);
    }

    fn seek_to(&mut self, now: Duration, position_ms: f64) {
        self.anchor_at(now, position_ms);
        self.last_published_index = None;
    }

    fn frame_index_at(&self, now: Duration) -> Option<usize> {
        if let Some(qlx) = &self.qualix {
            return Some(qlx.index_at(self.position_ms_at(now)));
        }
        #[cfg(feature = "native-video-mp4")]
        if let Some(movie) = &self.movie {
            return Some(movie.index_at(self.position_ms_at(now)));
        }
        if self.frames.is_empty() {
            return None;
        }
        if self.frames.len() == 1 || self.total_duration_ms <= 0.0 {
            return Some(0);
        }

        let position_ms = self.position_ms_at(now);

        let mut cursor_ms = 0.0;
        for (index, frame) in self.frames.iter().enumerate() {
            cursor_ms += frame.duration_ms;
            if position_ms < cursor_ms || index == self.frames.len() - 1 {
                return Some(index);
            }
        }
        Some(self.frames.len() - 1)
    }

    fn position_ms_at(&self, now: Duration) -> f64 {
        if self.total_duration_ms <= 0.0 {
            return 0.0;
        }
        #[cfg(feature = "native-video-mp4")]
        if let Some(position) = self.movie.as_ref().and_then(movie::Movie::position) {
            return if self.stream.looped {
                position.rem_euclid(self.total_duration_ms)
            } else {
                position.min(self.total_duration_ms)
            };
        }
        let elapsed_ms = now
            .saturating_sub(self.anchor_time)
            .as_secs_f64()
            .mul_add(1000.0 * self.playback_rate(), self.anchor_position_ms);
        if self.stream.looped {
            elapsed_ms % self.total_duration_ms
        } else if elapsed_ms >= self.total_duration_ms {
            self.total_duration_ms
        } else {
            elapsed_ms
        }
    }

    fn playback_rate(&self) -> f64 {
        if self.stream.paused {
            return 0.0;
        }
        if self.stream.playback_rate.is_finite() && self.stream.playback_rate > f32::EPSILON {
            self.stream.playback_rate as f64
        } else {
            1.0
        }
    }
}

fn safe_video_position_ms(position_ms: f64) -> f64 {
    if position_ms.is_finite() && position_ms >= 0.0 {
        position_ms
    } else {
        0.0
    }
}

struct QualixVideoStream {
    decoder: qualix::Decoder<Cursor<Arc<[u8]>>>,
    width: u32,
    height: u32,
    fps_num: u32,
    fps_den: u32,
    frame_count: u32,
    color: qualix::Color,
    rgba: Vec<u8>,
}

impl std::fmt::Debug for QualixVideoStream {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("QualixVideoStream")
            .field("width", &self.width)
            .field("height", &self.height)
            .field("fps_num", &self.fps_num)
            .field("fps_den", &self.fps_den)
            .field("frame_count", &self.frame_count)
            .field("color", &self.color)
            .finish()
    }
}

impl QualixVideoStream {
    fn open(bytes: &[u8]) -> Option<Self> {
        if bytes.len() < 4 || bytes[..3] != qualix::SIGNATURE || bytes[3] != qualix::FORMAT_VERSION
        {
            return None;
        }
        let shared: Arc<[u8]> = Arc::from(bytes);
        let decoder = qualix::Decoder::open(Cursor::new(shared), qualix::DEFAULT_BUDGET).ok()?;
        let info = decoder.info();
        Some(Self {
            decoder,
            width: info.width,
            height: info.height,
            fps_num: info.fps_num,
            fps_den: info.fps_den,
            frame_count: info.frames,
            color: info.color,
            rgba: Vec::new(),
        })
    }

    fn duration_ms(&self) -> f64 {
        if self.frame_count == 0 || self.fps_num == 0 || self.fps_den == 0 {
            return 0.0;
        }
        (self.frame_count as f64) * 1000.0 * (self.fps_den as f64) / (self.fps_num as f64)
    }

    fn index_at(&self, position_ms: f64) -> usize {
        if self.frame_count <= 1 || self.fps_num == 0 || self.fps_den == 0 {
            return 0;
        }
        let max_idx = (self.frame_count - 1) as f64;
        ((position_ms * (self.fps_num as f64)) / (1000.0 * (self.fps_den as f64)))
            .floor()
            .clamp(0.0, max_idx) as usize
    }

    fn frame(&mut self, index: usize) -> std::io::Result<Vec<u8>> {
        let frame_idx = u32::try_from(index).map_err(|_| {
            std::io::Error::new(std::io::ErrorKind::InvalidInput, "frame index overflow")
        })?;
        let frame = self.decoder.decode(frame_idx)?;
        match self.color {
            qualix::Color::Srgb8 => Ok(frame.pixels.to_vec()),
            qualix::Color::Pq10 | qualix::Color::Hlg10 => {
                self.rgba.resize(frame.pixels.len(), 0);
                for (src, dst) in frame
                    .pixels
                    .chunks_exact(4)
                    .zip(self.rgba.chunks_exact_mut(4))
                {
                    let v = u32::from_le_bytes([src[0], src[1], src[2], src[3]]);
                    dst[0] = ((v & 0x3ff) >> 2) as u8;
                    dst[1] = (((v >> 10) & 0x3ff) >> 2) as u8;
                    dst[2] = (((v >> 20) & 0x3ff) >> 2) as u8;
                    dst[3] = (((v >> 30) & 0x3) * 85) as u8;
                }
                Ok(self.rgba.clone())
            }
        }
    }
}

#[derive(Clone, Debug)]
struct DecodedVideoFrame {
    width: u32,
    height: u32,
    rgba: Vec<u8>,
    duration_ms: f64,
}

#[derive(Clone, Debug, Default)]
struct VideoFramePackageMetadata {
    owner_package_id: Option<String>,
    required_package_ids: std::collections::BTreeSet<String>,
}

fn decode_gif_frames(load: &VideoBackendAssetLoad) -> Option<Vec<DecodedVideoFrame>> {
    let decoder = GifDecoder::new(Cursor::new(load.bytes.clone())).ok()?;
    let frames = decoder.into_frames().collect_frames().ok()?;
    if frames.is_empty() {
        return None;
    }
    let mut decoded = Vec::with_capacity(frames.len());
    for frame in frames {
        let duration = Duration::from(frame.delay());
        let duration_ms = if duration.is_zero() {
            DEFAULT_GIF_FRAME_DURATION_MS
        } else {
            duration.as_secs_f64() * 1000.0
        };
        let buffer = frame.into_buffer();
        decoded.push(DecodedVideoFrame {
            width: buffer.width(),
            height: buffer.height(),
            rgba: buffer.into_raw(),
            duration_ms,
        });
    }
    Some(decoded)
}

fn package_metadata_for_stream(
    stream: &VideoBackendStreamState,
    load: &VideoBackendAssetLoad,
) -> VideoFramePackageMetadata {
    let mut metadata = VideoFramePackageMetadata {
        owner_package_id: load
            .package_id
            .clone()
            .or_else(|| single_package_candidate(stream)),
        required_package_ids: stream.package_candidates.clone(),
    };
    if let Some(owner) = &metadata.owner_package_id {
        metadata.required_package_ids.remove(owner);
    }
    metadata
}

fn single_package_candidate(stream: &VideoBackendStreamState) -> Option<String> {
    if stream.package_candidates.len() == 1 {
        stream.package_candidates.iter().next().cloned()
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;
    use std::collections::BTreeSet;
    use std::rc::Rc;

    use super::*;
    use image::codecs::gif::GifEncoder;
    use image::{Delay, Frame, Rgba, RgbaImage};
    use quajs_wgpu_renderer::video::{VideoBackendCommand, VideoBackendCommandKind};

    const ONE_PIXEL_GIF: &[u8] = &[
        0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x80, 0x00, 0x00, 0x00, 0x00,
        0x00, 0xff, 0xff, 0xff, 0x21, 0xf9, 0x04, 0x01, 0x00, 0x00, 0x00, 0x00, 0x2c, 0x00, 0x00,
        0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x02, 0x02, 0x44, 0x01, 0x00, 0x3b,
    ];

    #[cfg(feature = "native-video-mp4")]
    #[test]
    fn decodes_movie_frames_and_reports_completion_once() {
        let clock = ManualClock::default();
        let mut backend = PackageVideoBackend::with_clock(clock.clone());
        let mut stream = stream_state(["runtime-pack"]);
        stream.asset_name = "opening.mp4".into();
        stream.playback_id = Some("intro".into());
        stream.looped = false;
        backend
            .apply_video_asset_loads(&[VideoBackendAssetLoad {
                stream_id: stream.id.clone(),
                resource_id: stream.decoder_resource_id.clone(),
                asset_type: stream.asset_type.clone(),
                asset_name: stream.asset_name.clone(),
                package_id: Some("runtime-pack".into()),
                bytes: include_bytes!("video_backend/test-avc.mp4").to_vec(),
            }])
            .unwrap();
        backend
            .apply_video_commands(&plan_for(&stream, VideoBackendCommandKind::StartStream))
            .unwrap();
        let first = backend
            .drain_video_frame_textures()
            .pop()
            .expect("first decoded texture");
        clock.set_ms(250);
        backend
            .apply_video_commands(&tick_plan_for(&stream))
            .unwrap();
        let second = backend
            .drain_video_frame_textures()
            .pop()
            .expect("second decoded texture");
        assert_eq!((first.width, first.height), (64, 48));
        assert!(
            first.rgba != second.rgba,
            "different presentation times must display different pixels"
        );
        clock.set_ms(1500);
        for _ in 0..2 {
            backend
                .apply_video_commands(&tick_plan_for(&stream))
                .unwrap();
        }
        assert_eq!(
            backend.drain_playback_results(),
            vec![("intro".into(), VideoPlaybackOutcome::Ended)]
        );
    }

    #[test]
    fn decodes_qualix_v9_frames_seeks_and_reports_completion() {
        let mut qlx_bytes = Vec::new();
        {
            let info = qualix::ClipInfo {
                width: 2,
                height: 1,
                fps_num: 20,
                fps_den: 1,
                frames: 2,
                key_interval: 2,
                color: qualix::Color::Srgb8,
                drop_bits: 0,
            };
            let mut encoder = qualix::Encoder::new(&mut qlx_bytes, info).unwrap();
            encoder
                .write_frame(&[255, 0, 0, 255, 255, 0, 0, 255])
                .unwrap();
            encoder
                .write_frame(&[0, 0, 255, 255, 0, 0, 255, 255])
                .unwrap();
            encoder.finish().unwrap();
        }

        let clock = ManualClock::default();
        let mut backend = PackageVideoBackend::with_clock(clock.clone());
        let mut stream = stream_state(["runtime-pack"]);
        stream.asset_name = "opening.mp4".into();
        stream.playback_id = Some("qlx-intro".into());
        stream.looped = false;
        backend
            .apply_video_asset_loads(&[VideoBackendAssetLoad {
                stream_id: stream.id.clone(),
                resource_id: stream.decoder_resource_id.clone(),
                asset_type: stream.asset_type.clone(),
                asset_name: stream.asset_name.clone(),
                package_id: Some("runtime-pack".into()),
                bytes: qlx_bytes,
            }])
            .unwrap();
        backend
            .apply_video_commands(&plan_for(&stream, VideoBackendCommandKind::StartStream))
            .unwrap();
        let first = backend
            .drain_video_frame_textures()
            .pop()
            .expect("first QLX frame");
        assert_eq!((first.width, first.height), (2, 1));
        assert_eq!(first.rgba, vec![255, 0, 0, 255, 255, 0, 0, 255]);

        clock.set_ms(60);
        backend
            .apply_video_commands(&tick_plan_for(&stream))
            .unwrap();
        let second = backend
            .drain_video_frame_textures()
            .pop()
            .expect("second QLX frame");
        assert_eq!(second.rgba, vec![0, 0, 255, 255, 0, 0, 255, 255]);

        clock.set_ms(120);
        backend
            .apply_video_commands(&tick_plan_for(&stream))
            .unwrap();
        assert_eq!(
            backend.drain_playback_results(),
            vec![("qlx-intro".into(), VideoPlaybackOutcome::Ended)]
        );
    }

    #[test]
    fn layered_players_keep_their_frames_and_clocks_across_a_cg_replacement() {
        use quajs_wgpu_renderer::projection::background::BackgroundProjection;
        use quajs_wgpu_renderer::video::plan_video_backend_commands;
        use serde_json::json;
        let projection = |layers: Vec<(&str, &str, u64)>| {
            serde_json::from_value::<BackgroundProjection>(json!({"mode":"layered","layers":
                layers.into_iter().map(|(id, slot, seek)| json!({"id":id,"assetName":"clip.gif","assetType":"video",
                "video":{"assetName":"clip.gif","slot":slot,"seekMs":seek,"loop":true}})).collect::<Vec<_>>() })).unwrap()
        };
        let background = projection(vec![
            ("temporary-a", "rear", 0),
            ("temporary-b", "front", 25),
        ]);
        let clock = ManualClock::default();
        let mut backend = PackageVideoBackend::with_clock(clock.clone());
        let plan = plan_video_backend_commands(
            &Default::default(),
            Some(&background),
            &Default::default(),
        );
        for stream in plan.next_streams.values() {
            backend
                .apply_video_asset_loads(&[VideoBackendAssetLoad {
                    stream_id: stream.id.clone(),
                    resource_id: stream.decoder_resource_id.clone(),
                    asset_type: "video".into(),
                    asset_name: stream.asset_name.clone(),
                    package_id: None,
                    bytes: two_frame_gif_bytes(),
                }])
                .unwrap();
        }
        backend.apply_video_commands(&plan).unwrap();
        let frames = backend.drain_video_frame_textures();
        assert_eq!(frames.len(), 2);
        for frame in frames {
            let expected = if plan.next_streams[&frame.stream_id].seek_ms == Some(0.0) {
                [255, 0, 0, 255]
            } else {
                [0, 0, 255, 255]
            };
            assert_eq!(frame.rgba, expected);
        }
        clock.set_ms(25);
        let settled = projection(vec![("cg", "rear", 0)]);
        let plan =
            plan_video_backend_commands(&plan.next_streams, Some(&settled), &Default::default());
        backend.apply_video_commands(&plan).unwrap();
        assert_eq!(backend.diagnostics().decoded_stream_count, 2);
        assert_eq!(backend.video_frame_resources().len(), 1);
        assert_eq!(
            backend.drain_video_frame_textures()[0].rgba,
            [0, 0, 255, 255]
        );
        assert_eq!(backend.drain_video_frame_texture_releases().len(), 1);
    }

    #[test]
    fn decodes_package_loaded_gif_frame_texture() {
        let mut backend = PackageVideoBackend::new();
        let stream = stream_state(["runtime-pack", "base-pack"]);
        backend
            .apply_video_asset_loads(&[VideoBackendAssetLoad {
                stream_id: stream.id.clone(),
                resource_id: stream.decoder_resource_id.clone(),
                asset_type: stream.asset_type.clone(),
                asset_name: stream.asset_name.clone(),
                package_id: Some("runtime-pack".to_string()),
                bytes: ONE_PIXEL_GIF.to_vec(),
            }])
            .unwrap();

        backend
            .apply_video_commands(&plan_for(&stream, VideoBackendCommandKind::StartStream))
            .unwrap();

        let resources = backend.video_frame_resources();
        assert_eq!(
            resources
                .get(&stream.id)
                .map(|resource| &resource.resource_id),
            Some(&stream.texture_ring_resource_id)
        );
        let frames = backend.drain_video_frame_textures();
        assert_eq!(frames.len(), 1);
        assert_eq!(frames[0].stream_id, stream.id);
        assert_eq!(frames[0].resource_id, stream.texture_ring_resource_id);
        assert_eq!((frames[0].width, frames[0].height), (1, 1));
        assert_eq!(frames[0].rgba.len(), 4);
        assert_eq!(frames[0].owner_package_id.as_deref(), Some("runtime-pack"));
        assert_eq!(
            frames[0].required_package_ids,
            BTreeSet::from(["base-pack".to_string()])
        );
        let diagnostics = backend.diagnostics();
        assert_eq!(diagnostics.loaded_asset_count, 1);
        assert_eq!(diagnostics.resident_asset_count, 1);
        assert_eq!(diagnostics.applied_plan_count, 1);
        assert_eq!(diagnostics.applied_command_count, 1);
        assert_eq!(diagnostics.active_stream_count, 1);
        assert_eq!(diagnostics.decoded_stream_count, 1);
        assert_eq!(diagnostics.decode_failure_count, 0);
        assert_eq!(diagnostics.missing_asset_count, 0);
        assert_eq!(diagnostics.published_frame_count, 1);
        assert_eq!(diagnostics.pending_frame_count, 0);
    }

    #[test]
    fn repeated_video_start_stop_cancels_undrained_frames() {
        let mut backend = PackageVideoBackend::new();
        let stream = stream_state(["runtime-pack"]);
        for _ in 0..128 {
            backend
                .apply_video_asset_loads(&[VideoBackendAssetLoad {
                    stream_id: stream.id.clone(),
                    resource_id: stream.decoder_resource_id.clone(),
                    asset_type: stream.asset_type.clone(),
                    asset_name: stream.asset_name.clone(),
                    package_id: Some("runtime-pack".into()),
                    bytes: ONE_PIXEL_GIF.to_vec(),
                }])
                .unwrap();
            backend.start_stream(&stream);
            for _ in 0..16 {
                backend.publish_frame(&stream.id, 0);
            }
            assert_eq!(backend.pending_frames.len(), 1);
            backend.release_stream(&stream, false);
            assert!(backend.pending_frames.is_empty());
            assert!(backend.active_streams.is_empty());
            assert!(backend.loaded_assets.is_empty());
        }
        assert!(backend.drain_video_frame_textures().is_empty());
        assert_eq!(
            backend.drain_video_frame_texture_releases(),
            vec![stream.texture_ring_resource_id]
        );
    }

    #[test]
    fn ignores_unsupported_video_bytes_without_failing_frame() {
        let mut backend = PackageVideoBackend::new();
        let stream = stream_state(["runtime-pack"]);
        backend
            .apply_video_asset_loads(&[VideoBackendAssetLoad {
                stream_id: stream.id.clone(),
                resource_id: stream.decoder_resource_id.clone(),
                asset_type: stream.asset_type.clone(),
                asset_name: stream.asset_name.clone(),
                package_id: Some("runtime-pack".to_string()),
                bytes: b"not-a-gif".to_vec(),
            }])
            .unwrap();

        backend
            .apply_video_commands(&plan_for(&stream, VideoBackendCommandKind::StartStream))
            .unwrap();

        assert!(backend.video_frame_resources().is_empty());
        assert!(backend.drain_video_frame_textures().is_empty());
        let diagnostics = backend.diagnostics();
        assert_eq!(diagnostics.loaded_asset_count, 1);
        assert_eq!(diagnostics.resident_asset_count, 1);
        assert_eq!(diagnostics.applied_plan_count, 1);
        assert_eq!(diagnostics.applied_command_count, 1);
        assert_eq!(diagnostics.active_stream_count, 0);
        assert_eq!(diagnostics.decoded_stream_count, 0);
        assert_eq!(diagnostics.decode_failure_count, 1);
        assert_eq!(diagnostics.missing_asset_count, 0);
        assert_eq!(diagnostics.published_frame_count, 0);
    }

    #[test]
    fn records_missing_video_asset_attempts_without_failing_frame() {
        let mut backend = PackageVideoBackend::new();
        let stream = stream_state(["runtime-pack"]);

        backend
            .apply_video_commands(&plan_for(&stream, VideoBackendCommandKind::StartStream))
            .unwrap();

        assert!(backend.video_frame_resources().is_empty());
        assert!(backend.drain_video_frame_textures().is_empty());
        let diagnostics = backend.diagnostics();
        assert_eq!(diagnostics.loaded_asset_count, 0);
        assert_eq!(diagnostics.resident_asset_count, 0);
        assert_eq!(diagnostics.applied_plan_count, 1);
        assert_eq!(diagnostics.applied_command_count, 1);
        assert_eq!(diagnostics.active_stream_count, 0);
        assert_eq!(diagnostics.decoded_stream_count, 0);
        assert_eq!(diagnostics.decode_failure_count, 0);
        assert_eq!(diagnostics.missing_asset_count, 1);
        assert_eq!(diagnostics.published_frame_count, 0);
    }

    #[test]
    fn release_decoder_drains_texture_ring_release() {
        let mut backend = PackageVideoBackend::new();
        let stream = stream_state(["runtime-pack"]);
        backend
            .apply_video_asset_loads(&[VideoBackendAssetLoad {
                stream_id: stream.id.clone(),
                resource_id: stream.decoder_resource_id.clone(),
                asset_type: stream.asset_type.clone(),
                asset_name: stream.asset_name.clone(),
                package_id: Some("runtime-pack".to_string()),
                bytes: ONE_PIXEL_GIF.to_vec(),
            }])
            .unwrap();
        backend
            .apply_video_commands(&plan_for(&stream, VideoBackendCommandKind::StartStream))
            .unwrap();
        backend.drain_video_frame_textures();

        backend
            .apply_video_commands(&plan_for(&stream, VideoBackendCommandKind::ReleaseDecoder))
            .unwrap();

        assert!(backend.video_frame_resources().is_empty());
        assert_eq!(
            backend.drain_video_frame_texture_releases(),
            vec![stream.texture_ring_resource_id]
        );
        let diagnostics = backend.diagnostics();
        assert_eq!(diagnostics.active_stream_count, 0);
        assert_eq!(diagnostics.resident_asset_count, 0);
        assert_eq!(diagnostics.released_texture_count, 1);
        assert_eq!(diagnostics.pending_release_count, 0);
    }

    #[cfg(feature = "native-video-mp4")]
    #[test]
    fn paused_ui_video_resumes_from_its_poster_on_cached_render_ticks() {
        let clock = ManualClock::default();
        let mut backend = PackageVideoBackend::with_clock(clock.clone());
        let mut stream = stream_state(["media"]);
        stream.id = "ui:surface:clip".into();
        stream.asset_name = "media/movie.mp4".into();
        stream.paused = true;
        stream.muted = true;
        backend
            .apply_video_asset_loads(&[VideoBackendAssetLoad {
                stream_id: stream.id.clone(),
                resource_id: stream.decoder_resource_id.clone(),
                asset_type: stream.asset_type.clone(),
                asset_name: stream.asset_name.clone(),
                package_id: Some("media".into()),
                bytes: include_bytes!(concat!(
                    env!("CARGO_MANIFEST_DIR"),
                    "/../../../quaui/test/fixtures/media/movie.mp4"
                ))
                .to_vec(),
            }])
            .unwrap();
        backend
            .apply_video_commands(&plan_for(&stream, VideoBackendCommandKind::StartStream))
            .unwrap();
        let poster = backend.drain_video_frame_textures().pop().unwrap();
        assert_eq!((poster.width, poster.height), (32, 24));
        clock.set_ms(500);
        backend.tick_video_streams(&tick_plan_for(&stream).next_streams);
        assert!(backend.drain_video_frame_textures().is_empty());
        stream.paused = false;
        backend
            .apply_video_commands(&update_plan_for(&stream))
            .unwrap();
        clock.set_ms(875);
        backend.tick_video_streams(&tick_plan_for(&stream).next_streams);
        let played = backend.drain_video_frame_textures().pop().unwrap();
        assert_eq!(poster.resource_id, played.resource_id);
        assert_ne!(poster.rgba, played.rgba);
    }

    #[test]
    fn advances_gif_frames_from_renderer_frame_ticks() {
        let clock = ManualClock::default();
        let mut backend = PackageVideoBackend::with_clock(clock.clone());
        let stream = stream_state(["runtime-pack"]);
        backend
            .apply_video_asset_loads(&[VideoBackendAssetLoad {
                stream_id: stream.id.clone(),
                resource_id: stream.decoder_resource_id.clone(),
                asset_type: stream.asset_type.clone(),
                asset_name: stream.asset_name.clone(),
                package_id: Some("runtime-pack".to_string()),
                bytes: two_frame_gif_bytes(),
            }])
            .unwrap();

        backend
            .apply_video_commands(&plan_for(&stream, VideoBackendCommandKind::StartStream))
            .unwrap();
        let first_frames = backend.drain_video_frame_textures();
        assert_eq!(first_frames.len(), 1);
        assert_eq!(first_frames[0].rgba, vec![0xff, 0x00, 0x00, 0xff]);

        backend
            .apply_video_commands(&tick_plan_for(&stream))
            .unwrap();
        assert!(backend.drain_video_frame_textures().is_empty());

        clock.set_ms(25);
        backend
            .apply_video_commands(&tick_plan_for(&stream))
            .unwrap();
        let second_frames = backend.drain_video_frame_textures();
        assert_eq!(second_frames.len(), 1);
        assert_eq!(second_frames[0].rgba, vec![0x00, 0x00, 0xff, 0xff]);

        clock.set_ms(45);
        backend
            .apply_video_commands(&tick_plan_for(&stream))
            .unwrap();
        let looped_frames = backend.drain_video_frame_textures();
        assert_eq!(looped_frames.len(), 1);
        assert_eq!(looped_frames[0].rgba, vec![0xff, 0x00, 0x00, 0xff]);
    }

    #[test]
    fn honors_projected_playback_rate_when_ticking_frames() {
        let clock = ManualClock::default();
        let mut backend = PackageVideoBackend::with_clock(clock.clone());
        let mut stream = stream_state(["runtime-pack"]);
        stream.playback_rate = 2.0;
        backend
            .apply_video_asset_loads(&[VideoBackendAssetLoad {
                stream_id: stream.id.clone(),
                resource_id: stream.decoder_resource_id.clone(),
                asset_type: stream.asset_type.clone(),
                asset_name: stream.asset_name.clone(),
                package_id: Some("runtime-pack".to_string()),
                bytes: two_frame_gif_bytes(),
            }])
            .unwrap();

        backend
            .apply_video_commands(&plan_for(&stream, VideoBackendCommandKind::StartStream))
            .unwrap();
        backend.drain_video_frame_textures();

        clock.set_ms(11);
        backend
            .apply_video_commands(&tick_plan_for(&stream))
            .unwrap();
        let frames = backend.drain_video_frame_textures();

        assert_eq!(frames.len(), 1);
        assert_eq!(frames[0].rgba, vec![0x00, 0x00, 0xff, 0xff]);
    }

    #[test]
    fn starts_gif_stream_at_projected_offset_when_seek_is_absent() {
        let clock = ManualClock::default();
        let mut backend = PackageVideoBackend::with_clock(clock);
        let mut stream = stream_state(["runtime-pack"]);
        stream.offset_ms = Some(25.0);
        backend
            .apply_video_asset_loads(&[VideoBackendAssetLoad {
                stream_id: stream.id.clone(),
                resource_id: stream.decoder_resource_id.clone(),
                asset_type: stream.asset_type.clone(),
                asset_name: stream.asset_name.clone(),
                package_id: Some("runtime-pack".to_string()),
                bytes: two_frame_gif_bytes(),
            }])
            .unwrap();

        backend
            .apply_video_commands(&plan_for(&stream, VideoBackendCommandKind::StartStream))
            .unwrap();
        let frames = backend.drain_video_frame_textures();

        assert_eq!(frames.len(), 1);
        assert_eq!(frames[0].rgba, vec![0x00, 0x00, 0xff, 0xff]);
    }

    #[test]
    fn updates_gif_stream_to_projected_seek_position() {
        let clock = ManualClock::default();
        let mut backend = PackageVideoBackend::with_clock(clock);
        let mut stream = stream_state(["runtime-pack"]);
        backend
            .apply_video_asset_loads(&[VideoBackendAssetLoad {
                stream_id: stream.id.clone(),
                resource_id: stream.decoder_resource_id.clone(),
                asset_type: stream.asset_type.clone(),
                asset_name: stream.asset_name.clone(),
                package_id: Some("runtime-pack".to_string()),
                bytes: two_frame_gif_bytes(),
            }])
            .unwrap();
        backend
            .apply_video_commands(&plan_for(&stream, VideoBackendCommandKind::StartStream))
            .unwrap();
        backend.drain_video_frame_textures();

        stream.seek_ms = Some(25.0);
        backend
            .apply_video_commands(&update_plan_for(&stream))
            .unwrap();
        let frames = backend.drain_video_frame_textures();

        assert_eq!(frames.len(), 1);
        assert_eq!(frames[0].rgba, vec![0x00, 0x00, 0xff, 0xff]);
    }

    #[derive(Clone, Debug, Default)]
    struct ManualClock {
        now: Rc<Cell<Duration>>,
    }

    impl ManualClock {
        fn set_ms(&self, millis: u64) {
            self.now.set(Duration::from_millis(millis));
        }
    }

    impl NativeVideoClock for ManualClock {
        fn now(&self) -> Duration {
            self.now.get()
        }
    }

    fn two_frame_gif_bytes() -> Vec<u8> {
        let mut bytes = Vec::new();
        {
            let mut encoder = GifEncoder::new(&mut bytes);
            encoder
                .encode_frames([
                    gif_frame([0xff, 0x00, 0x00, 0xff]),
                    gif_frame([0x00, 0x00, 0xff, 0xff]),
                ])
                .unwrap();
        }
        bytes
    }

    fn gif_frame(rgba: [u8; 4]) -> Frame {
        Frame::from_parts(
            RgbaImage::from_pixel(1, 1, Rgba(rgba)),
            0,
            0,
            Delay::from_numer_denom_ms(20, 1),
        )
    }

    fn stream_state<const N: usize>(packages: [&str; N]) -> VideoBackendStreamState {
        VideoBackendStreamState {
            playback_id: None,
            id: "background:video".to_string(),
            asset_type: "video".to_string(),
            asset_name: "movies/opening.gif".to_string(),
            paused: false,
            looped: true,
            muted: true,
            volume: 1.0,
            playback_rate: 1.0,
            seek_ms: None,
            offset_ms: None,
            package_candidates: packages.into_iter().map(ToString::to_string).collect(),
            decoder_resource_id: ResourceId::from("video:decoder:video:movies/opening.gif"),
            frame_queue_resource_id: ResourceId::from("video:frame-queue:video:movies/opening.gif"),
            texture_ring_resource_id: ResourceId::from(
                "video:texture-ring:video:movies/opening.gif",
            ),
        }
    }

    fn plan_for(
        stream: &VideoBackendStreamState,
        kind: VideoBackendCommandKind,
    ) -> VideoBackendCommandPlan {
        VideoBackendCommandPlan {
            commands: vec![VideoBackendCommand {
                stream_id: stream.id.clone(),
                kind,
                stream: Some(stream.clone()),
            }],
            next_streams: Default::default(),
            skipped_asset_resource_ids: Vec::new(),
        }
    }

    fn tick_plan_for(stream: &VideoBackendStreamState) -> VideoBackendCommandPlan {
        VideoBackendCommandPlan {
            commands: Vec::new(),
            next_streams: BTreeMap::from([(stream.id.clone(), stream.clone())]),
            skipped_asset_resource_ids: Vec::new(),
        }
    }

    fn update_plan_for(stream: &VideoBackendStreamState) -> VideoBackendCommandPlan {
        VideoBackendCommandPlan {
            commands: vec![VideoBackendCommand {
                stream_id: stream.id.clone(),
                kind: VideoBackendCommandKind::UpdateStream,
                stream: Some(stream.clone()),
            }],
            next_streams: BTreeMap::from([(stream.id.clone(), stream.clone())]),
            skipped_asset_resource_ids: Vec::new(),
        }
    }
}
