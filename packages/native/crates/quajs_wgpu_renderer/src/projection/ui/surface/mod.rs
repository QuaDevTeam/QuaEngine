mod command;
mod helpers;
mod rotation;
mod runs;
mod tiles;
mod traversal;

use crate::projection::common::is_safe_native_dispatch_identifier;
use crate::projection::text_measure::TextMeasurer;
use crate::render_graph::DrawCommand;

use super::pose::UiPose;
use super::types::{UiOverlayProjection, UiOverlaySurfaceProjection};
pub(crate) use helpers::surface_renderer_intent;
use quaui::motion::Motion;
use quaui::renderer::Offset;
pub(crate) use rotation::Canvas;
pub(crate) use tiles::tile_pictures;
use traversal::EngineSurfacePainter;

const SURFACE_NODE_Z_OFFSET: i32 = 10_000;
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
