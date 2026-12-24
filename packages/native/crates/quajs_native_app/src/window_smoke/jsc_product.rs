use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc, RwLock};
use std::thread::JoinHandle;
use std::time::Duration;
use winit::event_loop::EventLoopProxy;

#[cfg(feature = "hermes-aot")]
use quajs_native_runtime::HermesAotEvaluator as ActiveProductEvaluator;
#[cfg(all(not(feature = "hermes-aot"), feature = "javascriptcore"))]
use quajs_native_runtime::JavaScriptCoreEvaluator as ActiveProductEvaluator;
use quajs_native_runtime::{
    JscEvaluationRequest, JscModuleEvaluator, JscModuleExportCallRequest, JscPipelineMessage,
    JscRuntimeModuleKind, JscRuntimeModuleRecord, JscSandboxLimits, NativeAssetReadRequest,
    NativeHostApi, NativeRendererIntent,
};

use super::error::NativeWindowSmokeError;

mod product_storage;

pub(super) const WINDOW_DEV_JSC_APP_ASSET_ENV: &str =
    "QUA_NATIVE_RENDERER_WINDOW_DEV_JSC_APP_ASSET";

const JSC_STARTUP_TIMEOUT: Duration = Duration::from_secs(15);

pub(super) struct NativeWindowJscProduct {
    sender: mpsc::Sender<JscProductCommand>,
    latest: Arc<RwLock<JscProductSnapshot>>,
    pipeline_sequence: Arc<AtomicU64>,
    worker: Option<JoinHandle<()>>,
}

enum JscProductCommand {
    RendererIntent(NativeRendererIntent),
    Shutdown,
}

#[derive(Clone, Debug, Default)]
struct JscProductSnapshot {
    projection_source: Option<Arc<str>>,
    pending_messages: Vec<JscPipelineMessage>,
    error: Option<String>,
}

pub(super) struct JscPipelineUpdate {
    pub(super) projection_source: Arc<str>,
    pub(super) messages: Vec<JscPipelineMessage>,
}

struct JscProductModule {
    evaluator: ActiveProductEvaluator,
    namespace_id: String,
}

enum JscProductSource {
    Asset(JscProductAsset),
    #[cfg(feature = "hermes-aot")]
    LinkedAot {
        expected_manifest_sha256: String,
        expected_unit_count: u32,
        storage_path: Option<std::path::PathBuf>,
    },
}

struct JscProductAsset {
    asset_name: String,
    bundle_name: String,
    code: String,
    bytes: Vec<u8>,
    storage_path: Option<std::path::PathBuf>,
}

#[cfg(all(feature = "hermes-aot", qua_linked_aot_app))]
extern "C" {
    fn qua_aot_units_ptr() -> *const quajs_native_runtime::HermesShUnitCreator;
    fn qua_aot_unit_count() -> u32;
    fn qua_aot_manifest_sha256() -> *const std::os::raw::c_char;
}

impl NativeWindowJscProduct {
    pub(super) fn load<H>(
        host: &H,
        event_loop_proxy: EventLoopProxy<()>,
    ) -> Result<Option<Self>, NativeWindowSmokeError>
    where
        H: NativeHostApi,
    {
        let source = if let Some(delivery) = crate::packaged_app::config()
            .and_then(|app| app.app_delivery.as_ref())
            .filter(|delivery| delivery.mode == "aot-linked")
        {
            #[cfg(feature = "hermes-aot")]
            {
                let storage_path = Some(product_storage::directory().ok_or_else(|| {
                    NativeWindowSmokeError::new("Missing application data directory.")
                })?);
                JscProductSource::LinkedAot {
                    expected_manifest_sha256: delivery
                        .manifest_sha256
                        .clone()
                        .unwrap_or_default(),
                    expected_unit_count: delivery.unit_count.unwrap_or(0),
                    storage_path,
                }
            }
            #[cfg(not(feature = "hermes-aot"))]
            {
                let _ = delivery;
                return Err(NativeWindowSmokeError::new(
                    "AOT-linked packaged application requires the hermes-aot runtime feature.",
                ));
            }
        } else {
            let Some(asset_url) = crate::packaged_app::config()
                .and_then(|app| app.app_asset.as_ref())
                .map(std::ffi::OsString::from)
                .or_else(|| std::env::var_os(WINDOW_DEV_JSC_APP_ASSET_ENV))
            else {
                return Ok(None);
            };
            JscProductSource::Asset(load_product_asset(
                host,
                asset_url.to_string_lossy().as_ref(),
            )?)
        };
        let latest = Arc::new(RwLock::new(JscProductSnapshot::default()));
        let pipeline_sequence = Arc::new(AtomicU64::new(0));
        let (sender, receiver) = mpsc::channel();
        let (startup_sender, startup_receiver) = mpsc::sync_channel(1);
        let worker_latest = latest.clone();
        let worker_pipeline_sequence = pipeline_sequence.clone();
        let worker = std::thread::Builder::new()
            .name("quaengine-jsc".to_string())
            .spawn(move || {
                run_jsc_product_worker(
                    source,
                    receiver,
                    worker_latest,
                    worker_pipeline_sequence,
                    event_loop_proxy,
                    startup_sender,
                )
            })
            .map_err(|error| {
                NativeWindowSmokeError::new(format!(
                    "Failed to start the resident QuaEngine JavaScriptCore thread: {error}."
                ))
            })?;
        startup_receiver
            .recv_timeout(JSC_STARTUP_TIMEOUT)
            .map_err(|error| {
                NativeWindowSmokeError::new(format!(
                    "Resident QuaEngine JavaScriptCore startup did not complete: {error}."
                ))
            })?
            .map_err(NativeWindowSmokeError::new)?;
        Ok(Some(Self {
            sender,
            latest,
            pipeline_sequence,
            worker: Some(worker),
        }))
    }

    pub(super) fn pipeline_sequence(&self) -> u64 {
        self.pipeline_sequence.load(Ordering::Acquire)
    }

    pub(super) fn drain_pipeline_update(
        &self,
    ) -> Result<JscPipelineUpdate, NativeWindowSmokeError> {
        let mut snapshot = self.latest.write().map_err(|_| {
            NativeWindowSmokeError::new(
                "Resident QuaEngine JavaScriptCore pipeline lock was poisoned.",
            )
        })?;
        if let Some(error) = &snapshot.error {
            return Err(NativeWindowSmokeError::new(error.clone()));
        }
        let projection_source = snapshot.projection_source.clone().ok_or_else(|| {
            NativeWindowSmokeError::new(
                "Resident QuaEngine JavaScriptCore has not published a view projection.",
            )
        })?;
        Ok(JscPipelineUpdate {
            projection_source,
            messages: std::mem::take(&mut snapshot.pending_messages),
        })
    }

    pub(super) fn dispatch_renderer_intent(
        &self,
        intent: NativeRendererIntent,
    ) -> Result<(), NativeWindowSmokeError> {
        self.sender
            .send(JscProductCommand::RendererIntent(intent))
            .map_err(|error| {
                NativeWindowSmokeError::new(format!(
                    "Failed to queue renderer intent on the resident QuaEngine JavaScriptCore thread: {error}."
                ))
            })
    }
}

impl Drop for NativeWindowJscProduct {
    fn drop(&mut self) {
        let _ = self.sender.send(JscProductCommand::Shutdown);
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

fn run_jsc_product_worker(
    source: JscProductSource,
    receiver: mpsc::Receiver<JscProductCommand>,
    latest: Arc<RwLock<JscProductSnapshot>>,
    pipeline_sequence: Arc<AtomicU64>,
    event_loop_proxy: EventLoopProxy<()>,
    startup: mpsc::SyncSender<Result<(), String>>,
) {
    let mut module = match JscProductModule::load(source) {
        Ok(module) => module,
        Err(error) => {
            let message = error.to_string();
            publish_error(
                &latest,
                &pipeline_sequence,
                &event_loop_proxy,
                message.clone(),
            );
            let _ = startup.send(Err(message));
            return;
        }
    };
    match module.call_export("bootstrap") {
        Ok(_) => match module.drain_pipeline_messages() {
            Ok(messages) => {
                publish_pipeline_messages(&latest, &pipeline_sequence, &event_loop_proxy, messages);
                if latest
                    .read()
                    .ok()
                    .and_then(|snapshot| snapshot.projection_source.clone())
                    .is_none()
                {
                    let message = "Native JavaScriptCore app did not publish an initial view/update pipeline projection.".to_string();
                    publish_error(
                        &latest,
                        &pipeline_sequence,
                        &event_loop_proxy,
                        message.clone(),
                    );
                    let _ = startup.send(Err(message));
                    return;
                }
                let _ = startup.send(Ok(()));
            }
            Err(error) => {
                let message = error.to_string();
                publish_error(
                    &latest,
                    &pipeline_sequence,
                    &event_loop_proxy,
                    message.clone(),
                );
                let _ = startup.send(Err(message));
                return;
            }
        },
        Err(error) => {
            let message = error.to_string();
            publish_error(
                &latest,
                &pipeline_sequence,
                &event_loop_proxy,
                message.clone(),
            );
            let _ = startup.send(Err(message));
            return;
        }
    }

    loop {
        // Engine timers, promise jobs and committed intents drive this worker.
        // A static engine session owes no 60 Hz JavaScript polling work.
        let command = match module.evaluator.native_job_delay() {
            Ok(Some(delay)) => receiver.recv_timeout(delay),
            Ok(None) => receiver
                .recv()
                .map_err(|_| mpsc::RecvTimeoutError::Disconnected),
            Err(error) => {
                publish_error(
                    &latest,
                    &pipeline_sequence,
                    &event_loop_proxy,
                    jsc_error(error).to_string(),
                );
                break;
            }
        };
        match command {
            Ok(JscProductCommand::RendererIntent(intent)) => {
                let result = module.dispatch_renderer_intent(&intent).and_then(|()| {
                    module.pump_jobs()?;
                    module.drain_pipeline_messages()
                });
                if super::config::native_window_demo_e2e_enabled() {
                    if let Ok(Some(diagnostics)) = module.call_export("getInteractionDiagnostics") {
                        println!("Native JavaScriptCore demo E2E diagnostics: {diagnostics}");
                    }
                }
                match result {
                    Ok(messages) => publish_pipeline_messages(
                        &latest,
                        &pipeline_sequence,
                        &event_loop_proxy,
                        messages,
                    ),
                    Err(error) => publish_error(
                        &latest,
                        &pipeline_sequence,
                        &event_loop_proxy,
                        error.to_string(),
                    ),
                }
            }
            Ok(JscProductCommand::Shutdown) | Err(mpsc::RecvTimeoutError::Disconnected) => break,
            Err(mpsc::RecvTimeoutError::Timeout) => {
                let result = module
                    .pump_jobs()
                    .and_then(|()| module.drain_pipeline_messages());
                match result {
                    Ok(messages) => publish_pipeline_messages(
                        &latest,
                        &pipeline_sequence,
                        &event_loop_proxy,
                        messages,
                    ),
                    Err(error) => publish_error(
                        &latest,
                        &pipeline_sequence,
                        &event_loop_proxy,
                        error.to_string(),
                    ),
                }
            }
        }
    }
    module.destroy();
}

impl JscProductModule {
    fn load(source: JscProductSource) -> Result<Self, NativeWindowSmokeError> {
        let mut evaluator = ActiveProductEvaluator::new().map_err(jsc_error)?;
        let storage_path = match &source {
            JscProductSource::Asset(asset) => asset.storage_path.clone(),
            #[cfg(feature = "hermes-aot")]
            JscProductSource::LinkedAot { storage_path, .. } => storage_path.clone(),
        };
        if let Some(path) = storage_path {
            let mut store = product_storage::ProductStorage::open(&path).map_err(|error| {
                NativeWindowSmokeError::new(format!("Product storage: {error}"))
            })?;
            evaluator
                .install_product_storage(move |op, key, value| store.call(op, key, value))
                .map_err(jsc_error)?;
        }
        let response = match source {
            JscProductSource::Asset(asset) => evaluator
                .evaluate_module(&JscEvaluationRequest {
                    module: JscRuntimeModuleRecord {
                        asset_name: asset.asset_name,
                        bundle_name: asset.bundle_name,
                        package_id: "demo.native.app".to_string(),
                        kind: JscRuntimeModuleKind::Script,
                        code: asset.code,
                        bytes: asset.bytes,
                    },
                    module_graph: Vec::new(),
                    limits: JscSandboxLimits::default(),
                })
                .map_err(jsc_error)?,
            #[cfg(feature = "hermes-aot")]
            JscProductSource::LinkedAot {
                expected_manifest_sha256,
                expected_unit_count,
                ..
            } => {
                #[cfg(qua_linked_aot_app)]
                {
                    let actual_hash = unsafe {
                        let ptr = qua_aot_manifest_sha256();
                        if ptr.is_null() {
                            String::new()
                        } else {
                            std::ffi::CStr::from_ptr(ptr).to_string_lossy().into_owned()
                        }
                    };
                    if actual_hash != expected_manifest_sha256 {
                        return Err(NativeWindowSmokeError::new(format!(
                            "Static Hermes AOT binary manifest hash mismatch (expected {expected_manifest_sha256}, linked {actual_hash})."
                        )));
                    }
                    let count = unsafe { qua_aot_unit_count() };
                    if count != expected_unit_count || count == 0 {
                        return Err(NativeWindowSmokeError::new(format!(
                            "Static Hermes AOT binary unit count mismatch (expected {expected_unit_count}, linked {count})."
                        )));
                    }
                    let units_ptr = unsafe { qua_aot_units_ptr() };
                    if units_ptr.is_null() {
                        return Err(NativeWindowSmokeError::new(
                            "Static Hermes AOT binary exported a null SHUnit table.",
                        ));
                    }
                    let units = unsafe { std::slice::from_raw_parts(units_ptr, count as usize) };
                    evaluator
                        .evaluate_aot_units(units, "qua.native.aot", &JscSandboxLimits::default())
                        .map_err(jsc_error)?
                }
                #[cfg(not(qua_linked_aot_app))]
                {
                    let _ = (expected_manifest_sha256, expected_unit_count);
                    return Err(NativeWindowSmokeError::new(
                        "Static Hermes AOT executable was built without a linked libqua_native_app_aot archive.",
                    ));
                }
            }
        };
        let namespace_id = response.module_namespace_id.ok_or_else(|| {
            NativeWindowSmokeError::new(
                "Native JavaScriptCore demo app did not return a namespace id.",
            )
        })?;
        Ok(Self {
            evaluator,
            namespace_id,
        })
    }

    fn dispatch_renderer_intent(
        &mut self,
        intent: &NativeRendererIntent,
    ) -> Result<(), NativeWindowSmokeError> {
        match self
            .evaluator
            .dispatch_renderer_intent(intent)
            .map_err(jsc_error)?
        {
            true => Ok(()),
            false => Err(NativeWindowSmokeError::new(
                "Native JavaScriptCore demo app did not subscribe to renderer intents.",
            )),
        }
    }

    fn pump_jobs(&mut self) -> Result<(), NativeWindowSmokeError> {
        self.evaluator.pump_native_jobs().map_err(jsc_error)
    }

    fn drain_pipeline_messages(
        &mut self,
    ) -> Result<Vec<JscPipelineMessage>, NativeWindowSmokeError> {
        self.evaluator
            .drain_native_pipeline_messages()
            .map_err(jsc_error)
    }

    fn call_export(&mut self, export_name: &str) -> Result<Option<String>, NativeWindowSmokeError> {
        Ok(self
            .evaluator
            .call_module_export(&JscModuleExportCallRequest {
                module_namespace_id: self.namespace_id.clone(),
                export_name: export_name.to_string(),
                args_json: Some("[]".to_string()),
            })
            .map_err(jsc_error)?
            .value_json)
    }

    fn destroy(&mut self) {
        let _ = self
            .evaluator
            .call_module_export(&JscModuleExportCallRequest {
                module_namespace_id: self.namespace_id.clone(),
                export_name: "destroy".to_string(),
                args_json: Some("[]".to_string()),
            });
    }
}

fn load_product_asset<H>(
    host: &H,
    asset_url: &str,
) -> Result<JscProductAsset, NativeWindowSmokeError>
where
    H: NativeHostApi,
{
    let mounted_bundles = host.list_mounted_bundles().map_err(host_error)?;
    // Use an unscoped read (`bundle_name: None`) so `InMemoryNativeHostApi`
    // resolves `asset_owners` to the eager `startup.qpk` override (or whichever
    // bundle actually owns `appAsset`) without forcing synchronous verification
    // of deferred `content-*.qpk` archives at launch.
    let bytes = host
        .read_asset_bytes(&NativeAssetReadRequest {
            url: asset_url.to_string(),
            bundle_name: None,
            asset_id: None,
        })
        .map_err(host_error)?;
    let code = if asset_url.to_ascii_lowercase().ends_with(".hbc") {
        String::new()
    } else {
        String::from_utf8(bytes.clone()).map_err(|error| {
            NativeWindowSmokeError::new(format!(
                "Native JavaScriptCore demo app asset {asset_url} is not UTF-8: {error}."
            ))
        })?
    };
    Ok(JscProductAsset {
        storage_path: if crate::packaged_app::enabled() {
            Some(product_storage::directory().ok_or_else(|| {
                NativeWindowSmokeError::new("Missing application data directory.")
            })?)
        } else {
            None
        },
        asset_name: asset_url
            .strip_prefix("assets/")
            .unwrap_or(asset_url)
            .to_string(),
        bundle_name: mounted_bundles
            .last()
            .map(|bundle| bundle.name.clone())
            .unwrap_or_else(|| "native-app".to_string()),
        code,
        bytes,
    })
}

fn publish_pipeline_messages(
    latest: &RwLock<JscProductSnapshot>,
    pipeline_sequence: &AtomicU64,
    event_loop_proxy: &EventLoopProxy<()>,
    messages: Vec<JscPipelineMessage>,
) {
    if messages.is_empty() {
        return;
    }
    let projection = messages
        .iter()
        .rev()
        .find(|message| message.event == "view/update")
        .and_then(|message| native_frame_from_view_update(&message.payload_json).ok());
    if let Ok(mut snapshot) = latest.write() {
        let projection_changed = projection.as_ref().is_some_and(|projection| {
            snapshot.projection_source.as_deref() != Some(projection.as_str())
        });
        if let Some(projection) = projection {
            snapshot.projection_source = Some(Arc::<str>::from(projection));
        }
        snapshot.pending_messages.extend(messages);
        snapshot.error = None;
        if projection_changed || !snapshot.pending_messages.is_empty() {
            pipeline_sequence.fetch_add(1, Ordering::Release);
            let _ = event_loop_proxy.send_event(());
        }
    }
}

fn native_frame_from_view_update(payload_json: &str) -> Result<String, serde_json::Error> {
    let payload: serde_json::Value = serde_json::from_str(payload_json)?;
    let view = payload
        .get("view")
        .cloned()
        .unwrap_or(serde_json::Value::Null);
    let layout = view
        .get("layout")
        .cloned()
        .unwrap_or(serde_json::Value::Null);
    serde_json::to_string(&serde_json::json!({
        "layout": layout,
        "view": view,
    }))
}

fn publish_error(
    latest: &RwLock<JscProductSnapshot>,
    pipeline_sequence: &AtomicU64,
    event_loop_proxy: &EventLoopProxy<()>,
    error: String,
) {
    log::error!(target: "quajs_native_app::jsc", "{error}");
    if let Ok(mut snapshot) = latest.write() {
        snapshot.error = Some(error);
        pipeline_sequence.fetch_add(1, Ordering::Release);
        let _ = event_loop_proxy.send_event(());
    }
}

fn host_error(error: quajs_native_runtime::NativeHostApiError) -> NativeWindowSmokeError {
    NativeWindowSmokeError::new(format!(
        "Native JavaScriptCore demo host asset read failed: {}.",
        error.message()
    ))
}

fn jsc_error(error: quajs_native_runtime::JscEvaluationError) -> NativeWindowSmokeError {
    let detail = error.detail.filter(|message| !message.is_empty());
    NativeWindowSmokeError::new(match detail {
        Some(detail) => format!(
            "Native JavaScriptCore app failed: {} {detail}",
            error.message
        ),
        None => format!("Native JavaScriptCore app failed: {}", error.message),
    })
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    use quajs_native_runtime::{
        InMemoryNativeHostApi, NativeHostApiError, NativeMountedBundleInfo,
    };

    use crate::startup::{compile_time_native_app_config, create_native_startup_host_info};

    use super::load_product_asset;

    #[test]
    fn load_product_asset_prefers_eager_startup_bundle_without_opening_deferred_content() {
        let host_info = create_native_startup_host_info(compile_time_native_app_config(), None)
            .expect("host info should build");
        let deferred_loads = Arc::new(AtomicUsize::new(0));
        let deferred_counter = deferred_loads.clone();
        let host = InMemoryNativeHostApi::new(host_info)
            .with_deferred_bundle(
                NativeMountedBundleInfo {
                    name: "main-native-dev".to_string(),
                    logical_name: Some("main".to_string()),
                    version: Some(1),
                    hash: None,
                    runtime_package_id: None,
                },
                &[
                    "assets/scripts/native-app.mjs".to_string(),
                    "assets/images/bg.webp".to_string(),
                ],
                None,
                move || {
                    deferred_counter.fetch_add(1, Ordering::SeqCst);
                    Err(NativeHostApiError::InvalidRequest(
                        "deferred bundle must not load during eager startup".to_string(),
                    ))
                },
            )
            .with_bundle_assets(
                NativeMountedBundleInfo {
                    name: "qua-startup-native-dev".to_string(),
                    logical_name: Some("qua-startup".to_string()),
                    version: Some(1),
                    hash: None,
                    runtime_package_id: None,
                },
                vec![(
                    "assets/scripts/native-app.mjs".to_string(),
                    b"export function bootstrap() { return true; }".to_vec(),
                )],
                None,
            );

        let asset = load_product_asset(&host, "assets/scripts/native-app.mjs")
            .expect("eager startup bundle should satisfy appAsset");

        assert_eq!(deferred_loads.load(Ordering::SeqCst), 0);
        assert_eq!(asset.asset_name, "scripts/native-app.mjs");
        assert_eq!(asset.bundle_name, "qua-startup-native-dev");
        assert_eq!(asset.code, "export function bootstrap() { return true; }");
    }
}
