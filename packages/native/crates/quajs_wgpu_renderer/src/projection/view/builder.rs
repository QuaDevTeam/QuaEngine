use crate::projection::{
    background::append_background_commands_with_video_frame_resources,
    character::append_character_commands,
    choices::append_choice_commands_with_dialogue,
    common::{
        embed_candidate_resource_ids, insert_unique_safe_native_dispatch_identifier,
        is_safe_native_asset_name, is_safe_native_dispatch_identifier,
    },
    dialogue::builder::{build_dialogue_commands_with_measurement, TextHeightMeasurer},
    effects::append_effect_commands,
    safety::{is_safe_native_opacity, is_safe_native_z_index},
    scene_transition::append_scene_transition_commands,
    ui::append_ui_commands,
};
use crate::render_graph::{
    DrawCommand, DrawCommandKind, DrawCommandParams, EmbedDrawParams, EmbedSurfaceDescriptor,
    LogicalRect, MediaFit, MediaOrigin, RenderGraph,
};
use crate::resources::ResourceId;
use crate::stage_layout::ResolvedStageLayout;
use crate::video::VideoBackendFrameResourceMap;

use super::types::{EmbedLayerProjection, ViewProjection};

pub fn build_view_render_graph(layout: ResolvedStageLayout, view: &ViewProjection) -> RenderGraph {
    build_view_render_graph_with_video_frame_resources(
        layout,
        view,
        &VideoBackendFrameResourceMap::new(),
    )
}

pub fn build_view_render_graph_with_video_frame_resources(
    layout: ResolvedStageLayout,
    view: &ViewProjection,
    video_frame_resources: &VideoBackendFrameResourceMap,
) -> RenderGraph {
    let mut graph = RenderGraph::new(layout);
    append_view_commands_with_video_frame_resources(&mut graph, view, video_frame_resources);
    graph
}

pub fn append_view_commands(graph: &mut RenderGraph, view: &ViewProjection) {
    append_view_commands_with_video_frame_resources(
        graph,
        view,
        &VideoBackendFrameResourceMap::new(),
    );
}

pub fn append_view_commands_with_video_frame_resources(
    graph: &mut RenderGraph,
    view: &ViewProjection,
    video_frame_resources: &VideoBackendFrameResourceMap,
) {
    append_view_commands_with_measurement(graph, view, video_frame_resources, &|_, _| None);
}

pub(crate) fn append_view_commands_with_measurement(
    graph: &mut RenderGraph,
    view: &ViewProjection,
    video_frame_resources: &VideoBackendFrameResourceMap,
    measure: &TextHeightMeasurer<'_>,
) {
    if let Some(background) = &view.background {
        append_background_commands_with_video_frame_resources(
            graph,
            background,
            video_frame_resources,
        );
    }

    append_character_commands(graph, &view.characters);
    crate::projection::character::lighting::apply_character_lighting(
        graph,
        &view.characters,
        view.background
            .as_ref()
            .and_then(|b| b.character_lighting.as_ref()),
    );

    if let Some(dialogue) = &view.dialogue {
        graph.extend(build_dialogue_commands_with_measurement(
            &graph.layout,
            dialogue,
            measure,
        ));
    }

    if let Some(choices) = &view.choices {
        append_choice_commands_with_dialogue(
            graph,
            choices,
            view.dialogue
                .as_ref()
                .is_some_and(|dialogue| dialogue.visible),
        );
    }

    if let Some(ui) = &view.ui {
        let ui = super::shaders::ui_with_shaders(ui, &view.layer_shaders);
        append_ui_commands(graph, &ui);
        for command in graph
            .commands_mut()
            .iter_mut()
            .filter(|c| c.id.starts_with("ui:"))
        {
            if let crate::render_graph::DrawCommandParams::Video(video) = &mut command.params {
                if let Some(frame) = video_frame_resources.get(&command.id) {
                    video.frame_resource_id = Some(frame.resource_id.clone());
                    video.fallback_reason = None;
                    if !command.resource_ids.contains(&frame.resource_id) {
                        command.resource_ids.push(frame.resource_id.clone());
                    }
                }
            }
        }
    }

    append_effect_commands(graph, &view.effects);
    append_embed_layer_commands(graph, &view.embed_layers);

    if let Some(scene_transition) = &view.scene_transition {
        append_scene_transition_commands(graph, scene_transition);
    }
    super::shaders::apply(graph, &view.layer_shaders);
    apply_motion(graph, view);
    super::shaders::apply_groups(graph, &view.layer_shaders);
}

fn apply_motion(graph: &mut RenderGraph, view: &ViewProjection) {
    use crate::render_graph::{DrawCompositeGroup, LogicalRect, RenderPlane};
    let neutral = crate::projection::motion::MotionProjection::default();
    if view.stage.as_ref().is_none_or(|m| m == &neutral)
        && view.camera.as_ref().is_none_or(|m| m == &neutral)
        && view.dialogue.as_ref().is_none_or(|d| d.motion == neutral)
        && view
            .choices
            .as_ref()
            .is_none_or(|c| c.motion == neutral && c.choices.iter().all(|c| c.motion == neutral))
        && view
            .ui
            .as_ref()
            .is_none_or(|ui| ui.overlays.iter().all(|o| o.motion == neutral))
    {
        return;
    }
    let stage = view
        .stage
        .as_ref()
        .and_then(|m| m.group("motion:stage".into(), LogicalRect::default(), false));
    let camera = view
        .camera
        .as_ref()
        .and_then(|m| m.group("motion:camera".into(), LogicalRect::default(), true));
    let bounds = |prefix: &str| {
        graph
            .commands()
            .iter()
            .find(|c| c.id == prefix)
            .map(|c| c.bounds)
            .unwrap_or_default()
    };
    let dialogue = view.dialogue.as_ref().and_then(|d| {
        d.motion
            .group("motion:dialogue".into(), bounds("dialogue:panel"), false)
    });
    let choices = view.choices.as_ref().and_then(|c| {
        c.motion
            .group("motion:choices".into(), bounds("choices:panel"), false)
    });
    let overlays = view
        .ui
        .as_ref()
        .map(|ui| {
            ui.overlays
                .iter()
                .filter_map(|o| {
                    o.motion
                        .group(
                            format!("motion:ui:{}", o.element_id),
                            bounds(&format!("ui:{}", o.element_id)),
                            false,
                        )
                        .map(|mut g| {
                            // Motion creates a stacking context at the overlay's
                            // existing effective stack position.
                            g.z_index = graph
                                .commands()
                                .iter()
                                .find(|c| c.id == format!("ui:{}", o.element_id))
                                .map_or(0, |c| c.z_index);
                            (o.element_id.clone(), g)
                        })
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    for command in graph.commands_mut() {
        if matches!(
            command.plane,
            RenderPlane::Scene | RenderPlane::Subject | RenderPlane::Stage
        ) && (stage.is_some() || camera.is_some())
        {
            let mut groups = Vec::new();
            groups.extend(stage.iter().cloned());
            groups.extend(camera.iter().cloned());
            groups.push(DrawCompositeGroup {
                id: format!("motion:plane:{:?}", command.plane),
                z_index: command.plane.z_base(),
                ..Default::default()
            });
            groups.append(&mut command.composite_groups);
            command.composite_groups = groups;
            command.plane = RenderPlane::Scene;
        }
        if command.id.starts_with("dialogue:") {
            if let Some(group) = &dialogue {
                command.prepend_group(group);
            }
        }
        if command.id.starts_with("choice:") || command.id.starts_with("choices:") {
            if let Some(choice) = view.choices.as_ref().and_then(|set| {
                set.choices
                    .iter()
                    .find(|choice| command.id == format!("choice:{}", choice.id))
            }) {
                if let Some(group) = choice.motion.group(
                    format!("motion:choice:{}", choice.id),
                    command.bounds,
                    false,
                ) {
                    command.prepend_group(&group);
                }
            }
            if let Some(group) = &choices {
                command.prepend_group(group);
            }
        }
        if let Some((_, group)) = overlays.iter().find(|(id, _)| {
            command.id == format!("ui:{id}") || command.id.starts_with(&format!("ui:{id}:"))
        }) {
            command.prepend_group(group);
        }
    }
    graph.sort_commands();
}

fn append_embed_layer_commands(graph: &mut RenderGraph, layers: &[EmbedLayerProjection]) {
    if layers.is_empty() {
        return;
    }
    let mut seen_ids = std::collections::BTreeSet::new();
    let mut commands = Vec::new();
    let physical_scale = graph.layout.physical_scale.max(0.01);
    for layer in layers {
        if !layer.visible
            || layer
                .embed_type
                .as_deref()
                .is_some_and(|embed_type| !is_safe_native_dispatch_identifier(embed_type))
            || layer
                .src
                .as_deref()
                .is_some_and(|src| !is_safe_native_asset_name(src))
            || !insert_unique_safe_native_dispatch_identifier(&mut seen_ids, &layer.id)
            || !is_safe_native_opacity(layer.opacity)
            || !is_safe_native_z_index(layer.z_index)
            || !layer.rotation.is_finite()
        {
            continue;
        }
        let Some(width) = finite_dimension(layer.width, 512.0) else {
            continue;
        };
        let Some(height) = finite_dimension(layer.height, 512.0) else {
            continue;
        };
        let Some(scale_x) = finite_scale(layer.scale, layer.scale_x) else {
            continue;
        };
        let Some(scale_y) = finite_scale(layer.scale, layer.scale_y) else {
            continue;
        };
        let resolved_w = width * scale_x.abs();
        let resolved_h = height * scale_y.abs();
        let Some(px) = resolve_layer_axis(layer.x, layer.x_percent, graph.layout.logical_width)
        else {
            continue;
        };
        let Some(py) = resolve_layer_axis(layer.y, layer.y_percent, graph.layout.logical_height)
        else {
            continue;
        };
        let Some(anchor_x) = layer
            .anchor_x
            .map_or(Some(0.5), |v| v.is_finite().then_some(v))
        else {
            continue;
        };
        let Some(anchor_y) = layer
            .anchor_y
            .map_or(Some(0.5), |v| v.is_finite().then_some(v))
        else {
            continue;
        };
        let bounds = LogicalRect {
            x: px - resolved_w * anchor_x,
            y: py - resolved_h * anchor_y,
            width: resolved_w,
            height: resolved_h,
        };
        if bounds.is_empty() {
            continue;
        }
        let plane_slug = layer.plane.as_str();
        let asset_type = "embed".to_string();
        let asset_name = format!("stage:{}:{}:{}", plane_slug.len(), plane_slug, layer.id);
        let resource_id = ResourceId::new(format!("{asset_type}:{asset_name}"));
        let slot_id = format!("stage:{plane_slug}:{}", layer.id);
        let resource_ids =
            embed_candidate_resource_ids(&slot_id, &layer.id, layer.src.as_deref(), &resource_id);
        let pixel_width = (bounds.width * physical_scale).round().clamp(1.0, 8192.0) as u32;
        let pixel_height = (bounds.height * physical_scale).round().clamp(1.0, 8192.0) as u32;
        let mut command = DrawCommand::new(
            format!("embed-layer:{plane_slug}:{}", layer.id),
            layer.plane.to_render_plane(),
            DrawCommandKind::Embed,
            bounds,
        )
        .z_index(layer.z_index)
        .opacity(layer.opacity)
        .resources(resource_ids)
        .params(DrawCommandParams::Embed(EmbedDrawParams {
            surface_id: layer.id.clone(),
            slot_id: slot_id.clone(),
            embed_type: layer.embed_type.clone(),
            src: layer.src.clone(),
            fit: MediaFit::Contain,
            origin: MediaOrigin::default(),
            rotation_degrees: layer.rotation,
            flip_horizontal: scale_x < 0.0,
            flip_vertical: scale_y < 0.0,
            brightness: 1.0,
            saturation: 1.0,
            contrast: 1.0,
            grayscale: 0.0,
            sepia: 0.0,
            hue_rotate_radians: 0.0,
            invert: 0.0,
        }))
        .embed_surface(EmbedSurfaceDescriptor {
            resource_id,
            surface_id: layer.id.clone(),
            slot_id,
            embed_type: layer.embed_type.clone(),
            src: layer.src.clone(),
            props: layer.props.clone(),
            logical_bounds: bounds,
            pixel_width,
            pixel_height,
            intent: None,
            owner_package_id: None,
            required_package_ids: Default::default(),
        });
        if let Some(pkg) = layer.provenance.safe_content_package_id() {
            command = command.owned_by(pkg);
        }
        command = command.require_packages(
            layer
                .provenance
                .safe_required_runtime_packages()
                .map(str::to_owned),
        );
        commands.push(command);
    }
    graph.extend(commands);
}

fn finite_dimension(value: Option<f64>, fallback: f64) -> Option<f64> {
    let v = value.unwrap_or(fallback);
    (v.is_finite() && (0.0..=1_000_000.0).contains(&v)).then_some(v)
}

fn finite_scale(scale: Option<f64>, axis: Option<f64>) -> Option<f64> {
    let s = scale.unwrap_or(1.0);
    let a = axis.unwrap_or(1.0);
    let product = s * a;
    (s.is_finite() && a.is_finite() && product.is_finite() && product.abs() <= 1000.0)
        .then_some(product)
}

fn resolve_layer_axis(abs: Option<f64>, pct: Option<f64>, extent: f64) -> Option<f64> {
    if let Some(p) = pct {
        return p.is_finite().then_some(extent * p / 100.0);
    }
    if let Some(a) = abs {
        return a.is_finite().then_some(a);
    }
    Some(extent / 2.0)
}
