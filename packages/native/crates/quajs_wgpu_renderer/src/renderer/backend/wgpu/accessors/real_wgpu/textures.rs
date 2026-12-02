use super::super::super::{
    EmbedAlphaMode, EmbedSurfaceRenderContext, ExternalEmbedTexture,
    InMemoryWgpuNativeRenderRuntimeExecutor, NativeEmbedRenderProvider,
    RealWgpuDecodedTextureMetadata, RealWgpuDecodedTextureRgba8, RealWgpuEmbedSurfaceSyncReport,
    RealWgpuNativeRenderRuntimeDevice, WgpuNativeRenderBackend, WgpuNativeRenderRuntimeError,
};
use super::super::WgpuNativeRenderDecodedTextureCleanupReport;
#[cfg(feature = "image-decode")]
use crate::renderer::backend::wgpu::ImageUploadBytes;
use crate::renderer::{
    NativeRendererFrameUpdate, NativeRendererHostCleanupRecord, NativeRendererPackageRelease,
};
use crate::resources::{NativeResourceKind, ResourceId};

impl
    WgpuNativeRenderBackend<
        InMemoryWgpuNativeRenderRuntimeExecutor<RealWgpuNativeRenderRuntimeDevice>,
    >
{
    /// Propagate residency changes made by cache maintenance to device-plan reuse.
    pub fn sync_image_cache_bindings(&mut self) {
        let changed = self
            .runtime_executor_mut()
            .device_mut()
            .take_image_cache_changes();
        for id in changed {
            // A pending image can already have a fallback binding. Scope changes
            // and eviction must remove that binding even when no texture was resident.
            self.runtime_executor_mut()
                .device_mut()
                .invalidate_texture_sampler_bind_groups_for_resource(&id);
            self.invalidate_texture_sampler_cache_entries_for_resource(&id);
        }
    }
    pub fn upload_decoded_texture_rgba8(
        &mut self,
        resource_id: impl Into<String>,
        decoded: RealWgpuDecodedTextureRgba8,
    ) -> Result<(), WgpuNativeRenderRuntimeError> {
        self.upload_decoded_texture_rgba8_with_metadata(
            resource_id,
            decoded,
            RealWgpuDecodedTextureMetadata::default(),
        )
    }

    pub fn upload_decoded_texture_rgba8_with_metadata(
        &mut self,
        resource_id: impl Into<String>,
        decoded: RealWgpuDecodedTextureRgba8,
        metadata: RealWgpuDecodedTextureMetadata,
    ) -> Result<(), WgpuNativeRenderRuntimeError> {
        let resource_id = resource_id.into();
        self.runtime_executor_mut()
            .device_mut()
            .upload_decoded_texture_rgba8_with_metadata(resource_id.clone(), decoded, metadata)?;
        self.invalidate_texture_sampler_cache_entries_for_resource(&resource_id);
        Ok(())
    }

    #[cfg(feature = "image-decode")]
    pub fn upload_image_texture_bytes(
        &mut self,
        resource_id: impl Into<String>,
        encoded_image: impl AsRef<[u8]>,
    ) -> Result<(), WgpuNativeRenderRuntimeError> {
        self.upload_image_texture_bytes_with_metadata(
            resource_id,
            encoded_image,
            RealWgpuDecodedTextureMetadata::default(),
        )
    }

    #[cfg(feature = "image-decode")]
    pub fn upload_image_texture_bytes_with_metadata(
        &mut self,
        resource_id: impl Into<String>,
        encoded_image: impl AsRef<[u8]>,
        metadata: RealWgpuDecodedTextureMetadata,
    ) -> Result<(), WgpuNativeRenderRuntimeError> {
        let resource_id = resource_id.into();
        self.runtime_executor_mut()
            .device_mut()
            .upload_image_texture_bytes_with_metadata(
                resource_id.clone(),
                encoded_image,
                metadata,
            )?;
        self.invalidate_texture_sampler_cache_entries_for_resource(&resource_id);
        Ok(())
    }

    #[cfg(feature = "image-decode")]
    pub fn request_image_texture_upload(
        &mut self,
        id: &str,
        bytes: impl ImageUploadBytes,
        metadata: RealWgpuDecodedTextureMetadata,
    ) -> Result<bool, WgpuNativeRenderRuntimeError> {
        let ready = self
            .runtime_executor_mut()
            .device_mut()
            .request_image_texture_upload(id, bytes, metadata)?;
        self.sync_image_cache_bindings();
        if ready {
            self.invalidate_texture_sampler_cache_entries_for_resource(id);
        }
        Ok(ready)
    }

    #[cfg(feature = "image-decode")]
    pub fn poll_image_texture_upload(
        &mut self,
        id: &str,
    ) -> Option<Result<bool, WgpuNativeRenderRuntimeError>> {
        let result = self
            .runtime_executor_mut()
            .device_mut()
            .poll_image_texture_upload(id)?;
        if matches!(result, Ok(true)) {
            self.invalidate_texture_sampler_cache_entries_for_resource(id);
        }
        Some(result)
    }

    pub fn release_decoded_texture(&mut self, resource_id: &str) -> bool {
        let released = self
            .runtime_executor_mut()
            .device_mut()
            .release_decoded_texture(resource_id);
        if released {
            self.invalidate_texture_sampler_cache_entries_for_resource(resource_id);
        }
        released
    }

    pub fn release_decoded_textures_for_package(&mut self, package_id: &str) -> usize {
        let resource_ids = self
            .runtime_executor()
            .device()
            .decoded_texture_resource_ids_for_package(package_id);
        let released = self
            .runtime_executor_mut()
            .device_mut()
            .release_decoded_textures_for_package(package_id)
            .saturating_add(
                self.runtime_executor_mut()
                    .device_mut()
                    .release_embed_contents_for_package(package_id),
            );
        for resource_id in resource_ids {
            self.invalidate_texture_sampler_cache_entries_for_resource(&resource_id);
        }
        released
    }

    pub fn release_decoded_textures_for_host_cleanup(
        &mut self,
        cleanup: &[NativeRendererHostCleanupRecord],
    ) -> WgpuNativeRenderDecodedTextureCleanupReport {
        let mut report = WgpuNativeRenderDecodedTextureCleanupReport::default();
        for record in cleanup {
            if !is_decoded_texture_cleanup_kind(record.kind) {
                report.ignored_resource_ids.push(record.resource_id.clone());
                continue;
            }

            if self.release_decoded_texture(record.resource_id.as_str()) {
                report
                    .released_resource_ids
                    .push(record.resource_id.clone());
            } else {
                report.missing_resource_ids.push(record.resource_id.clone());
            }
        }
        report
    }

    pub fn release_decoded_textures_for_frame_update(
        &mut self,
        update: &NativeRendererFrameUpdate,
    ) -> WgpuNativeRenderDecodedTextureCleanupReport {
        self.release_decoded_textures_for_host_cleanup(&update.host_cleanup)
    }

    pub fn release_decoded_textures_for_package_release(
        &mut self,
        release: &NativeRendererPackageRelease,
    ) -> WgpuNativeRenderDecodedTextureCleanupReport {
        let mut report = self.release_decoded_textures_for_host_cleanup(&release.host_cleanup);
        if release.plan.can_unload() {
            self.release_decoded_textures_for_package_into_report(
                &release.plan.package_id,
                &mut report,
            );
        }
        report
    }

    pub fn decoded_texture_resource_count(&self) -> usize {
        self.runtime_executor()
            .device()
            .decoded_texture_resource_count()
    }

    pub fn embed_content_count(&self) -> usize {
        self.runtime_executor().device().embed_content_count()
    }

    pub fn bind_embed_slot(
        &mut self,
        slot_or_id: impl AsRef<str>,
        content_key: impl Into<String>,
    ) -> bool {
        self.runtime_executor_mut()
            .device_mut()
            .bind_embed_slot(slot_or_id, content_key)
    }

    pub fn unbind_embed_slot(&mut self, slot_or_id: impl AsRef<str>) -> bool {
        self.runtime_executor_mut()
            .device_mut()
            .unbind_embed_slot(slot_or_id)
    }

    pub fn embed_slot_binding(&self, slot_or_id: impl AsRef<str>) -> Option<&str> {
        self.runtime_executor()
            .device()
            .embed_slot_binding(slot_or_id)
    }

    pub fn unregister_embed_content(&mut self, content_key: &str) -> bool {
        self.runtime_executor_mut()
            .device_mut()
            .unregister_embed_content(content_key)
    }

    pub fn register_embed_external_texture(
        &mut self,
        content_key: impl Into<String>,
        external: ExternalEmbedTexture,
        metadata: RealWgpuDecodedTextureMetadata,
    ) -> Result<bool, WgpuNativeRenderRuntimeError> {
        self.runtime_executor_mut()
            .device_mut()
            .register_embed_external_texture(content_key, external, metadata)
    }

    pub fn register_embed_render_target(
        &mut self,
        content_key: impl Into<String>,
        pixel_width: u32,
        pixel_height: u32,
        needs_depth_stencil: bool,
        alpha_mode: EmbedAlphaMode,
        metadata: RealWgpuDecodedTextureMetadata,
    ) -> Result<bool, WgpuNativeRenderRuntimeError> {
        self.runtime_executor_mut()
            .device_mut()
            .register_embed_render_target(
                content_key,
                pixel_width,
                pixel_height,
                needs_depth_stencil,
                alpha_mode,
                metadata,
            )
    }

    pub fn render_to_embed_target<F>(
        &mut self,
        content_key: &str,
        render: F,
    ) -> Result<(), WgpuNativeRenderRuntimeError>
    where
        F: FnOnce(EmbedSurfaceRenderContext<'_>) -> Result<(), String>,
    {
        self.runtime_executor_mut()
            .device_mut()
            .render_to_embed_target(content_key, render)
    }

    pub fn render_embed_surfaces(
        &mut self,
        graph: &crate::render_graph::RenderGraph,
        provider: &mut dyn NativeEmbedRenderProvider,
    ) -> Result<RealWgpuEmbedSurfaceSyncReport, WgpuNativeRenderRuntimeError> {
        self.runtime_executor_mut()
            .device_mut()
            .render_embed_surfaces(graph, provider)
    }

    fn release_decoded_textures_for_package_into_report(
        &mut self,
        package_id: &str,
        report: &mut WgpuNativeRenderDecodedTextureCleanupReport,
    ) {
        let resource_ids = self
            .runtime_executor()
            .device()
            .decoded_texture_resource_ids_for_package(package_id);
        for resource_id in resource_ids {
            if self.release_decoded_texture(&resource_id) {
                report
                    .released_resource_ids
                    .push(ResourceId::from(resource_id));
            } else {
                report
                    .missing_resource_ids
                    .push(ResourceId::from(resource_id));
            }
        }
    }
}

fn is_decoded_texture_cleanup_kind(kind: NativeResourceKind) -> bool {
    matches!(
        kind,
        NativeResourceKind::Texture
            | NativeResourceKind::DecodedImage
            | NativeResourceKind::VideoTextureRing
            | NativeResourceKind::EmbedSurface
    )
}
