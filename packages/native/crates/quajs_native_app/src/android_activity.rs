use std::ffi::CString;
use std::io::{self, Read};
use std::path::Path;
use std::sync::Mutex;
use winit::error::EventLoopError;
use winit::event_loop::EventLoop;
use winit::platform::android::{activity::AndroidApp, EventLoopBuilderExtAndroid};

static ACTIVITY: Mutex<Option<AndroidApp>> = Mutex::new(None);

// The event loop belongs to the activity thread. Asset workers may clone the
// AndroidApp handle to open independently verified APK resources.
#[no_mangle]
fn android_main(app: AndroidApp) {
    *ACTIVITY.lock().unwrap() = Some(app);
    let _ = crate::logging::init_native_logging();
    if let Err(error) = crate::run() {
        eprintln!("QuaEngine startup failed: {error}");
    }
    ACTIVITY.lock().unwrap().take();
}

pub fn event_loop() -> Result<EventLoop<()>, EventLoopError> {
    EventLoop::builder()
        .with_android_app(
            ACTIVITY
                .lock()
                .unwrap()
                .as_ref()
                .expect("NativeActivity app thread")
                .clone(),
        )
        .build()
}

pub fn private_data_directory() -> Option<std::path::PathBuf> {
    ACTIVITY.lock().ok()?.as_ref()?.internal_data_path()
}

pub fn read_asset(path: &Path) -> io::Result<Vec<u8>> {
    let path = CString::new(path.as_os_str().as_encoded_bytes())?;
    let activity = ACTIVITY
        .lock()
        .unwrap()
        .clone()
        .ok_or_else(|| io::Error::other("NativeActivity is closed"))?;
    let manager = activity.asset_manager();
    let mut asset = manager.open(&path).ok_or_else(|| {
        io::Error::new(io::ErrorKind::NotFound, path.to_string_lossy().into_owned())
    })?;
    if asset.length() > 1024 * 1024 * 1024 {
        return Err(io::Error::other("Packaged resource exceeds 1 GiB"));
    }
    let mut bytes = Vec::with_capacity(asset.length());
    asset.read_to_end(&mut bytes)?;
    Ok(bytes)
}
