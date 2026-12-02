use std::sync::{
    atomic::{AtomicU64, Ordering},
    Arc,
};

#[derive(Clone, Debug)]
pub struct RealWgpuNativeRenderRuntimeTarget {
    encoded_draws: Arc<AtomicU64>,
    pub(super) scene_sampler: wgpu::Sampler,
    pub(super) identity_uv: wgpu::Buffer,
    pub(super) default_embed_uniform: wgpu::Buffer,
    device: wgpu::Device,
    queue: wgpu::Queue,
    color_format: wgpu::TextureFormat,
    extent: wgpu::Extent3d,
    frame_format: wgpu::TextureFormat,
    pub(super) sdr_white_scale: f32,
    pub(super) alpha_mode: wgpu::CompositeAlphaMode,
    requested_sample_count: u32,
    sample_count: u32,
}

impl RealWgpuNativeRenderRuntimeTarget {
    pub fn new(
        device: wgpu::Device,
        queue: wgpu::Queue,
        color_format: wgpu::TextureFormat,
        extent: wgpu::Extent3d,
    ) -> Self {
        Self {
            encoded_draws: Default::default(),
            scene_sampler: device.create_sampler(
                &super::texture::sampler::texture_sampler_descriptor("qua-native::scene-sampler"),
            ),
            identity_uv: super::texture::sampler::uv_uniform(
                &device,
                super::texture::sampler::IDENTITY_UV,
            ),
            default_embed_uniform: {
                use wgpu::util::DeviceExt;
                let data: [f32; 8] = [1.0, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0];
                let bytes = data.map(f32::to_le_bytes);
                device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                    label: Some("qua-native::default-embed-uniform"),
                    contents: bytes.as_flattened(),
                    usage: wgpu::BufferUsages::UNIFORM,
                })
            },
            device,
            queue,
            frame_format: initial_frame_color_format(color_format),
            sdr_white_scale: 1.0,
            alpha_mode: wgpu::CompositeAlphaMode::Opaque,
            color_format,
            extent: normalized_extent(extent),
            requested_sample_count: 1,
            sample_count: 1,
        }
    }

    /// Renderer-local quality option, fixed for this device's lifetime.
    /// Only 1x/4x are supported. Unsupported formats/counts safely use 1x.
    pub fn with_msaa_samples(mut self, requested: u32) -> Self {
        self.requested_sample_count = requested;
        self.update_sample_count();
        self
    }

    pub fn sample_count(&self) -> u32 {
        self.sample_count
    }

    fn update_sample_count(&mut self) {
        let flags = self
            .frame_color_format()
            .guaranteed_format_features(self.device.features())
            .flags;
        self.sample_count = supported_sample_count(self.requested_sample_count, flags);
    }

    #[cfg(feature = "real-wgpu-noop")]
    pub fn noop(width: u32, height: u32) -> Self {
        let (device, queue) = wgpu::Device::noop(&wgpu::DeviceDescriptor::default());
        Self::new(
            device,
            queue,
            wgpu::TextureFormat::Rgba8UnormSrgb,
            wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
        )
    }

    pub(super) fn record_draw(&self) {
        self.encoded_draws.fetch_add(1, Ordering::Relaxed);
    }

    pub(super) fn encoded_draw_count(&self) -> u64 {
        self.encoded_draws.load(Ordering::Relaxed)
    }

    pub fn device(&self) -> &wgpu::Device {
        &self.device
    }

    pub fn queue(&self) -> &wgpu::Queue {
        &self.queue
    }

    pub(super) fn resize(&mut self, color_format: wgpu::TextureFormat, extent: wgpu::Extent3d) {
        self.frame_format = initial_frame_color_format(color_format);
        self.set_output_format(color_format, extent);
    }

    pub(super) fn set_output_format(
        &mut self,
        color_format: wgpu::TextureFormat,
        extent: wgpu::Extent3d,
    ) {
        self.color_format = color_format;
        self.extent = normalized_extent(extent);
        self.update_sample_count();
    }

    /// Format of the surface/presentation texture this target hands frames to.
    pub fn color_format(&self) -> wgpu::TextureFormat {
        self.color_format
    }

    /// Premultiplied, sRGB-encoded scene storage used by CSS blending and PNG
    /// capture. Retain the format across display moves so scene pipelines and
    /// bind groups stay valid even when the swapchain switches to linear FP16.
    pub fn frame_color_format(&self) -> wgpu::TextureFormat {
        self.frame_format
    }

    pub(super) fn set_surface_output(
        &mut self,
        plan: &crate::renderer::backend::wgpu::WgpuNativeSurfaceConfigPlan,
    ) {
        self.sdr_white_scale = plan.sdr_white_scale;
        self.alpha_mode = plan.config.alpha_mode;
    }

    pub fn extent(&self) -> wgpu::Extent3d {
        self.extent
    }
}

pub(super) fn initial_frame_color_format(surface: wgpu::TextureFormat) -> wgpu::TextureFormat {
    if matches!(
        surface,
        wgpu::TextureFormat::Rgba16Float | wgpu::TextureFormat::Rgb10a2Unorm
    ) {
        wgpu::TextureFormat::Rgba8Unorm
    } else {
        surface.remove_srgb_suffix()
    }
}

fn normalized_extent(extent: wgpu::Extent3d) -> wgpu::Extent3d {
    wgpu::Extent3d {
        width: extent.width.max(1),
        height: extent.height.max(1),
        depth_or_array_layers: extent.depth_or_array_layers.max(1),
    }
}

/// Check resolve support as well as sample count: all consumers sample/copy
/// the single-sample resolve image, never the multisampled attachment.
pub(super) fn supported_sample_count(
    requested: u32,
    flags: wgpu::TextureFormatFeatureFlags,
) -> u32 {
    if requested == 4
        && flags.sample_count_supported(4)
        && flags.contains(wgpu::TextureFormatFeatureFlags::MULTISAMPLE_RESOLVE)
    {
        4
    } else {
        1
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn msaa_requires_count_and_resolve_support() {
        use wgpu::TextureFormatFeatureFlags as F;
        let supported = F::MULTISAMPLE_X4 | F::MULTISAMPLE_RESOLVE;
        assert_eq!(supported_sample_count(4, supported), 4);
        assert_eq!(supported_sample_count(1, supported), 1);
        assert_eq!(supported_sample_count(8, supported), 1);
        assert_eq!(supported_sample_count(4, F::MULTISAMPLE_X4), 1);
        assert_eq!(supported_sample_count(4, F::empty()), 1);
    }
}
