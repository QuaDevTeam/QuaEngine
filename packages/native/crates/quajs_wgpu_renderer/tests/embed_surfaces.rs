#![cfg(feature = "real-wgpu-native")]

use quajs_wgpu_renderer::render_graph::EmbedSurfaceDescriptor;
use quajs_wgpu_renderer::renderer::{
    EmbedSurfaceRenderContext, ExternalEmbedTexture, InMemoryWgpuNativeRenderRuntimeExecutor,
    NativeEmbedRenderProvider, NativeEmbedSurfaceMode, NativeRenderer,
    RealWgpuNativeRenderRuntimeDevice, RealWgpuNativeRenderRuntimeTarget, WgpuNativeRenderBackend,
    WgpuNativeRenderBackendConfig,
};
use serde_json::{json, Value};

const SWAP_GB: &str =
    "fn effect(uv: vec2<f32>) -> vec4<f32> { let c = sampleLayer(uv); return vec4(c.r, c.b, c.g, c.a); }";

type Renderer = NativeRenderer<
    WgpuNativeRenderBackend<
        InMemoryWgpuNativeRenderRuntimeExecutor<RealWgpuNativeRenderRuntimeDevice>,
    >,
>;

fn create_gpu_renderer() -> (RealWgpuNativeRenderRuntimeTarget, Renderer) {
    let instance = wgpu::Instance::default();
    let adapter = pollster::block_on(instance.request_adapter(&Default::default())).unwrap();
    let (device, queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor {
        required_limits: quajs_wgpu_renderer::renderer::native_renderer_required_limits(
            adapter.limits(),
        ),
        ..Default::default()
    }))
    .unwrap();
    let target = RealWgpuNativeRenderRuntimeTarget::new(
        device,
        queue,
        wgpu::TextureFormat::Bgra8UnormSrgb,
        wgpu::Extent3d {
            width: 96,
            height: 54,
            depth_or_array_layers: 1,
        },
    );
    let executor = InMemoryWgpuNativeRenderRuntimeExecutor::with_device(
        RealWgpuNativeRenderRuntimeDevice::new(target.clone()),
    );
    let renderer = NativeRenderer::new(WgpuNativeRenderBackend::with_runtime_executor(
        WgpuNativeRenderBackendConfig::default(),
        executor,
    ));
    (target, renderer)
}

struct HybridEmbedProvider {
    external_tex: wgpu::Texture,
    external_width: u32,
    external_height: u32,
    managed_renders: usize,
    managed_recreates: usize,
}

impl NativeEmbedRenderProvider for HybridEmbedProvider {
    fn surface_mode(&mut self, surface: &EmbedSurfaceDescriptor) -> NativeEmbedSurfaceMode {
        if surface.surface_id == "external-slot" {
            NativeEmbedSurfaceMode::external(ExternalEmbedTexture::new(
                self.external_tex.clone(),
                self.external_width,
                self.external_height,
            ))
        } else {
            NativeEmbedSurfaceMode::managed(true)
        }
    }

    fn render_embed_surface(
        &mut self,
        surface: &EmbedSurfaceDescriptor,
        target: EmbedSurfaceRenderContext<'_>,
    ) -> Result<(), String> {
        if surface.surface_id != "managed-slot" {
            return Ok(());
        }
        let depth_view = target
            .depth_stencil_view
            .ok_or_else(|| "expected Depth24PlusStencil8 attachment".to_string())?;
        self.managed_renders += 1;
        if target.recreated {
            self.managed_recreates += 1;
        }
        let mut encoder = target
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("managed-embed-test"),
            });
        {
            let _pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("managed-embed-clear"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: target.color_view,
                    depth_slice: None,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color {
                            r: 0.0,
                            g: 1.0,
                            b: 0.0,
                            a: 1.0,
                        }),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view: depth_view,
                    depth_ops: Some(wgpu::Operations {
                        load: wgpu::LoadOp::Clear(1.0),
                        store: wgpu::StoreOp::Store,
                    }),
                    stencil_ops: Some(wgpu::Operations {
                        load: wgpu::LoadOp::Clear(0),
                        store: wgpu::StoreOp::Store,
                    }),
                }),
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
        }
        target.queue.submit(Some(encoder.finish()));
        Ok(())
    }
}

fn write_solid_rgba(queue: &wgpu::Queue, texture: &wgpu::Texture, width: u32, height: u32, rgba: [u8; 4]) {
    let mut pixels = Vec::with_capacity((width * height * 4) as usize);
    for _ in 0..(width * height) {
        pixels.extend_from_slice(&rgba);
    }
    queue.write_texture(
        wgpu::TexelCopyTextureInfo {
            texture,
            mip_level: 0,
            origin: wgpu::Origin3d::ZERO,
            aspect: wgpu::TextureAspect::All,
        },
        &pixels,
        wgpu::TexelCopyBufferLayout {
            offset: 0,
            bytes_per_row: Some(width * 4),
            rows_per_image: Some(height),
        },
        wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
    );
}

fn frame_json() -> Value {
    json!({
        "layout": { "preset": "landscape" },
        "container": { "width": 96, "height": 54, "devicePixelRatio": 1 },
        "view": {
            "layerShaders": [{
                "id": "swap-gb",
                "target": { "kind": "element", "id": "ui:hud:managed-slot" },
                "wgsl": SWAP_GB,
                "params": [0, 0, 0, 0],
                "progress": 1.0
            }],
            "ui": {
                "visible": true,
                "overlays": [{
                    "elementId": "hud",
                    "surface": {
                        "key": "hud",
                        "root": {
                            "id": "root",
                            "kind": "Box",
                            "visible": true,
                            "bounds": { "x": 0, "y": 0, "width": 1920, "height": 1080 },
                            "style": { "backgroundColor": "#000000" },
                            "children": [
                                {
                                    "id": "managed-slot",
                                    "kind": "Embed",
                                    "visible": true,
                                    "bounds": { "x": 100, "y": 100, "width": 700, "height": 880 },
                                    "zIndex": 1,
                                    "style": {
                                        "backgroundColor": "#112233",
                                        "borderColor": "#ffffff",
                                        "borderWidth": 20.0,
                                        "padding": { "top": 40.0, "right": 40.0, "bottom": 40.0, "left": 40.0 }
                                    },
                                    "embed": { "type": "live2d" },
                                    "children": [{
                                        "id": "badge",
                                        "kind": "Box",
                                        "visible": true,
                                        "bounds": { "x": 180, "y": 180, "width": 160, "height": 120 },
                                        "style": { "backgroundColor": "#ff0000" }
                                    }]
                                },
                                {
                                    "id": "external-slot",
                                    "kind": "Embed",
                                    "visible": true,
                                    "bounds": { "x": 1060, "y": 140, "width": 640, "height": 800 },
                                    "zIndex": 2,
                                    "style": {
                                        "filter": {
                                            "brightness": 1.0,
                                            "saturate": 1.0,
                                            "invert": 1.0
                                        }
                                    },
                                    "embed": {}
                                }
                            ]
                        }
                    }
                }]
            }
        }
    })
}

fn pixel_at(rgba8: &[u8], x: usize, y: usize) -> [u8; 4] {
    let idx = (y * 96 + x) * 4;
    [rgba8[idx], rgba8[idx + 1], rgba8[idx + 2], rgba8[idx + 3]]
}

#[test]
#[ignore = "requires a native GPU adapter"]
fn managed_and_external_embed_surfaces_compose_with_qss_styles_and_zero_copy() {
    let (target, mut renderer) = create_gpu_renderer();
    let external_tex = target.device().create_texture(&wgpu::TextureDescriptor {
        label: Some("caller-external-embed"),
        size: wgpu::Extent3d {
            width: 32,
            height: 32,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba8Unorm,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    });
    write_solid_rgba(target.queue(), &external_tex, 32, 32, [255, 0, 0, 255]);

    let mut provider = HybridEmbedProvider {
        external_tex: external_tex.clone(),
        external_width: 32,
        external_height: 32,
        managed_renders: 0,
        managed_recreates: 0,
    };

    let json_str = frame_json().to_string();
    renderer
        .prepare_and_render_json_str_with_embed_provider(&json_str, &mut provider)
        .unwrap();
    let capture1 = renderer
        .backend()
        .runtime_executor()
        .device()
        .capture_frame_rgba8()
        .unwrap();

    // Scale = 96 / 1920 = 0.05 (1 px = 20 logical units).
    // Border at x=100..120 -> px 5; managed content center at (500, 540) -> (25, 27);
    // Child badge at (180..340, 180..300) -> center (260, 240) -> (13, 12);
    // External slot at (1060..1700, 140..940) -> center (1380, 540) -> (69, 27).
    let managed_px = pixel_at(&capture1.rgba8, 25, 27);
    // Managed cleared green (0,255,0,255), SWAP_GB swaps G and B -> (0,0,255,255)!
    assert!(
        managed_px.into_iter().zip([0u8, 0, 255, 255]).all(|(a, b)| a.abs_diff(b) <= 3),
        "expected managed embed surface with LayerShader swap to be blue, got {managed_px:?}"
    );
    let badge_px = pixel_at(&capture1.rgba8, 13, 12);
    assert!(
        badge_px.into_iter().zip([255u8, 0, 0, 255]).all(|(a, b)| a.abs_diff(b) <= 3),
        "expected child badge overlay in front of managed embed, got {badge_px:?}"
    );
    let ext_px1 = pixel_at(&capture1.rgba8, 69, 27);
    // External wrote red (255,0,0,255), QSS filter invert(1.0) -> cyan (0,255,255,255)!
    assert!(
        ext_px1.into_iter().zip([0u8, 255, 255, 255]).all(|(a, b)| a.abs_diff(b) <= 3),
        "expected external embed with invert(1) to composite as cyan, got {ext_px1:?}"
    );

    // Update caller-owned external texture in place with zero re-bind/re-allocation,
    // and re-render the frame.
    write_solid_rgba(target.queue(), &external_tex, 32, 32, [0, 255, 0, 255]);
    renderer
        .prepare_and_render_json_str_with_embed_provider(&json_str, &mut provider)
        .unwrap();
    let capture2 = renderer
        .backend()
        .runtime_executor()
        .device()
        .capture_frame_rgba8()
        .unwrap();
    let ext_px2 = pixel_at(&capture2.rgba8, 69, 27);
    // External wrote green (0,255,0,255), invert(1.0) -> magenta (255,0,255,255)!
    assert!(
        ext_px2.into_iter().zip([255u8, 0, 255, 255]).all(|(a, b)| a.abs_diff(b) <= 3),
        "expected in-place updated external embed texture with invert(1) to composite as magenta, got {ext_px2:?}"
    );
    assert_eq!(provider.managed_renders, 2);
    assert_eq!(provider.managed_recreates, 1);
}

#[test]
#[ignore = "requires a native GPU adapter"]
fn embed_dedicated_pipeline_handles_alpha_modes_flip_y_and_live_slot_rebinding() {
    use quajs_wgpu_renderer::render_graph::EmbedAlphaMode;

    let (target, mut renderer) = create_gpu_renderer();

    let make_tex = |label: &str, width: u32, height: u32| {
        target.device().create_texture(&wgpu::TextureDescriptor {
            label: Some(label),
            size: wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8Unorm,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        })
    };

    // Premultiplied additive emission: alpha=0, green=128, blue=255 over dark blue/black backdrop.
    let premul_additive = make_tex("premul-additive", 16, 16);
    write_solid_rgba(target.queue(), &premul_additive, 16, 16, [0, 128, 255, 0]);

    // Straight alpha semi-transparent orange over black: [204, 51, 0, 128] -> ~[102, 26, 0, 255].
    let straight_tex = make_tex("straight-alpha", 16, 16);
    write_solid_rgba(target.queue(), &straight_tex, 16, 16, [204, 51, 0, 128]);

    // Opaque + flip_y: top half red (a=0 ignored), bottom half blue (a=0 ignored).
    let flip_tex = make_tex("opaque-flip", 16, 16);
    let mut flip_pixels = Vec::with_capacity(16 * 16 * 4);
    for y in 0..16 {
        let px = if y < 8 { [255u8, 0, 0, 0] } else { [0u8, 0, 255, 0] };
        for _ in 0..16 {
            flip_pixels.extend_from_slice(&px);
        }
    }
    target.queue().write_texture(
        wgpu::TexelCopyTextureInfo {
            texture: &flip_tex,
            mip_level: 0,
            origin: wgpu::Origin3d::ZERO,
            aspect: wgpu::TextureAspect::All,
        },
        &flip_pixels,
        wgpu::TexelCopyBufferLayout {
            offset: 0,
            bytes_per_row: Some(16 * 4),
            rows_per_image: Some(16),
        },
        wgpu::Extent3d {
            width: 16,
            height: 16,
            depth_or_array_layers: 1,
        },
    );

    renderer
        .register_embed_external_texture(
            "fx/additive",
            ExternalEmbedTexture::new(premul_additive, 16, 16)
                .with_alpha_mode(EmbedAlphaMode::Premultiplied),
        )
        .unwrap();
    renderer
        .register_embed_external_texture(
            "fx/straight",
            ExternalEmbedTexture::new(straight_tex, 16, 16)
                .with_alpha_mode(EmbedAlphaMode::Straight),
        )
        .unwrap();
    renderer
        .register_embed_external_texture(
            "fx/opaque-flip",
            ExternalEmbedTexture::new(flip_tex, 16, 16)
                .with_alpha_mode(EmbedAlphaMode::Opaque)
                .with_flip_y(true),
        )
        .unwrap();
    renderer
        .register_embed_render_target("fx/green-target", 16, 16, false, EmbedAlphaMode::Premultiplied)
        .unwrap();
    renderer
        .render_to_embed_target("fx/green-target", |ctx| {
            let mut encoder = ctx.device.create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("embed-clear-green"),
            });
            {
                let _pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                    label: Some("embed-clear-green-pass"),
                    color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                        view: ctx.color_view,
                        depth_slice: None,
                        resolve_target: None,
                        ops: wgpu::Operations {
                            load: wgpu::LoadOp::Clear(wgpu::Color {
                                r: 0.0,
                                g: 1.0,
                                b: 0.0,
                                a: 1.0,
                            }),
                            store: wgpu::StoreOp::Store,
                        },
                    })],
                    depth_stencil_attachment: None,
                    timestamp_writes: None,
                    occlusion_query_set: None,
                    multiview_mask: None,
                });
            }
            ctx.queue.submit(Some(encoder.finish()));
            Ok(())
        })
        .unwrap();

    assert!(renderer.bind_embed_slot("slot-premul", "fx/additive"));
    assert!(renderer.bind_embed_slot("slot-straight", "fx/straight"));
    assert!(renderer.bind_embed_slot("slot-opaque", "fx/opaque-flip"));

    let json = serde_json::json!({
        "layout": { "preset": "landscape" },
        "container": { "width": 96, "height": 54, "devicePixelRatio": 1 },
        "view": {
            "ui": {
                "visible": true,
                "overlays": [{
                    "elementId": "hud",
                    "visible": true,
                    "surface": {
                        "key": "hud",
                        "root": {
                            "id": "stage",
                            "kind": "Box",
                            "visible": true,
                            "bounds": { "x": 0, "y": 0, "width": 1920, "height": 1080 },
                            "style": { "backgroundColor": "#000000" },
                            "children": [
                                {
                                    "id": "slot-premul",
                                    "kind": "Embed",
                                    "visible": true,
                                    "bounds": { "x": 100, "y": 140, "width": 400, "height": 800 },
                                    "embed": {}
                                },
                                {
                                    "id": "slot-straight",
                                    "kind": "Embed",
                                    "visible": true,
                                    "bounds": { "x": 700, "y": 140, "width": 400, "height": 800 },
                                    "embed": {}
                                },
                                {
                                    "id": "slot-opaque",
                                    "kind": "Embed",
                                    "visible": true,
                                    "bounds": { "x": 1300, "y": 140, "width": 400, "height": 800 },
                                    "embed": {}
                                }
                            ]
                        }
                    }
                }]
            }
        }
    })
    .to_string();

    let input = quajs_wgpu_renderer::renderer::parse_native_renderer_json_frame_input(&json).unwrap();
    renderer.prepare_and_render(input.resolved_layout(), &input.view).unwrap();
    let capture1 = renderer
        .backend()
        .runtime_executor()
        .device()
        .capture_frame_rgba8()
        .unwrap();

    // Scale = 0.05: slot-premul center (300,540)->(15,27); slot-straight center (900,540)->(45,27);
    // slot-opaque top (1500, 240)->(75, 12), bottom (1500, 840)->(75, 42).
    let premul_px = pixel_at(&capture1.rgba8, 15, 27);
    assert!(
        premul_px.into_iter().zip([0u8, 128, 255, 255]).all(|(a, b)| a.abs_diff(b) <= 4),
        "expected premultiplied additive emission over black, got {premul_px:?}"
    );
    let straight_px = pixel_at(&capture1.rgba8, 45, 27);
    assert!(
        straight_px.into_iter().zip([102u8, 26, 0, 255]).all(|(a, b)| a.abs_diff(b) <= 5),
        "expected straight alpha unpremultiplied cleanly to ~[102, 26, 0, 255], got {straight_px:?}"
    );
    let opaque_top = pixel_at(&capture1.rgba8, 75, 12);
    let opaque_bottom = pixel_at(&capture1.rgba8, 75, 42);
    assert!(
        opaque_top.into_iter().zip([0u8, 0, 255, 255]).all(|(a, b)| a.abs_diff(b) <= 3),
        "expected opaque flip_y top pixel to be flipped blue, got {opaque_top:?}"
    );
    assert!(
        opaque_bottom.into_iter().zip([255u8, 0, 0, 255]).all(|(a, b)| a.abs_diff(b) <= 3),
        "expected opaque flip_y bottom pixel to be flipped red, got {opaque_bottom:?}"
    );

    // Hot-swap slot-premul dynamically to fx/green-target on GPU without changing JSON.
    assert!(renderer.bind_embed_slot("slot-premul", "fx/green-target"));
    renderer.prepare_and_render(input.resolved_layout(), &input.view).unwrap();
    let capture2 = renderer
        .backend()
        .runtime_executor()
        .device()
        .capture_frame_rgba8()
        .unwrap();
    let rebound_px = pixel_at(&capture2.rgba8, 15, 27);
    assert!(
        rebound_px.into_iter().zip([0u8, 255, 0, 255]).all(|(a, b)| a.abs_diff(b) <= 3),
        "expected slot-premul hot-swapped to fx/green-target, got {rebound_px:?}"
    );
    assert!(
        renderer
            .backend()
            .last_runtime_plan()
            .unwrap()
            .composite_groups
            .is_empty(),
        "expected zero offscreen composite groups when CSS only composes unfiltered Embed textures"
    );
    assert_eq!(
        renderer
            .backend()
            .runtime_executor()
            .device()
            .snapshot()
            .resident_compositor_texture_byte_len,
        0
    );
}
