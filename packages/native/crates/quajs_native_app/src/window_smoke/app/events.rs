use winit::application::ApplicationHandler;
use winit::event::{MouseScrollDelta, WindowEvent};
use winit::event_loop::{ActiveEventLoop, ControlFlow};
use winit::window::WindowId;

use super::NativeWindowSmokeApp;
/// Logical pixels per notched wheel line. Browsers use ~40 px; matching that
/// keeps native scroll speed consistent with the Web demo.
const WHEEL_LINE_LOGICAL_PIXELS: f64 = 40.0;
use crate::product_app_shell::NativeProductAppShellRedrawDecision;
use crate::product_window::{
    NativeProductWindowPhysicalSize, NativeProductWindowPresentFailure,
    NativeProductWindowPresentFailureKind,
};
use crate::window_smoke::config::native_window_interactive;
use crate::window_smoke::frame::window_surface_size;
use crate::window_smoke::input::{pointer_button_from_winit, pointer_phase_from_element_state};

impl ApplicationHandler for NativeWindowSmokeApp {
    fn new_events(&mut self, event_loop: &ActiveEventLoop, cause: winit::event::StartCause) {
        if matches!(cause, winit::event::StartCause::ResumeTimeReached { .. })
            && self.needs_more_frames()
            && !self
                .next_frame_deadline()
                .is_some_and(|t| t > std::time::Instant::now())
        {
            // Hidden editor hosts may never receive RedrawRequested. A control
            // request arriving before the pacing deadline must still be served
            // when that deadline expires, without another client wake-up.
            if !self.first_frame_ready
                || self.is_occluded_fixture()
                || crate::window_smoke::editor_preview::enabled()
            {
                if let Some(shell) = self.product_shell.as_mut() {
                    shell.record_redraw_dispatch_started();
                }
                self.redraw_once_or_schedule_retry(event_loop);
            } else {
                self.request_redraw();
            }
        }
    }

    fn user_event(&mut self, event_loop: &ActiveEventLoop, _event: ()) {
        self.maintain_image_memory();
        if !self.first_frame_ready || crate::window_smoke::editor_preview::enabled() {
            if let Some(control) = &self.control {
                control.take_wake_pending();
            }
            #[cfg(feature = "hermes-aot")]
            self.ingest_js_pipeline_updates(event_loop);
            if event_loop.exiting() {
                return;
            }
            if self.product_shell.is_some()
                && self.needs_more_frames()
                && !self
                    .next_frame_deadline()
                    .is_some_and(|deadline| deadline > std::time::Instant::now())
            {
                if let Some(shell) = self.product_shell.as_mut() {
                    shell.record_redraw_dispatch_started();
                }
                self.redraw_once_or_schedule_retry(event_loop);
            }
            return;
        }
        // Control-channel clients wake the loop after queueing a request;
        // process it on a fresh frame instead of waiting for user input.
        if self
            .control
            .as_ref()
            .is_some_and(|control| control.take_wake_pending())
        {
            self.request_redraw();
        }
        #[cfg(feature = "hermes-aot")]
        {
            self.ingest_js_pipeline_updates(event_loop);
            if event_loop.exiting() {
                return;
            }
            // The projection worker also wakes the loop after publishing a
            // frame. Draw it instead of waiting for the next input event.
            if self
                .projection_worker
                .as_ref()
                .is_some_and(|worker| worker.has_fresh_projection())
            {
                self.request_redraw();
            }
        }
    }

    fn resumed(&mut self, event_loop: &ActiveEventLoop) {
        if let Err(error) = self.initialize(event_loop) {
            self.fail_and_exit(event_loop, error);
            return;
        }
        #[cfg(target_os = "android")]
        if let (Some(window), Some(shell)) = (&self.window, &mut self.product_shell) {
            let runtime = shell.window_loop_mut().runtime_mut();
            if runtime.surface_suspended() {
                let size = window_surface_size(window);
                if let Err(error) = runtime.recreate_window_surface(
                    NativeProductWindowPhysicalSize::new(size.width, size.height),
                ) {
                    self.fail_and_exit(
                        event_loop,
                        crate::window_smoke::NativeWindowSmokeError::new(error.to_string()),
                    );
                    return;
                }
            }
        }
        self.refresh_display(self.window_monitor());
        self.reset_frame_pacing();
        let action = match self.product_shell.as_mut() {
            Some(product_shell) => product_shell.record_resumed(),
            None => return,
        };
        match action {
            Ok(action) => {
                self.apply_product_shell_action(event_loop, action);
            }
            Err(error) => self.fail_and_exit(
                event_loop,
                crate::window_smoke::NativeWindowSmokeError::new(format!(
                    "Native renderer smoke app resume failed: {error}."
                )),
            ),
        }
    }

    fn suspended(&mut self, event_loop: &ActiveEventLoop) {
        if let Err(error) = self.clear_window_input() {
            self.fail_and_exit(event_loop, error);
            return;
        }
        #[cfg(target_os = "android")]
        if let Some(shell) = self.product_shell.as_mut() {
            shell.window_loop_mut().runtime_mut().suspend_surface();
        }
        let action = match self.product_shell.as_mut() {
            Some(product_shell) => product_shell.record_suspended(),
            None => return,
        };
        match action {
            Ok(action) => {
                self.apply_product_shell_action(event_loop, action);
            }
            Err(error) => self.fail_and_exit(
                event_loop,
                crate::window_smoke::NativeWindowSmokeError::new(format!(
                    "Native renderer smoke app suspend failed: {error}."
                )),
            ),
        }
    }

    fn window_event(
        &mut self,
        event_loop: &ActiveEventLoop,
        window_id: WindowId,
        event: WindowEvent,
    ) {
        if self.window.as_ref().map(|window| window.id()) != Some(window_id) {
            return;
        }

        // Android may deliver stale size/input events after TerminateWindow.
        // Resume configures the replacement surface from its current extent.
        #[cfg(target_os = "android")]
        if self
            .product_shell
            .as_ref()
            .is_some_and(|shell| shell.window_loop().runtime().surface_suspended())
            && !matches!(event, WindowEvent::CloseRequested)
        {
            return;
        }

        #[cfg(any(windows, target_os = "macos", target_os = "linux"))]
        if let WindowEvent::KeyboardInput { event, .. } = &event {
            if event.logical_key == winit::keyboard::Key::Named(winit::keyboard::NamedKey::F11)
                && !crate::window_smoke::editor_preview::enabled()
            {
                if event.state.is_pressed() && !event.repeat {
                    if let Some(window) = &self.window {
                        let fullscreen = window.fullscreen().is_none().then(|| {
                            winit::window::Fullscreen::Borderless(window.current_monitor())
                        });
                        window.set_fullscreen(fullscreen);
                        window.request_redraw();
                    }
                }
                return;
            }
        }

        // The OS still shows the previous complete surface while new images
        // prepare. Do not hit-test/advance the not-yet-visible projection.
        // Close, resize, focus and worker wake-ups must remain responsive.
        if self.frame_resources_pending
            && matches!(
                event,
                WindowEvent::CursorMoved { .. }
                    | WindowEvent::Touch(_)
                    | WindowEvent::MouseInput { .. }
                    | WindowEvent::MouseWheel { .. }
                    | WindowEvent::KeyboardInput { .. }
                    | WindowEvent::Ime(_)
            )
        {
            return;
        }

        #[cfg(target_os = "android")]
        if matches!(
            event,
            WindowEvent::KeyboardInput { .. } | WindowEvent::Touch(_)
        ) {
            if let Some(buttons) = self.gamepads.android.current_events() {
                for button in buttons {
                    if let Err(error) = self.handle_gamepad(button) {
                        self.fail_and_exit(event_loop, error);
                        return;
                    }
                }
                return;
            }
        }

        match event {
            WindowEvent::CloseRequested => event_loop.exit(),
            WindowEvent::Resized(size) => {
                #[cfg(target_os = "ios")]
                let size = self
                    .window
                    .as_ref()
                    .map_or(size, |window| window_surface_size(window));
                if let Err(error) = self.resize_surface(size) {
                    self.fail_and_exit(event_loop, error);
                } else {
                    self.record_surface_changed(event_loop);
                }
            }
            WindowEvent::ScaleFactorChanged { .. } => {
                // A scale-factor change usually means the window moved to a
                // different monitor, which may run at a different refresh rate.
                self.refresh_display(self.window_monitor());
                // Winit applies the suggested backing size after this callback.
                // render_once samples the resulting scale and drawable together.
                self.record_surface_changed(event_loop);
            }
            WindowEvent::Moved(_) => {
                let monitor = self.window_monitor();
                if self.current_monitor != monitor {
                    self.refresh_display(monitor);
                }
            }
            WindowEvent::Occluded(occluded) => {
                // The host window is hidden; the editor owns display visibility.
                if !self.first_frame_ready || crate::window_smoke::editor_preview::enabled() {
                    return;
                }
                if occluded {
                    if let Err(error) = self.cancel_window_ime_composition() {
                        self.fail_and_exit(event_loop, error);
                        return;
                    }
                    if let Err(error) = self.clear_window_input() {
                        self.fail_and_exit(event_loop, error);
                        return;
                    }
                }
                // Becoming visible again must not wait out a deadline computed
                // before the occlusion gap.
                if !occluded {
                    self.refresh_display(self.window_monitor());
                    self.reset_frame_pacing();
                }
                self.record_visibility_changed(event_loop, !occluded);
            }
            WindowEvent::CursorMoved { position, .. } => {
                if let Some(window) = &self.window {
                    self.input
                        .update_cursor_position(position, window.scale_factor());
                }
                if let Some(point) = self.input.cursor_client_point() {
                    match self.dispatch_window_pointer_move(point) {
                        Ok(true) => self.request_redraw(),
                        Ok(false) => {}
                        Err(error) => self.fail_and_exit(event_loop, error),
                    }
                    self.update_window_cursor();
                }
            }
            // A drag goes on outside the window, whose moves still arrive.
            WindowEvent::CursorLeft { .. } if self.pointer_is_held() => {}
            WindowEvent::CursorLeft { .. } => {
                let visual_state_changed = self.cancel_window_pointer_interaction();
                self.input.clear_cursor_position();
                if visual_state_changed {
                    self.request_redraw();
                }
            }
            WindowEvent::Focused(focused) => {
                if let Err(error) = self.dispatch_window_focus_event(focused) {
                    self.fail_and_exit(event_loop, error);
                    return;
                }
                if !focused {
                    if let Err(error) = self.cancel_window_ime_composition() {
                        self.fail_and_exit(event_loop, error);
                        return;
                    }
                    if let Err(error) = self.clear_window_input() {
                        self.fail_and_exit(event_loop, error);
                        return;
                    }
                }
                self.record_focus_changed(event_loop, focused);
            }
            WindowEvent::ModifiersChanged(modifiers) => self.modifiers = modifiers.state(),
            WindowEvent::KeyboardInput { event, .. } => {
                self.last_input_at = Some(std::time::Instant::now());
                if let Err(error) = self.dispatch_window_keyboard_event(&event) {
                    self.fail_and_exit(event_loop, error);
                }
            }
            WindowEvent::Ime(event) => {
                if let Err(error) = self.dispatch_window_ime_event(&event) {
                    self.fail_and_exit(event_loop, error);
                }
            }
            WindowEvent::Touch(touch) => {
                if let Err(error) = self.dispatch_window_touch(touch) {
                    self.fail_and_exit(event_loop, error);
                }
            }
            WindowEvent::MouseInput { state, button, .. } => {
                self.last_input_at = Some(std::time::Instant::now());
                let phase = pointer_phase_from_element_state(state);
                let button = pointer_button_from_winit(button);
                match self.dispatch_window_pointer_input(phase, button) {
                    Ok(true) => self.request_redraw(),
                    Ok(false) => {}
                    Err(error) => self.fail_and_exit(event_loop, error),
                }
                self.update_window_cursor();
            }
            WindowEvent::MouseWheel { delta, .. } => {
                let (delta_x, delta_y) = match delta {
                    // A line delta is a notched wheel. Browsers translate one
                    // notch to roughly 40 logical pixels, so match that to keep
                    // native scroll distance comparable to the Web build.
                    MouseScrollDelta::LineDelta(x, y) => (
                        f64::from(x) * WHEEL_LINE_LOGICAL_PIXELS,
                        f64::from(y) * WHEEL_LINE_LOGICAL_PIXELS,
                    ),
                    // A pixel delta is a trackpad/precision device and arrives in
                    // physical pixels, so it needs the same scale-factor divide
                    // the cursor position gets.
                    MouseScrollDelta::PixelDelta(position) => {
                        let scale_factor = self
                            .window
                            .as_ref()
                            .map(|window| window.scale_factor())
                            .unwrap_or(1.0);
                        let scale_factor = if scale_factor > 0.0 {
                            scale_factor
                        } else {
                            1.0
                        };
                        (position.x / scale_factor, position.y / scale_factor)
                    }
                };
                // Wheel y is positive when scrolling up, but scroll offsets grow
                // downward, so the sign flips.
                self.last_input_at = Some(std::time::Instant::now());
                match self.dispatch_window_wheel(-delta_x, -delta_y) {
                    Ok(true) => self.request_redraw(),
                    Ok(false) => {}
                    Err(error) => self.fail_and_exit(event_loop, error),
                }
            }
            WindowEvent::RedrawRequested if !self.can_draw() => {}
            WindowEvent::RedrawRequested => {
                // request_redraw can wake winit before WaitUntil. Coalesce these
                // events until the deadline; new_events requests the owed frame.
                if self
                    .next_frame_deadline()
                    .is_some_and(|deadline| deadline > std::time::Instant::now())
                {
                    return;
                }
                if !self.needs_more_frames() {
                    if native_window_interactive() {
                        return;
                    }
                    event_loop.exit();
                    return;
                }
                if let Some(product_shell) = self.product_shell.as_mut() {
                    product_shell.record_redraw_dispatch_started();
                }
                if self.redraw_once_or_schedule_retry(event_loop) {
                    return;
                }
                // Dev windows stay interactive after a frame that does not
                // schedule another redraw. Smoke runs exit once their target
                // frame count has been reached, while dev runs must wait for
                // user input, resize, or a JavaScript pipeline update.
                if self.demo_e2e.is_finished() || !native_window_interactive() {
                    event_loop.exit();
                }
            }
            _ => {}
        }
    }

    fn about_to_wait(&mut self, event_loop: &ActiveEventLoop) {
        self.maintain_image_memory();
        #[cfg(feature = "hermes-aot")]
        self.ingest_js_pipeline_updates(event_loop);
        if event_loop.exiting() {
            return;
        }
        if let Err(error) = self.tick_window_pointer() {
            self.fail_and_exit(event_loop, error);
            return;
        }
        // Continuous windows sleep until the next frame deadline so the cadence
        // matches the configured target frame rate instead of running as fast as
        // the display refresh rate allows. Windows that owe no frame — hidden,
        // suspended, or a finite run that is done — park in `Wait` and are woken
        // by input, the compositor, or the projection worker.
        let frame_deadline = self
            .next_frame_deadline()
            .filter(|_| self.needs_more_frames());
        let gamepad_deadline = match self.poll_window_gamepads(self.can_draw()) {
            Ok(deadline) => deadline,
            Err(error) => {
                self.fail_and_exit(event_loop, error);
                return;
            }
        };
        let deadline = frame_deadline
            .into_iter()
            .chain(gamepad_deadline)
            .chain(self.pointer_deadline())
            .min();
        event_loop.set_control_flow(deadline.map_or(ControlFlow::Wait, ControlFlow::WaitUntil));
        let action = match self.product_shell.as_mut() {
            Some(product_shell) => product_shell.about_to_wait(),
            None => return,
        };
        self.apply_or_fail_app_shell_action(
            event_loop,
            action,
            "Native renderer smoke idle lifecycle handling failed",
        );
    }
}

impl NativeWindowSmokeApp {
    fn can_draw(&self) -> bool {
        self.is_occluded_fixture()
            || self
                .product_shell
                .as_ref()
                .is_some_and(|shell| shell.app_loop().can_request_redraw())
    }

    fn needs_more_frames(&self) -> bool {
        if !self.can_draw() || self.demo_e2e.is_finished() {
            return false;
        }
        #[cfg(feature = "hermes-aot")]
        if self.js_product.is_some() {
            let product_needs_frames = self
                .product_shell
                .as_ref()
                .is_some_and(|shell| shell.needs_more_frames());
            return native_window_interactive()
                || product_needs_frames
                || self.renderer_redraw_pending
                || self.renderer_local_work_active
                || self
                    .product_shell
                    .as_ref()
                    .is_some_and(|shell| shell.window_loop().has_active_interaction_transition())
                || self.demo_e2e.is_running();
        }
        if self.demo_e2e.is_running() {
            return true;
        }
        let product_needs_frames = self
            .product_shell
            .as_ref()
            .map(|product_shell| product_shell.needs_more_frames())
            .unwrap_or(true);
        product_needs_frames
    }

    fn redraw_once_or_schedule_retry(&mut self, event_loop: &ActiveEventLoop) -> bool {
        match self.render_once() {
            Ok(report) => {
                self.report = Some(report);
                let action = match self.product_shell.as_mut() {
                    Some(product_shell) => product_shell.record_frame_completed(),
                    None => return false,
                };
                match action {
                    Ok(action) => {
                        self.apply_product_shell_action(event_loop, action);
                        // Continuous mode defers its redraw to about_to_wait.
                        // Resource preparation and partial fixture runs still
                        // owe frames even when this action schedules none.
                        let more = self.needs_more_frames();
                        if !more && (self.demo_e2e.is_finished() || !native_window_interactive()) {
                            event_loop.exit();
                        }
                        more
                    }
                    Err(error) => {
                        self.fail_and_exit(
                            event_loop,
                            crate::window_smoke::NativeWindowSmokeError::new(format!(
                                "Native renderer smoke frame completion failed: {error}."
                            )),
                        );
                        false
                    }
                }
            }
            Err(error) => self.handle_redraw_failure(event_loop, error),
        }
    }

    fn handle_redraw_failure(
        &mut self,
        event_loop: &ActiveEventLoop,
        error: crate::window_smoke::NativeWindowSmokeError,
    ) -> bool {
        if let Some(product_frame) = error.product_frame().cloned() {
            self.record_product_frame_texture_metrics(&product_frame);
        }
        let recovery_size = self.window.as_ref().map(|window| {
            let size = window_surface_size(window);
            NativeProductWindowPhysicalSize::new(size.width, size.height)
        });
        let Some(product_shell) = self.product_shell.as_mut() else {
            log::error!("Redraw failed with no product shell to recover through: {error}");
            self.error = Some(error);
            return false;
        };
        let present_failure = error
            .present_failure()
            .cloned()
            .unwrap_or_else(|| NativeProductWindowPresentFailure::from_message(error.to_string()));
        match product_shell.handle_redraw_failure(&present_failure, recovery_size) {
            Ok(NativeProductAppShellRedrawDecision::RetryRedraw { action, .. }) => {
                let progressed = action.request_redraw || action.lifecycle_report.is_some();
                self.apply_product_shell_action(event_loop, action) && progressed
            }
            Ok(NativeProductAppShellRedrawDecision::Fail { .. }) => {
                if native_window_interactive()
                    && matches!(
                        present_failure.kind(),
                        NativeProductWindowPresentFailureKind::Occluded
                            | NativeProductWindowPresentFailureKind::Timeout
                    )
                {
                    return true;
                }
                log::error!(
                    "Surface present failed unrecoverably (kind={:?}): {error}",
                    present_failure.kind()
                );
                self.error = Some(error);
                // A hidden startup window cannot leave a failed preparation
                // loop running invisibly; fatal presentation failures also end
                // the app instead of retrying the same broken frame forever.
                event_loop.exit();
                false
            }
            Err(recovery_error) => {
                event_loop.exit();
                log::error!("Surface recovery failed: {recovery_error}");
                self.error = Some(crate::window_smoke::NativeWindowSmokeError::new(format!(
                    "Failed to recover native renderer smoke product window surface: {recovery_error}."
                )));
                false
            }
        }
    }

    fn record_surface_changed(&mut self, event_loop: &ActiveEventLoop) {
        let action = match self.product_shell.as_mut() {
            Some(product_shell) => product_shell.record_surface_changed(),
            None => return,
        };
        self.apply_or_fail_app_shell_action(
            event_loop,
            action,
            "Native renderer smoke surface-change handling failed",
        );
    }

    fn record_visibility_changed(&mut self, event_loop: &ActiveEventLoop, visible: bool) {
        let action = match self.product_shell.as_mut() {
            Some(product_shell) => product_shell.record_visibility_changed(visible),
            None => return,
        };
        self.apply_or_fail_app_shell_action(
            event_loop,
            action,
            "Native renderer smoke visibility handling failed",
        );
    }

    fn record_focus_changed(&mut self, event_loop: &ActiveEventLoop, focused: bool) {
        let action = match self.product_shell.as_mut() {
            Some(product_shell) => product_shell.record_focus_changed(focused),
            None => return,
        };
        self.apply_or_fail_app_shell_action(
            event_loop,
            action,
            "Native renderer smoke focus handling failed",
        );
    }

    fn apply_or_fail_app_shell_action(
        &mut self,
        event_loop: &ActiveEventLoop,
        action: Result<
            crate::product_app_shell::NativeProductAppShellAction,
            crate::product_window_loop::NativeProductWindowLoopError,
        >,
        label: &str,
    ) {
        match action {
            Ok(action) => {
                self.apply_product_shell_action(event_loop, action);
            }
            Err(error) => self.fail_and_exit(
                event_loop,
                crate::window_smoke::NativeWindowSmokeError::new(format!("{label}: {error}.")),
            ),
        }
    }
}
