use std::collections::BTreeMap;

use crate::projection::ui::{UiIntentProjection, UiSurfaceControlProjection};
use crate::resources::ResourceId;
use serde_json::Value;

use super::command::LogicalRect;
use super::composite::ColorMatrix;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MediaFit {
    Cover,
    Contain,
    Fill,
    None,
    ScaleDown,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct MediaOrigin {
    pub x: f64,
    pub y: f64,
}

impl Default for MediaOrigin {
    fn default() -> Self {
        Self { x: 0.5, y: 0.5 }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct ImageDrawParams {
    pub sampling: ImageSampling,
    pub asset_type: String,
    pub asset_name: String,
    pub fit: MediaFit,
    pub origin: MediaOrigin,
    pub source: LogicalRect,
    pub rotation_degrees: f64,
    /// CSS color filters of this picture alone, applied while sampling it.
    /// Needs the default `sampling`; other pictures use a composite group.
    pub color_matrix: Option<ColorMatrix>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct ImageSampling {
    /// Texel coordinates, independent of stage dimensions or DPR.
    pub frame: Option<LogicalRect>,
    pub flip_horizontal: bool,
    pub nine_slice: Option<NineSliceDrawParams>,
    /// Tile the fitted picture horizontally and vertically over the bounds, as
    /// `background-repeat` does.
    pub repeat: Option<[bool; 2]>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct NineSliceDrawParams {
    /// Top, right, bottom, left, in source texels.
    pub slice: [f64; 4],
    /// Top, right, bottom, left, in logical stage units.
    pub width: [f64; 4],
    pub repeat: bool,
    pub fill: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct VideoDrawParams {
    pub asset_type: String,
    pub asset_name: String,
    pub frame_resource_id: Option<ResourceId>,
    pub poster_asset_name: Option<String>,
    pub looped: Option<bool>,
    pub muted: Option<bool>,
    pub volume: Option<f32>,
    pub playback_rate: Option<f32>,
    pub seek_ms: Option<f64>,
    pub offset_ms: Option<f64>,
    pub fit: MediaFit,
    pub origin: MediaOrigin,
    pub source: LogicalRect,
    pub fallback_reason: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CharacterAnchor {
    Left,
    Center,
    Right,
}

#[derive(Clone, Debug, PartialEq)]
pub struct CharacterDrawParams {
    pub character_id: String,
    pub character_name: String,
    pub sprite_asset_name: String,
    pub expression: Option<String>,
    pub anchor: CharacterAnchor,
    pub scale: f64,
    pub rotation_degrees: f64,
    /// Mirrors the sprite horizontally when true. Equivalent to CSS
    /// `transform: scaleX(-1)`. Uniform negative character scale instead
    /// rotates positive bounds by 180 degrees, matching Web `scale(...)`.
    pub flip_horizontal: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TextAlign {
    Left,
    Center,
    Right,
    Justify,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum FontWeightDrawParam {
    Number(u16),
    Keyword(String),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FontStyleDrawParam {
    Normal,
    Italic,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TextDecorationDrawParam {
    None,
    Underline,
    LineThrough,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TextOverflowDrawParam {
    Clip,
    Ellipsis,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TextTransformDrawParam {
    None,
    Uppercase,
    Lowercase,
    Capitalize,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WhiteSpaceDrawParam {
    Normal,
    NoWrap,
    Pre,
    PreLine,
    PreWrap,
}

#[derive(Clone, Debug, PartialEq)]
pub struct TextDrawParams {
    pub inline: Option<InlineTextDrawParams>,
    pub text: String,
    pub font_family: Vec<String>,
    pub font_size: f64,
    pub font_style: FontStyleDrawParam,
    pub font_weight: Option<FontWeightDrawParam>,
    pub letter_spacing: f64,
    pub line_height: f64,
    pub align: TextAlign,
    pub text_decoration: TextDecorationDrawParam,
    pub text_overflow: TextOverflowDrawParam,
    pub text_transform: TextTransformDrawParam,
    pub white_space: WhiteSpaceDrawParam,
    pub color: String,
    pub blur_radius: f64,
    pub padding: EdgeInsetsDrawParam,
    pub role: String,
    pub rotation_degrees: f64,
}

/// Renderer-only blocks of CSS inline-block spans, retained until QPK font metrics are available.
#[derive(Clone, Debug, PartialEq)]
pub struct InlineTextDrawParams {
    pub blocks: Vec<InlineTextBlock>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct InlineTextBlock {
    pub style: InlineTextStyle,
    pub runs: Vec<InlineTextRun>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct InlineTextRun {
    pub text: String,
    /// Revealed UTF-8 prefix; layout/shaping always uses the full text.
    pub visible_bytes: usize,
    pub style: InlineTextStyle,
}

#[derive(Clone, Debug, PartialEq)]
pub struct InlineTextStyle {
    pub letter_spacing: f64,
    pub normal_line_height: bool,
    pub align: TextAlign,
    pub font_family: Vec<String>,
    pub font_size: f64,
    pub font_weight: Option<FontWeightDrawParam>,
    pub line_height: f64,
    pub color: String,
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct EdgeInsetsDrawParam {
    pub top: f64,
    pub right: f64,
    pub bottom: f64,
    pub left: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct BorderDrawParams {
    pub color: Option<String>,
    pub width: f64,
}

impl Default for BorderDrawParams {
    fn default() -> Self {
        Self {
            color: None,
            width: 0.0,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct PanelDrawParams {
    pub role: String,
    pub corner_radius: f64,
    pub fill_color: String,
    pub border: BorderDrawParams,
    pub padding: EdgeInsetsDrawParam,
    pub intent: Option<RendererIntent>,
    pub rotation_degrees: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ShadowDrawStyle {
    Outer,
    Inset,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ShadowDrawParams {
    pub role: String,
    pub source_bounds: LogicalRect,
    pub offset_x: f64,
    pub offset_y: f64,
    pub blur_radius: f64,
    pub spread_radius: f64,
    pub corner_radius: f64,
    pub color: String,
    pub style: ShadowDrawStyle,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GradientDrawKind {
    Linear,
    Radial,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GradientDrawRadialShape {
    Circle,
    Ellipse,
}

#[derive(Clone, Debug, PartialEq)]
pub struct GradientDrawParams {
    pub role: String,
    pub kind: GradientDrawKind,
    pub start_color: String,
    pub end_color: String,
    pub angle_degrees: f64,
    pub center_x: f64,
    pub center_y: f64,
    pub radius: f64,
    pub radial_shape: GradientDrawRadialShape,
    pub start_offset: f64,
    pub end_offset: f64,
    /// The first and last segments extend the edge stop colors outside the
    /// authored stop interval, matching CSS color-stop fixup behavior.
    pub fill_before_start: bool,
    pub fill_after_end: bool,
    pub corner_radius: f64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RendererIntent {
    pub event: String,
    pub choice_id: Option<String>,
    pub element_id: Option<String>,
    pub action: Option<String>,
    pub metadata: BTreeMap<String, Value>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum UiControlPartsDrawParam {
    Range {
        progress_command_id: String,
        thumb_command_id: String,
        thumb_halo_command_id: Option<String>,
        value_command_id: String,
    },
    Select {
        chevron_command_id: String,
        value_command_id: String,
    },
    Switch {
        track_command_id: String,
        thumb_command_id: String,
        value_command_id: String,
    },
}

/// A form control. [`quaui::controls`] says what input does to it.
#[derive(Clone, Debug, PartialEq)]
pub struct UiControlDrawParam {
    /// The authored control, with only the intents that are safe to send.
    pub control: UiSurfaceControlProjection,
    /// The overlay and node that send its intents.
    pub element_id: String,
    /// The commands that show the value of a slider, select or switch.
    pub parts: Option<UiControlPartsDrawParam>,
}

impl UiControlDrawParam {
    /// Marks the control as hit. What it sends depends on what the input does.
    pub(crate) fn pressed(&self) -> RendererIntent {
        let options = self.control.options();
        let shown = options.get(self.control.selected_index());
        let intent = shown.map(|option| option.intent.clone());
        self.intent(intent.unwrap_or_else(|| UiIntentProjection::new("")))
    }

    pub fn intent(&self, intent: UiIntentProjection) -> RendererIntent {
        RendererIntent {
            event: intent.event,
            choice_id: intent.choice_id,
            element_id: Some(self.element_id.clone()),
            action: intent.action,
            metadata: intent.metadata.into_iter().collect(),
        }
    }

    pub fn is_text_field(&self) -> bool {
        matches!(self.control, UiSurfaceControlProjection::TextField { .. })
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct UiNodeEventsDrawParam {
    pub key_down: Option<RendererIntent>,
    pub pointer_down: Option<RendererIntent>,
    pub pointer_up: Option<RendererIntent>,
    pub pointer_move: Option<RendererIntent>,
    pub pointer_enter: Option<RendererIntent>,
    pub pointer_leave: Option<RendererIntent>,
    pub scroll: Option<RendererIntent>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct UiButtonDrawParams {
    pub label: String,
    pub enabled: bool,
    pub role: String,
    pub background_color: String,
    pub text_color: String,
    pub corner_radius: f64,
    pub border: BorderDrawParams,
    pub font_family: Vec<String>,
    pub font_size: f64,
    pub font_style: FontStyleDrawParam,
    pub font_weight: Option<FontWeightDrawParam>,
    pub letter_spacing: f64,
    pub line_height: f64,
    pub align: TextAlign,
    pub text_decoration: TextDecorationDrawParam,
    pub text_overflow: TextOverflowDrawParam,
    pub text_transform: TextTransformDrawParam,
    pub white_space: WhiteSpaceDrawParam,
    pub padding: EdgeInsetsDrawParam,
    pub intent: Option<RendererIntent>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct UiSurfaceDrawParams {
    pub element_id: String,
    pub surface_key: Option<String>,
    pub render_mode: String,
    pub overlay_stack: String,
    pub interactive: bool,
    pub intent: Option<RendererIntent>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub enum EmbedAlphaMode {
    #[default]
    Premultiplied,
    Straight,
    Opaque,
}

#[derive(Clone, Debug, PartialEq)]
pub struct EmbedDrawParams {
    pub surface_id: String,
    pub slot_id: String,
    pub embed_type: Option<String>,
    pub src: Option<String>,
    pub fit: MediaFit,
    pub origin: MediaOrigin,
    pub rotation_degrees: f64,
    pub flip_horizontal: bool,
    pub flip_vertical: bool,
    /// CSS color filters of this picture alone, applied while sampling it.
    pub color_matrix: Option<ColorMatrix>,
}

/// Parameters for a CSS `backdrop-filter: blur(r)` pass.  The draw command
/// covers the region to blur; `blur_radius` is in logical pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct BackdropBlurDrawParams {
    pub blur_radius: f64,
    /// Turns the blurred area, not the picture behind it.
    pub rotation_degrees: f64,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub enum DrawCommandParams {
    Image(ImageDrawParams),
    Embed(EmbedDrawParams),
    Video(VideoDrawParams),
    Character(CharacterDrawParams),
    Text(TextDrawParams),
    Panel(PanelDrawParams),
    Shadow(ShadowDrawParams),
    Gradient(GradientDrawParams),
    UiButton(UiButtonDrawParams),
    UiSurface(UiSurfaceDrawParams),
    BackdropBlur(BackdropBlurDrawParams),
    #[default]
    None,
}

impl DrawCommandParams {
    /// How far the draw itself is turned clockwise about its center, inside
    /// any composite group.
    pub fn rotation_degrees(&self) -> f64 {
        let degrees = match self {
            Self::Image(params) => params.rotation_degrees,
            Self::Embed(params) => params.rotation_degrees,
            Self::Character(params) => params.rotation_degrees,
            Self::Panel(params) => params.rotation_degrees,
            Self::BackdropBlur(params) => params.rotation_degrees,
            _ => 0.0,
        };
        if degrees.is_finite() {
            degrees
        } else {
            0.0
        }
    }
}
