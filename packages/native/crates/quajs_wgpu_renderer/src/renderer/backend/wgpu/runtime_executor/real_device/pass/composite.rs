use super::super::resources::backdrop::capture_backdrop_view;
use super::super::texture::RealRuntimeDecodedTexture;
use super::transition::{ShaderCompiler, ShaderKind};
use crate::render_graph::{CompositeBlendMode, DrawCompositeGroup, LogicalRect};
use std::collections::BTreeMap;
use wgpu::util::DeviceExt;

use super::super::bind_group::RealRuntimeBindGroup;
use super::super::frame_target::RealRuntimeFrameTarget;
use super::super::pipeline::RealRuntimePipeline;
use super::super::uniforms::RealRuntimeFrameUniforms;
use super::super::{RealRuntimeBuffer, RealWgpuNativeRenderRuntimeTarget};
use super::{materialize_pass, RealRuntimePass};
use crate::renderer::backend::wgpu::buffer::clipped_target;
use crate::renderer::backend::wgpu::runtime_executor::WgpuNativeRenderRuntimeError;

/// One pipeline and at most one reusable target per nested stacking context.
/// Sibling groups reuse the same target after their composite draw is encoded.
#[derive(Clone, Debug)]
pub(in super::super) struct Compositor {
    asynchronous: bool,
    shader_compiler: ShaderCompiler,
    crossfade_pipeline: Option<wgpu::RenderPipeline>,
    pub(in super::super) shader_retry: bool,
    layout: wgpu::BindGroupLayout,
    pipeline: wgpu::RenderPipeline,
    fast_pipeline: wgpu::RenderPipeline,
    /// The triangle that covers a whole target.
    whole_target: wgpu::Buffer,
    targets: Vec<RealRuntimeFrameTarget>,
    shadow_blur: super::shadow_blur::ShadowBlur,
}

impl Compositor {
    pub(in super::super) fn new(
        target: &RealWgpuNativeRenderRuntimeTarget,
        asynchronous: bool,
    ) -> Self {
        let device = target.device();
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("qua-native::composite-layout"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: false },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: false },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 3,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: false },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 4,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: false },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
            ],
        });
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("qua-native::composite-shader"),
            source: wgpu::ShaderSource::Wgsl(SHADER.into()),
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("qua-native::composite-pipeline-layout"),
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        let area_layout = [Some(wgpu::VertexBufferLayout {
            array_stride: std::mem::size_of::<[f32; 2]>() as u64,
            step_mode: wgpu::VertexStepMode::Vertex,
            attributes: &wgpu::vertex_attr_array![0 => Float32x2],
        })];
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("qua-native::composite-pipeline"),
            layout: Some(&pipeline_layout),
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("vs_main"),
                compilation_options: Default::default(),
                buffers: &area_layout,
            },
            primitive: Default::default(),
            depth_stencil: None,
            multisample: wgpu::MultisampleState {
                count: target.sample_count(),
                ..Default::default()
            },
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: Some("fs_main"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format: target.frame_color_format(),
                    blend: Some(wgpu::BlendState::PREMULTIPLIED_ALPHA_BLENDING),
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            multiview_mask: None,
            cache: None,
        });
        let fast_shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("qua-native::composite-fast-shader"),
            source: wgpu::ShaderSource::Wgsl(FAST_SHADER.into()),
        });
        let fast_pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("qua-native::composite-fast-pipeline"),
            layout: Some(&pipeline_layout),
            vertex: wgpu::VertexState {
                module: &fast_shader,
                entry_point: Some("vs_main"),
                compilation_options: Default::default(),
                buffers: &area_layout,
            },
            primitive: Default::default(),
            depth_stencil: None,
            multisample: wgpu::MultisampleState {
                count: target.sample_count(),
                ..Default::default()
            },
            fragment: Some(wgpu::FragmentState {
                module: &fast_shader,
                entry_point: Some("fs_main"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format: target.frame_color_format(),
                    blend: Some(wgpu::BlendState::PREMULTIPLIED_ALPHA_BLENDING),
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            multiview_mask: None,
            cache: None,
        });
        Self {
            asynchronous,
            shader_compiler: ShaderCompiler::new(target, &layout),
            shader_retry: false,
            crossfade_pipeline: None,
            layout,
            pipeline,
            fast_pipeline,
            whole_target: area_buffer(device, &[[-1.0, -1.0], [3.0, -1.0], [-1.0, 3.0]]),
            targets: Vec::new(),
            shadow_blur: super::shadow_blur::ShadowBlur::new(target),
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub(super) fn materialize(
        &mut self,
        target: &RealWgpuNativeRenderRuntimeTarget,
        destination: &mut RealRuntimeFrameTarget,
        uniforms: &RealRuntimeFrameUniforms,
        buffers: &BTreeMap<String, RealRuntimeBuffer>,
        pipelines: &BTreeMap<String, RealRuntimePipeline>,
        bind_groups: &BTreeMap<String, RealRuntimeBindGroup>,
        decoded_textures: &BTreeMap<String, RealRuntimeDecodedTexture>,
        embed_registry: &super::super::embed_target::RealRuntimeEmbedRegistry,
        encoder: &mut wgpu::CommandEncoder,
        mut pass: RealRuntimePass,
        depth: usize,
        backdrop: &mut super::super::resources::backdrop::BackdropResources,
        backdrop_root: Option<(&str, &RealRuntimeFrameTarget)>,
    ) -> Result<(), WgpuNativeRenderRuntimeError> {
        let draws = std::mem::take(&mut pass.draws);
        let mut start = 0;
        while start < draws.len() {
            let group = draws[start].composite_groups.get(depth);
            let mut end = start + 1;
            while end < draws.len()
                && draws[end].composite_groups.get(depth).map(|g| &g.id) == group.map(|g| &g.id)
            {
                end += 1;
            }
            let mut part = pass.clone();
            part.draws = draws[start..end].to_vec();
            if let Some(group) = group {
                let extent = target.extent();
                let frame_bytes = u64::from(extent.width) * u64::from(extent.height) * 4;
                let shadow_bytes = if group
                    .drop_shadow
                    .as_ref()
                    .is_some_and(|s| group.blur_radius.hypot(s.sigma) >= 0.001)
                {
                    2 * frame_bytes
                } else {
                    self.shadow_blur.byte_len() as u64
                };
                let required_bytes = (depth as u64 + 1) * frame_bytes
                    + shadow_bytes
                    + if group.blend_mode != CompositeBlendMode::Normal
                        || group.transition_shader.is_some()
                    {
                        frame_bytes
                    } else {
                        0
                    };
                if depth >= 16 || required_bytes > 256 * 1024 * 1024 {
                    return super::super::invalid_order("native subtree compositing exceeds its 16-level / 256 MiB transient target budget");
                }
                if destination.completed_pass_count() == 0 {
                    let mut clear = pass.clone();
                    clear.draws.clear();
                    materialize_pass(
                        target,
                        destination,
                        uniforms,
                        buffers,
                        pipelines,
                        bind_groups,
                        decoded_textures,
                        embed_registry,
                        encoder,
                        clear,
                        None,
                        backdrop,
                        None,
                    )?;
                }
                let mut intermediate = self
                    .targets
                    .pop()
                    .unwrap_or_else(|| RealRuntimeFrameTarget::new(target));
                intermediate.begin_frame(target);
                self.materialize(
                    target,
                    &mut intermediate,
                    uniforms,
                    buffers,
                    pipelines,
                    bind_groups,
                    decoded_textures,
                    embed_registry,
                    encoder,
                    part,
                    depth + 1,
                    backdrop,
                    Some((&group.id, destination)),
                )?;
                self.composite(
                    target,
                    destination,
                    &intermediate,
                    encoder,
                    group,
                    backdrop,
                    decoded_textures,
                );
                self.targets.push(intermediate);
            } else {
                materialize_pass(
                    target,
                    destination,
                    uniforms,
                    buffers,
                    pipelines,
                    bind_groups,
                    decoded_textures,
                    embed_registry,
                    encoder,
                    part,
                    None,
                    backdrop,
                    backdrop_root,
                )?;
            }
            start = end;
        }
        Ok(())
    }

    pub(in super::super) fn transition_status(&self, source: &str) -> Result<bool, String> {
        if source == crate::render_graph::composite::CROSSFADE_WGSL
            && self.crossfade_pipeline.is_some()
        {
            return Ok(true);
        }
        self.shader_compiler.status(ShaderKind::Transition, source)
    }

    pub(in super::super) fn begin_frame(&mut self) {
        self.shader_retry = false;
        self.shader_compiler.begin_frame();
    }

    pub(in super::super) fn retire_targets(&mut self) {
        self.targets.clear();
        self.shader_retry = false;
    }

    pub(in super::super) fn clear_shadow_blur(&mut self) {
        self.shadow_blur.clear();
    }

    pub(in super::super) fn texture_byte_len(&self) -> usize {
        self.targets
            .iter()
            .map(|t| t.extent().width as usize * t.extent().height as usize * 4)
            .sum::<usize>()
            + self.shadow_blur.byte_len()
    }

    fn composite(
        &mut self,
        target: &RealWgpuNativeRenderRuntimeTarget,
        destination: &mut RealRuntimeFrameTarget,
        source: &RealRuntimeFrameTarget,
        encoder: &mut wgpu::CommandEncoder,
        group: &DrawCompositeGroup,
        scratch: &mut super::super::resources::backdrop::BackdropResources,
        decoded_textures: &BTreeMap<String, RealRuntimeDecodedTexture>,
    ) {
        let program = group
            .transition_shader
            .as_ref()
            .map(|s| (ShaderKind::Transition, s))
            .or_else(|| {
                group.layer_shader.as_ref().map(|s| {
                    let kind = if group.rounded_clips.is_empty() {
                        ShaderKind::Layer
                    } else {
                        ShaderKind::LayerWithRoundedClips(group.rounded_clips.len() as u32)
                    };
                    (kind, s)
                })
            });
        let mut custom_pipeline = None;
        if let Some((kind, shader)) = program {
            // The built-in dissolve must be ready for the first animation frame.
            // Cache its pipeline separately so author compilation cannot delay it.
            let result = if kind == ShaderKind::Transition
                && &*shader.source == crate::render_graph::composite::CROSSFADE_WGSL
            {
                let pipeline = self.crossfade_pipeline.get_or_insert_with(|| {
                    pollster::block_on(quaui::shader_pipeline::compile(
                        target.device(),
                        &self.layout,
                        target.frame_color_format(),
                        target.sample_count(),
                        kind,
                        &shader.source,
                    ))
                    .expect("built-in crossfade shader")
                });
                Some(Ok(pipeline.clone()))
            } else {
                self.shader_compiler
                    .prepare(kind, &shader.source, self.asynchronous)
            };
            match result {
                Some(Ok(pipeline)) => custom_pipeline = Some(pipeline),
                result => {
                    self.shader_retry |= result.is_none();
                    // Preparation keeps the outgoing image. A pending or invalid
                    // single-input effect instead paints its source normally.
                    if kind == ShaderKind::Transition {
                        return;
                    }
                }
            }
        }
        let captured;
        let backdrop_view = if group.blend_mode != CompositeBlendMode::Normal
            || group.transition_shader.is_some()
        {
            captured = capture_backdrop_view(target, destination, scratch, encoder);
            &captured
        } else {
            // The binding is unused for normal source-over; never sample the
            // active destination attachment, even in an untaken shader branch.
            source.view()
        };
        let mask = group
            .mask_resource_id
            .as_ref()
            .and_then(|id| decoded_textures.get(id));
        // Like renderer-web's unresolved asset URL, an unavailable mask leaves
        // the source visible. Upload diagnostics retain the missing asset.
        let area = group.mask_bounds.unwrap_or(LogicalRect {
            x: 0.0,
            y: 0.0,
            width: target.extent().width as f64,
            height: target.extent().height as f64,
        });
        let mask_uv = mask.map_or(super::super::texture::sampler::IDENTITY_UV, |t| {
            t.uv_transform
        });
        let intrinsic = mask.map_or([1.0; 2], |t| [t.width as f64, t.height as f64]);
        let tile = group.mask_layout.resolve(area, intrinsic, group.mask_scale);
        let rotation = group.mask_rotation.to_radians();
        let shadow = group.drop_shadow.as_ref();
        let shadow_view = shadow.map(|s| {
            self.shadow_blur.render(
                target,
                source.view(),
                encoder,
                group.blur_radius.hypot(s.sigma),
                None,
            )
        });

        let shadow_color = shadow
            .and_then(|s| crate::renderer::backend::wgpu::mesh::parse_color_literal(&s.color))
            .map_or([0.0; 4], |c| c.to_gpu_rgba());
        let inverse = inverse_transform(group.transform);
        let lighting = group.character_lighting.as_ref();
        let mut color_steps = group.color_steps();
        color_steps.truncate(MAX_COLOR_STEPS);
        let values = [
            group.opacity,
            group.blur_radius as f32,
            group.blend_mode as u32 as f32,
            mask.is_some() as u32 as f32,
            group.mask_mode as u32 as f32,
            area.x as f32,
            area.y as f32,
            area.width as f32,
            area.height as f32,
            tile.bounds.x as f32,
            tile.bounds.y as f32,
            tile.bounds.width as f32,
            tile.bounds.height as f32,
            tile.period[0] as f32,
            tile.period[1] as f32,
            tile.repeat[0] as u32 as f32,
            tile.repeat[1] as u32 as f32,
            rotation.cos() as f32,
            rotation.sin() as f32,
            shadow.is_some() as u32 as f32,
            shadow.map_or(0.0, |s| s.sigma) as f32,
            shadow.map_or(0.0, |s| s.offset[0]) as f32,
            shadow.map_or(0.0, |s| s.offset[1]) as f32,
            shadow_color[0],
            shadow_color[1],
            shadow_color[2],
            shadow_color[3],
            inverse[0],
            inverse[1],
            inverse[2],
            inverse[3],
            inverse[4],
            inverse[5],
            lighting.is_some() as u32 as f32,
            lighting.map_or(1.0, |l| l.ambient[0]),
            lighting.map_or(1.0, |l| l.ambient[1]),
            lighting.map_or(1.0, |l| l.ambient[2]),
            lighting.map_or(1.0, |l| l.shade_color[0]),
            lighting.map_or(1.0, |l| l.shade_color[1]),
            lighting.map_or(1.0, |l| l.shade_color[2]),
            lighting.map_or(0.0, |l| l.from[0]),
            lighting.map_or(0.0, |l| l.from[1]),
            lighting.map_or(1.0, |l| l.to[0]),
            lighting.map_or(1.0, |l| l.to[1]),
            lighting.map_or(0.0, |l| l.bounds.x as f32),
            lighting.map_or(0.0, |l| l.bounds.y as f32),
            lighting.map_or(1.0, |l| l.bounds.width as f32),
            lighting.map_or(1.0, |l| l.bounds.height as f32),
            lighting.map_or(1.0, |l| l.rotation_radians.cos()),
            lighting.map_or(0.0, |l| l.rotation_radians.sin()),
            mask_uv[0],
            mask_uv[1],
            mask_uv[2],
            mask_uv[3],
            color_steps.len() as f32,
        ];
        let bytes: Vec<u8> =
            if let Some((_, shader)) = program.filter(|_| custom_pipeline.is_some()) {
                [
                    shader.progress,
                    target.extent().width as f32,
                    target.extent().height as f32,
                    0.0,
                    shader.params[0],
                    shader.params[1],
                    shader.params[2],
                    shader.params[3],
                    shader.bounds.x as f32,
                    shader.bounds.y as f32,
                    shader.bounds.width as f32,
                    shader.bounds.height as f32,
                ]
                .into_iter()
                .chain(group.rounded_clips.iter().flat_map(|clip| {
                    let rect = clip.bounds;
                    [rect.x, rect.y, rect.width, rect.height]
                        .into_iter()
                        .chain(clip.resolved_radii())
                        .map(|n| n as f32)
                }))
                .flat_map(f32::to_le_bytes)
                .collect()
            } else {
                let rows = color_steps.iter().flat_map(|step| step.0).flatten();
                let mut style: Vec<f32> = values.to_vec();
                // The rows start at the next vec4 boundary.
                style.resize(style.len().next_multiple_of(4), 0.0);
                let end = style.len() + MAX_COLOR_STEPS * 12;
                style.extend(rows);
                style.resize(end, 0.0);
                style.into_iter().flat_map(f32::to_le_bytes).collect()
            };
        // Custom shaders apply the rounded clips themselves.
        let mut area = None;
        if custom_pipeline.is_none() && !group.rounded_clips.is_empty() {
            let extent = target.extent();
            let size = [extent.width as f32, extent.height as f32];
            let points = clipped_target(&group.rounded_clips, size)
                .into_iter()
                .map(|[x, y]| [x / size[0] * 2.0 - 1.0, 1.0 - y / size[1] * 2.0])
                .collect::<Vec<_>>();
            if points.is_empty() {
                return;
            }
            area = Some((area_buffer(target.device(), &points), points.len() as u32));
        }
        let uniform = target
            .device()
            .create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("qua-native::composite-opacity"),
                contents: &bytes,
                usage: wgpu::BufferUsages::UNIFORM,
            });
        let bind_group = target
            .device()
            .create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("qua-native::composite-source"),
                layout: &self.layout,
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 2,
                        resource: wgpu::BindingResource::TextureView(backdrop_view),
                    },
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: wgpu::BindingResource::TextureView(source.view()),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: uniform.as_entire_binding(),
                    },
                    wgpu::BindGroupEntry {
                        binding: 3,
                        resource: wgpu::BindingResource::TextureView(
                            mask.map_or_else(|| source.view(), |t| &t.view),
                        ),
                    },
                    wgpu::BindGroupEntry {
                        binding: 4,
                        resource: wgpu::BindingResource::TextureView(
                            shadow_view.as_ref().unwrap_or_else(|| source.view()),
                        ),
                    },
                ],
            });
        {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("qua-native::composite-subtree"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: destination.attachment_view(),
                    depth_slice: None,
                    resolve_target: destination.resolve_view(),
                    ops: wgpu::Operations {
                        load: destination.load_op(),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            let clips = group.clip_bounds.iter().copied();
            if let Some(clip) = clips.reduce(LogicalRect::intersection) {
                let extent = target.extent();
                let x = clip.x.round().clamp(0.0, extent.width as f64) as u32;
                let y = clip.y.round().clamp(0.0, extent.height as f64) as u32;
                let right = (clip.x + clip.width)
                    .round()
                    .clamp(0.0, extent.width as f64) as u32;
                let bottom = (clip.y + clip.height)
                    .round()
                    .clamp(0.0, extent.height as f64) as u32;
                if right <= x || bottom <= y {
                    return;
                }
                pass.set_scissor_rect(x, y, right - x, bottom - y);
            }
            let selected_pipeline = custom_pipeline.as_ref().unwrap_or_else(|| {
                if group.requires_heavy_composite_shader() {
                    &self.pipeline
                } else {
                    &self.fast_pipeline
                }
            });
            pass.set_pipeline(selected_pipeline);
            pass.set_bind_group(0, &bind_group, &[]);
            let (area, count) = area
                .as_ref()
                .map_or((&self.whole_target, 3), |(buffer, count)| (buffer, *count));
            pass.set_vertex_buffer(0, area.slice(..));
            target.record_draw();
            pass.draw(0..count, 0..1);
        }
        destination.finish_pass();
    }
}

/// Triangle corners in clip space.
fn area_buffer(device: &wgpu::Device, points: &[[f32; 2]]) -> wgpu::Buffer {
    let bytes = points
        .iter()
        .flatten()
        .flat_map(|value| value.to_le_bytes())
        .collect::<Vec<_>>();
    device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
        label: Some("qua-native::composite-area"),
        contents: &bytes,
        usage: wgpu::BufferUsages::VERTEX,
    })
}

/// Seven fixed scene background filters and the eight a UI node can list.
/// `color_rows` in the shader holds three rows for each.
const MAX_COLOR_STEPS: usize = 15;

const SHADER: &str = include_str!("composite.wgsl");

const FAST_SHADER: &str = r#"
@group(0) @binding(0) var source: texture_2d<f32>;
struct CompositeFastStyle {
    opacity: f32, blur_radius: f32, blend_mode: f32,
    mask_enabled: f32, mask_mode: f32,
    mask_x: f32, mask_y: f32, mask_width: f32, mask_height: f32,
    tile_x: f32, tile_y: f32, tile_width: f32, tile_height: f32,
    period_x: f32, period_y: f32, repeat_x: f32, repeat_y: f32,
    rotation_cos: f32, rotation_sin: f32,
    shadow_enabled: f32, shadow_sigma: f32, shadow_x: f32, shadow_y: f32,
    shadow_r: f32, shadow_g: f32, shadow_b: f32, shadow_a: f32,
    inverse_a: f32, inverse_b: f32, inverse_c: f32, inverse_d: f32, inverse_x: f32, inverse_y: f32,
}
@group(0) @binding(1) var<uniform> style: CompositeFastStyle;

@vertex fn vs_main(@location(0) position: vec2<f32>) -> @builtin(position) vec4<f32> {
    return vec4(position, 0.0, 1.0);
}

fn source_pixel(position: vec2<f32>) -> vec4<f32> {
    if (any(position < vec2(0.0)) || any(position >= vec2<f32>(textureDimensions(source)))) {
        return vec4(0.0);
    }
    let p = position - 0.5;
    let origin = floor(p);
    let weight = fract(p);
    if (all(weight < vec2(0.0001))) { return textureLoad(source, vec2<i32>(origin), 0); }
    let a = vec2<i32>(origin);
    return mix(mix(textureLoad(source, a, 0), textureLoad(source, a + vec2(1,0), 0), weight.x),
               mix(textureLoad(source, a + vec2(0,1), 0), textureLoad(source, a + vec2(1,1), 0), weight.x), weight.y);
}

@fragment fn fs_main(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
    let point = vec2(style.inverse_a * position.x + style.inverse_c * position.y + style.inverse_x,
                     style.inverse_b * position.x + style.inverse_d * position.y + style.inverse_y);
    return source_pixel(point) * style.opacity;
}
"#;

fn inverse_transform([a, b, c, d, tx, ty]: [f64; 6]) -> [f32; 6] {
    let determinant = a * d - b * c;
    if determinant.abs() < 1e-12 {
        return [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];
    }
    [
        d / determinant,
        -b / determinant,
        -c / determinant,
        a / determinant,
        (c * ty - d * tx) / determinant,
        (b * tx - a * ty) / determinant,
    ]
    .map(|v| v as f32)
}
