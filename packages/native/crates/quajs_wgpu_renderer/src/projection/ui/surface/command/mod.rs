mod background;
mod border;
mod clip;
mod nodes;

use crate::render_graph::{
    DrawCommand, DrawCommandKind, DrawCommandParams, LogicalRect, RenderPlane, RendererIntent,
    ShadowDrawParams, ShadowDrawStyle,
};

use super::super::types::{UiOverlayProjection, UiSurfaceNodeKind};
use super::helpers::{
    apply_provenance, renderer_control, renderer_intent, renderer_node_events, StageNode,
};
use crate::projection::safety::is_transparent_native_color_literal;
pub(super) use nodes::text_draw_params;
use nodes::{
    button_node_command, embed_node_command, field_text_node_command, image_node_command,
    text_node_command,
};

pub(super) use background::{
    surface_background_gradient_command, surface_background_image_command,
    surface_state_image_commands,
};
pub(super) use border::surface_border_edge_commands;
pub(super) use clip::scroll_clip_command;
pub(super) use nodes::surface_panel_node_command;

const MAX_NATIVE_SHADOW_BLUR_RADIUS: f64 = 256.0;

pub(super) fn surface_box_shadow_commands(
    overlay: &UiOverlayProjection,
    node: &StageNode<'_>,
    z_base: i32,
    clip_bounds: &[LogicalRect],
    effective_opacity: f32,
    style: ShadowDrawStyle,
) -> Vec<DrawCommand> {
    if !matches!(
        node.kind,
        UiSurfaceNodeKind::Backdrop
            | UiSurfaceNodeKind::Row
            | UiSurfaceNodeKind::Column
            | UiSurfaceNodeKind::Grid
            | UiSurfaceNodeKind::Stack
            | UiSurfaceNodeKind::Layer
            | UiSurfaceNodeKind::SafeArea
            | UiSurfaceNodeKind::Video
            | UiSurfaceNodeKind::Image
            | UiSurfaceNodeKind::Embed
            | UiSurfaceNodeKind::Box
            | UiSurfaceNodeKind::Canvas
            | UiSurfaceNodeKind::Button
            | UiSurfaceNodeKind::Panel
            | UiSurfaceNodeKind::Scroll
    ) {
        return Vec::new();
    }
    let Some(shadow) = node.style.box_shadow.as_ref() else {
        return Vec::new();
    };
    if shadow.inset != matches!(style, ShadowDrawStyle::Inset)
        || is_transparent_native_color_literal(&shadow.color)
    {
        return Vec::new();
    }
    let bounds = node.bounds;
    let blur_radius = shadow.blur_radius.clamp(0.0, MAX_NATIVE_SHADOW_BLUR_RADIUS);
    let spread_radius = shadow.spread_radius;
    if !shadow.inset
        && shadow.offset_x.abs() <= 1e-6
        && shadow.offset_y.abs() <= 1e-6
        && blur_radius <= 0.001
        && spread_radius <= 0.0
    {
        return Vec::new();
    }
    let shadow_shape = LogicalRect {
        x: bounds.x + shadow.offset_x - spread_radius,
        y: bounds.y + shadow.offset_y - spread_radius,
        width: bounds.width + spread_radius * 2.0,
        height: bounds.height + spread_radius * 2.0,
    };
    if shadow_shape.is_empty() {
        return Vec::new();
    }
    // Chromium maps CSS blur radius to sigma ~= radius / 2 and keeps roughly
    // three sigma of the transition. This bounds the analytic draw while
    // retaining the visible tail of the Gaussian profile.
    let blur_extent = blur_radius * 1.5;
    let shadow_bounds = if shadow.inset {
        bounds
    } else {
        LogicalRect {
            x: shadow_shape.x - blur_extent,
            y: shadow_shape.y - blur_extent,
            width: shadow_shape.width + blur_extent * 2.0,
            height: shadow_shape.height + blur_extent * 2.0,
        }
    };
    let command = DrawCommand::new(
        format!("ui:{}:{}:box-shadow", overlay.element_id, node.id),
        RenderPlane::Screen,
        DrawCommandKind::RoundedRect,
        shadow_bounds,
    )
    // Keep the shadow in the node's paint layer; RenderGraph's stable sort
    // preserves outer-shadow -> fill -> inset-shadow insertion order.
    .z_index(z_base)
    .opacity(effective_opacity)
    .clip_bounds(clip_bounds.iter().copied())
    .params(DrawCommandParams::Shadow(ShadowDrawParams {
        role: "ui-box-shadow".to_string(),
        source_bounds: bounds,
        offset_x: shadow.offset_x,
        offset_y: shadow.offset_y,
        blur_radius,
        spread_radius,
        corner_radius: super::super::style::resolve_border_radius(&node.style, 0.0),
        color: shadow.color.clone(),
        style,
    }));
    let command = apply_provenance(command, &overlay.provenance);
    vec![apply_provenance(command, &node.provenance)]
}

pub(super) fn surface_text_shadow_commands(
    overlay: &UiOverlayProjection,
    node: &StageNode<'_>,
    z_base: i32,
    clip_bounds: &[LogicalRect],
    effective_opacity: f32,
) -> Vec<DrawCommand> {
    if !matches!(
        node.kind,
        UiSurfaceNodeKind::Text | UiSurfaceNodeKind::RichText
    ) {
        return Vec::new();
    }
    let Some(shadow) = node.style.text_shadow.as_ref() else {
        return Vec::new();
    };
    if !node.runs.is_empty() {
        return Vec::new();
    }
    if shadow.inset || shadow.spread_radius != 0.0 {
        return Vec::new();
    }
    let bounds = node.bounds;
    let kind = if node.kind == UiSurfaceNodeKind::RichText {
        DrawCommandKind::RichText
    } else {
        DrawCommandKind::Text
    };
    let blur_radius = shadow.blur_radius.clamp(0.0, MAX_NATIVE_SHADOW_BLUR_RADIUS);
    let blur_extent = blur_radius * 1.5;
    let shadow_bounds = LogicalRect {
        x: bounds.x + shadow.offset_x - blur_extent,
        y: bounds.y + shadow.offset_y - blur_extent,
        width: bounds.width + blur_extent * 2.0,
        height: bounds.height + blur_extent * 2.0,
    };
    let Some(mut command) = text_node_command(
        node,
        format!("ui:{}:{}:text-shadow", overlay.element_id, node.id),
        shadow_bounds,
        kind,
        "ui-text-shadow",
    ) else {
        return Vec::new();
    };
    if let DrawCommandParams::Text(params) = &mut command.params {
        params.color = shadow.color.clone();
        params.blur_radius = blur_radius;
        params.padding.top += blur_extent;
        params.padding.right += blur_extent;
        params.padding.bottom += blur_extent;
        params.padding.left += blur_extent;
    }
    command = command
        .z_index(z_base)
        .opacity(effective_opacity)
        .clip_bounds(clip_bounds.iter().copied());
    command = apply_provenance(command, &overlay.provenance);
    vec![apply_provenance(command, &node.provenance)]
}

pub(super) fn surface_node_command(
    overlay: &UiOverlayProjection,
    node: &StageNode<'_>,
    z_base: i32,
    clip_bounds: &[LogicalRect],
    effective_opacity: f32,
    physical_scale: f64,
) -> Option<DrawCommand> {
    let bounds = node.bounds;
    let command_id = format!("ui:{}:{}", overlay.element_id, node.id);
    let kind = if node.video.is_some() && node.kind == UiSurfaceNodeKind::Box {
        UiSurfaceNodeKind::Video
    } else {
        node.kind
    };
    let content = node.content_box();
    let mut command = match kind {
        UiSurfaceNodeKind::Box => surface_panel_node_command(
            node,
            command_id,
            bounds,
            "ui-box",
            "rgba(0,0,0,0.0)",
            surface_node_intent(overlay, node),
        ),
        UiSurfaceNodeKind::Canvas => surface_panel_node_command(
            node,
            command_id,
            bounds,
            "ui-canvas",
            "rgba(0,0,0,0.0)",
            surface_node_intent(overlay, node),
        ),
        UiSurfaceNodeKind::Backdrop => surface_panel_node_command(
            node,
            command_id,
            bounds,
            "ui-backdrop",
            "rgba(0,0,0,0.56)",
            surface_node_intent(overlay, node),
        ),
        UiSurfaceNodeKind::Button => button_node_command(overlay, node, command_id, bounds)?,
        UiSurfaceNodeKind::TextField
        | UiSurfaceNodeKind::TextArea
        | UiSurfaceNodeKind::Checkbox
        | UiSurfaceNodeKind::Radio
        | UiSurfaceNodeKind::Progress => surface_panel_node_command(
            node,
            command_id,
            bounds,
            "ui-control",
            "rgba(0,0,0,0.0)",
            surface_node_intent(overlay, node),
        ),
        UiSurfaceNodeKind::Label => text_node_command(
            node,
            command_id,
            bounds,
            crate::render_graph::DrawCommandKind::Text,
            "ui-label",
        )?,
        UiSurfaceNodeKind::Divider => surface_panel_node_command(
            node,
            command_id,
            bounds,
            "ui-divider",
            "rgba(255,255,255,0.18)",
            None,
        ),
        UiSurfaceNodeKind::Column
        | UiSurfaceNodeKind::Fragment
        | UiSurfaceNodeKind::Grid
        | UiSurfaceNodeKind::Row
        | UiSurfaceNodeKind::Stack
        | UiSurfaceNodeKind::Layer
        | UiSurfaceNodeKind::SafeArea => {
            surface_panel_node_command(node, command_id, bounds, "ui-group", "transparent", None)
        }
        UiSurfaceNodeKind::Audio => return None,
        UiSurfaceNodeKind::Video => nodes::video_node_command(node, command_id, content)?,
        UiSurfaceNodeKind::Spacer => {
            unreachable!("spacer nodes are skipped before command build")
        }
        UiSurfaceNodeKind::Text => text_node_command(
            node,
            command_id,
            bounds,
            crate::render_graph::DrawCommandKind::Text,
            "ui-text",
        )?,
        UiSurfaceNodeKind::RichText => text_node_command(
            node,
            command_id,
            bounds,
            crate::render_graph::DrawCommandKind::RichText,
            "ui-rich-text",
        )?,
        UiSurfaceNodeKind::Image => image_node_command(node, command_id, content)?,
        UiSurfaceNodeKind::Embed => {
            embed_node_command(overlay, node, command_id, content, physical_scale)?
        }
        UiSurfaceNodeKind::Panel => surface_panel_node_command(
            node,
            command_id,
            bounds,
            "ui-panel",
            "rgba(0,0,0,0.0)",
            surface_node_intent(overlay, node),
        ),
        UiSurfaceNodeKind::Scroll => unreachable!("scroll nodes are expanded before command build"),
    };

    if let Some(control) = renderer_control(overlay, node) {
        command = command.interactive(true).control(control);
    }
    if let Some(node_events) = renderer_node_events(overlay, node) {
        command = command.interactive(true).node_events(node_events);
    }

    command = command
        .z_index(z_base)
        .opacity(effective_opacity)
        .clip_bounds(clip_bounds.iter().copied());
    command = apply_provenance(command, &overlay.provenance);
    Some(apply_provenance(command, &node.provenance))
}

/// The text of a text field, or its placeholder while it is empty.
pub(super) fn surface_field_text_command(
    overlay: &UiOverlayProjection,
    node: &StageNode<'_>,
    z_base: i32,
    clip_bounds: &[LogicalRect],
    command_id: &str,
    effective_opacity: f32,
) -> Option<DrawCommand> {
    let content = node.content_box();
    let (command, is_placeholder) =
        field_text_node_command(node, format!("{command_id}:field-text"), content)?;
    let muted = if is_placeholder { 0.5 } else { 1.0 };
    let command = command
        .z_index(z_base)
        .opacity(effective_opacity * muted)
        .clip_bounds(clip_bounds.iter().copied().chain([content]));
    let command = apply_provenance(command, &overlay.provenance);
    Some(apply_provenance(command, &node.provenance))
}

pub(super) fn surface_scroll_panel_command(
    overlay: &UiOverlayProjection,
    node: &StageNode<'_>,
    z_base: i32,
    clip_bounds: &[LogicalRect],
    command_id: &str,
    bounds: LogicalRect,
    effective_opacity: f32,
) -> DrawCommand {
    let command = surface_panel_node_command(
        node,
        command_id.to_string(),
        bounds,
        "ui-scroll",
        "rgba(0,0,0,0.0)",
        None,
    )
    .z_index(z_base)
    .opacity(effective_opacity)
    .clip_bounds(clip_bounds.iter().copied());

    let command = apply_provenance(command, &overlay.provenance);
    apply_provenance(command, &node.provenance)
}

fn surface_node_intent(
    overlay: &UiOverlayProjection,
    node: &StageNode<'_>,
) -> Option<RendererIntent> {
    node.intent
        .as_ref()
        .and_then(|intent| renderer_intent(overlay, node, intent))
}
