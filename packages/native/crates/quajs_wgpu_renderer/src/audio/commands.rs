use std::collections::{BTreeMap, BTreeSet};

use crate::projection::audio::{
    AudioListenerProjection, AudioProcessingStageProjection, AudioProjection,
    AudioSpatialProjection, AudioTrackKind, AudioTrackLoadMode, AudioTrackPlaybackState,
    AudioTrackProjection,
};
use crate::projection::audio_effects::AudioEffectProjection;
use crate::projection::common::{
    insert_unique_safe_native_dispatch_identifier, is_safe_native_asset_ref,
    is_safe_native_dispatch_identifier,
};
use crate::projection::safety::is_safe_native_audio_track_numbers;
use crate::resources::{NativeAssetRequestPlan, ResourceId};

pub type AudioBackendTrackStateMap = BTreeMap<String, AudioBackendTrackState>;

#[derive(Clone, Debug, Default, PartialEq)]
pub struct AudioBackendCommandPlan {
    pub commands: Vec<AudioBackendCommand>,
    pub next_tracks: AudioBackendTrackStateMap,
    pub skipped_asset_resource_ids: Vec<ResourceId>,
}

impl AudioBackendCommandPlan {
    pub fn is_empty(&self) -> bool {
        self.commands.is_empty()
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct AudioBackendCommand {
    pub track_id: String,
    pub kind: AudioBackendCommandKind,
    pub track: Option<AudioBackendTrackState>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum AudioBackendCommandKind {
    LoadAsset,
    StartTrack,
    UpdateTrack,
    StopTrack,
    ReleaseHandle,
}

#[derive(Clone, Debug, PartialEq)]
pub struct AudioBackendTrackState {
    pub id: String,
    pub kind: AudioTrackKind,
    pub asset_type: String,
    pub asset_name: String,
    pub load_mode: AudioTrackLoadMode,
    pub playback_state: AudioTrackPlaybackState,
    pub looped: bool,
    pub volume: f32,
    pub playback_rate: f32,
    pub duration_ms: Option<f64>,
    pub fade_in_ms: Option<f64>,
    pub fade_out_ms: Option<f64>,
    pub crossfade_ms: Option<f64>,
    pub play_at: Option<f64>,
    pub delay_ms: Option<f64>,
    pub seek_ms: Option<f64>,
    pub offset_ms: Option<f64>,
    pub processing: Vec<AudioProcessingStageProjection>,
    pub effects: Vec<AudioEffectProjection>,
    pub spatial: Option<AudioSpatialProjection>,
    pub listener: Option<AudioListenerProjection>,
    pub package_candidates: BTreeSet<String>,
    pub media_resource_id: ResourceId,
    pub handle_resource_id: ResourceId,
}

pub fn plan_audio_backend_commands(
    previous_tracks: &AudioBackendTrackStateMap,
    audio: Option<&AudioProjection>,
    assets: &NativeAssetRequestPlan,
) -> AudioBackendCommandPlan {
    let next_tracks = audio_backend_track_states(audio, assets);
    let mut commands = Vec::new();

    for (track_id, next) in &next_tracks {
        match previous_tracks.get(track_id) {
            None => {
                commands.push(load_asset_command(next));
                commands.push(track_command(AudioBackendCommandKind::StartTrack, next));
            }
            Some(previous) if track_identity_changed(previous, next) => {
                commands.push(track_command(AudioBackendCommandKind::StopTrack, previous));
                commands.push(track_command(
                    AudioBackendCommandKind::ReleaseHandle,
                    previous,
                ));
                commands.push(load_asset_command(next));
                commands.push(track_command(AudioBackendCommandKind::StartTrack, next));
            }
            Some(previous) if track_playback_changed(previous, next) => {
                commands.push(track_command(AudioBackendCommandKind::UpdateTrack, next));
            }
            Some(_) => {}
        }
    }

    for (track_id, previous) in previous_tracks {
        if !next_tracks.contains_key(track_id) {
            commands.push(track_command(AudioBackendCommandKind::StopTrack, previous));
            commands.push(track_command(
                AudioBackendCommandKind::ReleaseHandle,
                previous,
            ));
        }
    }

    AudioBackendCommandPlan {
        commands,
        next_tracks,
        skipped_asset_resource_ids: assets.skipped_resource_ids.clone(),
    }
}

pub fn plan_audio_backend_package_teardown_commands(
    previous_tracks: &AudioBackendTrackStateMap,
    released_resource_ids: &BTreeSet<ResourceId>,
) -> AudioBackendCommandPlan {
    let mut commands = Vec::new();
    let mut next_tracks = AudioBackendTrackStateMap::new();

    for (track_id, previous) in previous_tracks {
        if track_references_released_resource(previous, released_resource_ids) {
            commands.push(track_command(AudioBackendCommandKind::StopTrack, previous));
            commands.push(track_command(
                AudioBackendCommandKind::ReleaseHandle,
                previous,
            ));
        } else {
            next_tracks.insert(track_id.clone(), previous.clone());
        }
    }

    AudioBackendCommandPlan {
        commands,
        next_tracks,
        skipped_asset_resource_ids: Vec::new(),
    }
}

fn audio_backend_track_states(
    audio: Option<&AudioProjection>,
    assets: &NativeAssetRequestPlan,
) -> AudioBackendTrackStateMap {
    let Some(audio) = audio else {
        return BTreeMap::new();
    };

    let listener = audio
        .listener
        .as_ref()
        .filter(|l| crate::projection::audio_processing::valid_audio_listener(l));
    let mut seen_track_ids = BTreeSet::new();
    let mut states = BTreeMap::new();
    for track in &audio.tracks {
        if matches!(track.playback_state, AudioTrackPlaybackState::Stopped)
            || !is_safe_native_dispatch_identifier(&track.id)
            || !is_safe_native_asset_ref(&track.asset_type, &track.asset_name)
            || !is_safe_native_audio_track_numbers(track)
        {
            continue;
        }
        if !insert_unique_safe_native_dispatch_identifier(&mut seen_track_ids, &track.id) {
            continue;
        }
        let state = audio_backend_track_state(track, listener, assets);
        states.insert(state.id.clone(), state);
    }
    states
}

fn audio_backend_track_state(
    track: &AudioTrackProjection,
    listener: Option<&AudioListenerProjection>,
    assets: &NativeAssetRequestPlan,
) -> AudioBackendTrackState {
    let package_candidates = assets
        .request(&track.asset_type, &track.asset_name)
        .map(|request| request.package_candidates.clone())
        .unwrap_or_else(|| track.provenance.package_ids());

    AudioBackendTrackState {
        id: track.id.clone(),
        kind: track.kind,
        asset_type: track.asset_type.clone(),
        asset_name: track.asset_name.clone(),
        load_mode: track.load_mode,
        playback_state: track.playback_state,
        looped: track.looped,
        volume: track.volume,
        playback_rate: track.playback_rate,
        duration_ms: track.duration_ms,
        fade_in_ms: track.fade_in_ms,
        fade_out_ms: track.fade_out_ms,
        crossfade_ms: track.crossfade_ms,
        play_at: track.play_at,
        delay_ms: track.delay_ms,
        seek_ms: track.seek_ms,
        offset_ms: track.offset_ms,
        processing: track.processing.clone(),
        effects: track.effects.clone(),
        spatial: track.spatial.clone(),
        listener: listener.cloned(),
        package_candidates,
        media_resource_id: media_resource_id(track),
        handle_resource_id: handle_resource_id(track),
    }
}

fn media_resource_id(track: &AudioTrackProjection) -> ResourceId {
    let resource_kind = match track.load_mode {
        AudioTrackLoadMode::Buffered => "buffer",
        AudioTrackLoadMode::Streamed => "stream",
    };

    ResourceId::new(format!(
        "audio:{resource_kind}:{}:{}:{}",
        track.kind.resource_prefix(),
        track.asset_type,
        track.asset_name
    ))
}

fn handle_resource_id(track: &AudioTrackProjection) -> ResourceId {
    ResourceId::new(format!(
        "audio:handle:{}:{}:{}",
        track.kind.resource_prefix(),
        track.kind.resource_prefix(),
        track.id
    ))
}

fn load_asset_command(track: &AudioBackendTrackState) -> AudioBackendCommand {
    track_command(AudioBackendCommandKind::LoadAsset, track)
}

fn track_command(
    kind: AudioBackendCommandKind,
    track: &AudioBackendTrackState,
) -> AudioBackendCommand {
    AudioBackendCommand {
        track_id: track.id.clone(),
        kind,
        track: Some(track.clone()),
    }
}

fn track_identity_changed(
    previous: &AudioBackendTrackState,
    next: &AudioBackendTrackState,
) -> bool {
    previous.kind != next.kind
        || previous.asset_type != next.asset_type
        || previous.asset_name != next.asset_name
        || previous.load_mode != next.load_mode
        || previous.media_resource_id != next.media_resource_id
        || previous.handle_resource_id != next.handle_resource_id
}

fn track_playback_changed(
    previous: &AudioBackendTrackState,
    next: &AudioBackendTrackState,
) -> bool {
    previous.playback_state != next.playback_state
        || previous.playback_rate != next.playback_rate
        || previous.looped != next.looped
        || (previous.volume - next.volume).abs() > f32::EPSILON
        || previous.duration_ms != next.duration_ms
        || previous.fade_in_ms != next.fade_in_ms
        || previous.fade_out_ms != next.fade_out_ms
        || previous.crossfade_ms != next.crossfade_ms
        || previous.play_at != next.play_at
        || previous.delay_ms != next.delay_ms
        || previous.seek_ms != next.seek_ms
        || previous.offset_ms != next.offset_ms
        || previous.processing != next.processing
        || previous.effects != next.effects
        || previous.spatial != next.spatial
        || previous.listener != next.listener
        || previous.package_candidates != next.package_candidates
}

fn track_references_released_resource(
    track: &AudioBackendTrackState,
    released_resource_ids: &BTreeSet<ResourceId>,
) -> bool {
    released_resource_ids.contains(&track.media_resource_id)
        || released_resource_ids.contains(&track.handle_resource_id)
}

#[cfg(test)]
mod tests;
