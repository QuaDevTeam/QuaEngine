use crate::resources::ResourceId;

use super::super::super::NativeBackendEncoderSkipReason;
use super::super::primitive::{
    WgpuNativeRenderPrimitive, WgpuNativeRenderPrimitiveBorder, WgpuNativeRenderPrimitiveKind,
    WgpuNativeRenderTextStyle,
};
use super::color::{parse_color_literal, WgpuNativeRenderColor, WgpuNativeRenderPaintColor};

#[derive(Clone, Debug, PartialEq)]
pub enum WgpuNativeRenderPaint {
    Solid {
        color: WgpuNativeRenderPaintColor,
        literal: String,
    },
    Gradient {
        color: WgpuNativeRenderPaintColor,
        literal: String,
    },
    BoxShadow {
        color: WgpuNativeRenderPaintColor,
        literal: String,
    },
    Texture {
        resource_id: Option<ResourceId>,
        tint: WgpuNativeRenderColor,
    },
    TextureFiltered {
        resource_id: Option<ResourceId>,
        tint: WgpuNativeRenderColor,
    },
    Embed {
        resource_id: Option<ResourceId>,
        surface_id: String,
        slot_id: String,
    },
    EmbedFiltered {
        resource_id: Option<ResourceId>,
        surface_id: String,
        slot_id: String,
    },
    TextPlaceholder {
        text: String,
        color: WgpuNativeRenderPaintColor,
        literal: String,
        style: WgpuNativeRenderTextStyle,
    },
    /// Backdrop-blur pass: samples the pre-Safe-plane capture texture.
    /// Carries the physical-pixel blur radius for the shader.
    BackdropCapture {
        blur_radius: f32,
    },
    Skipped {
        reason: NativeBackendEncoderSkipReason,
        missing_resource_ids: Vec<ResourceId>,
    },
    InvalidColor {
        literal: String,
    },
    None,
}

impl WgpuNativeRenderPaint {
    pub(super) fn is_drawable(&self) -> bool {
        matches!(
            self,
            Self::Solid { .. }
                | Self::Gradient { .. }
                | Self::BoxShadow { .. }
                | Self::Texture { .. }
                | Self::TextureFiltered { .. }
                | Self::Embed { .. }
                | Self::EmbedFiltered { .. }
                | Self::TextPlaceholder { .. }
                | Self::BackdropCapture { .. }
        )
    }

    pub(super) fn has_invalid_color(&self) -> bool {
        matches!(self, Self::InvalidColor { .. })
    }
}

pub(super) fn has_active_css_color_filter(
    brightness: f64,
    saturation: f64,
    contrast: f64,
    grayscale: f64,
    sepia: f64,
    hue_rotate_radians: f64,
    invert: f64,
) -> bool {
    (brightness - 1.0).abs() > 1e-5
        || (saturation - 1.0).abs() > 1e-5
        || (contrast - 1.0).abs() > 1e-5
        || grayscale > 1e-5
        || sepia > 1e-5
        || hue_rotate_radians.abs() > 1e-5
        || invert > 1e-5
}

#[derive(Clone, Debug, PartialEq)]
pub struct WgpuNativeRenderQuadBorder {
    pub color: Option<WgpuNativeRenderPaintColor>,
    pub literal: Option<String>,
    pub width: f32,
}

#[derive(Clone, Debug, PartialEq)]
pub struct WgpuNativeRenderTextOverlay {
    pub text: String,
    pub color: WgpuNativeRenderPaintColor,
    pub literal: String,
    pub style: WgpuNativeRenderTextStyle,
}

pub(super) fn paint_from_primitive(
    primitive: &WgpuNativeRenderPrimitive,
) -> (
    WgpuNativeRenderPaint,
    f32,
    Option<WgpuNativeRenderQuadBorder>,
    Option<WgpuNativeRenderTextOverlay>,
) {
    match &primitive.kind {
        WgpuNativeRenderPrimitiveKind::Image {
            brightness,
            saturation,
            contrast,
            grayscale,
            sepia,
            hue_rotate_radians,
            invert,
            ..
        } => {
            let resource_id = texture_resource_id(primitive);
            let tint = WgpuNativeRenderColor::WHITE;
            let paint = if has_active_css_color_filter(
                *brightness,
                *saturation,
                *contrast,
                *grayscale,
                *sepia,
                *hue_rotate_radians,
                *invert,
            ) {
                WgpuNativeRenderPaint::TextureFiltered { resource_id, tint }
            } else {
                WgpuNativeRenderPaint::Texture { resource_id, tint }
            };
            (paint, 0.0, None, None)
        }
        WgpuNativeRenderPrimitiveKind::VideoFallback { .. }
        | WgpuNativeRenderPrimitiveKind::VideoFrame { .. }
        | WgpuNativeRenderPrimitiveKind::Character { .. } => (
            WgpuNativeRenderPaint::Texture {
                resource_id: texture_resource_id(primitive),
                tint: WgpuNativeRenderColor::WHITE,
            },
            0.0,
            None,
            None,
        ),
        WgpuNativeRenderPrimitiveKind::Embed {
            surface_id,
            slot_id,
            brightness,
            saturation,
            contrast,
            grayscale,
            sepia,
            hue_rotate_radians,
            invert,
            ..
        } => {
            let resource_id = texture_resource_id(primitive);
            let paint = if has_active_css_color_filter(
                *brightness,
                *saturation,
                *contrast,
                *grayscale,
                *sepia,
                *hue_rotate_radians,
                *invert,
            ) {
                WgpuNativeRenderPaint::EmbedFiltered {
                    resource_id,
                    surface_id: surface_id.clone(),
                    slot_id: slot_id.clone(),
                }
            } else {
                WgpuNativeRenderPaint::Embed {
                    resource_id,
                    surface_id: surface_id.clone(),
                    slot_id: slot_id.clone(),
                }
            };
            (paint, 0.0, None, None)
        }
        WgpuNativeRenderPrimitiveKind::Text {
            text, color, style, ..
        } => (text_paint(text, color, style), 0.0, None, None),
        WgpuNativeRenderPrimitiveKind::Panel {
            fill_color,
            corner_radius,
            border,
            ..
        } => (
            solid_paint(fill_color),
            *corner_radius as f32,
            quad_border(border),
            None,
        ),
        WgpuNativeRenderPrimitiveKind::Shadow {
            color,
            corner_radius,
            ..
        } => (box_shadow_paint(color), *corner_radius as f32, None, None),
        WgpuNativeRenderPrimitiveKind::Gradient {
            start_color,
            corner_radius,
            ..
        } => (gradient_paint(start_color), *corner_radius as f32, None, None),
        WgpuNativeRenderPrimitiveKind::UiButton {
            label,
            enabled: _,
            background_color,
            text_color,
            text_style,
            corner_radius,
            border,
        } => (
            solid_paint(background_color),
            *corner_radius as f32,
            quad_border(border),
            text_overlay(label, text_color, text_style),
        ),
        WgpuNativeRenderPrimitiveKind::UiSurface { .. } | WgpuNativeRenderPrimitiveKind::Empty => {
            (WgpuNativeRenderPaint::None, 0.0, None, None)
        }
        WgpuNativeRenderPrimitiveKind::BackdropBlur { blur_radius } => (
            WgpuNativeRenderPaint::BackdropCapture {
                blur_radius: *blur_radius as f32,
            },
            0.0,
            None,
            None,
        ),
        WgpuNativeRenderPrimitiveKind::Skipped {
            reason,
            missing_resource_ids,
        } => (
            WgpuNativeRenderPaint::Skipped {
                reason: *reason,
                missing_resource_ids: missing_resource_ids.clone(),
            },
            0.0,
            None,
            None,
        ),
    }
}

fn solid_paint(literal: &str) -> WgpuNativeRenderPaint {
    match parse_color_literal(literal) {
        Some(color) => WgpuNativeRenderPaint::Solid {
            color,
            literal: literal.to_string(),
        },
        None => WgpuNativeRenderPaint::InvalidColor {
            literal: literal.to_string(),
        },
    }
}

fn gradient_paint(literal: &str) -> WgpuNativeRenderPaint {
    match parse_color_literal(literal) {
        Some(color) => WgpuNativeRenderPaint::Gradient {
            color,
            literal: literal.to_string(),
        },
        None => WgpuNativeRenderPaint::InvalidColor {
            literal: literal.to_string(),
        },
    }
}

fn box_shadow_paint(literal: &str) -> WgpuNativeRenderPaint {
    match parse_color_literal(literal) {
        Some(color) => WgpuNativeRenderPaint::BoxShadow {
            color,
            literal: literal.to_string(),
        },
        None => WgpuNativeRenderPaint::InvalidColor {
            literal: literal.to_string(),
        },
    }
}

fn text_paint(
    text: &str,
    literal: &str,
    style: &WgpuNativeRenderTextStyle,
) -> WgpuNativeRenderPaint {
    match parse_color_literal(literal) {
        Some(color) => WgpuNativeRenderPaint::TextPlaceholder {
            text: text.to_string(),
            color,
            literal: literal.to_string(),
            style: style.clone(),
        },
        None => WgpuNativeRenderPaint::InvalidColor {
            literal: literal.to_string(),
        },
    }
}

fn text_overlay(
    text: &str,
    literal: &str,
    style: &WgpuNativeRenderTextStyle,
) -> Option<WgpuNativeRenderTextOverlay> {
    parse_color_literal(literal).map(|color| WgpuNativeRenderTextOverlay {
        text: text.to_string(),
        color,
        literal: literal.to_string(),
        style: style.clone(),
    })
}

fn quad_border(border: &WgpuNativeRenderPrimitiveBorder) -> Option<WgpuNativeRenderQuadBorder> {
    if border.width <= 0.0 {
        return None;
    }

    Some(WgpuNativeRenderQuadBorder {
        color: border.color.as_deref().and_then(parse_color_literal),
        literal: border.color.clone(),
        width: border.width as f32,
    })
}

fn texture_resource_id(primitive: &WgpuNativeRenderPrimitive) -> Option<ResourceId> {
    match &primitive.kind {
        WgpuNativeRenderPrimitiveKind::VideoFallback {
            poster_asset_name: Some(poster_asset_name),
            ..
        } => primitive
            .resource_ids
            .iter()
            .find(|resource_id| resource_asset_name(resource_id) == poster_asset_name)
            .cloned()
            .or_else(|| Some(ResourceId::from(format!("images:{poster_asset_name}")))),
        WgpuNativeRenderPrimitiveKind::VideoFrame {
            frame_resource_id, ..
        } => primitive
            .resource_ids
            .iter()
            .find(|resource_id| *resource_id == frame_resource_id)
            .cloned()
            .or_else(|| Some(frame_resource_id.clone())),
        _ => primitive.resource_ids.first().cloned(),
    }
}

fn resource_asset_name(resource_id: &ResourceId) -> &str {
    resource_id
        .as_str()
        .split_once(':')
        .map(|(_, asset_name)| asset_name)
        .unwrap_or_else(|| resource_id.as_str())
}
