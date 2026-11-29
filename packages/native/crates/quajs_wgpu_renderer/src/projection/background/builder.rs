use crate::projection::common::{
    insert_unique_safe_native_dispatch_identifier, is_safe_native_asset_name,
    is_safe_native_asset_type, is_safe_native_dispatch_identifier, PackageProvenance,
};
use crate::projection::safety::{
    is_safe_native_background_geometry, is_safe_native_background_origin,
    is_safe_native_background_rotation, is_safe_native_opacity, is_safe_native_video_playback_rate,
    is_safe_native_video_volume, is_safe_native_z_index,
};
use crate::render_graph::{
    CompositeBlendMode, CompositeColorFilter, CompositeMaskMode, DrawCommand, DrawCommandKind,
    DrawCommandParams, DrawCompositeGroup, ImageDrawParams, LogicalRect, RenderGraph, RenderPlane,
    VideoDrawParams,
};
use crate::resources::ResourceId;
use crate::stage_layout::ResolvedStageLayout;
use crate::video::VideoBackendFrameResourceMap;

use super::layout::{full_stage_rect, media_fit, media_origin, resolve_background_bounds};
use super::types::{
    BackgroundCompositionProjection, BackgroundLayerProjection, BackgroundMode,
    BackgroundProjection, BackgroundVideoProjection,
};

pub fn append_background_commands(graph: &mut RenderGraph, background: &BackgroundProjection) {
    graph.extend(build_background_commands_with_video_frame_resources(
        &graph.layout,
        background,
        &VideoBackendFrameResourceMap::new(),
    ));
}

pub fn append_background_commands_with_video_frame_resources(
    graph: &mut RenderGraph,
    background: &BackgroundProjection,
    video_frame_resources: &VideoBackendFrameResourceMap,
) {
    graph.extend(build_background_commands_with_video_frame_resources(
        &graph.layout,
        background,
        video_frame_resources,
    ));
}

pub fn build_background_commands(
    layout: &ResolvedStageLayout,
    background: &BackgroundProjection,
) -> Vec<DrawCommand> {
    build_background_commands_with_video_frame_resources(
        layout,
        background,
        &VideoBackendFrameResourceMap::new(),
    )
}

pub fn build_background_commands_with_video_frame_resources(
    layout: &ResolvedStageLayout,
    background: &BackgroundProjection,
    video_frame_resources: &VideoBackendFrameResourceMap,
) -> Vec<DrawCommand> {
    if !is_safe_native_opacity(background.opacity)
        || !is_safe_native_background_geometry(
            background.x,
            background.y,
            background.width,
            background.height,
            background.scale,
        )
        || !is_safe_native_background_rotation(background.rotation)
        || !is_safe_native_background_origin(background.origin.as_deref())
    {
        return Vec::new();
    }
    if let Some(fade) = &background.crossfade {
        return mix_background_pictures(
            layout,
            &fade.pictures,
            fade.progress,
            None,
            video_frame_resources,
        );
    }
    if let Some(shader) = &background.shader_transition {
        if let Some(pictures) = &shader.pictures {
            return mix_background_pictures(
                layout,
                pictures,
                shader.progress,
                Some(&shader.shader),
                video_frame_resources,
            );
        }
    }
    let mut content_layout;
    let layer_layout = if background.mode == BackgroundMode::Layered {
        content_layout = layout.clone();
        content_layout.logical_width = background.width.unwrap_or(layout.logical_width);
        content_layout.logical_height = background.height.unwrap_or(layout.logical_height);
        &content_layout
    } else {
        layout
    };
    let parent_transform = box_transform(
        full_stage_rect(layer_layout),
        background.origin.as_deref(),
        background.x,
        background.y,
        background.scale,
        background.rotation,
    );
    let mut commands: Vec<DrawCommand> = match background.mode {
        BackgroundMode::Image => background
            .asset_name
            .as_deref()
            .filter(|asset_name| is_safe_native_asset_name(asset_name))
            .and_then(|asset_name| {
                background_image_command(layout, "background:main", asset_name, background)
            })
            .into_iter()
            .collect(),
        BackgroundMode::Layered => background
            .layers
            .iter()
            .filter_map({
                let mut seen_layer_ids = std::collections::BTreeSet::new();
                move |layer| {
                    if !layer.visible
                        || !is_safe_native_dispatch_identifier(&layer.id)
                        || !is_safe_native_asset_name(&layer.asset_name)
                    {
                        return None;
                    }
                    let command = background_layer_command(
                        layer_layout,
                        layer,
                        background,
                        parent_transform,
                        video_frame_resources,
                    )?;
                    insert_unique_safe_native_dispatch_identifier(&mut seen_layer_ids, &layer.id)
                        .then_some(command)
                }
            })
            .collect(),
        BackgroundMode::Video => background
            .video
            .as_ref()
            .filter(|video| is_safe_native_asset_name(&video.asset_name))
            .and_then(|video| {
                background_video_command(layout, background, video, video_frame_resources)
            })
            .into_iter()
            .collect(),
        // Unknown / future modes produce no draw commands rather than failing.
        BackgroundMode::Unknown => Vec::new(),
    };
    if background.mode == BackgroundMode::Layered {
        // Web's transformed layered root is a stacking context even at full
        // opacity: children blend with siblings, never with external content.
        let mut group = composition_group(
            "background:root",
            0,
            background.opacity,
            background.composition.as_ref(),
        );
        // Input layers are placed before rasterization, so panning can reveal
        // pixels authored outside the stage. Apply group effects once in that space.
        let [a, b, c, d, tx, ty] = parent_transform;
        if group.mask_resource_id.is_some() {
            let w = layer_layout.logical_width;
            let h = layer_layout.logical_height;
            group.mask_bounds = Some(LogicalRect {
                x: tx + (a * w + c * h - w * background.scale) * 0.5,
                y: ty + (b * w + d * h - h * background.scale) * 0.5,
                width: w * background.scale,
                height: h * background.scale,
            });
            group.mask_rotation = background.rotation;
            group.mask_scale = background.scale;
        }
        group.blur_radius *= background.scale;
        if let Some(shadow) = &mut group.drop_shadow {
            let [dx, dy] = shadow.offset;
            shadow.offset = [a * dx + c * dy, b * dx + d * dy];
            shadow.sigma *= background.scale;
        }
        for command in &mut commands {
            command.composite_groups.insert(0, group.clone());
            if let Some(id) = &group.mask_resource_id {
                if !command.resource_ids.iter().any(|r| r.as_str() == id) {
                    command.resource_ids.push(ResourceId::new(id));
                }
            }
            // Preserve the layer owner while retaining parent dependencies.
            if let Some(id) = background.provenance.safe_content_package_id() {
                command.required_package_ids.insert(id.to_string());
            }
            for id in background.provenance.safe_required_runtime_packages() {
                command.required_package_ids.insert(id.to_string());
            }
        }
    }
    if let Some(transition) = &background.shader_transition {
        for command in &mut commands {
            let incoming = transition
                .incoming_layer_ids
                .iter()
                .any(|id| command.id == format!("background:layer:{id}"));
            command.composite_groups.insert(
                1.min(command.composite_groups.len()),
                DrawCompositeGroup {
                    id: if incoming {
                        "background:transition:new"
                    } else {
                        "background:transition:old"
                    }
                    .into(),
                    z_index: if incoming { 1000 } else { 0 },
                    transition_shader: incoming.then(|| crate::render_graph::CompositeShader {
                        bounds: full_stage_rect(layout),
                        clip: None,
                        rounded_clips: Vec::new(),
                        source: transition.shader.wgsl.as_str().into(),
                        progress: transition.progress,
                        params: transition.shader.params,
                    }),
                    ..Default::default()
                },
            );
        }
    }
    commands
}

fn mix_background_pictures(
    layout: &ResolvedStageLayout,
    pictures: &super::types::BackgroundTransitionPictures,
    progress: f32,
    shader: Option<&super::types::BackgroundShaderDefinition>,
    videos: &VideoBackendFrameResourceMap,
) -> Vec<DrawCommand> {
    let progress = progress.clamp(0.0, 1.0);
    let mut old =
        build_background_commands_with_video_frame_resources(layout, &pictures.from, videos);
    let mut incoming = std::borrow::Cow::Borrowed(&pictures.to);
    if incoming.mode == BackgroundMode::Video
        && incoming.video.as_ref().is_some_and(|v| v.slot.is_none())
    {
        let video = incoming.to_mut().video.as_mut().unwrap();
        video.slot = Some("base".into());
    }
    let mut new = build_background_commands_with_video_frame_resources(layout, &incoming, videos);
    // Runtime draw operations and texture bindings are keyed by command ID.
    // A direct pair of pictures can legitimately use the same main image or layer ID.
    let incoming_ids: std::collections::BTreeSet<_> = new.iter().map(|c| c.id.as_str()).collect();
    for command in &mut old {
        if incoming_ids.contains(command.id.as_str()) {
            command.id = format!("background:dissolve:from:{}", command.id);
        }
    }
    // An author program can generate pixels even from two empty pictures.
    // Give its incoming pass a transparent input when there is no drawable.
    if shader.is_some() && new.is_empty() {
        new.push(DrawCommand::transparent_input(
            "background:dissolve:empty".into(),
            RenderPlane::Scene,
            full_stage_rect(layout),
        ));
    }
    // A built-in dissolve to or from transparent only needs group opacity.
    let mix = shader.is_some() || (!old.is_empty() && !new.is_empty());
    // Keep the public group address on the result of the entire dissolve.
    let root = DrawCompositeGroup {
        id: "background:root".into(),
        ..Default::default()
    };
    for (incoming, commands) in [(false, &mut old), (true, &mut new)] {
        let group = DrawCompositeGroup {
            id: if incoming {
                "background:dissolve:to"
            } else {
                "background:dissolve:from"
            }
            .into(),
            z_index: i32::from(incoming),
            opacity: if mix {
                1.0
            } else if incoming {
                progress
            } else {
                1.0 - progress
            },
            transition_shader: (mix && incoming).then(|| crate::render_graph::CompositeShader {
                bounds: full_stage_rect(layout),
                clip: None,
                rounded_clips: Vec::new(),
                source: shader
                    .map_or(crate::render_graph::composite::CROSSFADE_WGSL, |s| {
                        s.wgsl.as_str()
                    })
                    .into(),
                progress,
                params: shader.map_or([0.0; 4], |s| s.params),
            }),
            ..Default::default()
        };
        for command in commands {
            if command.composite_groups.first() == Some(&root) {
                command.composite_groups.remove(0);
            } else if let Some(style) = command.composite_groups.first_mut() {
                if style.id == root.id {
                    style.id = format!("{}:style", group.id);
                }
            }
            command
                .composite_groups
                .splice(0..0, [root.clone(), group.clone()]);
        }
    }
    old.extend(new);
    old
}

fn background_image_command(
    layout: &ResolvedStageLayout,
    id: &str,
    asset_name: &str,
    background: &BackgroundProjection,
) -> Option<DrawCommand> {
    if !is_safe_native_background_geometry(
        background.x,
        background.y,
        background.width,
        background.height,
        background.scale,
    ) || !is_safe_native_opacity(background.opacity)
        || !is_safe_native_background_rotation(background.rotation)
        || !is_safe_native_background_origin(background.origin.as_deref())
    {
        return None;
    }

    let bounds = paint_bounds(layout, background);
    let asset_type = resolve_background_asset_type(background.asset_type.as_deref())?;
    let command = DrawCommand::new(id, RenderPlane::Scene, DrawCommandKind::Image, bounds)
        .opacity(background.opacity)
        .resource(background_resource_id(&asset_type, asset_name))
        .params(DrawCommandParams::Image(ImageDrawParams {
            sampling: Default::default(),
            asset_type,
            asset_name: asset_name.to_string(),
            fit: media_fit(background.fit),
            origin: Default::default(),
            source: full_stage_rect(layout),
            rotation_degrees: 0.0,
            brightness: 1.0,
            saturation: 1.0,
            contrast: 1.0,
            grayscale: 0.0,
            sepia: 0.0,
            hue_rotate_radians: 0.0,
            invert: 0.0,
        }));

    Some(finish_picture(
        apply_provenance(command, &background.provenance),
        background,
    ))
}

fn background_layer_command(
    layout: &ResolvedStageLayout,
    layer: &BackgroundLayerProjection,
    parent: &BackgroundProjection,
    parent_transform: [f64; 6],
    frames: &VideoBackendFrameResourceMap,
) -> Option<DrawCommand> {
    if !is_safe_native_background_geometry(layer.x, layer.y, layer.width, layer.height, layer.scale)
        || !is_safe_native_opacity(layer.opacity)
        || !is_safe_native_background_rotation(layer.rotation)
        || !is_safe_native_background_origin(layer.origin.as_deref())
        || !is_safe_native_z_index(layer.z_index)
    {
        return None;
    }

    let origin = media_origin(layer.origin.as_deref());
    let ox = layer.width.unwrap_or(layout.logical_width) * origin.x;
    let oy = layer.height.unwrap_or(layout.logical_height) * origin.y;
    let [a, b, c, d, tx, ty] = parent_transform;
    let (px, py) = (layer.x + ox, layer.y + oy);
    let id = format!("background:layer:{}", layer.id);
    let picture = BackgroundProjection {
        x: a * px + c * py + tx - ox,
        y: b * px + d * py + ty - oy,
        width: layer.width,
        height: layer.height,
        scale: layer.scale * parent.scale,
        rotation: layer.rotation + parent.rotation,
        opacity: layer.opacity,
        asset_type: layer.asset_type.clone(),
        origin: layer.origin.clone(),
        fit: layer.fit,
        composition: layer.composition.clone(),
        provenance: layer.provenance.clone(),
        ..Default::default()
    };
    let mut command = if let Some(video) = layer.video_projection() {
        background_video_command(layout, &picture, &video, frames)?
    } else {
        background_image_command(layout, &id, &layer.asset_name, &picture)?
    };
    command.id.clone_from(&id);
    command.z_index = layer.z_index;
    for group in &mut command.composite_groups {
        group.id.clone_from(&id);
        group.z_index = layer.z_index;
    }
    Some(command)
}

fn background_video_command(
    layout: &ResolvedStageLayout,
    background: &BackgroundProjection,
    video: &BackgroundVideoProjection,
    video_frame_resources: &VideoBackendFrameResourceMap,
) -> Option<DrawCommand> {
    if !is_safe_native_opacity(video.opacity)
        || !is_safe_native_background_origin(video.origin.as_deref())
        || !is_safe_native_video_volume(video.volume)
        || !is_safe_native_video_playback_rate(video.playback_rate)
    {
        return None;
    }

    let asset_type = "video".to_string();
    let frame = if video.slot.is_none() && !video_frame_resources.is_empty() {
        video_frame_resources
            .get(&video.in_base_slot().stream_id())
            .or_else(|| video_frame_resources.get(crate::video::BACKGROUND_VIDEO_STREAM_ID))
    } else {
        video_frame_resources.get(&video.stream_id())
    };
    let frame_resource_id = frame.map(|frame| frame.resource_id.clone());
    let poster_asset_name = video
        .poster
        .as_deref()
        .filter(|poster| is_safe_native_asset_name(poster))
        .map(ToString::to_string);
    let mut command = DrawCommand::new(
        "background:video",
        RenderPlane::Scene,
        DrawCommandKind::VideoFrame,
        paint_bounds(layout, background),
    )
    .opacity(background.opacity)
    .params(DrawCommandParams::Video(VideoDrawParams {
        asset_type,
        asset_name: video.asset_name.clone(),
        frame_resource_id: frame_resource_id.clone(),
        poster_asset_name: poster_asset_name.clone(),
        looped: video.looped,
        muted: video.muted,
        volume: video.volume,
        playback_rate: video.playback_rate,
        seek_ms: video.seek_ms,
        offset_ms: video.offset_ms,
        fit: media_fit(background.fit),
        origin: Default::default(),
        source: full_stage_rect(layout),
        fallback_reason: frame_resource_id
            .is_none()
            .then(|| "native video decode backend is not active".to_string()),
    }));

    if let Some(frame_resource_id) = frame_resource_id {
        command = command.resource(frame_resource_id);
    } else if let Some(poster) = &poster_asset_name {
        command = command.resource(background_resource_id("images", poster));
    }

    let mut command = apply_provenance(command, &background.provenance);
    if let Some(owner) = &command.owner_package_id {
        command.required_package_ids.insert(owner.clone());
    }
    Some(finish_picture(
        apply_provenance(command, &video.provenance),
        background,
    ))
}

fn paint_bounds(layout: &ResolvedStageLayout, bg: &BackgroundProjection) -> LogicalRect {
    let translated = bg.scale == 1.0 && bg.rotation == 0.0;
    resolve_background_bounds(
        layout,
        if translated { bg.x } else { 0.0 },
        if translated { bg.y } else { 0.0 },
        bg.width,
        bg.height,
        1.0,
    )
}

fn box_transform(
    bounds: LogicalRect,
    origin: Option<&str>,
    x: f64,
    y: f64,
    scale: f64,
    degrees: f64,
) -> [f64; 6] {
    let origin = media_origin(origin);
    let (px, py) = (bounds.width * origin.x, bounds.height * origin.y);
    let (sin, cos) = degrees.to_radians().sin_cos();
    let (a, b) = (scale * cos, scale * sin);
    [
        a,
        b,
        -b,
        a,
        x + px - a * px + b * py,
        y + py - b * px - a * py,
    ]
}

fn finish_picture(command: DrawCommand, bg: &BackgroundProjection) -> DrawCommand {
    let mut command = apply_mask_resource(
        apply_composition(command, bg.composition.as_ref()),
        bg.composition.as_ref(),
    );
    if bg.scale != 1.0 || bg.rotation != 0.0 {
        if command.composite_groups.is_empty() {
            command.composite_groups.push(DrawCompositeGroup {
                id: command.id.clone(),
                z_index: command.z_index,
                ..Default::default()
            });
        }
        command.composite_groups[0].transform = box_transform(
            command.bounds,
            bg.origin.as_deref(),
            bg.x,
            bg.y,
            bg.scale,
            bg.rotation,
        );
    }
    command
}

fn apply_provenance(mut command: DrawCommand, provenance: &PackageProvenance) -> DrawCommand {
    if let Some(package_id) = provenance.safe_content_package_id() {
        command = command.owned_by(package_id);
    }

    for package_id in provenance.safe_required_runtime_packages() {
        command = command.require_package(package_id);
    }

    command
}

fn background_resource_id(asset_type: &str, asset_name: &str) -> ResourceId {
    ResourceId::new(format!("{asset_type}:{asset_name}"))
}

fn resolve_background_asset_type(asset_type: Option<&str>) -> Option<String> {
    match asset_type {
        Some(asset_type) if is_safe_native_asset_type(asset_type) => Some(asset_type.to_string()),
        Some(_) => None,
        None => Some("images".to_string()),
    }
}

fn apply_composition(
    mut command: DrawCommand,
    composition: Option<&BackgroundCompositionProjection>,
) -> DrawCommand {
    if let Some(composition) = composition {
        let mut group = composition_group(
            &command.id,
            command.z_index,
            command.opacity,
            Some(composition),
        );
        if group.mask_resource_id.is_some() {
            group.mask_bounds = Some(command.bounds);
        }
        if composition.isolation
            || group.blend_mode != CompositeBlendMode::Normal
            || group.blur_radius > 0.0
            || group.color_filter != CompositeColorFilter::default()
            || group.mask_resource_id.is_some()
            || group.drop_shadow.is_some()
        {
            // Alpha belongs to the group, not to each pixel before the filter.
            command.opacity = 1.0;
            command.composite_groups.push(group);
        }
    }
    command
}

fn apply_mask_resource(
    mut command: DrawCommand,
    composition: Option<&BackgroundCompositionProjection>,
) -> DrawCommand {
    let Some(mask) = composition.and_then(|value| value.mask.as_ref()) else {
        return command;
    };
    let Some(asset_name) = mask
        .asset_name
        .as_deref()
        .filter(|value| is_safe_native_asset_name(value))
    else {
        return command;
    };
    let Some(asset_type) = resolve_background_asset_type(mask.asset_type.as_deref()) else {
        return command;
    };
    // Include the mask in QPK lookup and package unload guards. The compositor
    // samples it separately from the source image.
    command = command.resource(background_resource_id(&asset_type, asset_name));
    command
}

fn composition_group(
    id: &str,
    z_index: i32,
    opacity: f32,
    composition: Option<&BackgroundCompositionProjection>,
) -> DrawCompositeGroup {
    let filter = composition
        .and_then(|c| c.filter.as_ref())
        .cloned()
        .unwrap_or_default();
    DrawCompositeGroup {
        transition_shader: None,
        layer_shader: None,
        character_lighting: None,
        transform: [1.0, 0.0, 0.0, 1.0, 0.0, 0.0],
        id: id.to_string(),
        z_index,
        opacity,
        blur_radius: filter.blur,
        blend_mode: CompositeBlendMode::from_css(
            composition
                .and_then(|c| c.blend_mode.as_deref())
                .unwrap_or("normal"),
        ),
        color_filter: CompositeColorFilter {
            brightness: filter.brightness as f32,
            contrast: filter.contrast as f32,
            saturation: filter.saturate as f32,
            hue_rotate_radians: filter.hue_rotate.to_radians() as f32,
            grayscale: filter.grayscale as f32,
            sepia: filter.sepia as f32,
            invert: filter.invert as f32,
        },
        drop_shadow: filter
            .drop_shadow
            .as_deref()
            .and_then(super::shadow::parse_drop_shadow),
        mask_resource_id: composition.and_then(|c| c.mask.as_ref()).and_then(|mask| {
            let name = mask
                .asset_name
                .as_deref()
                .filter(|name| is_safe_native_asset_name(name))?;
            let asset_type = resolve_background_asset_type(mask.asset_type.as_deref())?;
            Some(
                background_resource_id(&asset_type, name)
                    .as_str()
                    .to_string(),
            )
        }),
        mask_mode: match composition
            .and_then(|c| c.mask.as_ref())
            .and_then(|mask| mask.mode.as_deref())
            .map(str::to_ascii_lowercase)
            .as_deref()
        {
            Some("luminance") => CompositeMaskMode::Luminance,
            _ => CompositeMaskMode::Alpha,
        },
        mask_bounds: None,
        mask_layout: composition
            .and_then(|c| c.mask.as_ref())
            .and_then(|m| {
                crate::render_graph::mask::MaskLayout::parse(
                    m.position.as_deref(),
                    m.size.as_deref(),
                    m.repeat.as_deref(),
                )
                .ok()
            })
            .unwrap_or_default(),
        mask_scale: 1.0,
        mask_rotation: 0.0,
    }
}
