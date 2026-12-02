use crate::render_graph::DrawCommandKind;

use super::record::{NativeResourceKind, ResourceId};

pub(crate) fn infer_resource_kind(
    resource_id: &ResourceId,
    command_kind: DrawCommandKind,
) -> NativeResourceKind {
    let resource_id_value = resource_id.as_str();
    if resource_id_value.starts_with("video:texture-ring:") {
        return NativeResourceKind::VideoTextureRing;
    }
    if resource_id_value.starts_with("video:frame-queue:") {
        return NativeResourceKind::VideoFrameQueue;
    }
    if resource_id_value.starts_with("video:decoder:") {
        return NativeResourceKind::VideoDecoder;
    }

    match resource_prefix(resource_id) {
        Some(
            "image" | "images" | "character" | "characters" | "sprite" | "sprites" | "texture"
            | "textures",
        ) => NativeResourceKind::Texture,
        Some("video" | "videos") => NativeResourceKind::VideoDecoder,
        Some("audio" | "bgm" | "voice" | "sfx" | "ambient") => NativeResourceKind::AudioBuffer,
        Some("font" | "fonts") => NativeResourceKind::FontFace,
        Some("glyph" | "glyphs") => NativeResourceKind::GlyphAtlas,
        Some("qui" | "ui" | "surface" | "surfaces") => NativeResourceKind::UiAst,
        Some("qss" | "style" | "styles") => NativeResourceKind::QssStyle,
        Some("token" | "tokens") => NativeResourceKind::TokenTable,
        Some("embed") => NativeResourceKind::EmbedSurface,
        _ => infer_resource_kind_from_command(command_kind),
    }
}

pub(crate) fn is_missing_resource_kind_draw_blocking(kind: NativeResourceKind) -> bool {
    !matches!(
        kind,
        NativeResourceKind::FontFace
            | NativeResourceKind::GlyphAtlas
            | NativeResourceKind::QssStyle
            | NativeResourceKind::TokenTable
            | NativeResourceKind::EmbedSurface
    )
}

fn infer_resource_kind_from_command(command_kind: DrawCommandKind) -> NativeResourceKind {
    match command_kind {
        DrawCommandKind::Image | DrawCommandKind::NineSlice => NativeResourceKind::Texture,
        DrawCommandKind::Embed => NativeResourceKind::EmbedSurface,
        DrawCommandKind::VideoFrame => NativeResourceKind::VideoDecoder,
        DrawCommandKind::Text | DrawCommandKind::RichText => NativeResourceKind::FontFace,
        DrawCommandKind::UiSurface => NativeResourceKind::UiAst,
        _ => NativeResourceKind::Other,
    }
}

fn resource_prefix(resource_id: &ResourceId) -> Option<&str> {
    resource_id
        .as_str()
        .split_once(':')
        .map(|(prefix, _)| prefix)
}

#[cfg(test)]
mod tests;
