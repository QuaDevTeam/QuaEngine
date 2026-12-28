use std::sync::Arc;
use std::time::{Duration, Instant};
use std::{env, fs, path::Path};

use crate::product_window::NativeWindowOutput;
use quajs_wgpu_renderer::input::{KeyModifiers, NativeKeyInput, UiSurfaceCursor};
use quajs_wgpu_renderer::renderer::backend::wgpu::WgpuPresentMode;
use quaui_display::{DisplayRefresh, WindowRefresh};
#[cfg(not(any(target_os = "ios", target_os = "android")))]
use winit::dpi::LogicalSize;
use winit::dpi::PhysicalSize;
use winit::event_loop::{ActiveEventLoop, EventLoopProxy};
use winit::monitor::MonitorHandle;
use winit::window::{CursorIcon, Window};

use super::config::{
    load_window_capture_size, load_window_smoke_target_frame_count,
    load_window_target_fps_override, native_window_demo_e2e_enabled, native_window_interactive,
    native_window_perf_hud_enabled, native_window_title,
};
use super::control::{native_window_control_addr, NativeWindowControl};
use super::demo_e2e::NativeDemoE2eState;
use super::error::NativeWindowSmokeError;
use super::frame::{current_window_dimensions, normalized_physical_size, window_surface_size};
use super::frame_composer::NativeWindowFrameComposer;
use super::input::NativeWindowSmokeInputState;
#[cfg(feature = "hermes-aot")]
use super::js_product::NativeWindowJsProduct;
use super::metrics::{
    NativeWindowSmokeAudioMetrics, NativeWindowSmokeTextureMetrics, NativeWindowSmokeVideoMetrics,
};
use super::performance_hud::NativeWindowPerformanceHud;
#[cfg(feature = "hermes-aot")]
use super::projection_worker::NativeProjectionWorker;
use super::report::NativeWindowSmokeReport;
use super::report_builder::{build_window_smoke_report, NativeWindowSmokeReportInput};
use super::texture_host::create_window_smoke_texture_host_from_env;
use crate::product_app_shell::{NativeProductAppShell, NativeProductAppShellAction};
use crate::product_frame_pacer::NativeProductFramePacer;
use crate::product_loop::NativeProductLoopFrameResult;
use crate::product_window::{
    NativeProductSurfaceSource, NativeProductWindowInMemoryRuntime, NativeProductWindowPhysicalSize,
};
use crate::product_window_loop::NativeProductWindowInMemoryLoop;
#[cfg(feature = "hermes-aot")]
use quajs_wgpu_renderer::projection_runtime::NativeRendererProjectionRuntime;
use quajs_wgpu_renderer::projection_runtime::ScrollInput;
use quajs_wgpu_renderer::renderer::{NativeWheelResolution, RealWgpuEncodedFrameCapture};

mod controllers;
mod events;
#[cfg(any(windows, target_os = "linux", target_os = "macos"))]
mod icon;
#[cfg(feature = "hermes-aot")]
mod loading;

fn modifiers_of(state: winit::keyboard::ModifiersState) -> KeyModifiers {
    KeyModifiers {
        shift: state.shift_key(),
        ctrl: state.control_key(),
        alt: state.alt_key(),
        meta: state.super_key(),
    }
}

fn cursor_icon(cursor: UiSurfaceCursor) -> CursorIcon {
    match cursor {
        UiSurfaceCursor::Default => CursorIcon::Default,
        UiSurfaceCursor::Pointer => CursorIcon::Pointer,
        UiSurfaceCursor::Text => CursorIcon::Text,
        UiSurfaceCursor::Grab => CursorIcon::Grab,
        UiSurfaceCursor::Grabbing => CursorIcon::Grabbing,
        UiSurfaceCursor::Move => CursorIcon::Move,
        UiSurfaceCursor::ColResize => CursorIcon::ColResize,
        UiSurfaceCursor::RowResize => CursorIcon::RowResize,
        UiSurfaceCursor::NotAllowed => CursorIcon::NotAllowed,
    }
}

fn window_present_mode(refresh: DisplayRefresh) -> WgpuPresentMode {
    if cfg!(any(windows, target_os = "linux", target_os = "macos"))
        && !super::editor_preview::enabled()
    {
        WgpuPresentMode::Automatic {
            dxgi_vrr_adapter: refresh.dxgi_vrr_adapter(),
        }
    } else {
        WgpuPresentMode::Fifo
    }
}

pub(super) struct NativeWindowSmokeApp {
    frame_source: String,
    window: Option<Arc<Window>>,
    first_frame_ready: bool,
    #[cfg(feature = "hermes-aot")]
    loading: loading::LoadingHandoff,
    frame_resources_pending: bool,
    product_shell: Option<NativeProductAppShell<NativeProductWindowInMemoryLoop>>,
    input: NativeWindowSmokeInputState,
    modifiers: winit::keyboard::ModifiersState,
    cursor: CursorIcon,
    gamepads: super::gamepads::WindowGamepads,
    texture_metrics: NativeWindowSmokeTextureMetrics,
    performance_hud: NativeWindowPerformanceHud,
    memory_budget: super::memory_budget::MemoryBudgetMonitor,
    /// Caches the composed frame JSON (projection + container + HUD overlay)
    /// keyed by projection identity, window dimensions, and HUD revision.
    /// Reusing it skips two JSON parse+serialize round trips per frame when
    /// nothing has changed on a static screen.
    frame_composer: NativeWindowFrameComposer,
    /// Owns the target render cadence. Continuous windows park in
    /// `ControlFlow::WaitUntil(pacer.next_deadline())` between frames. Product
    /// E2E uses the same cadence; only finite GPU fixture audits bypass pacing.
    pacer: NativeProductFramePacer,
    last_display_probe: Option<Instant>,
    current_monitor: Option<MonitorHandle>,
    refresh: WindowRefresh,
    /// Whether this run enforces the frame deadline at all.
    pacing_enabled: bool,
    /// Set when `QUA_NATIVE_RENDERER_TARGET_FPS` pins the cadence, so a
    /// projection-provided frame rate cannot override a developer's override.
    target_fps_env_override: Option<u32>,
    /// When the most recent input event (pointer/keyboard/wheel) arrived.
    /// Used to compute input-to-first-frame latency in the HUD.
    last_input_at: Option<Instant>,
    #[cfg(feature = "hermes-aot")]
    js_product: Option<NativeWindowJsProduct>,
    #[cfg(feature = "hermes-aot")]
    js_pipeline_sequence: u64,
    #[cfg(feature = "hermes-aot")]
    renderer_redraw_pending: bool,
    #[cfg(feature = "hermes-aot")]
    renderer_local_work_active: bool,
    /// Owns the JS-shaped projection work on a dedicated thread so the winit
    /// event thread only encodes and presents wgpu frames.
    #[cfg(feature = "hermes-aot")]
    projection_worker: Option<NativeProjectionWorker>,
    /// Last projection the render thread consumed. Reused whenever the worker
    /// has not published a newer frame yet, so present never waits on JS work.
    #[cfg(feature = "hermes-aot")]
    last_projection_json: Option<Arc<str>>,
    #[cfg(feature = "hermes-aot")]
    last_projection_font_prewarm_texts: Vec<String>,
    demo_e2e: NativeDemoE2eState,
    control: Option<NativeWindowControl>,
    event_loop_proxy: EventLoopProxy<()>,
    pub(super) report: Option<NativeWindowSmokeReport>,
    pub(super) error: Option<NativeWindowSmokeError>,
}

impl NativeWindowSmokeApp {
    pub(super) fn new(frame_source: String, event_loop_proxy: EventLoopProxy<()>) -> Self {
        let target_fps_env_override = load_window_target_fps_override();
        // Exercise the product at its normal cadence. Unbounded E2E redraws
        // compete with resource loading and hide the player's actual timing.
        let pacing_enabled = native_window_interactive() || native_window_demo_e2e_enabled();
        Self {
            frame_source,
            window: None,
            first_frame_ready: false,
            #[cfg(feature = "hermes-aot")]
            loading: loading::LoadingHandoff::default(),
            frame_resources_pending: true,
            product_shell: None,
            input: NativeWindowSmokeInputState::default(),
            modifiers: Default::default(),
            cursor: Default::default(),
            gamepads: Default::default(),
            texture_metrics: NativeWindowSmokeTextureMetrics::default(),
            performance_hud: NativeWindowPerformanceHud::default(),
            memory_budget: if env::var_os("QUA_NATIVE_RENDERER_WINDOW_SMOKE_FRAME").is_none() {
                let proxy = event_loop_proxy.clone();
                super::memory_budget::MemoryBudgetMonitor::start(move || {
                    let _ = proxy.send_event(());
                })
            } else {
                Default::default()
            },
            frame_composer: NativeWindowFrameComposer::default(),
            pacer: NativeProductFramePacer::new(target_fps_env_override),
            last_display_probe: None,
            current_monitor: None,
            refresh: WindowRefresh::default(),
            pacing_enabled,
            target_fps_env_override,
            last_input_at: None,
            #[cfg(feature = "hermes-aot")]
            js_product: None,
            #[cfg(feature = "hermes-aot")]
            js_pipeline_sequence: 0,
            #[cfg(feature = "hermes-aot")]
            renderer_redraw_pending: false,
            #[cfg(feature = "hermes-aot")]
            renderer_local_work_active: false,
            #[cfg(feature = "hermes-aot")]
            projection_worker: None,
            #[cfg(feature = "hermes-aot")]
            last_projection_json: None,
            #[cfg(feature = "hermes-aot")]
            last_projection_font_prewarm_texts: Vec::new(),
            demo_e2e: NativeDemoE2eState::new(native_window_demo_e2e_enabled()),
            control: native_window_control_addr().and_then(
                |addr| match NativeWindowControl::start(&addr, event_loop_proxy.clone()) {
                    Ok(control) => Some(control),
                    Err(error) => {
                        log::error!("Native window control channel failed to start: {error}");
                        None
                    }
                },
            ),
            event_loop_proxy,
            report: None,
            error: None,
        }
    }

    fn update_window_output(&mut self, monitor: Option<&winit::monitor::MonitorHandle>) {
        let Some(shell) = self.product_shell.as_mut() else {
            return;
        };
        let color = super::display_color::probe(monitor);
        let runtime = shell.window_loop_mut().runtime_mut();
        let output = NativeWindowOutput {
            color,
            present_mode: window_present_mode(self.refresh.current()),
        };
        if let Err(error) = runtime.update_display(output) {
            log::warn!("Failed to update the window's display configuration: {error}");
        }
    }

    fn maintain_image_memory(&mut self) {
        if env::var_os("QUA_NATIVE_RENDERER_WINDOW_SMOKE_FRAME").is_some() {
            return;
        }
        let Some(shell) = self.product_shell.as_mut() else {
            return;
        };
        let budget = self.memory_budget.budget();
        let backend = shell
            .window_loop_mut()
            .runtime_mut()
            .renderer_mut()
            .backend_mut();
        let device = backend.runtime_executor_mut().device_mut();
        let generation = device.image_preload_budget_generation();
        device.set_image_memory_budget(budget.cache, budget.preparation);
        let recovering = generation != device.image_preload_budget_generation();
        backend.sync_image_cache_bindings();
        if recovering {
            #[cfg(feature = "hermes-aot")]
            {
                self.renderer_redraw_pending = true;
            }
            self.request_redraw();
        }
    }

    fn initialize(&mut self, event_loop: &ActiveEventLoop) -> Result<(), NativeWindowSmokeError> {
        if self.window.is_some() {
            return Ok(());
        }

        let mut attributes = Window::default_attributes()
            // A visible window must never expose QPK/decode/font preparation.
            .with_visible(false)
            .with_title(native_window_title())
            // Standalone windows use the OS titlebar and standard window controls.
            .with_decorations(true);
        // UIKit interprets an explicit inner size as the UIWindow's point bounds.
        // Phones and tablets must adopt the actual screen before fitting the stage.
        #[cfg(not(any(target_os = "ios", target_os = "android")))]
        {
            attributes = attributes.with_inner_size(LogicalSize::new(960.0, 540.0));
        }
        #[cfg(target_os = "ios")]
        {
            use winit::platform::ios::WindowAttributesExtIOS;
            attributes = attributes.with_prefers_status_bar_hidden(true);
        }
        #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
        if !super::editor_preview::enabled() {
            attributes = icon::apply(attributes);
        }
        if let Some(size) = load_window_capture_size() {
            attributes = attributes.with_inner_size(size);
        }
        let window = Arc::new(event_loop.create_window(attributes).map_err(|error| {
            NativeWindowSmokeError::new(format!(
                "Failed to create native renderer smoke window: {error}."
            ))
        })?);
        #[cfg(any(windows, target_os = "macos", target_os = "linux"))]
        if !super::editor_preview::enabled()
            && std::env::args_os().skip(1).any(|arg| arg == "--fullscreen")
        {
            window.set_fullscreen(Some(winit::window::Fullscreen::Borderless(
                window.current_monitor(),
            )));
        }
        #[cfg(target_os = "ios")]
        {
            use winit::raw_window_handle::{HasWindowHandle, RawWindowHandle};
            unsafe extern "C" {
                fn qua_ios_bind_scene(view: *mut std::ffi::c_void);
            }
            let handle = window
                .window_handle()
                .map_err(|e| NativeWindowSmokeError::new(e.to_string()))?;
            if let RawWindowHandle::UiKit(handle) = handle.as_raw() {
                // Winit owns this UIView for the lifetime of the window. UIKit
                // requires this call on the main event-loop thread.
                unsafe { qua_ios_bind_scene(handle.ui_view.as_ptr()) };
            }
        }
        let physical_size = window_surface_size(&window);
        log::info!(
            "window created: {}x{} physical, scale_factor={}",
            physical_size.width,
            physical_size.height,
            window.scale_factor()
        );
        let texture_host = create_window_smoke_texture_host_from_env()?;
        #[cfg(feature = "hermes-aot")]
        let js_product = NativeWindowJsProduct::load(&texture_host, self.event_loop_proxy.clone())?;
        let instance =
            wgpu::Instance::new(wgpu::InstanceDescriptor::new_with_display_handle_from_env(
                Box::new(event_loop.owned_display_handle()),
            ));
        #[cfg(not(target_os = "macos"))]
        if super::editor_preview::enabled() {
            return Err(NativeWindowSmokeError::new(
                "Native compositor embedding is not implemented on this platform.",
            ));
        }
        let source: Box<dyn NativeProductSurfaceSource> = Box::new(window.clone());
        #[cfg(target_os = "macos")]
        let source: Box<dyn NativeProductSurfaceSource> = if super::editor_preview::enabled() {
            let viewport = physical_size.to_logical::<f64>(window.scale_factor());
            Box::new(
                super::editor_surface::EditorSurface::create(
                    viewport.width,
                    viewport.height,
                    window.scale_factor(),
                )
                .map_err(NativeWindowSmokeError::new)?,
            )
        } else {
            source
        };
        let monitor = if super::editor_preview::enabled() {
            None
        } else {
            window.current_monitor()
        };
        if !super::editor_preview::enabled() {
            self.refresh.sample(&window);
        }
        let runtime = NativeProductWindowInMemoryRuntime::bootstrap(
            &instance,
            source,
            NativeProductWindowPhysicalSize::new(physical_size.width, physical_size.height),
            texture_host,
            NativeWindowOutput {
                color: super::display_color::probe(monitor.as_ref()),
                present_mode: window_present_mode(self.refresh.current()),
            },
        )
        .map_err(|error| {
            NativeWindowSmokeError::new(format!(
                "Failed to bootstrap native renderer smoke product window: {error}."
            ))
        })?;

        // Editor surfaces and mobile windows have a parent-managed reveal.
        let defer_loader = cfg!(any(windows, target_os = "linux", target_os = "macos"))
            && !super::editor_preview::enabled();
        let window_loop = NativeProductWindowInMemoryLoop::new(
            runtime,
            load_window_smoke_target_frame_count(),
            defer_loader,
        );
        // The native app shell owns a browser-like render cadence. Smoke runs
        // still stop at their target frame count from the window event handler.
        self.product_shell = Some(NativeProductAppShell::new(window_loop));
        #[cfg(feature = "hermes-aot")]
        {
            self.js_product = js_product;
            if let Some(product) = self.js_product.as_ref() {
                let update = product.drain_pipeline_update()?;
                if let Some(shell) = self.product_shell.as_mut() {
                    super::js_product::apply_runtime_bundle_changes(
                        shell.window_loop_mut().runtime_mut().host_mut(),
                        update.bundle_changes,
                    )?;
                }
                let mut projection_runtime =
                    NativeRendererProjectionRuntime::from_frame_json(&update.projection_source)
                        .map_err(|error| {
                            NativeWindowSmokeError::new(format!(
                                "Failed to initialize the Rust native projection runtime: {error}."
                            ))
                        })?;
                for message in update.messages {
                    #[cfg(qua_desktop_audio_output)]
                    if message.event == "audio/select-output" {
                        self.select_audio_output(&message.payload_json);
                        continue;
                    }
                    projection_runtime
                        .apply_pipeline_event(&message.event, &message.payload_json)
                        .map_err(|error| {
                            NativeWindowSmokeError::new(format!(
                                "Failed to apply initial native pipeline event {}: {error}.",
                                message.event
                            ))
                        })?;
                }
                // Seed the first projection on this thread so the very first
                // frame has something to render, then hand the runtime to the
                // worker so later projections never block present.
                let seed = projection_runtime.project_now().map_err(|error| {
                    NativeWindowSmokeError::new(format!(
                        "Rust native projection runtime failed to project the first frame: {error}."
                    ))
                })?;
                self.pacer
                    .set_requested_fps(self.target_fps_env_override.or(seed.target_frame_rate));
                self.renderer_local_work_active = seed.local_work_active;
                self.last_projection_font_prewarm_texts = projection_runtime.font_prewarm_texts();
                self.last_projection_json = Some(Arc::from(seed.json));
                self.projection_worker = Some(NativeProjectionWorker::spawn(
                    projection_runtime,
                    self.event_loop_proxy.clone(),
                )?);
                self.js_pipeline_sequence = product.pipeline_sequence();
                self.renderer_redraw_pending = true;
                window.request_redraw();
            }
        }
        self.window = Some(window);

        Ok(())
    }

    /// Query the visible window's current output. A remote editor compositor
    /// owns its own window, so the hidden host has no authoritative monitor.
    fn window_monitor(&self) -> Option<MonitorHandle> {
        self.window
            .as_ref()
            .filter(|_| !super::editor_preview::enabled())
            .and_then(|window| window.current_monitor())
    }

    fn refresh_display(&mut self, monitor: Option<MonitorHandle>) {
        if let Some(window) = self
            .window
            .as_ref()
            .filter(|_| !super::editor_preview::enabled())
        {
            self.refresh.sample(window);
        }
        self.pacer
            .set_display_refresh_millihertz(self.refresh.current().nominal_millihertz);
        self.update_window_output(monitor.as_ref());
        self.current_monitor = monitor;
        self.last_display_probe = Some(Instant::now());
    }

    // Some compositors stop delivering RedrawRequested while occluded. A
    // finite fixture can still collect its bounded real surface attempts and
    // report OccludedAfterRetry. Interactive windows wait for visibility.
    fn is_occluded_fixture(&self) -> bool {
        !self.pacing_enabled
            && self
                .product_shell
                .as_ref()
                .is_some_and(|shell| shell.app_loop().is_running_occluded())
    }

    /// Deadline the event loop should sleep until before the next frame.
    /// `None` means "no pacing": dispatch as soon as the loop is idle.
    pub(super) fn next_frame_deadline(&self) -> Option<Instant> {
        if !self.pacing_enabled && !self.is_occluded_fixture() {
            return None;
        }
        Some(self.pacer.next_deadline(Instant::now()))
    }

    pub(super) fn reset_frame_pacing(&mut self) {
        self.pacer.reset();
    }

    fn render_once(&mut self) -> Result<NativeWindowSmokeReport, NativeWindowSmokeError> {
        self.maintain_image_memory();
        let frame_started_at = std::time::Instant::now();
        // A mode or profile can change without a move/resize event. Recheck
        // during existing render work so an idle window needs no timer wake.
        let previous = self.refresh.current();
        let refresh_changed = self
            .window
            .as_ref()
            .filter(|_| !super::editor_preview::enabled())
            .is_some_and(|window| self.refresh.sample(window) != previous);
        if refresh_changed
            || self
                .last_display_probe
                .is_none_or(|last| frame_started_at.duration_since(last) >= Duration::from_secs(1))
        {
            self.refresh_display(self.window_monitor());
        }
        // The next deadline is measured from frame start, so the cadence stays
        // even no matter how long this frame ends up taking.
        self.pacer.record_frame_started(frame_started_at);
        let window = self.window.as_ref().ok_or_else(|| {
            NativeWindowSmokeError::new("Native renderer smoke window is not initialized.")
        })?;
        let dimensions = current_window_dimensions(window);
        let size = dimensions.physical_size;
        if self.product_shell.as_ref().is_some_and(|shell| {
            shell.window_loop().runtime().configured_physical_size()
                != NativeProductWindowPhysicalSize::new(size.width, size.height)
        }) {
            self.resize_surface(size)?;
        }
        #[cfg(feature = "hermes-aot")]
        let frame_source: Arc<str> = match self.projection_worker.as_ref() {
            Some(worker) => {
                // Consume the newest projection if one landed.
                if let Some(projection) = worker.take_latest_projection()? {
                    self.renderer_local_work_active = projection.local_work_active;
                    self.last_projection_font_prewarm_texts = projection.font_prewarm_texts;
                    self.pacer.set_requested_fps(
                        self.target_fps_env_override
                            .or(projection.target_frame_rate),
                    );
                    self.last_projection_json = Some(Arc::from(projection.json));
                }
                // Kick the next projection before wgpu encode/present.
                worker.request_tick();
                match self.last_projection_json.as_ref() {
                    Some(json) => json.clone(),
                    None => self.frame_source.clone().into(),
                }
            }
            None => self.frame_source.clone().into(),
        };
        #[cfg(not(feature = "hermes-aot"))]
        let frame_source: Arc<str> = Arc::from(self.frame_source.as_str());
        let hud = if native_window_perf_hud_enabled() {
            Some(&self.performance_hud)
        } else {
            None
        };
        let composed = self
            .frame_composer
            .compose(&frame_source, dimensions, hud)?;
        let frame_json: Arc<str> = composed.json.clone();
        let compose_ms = composed.compose_duration.as_secs_f64() * 1000.0;
        let compose_cache_hit = composed.cache_hit;
        let Some(product_shell) = self.product_shell.as_mut() else {
            return Err(NativeWindowSmokeError::new(
                "Native renderer smoke runtime is not initialized.",
            ));
        };

        #[cfg(feature = "hermes-aot")]
        if self.projection_worker.is_some() {
            // Prewarm texts are computed by the worker alongside the projection,
            // so the render thread never locks the projection runtime here.
            product_shell
                .window_loop_mut()
                .runtime_mut()
                .renderer_mut()
                .prewarm_font_texts(&self.last_projection_font_prewarm_texts)
                .map_err(|error| {
                    NativeWindowSmokeError::new(format!(
                        "Failed to prewarm native typewriter font glyphs: {error}."
                    ))
                })?;
        }

        let target_frame_count = product_shell.window_loop().target_frame_count();
        let next_render_reaches_target = product_shell
            .window_loop()
            .completed_frame_count()
            .saturating_add(1)
            >= target_frame_count;
        let should_shutdown_after_next_frame = self.demo_e2e.is_awaiting_final_frame()
            || (!native_window_interactive() && next_render_reaches_target);
        if should_shutdown_after_next_frame {
            product_shell
                .window_loop_mut()
                .request_shutdown_after_next_frame();
        }
        let mut frame_capture = None;
        // Take the control channel out of self so both frame closures can use
        // it without overlapping borrows (the first drains input requests, the
        // second fulfils captures). The event loop is single-threaded, so an
        // Rc<RefCell> handoff is sufficient.
        let control = self
            .control
            .take()
            .map(|control| std::rc::Rc::new(std::cell::RefCell::new(control)));
        let control_for_input = control.clone();
        let demo_e2e = std::cell::RefCell::new(&mut self.demo_e2e);
        let product_frame_result = product_shell
            .window_loop_mut()
            .render_projection_json_frame(
                &frame_json,
                |renderer, host| {
                    if !self.first_frame_ready {
                        self.first_frame_ready = true;
                        log::info!("first complete native frame ready; revealing product surface");
                        if !super::editor_preview::enabled() {
                            self.window.as_ref().unwrap().set_visible(true);
                        }
                    }
                    if let Some(control) = &control_for_input {
                        control
                            .borrow_mut()
                            .drain(renderer, host, &mut self.input, &frame_json)?;
                    }
                    if demo_e2e.borrow().is_running() {
                        demo_e2e
                            .borrow_mut()
                            .tick(renderer, host, &mut self.input, &frame_json)
                    } else if native_window_interactive() {
                        Ok(())
                    } else {
                        self.input
                            .run_open_settings_probe(renderer, host, &frame_json)
                    }
                },
                |runtime, presentation| {
                    if demo_e2e.borrow().has_pending_capture() {
                        let capture = runtime.capture_frame_png().map_err(|error| {
                            NativeWindowSmokeError::new(format!(
                                "Failed to capture E2E checkpoint: {error}."
                            ))
                        })?;
                        demo_e2e
                            .borrow_mut()
                            .capture_checkpoint(&capture, presentation)?;
                    }
                    let has_pending_captures = control
                        .as_ref()
                        .is_some_and(|control| control.borrow().has_pending_captures());
                    if has_pending_captures {
                        let capture = runtime.capture_frame_png().map_err(|error| {
                            NativeWindowSmokeError::new(format!(
                                "Failed to capture native window control frame: {error}."
                            ))
                        })?;
                        control
                            .as_ref()
                            .expect("pending captures imply control channel")
                            .borrow_mut()
                            .drain_captures(&capture)?;
                    }
                    if should_shutdown_after_next_frame {
                        let capture = runtime.capture_frame_png().map_err(|error| {
                            NativeWindowSmokeError::new(format!(
                                "Failed to capture native renderer smoke frame: {error}."
                            ))
                        })?;
                        persist_frame_capture_artifact(&capture)?;
                        frame_capture = Some(capture);
                    }
                    Ok::<(), NativeWindowSmokeError>(())
                },
            );
        drop(demo_e2e);
        // The input closure holds its own Rc clone; drop it before the unwrap.
        drop(control_for_input);
        self.control = control.map(|control| match std::rc::Rc::try_unwrap(control) {
            Ok(control) => control.into_inner(),
            Err(_) => unreachable!("control channel handoff must be unique after the frame call"),
        });
        #[cfg(feature = "hermes-aot")]
        if let Ok(frame) = &product_frame_result {
            if frame.present_outcome.presented {
                self.loading.presented(frame.product_frame.loading);
            }
        }
        self.flush_dev_renderer_intents()?;

        let loop_frame =
            product_frame_result.map_err(NativeWindowSmokeError::from_window_loop_error)?;
        let preparing = loop_frame.present_outcome.present_status == "PreparingResources";
        if preparing && !self.frame_resources_pending {
            self.clear_window_input()?;
        }
        self.frame_resources_pending = preparing;
        let presented_e2e_final_frame = should_shutdown_after_next_frame
            && self.demo_e2e.is_complete()
            && loop_frame.shutdown.is_some();
        let product_frame = loop_frame.product_frame;
        self.record_product_frame_texture_metrics(&product_frame);
        let synced_frame = product_frame.synced_frame;
        let synced_frame = synced_frame.frame;
        let frame_result = synced_frame.frame;
        #[cfg(feature = "hermes-aot")]
        if self.js_product.is_some() {
            self.renderer_redraw_pending = preparing
                || self.loading.pending()
                || !frame_result.texture_upload_sync.pending_requests.is_empty()
                || product_frame.preload_work_pending
                || frame_json.contains("\"preparationId\"");
        }
        if let Some(shutdown) = loop_frame.shutdown {
            self.texture_metrics.record_shutdown_cleanup(&shutdown);
        }
        if presented_e2e_final_frame {
            self.demo_e2e.mark_final_frame_presented();
        }
        if self.demo_e2e.is_awaiting_final_frame() {
            self.request_redraw();
        }
        let input_metrics = self.input.metrics();
        let product_shell = self.product_shell.as_ref().ok_or_else(|| {
            NativeWindowSmokeError::new("Native renderer smoke runtime is not initialized.")
        })?;
        let window_loop = product_shell.window_loop();
        let runtime = window_loop.runtime();
        let (
            font_atlas_text_draw_count,
            shaped_text_draw_count,
            bitmap_text_draw_count,
            font_atlas_resource_ids,
        ) = runtime
            .renderer()
            .backend()
            .last_buffer_plan()
            .map(|plan| {
                (
                    plan.font_atlas_text_draw_count(),
                    plan.shaped_text_draw_count,
                    plan.bitmap_text_draw_count(),
                    plan.font_atlas_resource_ids(),
                )
            })
            .unwrap_or_default();
        let font_atlas_uploaded_count = runtime.renderer().backend().font_atlas_upload_count();
        let texture_sampler_diagnostics = runtime
            .renderer()
            .backend()
            .last_runtime_report()
            .map(|report| &report.texture_sampler_diagnostics);
        let rendered_frame_count = runtime.rendered_frame_count();
        if let Some(control) = &self.control {
            let device = runtime.renderer().backend().runtime_executor().device();
            control.performance.record(
                rendered_frame_count,
                frame_started_at.elapsed().as_secs_f64() * 1000.0,
                device.last_draw_calls(),
                frame_result.submission.pass_count,
                || device.allocated_gpu_bytes(),
            );
        }
        let audio_metrics =
            NativeWindowSmokeAudioMetrics::from_product_backend(runtime.renderer().audio_backend());
        let video_metrics =
            NativeWindowSmokeVideoMetrics::from_product_backend(runtime.renderer().video_backend());
        let recovery_metrics = window_loop.recovery_metrics();

        let presentation = runtime.presentation();
        let report = build_window_smoke_report(NativeWindowSmokeReportInput {
            adapter_name: &presentation.adapter_name,
            display_color: runtime.display_color(),
            output_color_space: presentation.output_color_space,
            surface_format: &presentation.surface_format,
            present_mode: &presentation.present_mode,
            display_refresh: self.refresh.current(),
            present_status: loop_frame.present_outcome.present_status,
            presented: loop_frame.present_outcome.presented,
            display_refresh_millihertz: self.pacer.display_refresh_millihertz(),
            requested_frame_rate: self.pacer.requested_fps(),
            effective_frame_rate: self.pacer.effective_fps(),
            present_attempt_count: window_loop.present_attempt_count(),
            target_frame_count: window_loop.target_frame_count(),
            rendered_frame_count,
            resize_count: window_loop.resize_count(),
            surface_recovery_count: window_loop.surface_recovery_count(),
            device_recovery_count: window_loop.device_recovery_count(),
            recovery_metrics,
            last_present_failure_kind: window_loop.last_present_failure_kind(),
            texture_metrics: &self.texture_metrics,
            audio_metrics: &audio_metrics,
            video_metrics: &video_metrics,
            input_metrics,
            app_loop: product_shell.app_loop().snapshot(),
            last_resize_physical_size: window_loop.last_resize_physical_size(),
            dimensions,
            revision: frame_result.update.revision,
            pass_count: frame_result.submission.pass_count,
            batch_count: frame_result.submission.batch_count,
            command_count: frame_result.submission.command_count,
            submitted_command_buffer_count: loop_frame
                .present_outcome
                .submitted_command_buffer_count,
            font_atlas_uploaded_count,
            font_atlas_text_draw_count,
            shaped_text_draw_count,
            bitmap_text_draw_count,
            font_atlas_resource_ids,
            linear_sampled_texture_bind_group_count: texture_sampler_diagnostics
                .map(|diagnostics| diagnostics.linear_filter_bind_group_count)
                .unwrap_or_default(),
            nearest_sampled_texture_bind_group_count: texture_sampler_diagnostics
                .map(|diagnostics| diagnostics.nearest_filter_bind_group_count)
                .unwrap_or_default(),
            frame_capture: frame_capture.as_ref(),
        });
        if native_window_interactive() {
            #[cfg(feature = "hermes-aot")]
            let (proj_ms, proj_fresh, active_transitions) = self
                .projection_worker
                .as_ref()
                .map(|w| {
                    (
                        w.last_projection_ms(),
                        !w.last_frame_was_cached(),
                        w.last_active_transition_count(),
                    )
                })
                .unwrap_or((0.0, true, 0));
            #[cfg(not(feature = "hermes-aot"))]
            let (proj_ms, proj_fresh, active_transitions) = (0.0_f64, true, 0usize);
            let input_latency_ms = self
                .last_input_at
                .map(|t| t.elapsed().as_secs_f64() * 1000.0);
            self.performance_hud.record_frame(
                frame_started_at.elapsed(),
                frame_result.submission.command_count,
                frame_result.submission.pass_count,
                frame_result.submission.batch_count,
                proj_ms,
                proj_fresh,
                input_latency_ms,
                active_transitions,
                self.pacer.effective_fps(),
                compose_ms,
                compose_cache_hit,
            );
        }
        Ok(report)
    }

    fn resize_surface(&mut self, size: PhysicalSize<u32>) -> Result<(), NativeWindowSmokeError> {
        let Some(product_shell) = self.product_shell.as_mut() else {
            return Ok(());
        };
        let physical_size = normalized_physical_size(size);
        product_shell
            .window_loop_mut()
            .resize_to_physical_size(NativeProductWindowPhysicalSize::new(
                physical_size.width,
                physical_size.height,
            ))
            .map_err(|error| {
                NativeWindowSmokeError::new(format!(
                    "Failed to resize native renderer smoke product window: {error}."
                ))
            })?;
        Ok(())
    }

    fn dispatch_window_pointer_input(
        &mut self,
        phase: quajs_wgpu_renderer::input::NativePointerEventPhase,
        button: quajs_wgpu_renderer::input::NativePointerButton,
    ) -> Result<bool, NativeWindowSmokeError> {
        let Some(point) = self.input.cursor_client_point() else {
            return Ok(false);
        };
        let Some(product_shell) = self.product_shell.as_mut() else {
            return Ok(false);
        };

        let (renderer, host) = product_shell
            .window_loop_mut()
            .runtime_mut()
            .renderer_and_host_mut();
        let result = self
            .input
            .dispatch_pointer_event(renderer, host, phase, point, button);
        self.flush_dev_renderer_intents()?;
        result
    }

    /// Turns the wheel under the cursor: the innermost node with a wheel
    /// binding or viewport that can still move takes it. Returns whether there
    /// is something to draw.
    fn dispatch_window_wheel(
        &mut self,
        delta_x: f64,
        delta_y: f64,
    ) -> Result<bool, NativeWindowSmokeError> {
        let Some(point) = self.input.cursor_client_point() else {
            return Ok(false);
        };
        let modifiers = modifiers_of(self.modifiers);
        let Some(shell) = self.product_shell.as_mut() else {
            return Ok(false);
        };
        let (renderer, host) = shell
            .window_loop_mut()
            .runtime_mut()
            .renderer_and_host_mut();
        let resolution = renderer
            .wheel_and_emit_intents(host, point, [delta_x, delta_y], modifiers)
            .map_err(|error| NativeWindowSmokeError::new(error.message().to_owned()))?;
        self.flush_dev_renderer_intents()?;
        Ok(match resolution {
            NativeWheelResolution::Unused => false,
            NativeWheelResolution::Used(_) => true,
            NativeWheelResolution::Scroll(viewport, delta) => {
                self.scroll_window_viewport(&viewport, delta)
            }
        })
    }

    #[cfg_attr(not(feature = "hermes-aot"), allow(unused_variables))]
    fn scroll_window_viewport(&self, viewport: &str, delta: [f64; 2]) -> bool {
        #[cfg(feature = "hermes-aot")]
        if let Some(worker) = self.projection_worker.as_ref() {
            return worker.scroll_viewport(viewport, delta);
        }
        false
    }

    fn pointer_is_held(&self) -> bool {
        self.product_shell.as_ref().is_some_and(|shell| {
            let renderer = shell.window_loop().runtime().renderer();
            self.input.product_input.holds_pointer(renderer)
        })
    }

    /// Show the CSS cursor of what is under the pointer.
    fn update_window_cursor(&mut self) {
        let (Some(window), Some(shell), Some(point)) = (
            self.window.as_ref(),
            self.product_shell.as_ref(),
            self.input.cursor_client_point(),
        ) else {
            return;
        };
        let state = shell.window_loop().runtime().renderer().state();
        let cursor = cursor_icon(state.cursor(point));
        if self.cursor != cursor {
            self.cursor = cursor;
            window.set_cursor(cursor);
        }
    }

    /// Open the context menu of a finger that rested long enough.
    fn tick_window_pointer(&mut self) -> Result<(), NativeWindowSmokeError> {
        let Some(shell) = self.product_shell.as_mut() else {
            return Ok(());
        };
        let (renderer, host) = shell
            .window_loop_mut()
            .runtime_mut()
            .renderer_and_host_mut();
        if !renderer.state_mut().tick_pointer() {
            return Ok(());
        }
        renderer
            .emit_pending_intents(host)
            .map_err(|error| NativeWindowSmokeError::new(error.message().to_owned()))?;
        self.flush_dev_renderer_intents()?;
        self.request_redraw();
        Ok(())
    }

    fn pointer_deadline(&self) -> Option<Instant> {
        let renderer = self
            .product_shell
            .as_ref()?
            .window_loop()
            .runtime()
            .renderer();
        Some(Instant::now() + renderer.state().pointer_deadline()?)
    }

    fn scroll_window_at(
        &self,
        point: quajs_wgpu_renderer::stage_layout::StageClientPoint,
        delta_x: f64,
        delta_y: f64,
        input: ScrollInput,
    ) -> bool {
        #[cfg(feature = "hermes-aot")]
        if let Some(worker) = self.projection_worker.as_ref() {
            let Some(frame) = self
                .product_shell
                .as_ref()
                .and_then(|shell| shell.window_loop().runtime().renderer().state().frame())
            else {
                return false;
            };
            let layout = &frame.graph.layout;
            let logical = quajs_wgpu_renderer::stage_layout::client_point_to_stage_logical(
                layout,
                point,
                Default::default(),
            );
            if !logical.inside_stage {
                return false;
            }
            return worker.scroll_at(
                layout,
                logical.x,
                logical.y,
                delta_x / layout.scale,
                delta_y / layout.scale,
                input,
            );
        }
        #[cfg(not(feature = "hermes-aot"))]
        let _ = (point, delta_x, delta_y, input);
        false
    }

    fn dispatch_window_pointer_move(
        &mut self,
        point: quajs_wgpu_renderer::stage_layout::StageClientPoint,
    ) -> Result<bool, NativeWindowSmokeError> {
        let Some(product_shell) = self.product_shell.as_mut() else {
            return Ok(false);
        };
        let (renderer, host) = product_shell
            .window_loop_mut()
            .runtime_mut()
            .renderer_and_host_mut();
        self.input.dispatch_pointer_move(renderer, host, point)
    }

    fn cancel_window_pointer_interaction(&mut self) -> bool {
        if let Some(product_shell) = self.product_shell.as_mut() {
            return self.input.cancel_pointer_interaction(
                product_shell.window_loop_mut().runtime_mut().renderer_mut(),
            );
        }
        false
    }

    fn dispatch_window_focus_event(&mut self, focused: bool) -> Result<(), NativeWindowSmokeError> {
        let Some(product_shell) = self.product_shell.as_mut() else {
            self.input.record_focus_event(focused);
            return Ok(());
        };

        let result = self.input.dispatch_focus_event(
            product_shell.window_loop_mut().runtime_mut().host_mut(),
            focused,
        );
        self.flush_dev_renderer_intents()?;
        result
    }

    fn dispatch_window_keyboard_event(
        &mut self,
        event: &winit::event::KeyEvent,
    ) -> Result<(), NativeWindowSmokeError> {
        let Some(product_shell) = self.product_shell.as_mut() else {
            self.input.record_keyboard_event(event);
            return Ok(());
        };
        let modifiers = modifiers_of(self.modifiers);

        let (renderer, host) = product_shell
            .window_loop_mut()
            .runtime_mut()
            .renderer_and_host_mut();
        let key = match &event.logical_key {
            winit::keyboard::Key::Named(named) => format!("{named:?}"),
            winit::keyboard::Key::Character(text) => text.to_string(),
            _ => String::new(),
        };
        let code = match event.physical_key {
            winit::keyboard::PhysicalKey::Code(code) => format!("{code:?}"),
            _ => String::new(),
        };
        let text = event
            .text
            .as_deref()
            .filter(|value| !value.chars().any(char::is_control));
        let input = NativeKeyInput {
            key: &key,
            code: &code,
            modifiers,
            repeat: event.repeat,
        };
        let projected = renderer
            .emit_focused_input(host, input, text, event.state.is_pressed())
            .map_err(|error| NativeWindowSmokeError::new(error.message().to_owned()))?;
        let result = if projected {
            self.input.record_keyboard_event(event);
            Ok(())
        } else {
            self.input.dispatch_keyboard_event(host, event)
        };
        self.flush_dev_renderer_intents()?;
        result
    }

    fn dispatch_window_ime_event(
        &mut self,
        event: &winit::event::Ime,
    ) -> Result<(), NativeWindowSmokeError> {
        let Some(product_shell) = self.product_shell.as_mut() else {
            self.input.record_ime_event(event);
            return Ok(());
        };

        let (renderer, host) = product_shell
            .window_loop_mut()
            .runtime_mut()
            .renderer_and_host_mut();
        let text = if let winit::event::Ime::Commit(text) = event {
            Some(text.as_str())
        } else {
            None
        };
        let projected = renderer
            .emit_focused_input(host, NativeKeyInput::default(), text, true)
            .map_err(|error| NativeWindowSmokeError::new(error.message().to_owned()))?;
        let result = if projected {
            self.input.record_ime_event(event);
            Ok(())
        } else {
            self.input.dispatch_ime_event(host, event)
        };
        self.flush_dev_renderer_intents()?;
        result
    }

    fn cancel_window_ime_composition(&mut self) -> Result<(), NativeWindowSmokeError> {
        let Some(product_shell) = self.product_shell.as_mut() else {
            self.input.record_ime_composition_cancelled();
            return Ok(());
        };

        self.input
            .cancel_ime_composition(product_shell.window_loop_mut().runtime_mut().host_mut())
    }

    fn request_redraw(&mut self) {
        #[cfg(feature = "hermes-aot")]
        if self.js_product.is_some() {
            self.renderer_redraw_pending = true;
        }
        if (!self.first_frame_ready && !self.pacing_enabled) || super::editor_preview::enabled() {
            let _ = self.event_loop_proxy.send_event(());
        } else if let Some(window) = &self.window {
            window.request_redraw();
        }
    }

    fn record_product_frame_texture_metrics(
        &mut self,
        product_frame: &NativeProductLoopFrameResult,
    ) {
        let synced_frame = &product_frame.synced_frame;
        self.texture_metrics.record_texture_sync(
            &synced_frame.frame.texture_upload_report,
            &synced_frame.frame.texture_host_cleanup_report,
            synced_frame.frame.resubmitted_after_texture_upload,
            synced_frame.frame.font_atlas_report.as_ref(),
            &synced_frame.bundle_lifecycle_report,
        );
    }

    fn flush_dev_renderer_intents(&mut self) -> Result<(), NativeWindowSmokeError> {
        #[cfg(feature = "hermes-aot")]
        if self.js_product.is_some() {
            let renderer_intents = {
                let Some(product_shell) = self.product_shell.as_mut() else {
                    return Ok(());
                };
                let host = product_shell.window_loop_mut().runtime_mut().host_mut();
                let intents = host.renderer_intents();
                if self.input.dispatched_intent_count > intents.len() {
                    self.input.dispatched_intent_count = 0;
                }
                intents[self.input.dispatched_intent_count..].to_vec()
            };
            let mut intents = self
                .projection_worker
                .as_ref()
                .map(NativeProjectionWorker::drain_intents)
                .unwrap_or_default();
            #[cfg(qua_desktop_audio_output)]
            if let Some(payload) = self
                .product_shell
                .as_ref()
                .and_then(|shell| shell.window_loop().runtime().renderer().audio_backend())
                .and_then(|backend| backend.take_output_change())
            {
                intents.push(quajs_native_runtime::NativeRendererIntent {
                    r#type: "audio/outputs".into(),
                    payload_json: Some(payload),
                });
            }
            let mut forwarded_renderer_intent_count = 0usize;
            for intent in renderer_intents {
                if is_advance_intent(&intent)
                    && self
                        .projection_worker
                        .as_ref()
                        .is_some_and(NativeProjectionWorker::reveal_dialogue_on_advance)
                {
                    self.request_redraw();
                    forwarded_renderer_intent_count =
                        forwarded_renderer_intent_count.saturating_add(1);
                    continue;
                }
                intents.push(intent);
                forwarded_renderer_intent_count = forwarded_renderer_intent_count.saturating_add(1);
            }
            let holding = self
                .product_shell
                .as_ref()
                .is_some_and(|shell| shell.window_loop().holding_startup_loader());
            self.loading.update(&mut intents, holding);
            let Some(product) = self.js_product.as_mut() else {
                return Ok(());
            };
            for intent in intents {
                log::debug!(
                    target: "quajs_native_app::intent",
                    "dispatch {} payload={}",
                    intent.r#type,
                    if intent.r#type == "audio/outputs" {
                        "<output list>"
                    } else {
                        intent.payload_json.as_deref().unwrap_or("none")
                    }
                );
                product.dispatch_renderer_intent(intent)?;
            }
            self.input.dispatched_intent_count = self
                .input
                .dispatched_intent_count
                .saturating_add(forwarded_renderer_intent_count);
            return Ok(());
        }

        Ok(())
    }

    #[cfg(qua_desktop_audio_output)]
    fn select_audio_output(&self, payload: &str) {
        if let Some(backend) = self
            .product_shell
            .as_ref()
            .and_then(|shell| shell.window_loop().runtime().renderer().audio_backend())
        {
            backend.select_output(payload);
        }
    }

    #[cfg(feature = "hermes-aot")]
    fn ingest_js_pipeline_updates(&mut self, event_loop: &ActiveEventLoop) {
        let Some(product) = self.js_product.as_ref() else {
            return;
        };
        let sequence = product.pipeline_sequence();
        if sequence == self.js_pipeline_sequence {
            return;
        }
        let update = match product.drain_pipeline_update() {
            Ok(update) => update,
            Err(error) => {
                log::error!(
                    target: "quajs_native_app::pipeline",
                    "Draining the JavaScript pipeline update failed: {error}"
                );
                self.error = Some(error);
                return;
            }
        };
        #[cfg(qua_desktop_audio_output)]
        if let Some(message) = update
            .messages
            .iter()
            .rev()
            .find(|message| message.event == "audio/select-output")
        {
            self.select_audio_output(&message.payload_json);
        }
        // App lifecycle belongs to the window host. A confirmed engine-side
        // pipeline request tears down the resident session and media resources
        // before closing the OS event loop; the renderer never exits the app.
        if update
            .messages
            .iter()
            .any(|message| message.event == "app/quit")
        {
            self.js_product.take();
            // winit may deliver a queued redraw even after exit() is requested.
            // Detach the shell before teardown so it cannot replay the last
            // projection and recreate the title track and GPU resources.
            if let Some(mut shell) = self.product_shell.take() {
                match shell
                    .window_loop_mut()
                    .runtime_mut()
                    .shutdown_with_media_teardown()
                {
                    Ok(cleanup) => {
                        self.texture_metrics.record_shutdown_cleanup(&cleanup);
                        if let Some(report) = &mut self.report {
                            let renderer = shell.window_loop().runtime().renderer();
                            report.record_media_metrics(
                                &self.texture_metrics,
                                &NativeWindowSmokeAudioMetrics::from_product_backend(
                                    renderer.audio_backend(),
                                ),
                                &NativeWindowSmokeVideoMetrics::from_product_backend(
                                    renderer.video_backend(),
                                ),
                            );
                        }
                        log::info!(
                            "Native application quit: released {} textures and {} font atlases ({} cleanup errors).",
                            self.texture_metrics.shutdown_texture_released_count,
                            self.texture_metrics.shutdown_font_atlas_released_count,
                            self.texture_metrics.shutdown_texture_cleanup_error_count
                                + self.texture_metrics.shutdown_font_atlas_error_count
                                + self.texture_metrics.shutdown_video_frame_texture_error_count,
                        );
                    }
                    Err(error) => {
                        self.fail_and_exit(
                            event_loop,
                            NativeWindowSmokeError::new(format!(
                                "Native application quit cleanup failed: {error}."
                            )),
                        );
                        return;
                    }
                }
            }
            event_loop.exit();
            return;
        }
        if let Some(shell) = self.product_shell.as_mut() {
            if let Err(error) = super::js_product::apply_runtime_bundle_changes(
                shell.window_loop_mut().runtime_mut().host_mut(),
                update.bundle_changes,
            ) {
                log::error!(
                    target: "quajs_native_app::pipeline",
                    "Mounting a runtime package for the renderer failed: {error}"
                );
                self.error = Some(error);
                return;
            }
        }
        if let Some(control) = self.control.as_mut() {
            for message in &update.messages {
                if message.event == "editor/preview/response" {
                    control.editor_response(&message.payload_json);
                }
                if message.event == "editor/preview/error" || message.event == "render/error" {
                    control.editor_error(&message.payload_json);
                }
            }
        }
        let Some(worker) = self.projection_worker.as_ref() else {
            return;
        };
        // Pipeline events are applied on the projection worker thread so the
        // render thread never blocks on JS-shaped projection work.
        if let Err(error) = worker.apply_pipeline_events(update.messages) {
            log::error!(
                target: "quajs_native_app::pipeline",
                "Applying pipeline events on the projection worker failed: {error}"
            );
            self.error = Some(error);
            return;
        }
        self.js_pipeline_sequence = sequence;
        self.renderer_redraw_pending = true;
        self.request_redraw();
    }

    fn apply_product_shell_action(
        &mut self,
        _event_loop: &ActiveEventLoop,
        action: NativeProductAppShellAction,
    ) -> bool {
        if let Some(lifecycle_report) = action.lifecycle_report {
            self.texture_metrics
                .record_lifecycle_sync(&lifecycle_report);
        }
        #[cfg(feature = "hermes-aot")]
        let request_redraw = action.request_redraw && self.js_product.is_none();
        #[cfg(not(feature = "hermes-aot"))]
        let request_redraw = action.request_redraw;
        if request_redraw {
            self.request_redraw();
        }
        true
    }

    fn fail_and_exit(&mut self, event_loop: &ActiveEventLoop, error: NativeWindowSmokeError) {
        log::error!("Fatal native window error, exiting: {error}");
        self.error = Some(error);
        event_loop.exit();
    }
}

#[cfg(feature = "hermes-aot")]
fn is_advance_intent(intent: &quajs_native_runtime::NativeRendererIntent) -> bool {
    if intent.r#type != "user/input_command" {
        return false;
    }
    intent
        .payload_json
        .as_deref()
        .and_then(|payload| serde_json::from_str::<serde_json::Value>(payload).ok())
        .is_some_and(|payload| {
            payload.get("command").and_then(serde_json::Value::as_str) == Some("advance")
                && payload.get("pressed").and_then(serde_json::Value::as_bool) != Some(false)
        })
}

fn persist_frame_capture_artifact(
    capture: &RealWgpuEncodedFrameCapture,
) -> Result<(), NativeWindowSmokeError> {
    let Some(path) = env::var_os("QUA_NATIVE_RENDERER_WINDOW_CAPTURE_PATH") else {
        return Ok(());
    };
    let path = Path::new(&path);
    if path.extension().and_then(|extension| extension.to_str()) != Some("png") {
        return Err(NativeWindowSmokeError::new(
            "Native renderer capture artifact path must end in .png.",
        ));
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| {
            NativeWindowSmokeError::new(format!(
                "Failed to create native renderer capture artifact directory: {error}."
            ))
        })?;
    }
    fs::write(path, &capture.bytes).map_err(|error| {
        NativeWindowSmokeError::new(format!(
            "Failed to write native renderer capture artifact: {error}."
        ))
    })
}
