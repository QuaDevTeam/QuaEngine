mod surface_blit;
pub(super) use surface_blit::SurfaceBlit;

use super::RealWgpuNativeRenderRuntimeDevice;
use crate::renderer::backend::wgpu::runtime_executor::{
    WgpuNativeRenderRuntimeError, WgpuNativeRenderRuntimeErrorKind,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RealWgpuFrameCopyReport {
    pub extent: wgpu::Extent3d,
    pub color_format: wgpu::TextureFormat,
    pub submitted_command_buffer_count: usize,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RealWgpuSurfacePresentReport {
    pub copy: RealWgpuFrameCopyReport,
    pub status: RealWgpuSurfacePresentStatus,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RealWgpuSurfacePresentStatus {
    Presented,
    Suboptimal,
}

impl RealWgpuNativeRenderRuntimeDevice {
    pub fn copy_frame_to_texture(
        &mut self,
        destination: &wgpu::Texture,
    ) -> Result<RealWgpuFrameCopyReport, WgpuNativeRenderRuntimeError> {
        if self.active_encoder.is_some() {
            return invalid_copy("cannot copy frame while a command encoder is active");
        }
        if self.frame_target.completed_pass_count() == 0 {
            return invalid_copy("cannot copy frame before a render pass has completed");
        }
        if !destination.usage().contains(wgpu::TextureUsages::COPY_DST) {
            return invalid_copy("destination texture must include COPY_DST usage");
        }
        // The frame is composited in the non-sRGB variant of the surface format
        // so blending matches CSS. A texture-to-texture copy is a raw byte move
        // and wgpu permits it between formats that differ only in sRGB-ness, so
        // compare the base formats rather than requiring an exact match.
        if destination.format().remove_srgb_suffix()
            != self.frame_target.color_format().remove_srgb_suffix()
        {
            return invalid_copy(format!(
                "destination texture format {:?} is not copy-compatible with frame format {:?}",
                destination.format(),
                self.frame_target.color_format()
            ));
        }
        if destination.sample_count() != 1 || destination.dimension() != wgpu::TextureDimension::D2
        {
            return invalid_copy(
                "destination texture must be a single-sample 2D texture for frame copy",
            );
        }
        if destination.size() != self.frame_target.extent() {
            return invalid_copy(format!(
                "destination texture extent {:?} does not match frame extent {:?}",
                destination.size(),
                self.frame_target.extent()
            ));
        }

        let mut encoder =
            self.target
                .device()
                .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                    label: Some("qua-native-frame-copy"),
                });
        encoder.copy_texture_to_texture(
            self.frame_target.texture().as_image_copy(),
            destination.as_image_copy(),
            self.frame_target.extent(),
        );
        self.target.queue().submit([encoder.finish()]);
        self.submitted_command_buffer_count += 1;

        Ok(RealWgpuFrameCopyReport {
            extent: self.frame_target.extent(),
            color_format: self.frame_target.color_format(),
            submitted_command_buffer_count: self.submitted_command_buffer_count,
        })
    }

    pub fn present_frame_to_surface_texture(
        &mut self,
        surface_texture: wgpu::SurfaceTexture,
    ) -> Result<RealWgpuFrameCopyReport, WgpuNativeRenderRuntimeError> {
        self.present_texture(surface_texture, || {})
    }

    fn present_texture(
        &mut self,
        surface_texture: wgpu::SurfaceTexture,
        before_present: impl FnOnce(),
    ) -> Result<RealWgpuFrameCopyReport, WgpuNativeRenderRuntimeError> {
        let report = self.write_surface_frame(&surface_texture.texture)?;
        before_present();
        self.target.queue().present(surface_texture);
        Ok(report)
    }

    fn write_surface_frame(
        &mut self,
        destination: &wgpu::Texture,
    ) -> Result<RealWgpuFrameCopyReport, WgpuNativeRenderRuntimeError> {
        if destination.size() != self.frame_target.extent() {
            return invalid_copy(
                "surface configuration is outdated: acquired texture extent changed",
            );
        }
        if destination.format().remove_srgb_suffix() == self.frame_target.color_format()
            && destination.usage().contains(wgpu::TextureUsages::COPY_DST)
            && self.target.alpha_mode != wgpu::CompositeAlphaMode::PostMultiplied
        {
            return self.copy_frame_to_texture(destination);
        }
        if self.active_encoder.is_some() || self.frame_target.completed_pass_count() == 0 {
            return invalid_copy("presentation requires a completed frame");
        }
        if destination.format() != self.target.color_format()
            || !destination
                .usage()
                .contains(wgpu::TextureUsages::RENDER_ATTACHMENT)
        {
            return invalid_copy("presentation texture does not match the configured surface");
        }
        let blit = self
            .surface_blit
            .get_or_insert_with(|| SurfaceBlit::new(&self.target, self.frame_target.view()));
        blit.submit(&self.target, destination);
        self.submitted_command_buffer_count += 1;
        Ok(RealWgpuFrameCopyReport {
            extent: self.frame_target.extent(),
            color_format: destination.format(),
            submitted_command_buffer_count: self.submitted_command_buffer_count,
        })
    }

    pub fn present_frame_to_surface(
        &mut self,
        surface: &wgpu::Surface<'_>,
    ) -> Result<RealWgpuSurfacePresentReport, WgpuNativeRenderRuntimeError> {
        self.present_frame_to_surface_with(surface, || {})
    }

    pub fn present_frame_to_surface_with(
        &mut self,
        surface: &wgpu::Surface<'_>,
        before_present: impl FnOnce(),
    ) -> Result<RealWgpuSurfacePresentReport, WgpuNativeRenderRuntimeError> {
        let (texture, status) = match surface.get_current_texture() {
            wgpu::CurrentSurfaceTexture::Success(texture) => {
                (texture, RealWgpuSurfacePresentStatus::Presented)
            }
            wgpu::CurrentSurfaceTexture::Suboptimal(texture) => {
                (texture, RealWgpuSurfacePresentStatus::Suboptimal)
            }
            wgpu::CurrentSurfaceTexture::Timeout => {
                return invalid_copy("cannot present frame because surface acquisition timed out")
            }
            wgpu::CurrentSurfaceTexture::Occluded => {
                return invalid_copy("cannot present frame because surface is occluded")
            }
            wgpu::CurrentSurfaceTexture::Outdated => {
                return invalid_copy(
                    "cannot present frame because surface configuration is outdated",
                )
            }
            wgpu::CurrentSurfaceTexture::Lost => {
                return invalid_copy("cannot present frame because surface was lost")
            }
            wgpu::CurrentSurfaceTexture::Validation => {
                return invalid_copy(
                    "cannot present frame because surface acquisition failed validation",
                )
            }
        };
        let copy = self.present_texture(texture, before_present)?;
        Ok(RealWgpuSurfacePresentReport { copy, status })
    }
}

fn invalid_copy<T>(message: impl Into<String>) -> Result<T, WgpuNativeRenderRuntimeError> {
    Err(WgpuNativeRenderRuntimeError::new(
        WgpuNativeRenderRuntimeErrorKind::InvalidOperationOrder,
        message,
    ))
}

#[cfg(all(test, feature = "real-wgpu-native"))]
mod tests;
