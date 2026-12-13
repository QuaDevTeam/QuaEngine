use winit::window::WindowAttributes;

#[cfg(target_os = "macos")]
pub(super) fn apply(attributes: WindowAttributes) -> WindowAttributes {
    use std::{ffi::CString, os::unix::ffi::OsStrExt};
    if !crate::packaged_app::enabled() {
        if let Some(path) = std::env::var_os("QUA_NATIVE_DEV_ICON") {
            unsafe extern "C" {
                fn qua_dev_dock_icon(path: *const std::ffi::c_char);
            }
            if let Ok(path) = CString::new(path.as_bytes()) {
                // SAFETY: Called on the AppKit event loop; the string lives through the call.
                unsafe { qua_dev_dock_icon(path.as_ptr()) };
            }
        }
    }
    attributes
}

#[cfg(any(windows, target_os = "linux"))]
fn png_icon(path: &std::path::Path) -> Option<winit::window::Icon> {
    let image = image::open(path).ok()?.into_rgba8();
    let (width, height) = image.dimensions();
    winit::window::Icon::from_rgba(image.into_raw(), width, height).ok()
}

#[cfg(any(windows, target_os = "linux"))]
pub(super) fn apply(attributes: WindowAttributes) -> WindowAttributes {
    #[cfg(windows)]
    use winit::platform::windows::{IconExtWindows, WindowAttributesExtWindows};
    let icon = if crate::packaged_app::enabled() {
        #[cfg(windows)]
        {
            winit::window::Icon::from_resource(1, None).ok()
        }
        #[cfg(target_os = "linux")]
        {
            crate::packaged_app::config()
                .and_then(|app| png_icon(&app.resources.join("icons/icon.png")))
        }
    } else {
        std::env::var_os("QUA_NATIVE_DEV_ICON")
            .as_deref()
            .and_then(|path| png_icon(path.as_ref()))
    };
    #[cfg(windows)]
    let attributes = attributes.with_taskbar_icon(icon.clone());
    #[cfg(target_os = "linux")]
    let attributes = {
        use winit::platform::wayland::WindowAttributesExtWayland;
        let id = crate::startup::compile_time_native_app_config().bundle_id;
        attributes.with_name(&id, &id)
    };
    attributes.with_window_icon(icon)
}
