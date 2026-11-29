use crate::projection::common::PackageProvenance;

use serde::{Deserialize, Serialize};

use crate::projection::defaults::{default_one_f32, default_one_f64, default_true};

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundFilterProjection {
    #[serde(default = "default_one_f64")]
    pub brightness: f64,
    #[serde(default = "default_one_f64")]
    pub saturate: f64,
    #[serde(default)]
    pub blur: f64,
    #[serde(default = "default_one_f64")]
    pub contrast: f64,
    #[serde(default)]
    pub grayscale: f64,
    #[serde(default)]
    pub sepia: f64,
    #[serde(default)]
    pub hue_rotate: f64,
    #[serde(default)]
    pub invert: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub drop_shadow: Option<String>,
}

impl Default for BackgroundFilterProjection {
    fn default() -> Self {
        Self {
            brightness: 1.0,
            saturate: 1.0,
            blur: 0.0,
            contrast: 1.0,
            grayscale: 0.0,
            sepia: 0.0,
            hue_rotate: 0.0,
            invert: 0.0,
            drop_shadow: None,
        }
    }
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundMaskProjection {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asset_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asset_type: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub position: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repeat: Option<String>,
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundCompositionProjection {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blend_mode: Option<String>,
    #[serde(default)]
    pub isolation: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub filter: Option<BackgroundFilterProjection>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mask: Option<BackgroundMaskProjection>,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum BackgroundMode {
    Image,
    Video,
    Layered,
    /// Catch-all for future or unknown modes; serde deserialises any
    /// unrecognised string here instead of returning an error.
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum BackgroundFit {
    Cover,
    Contain,
    Fill,
    None,
    ScaleDown,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundProjection {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub crossfade: Option<Box<BackgroundCrossfade>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preparation_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shader_transition: Option<BackgroundShaderProjection>,
    pub mode: BackgroundMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub character_lighting:
        Option<crate::projection::character::lighting::CharacterLightingProjection>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asset_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asset_type: Option<String>,
    #[serde(default = "default_background_fit")]
    pub fit: BackgroundFit,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height: Option<f64>,
    #[serde(default)]
    pub x: f64,
    #[serde(default)]
    pub y: f64,
    #[serde(default = "default_one_f64")]
    pub scale: f64,
    #[serde(default)]
    pub rotation: f64,
    #[serde(default = "default_one_f32")]
    pub opacity: f32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub composition: Option<BackgroundCompositionProjection>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub layers: Vec<BackgroundLayerProjection>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub video: Option<BackgroundVideoProjection>,
    #[serde(default, skip_serializing_if = "PackageProvenance::is_empty")]
    pub provenance: PackageProvenance,
}

impl Default for BackgroundProjection {
    fn default() -> Self {
        Self {
            crossfade: None,
            preparation_id: None,
            shader_transition: None,
            mode: BackgroundMode::Image,
            character_lighting: None,
            asset_name: None,
            asset_type: None,
            fit: BackgroundFit::Cover,
            origin: None,
            width: None,
            height: None,
            x: 0.0,
            y: 0.0,
            scale: 1.0,
            rotation: 0.0,
            opacity: 1.0,
            composition: None,
            layers: Vec::new(),
            video: None,
            provenance: PackageProvenance::default(),
        }
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundLayerProjection {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub video: Option<BackgroundVideoProjection>,
    pub id: String,
    pub asset_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asset_type: Option<String>,
    #[serde(default = "default_true")]
    pub visible: bool,
    #[serde(default = "default_background_fit")]
    pub fit: BackgroundFit,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height: Option<f64>,
    #[serde(default)]
    pub x: f64,
    #[serde(default)]
    pub y: f64,
    #[serde(default = "default_one_f64")]
    pub scale: f64,
    #[serde(default)]
    pub rotation: f64,
    #[serde(default = "default_one_f32")]
    pub opacity: f32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub composition: Option<BackgroundCompositionProjection>,
    #[serde(default)]
    pub z_index: i32,
    #[serde(default, skip_serializing_if = "PackageProvenance::is_empty")]
    pub provenance: PackageProvenance,
}

impl BackgroundLayerProjection {
    pub(crate) fn video_projection(&self) -> Option<BackgroundVideoProjection> {
        if self.asset_type.as_deref() != Some("video") {
            return None;
        }
        let mut video = self
            .video
            .clone()
            .unwrap_or_else(|| BackgroundVideoProjection::new(&self.asset_name));
        video.asset_name.clone_from(&self.asset_name);
        video
            .slot
            .get_or_insert_with(|| format!("layer:{}", self.id));
        if video.provenance.is_empty() {
            video.provenance = self.provenance.clone();
        }
        Some(video)
    }

    pub fn new(id: impl Into<String>, asset_name: impl Into<String>) -> Self {
        Self {
            id: id.into(),
            video: None,
            asset_name: asset_name.into(),
            asset_type: None,
            visible: true,
            fit: BackgroundFit::Cover,
            origin: None,
            width: None,
            height: None,
            x: 0.0,
            y: 0.0,
            scale: 1.0,
            rotation: 0.0,
            opacity: 1.0,
            composition: None,
            z_index: 0,
            provenance: PackageProvenance::default(),
        }
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundVideoProjection {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slot: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub playback_id: Option<String>,
    pub asset_name: String,
    #[serde(default, rename = "loop", skip_serializing_if = "Option::is_none")]
    pub looped: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub muted: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub volume: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub playback_rate: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seek_ms: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub offset_ms: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub poster: Option<String>,
    #[serde(default = "default_background_fit")]
    pub fit: BackgroundFit,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin: Option<String>,
    #[serde(default = "default_one_f32")]
    pub opacity: f32,
    #[serde(default, skip_serializing_if = "PackageProvenance::is_empty")]
    pub provenance: PackageProvenance,
}

impl BackgroundVideoProjection {
    pub(crate) fn in_base_slot(&self) -> Self {
        let mut scoped = self.clone();
        scoped.slot = Some("base".into());
        scoped
    }

    /// Identifies a player across temporary paint IDs and separates simultaneous plays.
    pub(crate) fn stream_id(&self) -> String {
        let Some(slot) = &self.slot else {
            return crate::video::BACKGROUND_VIDEO_STREAM_ID.into();
        };
        use std::fmt::Write;
        let mut id = String::from(crate::video::BACKGROUND_VIDEO_STREAM_ID);
        for part in [
            slot.as_str(),
            &self.asset_name,
            self.playback_id.as_deref().unwrap_or(""),
            self.provenance.safe_content_package_id().unwrap_or(""),
        ] {
            id.push(':');
            for byte in part.bytes() {
                if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_') {
                    id.push(char::from(byte));
                } else {
                    write!(id, "%{byte:02x}").unwrap();
                }
            }
        }
        id
    }

    pub fn new(asset_name: impl Into<String>) -> Self {
        Self {
            slot: None,
            playback_id: None,
            asset_name: asset_name.into(),
            looped: None,
            muted: None,
            volume: None,
            playback_rate: None,
            seek_ms: None,
            offset_ms: None,
            poster: None,
            fit: BackgroundFit::Cover,
            origin: None,
            opacity: 1.0,
            provenance: PackageProvenance::default(),
        }
    }
}

fn default_background_fit() -> BackgroundFit {
    BackgroundFit::Cover
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundShaderProjection {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pictures: Option<Box<BackgroundTransitionPictures>>,
    pub shader: BackgroundShaderDefinition,
    pub progress: f32,
    pub incoming_layer_ids: Vec<String>,
}
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct BackgroundShaderDefinition {
    pub wgsl: String,
    #[serde(default)]
    pub params: [f32; 4],
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct BackgroundCrossfade {
    pub progress: f32,
    #[serde(flatten)]
    pub pictures: BackgroundTransitionPictures,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct BackgroundTransitionPictures {
    pub from: BackgroundProjection,
    pub to: BackgroundProjection,
}
