use crate::projection::audio_effects::AudioEffectProjection;
use crate::projection::common::PackageProvenance;

use serde::{Deserialize, Serialize};

use crate::projection::defaults::default_one_f32;

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioEqBandProjection {
    #[serde(default)]
    #[serde(rename = "type")]
    pub band_type: Option<String>,
    pub frequency: f64,
    #[serde(default)]
    pub gain_db: Option<f64>,
    #[serde(default)]
    pub q: Option<f64>,
    #[serde(default)]
    pub detune: Option<f64>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioAutomationPointProjection {
    pub at: f64,
    pub value: f64,
    #[serde(default)]
    pub easing: Option<String>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioAutomationCurveProjection {
    pub points: Vec<AudioAutomationPointProjection>,
    #[serde(default)]
    pub duration: Option<f64>,
    #[serde(default)]
    #[serde(rename = "loop")]
    pub looped: bool,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioAutomationProjection {
    pub target: String,
    pub property_path: String,
    pub curve: AudioAutomationCurveProjection,
}

/// Ordered, renderer-only linear processing stages: track, channel bus, master.
#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioProcessingStageProjection {
    pub id: String,
    #[serde(default)]
    pub gain_db: f64,
    #[serde(default)]
    pub eq: Vec<AudioEqBandProjection>,
    #[serde(default)]
    pub automation: Vec<AudioAutomationProjection>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioListenerProjection {
    #[serde(default)]
    pub position_x: f64,
    #[serde(default)]
    pub position_y: f64,
    #[serde(default)]
    pub position_z: f64,
    #[serde(default)]
    pub forward_x: f64,
    #[serde(default)]
    pub forward_y: f64,
    #[serde(default = "default_neg_one_f64")]
    pub forward_z: f64,
    #[serde(default)]
    pub up_x: f64,
    #[serde(default = "default_one_f64")]
    pub up_y: f64,
    #[serde(default)]
    pub up_z: f64,
}

impl Default for AudioListenerProjection {
    fn default() -> Self {
        Self {
            position_x: 0.0,
            position_y: 0.0,
            position_z: 0.0,
            forward_x: 0.0,
            forward_y: 0.0,
            forward_z: -1.0,
            up_x: 0.0,
            up_y: 1.0,
            up_z: 0.0,
        }
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioSpatialProjection {
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_hrtf_string")]
    pub panning_model: String,
    #[serde(default = "default_inverse_string")]
    pub distance_model: String,
    #[serde(default)]
    pub x: f64,
    #[serde(default)]
    pub y: f64,
    #[serde(default = "default_neg_one_f64")]
    pub z: f64,
    #[serde(default)]
    pub orientation_x: f64,
    #[serde(default)]
    pub orientation_y: f64,
    #[serde(default = "default_one_f64")]
    pub orientation_z: f64,
    #[serde(default = "default_one_f64")]
    pub ref_distance: f64,
    #[serde(default = "default_max_distance_f64")]
    pub max_distance: f64,
    #[serde(default = "default_one_f64")]
    pub rolloff_factor: f64,
    #[serde(default = "default_cone_angle_f64")]
    pub cone_inner_angle: f64,
    #[serde(default = "default_cone_angle_f64")]
    pub cone_outer_angle: f64,
    #[serde(default)]
    pub cone_outer_gain: f64,
    #[serde(default)]
    pub baked_binaural: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub room: Option<AudioRoomProjection>,
}

/// Acoustics of the scene's place, at the level of one track.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioRoomProjection {
    pub size_meters: f64,
    pub decay_ms: f64,
    pub damping: f64,
    pub level: f64,
}

impl Default for AudioSpatialProjection {
    fn default() -> Self {
        Self {
            enabled: true,
            panning_model: default_hrtf_string(),
            distance_model: default_inverse_string(),
            x: 0.0,
            y: 0.0,
            z: -1.0,
            orientation_x: 0.0,
            orientation_y: 0.0,
            orientation_z: 1.0,
            ref_distance: 1.0,
            max_distance: 10_000.0,
            rolloff_factor: 1.0,
            cone_inner_angle: 360.0,
            cone_outer_angle: 360.0,
            cone_outer_gain: 0.0,
            baked_binaural: false,
            room: None,
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum AudioTrackKind {
    Bgm,
    Voice,
    Sfx,
    Ambient,
    #[serde(skip_deserializing)]
    Ui,
}

impl AudioTrackKind {
    pub fn resource_prefix(self) -> &'static str {
        match self {
            Self::Bgm => "bgm",
            Self::Voice => "voice",
            Self::Sfx => "sfx",
            Self::Ambient => "ambient",
            Self::Ui => "ui",
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum AudioTrackPlaybackState {
    Playing,
    Paused,
    Stopping,
    Stopped,
}

impl Default for AudioTrackPlaybackState {
    fn default() -> Self {
        Self::Playing
    }
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum AudioTrackLoadMode {
    Buffered,
    Streamed,
}

impl Default for AudioTrackLoadMode {
    fn default() -> Self {
        Self::Buffered
    }
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioTrackMemoryEstimate {
    #[serde(default)]
    pub buffer_cpu_bytes: u64,
    #[serde(default)]
    pub stream_cpu_bytes: u64,
    #[serde(default)]
    pub handle_cpu_bytes: u64,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioTrackProjection {
    pub id: String,
    pub kind: AudioTrackKind,
    pub asset_name: String,
    #[serde(default = "default_audio_asset_type")]
    pub asset_type: String,
    #[serde(default)]
    pub load_mode: AudioTrackLoadMode,
    #[serde(default)]
    pub playback_state: AudioTrackPlaybackState,
    #[serde(default)]
    pub looped: bool,
    #[serde(default = "default_one_f32")]
    pub volume: f32,
    #[serde(default = "default_one_f32")]
    pub playback_rate: f32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fade_in_ms: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fade_out_ms: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub crossfade_ms: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub play_at: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub delay_ms: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seek_ms: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub offset_ms: Option<f64>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub processing: Vec<AudioProcessingStageProjection>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub effects: Vec<AudioEffectProjection>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub spatial: Option<AudioSpatialProjection>,
    #[serde(default)]
    pub memory: AudioTrackMemoryEstimate,
    #[serde(default, skip_serializing_if = "PackageProvenance::is_empty")]
    pub provenance: PackageProvenance,
}

impl AudioTrackProjection {
    pub fn new(id: impl Into<String>, kind: AudioTrackKind, asset_name: impl Into<String>) -> Self {
        Self {
            id: id.into(),
            kind,
            asset_name: asset_name.into(),
            asset_type: kind.resource_prefix().to_string(),
            load_mode: AudioTrackLoadMode::Buffered,
            playback_state: AudioTrackPlaybackState::Playing,
            looped: false,
            volume: 1.0,
            playback_rate: 1.0,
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
            memory: AudioTrackMemoryEstimate::default(),
            provenance: PackageProvenance::default(),
        }
    }

    pub fn streamed(mut self) -> Self {
        self.load_mode = AudioTrackLoadMode::Streamed;
        self
    }

    pub fn memory(mut self, memory: AudioTrackMemoryEstimate) -> Self {
        self.memory = memory;
        self
    }

    pub fn with_provenance(mut self, provenance: PackageProvenance) -> Self {
        self.provenance = provenance;
        self
    }
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioProjection {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub listener: Option<AudioListenerProjection>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tracks: Vec<AudioTrackProjection>,
}

impl AudioProjection {
    pub fn new(tracks: Vec<AudioTrackProjection>) -> Self {
        Self {
            listener: None,
            tracks,
        }
    }
}

fn default_audio_asset_type() -> String {
    "bgm".to_string()
}

fn default_true() -> bool {
    true
}

fn default_one_f64() -> f64 {
    1.0
}

fn default_neg_one_f64() -> f64 {
    -1.0
}

fn default_max_distance_f64() -> f64 {
    10_000.0
}

fn default_cone_angle_f64() -> f64 {
    360.0
}

fn default_hrtf_string() -> String {
    "hrtf".to_string()
}

fn default_inverse_string() -> String {
    "inverse".to_string()
}
