use crate::projection::audio::{AudioTrackMemoryEstimate, AudioTrackProjection};
use crate::projection::background::layout::resolved_media_origin_str;
use crate::projection::character::CharacterPosition;
use crate::projection::ui::{
    UiOverlayProjection, UiSurfaceBackgroundPositionProjection, UiSurfaceEdgeInsetsProjection,
    UiSurfaceNodeProjection, UiSurfaceNodeRect, UiSurfaceResolvedStyle,
};

pub(crate) const MAX_NATIVE_BACKGROUND_LOGICAL_COORDINATE: f64 = 1_000_000.0;
pub(crate) const MAX_NATIVE_BACKGROUND_LOGICAL_DIMENSION: f64 = 1_000_000.0;
pub(crate) const MAX_NATIVE_BACKGROUND_SCALE: f64 = 1_000.0;
pub(crate) const MAX_NATIVE_BACKGROUND_ROTATION_DEGREES: f64 = 360_000.0;
pub(crate) const MAX_NATIVE_VIDEO_PLAYBACK_RATE: f32 = 16.0;
pub(crate) const MAX_NATIVE_VIDEO_POSITION_MS: f64 = 24.0 * 60.0 * 60.0 * 1000.0;

pub(crate) const MAX_NATIVE_CHARACTER_LOGICAL_COORDINATE: f64 = 1_000_000.0;
pub(crate) const MAX_NATIVE_CHARACTER_LOGICAL_DIMENSION: f64 = 1_000_000.0;
pub(crate) const MAX_NATIVE_CHARACTER_PERCENT: f64 = 100_000.0;
pub(crate) const MAX_NATIVE_CHARACTER_SCALE: f64 = 1_000.0;
pub(crate) const MAX_NATIVE_CHARACTER_ROTATION_DEGREES: f64 = 360_000.0;

pub(crate) const MAX_NATIVE_Z_INDEX: i32 = 1_000_000;
pub(crate) const MAX_NATIVE_STACK_PRIORITY: i32 = 1_000;
pub(crate) const MAX_NATIVE_AUDIO_TRACK_CPU_BYTES: u64 = 2 * 1024 * 1024 * 1024;
pub(crate) const MAX_NATIVE_AUDIO_DURATION_MS: f64 = 24.0 * 60.0 * 60.0 * 1000.0;
pub(crate) const MAX_NATIVE_AUDIO_TIMESTAMP_MS: f64 = 8_640_000_000_000.0;
pub(crate) const MAX_NATIVE_AUDIO_VOLUME: f32 = 16.0;

pub(crate) const MAX_NATIVE_UI_LOGICAL_COORDINATE: f64 = 1_000_000.0;
pub(crate) const MAX_NATIVE_UI_LOGICAL_DIMENSION: f64 = 1_000_000.0;
pub(crate) const MAX_NATIVE_UI_SCROLL_OFFSET: f64 = 1_000_000.0;
pub(crate) use quaui::paint::{
    is_safe_native_ui_style_logical_value, MAX_NATIVE_UI_STYLE_LOGICAL_VALUE,
};
const MAX_NATIVE_UI_SCALE: f64 = 1_000.0;
pub(crate) const MAX_NATIVE_UI_TRANSITION_DURATION_MS: f64 = 5_000.0;
pub(crate) const MAX_NATIVE_RICH_TEXT_LOGICAL_VALUE: f64 = 1_000_000.0;
pub(crate) const MAX_NATIVE_TEXT_PAYLOAD_BYTES: usize = 64 * 1024;
pub(crate) const MAX_NATIVE_COLOR_LITERAL_BYTES: usize = 128;

pub(crate) fn is_safe_native_opacity(value: f32) -> bool {
    value.is_finite() && (0.0..=1.0).contains(&value)
}

pub(crate) fn is_safe_native_background_geometry(
    x: f64,
    y: f64,
    width: Option<f64>,
    height: Option<f64>,
    scale: f64,
) -> bool {
    is_safe_coordinate(x, MAX_NATIVE_BACKGROUND_LOGICAL_COORDINATE)
        && is_safe_coordinate(y, MAX_NATIVE_BACKGROUND_LOGICAL_COORDINATE)
        && is_safe_optional_dimension(width, MAX_NATIVE_BACKGROUND_LOGICAL_DIMENSION)
        && is_safe_optional_dimension(height, MAX_NATIVE_BACKGROUND_LOGICAL_DIMENSION)
        && scale.is_finite()
        && scale > 0.0
        && scale <= MAX_NATIVE_BACKGROUND_SCALE
}

pub(crate) fn is_safe_native_background_rotation(rotation: f64) -> bool {
    rotation.is_finite() && rotation.abs() <= MAX_NATIVE_BACKGROUND_ROTATION_DEGREES
}

pub(crate) fn is_safe_native_background_origin(origin: Option<&str>) -> bool {
    let Some(origin) = origin else {
        return true;
    };
    let trimmed = origin.trim();
    !trimmed.is_empty()
        && trimmed == origin
        && origin.len() <= 64
        && !origin.chars().any(char::is_control)
        && !origin.contains(['?', '#', '/', '\\'])
        && !origin.contains("..")
        && !has_uri_scheme(origin)
        && resolved_media_origin_str(origin).is_some()
}

pub(crate) fn is_safe_native_video_volume(value: Option<f32>) -> bool {
    value.is_none_or(is_safe_native_opacity)
}

pub(crate) fn is_safe_native_video_playback_rate(value: Option<f32>) -> bool {
    value.is_none_or(|value| {
        value.is_finite() && value > 0.0 && value <= MAX_NATIVE_VIDEO_PLAYBACK_RATE
    })
}

pub(crate) fn is_safe_optional_native_video_position_ms(value: Option<f64>) -> bool {
    value.is_none_or(|value| {
        value.is_finite() && value >= 0.0 && value <= MAX_NATIVE_VIDEO_POSITION_MS
    })
}

pub(crate) fn is_safe_native_character_position(position: &CharacterPosition) -> bool {
    is_safe_optional_coordinate(position.x, MAX_NATIVE_CHARACTER_LOGICAL_COORDINATE)
        && is_safe_optional_coordinate(position.y, MAX_NATIVE_CHARACTER_LOGICAL_COORDINATE)
        && is_safe_optional_coordinate(position.x_percent, MAX_NATIVE_CHARACTER_PERCENT)
        && is_safe_optional_coordinate(position.y_percent, MAX_NATIVE_CHARACTER_PERCENT)
        && position.scale.is_none_or(|scale| {
            // Negative scale is the flip signal; abs() gives the render scale.
            scale.is_finite() && scale != 0.0 && scale.abs() <= MAX_NATIVE_CHARACTER_SCALE
        })
        && position.rotation.is_none_or(|rotation| {
            rotation.is_finite() && rotation.abs() <= MAX_NATIVE_CHARACTER_ROTATION_DEGREES
        })
        && is_safe_optional_dimension(position.width, MAX_NATIVE_CHARACTER_LOGICAL_DIMENSION)
        && is_safe_optional_dimension(position.height, MAX_NATIVE_CHARACTER_LOGICAL_DIMENSION)
}

pub(crate) fn is_safe_native_z_index(value: i32) -> bool {
    (-MAX_NATIVE_Z_INDEX..=MAX_NATIVE_Z_INDEX).contains(&value)
}

pub(crate) fn is_safe_native_stack_priority(value: i32) -> bool {
    (-MAX_NATIVE_STACK_PRIORITY..=MAX_NATIVE_STACK_PRIORITY).contains(&value)
}

pub(crate) fn is_safe_native_ui_overlay_numbers(overlay: &UiOverlayProjection) -> bool {
    overlay
        .stack_priority
        .is_none_or(is_safe_native_stack_priority)
        && overlay.z_index.is_none_or(is_safe_native_z_index)
        && overlay.scene.as_ref().is_none_or(|scene| {
            scene.overlay.as_ref().is_none_or(|scene_overlay| {
                scene_overlay
                    .stack_priority
                    .is_none_or(is_safe_native_stack_priority)
                    && scene_overlay.z_index.is_none_or(is_safe_native_z_index)
            })
        })
}

pub(crate) fn is_safe_native_ui_surface_node_numbers(node: &UiSurfaceNodeProjection) -> bool {
    is_safe_native_ui_rect(&node.bounds)
        && is_safe_native_z_index(node.z_index)
        && is_safe_native_opacity(node.opacity)
        && is_safe_native_ui_scroll_offset(node.scroll_offset_x)
        && is_safe_native_ui_scroll_offset(node.scroll_offset_y)
        && is_safe_native_ui_style_numbers(&node.style)
        && node.state_styles.values().all(|state| {
            is_safe_native_ui_rect(&state.bounds) && is_safe_native_ui_style_numbers(&state.style)
        })
        && node.runs.iter().all(|run| {
            is_safe_native_ui_style_numbers(&run.painted_style(&Default::default(), None))
        })
        && node.transitions.iter().all(|transition| {
            transition.duration_ms.is_finite()
                && (0.0..=MAX_NATIVE_UI_TRANSITION_DURATION_MS).contains(&transition.duration_ms)
        })
}

pub(crate) fn is_safe_native_ui_scale(value: f64) -> bool {
    value.is_finite() && value > 0.0 && value <= MAX_NATIVE_UI_SCALE
}

pub(crate) fn is_safe_native_ui_rect(rect: &UiSurfaceNodeRect) -> bool {
    is_safe_coordinate(rect.x, MAX_NATIVE_UI_LOGICAL_COORDINATE)
        && is_safe_coordinate(rect.y, MAX_NATIVE_UI_LOGICAL_COORDINATE)
        && is_safe_dimension(rect.width, MAX_NATIVE_UI_LOGICAL_DIMENSION)
        && is_safe_dimension(rect.height, MAX_NATIVE_UI_LOGICAL_DIMENSION)
}

pub(crate) fn is_safe_native_ui_scroll_offset(value: f64) -> bool {
    is_safe_coordinate(value, MAX_NATIVE_UI_SCROLL_OFFSET)
}

pub(crate) fn is_safe_native_ui_style_numbers(style: &UiSurfaceResolvedStyle) -> bool {
    style.opacity.is_none_or(is_safe_native_opacity)
        && is_safe_native_ui_background_position(style.background_position)
        && style.scale.is_none_or(|scale| {
            is_safe_native_ui_scale(scale.x) && is_safe_native_ui_scale(scale.y)
        })
        && is_safe_native_ui_gradient(style.background_gradient.as_ref())
        && is_safe_optional_logical_value(style.border_radius, MAX_NATIVE_UI_STYLE_LOGICAL_VALUE)
        && is_safe_optional_logical_value(style.border_width, MAX_NATIVE_UI_STYLE_LOGICAL_VALUE)
        && is_safe_optional_logical_value(style.border_top_width, MAX_NATIVE_UI_STYLE_LOGICAL_VALUE)
        && is_safe_optional_logical_value(
            style.border_right_width,
            MAX_NATIVE_UI_STYLE_LOGICAL_VALUE,
        )
        && is_safe_optional_logical_value(
            style.border_bottom_width,
            MAX_NATIVE_UI_STYLE_LOGICAL_VALUE,
        )
        && is_safe_optional_logical_value(
            style.border_left_width,
            MAX_NATIVE_UI_STYLE_LOGICAL_VALUE,
        )
        && is_safe_optional_logical_value(style.font_size, MAX_NATIVE_UI_STYLE_LOGICAL_VALUE)
        && is_safe_optional_logical_value(style.letter_spacing, MAX_NATIVE_UI_STYLE_LOGICAL_VALUE)
        && is_safe_optional_logical_value(style.line_height, MAX_NATIVE_UI_STYLE_LOGICAL_VALUE)
        && is_safe_native_ui_padding(style.padding)
}

fn is_safe_native_ui_gradient(
    gradient: Option<&crate::projection::ui::UiSurfaceGradientProjection>,
) -> bool {
    let Some(gradient) = gradient else {
        return true;
    };
    let geometry_is_safe = match gradient.kind {
        crate::projection::ui::UiSurfaceGradientKindProjection::Linear => gradient
            .angle_degrees
            .is_some_and(|angle| angle.is_finite() && angle.abs() <= 360_000.0),
        crate::projection::ui::UiSurfaceGradientKindProjection::Radial => {
            gradient.center_x.is_some_and(is_safe_normalized_value)
                && gradient.center_y.is_some_and(is_safe_normalized_value)
                && gradient
                    .radius
                    .is_some_and(|radius| radius.is_finite() && radius > 0.0 && radius <= 2.0)
                && gradient.shape.is_some()
        }
    };
    if !geometry_is_safe || !(2..=8).contains(&gradient.stops.len()) {
        return false;
    }

    let mut previous_position = None;
    gradient.stops.iter().all(|stop| {
        let is_safe = is_safe_native_color_literal(&stop.color)
            && is_safe_normalized_value(stop.position)
            && previous_position.is_none_or(|previous| stop.position > previous);
        previous_position = Some(stop.position);
        is_safe
    })
}

pub(crate) fn is_safe_native_audio_track_numbers(track: &AudioTrackProjection) -> bool {
    crate::projection::audio_processing::valid_audio_processing(&track.processing)
        && crate::projection::audio_effects::valid_audio_effects(&track.effects)
        && track
            .spatial
            .as_ref()
            .is_none_or(crate::projection::audio_processing::valid_audio_spatial)
        && is_safe_native_video_playback_rate(Some(track.playback_rate))
        && track.volume.is_finite()
        && (0.0..=MAX_NATIVE_AUDIO_VOLUME).contains(&track.volume)
        && is_safe_optional_audio_duration_ms(track.duration_ms)
        && is_safe_optional_audio_duration_ms(track.fade_in_ms)
        && is_safe_optional_audio_duration_ms(track.fade_out_ms)
        && is_safe_optional_audio_duration_ms(track.crossfade_ms)
        && is_safe_optional_audio_timestamp_ms(track.play_at)
        && is_safe_optional_audio_duration_ms(track.delay_ms)
        && is_safe_optional_audio_duration_ms(track.seek_ms)
        && is_safe_optional_audio_duration_ms(track.offset_ms)
        && is_safe_native_audio_memory(&track.memory)
}

pub(crate) fn is_safe_native_audio_memory(memory: &AudioTrackMemoryEstimate) -> bool {
    memory.buffer_cpu_bytes <= MAX_NATIVE_AUDIO_TRACK_CPU_BYTES
        && memory.stream_cpu_bytes <= MAX_NATIVE_AUDIO_TRACK_CPU_BYTES
        && memory.handle_cpu_bytes <= MAX_NATIVE_AUDIO_TRACK_CPU_BYTES
}

pub(crate) fn is_safe_optional_audio_duration_ms(value: Option<f64>) -> bool {
    value.is_none_or(|value| {
        value.is_finite() && value >= 0.0 && value <= MAX_NATIVE_AUDIO_DURATION_MS
    })
}

pub(crate) fn is_safe_optional_audio_timestamp_ms(value: Option<f64>) -> bool {
    value.is_none_or(|value| {
        value.is_finite() && value >= 0.0 && value <= MAX_NATIVE_AUDIO_TIMESTAMP_MS
    })
}

pub(crate) fn is_safe_native_text_payload(text: &str) -> bool {
    is_safe_native_text_payload_bytes(text.len())
        && !has_unsupported_native_text_control_character(text)
}

pub(crate) fn is_safe_native_text_payload_bytes(bytes: usize) -> bool {
    bytes <= MAX_NATIVE_TEXT_PAYLOAD_BYTES
}

pub(crate) fn has_unsupported_native_text_control_character(text: &str) -> bool {
    text.chars()
        .any(|character| character.is_control() && !matches!(character, '\n' | '\r' | '\t'))
}

pub(crate) fn is_safe_native_color_literal(color: &str) -> bool {
    let trimmed = color.trim();
    !trimmed.is_empty()
        && trimmed == color
        && color.len() <= MAX_NATIVE_COLOR_LITERAL_BYTES
        && !color.chars().any(char::is_control)
        && (is_hex_color_literal(color)
            || is_basic_color_keyword(color)
            || is_rgb_color_function(color, "rgb", 3)
            || is_rgb_color_function(color, "rgba", 4))
}

pub(crate) fn is_transparent_native_color_literal(color: &str) -> bool {
    let trimmed = color.trim();
    if trimmed.eq_ignore_ascii_case("transparent") {
        return true;
    }
    if let Some(hex) = trimmed.strip_prefix('#') {
        if hex.len() == 4 && hex.chars().all(|c| c.is_ascii_hexdigit()) {
            return hex.as_bytes()[3] == b'0';
        }
        if hex.len() == 8 && hex.chars().all(|c| c.is_ascii_hexdigit()) {
            return &hex[6..8] == "00";
        }
    }
    let lower = trimmed.to_ascii_lowercase();
    if (lower.starts_with("rgba(") || lower.starts_with("hsla(")) && lower.ends_with(')') {
        let body = &trimmed[5..trimmed.len() - 1];
        if let Some(alpha) = body.split(',').nth(3).map(str::trim) {
            return parse_native_color_alpha(alpha).is_some_and(|value| value <= 0.0);
        }
    }
    false
}

pub(crate) fn is_safe_native_font_family_name(font_family: &str) -> bool {
    let trimmed = font_family.trim();
    if trimmed.is_empty()
        || trimmed != font_family
        || font_family.chars().any(char::is_control)
        || has_uri_scheme(font_family)
        || font_family.contains([':', '?', '#'])
        || font_family.starts_with('/')
        || is_forbidden_native_payload_reference(font_family)
    {
        return false;
    }

    let normalized = font_family.replace('\\', "/");
    !normalized.split('/').any(|segment| segment == "..")
        && !font_family.contains("..")
        && !font_family.contains(['/', '\\'])
}

pub(crate) fn is_safe_native_rich_text_logical_value(value: f64) -> bool {
    value.is_finite() && value > 0.0 && value <= MAX_NATIVE_RICH_TEXT_LOGICAL_VALUE
}

fn is_safe_optional_coordinate(value: Option<f64>, max_abs: f64) -> bool {
    value.is_none_or(|value| is_safe_coordinate(value, max_abs))
}

fn is_safe_coordinate(value: f64, max_abs: f64) -> bool {
    value.is_finite() && value.abs() <= max_abs
}

fn is_safe_optional_dimension(value: Option<f64>, max: f64) -> bool {
    value.is_none_or(|value| is_safe_dimension(value, max))
}

fn is_safe_dimension(value: f64, max: f64) -> bool {
    value.is_finite() && value >= 0.0 && value <= max
}

fn is_safe_optional_logical_value(value: Option<f64>, max: f64) -> bool {
    value.is_none_or(|value| is_safe_logical_value(value, max))
}

fn is_safe_logical_value(value: f64, max: f64) -> bool {
    value.is_finite() && value >= 0.0 && value <= max
}

fn is_safe_native_ui_background_position(
    value: Option<UiSurfaceBackgroundPositionProjection>,
) -> bool {
    value.is_none_or(|position| {
        is_safe_normalized_value(position.x) && is_safe_normalized_value(position.y)
    })
}

fn is_safe_native_ui_padding(value: Option<UiSurfaceEdgeInsetsProjection>) -> bool {
    value.is_none_or(|padding| {
        is_safe_logical_value(padding.top, MAX_NATIVE_UI_STYLE_LOGICAL_VALUE)
            && is_safe_logical_value(padding.right, MAX_NATIVE_UI_STYLE_LOGICAL_VALUE)
            && is_safe_logical_value(padding.bottom, MAX_NATIVE_UI_STYLE_LOGICAL_VALUE)
            && is_safe_logical_value(padding.left, MAX_NATIVE_UI_STYLE_LOGICAL_VALUE)
    })
}

fn is_safe_normalized_value(value: f64) -> bool {
    value.is_finite() && (0.0..=1.0).contains(&value)
}

fn has_uri_scheme(value: &str) -> bool {
    let Some(index) = value.find(':') else {
        return false;
    };
    let scheme = &value[..index];
    !scheme.is_empty()
        && scheme.chars().enumerate().all(|(index, char)| {
            if index == 0 {
                char.is_ascii_alphabetic()
            } else {
                char.is_ascii_alphanumeric() || matches!(char, '+' | '-' | '.')
            }
        })
}

fn is_hex_color_literal(color: &str) -> bool {
    let Some(hex) = color.strip_prefix('#') else {
        return false;
    };
    matches!(hex.len(), 3 | 4 | 6 | 8) && hex.chars().all(|char| char.is_ascii_hexdigit())
}

fn is_basic_color_keyword(color: &str) -> bool {
    matches!(
        color.to_ascii_lowercase().as_str(),
        "aqua"
            | "black"
            | "blue"
            | "currentcolor"
            | "fuchsia"
            | "gray"
            | "green"
            | "lime"
            | "maroon"
            | "navy"
            | "olive"
            | "orange"
            | "purple"
            | "red"
            | "silver"
            | "teal"
            | "transparent"
            | "white"
            | "yellow"
    )
}

fn is_rgb_color_function(color: &str, function_name: &str, expected_parts: usize) -> bool {
    let prefix = format!("{function_name}(");
    let lower = color.to_ascii_lowercase();
    if !lower.starts_with(&prefix) || !color.ends_with(')') {
        return false;
    }
    let body = &color[prefix.len()..color.len() - 1];
    let parts = body.split(',').map(str::trim).collect::<Vec<_>>();
    if parts.len() != expected_parts {
        return false;
    }
    parts.iter().take(3).copied().all(is_rgb_color_channel)
        && match parts.get(3).copied() {
            Some(alpha) => parse_native_color_alpha(alpha).is_some(),
            None => true,
        }
}

fn is_rgb_color_channel(value: &str) -> bool {
    has_unsigned_decimal_syntax(value)
        && matches!(
            value.parse::<f64>(),
            Ok(number) if number.is_finite() && (0.0..=255.0).contains(&number)
        )
}

/// Shared by projection validation, interaction interpolation and GPU paint.
/// Opaque alpha may be formatted as `1.0000` by a transition; accepting only
/// the spelling `1` silently drops the button and its label during animation.
pub(crate) fn parse_native_color_alpha(value: &str) -> Option<f64> {
    let decimal = has_unsigned_decimal_syntax(value)
        || value.strip_prefix('.').is_some_and(|fraction| {
            !fraction.is_empty() && fraction.chars().all(|ch| ch.is_ascii_digit())
        });
    if !decimal {
        return None;
    }
    value
        .parse::<f64>()
        .ok()
        .filter(|number| number.is_finite() && (0.0..=1.0).contains(number))
}

fn has_unsigned_decimal_syntax(value: &str) -> bool {
    let Some((first, rest)) = value.split_once('.') else {
        return !value.is_empty() && value.chars().all(|char| char.is_ascii_digit());
    };
    !first.is_empty()
        && !rest.is_empty()
        && first.chars().all(|char| char.is_ascii_digit())
        && rest.chars().all(|char| char.is_ascii_digit())
}

fn is_forbidden_native_payload_reference(value: &str) -> bool {
    let normalized = value
        .split_once(['?', '#'])
        .map(|(base, _)| base)
        .unwrap_or(value)
        .to_ascii_lowercase();
    FORBIDDEN_NATIVE_PAYLOAD_EXTENSIONS.iter().any(|extension| {
        normalized.ends_with(extension) || normalized.contains(&format!("{extension}/"))
    })
}

const FORBIDDEN_NATIVE_PAYLOAD_EXTENSIONS: [&str; 17] = [
    ".dylib",
    ".so",
    ".dll",
    ".framework",
    ".bundle",
    ".node",
    ".wasm",
    ".wasi",
    ".exe",
    ".msi",
    ".app",
    ".pkg",
    ".deb",
    ".rpm",
    ".appimage",
    ".jar",
    ".class",
];
