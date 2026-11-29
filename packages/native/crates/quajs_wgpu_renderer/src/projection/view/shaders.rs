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
                .with_shader_clips(&cmd.clip_bounds, &cmd.rounded_clips);
                cmd.composite_groups.push(group.clone());
                for variant in cmd.interaction_variants.values_mut() {
                    variant.composite_groups.push(
                        group
                            .clone()
                            .with_shader_clips(&cmd.clip_bounds, &variant.rounded_clips),
                    );
                }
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
                for variant in cmd.interaction_variants.values_mut() {
                    variant.composite_groups.insert(0, group.clone());
                }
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
                            .fold(point, |[x, y], g| {
                                let [a, b, c, d, tx, ty] = g.transform;
                                [a * x + c * y + tx, b * x + d * y + ty]
                            })
                    });
                    Some(LogicalRect::from_corners(points))
                })
                .reduce(|a, b| {
                    let x = a.x.min(b.x);
                    let y = a.y.min(b.y);
                    LogicalRect {
                        x,
                        y,
                        width: (a.x + a.width).max(b.x + b.width) - x,
                        height: (a.y + a.height).max(b.y + b.height) - y,
                    }
                });
            let Some(area) = area else { continue };
            let mut members = graph
                .commands()
                .iter()
                .filter(|c| c.composite_groups.iter().any(|g| &g.id == id));
            let first = members.next().unwrap();
            let mut clips = first.clip_bounds.clone();
            let mut rounded = first.rounded_clips.clone();
            for command in members {
                clips.retain(|clip| command.clip_bounds.contains(clip));
                rounded.retain(|clip| command.rounded_clips.contains(clip));
            }
            let group =
                DrawCompositeGroup::shader(format!("shader:group:{}", fx.id), 0, area, &fx.shader)
                    .with_shader_clips(&clips, &rounded);
            for cmd in graph.commands_mut() {
                if let Some(i) = cmd.composite_groups.iter().position(|g| &g.id == id) {
                    cmd.composite_groups.insert(i + 1, group.clone());
                    for variant in cmd.interaction_variants.values_mut() {
                        if let Some(i) = variant.composite_groups.iter().position(|g| &g.id == id) {
                            variant.composite_groups.insert(i + 1, group.clone());
                        }
                    }
                }
            }
        }
    }
}
