use quajs_native_runtime::{NativeHostApi, NativeHostApiResult};

use crate::audio::NullNativeAudioBackend;
use crate::fonts::NullNativeFontBackend;
use crate::input::{
    native_renderer_intent_from_hit, KeyModifiers, NativeKeyInput, NativePointerEvent,
    NativePointerEventResolution, PointerIntentResolution, RendererIntentHit,
};
use crate::projection::ui::pose::has_text_runs;
use crate::projection::view::ViewProjection;
use crate::renderer::metrics::NativeRendererMetrics;
use crate::resources::{
    plan_texture_upload_sync, NativeResourceLedger, NativeResourceRecord,
    NativeTextureUploadSyncPlan, PackageUnloadPlan, ResourceBudget, ResourceBudgetViolation,
};
use crate::stage_layout::{ResolvedStageLayout, StageClientPoint, StageClientRectOrigin};
use crate::video::NullNativeVideoBackend;

use super::super::backend::{
    BackendFonts, NativeRenderBackend, NativeRenderBackendError, NativeRenderBackendResult,
};
use super::super::resource_update::{
    NativeRendererFrameUpdate, NativeRendererHostCleanupRecord, NativeRendererPackageRelease,
};
use super::super::state::{NativeRendererState, NativeWheelResolution};
use super::{NativeRenderer, NativeRendererFrameResult, NativeRendererPointerEventDispatch};

impl<B> NativeRenderer<B, ()>
where
    B: NativeRenderBackend,
{
    pub fn new(backend: B) -> Self {
        Self {
            state: NativeRendererState::new(),
            backend,
            audio_backend: None,
            video_backend: None,
            font_backend: None,
        }
    }

    pub fn with_state(state: NativeRendererState, backend: B) -> Self {
        Self {
            state,
            backend,
            audio_backend: None,
            video_backend: None,
            font_backend: None,
        }
    }

    pub fn with_null_audio_backend(backend: B) -> NativeRenderer<B, NullNativeAudioBackend> {
        NativeRenderer::<B, NullNativeAudioBackend>::with_audio_backend(
            backend,
            NullNativeAudioBackend::new(),
        )
    }

    pub fn with_null_media_backend(
        backend: B,
    ) -> NativeRenderer<B, NullNativeAudioBackend, NullNativeVideoBackend> {
        NativeRenderer::<B, NullNativeAudioBackend, NullNativeVideoBackend>::with_audio_video_backend(
            backend,
            NullNativeAudioBackend::new(),
            NullNativeVideoBackend::new(),
        )
    }

    pub fn with_null_renderer_backends(
        backend: B,
    ) -> NativeRenderer<B, NullNativeAudioBackend, NullNativeVideoBackend, NullNativeFontBackend>
    {
        NativeRenderer::<
            B,
            NullNativeAudioBackend,
            NullNativeVideoBackend,
            NullNativeFontBackend,
        >::with_audio_video_font_backend(
            backend,
            NullNativeAudioBackend::new(),
            NullNativeVideoBackend::new(),
            NullNativeFontBackend::new(),
        )
    }

    pub fn into_parts(self) -> (NativeRendererState, B) {
        (self.state, self.backend)
    }
}

impl<B, A> NativeRenderer<B, A, ()>
where
    B: NativeRenderBackend,
{
    pub fn with_audio_backend(backend: B, audio_backend: A) -> Self {
        Self {
            state: NativeRendererState::new(),
            backend,
            audio_backend: Some(audio_backend),
            video_backend: None,
            font_backend: None,
        }
    }

    pub fn with_state_and_audio_backend(
        state: NativeRendererState,
        backend: B,
        audio_backend: A,
    ) -> Self {
        Self {
            state,
            backend,
            audio_backend: Some(audio_backend),
            video_backend: None,
            font_backend: None,
        }
    }
}

impl<B, V> NativeRenderer<B, (), V>
where
    B: NativeRenderBackend,
{
    pub fn with_video_backend(backend: B, video_backend: V) -> Self {
        Self {
            state: NativeRendererState::new(),
            backend,
            audio_backend: None,
            video_backend: Some(video_backend),
            font_backend: None,
        }
    }
}

impl<B, F> NativeRenderer<B, (), (), F>
where
    B: NativeRenderBackend,
{
    pub fn with_font_backend(backend: B, font_backend: F) -> Self {
        Self {
            state: NativeRendererState::new(),
            backend,
            audio_backend: None,
            video_backend: None,
            font_backend: Some(font_backend),
        }
    }
}

impl<B, A, F> NativeRenderer<B, A, (), F>
where
    B: NativeRenderBackend,
{
    pub fn with_audio_font_backend(backend: B, audio_backend: A, font_backend: F) -> Self {
        Self {
            state: NativeRendererState::new(),
            backend,
            audio_backend: Some(audio_backend),
            video_backend: None,
            font_backend: Some(font_backend),
        }
    }
}

impl<B, A, V> NativeRenderer<B, A, V, ()>
where
    B: NativeRenderBackend,
{
    pub fn with_audio_video_backend(backend: B, audio_backend: A, video_backend: V) -> Self {
        Self::with_state_audio_video_backend(
            NativeRendererState::new(),
            backend,
            audio_backend,
            video_backend,
        )
    }

    pub fn with_state_audio_video_backend(
        state: NativeRendererState,
        backend: B,
        audio_backend: A,
        video_backend: V,
    ) -> Self {
        Self {
            state,
            backend,
            audio_backend: Some(audio_backend),
            video_backend: Some(video_backend),
            font_backend: None,
        }
    }
}

impl<B, A, V, F> NativeRenderer<B, A, V, F>
where
    B: NativeRenderBackend,
{
    pub fn with_audio_video_font_backend(
        backend: B,
        audio_backend: A,
        video_backend: V,
        font_backend: F,
    ) -> Self {
        Self::with_state_audio_video_font_backend(
            NativeRendererState::new(),
            backend,
            audio_backend,
            video_backend,
            font_backend,
        )
    }

    pub fn with_state_audio_video_font_backend(
        state: NativeRendererState,
        backend: B,
        audio_backend: A,
        video_backend: V,
        font_backend: F,
    ) -> Self {
        Self {
            state,
            backend,
            audio_backend: Some(audio_backend),
            video_backend: Some(video_backend),
            font_backend: Some(font_backend),
        }
    }

    pub fn state(&self) -> &NativeRendererState {
        &self.state
    }

    pub fn state_mut(&mut self) -> &mut NativeRendererState {
        &mut self.state
    }

    pub fn backend(&self) -> &B {
        &self.backend
    }

    pub fn backend_mut(&mut self) -> &mut B {
        &mut self.backend
    }

    pub fn replace_backend(&mut self, backend: B) -> B {
        std::mem::replace(&mut self.backend, backend)
    }

    pub fn audio_backend(&self) -> Option<&A> {
        self.audio_backend.as_ref()
    }

    pub fn audio_backend_mut(&mut self) -> Option<&mut A> {
        self.audio_backend.as_mut()
    }

    pub fn video_backend(&self) -> Option<&V> {
        self.video_backend.as_ref()
    }

    pub fn video_backend_mut(&mut self) -> Option<&mut V> {
        self.video_backend.as_mut()
    }

    pub fn font_backend(&self) -> Option<&F> {
        self.font_backend.as_ref()
    }

    pub fn font_backend_mut(&mut self) -> Option<&mut F> {
        self.font_backend.as_mut()
    }

    pub fn resources(&self) -> &NativeResourceLedger {
        self.state.resources()
    }

    pub fn metrics(&self) -> NativeRendererMetrics {
        self.state.metrics()
    }

    pub fn check_resource_budget(&self, budget: &ResourceBudget) -> Vec<ResourceBudgetViolation> {
        self.state.check_resource_budget(budget)
    }

    pub fn plan_package_unload(&self, package_id: &str) -> PackageUnloadPlan {
        self.state.plan_package_unload(package_id)
    }

    pub fn release_package_resources(&mut self, package_id: &str) -> NativeRendererPackageRelease {
        self.state.release_package_resources(package_id)
    }

    pub fn prepare_frame(
        &mut self,
        layout: ResolvedStageLayout,
        view: &ViewProjection,
    ) -> NativeRendererFrameUpdate {
        let fonts = BackendFonts {
            backend: &self.backend,
            physical_scale: layout.physical_scale,
        };
        self.state
            .prepare_frame_with_measurement(layout, view, &fonts)
    }

    /// Rebuild layout after font upload using the caller's current borrowed projection.
    /// Does not re-plan audio, fonts, or engine lifecycle; hit tests use this same graph.
    pub fn reflow_text(&mut self, view: &ViewProjection) -> bool {
        let dialogue = view.dialogue.as_ref();
        if !dialogue.is_some_and(|dialogue| dialogue.visible)
            && !view.ui.as_ref().is_some_and(has_text_runs)
        {
            return false;
        }
        self.rebuild_current_frame(view)
    }

    /// Bind newly decoded video textures before presenting a retained view.
    pub fn reflow_after_uploads(&mut self, view: &ViewProjection) -> bool {
        if self.state.video_frame_bindings_changed() {
            return self.rebuild_current_frame(view);
        }
        self.reflow_text(view)
    }

    fn rebuild_current_frame(&mut self, view: &ViewProjection) -> bool {
        let Some(frame) = self.state.frame() else {
            return false;
        };
        let fonts = BackendFonts {
            backend: &self.backend,
            physical_scale: frame.graph.layout.physical_scale,
        };
        self.state.reflow_frame(view, &fonts)
    }

    pub fn render_frame(&mut self) -> NativeRenderBackendResult {
        self.state.submit_latest_frame(&mut self.backend)
    }

    pub fn prepare_and_render(
        &mut self,
        layout: ResolvedStageLayout,
        view: &ViewProjection,
    ) -> Result<NativeRendererFrameResult, NativeRenderBackendError> {
        let update = self.prepare_frame(layout, view);
        let submission = self.render_frame()?;
        let texture_upload_sync = self.texture_upload_sync_for_update(&update);

        Ok(NativeRendererFrameResult {
            update,
            submission,
            texture_upload_sync,
        })
    }
}

#[cfg(feature = "real-wgpu")]
impl<A, V, F>
    NativeRenderer<
        super::super::backend::WgpuNativeRenderBackend<
            super::super::backend::InMemoryWgpuNativeRenderRuntimeExecutor<
                super::super::backend::RealWgpuNativeRenderRuntimeDevice,
            >,
        >,
        A,
        V,
        F,
    >
{
    pub fn bind_embed_slot(
        &mut self,
        slot_or_id: impl AsRef<str>,
        content_key: impl Into<String>,
    ) -> bool {
        self.backend.bind_embed_slot(slot_or_id, content_key)
    }

    pub fn unbind_embed_slot(&mut self, slot_or_id: impl AsRef<str>) -> bool {
        self.backend.unbind_embed_slot(slot_or_id)
    }

    pub fn unregister_embed_content(&mut self, content_key: &str) -> bool {
        self.backend.unregister_embed_content(content_key)
    }

    pub fn register_embed_external_texture(
        &mut self,
        content_key: impl Into<String>,
        external: super::super::backend::ExternalEmbedTexture,
    ) -> Result<bool, NativeRenderBackendError> {
        self.backend
            .register_embed_external_texture(content_key, external, Default::default())
            .map_err(|error| NativeRenderBackendError::backend_rejected(error.to_string()))
    }

    pub fn register_embed_render_target(
        &mut self,
        content_key: impl Into<String>,
        pixel_width: u32,
        pixel_height: u32,
        needs_depth_stencil: bool,
        alpha_mode: crate::render_graph::EmbedAlphaMode,
    ) -> Result<bool, NativeRenderBackendError> {
        self.backend
            .register_embed_render_target(
                content_key,
                pixel_width,
                pixel_height,
                needs_depth_stencil,
                alpha_mode,
                Default::default(),
            )
            .map_err(|error| NativeRenderBackendError::backend_rejected(error.to_string()))
    }

    pub fn render_to_embed_target<R>(
        &mut self,
        content_key: &str,
        render: R,
    ) -> Result<(), NativeRenderBackendError>
    where
        R: FnOnce(super::super::backend::EmbedSurfaceRenderContext<'_>) -> Result<(), String>,
    {
        self.backend
            .render_to_embed_target(content_key, render)
            .map_err(|error| NativeRenderBackendError::backend_rejected(error.to_string()))
    }

    pub fn render_embed_surfaces(
        &mut self,
        provider: &mut dyn super::super::backend::NativeEmbedRenderProvider,
    ) -> Result<super::super::backend::RealWgpuEmbedSurfaceSyncReport, NativeRenderBackendError>
    {
        let Some(frame) = self.state.frame() else {
            return Err(NativeRenderBackendError::no_prepared_frame());
        };
        let graph = frame.graph.clone();
        self.backend
            .render_embed_surfaces(&graph, provider)
            .map_err(|error| NativeRenderBackendError::backend_rejected(error.to_string()))
    }

    pub fn prepare_and_render_with_embed_provider(
        &mut self,
        layout: ResolvedStageLayout,
        view: &ViewProjection,
        provider: &mut dyn super::super::backend::NativeEmbedRenderProvider,
    ) -> Result<NativeRendererFrameResult, NativeRenderBackendError> {
        let update = self.prepare_frame(layout, view);
        self.render_embed_surfaces(provider)?;
        let submission = self.render_frame()?;
        let texture_upload_sync = self.texture_upload_sync_for_update(&update);

        Ok(NativeRendererFrameResult {
            update,
            submission,
            texture_upload_sync,
        })
    }
}

impl<B, A, V, F> NativeRenderer<B, A, V, F>
where
    B: NativeRenderBackend,
{
    pub fn texture_upload_sync_for_update(
        &self,
        update: &NativeRendererFrameUpdate,
    ) -> NativeTextureUploadSyncPlan {
        plan_texture_upload_sync(
            &update.texture_uploads,
            self.backend.resident_texture_resource_ids(),
        )
    }

    pub fn hit_intent(&self, logical_x: f64, logical_y: f64) -> Option<RendererIntentHit> {
        self.state.hit_intent(logical_x, logical_y)
    }

    pub fn pointer_intent(
        &self,
        point: StageClientPoint,
        container_rect: StageClientRectOrigin,
    ) -> Option<PointerIntentResolution> {
        self.state.pointer_intent(point, container_rect)
    }

    pub fn pointer_event(
        &mut self,
        event: NativePointerEvent,
    ) -> Option<NativePointerEventResolution> {
        self.state.pointer_event(event)
    }

    pub fn cancel_pointer_interaction(&mut self, pointer_id: u64) -> bool {
        self.state.cancel_pointer_interaction(pointer_id)
    }

    /// Emit what input and new frames add on their own: focus and blur, and the
    /// last value of a slider that was let go. Call it after either of them.
    pub fn emit_pending_intents<H: NativeHostApi>(
        &mut self,
        host: &mut H,
    ) -> NativeHostApiResult<()> {
        for hit in self.state.take_pending_intents() {
            host.emit_renderer_intent(native_renderer_intent_from_hit(&hit))?;
        }
        Ok(())
    }

    /// Route a key or committed IME text to the focused text field and the key
    /// binding around the focus. An empty key carries only text.
    pub fn emit_focused_input<H: NativeHostApi>(
        &mut self,
        host: &mut H,
        input: NativeKeyInput<'_>,
        text: Option<&str>,
        pressed: bool,
    ) -> NativeHostApiResult<bool> {
        // Releases pass through, so a binding held since before the list opened
        // still ends.
        if pressed && !input.key.is_empty() {
            if let Some(sent) = self.state.dispatch_pointer_key(input) {
                for hit in sent {
                    host.emit_renderer_intent(native_renderer_intent_from_hit(&hit))?;
                }
                return Ok(true);
            }
            if let Some(chosen) = self.state.dispatch_select_key(input.key) {
                if let Some(hit) = chosen {
                    host.emit_renderer_intent(native_renderer_intent_from_hit(&hit))?;
                }
                return Ok(true);
            }
        }
        let field = self.state.focused_text_field();
        if !pressed {
            return Ok(field);
        }
        let mut intents = if input.key.is_empty() {
            Vec::new()
        } else {
            self.dispatch_key_event(input)
        };
        if let Some(text) = text.filter(|value| !value.is_empty()) {
            intents.extend(self.dispatch_text_input(text));
        }
        let consumed = field || !intents.is_empty();
        for intent in intents {
            host.emit_renderer_intent(crate::input::native_renderer_intent_from_renderer_intent(
                &intent,
            ))?;
        }
        Ok(consumed)
    }

    pub fn dispatch_text_input(&self, text: &str) -> Vec<crate::render_graph::RendererIntent> {
        self.state.dispatch_text_input(text)
    }

    pub fn dispatch_key_event(
        &self,
        input: NativeKeyInput<'_>,
    ) -> Vec<crate::render_graph::RendererIntent> {
        self.state.dispatch_key_event(input)
    }

    pub fn pointer_event_and_emit_intent<H>(
        &mut self,
        event: NativePointerEvent,
        host: &mut H,
    ) -> NativeHostApiResult<Option<NativeRendererPointerEventDispatch>>
    where
        H: NativeHostApi,
    {
        let Some(resolution) = self.pointer_event(event) else {
            return Ok(None);
        };

        let emitted_intent = if let Some(hit) = &resolution.intent_to_dispatch {
            let event = native_renderer_intent_from_hit(hit);
            host.emit_renderer_intent(event.clone())?;
            Some(event)
        } else {
            None
        };

        for hit in &resolution.additional_intents {
            host.emit_renderer_intent(native_renderer_intent_from_hit(hit))?;
        }
        self.emit_pending_intents(host)?;

        Ok(Some(NativeRendererPointerEventDispatch {
            resolution,
            emitted_intent,
        }))
    }

    /// Turn the wheel by a distance in the window and emit what nodes send for
    /// it. The host moves the viewport that this returns.
    pub fn wheel_and_emit_intents<H: NativeHostApi>(
        &mut self,
        host: &mut H,
        point: StageClientPoint,
        client_delta: [f64; 2],
        modifiers: KeyModifiers,
    ) -> NativeHostApiResult<NativeWheelResolution> {
        let resolution = self.state.wheel(point, client_delta, modifiers);
        if let NativeWheelResolution::Used(intents) = &resolution {
            for hit in intents {
                host.emit_renderer_intent(native_renderer_intent_from_hit(hit))?;
            }
        }
        Ok(resolution)
    }

    pub fn clear(&mut self) -> Vec<NativeResourceRecord> {
        self.state.clear()
    }

    pub fn clear_with_host_cleanup(
        &mut self,
    ) -> (
        Vec<NativeResourceRecord>,
        Vec<NativeRendererHostCleanupRecord>,
    ) {
        self.state.clear_with_host_cleanup()
    }

    pub fn into_parts_with_audio(self) -> (NativeRendererState, B, Option<A>) {
        (self.state, self.backend, self.audio_backend)
    }

    pub fn into_parts_with_media(self) -> (NativeRendererState, B, Option<A>, Option<V>) {
        (
            self.state,
            self.backend,
            self.audio_backend,
            self.video_backend,
        )
    }

    pub fn into_parts_with_renderer_backends(
        self,
    ) -> (NativeRendererState, B, Option<A>, Option<V>, Option<F>) {
        (
            self.state,
            self.backend,
            self.audio_backend,
            self.video_backend,
            self.font_backend,
        )
    }
}
