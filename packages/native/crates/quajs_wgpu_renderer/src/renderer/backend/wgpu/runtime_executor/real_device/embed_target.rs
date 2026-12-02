use std::collections::{BTreeMap, BTreeSet, HashSet};

use wgpu::util::DeviceExt;

use super::texture::RealWgpuDecodedTextureMetadata;
use super::{RealWgpuNativeRenderRuntimeDevice, RealWgpuNativeRenderRuntimeTarget};
use crate::render_graph::{EmbedAlphaMode, EmbedSurfaceDescriptor, RenderGraph};
use crate::renderer::backend::wgpu::runtime_executor::{
    WgpuNativeRenderRuntimeError, WgpuNativeRenderRuntimeErrorKind,
    WgpuNativeRenderRuntimeTexturePackageMemory,
};

#[derive(Clone, Debug)]
pub struct ExternalEmbedTexture {
    pub texture: wgpu::Texture,
    pub view: Option<wgpu::TextureView>,
    pub sampler: Option<wgpu::Sampler>,
    pub width: u32,
    pub height: u32,
    pub uv_transform: [f32; 4],
    pub alpha_mode: EmbedAlphaMode,
    pub flip_y: bool,
}

impl ExternalEmbedTexture {
    pub fn new(texture: wgpu::Texture, width: u32, height: u32) -> Self {
        Self {
            texture,
            view: None,
            sampler: None,
            width,
            height,
            uv_transform: super::texture::sampler::IDENTITY_UV,
            alpha_mode: EmbedAlphaMode::Premultiplied,
            flip_y: false,
        }
    }

    pub fn with_view(mut self, view: wgpu::TextureView) -> Self {
        self.view = Some(view);
        self
    }

    pub fn with_sampler(mut self, sampler: wgpu::Sampler) -> Self {
        self.sampler = Some(sampler);
        self
    }

    pub fn with_uv_transform(mut self, uv_transform: [f32; 4]) -> Self {
        self.uv_transform = uv_transform;
        self
    }

    pub fn with_alpha_mode(mut self, alpha_mode: EmbedAlphaMode) -> Self {
        self.alpha_mode = alpha_mode;
        self
    }

    pub fn with_flip_y(mut self, flip_y: bool) -> Self {
        self.flip_y = flip_y;
        self
    }
}

#[derive(Clone, Debug)]
pub enum NativeEmbedSurfaceMode {
    ManagedRenderTarget {
        content_key: Option<String>,
        needs_depth_stencil: bool,
        alpha_mode: EmbedAlphaMode,
    },
    ExternalTexture {
        content_key: Option<String>,
        texture: ExternalEmbedTexture,
    },
    BoundContent(String),
    Unbound,
}

impl NativeEmbedSurfaceMode {
    pub fn managed(needs_depth_stencil: bool) -> Self {
        Self::ManagedRenderTarget {
            content_key: None,
            needs_depth_stencil,
            alpha_mode: EmbedAlphaMode::Premultiplied,
        }
    }

    pub fn managed_shared(content_key: impl Into<String>, needs_depth_stencil: bool) -> Self {
        Self::ManagedRenderTarget {
            content_key: Some(content_key.into()),
            needs_depth_stencil,
            alpha_mode: EmbedAlphaMode::Premultiplied,
        }
    }

    pub fn external(texture: ExternalEmbedTexture) -> Self {
        Self::ExternalTexture {
            content_key: None,
            texture,
        }
    }

    pub fn external_shared(content_key: impl Into<String>, texture: ExternalEmbedTexture) -> Self {
        Self::ExternalTexture {
            content_key: Some(content_key.into()),
            texture,
        }
    }

    pub fn bound(content_key: impl Into<String>) -> Self {
        Self::BoundContent(content_key.into())
    }
}

impl Default for NativeEmbedSurfaceMode {
    fn default() -> Self {
        Self::managed(false)
    }
}

pub struct EmbedSurfaceRenderContext<'a> {
    pub device: &'a wgpu::Device,
    pub queue: &'a wgpu::Queue,
    pub texture: &'a wgpu::Texture,
    pub color_view: &'a wgpu::TextureView,
    pub depth_stencil_view: Option<&'a wgpu::TextureView>,
    pub color_format: wgpu::TextureFormat,
    pub width: u32,
    pub height: u32,
    pub recreated: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct RealWgpuEmbedSurfaceSyncReport {
    pub rendered_count: usize,
    pub bound_external_count: usize,
    pub recreated_resource_ids: Vec<String>,
    pub released_resource_ids: Vec<String>,
}

pub trait NativeEmbedRenderProvider {
    fn surface_mode(&mut self, surface: &EmbedSurfaceDescriptor) -> NativeEmbedSurfaceMode {
        NativeEmbedSurfaceMode::managed(self.needs_depth_stencil(surface))
    }

    fn needs_depth_stencil(&self, _surface: &EmbedSurfaceDescriptor) -> bool {
        false
    }

    fn render_embed_surface(
        &mut self,
        _surface: &EmbedSurfaceDescriptor,
        _target: EmbedSurfaceRenderContext<'_>,
    ) -> Result<(), String> {
        Ok(())
    }
}

#[derive(Clone, Debug)]
struct RealRuntimeEmbedDepthStencil {
    _texture: wgpu::Texture,
    view: wgpu::TextureView,
}

#[derive(Clone, Debug)]
pub(in crate::renderer::backend::wgpu::runtime_executor::real_device) struct RealRuntimeEmbedContent
{
    pub texture: wgpu::Texture,
    pub view: wgpu::TextureView,
    pub sampler: wgpu::Sampler,
    pub bind_group: wgpu::BindGroup,
    pub width: u32,
    pub height: u32,
    pub uv_transform: [f32; 4],
    pub alpha_mode: EmbedAlphaMode,
    pub flip_y: bool,
    pub byte_len: usize,
    pub owner_package_id: Option<String>,
    pub required_package_ids: BTreeSet<String>,
    is_external: bool,
    has_custom_external_view: bool,
    persistent: bool,
    depth_stencil: Option<RealRuntimeEmbedDepthStencil>,
}

#[derive(Clone, Debug, Default)]
pub(in crate::renderer::backend::wgpu::runtime_executor::real_device) struct RealRuntimeEmbedRegistry
{
    contents: BTreeMap<String, RealRuntimeEmbedContent>,
    slot_bindings: BTreeMap<String, String>,
    provider_slot_bindings: BTreeMap<String, String>,
    geometry_revision: u64,
}

impl RealRuntimeEmbedRegistry {
    pub fn geometry_revision(&self) -> u64 {
        self.geometry_revision
    }

    pub fn content_count(&self) -> usize {
        self.contents.len()
    }

    pub fn resident_byte_len(&self) -> usize {
        self.contents.values().map(|c| c.byte_len).sum()
    }

    pub fn collect_dimensions(&self, dimensions: &mut BTreeMap<String, (u32, u32)>) {
        for (content_key, content) in &self.contents {
            let dims = (content.width, content.height);
            dimensions.insert(content_key.clone(), dims);
            if !content_key.starts_with("embed:") {
                dimensions.insert(format!("embed:id:{content_key}"), dims);
                dimensions.insert(format!("embed:src:{content_key}"), dims);
            }
        }
        for (slot_key, content_key) in self
            .provider_slot_bindings
            .iter()
            .chain(self.slot_bindings.iter())
        {
            if let Some(content) = self.resolve_content(content_key) {
                dimensions.insert(slot_key.clone(), (content.width, content.height));
            }
        }
    }

    pub fn accumulate_package_memory(
        &self,
        memory_by_package: &mut BTreeMap<String, WgpuNativeRenderRuntimeTexturePackageMemory>,
    ) {
        for content in self.contents.values() {
            if let Some(package_id) = &content.owner_package_id {
                memory_by_package
                    .entry(package_id.clone())
                    .or_default()
                    .add_owned(content.byte_len);
            }
            for package_id in &content.required_package_ids {
                memory_by_package
                    .entry(package_id.clone())
                    .or_default()
                    .add_dependent(content.byte_len);
            }
        }
    }

    pub fn resolve_for_draw(&self, resource_ids: &[String]) -> Option<&RealRuntimeEmbedContent> {
        for candidate in resource_ids {
            if let Some(target_key) = self
                .slot_bindings
                .get(candidate)
                .or_else(|| self.provider_slot_bindings.get(candidate))
            {
                if let Some(content) = self.resolve_content(target_key) {
                    return Some(content);
                }
            }
            if let Some(content) = self.resolve_content(candidate) {
                return Some(content);
            }
        }
        None
    }

    fn resolve_content(&self, key: &str) -> Option<&RealRuntimeEmbedContent> {
        self.contents.get(key).or_else(|| {
            key.strip_prefix("embed:src:")
                .or_else(|| key.strip_prefix("embed:id:"))
                .and_then(|raw| self.contents.get(raw))
        })
    }

    fn bump_geometry_revision(&mut self) {
        self.geometry_revision = self.geometry_revision.saturating_add(1);
    }

    fn normalize_slot_key(slot_or_id: &str) -> String {
        let trimmed = slot_or_id.trim();
        if trimmed.starts_with("embed:slot:") {
            trimmed.to_string()
        } else {
            format!("embed:slot:{trimmed}")
        }
    }
}

fn alpha_mode_code(mode: EmbedAlphaMode) -> f32 {
    match mode {
        EmbedAlphaMode::Premultiplied => 0.0,
        EmbedAlphaMode::Straight => 1.0,
        EmbedAlphaMode::Opaque => 2.0,
    }
}

fn create_embed_surface_bind_group(
    target: &RealWgpuNativeRenderRuntimeTarget,
    layout: &wgpu::BindGroupLayout,
    label: &str,
    sampler: &wgpu::Sampler,
    view: &wgpu::TextureView,
    uv_transform: [f32; 4],
    alpha_mode: EmbedAlphaMode,
    flip_y: bool,
) -> wgpu::BindGroup {
    let custom_uniform;
    let uniform = if uv_transform == super::texture::sampler::IDENTITY_UV
        && alpha_mode == EmbedAlphaMode::Premultiplied
        && !flip_y
    {
        &target.default_embed_uniform
    } else {
        let data = [
            uv_transform[0],
            uv_transform[1],
            uv_transform[2],
            uv_transform[3],
            alpha_mode_code(alpha_mode),
            if flip_y { 1.0 } else { 0.0 },
            0.0,
            0.0,
        ];
        let bytes = data.map(f32::to_le_bytes);
        custom_uniform = target
            .device()
            .create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("qua-native::embed-surface-uniform"),
                contents: bytes.as_flattened(),
                usage: wgpu::BufferUsages::UNIFORM,
            });
        &custom_uniform
    };
    let entries = [
        wgpu::BindGroupEntry {
            binding: 0,
            resource: wgpu::BindingResource::Sampler(sampler),
        },
        wgpu::BindGroupEntry {
            binding: 1,
            resource: wgpu::BindingResource::TextureView(view),
        },
        wgpu::BindGroupEntry {
            binding: 2,
            resource: uniform.as_entire_binding(),
        },
    ];
    target
        .device()
        .create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some(label),
            layout,
            entries: &entries,
        })
}

impl RealWgpuNativeRenderRuntimeDevice {
    pub fn embed_geometry_revision(&self) -> u64 {
        self.embed_registry.geometry_revision()
    }

    pub fn embed_content_count(&self) -> usize {
        self.embed_registry.content_count()
    }

    pub fn bind_embed_slot(
        &mut self,
        slot_or_id: impl AsRef<str>,
        content_key: impl Into<String>,
    ) -> bool {
        let slot_key = RealRuntimeEmbedRegistry::normalize_slot_key(slot_or_id.as_ref());
        let content_key = content_key.into();
        let prev_dims = self
            .embed_registry
            .slot_bindings
            .get(&slot_key)
            .and_then(|k| self.embed_registry.resolve_content(k))
            .map(|c| (c.width, c.height));
        let next_dims = self
            .embed_registry
            .resolve_content(&content_key)
            .map(|c| (c.width, c.height));
        let changed = self.embed_registry.slot_bindings.get(&slot_key) != Some(&content_key);
        self.embed_registry
            .slot_bindings
            .insert(slot_key, content_key);
        if changed && prev_dims != next_dims {
            self.embed_registry.bump_geometry_revision();
        }
        changed
    }

    pub fn unbind_embed_slot(&mut self, slot_or_id: impl AsRef<str>) -> bool {
        let slot_key = RealRuntimeEmbedRegistry::normalize_slot_key(slot_or_id.as_ref());
        let had_dims = self
            .embed_registry
            .slot_bindings
            .get(&slot_key)
            .and_then(|k| self.embed_registry.resolve_content(k))
            .is_some();
        let removed = self.embed_registry.slot_bindings.remove(&slot_key).is_some();
        if removed && had_dims {
            self.embed_registry.bump_geometry_revision();
        }
        removed
    }

    pub fn embed_slot_binding(&self, slot_or_id: impl AsRef<str>) -> Option<&str> {
        let slot_key = RealRuntimeEmbedRegistry::normalize_slot_key(slot_or_id.as_ref());
        self.embed_registry
            .slot_bindings
            .get(&slot_key)
            .map(String::as_str)
    }

    pub fn unregister_embed_content(&mut self, content_key: &str) -> bool {
        let removed = self.embed_registry.contents.remove(content_key).is_some();
        if removed {
            self.embed_registry.bump_geometry_revision();
        }
        removed
    }

    pub fn register_embed_external_texture(
        &mut self,
        content_key: impl Into<String>,
        external: ExternalEmbedTexture,
        metadata: RealWgpuDecodedTextureMetadata,
    ) -> Result<bool, WgpuNativeRenderRuntimeError> {
        self.upsert_external_embed_content(content_key.into(), external, metadata, true)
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
        self.upsert_managed_embed_content(
            content_key.into(),
            pixel_width,
            pixel_height,
            needs_depth_stencil,
            alpha_mode,
            metadata,
            true,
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
        let entry = self
            .embed_registry
            .resolve_content(content_key)
            .ok_or_else(|| {
                WgpuNativeRenderRuntimeError::new(
                    WgpuNativeRenderRuntimeErrorKind::InvalidOperationOrder,
                    format!("missing registered embed render target '{content_key}'"),
                )
            })?;
        let context = EmbedSurfaceRenderContext {
            device: self.target.device(),
            queue: self.target.queue(),
            texture: &entry.texture,
            color_view: &entry.view,
            depth_stencil_view: entry.depth_stencil.as_ref().map(|ds| &ds.view),
            color_format: wgpu::TextureFormat::Rgba8Unorm,
            width: entry.width,
            height: entry.height,
            recreated: false,
        };
        render(context).map_err(|reason| {
            WgpuNativeRenderRuntimeError::new(
                WgpuNativeRenderRuntimeErrorKind::InvalidOperationOrder,
                format!("embed target '{content_key}' render failed: {reason}"),
            )
        })
    }

    pub fn release_embed_contents_for_package(&mut self, package_id: &str) -> usize {
        let ids: Vec<String> = self
            .embed_registry
            .contents
            .iter()
            .filter(|(_, content)| {
                content.owner_package_id.as_deref() == Some(package_id)
                    || content.required_package_ids.contains(package_id)
            })
            .map(|(key, _)| key.clone())
            .collect();
        for id in &ids {
            self.embed_registry.contents.remove(id);
        }
        if !ids.is_empty() {
            self.embed_registry.bump_geometry_revision();
        }
        ids.len()
    }

    fn upsert_managed_embed_content(
        &mut self,
        content_key: String,
        pixel_width: u32,
        pixel_height: u32,
        needs_depth_stencil: bool,
        alpha_mode: EmbedAlphaMode,
        metadata: RealWgpuDecodedTextureMetadata,
        persistent: bool,
    ) -> Result<bool, WgpuNativeRenderRuntimeError> {
        if pixel_width == 0 || pixel_height == 0 {
            return Err(WgpuNativeRenderRuntimeError::new(
                WgpuNativeRenderRuntimeErrorKind::InvalidOperationOrder,
                format!("embed render target '{content_key}' must have positive dimensions"),
            ));
        }
        let max_dim = self.target.device().limits().max_texture_dimension_2d;
        if pixel_width.max(pixel_height) > max_dim {
            return Err(WgpuNativeRenderRuntimeError::new(
                WgpuNativeRenderRuntimeErrorKind::InvalidOperationOrder,
                format!(
                    "embed render target '{content_key}' ({pixel_width}x{pixel_height}) exceeds max texture dimension {max_dim}"
                ),
            ));
        }

        if let Some(existing) = self.embed_registry.contents.get_mut(&content_key) {
            if !existing.is_external
                && existing.width == pixel_width
                && existing.height == pixel_height
                && existing.depth_stencil.is_some() == needs_depth_stencil
                && existing.alpha_mode == alpha_mode
            {
                existing.owner_package_id = metadata.owner_package_id;
                existing.required_package_ids = metadata.required_package_ids;
                if persistent {
                    existing.persistent = true;
                }
                return Ok(false);
            }
        }

        let prev_dims = self
            .embed_registry
            .contents
            .get(&content_key)
            .map(|c| (c.width, c.height));
        let extent = wgpu::Extent3d {
            width: pixel_width,
            height: pixel_height,
            depth_or_array_layers: 1,
        };
        let label = format!("embed-target::{content_key}");
        let texture = self.target.device().create_texture(&wgpu::TextureDescriptor {
            label: Some(&label),
            size: extent,
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8Unorm,
            usage: wgpu::TextureUsages::TEXTURE_BINDING
                | wgpu::TextureUsages::RENDER_ATTACHMENT
                | wgpu::TextureUsages::COPY_SRC
                | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        });
        let view = texture.create_view(&wgpu::TextureViewDescriptor::default());
        let sampler = self.target.scene_sampler.clone();
        let bind_group = create_embed_surface_bind_group(
            &self.target,
            &self.embed_bind_group_layout,
            &format!("embed-bind-group::{content_key}"),
            &sampler,
            &view,
            super::texture::sampler::IDENTITY_UV,
            alpha_mode,
            false,
        );
        let depth_stencil = needs_depth_stencil.then(|| {
            let ds_label = format!("embed-depth-stencil::{content_key}");
            let ds_texture = self.target.device().create_texture(&wgpu::TextureDescriptor {
                label: Some(&ds_label),
                size: extent,
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Depth24PlusStencil8,
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
                view_formats: &[],
            });
            let ds_view = ds_texture.create_view(&wgpu::TextureViewDescriptor::default());
            RealRuntimeEmbedDepthStencil {
                _texture: ds_texture,
                view: ds_view,
            }
        });
        let pixel_bytes = (pixel_width as usize)
            .saturating_mul(pixel_height as usize)
            .saturating_mul(4);
        let byte_len = pixel_bytes.saturating_mul(if needs_depth_stencil { 2 } else { 1 });

        self.embed_registry.contents.insert(
            content_key,
            RealRuntimeEmbedContent {
                texture,
                view,
                sampler,
                bind_group,
                width: pixel_width,
                height: pixel_height,
                uv_transform: super::texture::sampler::IDENTITY_UV,
                alpha_mode,
                flip_y: false,
                byte_len,
                owner_package_id: metadata.owner_package_id,
                required_package_ids: metadata.required_package_ids,
                is_external: false,
                has_custom_external_view: false,
                persistent,
                depth_stencil,
            },
        );
        if prev_dims != Some((pixel_width, pixel_height)) {
            self.embed_registry.bump_geometry_revision();
        }
        Ok(true)
    }

    fn upsert_external_embed_content(
        &mut self,
        content_key: String,
        external: ExternalEmbedTexture,
        metadata: RealWgpuDecodedTextureMetadata,
        persistent: bool,
    ) -> Result<bool, WgpuNativeRenderRuntimeError> {
        if external.width == 0 || external.height == 0 {
            return Err(WgpuNativeRenderRuntimeError::new(
                WgpuNativeRenderRuntimeErrorKind::InvalidOperationOrder,
                format!("external embed texture '{content_key}' must have positive dimensions"),
            ));
        }
        if !external.uv_transform.into_iter().all(f32::is_finite) {
            return Err(WgpuNativeRenderRuntimeError::new(
                WgpuNativeRenderRuntimeErrorKind::InvalidOperationOrder,
                format!("external embed texture '{content_key}' uv_transform must be finite"),
            ));
        }
        if !external
            .texture
            .usage()
            .contains(wgpu::TextureUsages::TEXTURE_BINDING)
        {
            return Err(WgpuNativeRenderRuntimeError::new(
                WgpuNativeRenderRuntimeErrorKind::InvalidOperationOrder,
                format!(
                    "external embed texture '{content_key}' must include TextureUsages::TEXTURE_BINDING"
                ),
            ));
        }

        let resolved_sampler = external
            .sampler
            .as_ref()
            .unwrap_or(&self.target.scene_sampler);

        if let Some(existing) = self.embed_registry.contents.get_mut(&content_key) {
            let matching_view = match (&external.view, existing.has_custom_external_view) {
                (Some(view), true) => existing.view == *view,
                (None, false) => true,
                _ => false,
            };
            if existing.is_external
                && existing.texture == external.texture
                && matching_view
                && existing.sampler == *resolved_sampler
                && existing.width == external.width
                && existing.height == external.height
                && existing.uv_transform == external.uv_transform
                && existing.alpha_mode == external.alpha_mode
                && existing.flip_y == external.flip_y
            {
                existing.owner_package_id = metadata.owner_package_id;
                existing.required_package_ids = metadata.required_package_ids;
                if persistent {
                    existing.persistent = true;
                }
                return Ok(false);
            }
        }

        let prev_dims = self
            .embed_registry
            .contents
            .get(&content_key)
            .map(|c| (c.width, c.height));
        let width = external.width;
        let height = external.height;
        let has_custom_external_view = external.view.is_some();
        let sampler = resolved_sampler.clone();
        let view = external
            .view
            .unwrap_or_else(|| external.texture.create_view(&wgpu::TextureViewDescriptor::default()));
        let bind_group = create_embed_surface_bind_group(
            &self.target,
            &self.embed_bind_group_layout,
            &format!("embed-external-bind-group::{content_key}"),
            &sampler,
            &view,
            external.uv_transform,
            external.alpha_mode,
            external.flip_y,
        );

        self.embed_registry.contents.insert(
            content_key,
            RealRuntimeEmbedContent {
                texture: external.texture,
                view,
                sampler,
                bind_group,
                width,
                height,
                uv_transform: external.uv_transform,
                alpha_mode: external.alpha_mode,
                flip_y: external.flip_y,
                byte_len: 0,
                owner_package_id: metadata.owner_package_id,
                required_package_ids: metadata.required_package_ids,
                is_external: true,
                has_custom_external_view,
                persistent,
                depth_stencil: None,
            },
        );
        if prev_dims != Some((width, height)) {
            self.embed_registry.bump_geometry_revision();
        }
        Ok(true)
    }

    pub fn render_embed_surfaces(
        &mut self,
        graph: &RenderGraph,
        provider: &mut dyn NativeEmbedRenderProvider,
    ) -> Result<RealWgpuEmbedSurfaceSyncReport, WgpuNativeRenderRuntimeError> {
        let surfaces = graph.embed_surfaces();
        let mut active_auto_keys = HashSet::<String>::new();
        let mut rendered_shared_keys = HashSet::<String>::new();
        let mut next_provider_slots = BTreeMap::<String, String>::new();
        let mut report = RealWgpuEmbedSurfaceSyncReport::default();

        for surface in surfaces {
            let metadata = RealWgpuDecodedTextureMetadata {
                owner_package_id: surface.owner_package_id.clone(),
                required_package_ids: surface.required_package_ids.clone(),
            };
            let default_auto_key = |custom_key: Option<String>| -> String {
                custom_key.unwrap_or_else(|| {
                    if let Some(src) = surface.src.as_deref().filter(|s| !s.is_empty()) {
                        format!("embed:src:{src}")
                    } else {
                        surface.resource_id.as_str().to_string()
                    }
                })
            };
            match provider.surface_mode(surface) {
                NativeEmbedSurfaceMode::ManagedRenderTarget {
                    content_key,
                    needs_depth_stencil,
                    alpha_mode,
                } => {
                    let custom_shared = content_key.is_some();
                    let target_key = default_auto_key(content_key);
                    active_auto_keys.insert(target_key.clone());
                    if custom_shared {
                        next_provider_slots
                            .insert(format!("embed:slot:{}", surface.slot_id), target_key.clone());
                    }
                    let should_render = rendered_shared_keys.insert(target_key.clone());
                    let recreated = self.upsert_managed_embed_content(
                        target_key.clone(),
                        surface.pixel_width.max(1),
                        surface.pixel_height.max(1),
                        needs_depth_stencil,
                        alpha_mode,
                        metadata,
                        false,
                    )?;
                    if recreated {
                        report.recreated_resource_ids.push(target_key.clone());
                    }
                    if should_render {
                        let target_entry = self
                            .embed_registry
                            .contents
                            .get(&target_key)
                            .ok_or_else(|| {
                                WgpuNativeRenderRuntimeError::new(
                                    WgpuNativeRenderRuntimeErrorKind::InvalidOperationOrder,
                                    format!("missing allocated embed target '{target_key}'"),
                                )
                            })?;
                        let context = EmbedSurfaceRenderContext {
                            device: self.target.device(),
                            queue: self.target.queue(),
                            texture: &target_entry.texture,
                            color_view: &target_entry.view,
                            depth_stencil_view: target_entry
                                .depth_stencil
                                .as_ref()
                                .map(|ds| &ds.view),
                            color_format: wgpu::TextureFormat::Rgba8Unorm,
                            width: target_entry.width,
                            height: target_entry.height,
                            recreated,
                        };
                        provider
                            .render_embed_surface(surface, context)
                            .map_err(|reason| {
                                WgpuNativeRenderRuntimeError::new(
                                    WgpuNativeRenderRuntimeErrorKind::InvalidOperationOrder,
                                    format!("embed surface '{target_key}' failed: {reason}"),
                                )
                            })?;
                        report.rendered_count += 1;
                    }
                }
                NativeEmbedSurfaceMode::ExternalTexture {
                    content_key,
                    texture,
                } => {
                    let custom_shared = content_key.is_some();
                    let target_key = default_auto_key(content_key);
                    active_auto_keys.insert(target_key.clone());
                    if custom_shared {
                        next_provider_slots
                            .insert(format!("embed:slot:{}", surface.slot_id), target_key.clone());
                    }
                    let recreated =
                        self.upsert_external_embed_content(target_key.clone(), texture, metadata, false)?;
                    if recreated {
                        report.recreated_resource_ids.push(target_key);
                    }
                    report.bound_external_count += 1;
                }
                NativeEmbedSurfaceMode::BoundContent(content_key) => {
                    active_auto_keys.insert(content_key.clone());
                    next_provider_slots
                        .insert(format!("embed:slot:{}", surface.slot_id), content_key);
                }
                NativeEmbedSurfaceMode::Unbound => {}
            }
        }

        if self.embed_registry.provider_slot_bindings != next_provider_slots {
            self.embed_registry.provider_slot_bindings = next_provider_slots;
            self.embed_registry.bump_geometry_revision();
        }

        let stale_keys: Vec<String> = self
            .embed_registry
            .contents
            .iter()
            .filter(|(key, content)| !content.persistent && !active_auto_keys.contains(*key))
            .map(|(key, _)| key.clone())
            .collect();

        for stale_key in stale_keys {
            self.embed_registry.contents.remove(&stale_key);
            report.released_resource_ids.push(stale_key);
        }
        if !report.released_resource_ids.is_empty() {
            self.embed_registry.bump_geometry_revision();
        }

        Ok(report)
    }
}
