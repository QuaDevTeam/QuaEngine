use super::support::create_noop_renderer;
use super::*;
use crate::renderer::parse_native_renderer_json_frame_input;

#[derive(Default)]
struct RecordingEmbedProvider {
    seen: Vec<(String, Option<String>, Option<String>, u32, u32, bool, bool)>,
    fail_on_id: Option<String>,
}

impl NativeEmbedRenderProvider for RecordingEmbedProvider {
    fn needs_depth_stencil(&self, surface: &crate::render_graph::EmbedSurfaceDescriptor) -> bool {
        surface.embed_type.as_deref() == Some("live2d")
    }

    fn render_embed_surface(
        &mut self,
        surface: &crate::render_graph::EmbedSurfaceDescriptor,
        target: EmbedSurfaceRenderContext<'_>,
    ) -> Result<(), String> {
        if self.fail_on_id.as_deref() == Some(surface.surface_id.as_str()) {
            return Err("injected embed failure".to_string());
        }
        self.seen.push((
            surface.resource_id.as_str().to_string(),
            surface.embed_type.clone(),
            surface.src.clone(),
            target.width,
            target.height,
            target.depth_stencil_view.is_some(),
            target.recreated,
        ));
        Ok(())
    }
}

struct ExternalTextureProvider {
    external: ExternalEmbedTexture,
}

impl NativeEmbedRenderProvider for ExternalTextureProvider {
    fn surface_mode(
        &mut self,
        _surface: &crate::render_graph::EmbedSurfaceDescriptor,
    ) -> NativeEmbedSurfaceMode {
        NativeEmbedSurfaceMode::external(self.external.clone())
    }
}

#[derive(Default)]
struct SharedAndUnboundProvider {
    rendered: Vec<String>,
}

impl NativeEmbedRenderProvider for SharedAndUnboundProvider {
    fn surface_mode(
        &mut self,
        surface: &crate::render_graph::EmbedSurfaceDescriptor,
    ) -> NativeEmbedSurfaceMode {
        if surface.surface_id == "slot-c" {
            NativeEmbedSurfaceMode::Unbound
        } else if let Some(src) = &surface.src {
            NativeEmbedSurfaceMode::managed_shared(format!("embed:src:{src}"), false)
        } else {
            NativeEmbedSurfaceMode::Unbound
        }
    }

    fn render_embed_surface(
        &mut self,
        surface: &crate::render_graph::EmbedSurfaceDescriptor,
        _target: EmbedSurfaceRenderContext<'_>,
    ) -> Result<(), String> {
        self.rendered.push(surface.surface_id.clone());
        Ok(())
    }
}

fn managed_embed_frame_json(ui_width: f64) -> String {
    serde_json::json!({
        "layout": { "preset": "landscape" },
        "container": { "width": 1920, "height": 1080, "devicePixelRatio": 1.0 },
        "view": {
            "characters": [{
                "id": "koharu",
                "name": "Koharu",
                "visible": true,
                "embed": {
                    "type": "live2d",
                    "src": "live2d/koharu.model3.json",
                    "width": 400.0,
                    "height": 600.0
                }
            }],
            "embedLayers": [{
                "id": "snow",
                "type": "particles",
                "plane": "stage",
                "visible": true,
                "x": 960.0,
                "y": 540.0,
                "width": 1280.0,
                "height": 720.0
            }],
            "ui": {
                "visible": true,
                "overlays": [{
                    "elementId": "hud",
                    "visible": true,
                    "surface": {
                        "key": "hud",
                        "root": {
                            "id": "avatar",
                            "kind": "Embed",
                            "visible": true,
                            "bounds": { "x": 40.0, "y": 40.0, "width": ui_width, "height": 200.0 },
                            "embed": { "type": "live2d", "src": "live2d/avatar.model3.json" }
                        }
                    }
                }]
            }
        }
    })
    .to_string()
}

fn empty_frame_json() -> String {
    serde_json::json!({
        "layout": { "preset": "landscape" },
        "container": { "width": 1920, "height": 1080, "devicePixelRatio": 1.0 },
        "view": {}
    })
    .to_string()
}

fn id_only_ui_embed_json() -> String {
    serde_json::json!({
        "layout": { "preset": "landscape" },
        "container": { "width": 1920, "height": 1080, "devicePixelRatio": 1.0 },
        "view": {
            "ui": {
                "visible": true,
                "overlays": [{
                    "elementId": "hud",
                    "visible": true,
                    "surface": {
                        "key": "hud",
                        "root": {
                            "id": "canvas-slot",
                            "kind": "Embed",
                            "visible": true,
                            "bounds": { "x": 20.0, "y": 20.0, "width": 320.0, "height": 180.0 },
                            "embed": {}
                        }
                    }
                }]
            }
        }
    })
    .to_string()
}

#[test]
fn managed_embed_targets_allocate_once_recreate_on_resize_and_release_on_unmount() {
    let mut renderer = create_noop_renderer(1920, 1080);
    let mut provider = RecordingEmbedProvider::default();

    renderer
        .prepare_and_render_json_str_with_embed_provider(&managed_embed_frame_json(200.0), &mut provider)
        .unwrap();
    assert_eq!(provider.seen.len(), 3);
    assert!(provider.seen.iter().all(|entry| entry.6));
    assert!(provider.seen[0].5); // character live2d has depth-stencil
    assert!(!provider.seen[1].5); // stage particles has no depth-stencil
    assert!(provider.seen[2].5); // UI live2d has depth-stencil
    assert_eq!(renderer.backend().decoded_texture_resource_count(), 0);
    assert_eq!(renderer.backend().embed_content_count(), 3);

    provider.seen.clear();
    renderer
        .prepare_and_render_json_str_with_embed_provider(&managed_embed_frame_json(200.0), &mut provider)
        .unwrap();
    assert_eq!(provider.seen.len(), 3);
    assert!(provider.seen.iter().all(|entry| !entry.6));

    provider.seen.clear();
    renderer
        .prepare_and_render_json_str_with_embed_provider(&managed_embed_frame_json(320.0), &mut provider)
        .unwrap();
    assert_eq!(provider.seen.len(), 3);
    assert!(!provider.seen[0].6);
    assert!(!provider.seen[1].6);
    assert!(provider.seen[2].6);
    assert_eq!(provider.seen[2].3, 320);

    renderer
        .prepare_and_render_json_str_with_embed_provider(&empty_frame_json(), &mut provider)
        .unwrap();
    assert_eq!(renderer.backend().decoded_texture_resource_count(), 0);
    assert_eq!(renderer.backend().embed_content_count(), 0);
    assert_eq!(
        renderer
            .backend()
            .runtime_executor()
            .device()
            .snapshot()
            .resident_texture_byte_len,
        0
    );
}

#[test]
fn external_embed_texture_binds_zero_copy_reuses_bind_group_and_validates_descriptor() {
    let target = RealWgpuNativeRenderRuntimeTarget::noop(1920, 1080);
    let device = RealWgpuNativeRenderRuntimeDevice::new(target.clone());
    let executor = InMemoryWgpuNativeRenderRuntimeExecutor::with_device(device);
    let backend = WgpuNativeRenderBackend::with_runtime_executor(
        WgpuNativeRenderBackendConfig::default(),
        executor,
    );
    let mut renderer = NativeRenderer::new(backend);

    let make_tex = |label: &str, usage: wgpu::TextureUsages| {
        target.device().create_texture(&wgpu::TextureDescriptor {
            label: Some(label),
            size: wgpu::Extent3d {
                width: 64,
                height: 64,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8Unorm,
            usage,
            view_formats: &[],
        })
    };

    let tex_a = make_tex("ext-a", wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST);
    let tex_b = make_tex("ext-b", wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST);
    let copy_only = make_tex("copy-only", wgpu::TextureUsages::COPY_DST);

    let invalid_zero = ExternalEmbedTexture::new(tex_a.clone(), 0, 64);
    assert!(renderer
        .backend_mut()
        .register_embed_external_texture("embed:bad-zero", invalid_zero, Default::default())
        .is_err());
    let invalid_uv = ExternalEmbedTexture::new(tex_a.clone(), 64, 64)
        .with_uv_transform([f32::NAN, 1.0, 0.0, 0.0]);
    assert!(renderer
        .backend_mut()
        .register_embed_external_texture("embed:bad-uv", invalid_uv, Default::default())
        .is_err());
    let invalid_usage = ExternalEmbedTexture::new(copy_only, 64, 64);
    assert!(renderer
        .backend_mut()
        .register_embed_external_texture("embed:bad-usage", invalid_usage, Default::default())
        .is_err());

    let input = parse_native_renderer_json_frame_input(&id_only_ui_embed_json()).unwrap();
    let update = renderer.prepare_frame(input.resolved_layout(), &input.view);
    let mut provider_a = ExternalTextureProvider {
        external: ExternalEmbedTexture::new(tex_a.clone(), 64, 64),
    };
    let report1 = renderer.render_embed_surfaces(&mut provider_a).unwrap();
    renderer.render_frame().unwrap();
    assert_eq!(report1.bound_external_count, 1);
    assert_eq!(report1.rendered_count, 0);
    assert_eq!(
        report1.recreated_resource_ids,
        vec!["embed:ui:3:hud:canvas-slot"]
    );
    assert_eq!(renderer.backend().decoded_texture_resource_count(), 0);
    assert_eq!(renderer.backend().embed_content_count(), 1);
    assert_eq!(
        renderer
            .backend()
            .runtime_executor()
            .device()
            .snapshot()
            .resident_texture_byte_len,
        0
    );

    // Same external handle on next frame must not invalidate bind groups.
    let _ = update;
    renderer.prepare_frame(input.resolved_layout(), &input.view);
    let report2 = renderer.render_embed_surfaces(&mut provider_a).unwrap();
    renderer.render_frame().unwrap();
    assert_eq!(report2.bound_external_count, 1);
    assert!(report2.recreated_resource_ids.is_empty());

    // Swapping external texture handle triggers bind group refresh once.
    renderer.prepare_frame(input.resolved_layout(), &input.view);
    let mut provider_b = ExternalTextureProvider {
        external: ExternalEmbedTexture::new(tex_b, 64, 64),
    };
    let report3 = renderer.render_embed_surfaces(&mut provider_b).unwrap();
    renderer.render_frame().unwrap();
    assert_eq!(
        report3.recreated_resource_ids,
        vec!["embed:ui:3:hud:canvas-slot"]
    );

    // Unmounting clears the external binding cleanly.
    renderer
        .prepare_and_render_json_str_with_embed_provider(&empty_frame_json(), &mut provider_b)
        .unwrap();
    assert_eq!(renderer.backend().decoded_texture_resource_count(), 0);
    assert_eq!(renderer.backend().embed_content_count(), 0);
}

#[test]
fn same_embed_slot_switches_between_multiple_registered_contents_and_reuses_stable_plan() {
    let target = RealWgpuNativeRenderRuntimeTarget::noop(1920, 1080);
    let device = RealWgpuNativeRenderRuntimeDevice::new(target.clone());
    let executor = InMemoryWgpuNativeRenderRuntimeExecutor::with_device(device);
    let backend = WgpuNativeRenderBackend::with_runtime_executor(
        WgpuNativeRenderBackendConfig::default(),
        executor,
    );
    let mut renderer = NativeRenderer::new(backend);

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

    renderer
        .register_embed_external_texture(
            "scene/live2d",
            ExternalEmbedTexture::new(make_tex("live2d", 128, 128), 128, 128),
        )
        .unwrap();
    renderer
        .register_embed_external_texture(
            "scene/spine",
            ExternalEmbedTexture::new(make_tex("spine", 128, 128), 128, 128),
        )
        .unwrap();
    renderer
        .register_embed_external_texture(
            "scene/video",
            ExternalEmbedTexture::new(make_tex("video", 256, 128), 256, 128),
        )
        .unwrap();

    assert!(renderer.bind_embed_slot("canvas-slot", "scene/live2d"));
    assert_eq!(
        renderer.backend().embed_slot_binding("canvas-slot"),
        Some("scene/live2d")
    );

    let input = parse_native_renderer_json_frame_input(&id_only_ui_embed_json()).unwrap();
    renderer.prepare_frame(input.resolved_layout(), &input.view);
    renderer.render_frame().unwrap();
    let baseline_reuse = renderer.backend().stable_plan_reuse_count();

    // Switching the same <Embed> slot to a second 128x128 content keeps stable device plan intact.
    assert!(renderer.bind_embed_slot("canvas-slot", "scene/spine"));
    renderer.prepare_frame(input.resolved_layout(), &input.view);
    renderer.render_frame().unwrap();
    assert!(renderer.backend().stable_plan_reuse_count() > baseline_reuse);

    // Switching to 256x128 bumps embed geometry revision so object-fit updates cleanly.
    assert!(renderer.bind_embed_slot("canvas-slot", "scene/video"));
    renderer.prepare_frame(input.resolved_layout(), &input.view);
    renderer.render_frame().unwrap();
    assert_eq!(
        renderer
            .backend()
            .runtime_executor()
            .device()
            .snapshot()
            .resident_texture_dimensions
            .get("embed:slot:canvas-slot"),
        Some(&(256, 128))
    );

    // Unbinding the slot drops its binding cleanly and never creates placeholder textures.
    assert!(renderer.unbind_embed_slot("canvas-slot"));
    renderer.prepare_frame(input.resolved_layout(), &input.view);
    renderer.render_frame().unwrap();
    assert_eq!(
        renderer
            .backend()
            .runtime_executor()
            .device()
            .snapshot()
            .texture_sampler_diagnostics
            .placeholder_bind_group_count,
        0
    );
}

#[test]
fn shared_embed_src_renders_once_and_unbound_embed_skips_placeholder_draw() {
    let mut renderer = create_noop_renderer(1920, 1080);
    let json = serde_json::json!({
        "layout": { "preset": "landscape" },
        "container": { "width": 1920, "height": 1080, "devicePixelRatio": 1.0 },
        "view": {
            "ui": {
                "visible": true,
                "overlays": [{
                    "elementId": "hud",
                    "visible": true,
                    "surface": {
                        "key": "hud",
                        "root": {
                            "id": "root",
                            "kind": "Box",
                            "visible": true,
                            "bounds": { "x": 0.0, "y": 0.0, "width": 1920.0, "height": 1080.0 },
                            "children": [
                                {
                                    "id": "slot-a",
                                    "kind": "Embed",
                                    "visible": true,
                                    "bounds": { "x": 20.0, "y": 20.0, "width": 200.0, "height": 200.0 },
                                    "embed": { "src": "shared/spine.skel" }
                                },
                                {
                                    "id": "slot-b",
                                    "kind": "Embed",
                                    "visible": true,
                                    "bounds": { "x": 260.0, "y": 20.0, "width": 200.0, "height": 200.0 },
                                    "embed": { "src": "shared/spine.skel" }
                                },
                                {
                                    "id": "slot-c",
                                    "kind": "Embed",
                                    "visible": true,
                                    "bounds": { "x": 500.0, "y": 20.0, "width": 200.0, "height": 200.0 },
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

    let mut provider = SharedAndUnboundProvider::default();
    let input = parse_native_renderer_json_frame_input(&json).unwrap();
    renderer.prepare_frame(input.resolved_layout(), &input.view);
    let report = renderer.render_embed_surfaces(&mut provider).unwrap();
    renderer.render_frame().unwrap();

    assert_eq!(report.rendered_count, 1);
    assert_eq!(provider.rendered.len(), 1);
    assert_eq!(renderer.backend().embed_content_count(), 1);
    assert_eq!(
        renderer
            .backend()
            .runtime_executor()
            .device()
            .snapshot()
            .texture_sampler_diagnostics
            .placeholder_bind_group_count,
        0
    );
}

#[test]
fn css_pipeline_planner_skips_offscreen_compositor_and_effect_shaders_when_unused() {
    let target = RealWgpuNativeRenderRuntimeTarget::noop(1920, 1080);
    let device = RealWgpuNativeRenderRuntimeDevice::new(target.clone());
    let executor = InMemoryWgpuNativeRenderRuntimeExecutor::with_device(device);
    let backend = WgpuNativeRenderBackend::with_runtime_executor(
        WgpuNativeRenderBackendConfig::default(),
        executor,
    );
    let mut renderer = NativeRenderer::new(backend);

    let ext = target.device().create_texture(&wgpu::TextureDescriptor {
        label: Some("css-plan-ext"),
        size: wgpu::Extent3d {
            width: 64,
            height: 64,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba8Unorm,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    });
    renderer
        .register_embed_external_texture("content/main", ExternalEmbedTexture::new(ext, 64, 64))
        .unwrap();
    assert!(renderer.bind_embed_slot("embed-slot", "content/main"));

    // Frame 1: Plain CSS (no filter, no box-shadow, no gradient, no text-shadow), plus single-draw
    // nested opacity on Embed (outer 0.5 * inner 0.8) and dormant :hover effects.
    let plain_json = r##"{
        "layout": { "preset": "landscape" },
        "container": { "width": 1920, "height": 1080, "devicePixelRatio": 1.0 },
        "view": {
            "ui": {
                "visible": true,
                "overlays": [{
                    "elementId": "hud",
                    "visible": true,
                    "surface": {
                        "key": "hud",
                        "root": {
                            "id": "root",
                            "kind": "Box",
                            "visible": true,
                            "bounds": { "x": 0.0, "y": 0.0, "width": 1920.0, "height": 1080.0 },
                            "style": { "backgroundColor": "#101820" },
                            "children": [
                                {
                                    "id": "opacity-wrap",
                                    "kind": "Fragment",
                                    "visible": true,
                                    "opacity": 0.5,
                                    "bounds": { "x": 40.0, "y": 40.0, "width": 320.0, "height": 240.0 },
                                    "children": [{
                                        "id": "embed-slot",
                                        "kind": "Embed",
                                        "visible": true,
                                        "opacity": 0.8,
                                        "bounds": { "x": 40.0, "y": 40.0, "width": 320.0, "height": 240.0 },
                                        "style": {
                                            "backgroundColor": "transparent",
                                            "boxShadow": { "offsetX": 0.0, "offsetY": 0.0, "blurRadius": 0.0, "spreadRadius": 0.0, "color": "transparent", "inset": false }
                                        },
                                        "stateStyles": {
                                            "hover": {
                                                "bounds": { "x": 40.0, "y": 40.0, "width": 320.0, "height": 240.0 },
                                                "style": {
                                                    "opacity": 0.9,
                                                    "filter": { "brightness": 1.0, "saturate": 1.0, "invert": 1.0 }
                                                }
                                            }
                                        },
                                        "embed": {}
                                    }]
                                },
                                {
                                    "id": "title",
                                    "kind": "Text",
                                    "visible": true,
                                    "bounds": { "x": 400.0, "y": 60.0, "width": 300.0, "height": 48.0 },
                                    "text": "Crisp Label",
                                    "style": { "color": "#ffffff", "fontSize": 24.0 }
                                }
                            ]
                        }
                    }
                }]
            }
        }
    }"##;

    let plain_input = parse_native_renderer_json_frame_input(plain_json).unwrap();
    renderer.prepare_frame(plain_input.resolved_layout(), &plain_input.view);
    renderer.render_frame().unwrap();

    let plain_runtime = renderer.backend().last_runtime_plan().unwrap();
    assert!(
        plain_runtime.composite_groups.is_empty(),
        "expected no offscreen composite passes for plain CSS + single-draw opacity folding, got {:?}",
        plain_runtime.composite_groups.keys().collect::<Vec<_>>()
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
    let plain_shaders: std::collections::BTreeSet<_> = renderer
        .backend()
        .last_pipeline_plan()
        .unwrap()
        .pipeline_descriptors
        .iter()
        .map(|d| d.key.shader)
        .collect();
    assert!(plain_shaders.contains(&WgpuNativeRenderShader::SolidColor));
    assert!(plain_shaders.contains(&WgpuNativeRenderShader::EmbedComposite));
    assert!(plain_shaders.contains(&WgpuNativeRenderShader::TextPlaceholder));
    assert!(!plain_shaders.contains(&WgpuNativeRenderShader::EmbedFiltered));
    assert!(!plain_shaders.contains(&WgpuNativeRenderShader::TexturedQuadFiltered));
    assert!(!plain_shaders.contains(&WgpuNativeRenderShader::GradientFill));
    assert!(!plain_shaders.contains(&WgpuNativeRenderShader::BoxShadow));
    assert!(!plain_shaders.contains(&WgpuNativeRenderShader::TextAtlasBlurred));

    // Frame 2: Enable CSS filter, box-shadow, linear-gradient, text-shadow, and multi-draw group opacity.
    let effects_json = r##"{
        "layout": { "preset": "landscape" },
        "container": { "width": 1920, "height": 1080, "devicePixelRatio": 1.0 },
        "view": {
            "ui": {
                "visible": true,
                "overlays": [{
                    "elementId": "hud",
                    "visible": true,
                    "surface": {
                        "key": "hud",
                        "root": {
                            "id": "group-multi",
                            "kind": "Box",
                            "visible": true,
                            "opacity": 0.7,
                            "bounds": { "x": 0.0, "y": 0.0, "width": 1920.0, "height": 1080.0 },
                            "style": {
                                "backgroundGradient": {
                                    "kind": "linear",
                                    "angleDegrees": 180.0,
                                    "stops": [
                                        { "color": "#112233", "position": 0.0 },
                                        { "color": "#223344", "position": 1.0 }
                                    ]
                                },
                                "boxShadow": {
                                    "offsetX": 0.0,
                                    "offsetY": 8.0,
                                    "blurRadius": 16.0,
                                    "spreadRadius": 0.0,
                                    "color": "rgba(0,0,0,0.5)",
                                    "inset": false
                                }
                            },
                            "children": [
                                {
                                    "id": "embed-slot",
                                    "kind": "Embed",
                                    "visible": true,
                                    "bounds": { "x": 40.0, "y": 40.0, "width": 320.0, "height": 240.0 },
                                    "style": {
                                        "filter": { "brightness": 1.0, "saturate": 1.0, "invert": 1.0 }
                                    },
                                    "embed": {}
                                },
                                {
                                    "id": "title",
                                    "kind": "Text",
                                    "visible": true,
                                    "bounds": { "x": 400.0, "y": 60.0, "width": 300.0, "height": 48.0 },
                                    "text": "Blurred Label",
                                    "style": {
                                        "color": "#ffffff",
                                        "fontSize": 24.0,
                                        "textShadow": {
                                            "offsetX": 0.0,
                                            "offsetY": 2.0,
                                            "blurRadius": 6.0,
                                            "spreadRadius": 0.0,
                                            "color": "#000000",
                                            "inset": false
                                        }
                                    }
                                }
                            ]
                        }
                    }
                }]
            }
        }
    }"##;

    let effects_input = parse_native_renderer_json_frame_input(effects_json).unwrap();
    renderer.prepare_frame(effects_input.resolved_layout(), &effects_input.view);
    renderer.render_frame().unwrap();

    let effects_runtime = renderer.backend().last_runtime_plan().unwrap();
    assert!(
        effects_runtime
            .composite_groups
            .values()
            .flatten()
            .any(|g| g.id == "ui:hud:group-multi" && (g.opacity - 0.7).abs() <= 1e-4),
        "expected multi-draw group opacity=0.7 to stay isolated offscreen"
    );
    let effects_shaders: std::collections::BTreeSet<_> = renderer
        .backend()
        .last_pipeline_plan()
        .unwrap()
        .pipeline_descriptors
        .iter()
        .map(|d| d.key.shader)
        .collect();
    assert!(effects_shaders.contains(&WgpuNativeRenderShader::EmbedFiltered));
    assert!(effects_shaders.contains(&WgpuNativeRenderShader::GradientFill));
    assert!(effects_shaders.contains(&WgpuNativeRenderShader::BoxShadow));
    assert!(effects_shaders.contains(&WgpuNativeRenderShader::TextAtlasBlurred));
}
