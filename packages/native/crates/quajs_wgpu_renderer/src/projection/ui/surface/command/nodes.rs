use crate::projection::common::{
    embed_candidate_resource_ids, is_safe_native_asset_name, is_safe_native_asset_ref,
    is_safe_native_dispatch_identifier,
};
use crate::projection::safety::is_safe_native_text_payload;
use crate::projection::typography::font_family_resource_ids;
use crate::render_graph::{
    BorderDrawParams, DrawCommand, DrawCommandKind, DrawCommandParams, EmbedDrawParams,
    EmbedSurfaceDescriptor, ImageDrawParams, LogicalRect, MediaFit, MediaOrigin, PanelDrawParams,
    RenderPlane, RendererIntent, TextAlign, TextDrawParams, UiButtonDrawParams,
    WhiteSpaceDrawParam,
};
use crate::resources::ResourceId;

use super::super::super::style::{
    resolve_background_color, resolve_border_color, resolve_border_edges, resolve_border_radius,
    resolve_border_width, resolve_font_family, resolve_font_size, resolve_font_style,
    resolve_font_weight, resolve_letter_spacing, resolve_line_height, resolve_object_fit,
    resolve_object_position, resolve_padding, resolve_text_align, resolve_text_color,
    resolve_text_decoration, resolve_text_overflow, resolve_text_transform, resolve_white_space,
};
use super::super::super::types::{
    UiOverlayProjection, UiSurfaceControlProjection, UiSurfaceNodeProjection,
    UiSurfaceResolvedStyle,
};
use super::super::helpers::{renderer_intent, StageNode};

pub(super) fn button_node_command(
    overlay: &UiOverlayProjection,
    node: &StageNode<'_>,
    command_id: String,
    bounds: LogicalRect,
) -> Option<DrawCommand> {
    let label = node.text.as_deref().unwrap_or_default();
    if !is_safe_native_text_payload(label) {
        return None;
    }

    let font_family = resolve_font_family(&node.style);
    let intent = node
        .intent
        .as_ref()
        .and_then(|intent| renderer_intent(overlay, node, intent));
    let enabled = intent.is_some();

    Some(
        DrawCommand::new(
            command_id,
            RenderPlane::Screen,
            DrawCommandKind::UiSurface,
            bounds,
        )
        .interactive(enabled)
        .resources(font_family_resource_ids(&font_family))
        .params(DrawCommandParams::UiButton(UiButtonDrawParams {
            label: own_text(node),
            enabled,
            role: "ui-button".to_string(),
            background_color: resolve_background_color(&node.style, "rgba(0,0,0,0.0)"),
            text_color: resolve_text_color(&node.style, "#ffffff"),
            corner_radius: resolve_border_radius(&node.style, 0.0),
            border: surface_border_params(&node.style),
            font_family,
            font_size: resolve_font_size(&node.style, 28.0),
            font_style: resolve_font_style(&node.style),
            font_weight: resolve_font_weight(&node.style),
            letter_spacing: resolve_letter_spacing(&node.style),
            line_height: resolve_line_height(&node.style, 36.0),
            align: resolve_text_align(&node.style, TextAlign::Center),
            text_decoration: resolve_text_decoration(&node.style),
            text_overflow: resolve_text_overflow(&node.style),
            text_transform: resolve_text_transform(&node.style),
            white_space: resolve_white_space(&node.style),
            padding: resolve_padding(&node.style),
            intent,
        })),
    )
}

pub(super) fn text_node_command(
    node: &StageNode<'_>,
    command_id: String,
    bounds: LogicalRect,
    kind: DrawCommandKind,
    role: &str,
) -> Option<DrawCommand> {
    let text = node.text.as_deref().unwrap_or_default();
    if !is_safe_native_text_payload(text) {
        return None;
    }

    let mut params = text_draw_params(&node.style, own_text(node), role);
    let (outer, inner) = (node.bounds, node.padding_box());
    if inner != outer {
        let padding = &mut params.padding;
        padding.top += inner.y - outer.y;
        padding.left += inner.x - outer.x;
        padding.right += outer.x + outer.width - inner.x - inner.width;
        padding.bottom += outer.y + outer.height - inner.y - inner.height;
    }
    Some(
        DrawCommand::new(command_id, RenderPlane::Screen, kind, bounds)
            .resources(font_family_resource_ids(&params.font_family))
            .params(DrawCommandParams::Text(params)),
    )
}

/// The text a node draws itself. Text of several styles is drawn in pieces.
fn own_text(node: &UiSurfaceNodeProjection) -> String {
    match node.text.as_ref() {
        Some(text) if node.runs.is_empty() => text.clone(),
        _ => String::new(),
    }
}

pub(in crate::projection::ui::surface) fn text_draw_params(
    style: &UiSurfaceResolvedStyle,
    text: String,
    role: &str,
) -> TextDrawParams {
    TextDrawParams {
        inline: None,
        text,
        font_family: resolve_font_family(style),
        font_size: resolve_font_size(style, 28.0),
        font_style: resolve_font_style(style),
        font_weight: resolve_font_weight(style),
        letter_spacing: resolve_letter_spacing(style),
        line_height: resolve_line_height(style, 36.0),
        align: resolve_text_align(style, TextAlign::Left),
        text_decoration: resolve_text_decoration(style),
        text_overflow: resolve_text_overflow(style),
        text_transform: resolve_text_transform(style),
        white_space: resolve_white_space(style),
        color: resolve_text_color(style, "#ffffff"),
        // Wire the text-shadow blur radius from the resolved style.
        // `surface_text_shadow_commands` generates a separate blurred draw for
        // the shadow itself; `blur_radius` here is the text-body glow (CSS
        // `filter: blur(Npx)` on the text layer itself), not the shadow blur.
        blur_radius: 0.0,
        padding: resolve_padding(style),
        role: role.to_string(),
        rotation_degrees: 0.0,
    }
}

/// What a text field shows inside its content box, and whether it is the
/// placeholder. One line is centered, as in browsers.
pub(super) fn field_text_node_command(
    node: &StageNode<'_>,
    command_id: String,
    content: LogicalRect,
) -> Option<(DrawCommand, bool)> {
    let UiSurfaceControlProjection::TextField { multiline, .. } = node.control.as_ref()? else {
        return None;
    };
    let (text, is_placeholder) = node.painted_text()?;
    if !is_safe_native_text_payload(&text) {
        return None;
    }
    let kind = DrawCommandKind::Text;
    let mut command = text_node_command(node, command_id, content, kind, "ui-field-text")?;
    if let DrawCommandParams::Text(params) = &mut command.params {
        params.text = text.into_owned();
        params.padding = Default::default();
        if *multiline {
            params.white_space = WhiteSpaceDrawParam::PreWrap;
        } else {
            params.white_space = WhiteSpaceDrawParam::Pre;
            params.line_height = content.height.max(1.0);
        }
    }
    Some((command, is_placeholder))
}

pub(super) fn image_node_command(
    node: &StageNode<'_>,
    command_id: String,
    bounds: LogicalRect,
) -> Option<DrawCommand> {
    let image = node
        .image
        .as_ref()
        .filter(|image| is_safe_native_asset_ref(&image.asset_type, &image.asset_name))?;
    let command = DrawCommand::new(
        command_id,
        RenderPlane::Screen,
        DrawCommandKind::Image,
        bounds,
    )
    .resource(ResourceId::new(format!(
        "{}:{}",
        image.asset_type, image.asset_name
    )))
    .params(DrawCommandParams::Image(ImageDrawParams {
        sampling: Default::default(),
        asset_type: image.asset_type.clone(),
        asset_name: image.asset_name.clone(),
        fit: resolve_object_fit(&node.style, MediaFit::Fill),
        origin: resolve_object_position(&node.style, MediaOrigin::default()),
        source: bounds,
        rotation_degrees: 0.0,
        color_matrix: None,
    }));

    Some(command)
}

pub(super) fn embed_node_command(
    overlay: &UiOverlayProjection,
    node: &StageNode<'_>,
    command_id: String,
    bounds: LogicalRect,
    physical_scale: f64,
) -> Option<DrawCommand> {
    if bounds.is_empty() {
        return None;
    }
    let embed = node.embed.as_ref();
    let embed_type = match embed.and_then(|embed| embed.embed_type.as_deref()) {
        Some(value) if is_safe_native_dispatch_identifier(value) => Some(value.to_string()),
        Some(_) => return None,
        None => None,
    };
    let src = match embed.and_then(|embed| embed.src.as_deref()) {
        Some(value) if is_safe_native_asset_name(value) => Some(value.to_string()),
        Some(_) => return None,
        None => None,
    };
    let props = embed.map(|embed| embed.props.clone()).unwrap_or_default();
    let asset_type = "embed".to_string();
    let asset_name = format!(
        "ui:{}:{}:{}",
        overlay.element_id.len(),
        overlay.element_id,
        node.id
    );
    let resource_id = ResourceId::new(format!("{asset_type}:{asset_name}"));
    let slot_id = format!("ui:{}:{}", overlay.element_id, node.id);
    let resource_ids =
        embed_candidate_resource_ids(&slot_id, &node.id, src.as_deref(), &resource_id);
    let scale = if physical_scale.is_finite() && physical_scale > 0.0 {
        physical_scale
    } else {
        1.0
    };
    let pixel_width = (bounds.width * scale).round().clamp(1.0, 8192.0) as u32;
    let pixel_height = (bounds.height * scale).round().clamp(1.0, 8192.0) as u32;
    let intent = node
        .intent
        .as_ref()
        .and_then(|intent| renderer_intent(overlay, node, intent));
    Some(
        DrawCommand::new(
            command_id,
            RenderPlane::Screen,
            DrawCommandKind::Embed,
            bounds,
        )
        .interactive(intent.is_some())
        .resources(resource_ids)
        .params(DrawCommandParams::Embed(EmbedDrawParams {
            surface_id: node.id.clone(),
            slot_id: slot_id.clone(),
            embed_type: embed_type.clone(),
            src: src.clone(),
            fit: resolve_object_fit(&node.style, MediaFit::Fill),
            origin: resolve_object_position(&node.style, MediaOrigin::default()),
            rotation_degrees: 0.0,
            flip_horizontal: false,
            flip_vertical: false,
            color_matrix: None,
        }))
        .embed_surface(EmbedSurfaceDescriptor {
            resource_id,
            surface_id: node.id.clone(),
            slot_id,
            embed_type,
            src,
            props,
            logical_bounds: bounds,
            pixel_width,
            pixel_height,
            intent,
            owner_package_id: None,
            required_package_ids: Default::default(),
        }),
    )
}

pub(super) fn video_node_command(
    node: &StageNode<'_>,
    id: String,
    bounds: LogicalRect,
) -> Option<DrawCommand> {
    let video = node
        .video
        .as_ref()
        .filter(|m| is_safe_native_asset_ref(&m.asset_type, &m.asset_name))?;
    let mut paint = node.style.clone().into_owned();
    paint.object_fit = paint.object_fit.or(video.object_fit);
    let resources = crate::video::commands::ui_video_resources(&id, video);
    Some(
        DrawCommand::new(id, RenderPlane::Screen, DrawCommandKind::VideoFrame, bounds)
            .resources(resources)
            .params(DrawCommandParams::Video(
                crate::render_graph::VideoDrawParams {
                    asset_type: video.asset_type.clone(),
                    asset_name: video.asset_name.clone(),
                    frame_resource_id: None,
                    poster_asset_name: None,
                    looped: Some(video.looped),
                    muted: Some(video.muted),
                    volume: video.volume,
                    playback_rate: video.playback_rate,
                    seek_ms: None,
                    offset_ms: None,
                    fit: resolve_object_fit(&paint, MediaFit::Fill),
                    origin: resolve_object_position(&paint, MediaOrigin::default()),
                    source: bounds,
                    fallback_reason: Some("UI video is awaiting its first frame".into()),
                },
            )),
    )
}

pub(in crate::projection::ui::surface) fn surface_panel_node_command(
    node: &StageNode<'_>,
    command_id: String,
    bounds: LogicalRect,
    role: &str,
    fallback_fill_color: &str,
    intent: Option<RendererIntent>,
) -> DrawCommand {
    let role = match node.role.as_deref() {
        Some("ui-select-chevron-down") => "ui-select-chevron-down",
        Some("ui-select-chevron-up") => "ui-select-chevron-up",
        Some("ui-chevron-right") => "ui-chevron-right",
        Some("ui-chevron-left") => "ui-chevron-left",
        _ => role,
    };
    DrawCommand::new(
        command_id,
        RenderPlane::Screen,
        DrawCommandKind::RoundedRect,
        bounds,
    )
    .interactive(intent.is_some())
    .params(DrawCommandParams::Panel(PanelDrawParams {
        role: role.to_string(),
        corner_radius: resolve_border_radius(&node.style, 0.0),
        fill_color: resolve_background_color(&node.style, fallback_fill_color),
        border: surface_border_params(&node.style),
        padding: resolve_padding(&node.style),
        intent,
        rotation_degrees: 0.0,
    }))
}

fn surface_border_params(style: &UiSurfaceResolvedStyle) -> BorderDrawParams {
    // Per-side borders are drawn as separate edge commands; suppress the
    // shader's uniform border so the two paths never double-paint.
    if resolve_border_edges(style).is_some() {
        return BorderDrawParams::default();
    }
    BorderDrawParams {
        color: resolve_border_color(style),
        width: resolve_border_width(style, 0.0),
    }
}
