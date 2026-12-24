use crate::render_graph::{
    DrawCommand, DrawCommandKind, DrawCommandParams, GradientDrawKind, GradientDrawParams,
    GradientDrawRadialShape, ImageDrawParams, LogicalRect, MediaFit, MediaOrigin, RenderPlane,
};
use crate::resources::ResourceId;

use super::super::super::style::{
    resolve_background_image, resolve_background_position, resolve_background_repeat,
    resolve_background_size,
};
use super::super::super::types::{
    UiOverlayProjection, UiSurfaceGradientKindProjection, UiSurfaceImageProjection,
    UiSurfaceNodeKind, UiSurfaceRadialGradientShapeProjection,
};
use super::super::helpers::{apply_provenance, StageNode};
use crate::projection::common::is_safe_native_asset_ref;

/// A `background-image`: its natural size at the top left of the padding box,
/// repeated, unless the style says otherwise.
pub(in crate::projection::ui::surface) fn surface_background_image_command(
    overlay: &UiOverlayProjection,
    node: &StageNode<'_>,
    z_base: i32,
    clip_bounds: &[LogicalRect],
    command_id: &str,
    effective_opacity: f32,
) -> Option<DrawCommand> {
    let mut command = surface_image_command(
        overlay,
        node,
        z_base,
        clip_bounds,
        format!("{command_id}:background-image"),
        node.padding_box(),
        effective_opacity,
    )?;
    if let DrawCommandParams::Image(params) = &mut command.params {
        params.fit = resolve_background_size(&node.style, MediaFit::None);
        params.origin = resolve_background_position(&node.style, MediaOrigin { x: 0.0, y: 0.0 });
        params.sampling.repeat = Some(resolve_background_repeat(&node.style));
    }
    Some(command)
}

/// The style's image stretched over `bounds`.
pub(super) fn surface_image_command(
    overlay: &UiOverlayProjection,
    node: &StageNode<'_>,
    z_base: i32,
    clip_bounds: &[LogicalRect],
    command_id: String,
    bounds: LogicalRect,
    effective_opacity: f32,
) -> Option<DrawCommand> {
    if !supports_background_image(node.kind) {
        return None;
    }

    let image = resolve_background_image(&node.style)?;
    let command = DrawCommand::new(
        command_id,
        RenderPlane::Screen,
        DrawCommandKind::Image,
        bounds,
    )
    // Background layers share the node z so earlier sibling surfaces cannot
    // overpaint them merely because their local layer is painted first.
    .z_index(z_base)
    .opacity(effective_opacity)
    .clip_bounds(clip_bounds.iter().copied())
    .resource(image_resource_id(image))
    .params(DrawCommandParams::Image(ImageDrawParams {
        sampling: Default::default(),
        asset_type: image.asset_type.clone(),
        asset_name: image.asset_name.clone(),
        fit: MediaFit::Fill,
        origin: MediaOrigin::default(),
        source: bounds,
        rotation_degrees: 0.0,
        color_matrix: None,
    }));

    let command = apply_provenance(command, &overlay.provenance);
    Some(apply_provenance(command, &node.provenance))
}

fn image_resource_id(image: &UiSurfaceImageProjection) -> ResourceId {
    ResourceId::new(format!("{}:{}", image.asset_type, image.asset_name))
}

/// Images that only an interaction state paints. Undrawn commands keep them in
/// the frame's resources, so they are loaded before the state is entered.
pub(in crate::projection::ui::surface) fn surface_state_image_commands(
    overlay: &UiOverlayProjection,
    node: &StageNode<'_>,
    z_base: i32,
    command_id: &str,
    painted: &[DrawCommand],
) -> Vec<DrawCommand> {
    if !supports_background_image(node.kind) {
        return Vec::new();
    }
    let mut commands: Vec<DrawCommand> = Vec::new();
    let images = std::iter::once(node.authored_style())
        .chain(node.state_styles.values().map(|state| &state.style))
        .flat_map(|style| {
            resolve_background_image(style)
                .into_iter()
                .chain(style.border_image.as_ref().map(|border| &border.source))
        })
        .filter(|image| is_safe_native_asset_ref(&image.asset_type, &image.asset_name));
    for image in images {
        let resource = image_resource_id(image);
        if painted
            .iter()
            .chain(&commands)
            .any(|command| command.resource_ids.contains(&resource))
        {
            continue;
        }
        let command = DrawCommand::new(
            format!("{command_id}:state-image-{}", commands.len()),
            RenderPlane::Screen,
            DrawCommandKind::Image,
            node.bounds,
        )
        .z_index(z_base)
        .opacity(0.0)
        .resource(resource)
        .params(DrawCommandParams::Image(ImageDrawParams {
            sampling: Default::default(),
            asset_type: image.asset_type.clone(),
            asset_name: image.asset_name.clone(),
            fit: MediaFit::Fill,
            origin: MediaOrigin::default(),
            source: node.bounds,
            rotation_degrees: 0.0,
            color_matrix: None,
        }));
        let command = apply_provenance(command, &overlay.provenance);
        commands.push(apply_provenance(command, &node.provenance));
    }
    commands
}

/// Returns zero or more gradient draw commands for the node's background.
/// Multi-stop gradients emit one non-overlapping command per adjacent stop
/// pair. The shader discards fragments outside each segment's interval, while
/// the edge segments extend the first/last CSS stop colors.
pub(in crate::projection::ui::surface) fn surface_background_gradient_command(
    overlay: &UiOverlayProjection,
    node: &StageNode<'_>,
    z_base: i32,
    clip_bounds: &[LogicalRect],
    command_id: &str,
    bounds: LogicalRect,
    effective_opacity: f32,
) -> Vec<DrawCommand> {
    if !supports_background_image(node.kind) {
        return Vec::new();
    }
    let Some(gradient) = node.style.background_gradient.as_ref() else {
        return Vec::new();
    };
    let corner_radius = super::super::super::style::resolve_border_radius(&node.style, 0.0);
    let draw_kind = match gradient.kind {
        UiSurfaceGradientKindProjection::Linear => GradientDrawKind::Linear,
        UiSurfaceGradientKindProjection::Radial => GradientDrawKind::Radial,
    };
    let radial_shape = match gradient.shape {
        Some(UiSurfaceRadialGradientShapeProjection::Ellipse) => GradientDrawRadialShape::Ellipse,
        _ => GradientDrawRadialShape::Circle,
    };
    let angle_degrees = gradient.angle_degrees.unwrap_or(180.0);
    let center_x = gradient.center_x.unwrap_or(0.5);
    let center_y = gradient.center_y.unwrap_or(0.5);
    let radius = gradient.radius.unwrap_or(0.707_106_781_18);

    let segments: Vec<(String, String, f64, f64)> = gradient
        .stops
        .windows(2)
        .filter(|pair| {
            pair[0].position.is_finite()
                && pair[1].position.is_finite()
                && pair[0].position >= 0.0
                && pair[1].position <= 1.0
                && pair[0].position < pair[1].position
        })
        .map(|pair| {
            (
                pair[0].color.clone(),
                pair[1].color.clone(),
                pair[0].position,
                pair[1].position,
            )
        })
        .collect();
    let last_segment_index = segments.len().saturating_sub(1);

    segments
        .into_iter()
        .enumerate()
        .map(
            |(segment_idx, (start_color, end_color, start_offset, end_offset))| {
                let cmd_id = if segment_idx == 0 {
                    format!("{command_id}:background-gradient")
                } else {
                    format!("{command_id}:background-gradient-{segment_idx}")
                };
                let command = DrawCommand::new(
                    cmd_id,
                    RenderPlane::Screen,
                    DrawCommandKind::RoundedRect,
                    bounds,
                )
                .z_index(z_base)
                .opacity(effective_opacity)
                .clip_bounds(clip_bounds.iter().copied())
                .params(DrawCommandParams::Gradient(GradientDrawParams {
                    role: "ui-background-gradient".to_string(),
                    kind: draw_kind,
                    start_color,
                    end_color,
                    angle_degrees,
                    center_x,
                    center_y,
                    radius,
                    radial_shape,
                    start_offset,
                    end_offset,
                    fill_before_start: segment_idx == 0,
                    fill_after_end: segment_idx == last_segment_index,
                    corner_radius,
                }));
                let command = apply_provenance(command, &overlay.provenance);
                apply_provenance(command, &node.provenance)
            },
        )
        .collect()
}

fn supports_background_image(kind: UiSurfaceNodeKind) -> bool {
    matches!(
        kind,
        UiSurfaceNodeKind::Row
            | UiSurfaceNodeKind::Column
            | UiSurfaceNodeKind::Grid
            | UiSurfaceNodeKind::Stack
            | UiSurfaceNodeKind::Layer
            | UiSurfaceNodeKind::Video
            | UiSurfaceNodeKind::Image
            | UiSurfaceNodeKind::Embed
            | UiSurfaceNodeKind::SafeArea
            | UiSurfaceNodeKind::Box
            | UiSurfaceNodeKind::Canvas
            | UiSurfaceNodeKind::Backdrop
            | UiSurfaceNodeKind::Button
            | UiSurfaceNodeKind::Panel
            | UiSurfaceNodeKind::RichText
            | UiSurfaceNodeKind::Scroll
            | UiSurfaceNodeKind::Text
    )
}
