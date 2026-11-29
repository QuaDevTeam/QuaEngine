use std::collections::{BTreeMap, BTreeSet};

use crate::projection::background::{
    BackgroundMode, BackgroundProjection, BackgroundVideoProjection,
};
use crate::projection::common::{is_safe_native_asset_ref, PackageProvenance};
use crate::projection::safety::{
    is_safe_native_background_origin, is_safe_native_opacity, is_safe_native_video_playback_rate,
    is_safe_native_video_volume, is_safe_optional_native_video_position_ms,
};
use crate::resources::{NativeAssetRequestPlan, ResourceId};

pub type VideoBackendStreamStateMap = BTreeMap<String, VideoBackendStreamState>;

pub const BACKGROUND_VIDEO_STREAM_ID: &str = "background:video";
const NATIVE_VIDEO_ASSET_TYPE: &str = "video";

#[derive(Clone, Debug, Default, PartialEq)]
pub struct VideoBackendCommandPlan {
    pub commands: Vec<VideoBackendCommand>,
    pub next_streams: VideoBackendStreamStateMap,
    pub skipped_asset_resource_ids: Vec<ResourceId>,
}

impl VideoBackendCommandPlan {
    pub fn is_empty(&self) -> bool {
        self.commands.is_empty()
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct VideoBackendCommand {
    pub stream_id: String,
    pub kind: VideoBackendCommandKind,
    pub stream: Option<VideoBackendStreamState>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum VideoBackendCommandKind {
    LoadAsset,
    StartStream,
    UpdateStream,
    StopStream,
    ReleaseDecoder,
}

#[derive(Clone, Debug, PartialEq)]
pub struct VideoBackendStreamState {
    pub playback_id: Option<String>,
    pub id: String,
    pub asset_type: String,
    pub asset_name: String,
    pub paused: bool,
    pub looped: bool,
    pub muted: bool,
    pub volume: f32,
    pub playback_rate: f32,
    pub seek_ms: Option<f64>,
    pub offset_ms: Option<f64>,
    pub package_candidates: BTreeSet<String>,
    pub decoder_resource_id: ResourceId,
    pub frame_queue_resource_id: ResourceId,
    pub texture_ring_resource_id: ResourceId,
}

pub fn plan_video_backend_commands(
    previous_streams: &VideoBackendStreamStateMap,
    background: Option<&BackgroundProjection>,
    assets: &NativeAssetRequestPlan,
) -> VideoBackendCommandPlan {
    plan_video_with_ui(previous_streams, background, assets, BTreeMap::new())
}

pub(crate) fn plan_video_with_ui(
    previous_streams: &VideoBackendStreamStateMap,
    background: Option<&BackgroundProjection>,
    assets: &NativeAssetRequestPlan,
    mut next_streams: VideoBackendStreamStateMap,
) -> VideoBackendCommandPlan {
    next_streams.extend(video_backend_stream_states(
        background,
        assets,
        previous_streams,
        false,
    ));
    let mut commands = Vec::new();

    for (stream_id, next) in &next_streams {
        match previous_streams.get(stream_id) {
            None => {
                commands.push(load_asset_command(next));
                commands.push(stream_command(VideoBackendCommandKind::StartStream, next));
            }
            Some(previous) if stream_identity_changed(previous, next) => {
                commands.push(stream_command(
                    VideoBackendCommandKind::StopStream,
                    previous,
                ));
                commands.push(stream_command(
                    VideoBackendCommandKind::ReleaseDecoder,
                    previous,
                ));
                commands.push(load_asset_command(next));
                commands.push(stream_command(VideoBackendCommandKind::StartStream, next));
            }
            Some(previous) if stream_playback_changed(previous, next) => {
                commands.push(stream_command(VideoBackendCommandKind::UpdateStream, next));
            }
            Some(_) => {}
        }
    }

    for (stream_id, previous) in previous_streams {
        if !next_streams.contains_key(stream_id) {
            commands.push(stream_command(
                VideoBackendCommandKind::StopStream,
                previous,
            ));
            commands.push(stream_command(
                VideoBackendCommandKind::ReleaseDecoder,
                previous,
            ));
        }
    }

    VideoBackendCommandPlan {
        commands,
        next_streams,
        skipped_asset_resource_ids: assets.skipped_resource_ids.clone(),
    }
}

pub fn plan_video_backend_package_teardown_commands(
    previous_streams: &VideoBackendStreamStateMap,
    released_resource_ids: &BTreeSet<ResourceId>,
) -> VideoBackendCommandPlan {
    let mut commands = Vec::new();
    let mut next_streams = VideoBackendStreamStateMap::new();

    for (stream_id, previous) in previous_streams {
        if stream_references_released_resource(previous, released_resource_ids) {
            commands.push(stream_command(
                VideoBackendCommandKind::StopStream,
                previous,
            ));
            commands.push(stream_command(
                VideoBackendCommandKind::ReleaseDecoder,
                previous,
            ));
        } else {
            next_streams.insert(stream_id.clone(), previous.clone());
        }
    }

    VideoBackendCommandPlan {
        commands,
        next_streams,
        skipped_asset_resource_ids: Vec::new(),
    }
}

fn video_backend_stream_states(
    background: Option<&BackgroundProjection>,
    assets: &NativeAssetRequestPlan,
    previous: &VideoBackendStreamStateMap,
    incoming: bool,
) -> VideoBackendStreamStateMap {
    let Some(background) = background else {
        return BTreeMap::new();
    };
    let mut streams = BTreeMap::new();
    let mut add = |video: &BackgroundVideoProjection| {
        if is_safe_native_asset_ref(NATIVE_VIDEO_ASSET_TYPE, &video.asset_name)
            && is_safe_native_opacity(video.opacity)
            && is_safe_native_background_origin(video.origin.as_deref())
            && is_safe_native_video_volume(video.volume)
            && is_safe_native_video_playback_rate(video.playback_rate)
            && is_safe_optional_native_video_position_ms(video.seek_ms)
            && is_safe_optional_native_video_position_ms(video.offset_ms)
        {
            let state = video_backend_stream_state(video, assets);
            streams.insert(state.id.clone(), state);
        }
    };
    if let Some(pictures) = background
        .crossfade
        .as_ref()
        .map(|f| &f.pictures)
        .or_else(|| background.shader_transition.as_ref()?.pictures.as_deref())
    {
        streams = video_backend_stream_states(Some(&pictures.from), assets, previous, false);
        streams.extend(video_backend_stream_states(
            Some(&pictures.to),
            assets,
            previous,
            true,
        ));
    } else if background.mode == BackgroundMode::Layered {
        for layer in background.layers.iter().filter(|layer| layer.visible) {
            if let Some(video) = layer.video_projection() {
                add(&video);
            }
        }
    } else if background.mode == BackgroundMode::Video {
        if let Some(video) = &background.video {
            if video.slot.is_none() {
                let scoped = video.in_base_slot();
                // Preserve a direct caller's original primary player, then retain the
                // incoming player's clock when its picture becomes the main background.
                if incoming || previous.contains_key(&scoped.stream_id()) {
                    add(&scoped);
                    return streams;
                }
            }
            add(video);
        }
    }
    streams
}

fn video_backend_stream_state(
    video: &BackgroundVideoProjection,
    assets: &NativeAssetRequestPlan,
) -> VideoBackendStreamState {
    let mut package_candidates = safe_package_ids(&video.provenance);
    if package_candidates.is_empty() {
        if let Some(request) = assets.request(NATIVE_VIDEO_ASSET_TYPE, &video.asset_name) {
            package_candidates.clone_from(&request.package_candidates);
        }
    }

    let id = video.stream_id();
    let [decoder_resource_id, frame_queue_resource_id, texture_ring_resource_id] =
        if video.slot.is_some() {
            ["decoder", "frame-queue", "texture-ring"]
                .map(|kind| ResourceId::new(format!("video:{kind}:{id}")))
        } else {
            [
                video_decoder_resource_id(&video.asset_name),
                video_frame_queue_resource_id(&video.asset_name),
                video_texture_ring_resource_id(&video.asset_name),
            ]
        };
    VideoBackendStreamState {
        playback_id: video.playback_id.clone(),
        id,
        asset_type: NATIVE_VIDEO_ASSET_TYPE.to_string(),
        asset_name: video.asset_name.clone(),
        paused: false,
        looped: video.looped.unwrap_or(false),
        muted: video.muted.unwrap_or(false),
        volume: video.volume.unwrap_or(1.0),
        playback_rate: video.playback_rate.unwrap_or(1.0),
        seek_ms: video.seek_ms,
        offset_ms: video.offset_ms,
        package_candidates,
        decoder_resource_id,
        frame_queue_resource_id,
        texture_ring_resource_id,
    }
}

pub(crate) fn ui_video_stream(
    id: String,
    media: &quaui::UiSurfaceMedia,
    provenance: &PackageProvenance,
) -> VideoBackendStreamState {
    let mut stream = video_backend_stream_state(
        &BackgroundVideoProjection::new(&media.asset_name),
        &NativeAssetRequestPlan::default(),
    );
    stream.asset_type = media.asset_type.clone();
    stream.paused = !media.autoplay;
    stream.looped = media.looped;
    stream.muted = media.muted;
    stream.volume = media.volume.unwrap_or(1.0);
    stream.playback_rate = media.playback_rate.unwrap_or(1.0);
    stream.package_candidates = provenance.package_ids();
    [
        stream.decoder_resource_id,
        stream.frame_queue_resource_id,
        stream.texture_ring_resource_id,
    ] = ui_video_resources(&id, media);
    stream.id = id;
    stream
}

pub(crate) fn ui_video_resources(id: &str, media: &quaui::UiSurfaceMedia) -> [ResourceId; 3] {
    scoped_video_resources(id, &media.asset_type, &media.asset_name)
}

fn scoped_video_resources(id: &str, asset_type: &str, asset_name: &str) -> [ResourceId; 3] {
    let source = format!("{}:{id}:{asset_type}:{asset_name}", id.len());
    ["decoder", "frame-queue", "texture-ring"]
        .map(|kind| ResourceId::new(format!("video:{kind}:{source}")))
}

fn safe_package_ids(provenance: &PackageProvenance) -> BTreeSet<String> {
    provenance.package_ids()
}

fn video_decoder_resource_id(asset_name: &str) -> ResourceId {
    ResourceId::new(format!(
        "video:decoder:{NATIVE_VIDEO_ASSET_TYPE}:{asset_name}"
    ))
}

fn video_frame_queue_resource_id(asset_name: &str) -> ResourceId {
    ResourceId::new(format!(
        "video:frame-queue:{NATIVE_VIDEO_ASSET_TYPE}:{asset_name}"
    ))
}

fn video_texture_ring_resource_id(asset_name: &str) -> ResourceId {
    ResourceId::new(format!(
        "video:texture-ring:{NATIVE_VIDEO_ASSET_TYPE}:{asset_name}"
    ))
}

fn load_asset_command(stream: &VideoBackendStreamState) -> VideoBackendCommand {
    stream_command(VideoBackendCommandKind::LoadAsset, stream)
}

fn stream_command(
    kind: VideoBackendCommandKind,
    stream: &VideoBackendStreamState,
) -> VideoBackendCommand {
    VideoBackendCommand {
        stream_id: stream.id.clone(),
        kind,
        stream: Some(stream.clone()),
    }
}

fn stream_identity_changed(
    previous: &VideoBackendStreamState,
    next: &VideoBackendStreamState,
) -> bool {
    previous.playback_id != next.playback_id
        || previous.package_candidates != next.package_candidates
        || previous.asset_type != next.asset_type
        || previous.asset_name != next.asset_name
        || previous.decoder_resource_id != next.decoder_resource_id
        || previous.frame_queue_resource_id != next.frame_queue_resource_id
        || previous.texture_ring_resource_id != next.texture_ring_resource_id
}

fn stream_playback_changed(
    previous: &VideoBackendStreamState,
    next: &VideoBackendStreamState,
) -> bool {
    previous.paused != next.paused
        || previous.looped != next.looped
        || previous.muted != next.muted
        || (previous.volume - next.volume).abs() > f32::EPSILON
        || (previous.playback_rate - next.playback_rate).abs() > f32::EPSILON
        || previous.seek_ms != next.seek_ms
        || previous.offset_ms != next.offset_ms
        || previous.package_candidates != next.package_candidates
}

fn stream_references_released_resource(
    stream: &VideoBackendStreamState,
    released_resource_ids: &BTreeSet<ResourceId>,
) -> bool {
    released_resource_ids.contains(&stream.decoder_resource_id)
        || released_resource_ids.contains(&stream.frame_queue_resource_id)
        || released_resource_ids.contains(&stream.texture_ring_resource_id)
}

#[cfg(test)]
mod tests;
