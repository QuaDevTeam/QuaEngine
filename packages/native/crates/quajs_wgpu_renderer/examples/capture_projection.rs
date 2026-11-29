//! Offscreen pixel reference for scripts/native-render-audit using the normal JSON and image paths.
use quajs_wgpu_renderer::renderer::{
    native_renderer_required_limits, parse_native_renderer_json_frame_input,
    InMemoryWgpuNativeRenderRuntimeExecutor, NativeRenderer, RealWgpuNativeRenderRuntimeDevice,
    RealWgpuNativeRenderRuntimeTarget, WgpuNativeRenderBackend, WgpuNativeRenderBackendConfig,
};
use std::{collections::BTreeMap, error::Error, fs, path::PathBuf};

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    let [frame, assets, output] = args.as_slice() else {
        return Err("expected frame.json, asset-paths.json and output.png".into());
    };
    let frame = fs::read_to_string(frame)?;
    let layout = parse_native_renderer_json_frame_input(&frame)?.resolved_layout();
    let adapter =
        pollster::block_on(wgpu::Instance::default().request_adapter(&Default::default()))?;
    let (device, queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor {
        required_limits: native_renderer_required_limits(adapter.limits()),
        ..Default::default()
    }))?;
    let extent = wgpu::Extent3d {
        width: (layout.container_width * layout.device_pixel_ratio).round() as u32,
        height: (layout.container_height * layout.device_pixel_ratio).round() as u32,
        depth_or_array_layers: 1,
    };
    let target = RealWgpuNativeRenderRuntimeTarget::new(
        device,
        queue,
        wgpu::TextureFormat::Bgra8UnormSrgb,
        extent,
    );
    let device = RealWgpuNativeRenderRuntimeDevice::new(target);
    let mut renderer = NativeRenderer::new(WgpuNativeRenderBackend::with_runtime_executor(
        WgpuNativeRenderBackendConfig::default(),
        InMemoryWgpuNativeRenderRuntimeExecutor::with_device(device),
    ));
    let paths: BTreeMap<String, PathBuf> = serde_json::from_slice(&fs::read(assets)?)?;
    for (id, path) in paths {
        renderer
            .backend_mut()
            .upload_image_texture_bytes(id, fs::read(path)?)?;
    }
    renderer.prepare_and_render_json_str(&frame)?;
    let capture = renderer
        .backend()
        .runtime_executor()
        .device()
        .capture_frame_png()?;
    fs::write(output, capture.bytes)?;
    println!(
        "{}",
        serde_json::json!({"capture":"offscreen","width":capture.width,"height":capture.height,"adapter":adapter.get_info().name})
    );
    Ok(())
}
