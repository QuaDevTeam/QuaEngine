use std::collections::BTreeMap;

use super::lookup::{
    index_buffer_for_draw, pipeline_for_draw, resolve_bind_group_for_draw,
    validate_bind_group_for_draw, vertex_buffer_for_draw, ResolvedDrawBinding,
};
use super::{validate_draw, validate_pass_viewport, RealRuntimeDrawIndexed, RealRuntimePass};
use crate::renderer::backend::wgpu::runtime_executor::WgpuNativeRenderRuntimeError;
use crate::renderer::backend::wgpu::WgpuPhysicalRect;

use super::super::bind_group::RealRuntimeBindGroup;
use super::super::embed_target::RealRuntimeEmbedRegistry;
use super::super::frame_target::RealRuntimeFrameTarget;
use super::super::pipeline::RealRuntimePipeline;
use super::super::texture::RealRuntimeDecodedTexture;
use super::super::uniforms::RealRuntimeFrameUniforms;
use super::super::{RealRuntimeBuffer, RealWgpuNativeRenderRuntimeTarget};

#[derive(Default)]
struct RenderPassStateCache {
    vertex_buffer: Option<String>,
    index_buffer: Option<String>,
    pipeline: Option<String>,
    scissor: Option<WgpuPhysicalRect>,
}

pub(in crate::renderer::backend::wgpu::runtime_executor::real_device) fn materialize_pass(
    target: &RealWgpuNativeRenderRuntimeTarget,
    frame_target: &mut RealRuntimeFrameTarget,
    uniforms: &RealRuntimeFrameUniforms,
    buffers: &BTreeMap<String, RealRuntimeBuffer>,
    pipelines: &BTreeMap<String, RealRuntimePipeline>,
    bind_groups: &BTreeMap<String, RealRuntimeBindGroup>,
    decoded_textures: &BTreeMap<String, RealRuntimeDecodedTexture>,
    embed_registry: &RealRuntimeEmbedRegistry,
    encoder: &mut wgpu::CommandEncoder,
    pass: RealRuntimePass,
    compositor: Option<&mut super::composite::Compositor>,
    backdrop: &mut super::super::resources::backdrop::BackdropResources,
    backdrop_root: Option<(&str, &RealRuntimeFrameTarget)>,
) -> Result<(), WgpuNativeRenderRuntimeError> {
    if let Some(compositor) =
        compositor.filter(|_| pass.draws.iter().any(|d| !d.composite_groups.is_empty()))
    {
        validate_materializable_pass(target, buffers, pipelines, bind_groups, &pass)?;
        return compositor.materialize(
            target,
            frame_target,
            uniforms,
            buffers,
            pipelines,
            bind_groups,
            decoded_textures,
            embed_registry,
            encoder,
            pass,
            0,
            backdrop,
            None,
        );
    }
    if pass.draws.is_empty() {
        return materialize_empty_pass(target, frame_target, encoder, pass);
    }

    validate_materializable_pass(target, buffers, pipelines, bind_groups, &pass)?;

    let mut remaining = pass.draws.as_slice();
    while !remaining.is_empty() {
        let is_backdrop = |draw: &RealRuntimeDrawIndexed| {
            pipelines[&draw.pipeline_cache_label].key.shader
                == crate::renderer::backend::wgpu::WgpuNativeRenderShader::BackdropBlur
        };
        let mut override_binding = None;
        let count = if is_backdrop(&remaining[0]) {
            if frame_target.completed_pass_count() == 0 {
                let mut clear = pass.clone();
                clear.draws.clear();
                materialize_empty_pass(target, frame_target, encoder, clear)?;
            }
            let source = backdrop_root
                .filter(|(id, _)| remaining[0].command_id == format!("{id}:backdrop-blur"))
                .map_or(&*frame_target, |(_, source)| source);
            let pipeline = &pipelines[&remaining[0].pipeline_cache_label].pipeline;
            override_binding = Some(super::super::resources::backdrop::capture_backdrop(
                target,
                source,
                backdrop,
                encoder,
                &pipeline.get_bind_group_layout(1),
                &remaining[0].command_id,
                backdrop_sampled_region(&remaining[0]),
            ));
            1
        } else {
            remaining
                .iter()
                .position(is_backdrop)
                .unwrap_or(remaining.len())
        };
        {
            let color_attachments = frame_color_attachments(frame_target);
            let mut render_pass = begin_real_render_pass(encoder, &pass.label, &color_attachments);
            // Vertices already include stage scale and letterbox offset in physical
            // target pixels; set full-target viewport once per render pass.
            let extent = target.extent();
            set_viewport(
                &mut render_pass,
                WgpuPhysicalRect {
                    x: 0,
                    y: 0,
                    width: extent.width,
                    height: extent.height,
                },
            );
            render_pass.set_bind_group(0, &uniforms.bind_group, &[]);
            let mut state_cache = RenderPassStateCache::default();
            for draw in remaining[..count].iter().cloned() {
                materialize_draw(
                    target,
                    &pass.label,
                    buffers,
                    pipelines,
                    bind_groups,
                    embed_registry,
                    &mut state_cache,
                    &mut render_pass,
                    draw,
                    override_binding.as_ref(),
                )?;
            }
        }
        frame_target.finish_pass();
        remaining = &remaining[count..];
    }

    Ok(())
}

/// Physical area a backdrop-blur draw can write, and therefore sample.
/// Backdrop quads are never media-fitted, so their vertices are exactly on or,
/// when turned, just inside `physical_bounds` (see
/// `backdrop_blur_quads_cover_exactly_their_physical_bounds`).
fn backdrop_sampled_region(draw: &RealRuntimeDrawIndexed) -> WgpuPhysicalRect {
    let bounds = intersect_physical_rect(draw.physical_bounds, draw.viewport);
    draw.scissor
        .map_or(bounds, |scissor| intersect_physical_rect(bounds, scissor))
}

fn intersect_physical_rect(a: WgpuPhysicalRect, b: WgpuPhysicalRect) -> WgpuPhysicalRect {
    let x0 = a.x.max(b.x);
    let y0 = a.y.max(b.y);
    let x1 = (a.x.saturating_add(a.width)).min(b.x.saturating_add(b.width));
    let y1 = (a.y.saturating_add(a.height)).min(b.y.saturating_add(b.height));
    WgpuPhysicalRect {
        x: x0,
        y: y0,
        width: x1.saturating_sub(x0),
        height: y1.saturating_sub(y0),
    }
}

pub(in crate::renderer::backend::wgpu::runtime_executor::real_device) fn validate_materializable_pass(
    target: &RealWgpuNativeRenderRuntimeTarget,
    buffers: &BTreeMap<String, RealRuntimeBuffer>,
    pipelines: &BTreeMap<String, RealRuntimePipeline>,
    bind_groups: &BTreeMap<String, RealRuntimeBindGroup>,
    pass: &RealRuntimePass,
) -> Result<(), WgpuNativeRenderRuntimeError> {
    validate_pass_viewport(&pass.label, pass.viewport, target.extent())?;
    if pass.draws.is_empty() {
        return Ok(());
    }

    for draw in &pass.draws {
        validate_pass_viewport(&pass.label, draw.viewport, target.extent())?;
        let vertex_buffer = vertex_buffer_for_draw(&pass.label, draw, buffers)?;
        let index_buffer = index_buffer_for_draw(&pass.label, draw, buffers)?;
        let pipeline = pipeline_for_draw(&pass.label, draw, pipelines)?;
        validate_bind_group_for_draw(&pass.label, draw, pipeline, bind_groups)?;
        validate_draw(
            &pass.label,
            draw,
            vertex_buffer,
            index_buffer,
            target.extent(),
        )?;
    }

    Ok(())
}

fn materialize_draw(
    target: &RealWgpuNativeRenderRuntimeTarget,
    pass_label: &str,
    buffers: &BTreeMap<String, RealRuntimeBuffer>,
    pipelines: &BTreeMap<String, RealRuntimePipeline>,
    bind_groups: &BTreeMap<String, RealRuntimeBindGroup>,
    embed_registry: &RealRuntimeEmbedRegistry,
    state_cache: &mut RenderPassStateCache,
    render_pass: &mut wgpu::RenderPass<'_>,
    draw: RealRuntimeDrawIndexed,
    override_binding: Option<&wgpu::BindGroup>,
) -> Result<(), WgpuNativeRenderRuntimeError> {
    let pipeline = pipeline_for_draw(pass_label, &draw, pipelines)?;
    let resolved_binding =
        resolve_bind_group_for_draw(pass_label, &draw, pipeline, bind_groups, embed_registry)?;
    if override_binding.is_none() && matches!(resolved_binding, ResolvedDrawBinding::UnboundEmbed) {
        return Ok(());
    }
    let vertex_buffer = vertex_buffer_for_draw(pass_label, &draw, buffers)?;
    let index_buffer = index_buffer_for_draw(pass_label, &draw, buffers)?;
    if state_cache.vertex_buffer.as_deref() != Some(draw.vertex_buffer_label.as_str()) {
        render_pass.set_vertex_buffer(0, vertex_buffer.buffer.slice(..));
        state_cache.vertex_buffer = Some(draw.vertex_buffer_label.clone());
    }
    if state_cache.index_buffer.as_deref() != Some(draw.index_buffer_label.as_str()) {
        render_pass.set_index_buffer(index_buffer.buffer.slice(..), wgpu::IndexFormat::Uint32);
        state_cache.index_buffer = Some(draw.index_buffer_label.clone());
    }
    if state_cache.pipeline.as_deref() != Some(draw.pipeline_cache_label.as_str()) {
        render_pass.set_pipeline(&pipeline.pipeline);
        state_cache.pipeline = Some(draw.pipeline_cache_label.clone());
    }
    if let Some(binding) = override_binding {
        render_pass.set_bind_group(1, binding, &[]);
    } else if let ResolvedDrawBinding::Sampled(bind_group) = resolved_binding {
        render_pass.set_bind_group(1, bind_group, &[]);
    }
    validate_draw(
        pass_label,
        &draw,
        vertex_buffer,
        index_buffer,
        target.extent(),
    )?;
    let scissor = draw.scissor.unwrap_or(draw.viewport);
    if state_cache.scissor != Some(scissor) {
        set_scissor(render_pass, scissor);
        state_cache.scissor = Some(scissor);
    }
    target.record_draw();
    render_pass.draw_indexed(
        draw.first_index..draw.first_index + draw.index_count,
        draw.first_vertex as i32,
        0..1,
    );
    Ok(())
}

fn materialize_empty_pass(
    target: &RealWgpuNativeRenderRuntimeTarget,
    frame_target: &mut RealRuntimeFrameTarget,
    encoder: &mut wgpu::CommandEncoder,
    pass: RealRuntimePass,
) -> Result<(), WgpuNativeRenderRuntimeError> {
    validate_pass_viewport(&pass.label, pass.viewport, target.extent())?;
    {
        let color_attachments = frame_color_attachments(frame_target);
        let mut render_pass = begin_real_render_pass(encoder, &pass.label, &color_attachments);
        set_viewport(&mut render_pass, pass.viewport);
    }
    frame_target.finish_pass();
    Ok(())
}

pub(in super::super) fn clear_frame(
    target: &RealWgpuNativeRenderRuntimeTarget,
    frame_target: &mut RealRuntimeFrameTarget,
) {
    let label = "qua-native-empty-frame";
    let mut encoder = target
        .device()
        .create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some(label) });
    drop(begin_real_render_pass(
        &mut encoder,
        label,
        &frame_color_attachments(frame_target),
    ));
    target.queue().submit([encoder.finish()]);
    frame_target.finish_pass();
}

fn frame_color_attachments(
    frame_target: &RealRuntimeFrameTarget,
) -> [Option<wgpu::RenderPassColorAttachment<'_>>; 1] {
    [Some(wgpu::RenderPassColorAttachment {
        view: frame_target.attachment_view(),
        depth_slice: None,
        resolve_target: frame_target.resolve_view(),
        ops: wgpu::Operations {
            load: frame_target.load_op(),
            store: wgpu::StoreOp::Store,
        },
    })]
}

fn begin_real_render_pass<'encoder, 'attachments>(
    encoder: &'encoder mut wgpu::CommandEncoder,
    label: &str,
    color_attachments: &'attachments [Option<wgpu::RenderPassColorAttachment<'attachments>>],
) -> wgpu::RenderPass<'encoder>
where
    'attachments: 'encoder,
{
    encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
        label: Some(label),
        color_attachments,
        depth_stencil_attachment: None,
        timestamp_writes: None,
        occlusion_query_set: None,
        multiview_mask: None,
    })
}

fn set_viewport(render_pass: &mut wgpu::RenderPass<'_>, viewport: WgpuPhysicalRect) {
    render_pass.set_viewport(
        viewport.x as f32,
        viewport.y as f32,
        viewport.width.max(1) as f32,
        viewport.height.max(1) as f32,
        0.0,
        1.0,
    );
}

fn set_scissor(render_pass: &mut wgpu::RenderPass<'_>, rect: WgpuPhysicalRect) {
    render_pass.set_scissor_rect(rect.x, rect.y, rect.width.max(1), rect.height.max(1));
}
