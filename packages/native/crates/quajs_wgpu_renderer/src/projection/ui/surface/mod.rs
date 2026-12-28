mod command;
mod helpers;
mod rotation;
mod runs;
mod tiles;
mod traversal;

use crate::projection::common::is_safe_native_dispatch_identifier;
use crate::projection::text_measure::TextMeasurer;
use crate::render_graph::{DrawCommand, DrawCompositeGroup};

use super::pose::UiPose;
use super::types::{UiOverlayProjection, UiOverlaySurfaceProjection};
pub(crate) use helpers::surface_renderer_intent;
use quaui::motion::Motion;
use quaui::renderer::Offset;
pub(crate) use rotation::Canvas;
pub(crate) use tiles::tile_pictures;
use traversal::EngineSurfacePainter;

const SURFACE_NODE_Z_OFFSET: i32 = 10_000;

/// A page backdrop needs the pixels already painted beneath it. Fading a
/// single isolated picture would make it sample a transparent background.
pub(super) fn fade_overlay(commands: &mut [DrawCommand], id: String, opacity: f32) {
    use rotation::is_open_backdrop;
    if !commands.iter().any(is_open_backdrop) {
        DrawCompositeGroup::apply_presence(commands, id, opacity);
        return;
    }
    crate::render_graph::graph::sort_in_paint_order(commands);
    let parts = commands.chunk_by_mut(|a, b| is_open_backdrop(a) == is_open_backdrop(b));
    for (index, part) in parts.enumerate() {
        if is_open_backdrop(&part[0]) {
            for command in part {
                command.opacity *= opacity.clamp(0., 1.);
            }
        } else {
            DrawCompositeGroup::apply_presence(part, format!("{id}:{index}"), opacity);
        }
    }
}

/// Paint a surface as it looks in a pose, with its text placed by `fonts`.
pub(super) fn build_ui_surface_node_commands(
    overlay: &UiOverlayProjection,
    surface: &UiOverlaySurfaceProjection,
    base_z_index: i32,
    layout: &crate::stage_layout::ResolvedStageLayout,
    pose: UiPose<'_>,
    fonts: &dyn TextMeasurer,
) -> Vec<DrawCommand> {
    if !is_safe_native_dispatch_identifier(&overlay.element_id) {
        return Vec::new();
    }

    let Some(root) = &surface.root else {
        return Vec::new();
    };

    let (x, y) = layout.safe_area_anchor_offset(surface.safe_area_anchor);
    let mut commands = Vec::new();
    let resting = Motion::new();
    let mut painter = EngineSurfacePainter {
        commands: &mut commands,
        overlay,
        canvas: Canvas::new(layout),
        base: base_z_index.saturating_add(SURFACE_NODE_Z_OFFSET),
        motion: pose.overlay(&overlay.element_id).unwrap_or(&resting),
        pose,
        fonts,
    };
    quaui::renderer::paint_surface(root, Offset::new(x, y), &mut painter);
    commands
}
