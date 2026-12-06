use winit::dpi::PhysicalSize;

use super::config::{
    load_window_smoke_target_frame_count, native_window_smoke_enabled, DEFAULT_WINDOW_SMOKE_FRAME,
    WINDOW_SMOKE_ENV, WINDOW_SMOKE_FRAMES_ENV,
};
use super::frame::{
    frame_json_for_window, normalized_physical_size, normalized_scale_factor,
    window_frame_dimensions,
};
use super::report::NativeWindowSmokeReport;
use crate::product_window::{
    NativeProductWindowPresentFailure, NativeProductWindowPresentFailureKind,
};

#[test]
fn smoke_env_ignores_absent_false_and_zero_values() {
    std::env::remove_var(WINDOW_SMOKE_ENV);
    assert!(!native_window_smoke_enabled());

    std::env::set_var(WINDOW_SMOKE_ENV, "0");
    assert!(!native_window_smoke_enabled());

    std::env::set_var(WINDOW_SMOKE_ENV, "false");
    assert!(!native_window_smoke_enabled());

    std::env::set_var(WINDOW_SMOKE_ENV, "1");
    assert!(native_window_smoke_enabled());

    std::env::remove_var(WINDOW_SMOKE_ENV);
}

#[test]
fn target_frame_count_defaults_clamps_and_accepts_positive_values() {
    std::env::remove_var(WINDOW_SMOKE_FRAMES_ENV);
    assert_eq!(load_window_smoke_target_frame_count(), 1);

    for value in ["", "0", "false", "not-a-number"] {
        std::env::set_var(WINDOW_SMOKE_FRAMES_ENV, value);
        assert_eq!(load_window_smoke_target_frame_count(), 1);
    }

    std::env::set_var(WINDOW_SMOKE_FRAMES_ENV, "3");
    assert_eq!(load_window_smoke_target_frame_count(), 3);

    std::env::set_var(WINDOW_SMOKE_FRAMES_ENV, "9999");
    assert_eq!(load_window_smoke_target_frame_count(), 120);

    std::env::remove_var(WINDOW_SMOKE_FRAMES_ENV);
}

#[test]
fn frame_json_for_window_rewrites_container_only() {
    let json = frame_json_for_window(
        DEFAULT_WINDOW_SMOKE_FRAME,
        crate::window_smoke::frame::window_frame_dimensions(
            winit::dpi::PhysicalSize::new(960, 540),
            2.0,
        ),
    )
    .expect("frame JSON should serialize");
    let value: serde_json::Value = serde_json::from_str(&json).expect("frame JSON parses");

    assert_eq!(value["container"]["width"], 480.0);
    assert_eq!(value["container"]["height"], 270.0);
    assert_eq!(value["container"]["devicePixelRatio"], 2.0);
    assert_eq!(value["layout"]["preset"], "landscape");
    assert_eq!(
        value["view"]["ui"]["overlays"][0]["elementId"],
        "compiled-menu"
    );
}

#[test]
fn normalizes_invalid_window_measurements() {
    assert_eq!(
        normalized_physical_size(PhysicalSize::new(0, 0)),
        PhysicalSize::new(1, 1)
    );
    assert_eq!(normalized_scale_factor(0.0), 1.0);
    assert_eq!(normalized_scale_factor(f64::NAN), 1.0);
    assert_eq!(normalized_scale_factor(2.0), 2.0);
}

#[test]
fn derives_window_frame_dimensions_from_physical_size_and_scale() {
    let dimensions = window_frame_dimensions(PhysicalSize::new(1920, 1080), 2.0);
    assert_eq!(dimensions.physical_size, PhysicalSize::new(1920, 1080));
    assert_eq!(dimensions.logical_width, 960.0);
    assert_eq!(dimensions.logical_height, 540.0);
    assert_eq!(dimensions.device_pixel_ratio, 2.0);
}

#[test]
fn classifies_surface_present_errors_for_recovery_policy() {
    let cases = [
        (
            "Native renderer smoke surface present failed: InvalidOperationOrder: cannot present frame because surface is occluded.",
            NativeProductWindowPresentFailureKind::Occluded,
        ),
        (
            "Native renderer smoke surface present failed: InvalidOperationOrder: cannot present frame because surface acquisition timed out.",
            NativeProductWindowPresentFailureKind::Timeout,
        ),
        (
            "Native renderer smoke surface present failed: InvalidOperationOrder: cannot present frame because surface was lost.",
            NativeProductWindowPresentFailureKind::Lost,
        ),
        (
            "Native renderer smoke surface present failed: InvalidOperationOrder: cannot present frame because surface configuration is outdated.",
            NativeProductWindowPresentFailureKind::Outdated,
        ),
        (
            "Native renderer smoke surface present failed: InvalidOperationOrder: cannot present frame because surface acquisition failed validation.",
            NativeProductWindowPresentFailureKind::Validation,
        ),
        (
            "Native renderer smoke surface present failed: device removed.",
            NativeProductWindowPresentFailureKind::DeviceLost,
        ),
        (
            "Native renderer smoke surface present failed: OutOfMemory.",
            NativeProductWindowPresentFailureKind::OutOfMemory,
        ),
    ];

    for (message, kind) in cases {
        assert_eq!(
            NativeProductWindowPresentFailure::from_message(message).kind(),
            kind
        );
    }
}

#[test]
fn window_smoke_report_serializes_texture_lifecycle_metrics() {
    let report = NativeWindowSmokeReport {
        adapter_name: "test-adapter".to_string(),
        display_color_space: None,
        display_hdr_available: None,
        current_edr_headroom: None,
        display_sdr_white_scale: None,
        output_color_space: "srgb".to_string(),
        backend: "wgpu".to_string(),
        surface_format: "Rgba8UnormSrgb".to_string(),
        present_mode: "Fifo".to_string(),
        present_status: "Presented".to_string(),
        presented: true,
        display_refresh_millihertz: Some(144_000),
        borderless_fullscreen: true,
        refresh_range_millihertz: Some((48_000, 144_000)),
        variable_refresh_enabled: Some(true),
        requested_frame_rate: None,
        effective_frame_rate: 60.0,
        present_attempt_count: 1,
        target_frame_count: 2,
        rendered_frame_count: 2,
        resize_count: 0,
        surface_recovery_count: 0,
        surface_recovery_attempt_count: 2,
        surface_recovery_success_count: 1,
        surface_recovery_missing_size_count: 1,
        surface_recovery_error_count: 0,
        device_recovery_count: 1,
        device_recovery_attempt_count: 1,
        device_recovery_success_count: 1,
        device_recovery_missing_size_count: 0,
        device_recovery_error_count: 0,
        present_failure_count: 3,
        recoverable_surface_failure_count: 2,
        recoverable_device_failure_count: 1,
        last_present_failure_kind: Some("recoverable-surface".to_string()),
        last_surface_present_failure_kind: Some("outdated".to_string()),
        last_recovery_action: Some("recover-device".to_string()),
        last_surface_recovery_status: Some("reconfigured".to_string()),
        last_device_recovery_status: Some("device-rebuilt".to_string()),
        texture_upload_pending_request_count: 0,
        texture_upload_already_resident_count: 2,
        texture_upload_uploaded_count: 2,
        texture_upload_error_count: 0,
        texture_upload_resubmit_count: 1,
        resubmitted_after_texture_upload: true,
        font_atlas_uploaded_count: 2,
        font_atlas_error_count: 0,
        font_atlas_text_draw_count: 3,
        shaped_text_draw_count: 2,
        bitmap_text_draw_count: 0,
        font_atlas_resource_ids: vec!["fonts:Noto Sans@64".to_string()],
        linear_sampled_texture_bind_group_count: 4,
        nearest_sampled_texture_bind_group_count: 0,
        texture_lifecycle_sync_count: 1,
        texture_lifecycle_initial_sync_count: 1,
        texture_lifecycle_observed_bundle_count: 2,
        texture_lifecycle_tracked_package_count: 2,
        texture_lifecycle_blocked_package_count: 0,
        texture_lifecycle_release_attempt_count: 0,
        texture_lifecycle_released_package_count: 0,
        texture_lifecycle_texture_cleanup_error_count: 0,
        texture_shutdown_count: 1,
        texture_shutdown_released_resource_count: 3,
        texture_shutdown_host_cleanup_count: 3,
        texture_shutdown_released_count: 2,
        texture_shutdown_cleanup_error_count: 0,
        texture_shutdown_video_frame_texture_uploaded_count: 1,
        texture_shutdown_video_frame_texture_released_count: 2,
        texture_shutdown_video_frame_texture_error_count: 0,
        texture_shutdown_font_atlas_uploaded_count: 3,
        texture_shutdown_font_atlas_released_count: 4,
        texture_shutdown_font_atlas_error_count: 1,
        audio_backend_applied_plan_count: 1,
        audio_backend_applied_command_count: 2,
        audio_backend_active_track_count: 0,
        audio_backend_peak_active_track_count: 1,
        video_backend_loaded_asset_count: 3,
        video_backend_resident_asset_count: 1,
        video_backend_applied_plan_count: 4,
        video_backend_applied_command_count: 5,
        video_backend_active_stream_count: 1,
        video_backend_decoded_stream_count: 2,
        video_backend_decode_failure_count: 1,
        video_backend_missing_asset_count: 1,
        video_backend_published_frame_count: 2,
        video_backend_pending_frame_count: 0,
        video_backend_released_texture_count: 1,
        video_backend_pending_release_count: 0,
        pointer_event_count: 0,
        pointer_dispatch_count: 0,
        pointer_intent_emit_count: 1,
        pointer_probe_count: 1,
        pointer_cancel_count: 0,
        pointer_last_intent_type: Some("ui/intent".to_string()),
        focus_gain_count: 0,
        focus_loss_count: 0,
        focus_intent_emit_count: 0,
        keyboard_event_count: 0,
        keyboard_press_count: 0,
        keyboard_release_count: 0,
        keyboard_repeat_count: 0,
        keyboard_intent_emit_count: 0,
        ime_event_count: 0,
        ime_enabled_count: 0,
        ime_disabled_count: 0,
        ime_preedit_count: 0,
        ime_commit_count: 0,
        ime_intent_emit_count: 0,
        ime_composition_active: false,
        ime_last_text_byte_count: None,
        ime_last_cursor_start: None,
        ime_last_cursor_end: None,
        app_lifecycle_state: "running".to_string(),
        app_focused: true,
        app_visible: true,
        app_redraw_pending: false,
        app_resume_count: 1,
        app_suspend_count: 0,
        app_visibility_change_count: 0,
        app_lifecycle_tick_request_count: 1,
        app_redraw_request_count: 2,
        last_resize_physical_width: None,
        last_resize_physical_height: None,
        logical_width: 960.0,
        logical_height: 540.0,
        physical_width: 1920,
        physical_height: 1080,
        device_pixel_ratio: 2.0,
        revision: 1,
        pass_count: 1,
        batch_count: 1,
        command_count: 1,
        submitted_command_buffer_count: 1,
        frame_capture_mime_type: Some("image/png".to_string()),
        frame_capture_byte_count: 12,
        frame_capture_width: Some(1920),
        frame_capture_height: Some(1080),
        frame_capture_png_signature_valid: true,
        frame_capture_visible_pixel_count: 2_073_600,
        frame_capture_colored_pixel_count: 320_000,
    };

    let value = serde_json::to_value(report).expect("report should serialize");

    assert_eq!(value["borderlessFullscreen"], true);
    assert_eq!(value["variableRefreshEnabled"], true);
    assert_eq!(
        value["refreshRangeMillihertz"],
        serde_json::json!([48_000, 144_000])
    );
    assert_eq!(value["targetFrameCount"], 2);
    assert_eq!(value["renderedFrameCount"], 2);
    assert_eq!(value["surfaceRecoveryAttemptCount"], 2);
    assert_eq!(value["surfaceRecoverySuccessCount"], 1);
    assert_eq!(value["surfaceRecoveryMissingSizeCount"], 1);
    assert_eq!(value["surfaceRecoveryErrorCount"], 0);
    assert_eq!(value["deviceRecoveryCount"], 1);
    assert_eq!(value["deviceRecoveryAttemptCount"], 1);
    assert_eq!(value["deviceRecoverySuccessCount"], 1);
    assert_eq!(value["deviceRecoveryMissingSizeCount"], 0);
    assert_eq!(value["deviceRecoveryErrorCount"], 0);
    assert_eq!(value["presentFailureCount"], 3);
    assert_eq!(value["recoverableSurfaceFailureCount"], 2);
    assert_eq!(value["recoverableDeviceFailureCount"], 1);
    assert_eq!(value["lastPresentFailureKind"], "recoverable-surface");
    assert_eq!(value["lastSurfacePresentFailureKind"], "outdated");
    assert_eq!(value["lastRecoveryAction"], "recover-device");
    assert_eq!(value["lastSurfaceRecoveryStatus"], "reconfigured");
    assert_eq!(value["lastDeviceRecoveryStatus"], "device-rebuilt");
    assert_eq!(value["textureLifecycleSyncCount"], 1);
    assert_eq!(value["textureLifecycleInitialSyncCount"], 1);
    assert_eq!(value["textureLifecycleObservedBundleCount"], 2);
    assert_eq!(value["textureLifecycleTrackedPackageCount"], 2);
    assert_eq!(value["textureLifecycleBlockedPackageCount"], 0);
    assert_eq!(value["textureLifecycleReleaseAttemptCount"], 0);
    assert_eq!(value["textureLifecycleReleasedPackageCount"], 0);
    assert_eq!(value["textureLifecycleTextureCleanupErrorCount"], 0);
    assert_eq!(value["textureShutdownCount"], 1);
    assert_eq!(value["textureShutdownReleasedResourceCount"], 3);
    assert_eq!(value["textureShutdownHostCleanupCount"], 3);
    assert_eq!(value["textureShutdownReleasedCount"], 2);
    assert_eq!(value["textureShutdownCleanupErrorCount"], 0);
    assert_eq!(value["textureShutdownVideoFrameTextureUploadedCount"], 1);
    assert_eq!(value["textureShutdownVideoFrameTextureReleasedCount"], 2);
    assert_eq!(value["textureShutdownVideoFrameTextureErrorCount"], 0);
    assert_eq!(value["textureShutdownFontAtlasUploadedCount"], 3);
    assert_eq!(value["textureShutdownFontAtlasReleasedCount"], 4);
    assert_eq!(value["textureShutdownFontAtlasErrorCount"], 1);
    assert_eq!(value["fontAtlasUploadedCount"], 2);
    assert_eq!(value["fontAtlasErrorCount"], 0);
    assert_eq!(value["fontAtlasTextDrawCount"], 3);
    assert_eq!(value["shapedTextDrawCount"], 2);
    assert_eq!(value["bitmapTextDrawCount"], 0);
    assert!(value["fontAtlasResourceIds"][0]
        .as_str()
        .unwrap_or("")
        .starts_with("fonts:Noto Sans@"));
    assert_eq!(value["linearSampledTextureBindGroupCount"], 4);
    assert_eq!(value["nearestSampledTextureBindGroupCount"], 0);
    assert_eq!(value["audioBackendAppliedPlanCount"], 1);
    assert_eq!(value["audioBackendAppliedCommandCount"], 2);
    assert_eq!(value["audioBackendActiveTrackCount"], 0);
    assert_eq!(value["audioBackendPeakActiveTrackCount"], 1);
    assert_eq!(value["videoBackendLoadedAssetCount"], 3);
    assert_eq!(value["videoBackendResidentAssetCount"], 1);
    assert_eq!(value["videoBackendAppliedPlanCount"], 4);
    assert_eq!(value["videoBackendAppliedCommandCount"], 5);
    assert_eq!(value["videoBackendActiveStreamCount"], 1);
    assert_eq!(value["videoBackendDecodedStreamCount"], 2);
    assert_eq!(value["videoBackendDecodeFailureCount"], 1);
    assert_eq!(value["videoBackendMissingAssetCount"], 1);
    assert_eq!(value["videoBackendPublishedFrameCount"], 2);
    assert_eq!(value["videoBackendPendingFrameCount"], 0);
    assert_eq!(value["videoBackendReleasedTextureCount"], 1);
    assert_eq!(value["videoBackendPendingReleaseCount"], 0);
    assert_eq!(value["pointerCancelCount"], 0);
    assert_eq!(value["focusGainCount"], 0);
    assert_eq!(value["focusLossCount"], 0);
    assert_eq!(value["focusIntentEmitCount"], 0);
    assert_eq!(value["keyboardEventCount"], 0);
    assert_eq!(value["keyboardPressCount"], 0);
    assert_eq!(value["keyboardReleaseCount"], 0);
    assert_eq!(value["keyboardRepeatCount"], 0);
    assert_eq!(value["keyboardIntentEmitCount"], 0);
    assert_eq!(value["imeEventCount"], 0);
    assert_eq!(value["imeEnabledCount"], 0);
    assert_eq!(value["imeDisabledCount"], 0);
    assert_eq!(value["imePreeditCount"], 0);
    assert_eq!(value["imeCommitCount"], 0);
    assert_eq!(value["imeIntentEmitCount"], 0);
    assert_eq!(value["imeCompositionActive"], false);
    assert!(value["imeLastTextByteCount"].is_null());
    assert!(value["imeLastCursorStart"].is_null());
    assert!(value["imeLastCursorEnd"].is_null());
    assert_eq!(value["appLifecycleState"], "running");
    assert_eq!(value["appFocused"], true);
    assert_eq!(value["appVisible"], true);
    assert_eq!(value["appRedrawPending"], false);
    assert_eq!(value["appResumeCount"], 1);
    assert_eq!(value["appSuspendCount"], 0);
    assert_eq!(value["appVisibilityChangeCount"], 0);
    assert_eq!(value["appLifecycleTickRequestCount"], 1);
    assert_eq!(value["appRedrawRequestCount"], 2);
    assert_eq!(value["frameCaptureMimeType"], "image/png");
    assert_eq!(value["frameCaptureByteCount"], 12);
    assert_eq!(value["frameCaptureWidth"], 1920);
    assert_eq!(value["frameCaptureHeight"], 1080);
    assert_eq!(value["frameCapturePngSignatureValid"], true);
    assert_eq!(value["frameCaptureVisiblePixelCount"], 2_073_600);
    assert_eq!(value["frameCaptureColoredPixelCount"], 320_000);
}
