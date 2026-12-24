use crate::render_graph::{
    BorderDrawParams, DrawCommand, DrawCommandKind, DrawCommandParams, EdgeInsetsDrawParam,
    LogicalRect, PanelDrawParams, RenderPlane,
};

use super::super::super::style::resolve_border_edges;
use super::super::super::types::{UiOverlayProjection, UiSurfaceNodeKind};
use super::super::helpers::{apply_provenance, StageNode};

const SIDE_NAMES: [&str; 4] = ["top", "right", "bottom", "left"];

/// Per-side border edge commands (CSS `border-<side>-width/color`). Each side
/// with a positive width and a resolvable color becomes one thin panel command
/// inset from the node's border box, painted above the node fill. Per-side
/// radii are intentionally ignored: edge strips stay square like the Web
/// renderer's hairline borders.
pub(in crate::projection::ui::surface) fn surface_border_edge_commands(
    overlay: &UiOverlayProjection,
    node: &StageNode<'_>,
    z_base: i32,
    clip_bounds: &[LogicalRect],
    command_id: &str,
    bounds: LogicalRect,
    effective_opacity: f32,
) -> Vec<DrawCommand> {
    if let Some(border) = &node.style.border_image {
        let mut image_node = node.clone();
        image_node.style.to_mut().background_image = Some(border.source.clone());
        let Some(mut command) = super::background::surface_image_command(
            overlay,
            &image_node,
            z_base,
            clip_bounds,
            format!("{command_id}:border-image"),
            bounds,
            effective_opacity,
        ) else {
            return Vec::new();
        };
        command.kind = DrawCommandKind::NineSlice;
        if let DrawCommandParams::Image(params) = &mut command.params {
            let edges = |value: &crate::projection::ui::UiSurfaceEdgeInsetsProjection| {
                [value.top, value.right, value.bottom, value.left]
            };
            params.sampling.nine_slice = Some(crate::render_graph::NineSliceDrawParams {
                slice: edges(&border.slice),
                width: edges(border.width.as_ref().unwrap_or(&border.slice)),
                repeat: border.repeat.as_deref() == Some("repeat"),
                fill: border.fill,
            });
        }
        return vec![command];
    }
    if !matches!(
        node.kind,
        UiSurfaceNodeKind::Backdrop
            | UiSurfaceNodeKind::Box
            | UiSurfaceNodeKind::Canvas
            | UiSurfaceNodeKind::Button
            | UiSurfaceNodeKind::Column
            | UiSurfaceNodeKind::Embed
            | UiSurfaceNodeKind::Grid
            | UiSurfaceNodeKind::Layer
            | UiSurfaceNodeKind::Panel
            | UiSurfaceNodeKind::RichText
            | UiSurfaceNodeKind::Row
            | UiSurfaceNodeKind::SafeArea
            | UiSurfaceNodeKind::Scroll
            | UiSurfaceNodeKind::Stack
            | UiSurfaceNodeKind::Text
    ) {
        return Vec::new();
    }
    let Some(edges) = resolve_border_edges(&node.style) else {
        return Vec::new();
    };

    let side_rects = [
        LogicalRect {
            x: bounds.x,
            y: bounds.y,
            width: bounds.width,
            height: edges.widths[0],
        },
        LogicalRect {
            x: bounds.x + bounds.width - edges.widths[1],
            y: bounds.y,
            width: edges.widths[1],
            height: bounds.height,
        },
        LogicalRect {
            x: bounds.x,
            y: bounds.y + bounds.height - edges.widths[2],
            width: bounds.width,
            height: edges.widths[2],
        },
        LogicalRect {
            x: bounds.x,
            y: bounds.y,
            width: edges.widths[3],
            height: bounds.height,
        },
    ];

    SIDE_NAMES
        .iter()
        .zip(side_rects.iter())
        .enumerate()
        .filter_map(|(index, (side, rect))| {
            let color = edges.colors[index].as_ref()?;
            if rect.is_empty() {
                return None;
            }
            let command = DrawCommand::new(
                format!("{command_id}:border-{side}"),
                RenderPlane::Screen,
                DrawCommandKind::RoundedRect,
                *rect,
            )
            // Share the node z so the edge paints in the node's own layer,
            // directly above its fill by insertion order.
            .z_index(z_base)
            .opacity(effective_opacity)
            .clip_bounds(clip_bounds.iter().copied())
            .params(DrawCommandParams::Panel(PanelDrawParams {
                role: "ui-border-edge".to_string(),
                corner_radius: 0.0,
                fill_color: color.clone(),
                border: BorderDrawParams::default(),
                padding: EdgeInsetsDrawParam::default(),
                intent: None,
                rotation_degrees: 0.0,
            }));
            let command = apply_provenance(command, &overlay.provenance);
            Some(apply_provenance(command, &node.provenance))
        })
        .flat_map(|command| {
            if node.style.border_style
                != Some(crate::projection::ui::UiSurfaceBorderStyleProjection::Dashed)
            {
                return vec![command];
            }
            let horizontal = command.id.ends_with("-top") || command.id.ends_with("-bottom");
            let (length, thickness) = if horizontal {
                (command.bounds.width, command.bounds.height)
            } else {
                (command.bounds.height, command.bounds.width)
            };
            // Bound transient command growth for untrusted surface dimensions.
            let count = ((length / (6.0 * thickness)).ceil() as usize).clamp(1, 512);
            let step = length / count as f64;
            (0..count)
                .map(|index| {
                    let mut dash = command.clone();
                    dash.id = format!("{}:dash-{index}", command.id);
                    if horizontal {
                        dash.bounds.x += index as f64 * step;
                        dash.bounds.width = step * 0.5;
                    } else {
                        dash.bounds.y += index as f64 * step;
                        dash.bounds.height = step * 0.5;
                    }
                    dash
                })
                .collect()
        })
        .collect()
}
