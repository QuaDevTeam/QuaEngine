mod command;
mod helpers;
mod traversal;

use crate::projection::common::is_safe_native_dispatch_identifier;
use crate::render_graph::DrawCommand;

use super::types::{UiOverlayProjection, UiOverlaySurfaceProjection};
use helpers::SurfaceNodeOffset;
use traversal::EngineSurfacePainter;

const SURFACE_NODE_Z_OFFSET: i32 = 10_000;
pub fn build_ui_surface_node_commands(
    overlay: &UiOverlayProjection,
    surface: &UiOverlaySurfaceProjection,
    base_z_index: i32,
    layout: &crate::stage_layout::ResolvedStageLayout,
) -> Vec<DrawCommand> {
    if !is_safe_native_dispatch_identifier(&overlay.element_id) {
        return Vec::new();
    }

    let Some(root) = &surface.root else {
        return Vec::new();
    };

    let (x, y) = layout.safe_area_anchor_offset(surface.safe_area_anchor);
    let mut commands = Vec::new();
    let mut painter = EngineSurfacePainter {
        commands: &mut commands,
        overlay,
        physical_scale: layout.physical_scale.max(0.01),
        base: base_z_index.saturating_add(SURFACE_NODE_Z_OFFSET),
    };
    quaui::renderer::paint_surface(root, SurfaceNodeOffset { x, y }, &mut painter);
    commands
}
