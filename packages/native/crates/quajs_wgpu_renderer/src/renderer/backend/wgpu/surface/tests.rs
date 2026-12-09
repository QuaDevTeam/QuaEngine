use super::*;
use crate::renderer::backend::wgpu::{WgpuNativeRenderBackendConfig, WgpuPresentMode};
use crate::renderer::backend::NativeRenderBackendResourcePolicy;

#[test]
fn plans_copy_dst_surface_configuration_with_preferred_format() {
    let capabilities = capabilities(
        vec![
            wgpu::TextureFormat::Rgba8Unorm,
            wgpu::TextureFormat::Bgra8UnormSrgb,
        ],
        vec![wgpu::PresentMode::Fifo],
        vec![wgpu::CompositeAlphaMode::Opaque],
        wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_DST,
    );
    let request = WgpuNativeSurfaceConfigRequest::from_backend_config(
        1280,
        720,
        &WgpuNativeRenderBackendConfig {
            surface_format: Some("Bgra8UnormSrgb".to_string()),
            present_mode: WgpuPresentMode::Fifo,
            adapter_name: None,
            resource_policy: NativeRenderBackendResourcePolicy::AllowMissingResources,
        },
    )
    .expect("surface request parses");

    let plan =
        plan_wgpu_surface_configuration(&capabilities, &request).expect("surface config plans");

    assert_eq!(plan.config.format, wgpu::TextureFormat::Bgra8UnormSrgb);
    assert_eq!(plan.config.width, 1280);
    assert_eq!(plan.config.height, 720);
    assert!(plan.config.usage.contains(wgpu::TextureUsages::COPY_DST));
    assert_eq!(plan.config.present_mode, wgpu::PresentMode::Fifo);
    assert!(!plan.present_mode_fallback);
}

#[test]
fn chooses_srgb_format_when_no_format_is_configured() {
    let capabilities = capabilities(
        vec![
            wgpu::TextureFormat::Rgba8Unorm,
            wgpu::TextureFormat::Rgba8UnormSrgb,
        ],
        vec![wgpu::PresentMode::Fifo],
        vec![
            wgpu::CompositeAlphaMode::Auto,
            wgpu::CompositeAlphaMode::Opaque,
        ],
        wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_DST,
    );
    let request = WgpuNativeSurfaceConfigRequest::new(0, 0);

    let plan =
        plan_wgpu_surface_configuration(&capabilities, &request).expect("surface config plans");

    assert_eq!(plan.config.format, wgpu::TextureFormat::Rgba8UnormSrgb);
    assert_eq!(plan.config.width, 1);
    assert_eq!(plan.config.height, 1);
    assert_eq!(plan.config.alpha_mode, wgpu::CompositeAlphaMode::Opaque);
}

#[test]
fn falls_back_to_fifo_when_requested_present_mode_is_unsupported() {
    let capabilities = capabilities(
        vec![wgpu::TextureFormat::Bgra8UnormSrgb],
        vec![wgpu::PresentMode::Fifo],
        vec![wgpu::CompositeAlphaMode::Opaque],
        wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_DST,
    );
    let mut request = WgpuNativeSurfaceConfigRequest::new(320, 180);
    request.present_mode = WgpuPresentMode::Immediate;

    let plan =
        plan_wgpu_surface_configuration(&capabilities, &request).expect("surface config plans");

    assert_eq!(plan.requested_present_mode, wgpu::PresentMode::Immediate);
    assert_eq!(plan.config.present_mode, wgpu::PresentMode::Fifo);
    assert!(plan.present_mode_fallback);
}

#[test]
fn renders_to_surface_when_copy_dst_is_unavailable() {
    let caps = capabilities(
        vec![wgpu::TextureFormat::Bgra8UnormSrgb],
        vec![wgpu::PresentMode::Fifo],
        vec![wgpu::CompositeAlphaMode::Opaque],
        wgpu::TextureUsages::RENDER_ATTACHMENT,
    );
    let plan =
        plan_wgpu_surface_configuration(&caps, &WgpuNativeSurfaceConfigRequest::new(8, 8)).unwrap();
    assert_eq!(plan.config.usage, wgpu::TextureUsages::RENDER_ATTACHMENT);
}

#[test]
fn hdr_requires_both_display_and_linear_surface_support() {
    use wgpu::TextureFormat::{Rgb10a2Unorm, Rgba16Float, Rgba8Unorm};
    let mut caps = capabilities(
        vec![Rgba16Float, Rgb10a2Unorm, Rgba8Unorm],
        vec![wgpu::PresentMode::Fifo],
        vec![wgpu::CompositeAlphaMode::Opaque],
        wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_DST,
    );
    let mut request = WgpuNativeSurfaceConfigRequest::new(32, 32);
    let plan = plan_wgpu_surface_configuration(&caps, &request).unwrap();
    assert_eq!(plan.config.format, Rgba8Unorm);
    assert_eq!(plan.output_color_space(), "srgb");

    request.display_hdr_available = true;
    let plan = plan_wgpu_surface_configuration(&caps, &request).unwrap();
    assert_eq!(plan.config.format, Rgba16Float);
    assert_eq!(plan.output_color_space(), "extended-linear-srgb");
    assert_eq!(plan.config.usage, wgpu::TextureUsages::RENDER_ATTACHMENT);

    request.preferred_format = Some(Rgba8Unorm);
    assert_eq!(
        plan_wgpu_surface_configuration(&caps, &request)
            .unwrap()
            .config
            .format,
        Rgba8Unorm
    );
    request.preferred_format = None;
    request.sdr_white_scale = f32::NAN;
    assert_eq!(
        plan_wgpu_surface_configuration(&caps, &request)
            .unwrap()
            .config
            .format,
        Rgba8Unorm
    );
    request.sdr_white_scale = 1.0;
    caps.formats.remove(0);
    assert_eq!(
        plan_wgpu_surface_configuration(&caps, &request)
            .unwrap()
            .config
            .format,
        Rgba8Unorm
    );
    caps.formats = vec![Rgb10a2Unorm];
    let plan = plan_wgpu_surface_configuration(&caps, &request).unwrap();
    assert_eq!(plan.config.format, Rgb10a2Unorm);
    assert_eq!(plan.output_color_space(), "srgb");
    assert_eq!(plan.config.usage, wgpu::TextureUsages::RENDER_ATTACHMENT);
    caps.formats = vec![wgpu::TextureFormat::Rgba8Snorm];
    assert_eq!(
        plan_wgpu_surface_configuration(&caps, &request)
            .unwrap_err()
            .kind,
        WgpuNativeSurfaceConfigErrorKind::UnsupportedFormat
    );
}

#[test]
fn rejects_unknown_configured_surface_format() {
    let error = WgpuNativeSurfaceConfigRequest::from_backend_config(
        320,
        180,
        &WgpuNativeRenderBackendConfig {
            surface_format: Some("Depth32Float".to_string()),
            present_mode: WgpuPresentMode::Fifo,
            adapter_name: None,
            resource_policy: NativeRenderBackendResourcePolicy::AllowMissingResources,
        },
    )
    .expect_err("unknown configured format fails");

    assert_eq!(error.kind, WgpuNativeSurfaceConfigErrorKind::InvalidFormat);
}

#[test]
fn rejects_configured_format_that_surface_does_not_support() {
    let capabilities = capabilities(
        vec![wgpu::TextureFormat::Rgba8UnormSrgb],
        vec![wgpu::PresentMode::Fifo],
        vec![wgpu::CompositeAlphaMode::Opaque],
        wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_DST,
    );
    let mut request = WgpuNativeSurfaceConfigRequest::new(320, 180);
    request.preferred_format = Some(wgpu::TextureFormat::Bgra8UnormSrgb);

    let error = plan_wgpu_surface_configuration(&capabilities, &request)
        .expect_err("unsupported configured format fails");

    assert_eq!(
        error.kind,
        WgpuNativeSurfaceConfigErrorKind::UnsupportedFormat
    );
}

fn capabilities(
    formats: Vec<wgpu::TextureFormat>,
    present_modes: Vec<wgpu::PresentMode>,
    alpha_modes: Vec<wgpu::CompositeAlphaMode>,
    usages: wgpu::TextureUsages,
) -> wgpu::SurfaceCapabilities {
    wgpu::SurfaceCapabilities {
        formats,
        present_modes,
        alpha_modes,
        usages,
        format_capabilities: vec![],
    }
}

#[test]
fn automatic_refresh_requires_the_output_adapter_and_a_supported_present_mode() {
    use super::plan::plan_for_adapter;
    let gpu = (12, -1);
    let mut request = WgpuNativeSurfaceConfigRequest::new(640, 480);
    request.present_mode = WgpuPresentMode::Automatic {
        dxgi_vrr_adapter: Some(gpu),
    };
    let mut caps = capabilities(
        vec![wgpu::TextureFormat::Bgra8Unorm],
        vec![wgpu::PresentMode::Fifo],
        vec![wgpu::CompositeAlphaMode::Opaque],
        wgpu::TextureUsages::RENDER_ATTACHMENT,
    );
    let plan = plan_for_adapter(&caps, &request, Some(gpu)).unwrap();
    assert_eq!(plan.config.present_mode, wgpu::PresentMode::Fifo);
    assert!(plan.present_mode_fallback);
    caps.present_modes.push(wgpu::PresentMode::Immediate);
    for (gpu, expected) in [
        (Some(gpu), wgpu::PresentMode::Immediate),
        (Some((12, 0)), wgpu::PresentMode::Fifo),
        (None, wgpu::PresentMode::Fifo),
    ] {
        assert_eq!(
            plan_for_adapter(&caps, &request, gpu)
                .unwrap()
                .config
                .present_mode,
            expected
        );
    }
    caps.alpha_modes = vec![wgpu::CompositeAlphaMode::PreMultiplied];
    assert_eq!(
        plan_for_adapter(&caps, &request, Some(gpu))
            .unwrap()
            .config
            .present_mode,
        wgpu::PresentMode::Fifo
    );
    request.present_mode = WgpuPresentMode::Automatic {
        dxgi_vrr_adapter: None,
    };
    caps.present_modes = vec![wgpu::PresentMode::Immediate];
    assert_eq!(
        plan_wgpu_surface_configuration(&caps, &request)
            .unwrap_err()
            .kind,
        WgpuNativeSurfaceConfigErrorKind::MissingPresentMode
    );
}
