use super::types::{RenderLayerShader, ShaderTarget};
use crate::projection::ui::UiProjection;
use crate::render_graph::{DrawCompositeGroup, LogicalRect, RenderGraph};
use std::borrow::Cow;

/// Attach node effects before paint ranking so even a previously neutral box
/// establishes a context and its descendants cannot interleave with siblings.
pub(super) fn ui_with_shaders<'a>(
    ui: &'a UiProjection,
    shaders: &[RenderLayerShader],
) -> Cow<'a, UiProjection> {
    let mut projected = Cow::Borrowed(ui);
    for fx in shaders {
        let ShaderTarget::Node { overlay, id } = &fx.target else {
            continue;
        };
        if let Some(index) = projected
            .overlays
            .iter()
            .position(|o| o.element_id == *overlay)
        {
            let owner = &mut projected.to_mut().overlays[index];
            for surface in owner
                .surface
                .iter_mut()
                .chain(owner.scene.iter_mut().filter_map(|s| s.surface.as_mut()))
            {
                if let Some(root) = &mut surface.root {
                    attach_node(root, id, &fx.shader);
                }
            }
        }
    }
    projected
}

fn attach_node(
    node: &mut quaui::UiSurfaceNodeProjection,
    id: &str,
    shader: &quaui::LayerShader,
) -> bool {
    if node.id == id {
        node.shaders.push(shader.clone());
        return true;
    }
    node.children
        .iter_mut()
        .any(|child| attach_node(child, id, shader))
}

pub(super) fn apply(graph: &mut RenderGraph, shaders: &[RenderLayerShader]) {
    if shaders.is_empty() {
        return;
    }
    let bounds = LogicalRect {
        width: graph.layout.logical_width,
        height: graph.layout.logical_height,
        ..Default::default()
    };
    // Per-element effects are inside the element's existing opacity/mask
    // groups. Plane effects enclose its final draw list. Within a scope the
    // first authored pass is innermost, hence executes first.
    for fx in shaders.iter().rev() {
        if let ShaderTarget::Element { id } = &fx.target {
            if let Some(cmd) = graph.commands_mut().iter_mut().find(|c| c.id == *id) {
                let group = DrawCompositeGroup::shader(
                    format!("shader:element:{}", fx.id),
                    cmd.z_index,
                    cmd.bounds,
                    &fx.shader,
                )
                .with_clips(&cmd.clip_bounds, &cmd.rounded_clips);
                cmd.composite_groups.push(group);
            }
        }
    }
    for fx in shaders {
        if let ShaderTarget::Plane { id } = fx.target {
            if graph.commands_for_plane(id).next().is_none() {
                graph.push(crate::render_graph::DrawCommand::transparent_input(
                    format!("shader:empty:{id:?}"),
                    id,
                    bounds,
                ));
            }
            let group = DrawCompositeGroup::shader(
                format!("shader:plane:{}", fx.id),
                0,
                bounds,
                &fx.shader,
            );
            for cmd in graph.commands_mut().iter_mut().filter(|c| c.plane == id) {
                cmd.composite_groups.insert(0, group.clone());
            }
        }
    }
    graph.sort_commands();
}

pub(super) fn apply_groups(graph: &mut RenderGraph, shaders: &[RenderLayerShader]) {
    for fx in shaders {
        if let ShaderTarget::Group { id } = &fx.target {
            let area = graph
                .commands()
                .iter()
                .filter_map(|c| {
                    let scope = c.composite_groups.iter().position(|g| &g.id == id)?;
                    // Shader uniforms live in the target group's local space.
                    // Include descendant transforms before taking the union.
                    let points = c.bounds.corners().map(|point| {
                        c.composite_groups[scope + 1..]
                            .iter()
                            .rev()
                            .fold(point, |point, g| g.outer_point(point))
                    });
                    Some(LogicalRect::from_corners(points))
                })
                .reduce(LogicalRect::union);
            let Some(area) = area else { continue };
            // The clips that every member has in the space of the group.
            let mut members = graph.commands().iter().filter_map(|c| {
                let scope = c.composite_groups.iter().position(|g| &g.id == id)?;
                Some(
                    c.composite_groups[scope + 1..]
                        .iter()
                        .find(|g| g.is_moved())
                        .map_or((&c.clip_bounds, &c.rounded_clips), |g| {
                            (&g.clip_bounds, &g.rounded_clips)
                        }),
                )
            });
            let (mut clips, mut rounded) = members
                .next()
                .map(|(clips, rounded)| (clips.clone(), rounded.clone()))
                .unwrap();
            for (member_clips, member_rounded) in members {
                clips.retain(|clip| member_clips.contains(clip));
                rounded.retain(|clip| member_rounded.contains(clip));
            }
            let group =
                DrawCompositeGroup::shader(format!("shader:group:{}", fx.id), 0, area, &fx.shader)
                    .with_clips(&clips, &rounded);
            for cmd in graph.commands_mut() {
                // A node's earlier filter passes are groups inside its own
                // one. The shader draws what they filter.
                let passes = format!("{id}:filter-");
                if let Some(i) = cmd
                    .composite_groups
                    .iter()
                    .rposition(|g| &g.id == id || g.id.starts_with(&passes))
                {
                    cmd.composite_groups.insert(i + 1, group.clone());
                }
            }
        }
    }
}
