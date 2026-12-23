use crate::render_graph::{DrawBatchPipeline, DrawCommandKind, DrawCommandParams, LogicalRect};
use crate::resources::ResourceId;

use super::super::super::NativeBackendEncoderSkipReason;
use super::super::execution::{WgpuNativeRenderDrawMetadata, WgpuNativeRenderExecutionOperation};
use super::super::physical::{
    is_cut_by_viewport, physical_viewport_rect, unclipped_physical_rect, WgpuPhysicalRect,
};
use super::{
    WgpuNativeRenderPrimitive, WgpuNativeRenderPrimitiveBorder, WgpuNativeRenderPrimitiveKind,
    WgpuNativeRenderTextStyle,
};

impl WgpuNativeRenderPrimitive {
    pub(super) fn from_execution_operation(
        operation: &WgpuNativeRenderExecutionOperation,
        scissor: Option<WgpuPhysicalRect>,
        bound_resource_ids: Option<Vec<ResourceId>>,
        viewport: &crate::render_graph::RenderViewport,
    ) -> Option<Self> {
        match operation {
            WgpuNativeRenderExecutionOperation::Draw {
                command_id,
                pipeline,
                kind,
                metadata,
                physical_bounds,
                ..
            } => Some(Self::from_draw(
                command_id,
                *pipeline,
                *kind,
                metadata,
                *physical_bounds,
                scissor,
                bound_resource_ids,
                viewport,
            )),
            WgpuNativeRenderExecutionOperation::SkipDraw {
                command_id,
                pipeline,
                kind,
                metadata,
                physical_bounds,
                reason,
                missing_resource_ids,
            } => Some(Self::from_skip(
                command_id,
                *pipeline,
                *kind,
                metadata,
                *physical_bounds,
                *reason,
                missing_resource_ids.clone(),
            )),
            _ => None,
        }
    }

    fn from_draw(
        command_id: &str,
        pipeline: DrawBatchPipeline,
        draw_kind: DrawCommandKind,
        metadata: &WgpuNativeRenderDrawMetadata,
        physical_bounds: WgpuPhysicalRect,
        scissor: Option<WgpuPhysicalRect>,
        bound_resource_ids: Option<Vec<ResourceId>>,
        viewport: &crate::render_graph::RenderViewport,
    ) -> Self {
        let is_sampled = matches!(
            metadata.params,
            DrawCommandParams::Image(_)
                | DrawCommandParams::Embed(_)
                | DrawCommandParams::Character(_)
                | DrawCommandParams::Video(_)
        );
        let is_cut = !is_sampled && is_cut_by_viewport(viewport, metadata.bounds);
        Self {
            command_id: command_id.to_string(),
            pipeline,
            draw_kind,
            kind: primitive_kind_from_params(
                draw_kind,
                &metadata.params,
                metadata.bounds,
                metadata.magnification,
                viewport.physical_scale,
            ),
            logical_bounds: metadata.bounds,
            magnification: metadata.magnification,
            geometry_bounds: match &metadata.params {
                // Nothing is blurred outside the viewport.
                DrawCommandParams::BackdropBlur(blur) if blur.rotation_degrees == 0.0 => None,
                params if is_sampled || params.rotation_degrees() != 0.0 => Some(LogicalRect {
                    x: viewport.viewport_x * viewport.device_pixel_ratio
                        + metadata.bounds.x * viewport.physical_scale,
                    y: viewport.viewport_y * viewport.device_pixel_ratio
                        + metadata.bounds.y * viewport.physical_scale,
                    width: metadata.bounds.width * viewport.physical_scale,
                    height: metadata.bounds.height * viewport.physical_scale,
                }),
                // Upright boxes start and end on whole pixels.
                _ => is_cut.then(|| unclipped_physical_rect(viewport, metadata.bounds)),
            },
            physical_bounds,
            scissor: scissor.or_else(|| is_cut.then(|| physical_viewport_rect(viewport))),
            opacity: metadata.opacity,
            owner_package_id: metadata.owner_package_id.clone(),
            required_package_ids: metadata.required_package_ids.iter().cloned().collect(),
            // Auxiliary textures (e.g. masks) belong to the resource ledger,
            // never to the source sampler's fallback candidates.
            resource_ids: match &metadata.params {
                DrawCommandParams::Image(_) | DrawCommandParams::Video(_) => {
                    resource_ids_from_params(&metadata.params)
                }
                _ => {
                    bound_resource_ids.unwrap_or_else(|| resource_ids_from_params(&metadata.params))
                }
            },
        }
    }

    fn from_skip(
        command_id: &str,
        pipeline: DrawBatchPipeline,
        draw_kind: DrawCommandKind,
        metadata: &WgpuNativeRenderDrawMetadata,
        physical_bounds: WgpuPhysicalRect,
        reason: NativeBackendEncoderSkipReason,
        missing_resource_ids: Vec<ResourceId>,
    ) -> Self {
        Self {
            command_id: command_id.to_string(),
            pipeline,
            draw_kind,
            kind: WgpuNativeRenderPrimitiveKind::Skipped {
                reason,
                missing_resource_ids: missing_resource_ids.clone(),
            },
            logical_bounds: metadata.bounds,
            magnification: metadata.magnification,
            geometry_bounds: None,
            physical_bounds,
            scissor: None,
            opacity: metadata.opacity,
            owner_package_id: metadata.owner_package_id.clone(),
            required_package_ids: metadata.required_package_ids.iter().cloned().collect(),
            resource_ids: missing_resource_ids,
        }
    }
}

fn primitive_kind_from_params(
    draw_kind: DrawCommandKind,
    params: &DrawCommandParams,
    bounds: LogicalRect,
    magnification: [f64; 2],
    physical_scale: f64,
) -> WgpuNativeRenderPrimitiveKind {
    match params {
        DrawCommandParams::Image(params) => WgpuNativeRenderPrimitiveKind::Image {
            sampling: params.sampling.clone(),
            asset_type: params.asset_type.clone(),
            asset_name: params.asset_name.clone(),
            fit: params.fit,
            origin: params.origin,
            source: params.source,
            rotation_degrees: params.rotation_degrees,
            color_matrix: params.color_matrix,
        },
        DrawCommandParams::Embed(params) => WgpuNativeRenderPrimitiveKind::Embed {
            surface_id: params.surface_id.clone(),
            slot_id: params.slot_id.clone(),
            fit: params.fit,
            origin: params.origin,
            rotation_degrees: params.rotation_degrees,
            flip_horizontal: params.flip_horizontal,
            flip_vertical: params.flip_vertical,
            color_matrix: params.color_matrix,
        },
        DrawCommandParams::Video(params) => match &params.frame_resource_id {
            Some(frame_resource_id) if params.fallback_reason.is_none() => {
                WgpuNativeRenderPrimitiveKind::VideoFrame {
                    asset_type: params.asset_type.clone(),
                    asset_name: params.asset_name.clone(),
                    frame_resource_id: frame_resource_id.clone(),
                    looped: params.looped,
                    muted: params.muted,
                    volume: params.volume,
                    playback_rate: params.playback_rate,
                    seek_ms: params.seek_ms,
                    offset_ms: params.offset_ms,
                    fit: params.fit,
                    origin: params.origin,
                    source: params.source,
                }
            }
            _ => WgpuNativeRenderPrimitiveKind::VideoFallback {
                asset_type: params.asset_type.clone(),
                asset_name: params.asset_name.clone(),
                poster_asset_name: params.poster_asset_name.clone(),
                looped: params.looped,
                muted: params.muted,
                volume: params.volume,
                playback_rate: params.playback_rate,
                seek_ms: params.seek_ms,
                offset_ms: params.offset_ms,
                fit: params.fit,
                origin: params.origin,
                source: params.source,
                fallback_reason: params.fallback_reason.clone(),
            },
        },
        DrawCommandParams::Character(params) => WgpuNativeRenderPrimitiveKind::Character {
            character_id: params.character_id.clone(),
            sprite_asset_name: params.sprite_asset_name.clone(),
            rotation_degrees: params.rotation_degrees,
            flip_horizontal: params.flip_horizontal,
        },
        DrawCommandParams::Text(params) => WgpuNativeRenderPrimitiveKind::Text {
            text: params.text.clone(),
            color: params.color.clone(),
            style: WgpuNativeRenderTextStyle::from_text_params(params, physical_scale)
                .stretched(magnification),
            rotation_degrees: params.rotation_degrees,
        },
        DrawCommandParams::Panel(params) => WgpuNativeRenderPrimitiveKind::Panel {
            role: params.role.clone(),
            fill_color: params.fill_color.clone(),
            corner_radius: params.corner_radius * physical_scale,
            border: WgpuNativeRenderPrimitiveBorder::from_draw_params(
                &params.border,
                physical_scale,
            ),
            rotation_degrees: params.rotation_degrees,
        },
        DrawCommandParams::Shadow(params) => WgpuNativeRenderPrimitiveKind::Shadow {
            color: params.color.clone(),
            source_offset_x: (params.source_bounds.x - bounds.x) * physical_scale,
            source_offset_y: (params.source_bounds.y - bounds.y) * physical_scale,
            source_width: params.source_bounds.width * physical_scale,
            source_height: params.source_bounds.height * physical_scale,
            offset_x: params.offset_x * physical_scale,
            offset_y: params.offset_y * physical_scale,
            blur_radius: params.blur_radius * physical_scale,
            spread_radius: params.spread_radius * physical_scale,
            corner_radius: params.corner_radius * physical_scale,
            inset: matches!(params.style, crate::render_graph::ShadowDrawStyle::Inset),
        },
        DrawCommandParams::Gradient(params) => WgpuNativeRenderPrimitiveKind::Gradient {
            kind: params.kind,
            radial_shape: params.radial_shape,
            start_color: params.start_color.clone(),
            end_color: params.end_color.clone(),
            angle_degrees: params.angle_degrees,
            center_x: params.center_x,
            center_y: params.center_y,
            radius: params.radius,
            start_offset: params.start_offset,
            end_offset: params.end_offset,
            fill_before_start: params.fill_before_start,
            fill_after_end: params.fill_after_end,
            corner_radius: params.corner_radius * physical_scale,
        },
        DrawCommandParams::UiButton(params) => WgpuNativeRenderPrimitiveKind::UiButton {
            label: params.label.clone(),
            enabled: params.enabled,
            background_color: params.background_color.clone(),
            text_color: params.text_color.clone(),
            text_style: WgpuNativeRenderTextStyle::from_button_params(params, physical_scale)
                .stretched(magnification),
            corner_radius: params.corner_radius * physical_scale,
            border: WgpuNativeRenderPrimitiveBorder::from_draw_params(
                &params.border,
                physical_scale,
            ),
        },
        DrawCommandParams::UiSurface(params) => WgpuNativeRenderPrimitiveKind::UiSurface {
            element_id: params.element_id.clone(),
            surface_key: params.surface_key.clone(),
            interactive: params.interactive,
        },
        DrawCommandParams::BackdropBlur(params) => WgpuNativeRenderPrimitiveKind::BackdropBlur {
            blur_radius: params.blur_radius * physical_scale,
            rotation_degrees: params.rotation_degrees,
        },
        DrawCommandParams::None => primitive_kind_from_draw_kind(draw_kind),
    }
}

fn primitive_kind_from_draw_kind(draw_kind: DrawCommandKind) -> WgpuNativeRenderPrimitiveKind {
    match draw_kind {
        DrawCommandKind::Rect | DrawCommandKind::RoundedRect => {
            WgpuNativeRenderPrimitiveKind::Panel {
                role: "shape".to_string(),
                fill_color: "#ffffff".to_string(),
                corner_radius: 0.0,
                border: WgpuNativeRenderPrimitiveBorder::default(),
                rotation_degrees: 0.0,
            }
        }
        _ => WgpuNativeRenderPrimitiveKind::Empty,
    }
}

fn resource_ids_from_params(params: &DrawCommandParams) -> Vec<ResourceId> {
    match params {
        DrawCommandParams::Image(params) => {
            optional_resource_id(&params.asset_type, &params.asset_name)
                .into_iter()
                .collect()
        }
        DrawCommandParams::Embed(params) => crate::projection::common::embed_candidate_resource_ids(
            &params.slot_id,
            &params.surface_id,
            params.src.as_deref(),
            &ResourceId::from(format!("embed:slot:{}", params.slot_id)),
        ),
        DrawCommandParams::Video(params) => {
            let mut resources = params.frame_resource_id.iter().cloned().collect::<Vec<_>>();
            if resources.is_empty() {
                resources.extend(optional_resource_id(&params.asset_type, &params.asset_name));
            }
            if params.frame_resource_id.is_none() {
                if let Some(poster_asset_name) = &params.poster_asset_name {
                    resources.extend(optional_resource_id("images", poster_asset_name));
                }
            }
            resources
        }
        DrawCommandParams::Character(params) => {
            optional_resource_id("characters", &params.sprite_asset_name)
                .into_iter()
                .collect()
        }
        DrawCommandParams::Text(params) => params
            .font_family
            .iter()
            .filter_map(|font| optional_resource_id("fonts", font))
            .collect(),
        DrawCommandParams::UiSurface(params) => params
            .surface_key
            .iter()
            .filter_map(|surface_key| optional_resource_id("surface", surface_key))
            .collect(),
        DrawCommandParams::BackdropBlur(_) => {
            // The backdrop capture texture is registered at a fixed system
            // resource ID so the TextureSampler bind group can resolve it.
            vec![ResourceId::from("system:backdrop-capture")]
        }
        DrawCommandParams::Panel(_)
        | DrawCommandParams::Shadow(_)
        | DrawCommandParams::Gradient(_)
        | DrawCommandParams::UiButton(_)
        | DrawCommandParams::None => Vec::new(),
    }
}

fn optional_resource_id(asset_type: &str, asset_name: &str) -> Option<ResourceId> {
    let asset_type = asset_type.trim();
    let asset_name = asset_name.trim();
    if asset_type.is_empty() || asset_name.is_empty() {
        return None;
    }

    Some(ResourceId::from(format!("{asset_type}:{asset_name}")))
}
