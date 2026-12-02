use super::{WgpuNativeRenderRuntimeOperation, WgpuNativeRenderRuntimePlan};
use crate::render_graph::{CompositeBlendMode, DrawCompositeGroup, RenderViewport};
use crate::renderer::backend::NativeRenderSubmission;
use std::collections::{BTreeMap, HashMap};

fn groups(submission: &NativeRenderSubmission) -> BTreeMap<&str, &[DrawCompositeGroup]> {
    submission
        .passes
        .iter()
        .flat_map(|p| &p.batches)
        .flat_map(|b| &b.commands)
        .filter(|c| !c.command.composite_groups.is_empty())
        .map(|c| (c.command.id.as_str(), c.command.composite_groups.as_slice()))
        .collect()
}

fn lookup<'a>(
    groups: &BTreeMap<&str, &'a [DrawCompositeGroup]>,
    id: &str,
) -> Option<&'a [DrawCompositeGroup]> {
    groups.get(id).copied().or_else(|| {
        groups
            .iter()
            .filter(|(key, _)| {
                id.strip_prefix(**key)
                    .is_some_and(|s| s == ":label" || s == ":border" || s.starts_with(":border:"))
            })
            .max_by_key(|(key, _)| key.len())
            .map(|(_, g)| *g)
    })
}

fn scale_group_to_physical(
    mut g: DrawCompositeGroup,
    viewport: Option<RenderViewport>,
    scale: f64,
) -> DrawCompositeGroup {
    let [a, b, c, d, tx, ty] = g.transform;
    let ox = viewport.map_or(0.0, |v| v.viewport_x * v.device_pixel_ratio);
    let oy = viewport.map_or(0.0, |v| v.viewport_y * v.device_pixel_ratio);
    g.transform = [
        a,
        b,
        c,
        d,
        tx * scale + ox - a * ox - c * oy,
        ty * scale + oy - b * ox - d * oy,
    ];
    for shader in g.transition_shader.iter_mut().chain(&mut g.layer_shader) {
        for bounds in std::iter::once(&mut shader.bounds).chain(&mut shader.clip) {
            bounds.x = bounds.x * scale + ox;
            bounds.y = bounds.y * scale + oy;
            bounds.width *= scale;
            bounds.height *= scale;
        }
        for clip in &mut shader.rounded_clips {
            clip.bounds.x = clip.bounds.x * scale + ox;
            clip.bounds.y = clip.bounds.y * scale + oy;
            clip.bounds.width *= scale;
            clip.bounds.height *= scale;
            clip.radius *= scale;
            clip.corner_radii = clip.corner_radii.map(|radii| radii.map(|r| r * scale));
        }
    }
    g.blur_radius *= scale;
    if let Some(lighting) = &mut g.character_lighting {
        lighting.bounds.x = lighting.bounds.x * scale + ox;
        lighting.bounds.y = lighting.bounds.y * scale + oy;
        lighting.bounds.width *= scale;
        lighting.bounds.height *= scale;
    }
    if let Some(shadow) = &mut g.drop_shadow {
        shadow.sigma *= scale;
        shadow.offset = shadow.offset.map(|n| n * scale);
    }
    g.mask_scale *= scale;
    if let Some(bounds) = &mut g.mask_bounds {
        bounds.x = bounds.x * scale + ox;
        bounds.y = bounds.y * scale + oy;
        bounds.width *= scale;
        bounds.height *= scale;
    }
    g
}

fn count_group_occurrences<'a>(
    per_draw: &'a [(f32, Vec<DrawCompositeGroup>)],
) -> HashMap<&'a str, usize> {
    let mut counts = HashMap::new();
    for (_, gs) in per_draw {
        for g in gs {
            *counts.entry(g.id.as_str()).or_insert(0) += 1;
        }
    }
    counts
}

pub(crate) fn plan_pass_effective_compositing(
    draw_command_ids: &[&str],
    submission: &NativeRenderSubmission,
) -> Vec<(f32, Vec<DrawCompositeGroup>)> {
    let group_map = groups(submission);
    let viewport = submission.passes.first().map(|p| p.viewport);
    let scale = submission
        .passes
        .first()
        .map_or(1.0, |p| p.viewport.physical_scale);

    let mut per_draw: Vec<(f32, Vec<DrawCompositeGroup>)> = draw_command_ids
        .iter()
        .map(|command_id| {
            let scaled = lookup(&group_map, command_id)
                .map(|gs| {
                    gs.iter()
                        .cloned()
                        .map(|g| scale_group_to_physical(g, viewport, scale))
                        .collect::<Vec<_>>()
                })
                .unwrap_or_default();
            (1.0_f32, scaled)
        })
        .collect();

    loop {
        let mut changed = false;
        let max_depth = per_draw.iter().map(|(_, gs)| gs.len()).max().unwrap_or(0);

        // 1. Prune no-op groups that introduce no effect, transform, blend, opacity, or backdrop boundary.
        'prune: for depth in (0..max_depth).rev() {
            let mut start = 0;
            while start < per_draw.len() {
                let Some(group) = per_draw[start].1.get(depth) else {
                    start += 1;
                    continue;
                };
                let group_id = group.id.clone();
                let mut end = start + 1;
                while end < per_draw.len()
                    && per_draw[end].1.get(depth).map(|g| g.id.as_str()) == Some(group_id.as_str())
                {
                    end += 1;
                }
                let all_noop = (start..end).all(|i| !per_draw[i].1[depth].requires_post_process());
                let needed_for_inner = (start..end).any(|i| {
                    per_draw[i].1[depth + 1..].iter().any(|deeper| {
                        deeper.transition_shader.is_some()
                            || deeper.blend_mode != CompositeBlendMode::Normal
                    }) || draw_command_ids[i] == format!("{group_id}:backdrop-blur")
                });
                if all_noop && !needed_for_inner {
                    for i in start..end {
                        per_draw[i].1.remove(depth);
                    }
                    changed = true;
                    break 'prune;
                }
                start = end;
            }
        }
        if changed {
            continue;
        }

        // 2. Merge nested pure-opacity stacking contexts covering the exact same draw span.
        'merge: for depth in 0..max_depth.saturating_sub(1) {
            let mut start = 0;
            while start < per_draw.len() {
                let Some(outer) = per_draw[start].1.get(depth) else {
                    start += 1;
                    continue;
                };
                let outer_id = outer.id.clone();
                let mut end = start + 1;
                while end < per_draw.len()
                    && per_draw[end].1.get(depth).map(|g| g.id.as_str()) == Some(outer_id.as_str())
                {
                    end += 1;
                }
                let Some(inner_id) = per_draw[start].1.get(depth + 1).map(|g| g.id.clone()) else {
                    start = end;
                    continue;
                };
                let inner_bounds_match = (start == 0
                    || per_draw[start - 1].1.get(depth + 1).map(|g| g.id.as_str())
                        != Some(inner_id.as_str()))
                    && (end == per_draw.len()
                        || per_draw[end].1.get(depth + 1).map(|g| g.id.as_str())
                            != Some(inner_id.as_str()));
                let outer_ref_opacity = per_draw[start].1[depth].opacity;
                let inner_ref_opacity = per_draw[start].1[depth + 1].opacity;
                let can_merge = inner_bounds_match
                    && (start..end).all(|i| {
                        let gs = &per_draw[i].1;
                        gs.get(depth + 1).map(|g| g.id.as_str()) == Some(inner_id.as_str())
                            && gs[depth].is_pure_opacity_only()
                            && gs[depth + 1].is_pure_opacity_only()
                            && (gs[depth].opacity - outer_ref_opacity).abs() <= 1e-6
                            && (gs[depth + 1].opacity - inner_ref_opacity).abs() <= 1e-6
                    })
                    && !(start..end)
                        .any(|i| draw_command_ids[i] == format!("{inner_id}:backdrop-blur"));
                if can_merge {
                    let combined = (outer_ref_opacity * inner_ref_opacity).clamp(0.0, 1.0);
                    for i in start..end {
                        per_draw[i].1[depth].opacity = combined;
                        per_draw[i].1.remove(depth + 1);
                    }
                    changed = true;
                    break 'merge;
                }
                start = end;
            }
        }
        if changed {
            continue;
        }

        // 3. Fold single-draw pure-opacity groups directly into per-vertex alpha (zero offscreen pass).
        let occurrences = count_group_occurrences(&per_draw);
        'fold: for i in 0..per_draw.len() {
            for depth in (0..per_draw[i].1.len()).rev() {
                let g = &per_draw[i].1[depth];
                if occurrences.get(g.id.as_str()).copied() == Some(1) && g.is_pure_opacity_only() {
                    let alpha = g.opacity.clamp(0.0, 1.0);
                    per_draw[i].0 = (per_draw[i].0 * alpha).clamp(0.0, 1.0);
                    per_draw[i].1.remove(depth);
                    changed = true;
                    break 'fold;
                }
            }
        }
        if !changed {
            break;
        }
    }

    per_draw
}

impl WgpuNativeRenderRuntimePlan {
    pub(super) fn attach_composite_groups(&mut self, submission: &NativeRenderSubmission) {
        let group_map = groups(submission);
        let viewport = submission.passes.first().map(|p| p.viewport);
        let scale = submission
            .passes
            .first()
            .map_or(1.0, |p| p.viewport.physical_scale);
        self.backdrop_blur_radii = submission
            .passes
            .iter()
            .flat_map(|p| &p.batches)
            .flat_map(|b| &b.commands)
            .filter_map(|c| match &c.command.params {
                crate::render_graph::DrawCommandParams::BackdropBlur(p) => {
                    Some((c.command.id.clone(), p.blur_radius * scale))
                }
                _ => None,
            })
            .collect();

        let mut pass_draws: Vec<Vec<String>> = Vec::new();
        let mut current: Option<Vec<String>> = None;
        for operation in &self.operations {
            match operation {
                WgpuNativeRenderRuntimeOperation::BeginRenderPass { .. } => {
                    current = Some(Vec::new());
                }
                WgpuNativeRenderRuntimeOperation::DrawIndexed { command_id, .. } => {
                    if let Some(list) = &mut current {
                        list.push(command_id.clone());
                    } else if let Some(gs) = lookup(&group_map, command_id) {
                        let scaled: Vec<_> = gs
                            .iter()
                            .cloned()
                            .filter(DrawCompositeGroup::requires_post_process)
                            .map(|g| scale_group_to_physical(g, viewport, scale))
                            .collect();
                        if !scaled.is_empty() {
                            self.composite_groups.insert(command_id.clone(), scaled);
                        }
                    }
                }
                WgpuNativeRenderRuntimeOperation::EndRenderPass { .. } => {
                    if let Some(list) = current.take() {
                        pass_draws.push(list);
                    }
                }
                _ => {}
            }
        }
        if let Some(list) = current {
            pass_draws.push(list);
        }

        for list in pass_draws {
            let refs = list.iter().map(String::as_str).collect::<Vec<_>>();
            let planned = plan_pass_effective_compositing(&refs, submission);
            for (command_id, (_, retained)) in list.into_iter().zip(planned) {
                if !retained.is_empty() {
                    self.composite_groups.insert(command_id, retained);
                }
            }
        }
    }
}
