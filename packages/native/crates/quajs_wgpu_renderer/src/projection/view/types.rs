use std::collections::BTreeMap;

use crate::projection::{
    audio::AudioProjection, background::BackgroundProjection, character::CharacterProjection,
    choices::ChoiceSetProjection, common::PackageProvenance,
    defaults::{default_one_f32, default_true}, dialogue::DialogueProjection,
    effects::EffectProjection, plugins::PluginProjection,
    scene_transition::SceneTransitionProjection, ui::UiProjection,
};

use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum EmbedLayerPlane {
    Scene,
    Subject,
    #[default]
    Stage,
    Safe,
    Overlay,
    Screen,
}

impl EmbedLayerPlane {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Scene => "scene",
            Self::Subject => "subject",
            Self::Stage => "stage",
            Self::Safe => "safe",
            Self::Overlay => "overlay",
            Self::Screen => "screen",
        }
    }

    pub fn to_render_plane(self) -> crate::render_graph::RenderPlane {
        match self {
            Self::Scene => crate::render_graph::RenderPlane::Scene,
            Self::Subject => crate::render_graph::RenderPlane::Subject,
            Self::Stage => crate::render_graph::RenderPlane::Stage,
            Self::Safe => crate::render_graph::RenderPlane::Safe,
            Self::Overlay => crate::render_graph::RenderPlane::Overlay,
            Self::Screen => crate::render_graph::RenderPlane::Screen,
        }
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EmbedLayerProjection {
    pub id: String,
    #[serde(rename = "type", default, skip_serializing_if = "Option::is_none")]
    pub embed_type: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub src: Option<String>,
    #[serde(default)]
    pub plane: EmbedLayerPlane,
    #[serde(default = "default_true")]
    pub visible: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub x: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub y: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub x_percent: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub y_percent: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub anchor_x: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub anchor_y: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scale: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scale_x: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scale_y: Option<f64>,
    #[serde(default)]
    pub rotation: f64,
    #[serde(default = "default_one_f32")]
    pub opacity: f32,
    #[serde(default)]
    pub z_index: i32,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub props: BTreeMap<String, serde_json::Value>,
    #[serde(default, skip_serializing_if = "PackageProvenance::is_empty")]
    pub provenance: PackageProvenance,
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewProjection {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub layer_shaders: Vec<RenderLayerShader>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stage: Option<crate::projection::motion::MotionProjection>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub camera: Option<crate::projection::motion::MotionProjection>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scene_transition: Option<SceneTransitionProjection>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub background: Option<BackgroundProjection>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub characters: Vec<CharacterProjection>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub embed_layers: Vec<EmbedLayerProjection>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dialogue: Option<DialogueProjection>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub effects: Vec<EffectProjection>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub choices: Option<ChoiceSetProjection>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ui: Option<UiProjection>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub audio: Option<AudioProjection>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plugins: Option<PluginProjection>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct RenderLayerShader {
    pub id: String,
    pub target: ShaderTarget,
    #[serde(flatten)]
    pub shader: quaui::LayerShader,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ShaderTarget {
    Plane {
        id: crate::render_graph::RenderPlane,
    },
    Element {
        id: String,
    },
    Group {
        id: String,
    },
    Node {
        overlay: String,
        id: String,
    },
}
