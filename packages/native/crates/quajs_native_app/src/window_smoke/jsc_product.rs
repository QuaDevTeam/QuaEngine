use std::collections::BTreeMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex, RwLock};
use std::thread::JoinHandle;
use std::time::Duration;
use winit::event_loop::EventLoopProxy;

#[cfg(feature = "hermes-aot")]
use quajs_native_runtime::HermesAotEvaluator as ActiveProductEvaluator;
#[cfg(all(not(feature = "hermes-aot"), feature = "javascriptcore"))]
use quajs_native_runtime::JavaScriptCoreEvaluator as ActiveProductEvaluator;
use quajs_native_runtime::{
    InMemoryNativeHostApi, JscEvaluationRequest, JscModuleEvaluator, JscModuleExportCallRequest,
    JscPipelineMessage, JscRuntimeModuleKind, JscRuntimeModuleRecord, JscSandboxLimits,
    NativeAssetReadRequest, NativeHostApi, NativeMountedBundleInfo, NativeRendererIntent,
};

use super::error::NativeWindowSmokeError;

mod product_storage;
#[cfg(feature = "hermes-aot")]
mod resident_host;

/// Path of the Hermes bytecode that a development window runs. Packaged apps ignore it.
pub(super) const WINDOW_DEV_APP_BYTECODE_ENV: &str = "QUA_NATIVE_RENDERER_WINDOW_DEV_APP_BYTECODE";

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
    pending_bundle_changes: Vec<RuntimeBundleChange>,
    error: Option<String>,
}

pub(super) struct JscPipelineUpdate {
    pub(super) projection_source: Arc<str>,
    pub(super) messages: Vec<JscPipelineMessage>,
    /// Apply these before the messages, which may show the new assets.
    pub(super) bundle_changes: Vec<RuntimeBundleChange>,
}

/// A runtime package the app mounted or unmounted. The window thread owns the assets the
/// renderer reads, so it applies the change.
#[derive(Clone, Debug)]
#[cfg_attr(not(feature = "hermes-aot"), allow(dead_code))]
pub(super) enum RuntimeBundleChange {
    Mount {
        bundle: NativeMountedBundleInfo,
        assets: BTreeMap<String, Arc<[u8]>>,
        texture_suffix: Option<&'static str>,
    },
    Unmount(String),
}

pub(super) fn apply_runtime_bundle_changes(
    host: &mut InMemoryNativeHostApi,
    changes: Vec<RuntimeBundleChange>,
) -> Result<(), NativeWindowSmokeError> {
    for change in changes {
        match change {
            RuntimeBundleChange::Mount {
                bundle,
                assets,
                texture_suffix,
            } => host
                .mount_runtime_bundle(bundle, assets, texture_suffix)
                .map_err(host_error)?,
            RuntimeBundleChange::Unmount(name) => {
                host.unmount_runtime_bundle(&name);
            }
        }
    }
    Ok(())
}

struct JscPipelineBatch {
    messages: Vec<JscPipelineMessage>,
    bundle_changes: Vec<RuntimeBundleChange>,
}

struct JscProductModule {
    evaluator: ActiveProductEvaluator,
    namespace_id: String,
    bundle_changes: Arc<Mutex<Vec<RuntimeBundleChange>>>,
}

enum JscProductSource {
    /// JavaScript text in a packaged app that runs on JavaScriptCore.
    Asset(JscProductAsset),
    #[cfg(feature = "hermes-aot")]
    Bytecode {
        bytes: std::borrow::Cow<'static, [u8]>,
        /// Missing in a development window, which keeps its state in memory.
        packaged: Option<PackagedServices>,
    },
}

#[cfg(feature = "hermes-aot")]
struct PackagedServices {
    storage_path: std::path::PathBuf,
    host: Box<resident_host::ResidentHost>,
    bundle_changes: Arc<Mutex<Vec<RuntimeBundleChange>>>,
}

struct JscProductAsset {
    asset_name: String,
    bundle_name: String,
    code: String,
    bytes: Vec<u8>,
    storage_path: std::path::PathBuf,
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
            .filter(|delivery| delivery.mode == crate::packaged_app::HERMES_BYTECODE_DELIVERY)
        {
            #[cfg(feature = "hermes-aot")]
            {
                let storage_path = product_storage::directory().ok_or_else(|| {
                    NativeWindowSmokeError::new("Missing application data directory.")
                })?;
                let bundle_changes = Arc::new(Mutex::new(Vec::new()));
                JscProductSource::Bytecode {
                    bytes: crate::packaged_app::embedded_bytecode(
                        delivery.sha256.as_deref().unwrap_or_default(),
                    )
                    .map_err(NativeWindowSmokeError::new)?
                    .into(),
                    packaged: Some(PackagedServices {
                        host: Box::new(
                            resident_host::ResidentHost::new(
                                host,
                                storage_path.with_file_name("qua-packages"),
                                crate::packaged_app::config()
                                    .map(|app| app.download_origins.clone())
                                    .unwrap_or_default(),
                                bundle_changes.clone(),
                            )
                            .map_err(NativeWindowSmokeError::new)?,
                        ),
                        bundle_changes,
                        storage_path,
                    }),
                }
            }
            #[cfg(not(feature = "hermes-aot"))]
            {
                let _ = delivery;
                return Err(NativeWindowSmokeError::new(
                    "Packaged Hermes bytecode requires the hermes-aot runtime feature.",
                ));
            }
        } else if let Some(app) = crate::packaged_app::config() {
            let Some(asset_url) = &app.app_asset else {
                return Ok(None);
            };
            JscProductSource::Asset(load_product_asset(host, asset_url)?)
        } else {
            let Some(path) = std::env::var_os(WINDOW_DEV_APP_BYTECODE_ENV) else {
                return Ok(None);
            };
            development_source(std::path::Path::new(&path))?
        };
        let latest = Arc::new(RwLock::new(JscProductSnapshot::default()));
        let pipeline_sequence = Arc::new(AtomicU64::new(0));
        let (sender, receiver) = mpsc::channel();
        let (startup_sender, startup_receiver) = mpsc::sync_channel(1);
        let worker_latest = latest.clone();
        let worker_pipeline_sequence = pipeline_sequence.clone();
        let worker = std::thread::Builder::new()
            .name("quaengine-js".to_string())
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
                    "Failed to start the resident QuaEngine JavaScript thread: {error}."
                ))
            })?;
        startup_receiver
            .recv_timeout(JSC_STARTUP_TIMEOUT)
            .map_err(|error| {
                NativeWindowSmokeError::new(format!(
                    "Resident QuaEngine JavaScript startup did not complete: {error}."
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
            NativeWindowSmokeError::new("Resident QuaEngine JavaScript pipeline lock was poisoned.")
        })?;
        if let Some(error) = &snapshot.error {
            return Err(NativeWindowSmokeError::new(error.clone()));
        }
        let projection_source = snapshot.projection_source.clone().ok_or_else(|| {
            NativeWindowSmokeError::new(
                "Resident QuaEngine JavaScript has not published a view projection.",
            )
        })?;
        Ok(JscPipelineUpdate {
            projection_source,
            messages: std::mem::take(&mut snapshot.pending_messages),
            bundle_changes: std::mem::take(&mut snapshot.pending_bundle_changes),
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
                    "Failed to queue renderer intent on the resident QuaEngine JavaScript thread: {error}."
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
        Ok(_) => {
            match module.drain_pipeline() {
                Ok(batch) => {
                    publish_pipeline_batch(&latest, &pipeline_sequence, &event_loop_proxy, batch);
                    if latest
                        .read()
                        .ok()
                        .and_then(|snapshot| snapshot.projection_source.clone())
                        .is_none()
                    {
                        let message = "Native app did not publish an initial view/update pipeline projection.".to_string();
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
            }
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
                    module.drain_pipeline()
                });
                if super::config::native_window_demo_e2e_enabled() {
                    if let Ok(Some(diagnostics)) = module.call_export("getInteractionDiagnostics") {
                        println!("Native demo E2E diagnostics: {diagnostics}");
                    }
                }
                match result {
                    Ok(batch) => publish_pipeline_batch(
                        &latest,
                        &pipeline_sequence,
                        &event_loop_proxy,
                        batch,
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
                let result = module.pump_jobs().and_then(|()| module.drain_pipeline());
                match result {
                    Ok(batch) => publish_pipeline_batch(
                        &latest,
                        &pipeline_sequence,
                        &event_loop_proxy,
                        batch,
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
            JscProductSource::Asset(asset) => Some(asset.storage_path.clone()),
            #[cfg(feature = "hermes-aot")]
            JscProductSource::Bytecode { packaged, .. } => packaged
                .as_ref()
                .map(|services| services.storage_path.clone()),
        };
        if let Some(path) = storage_path {
            let mut store = product_storage::ProductStorage::open(&path).map_err(|error| {
                NativeWindowSmokeError::new(format!("Product storage: {error}"))
            })?;
            evaluator
                .install_product_storage(move |op, key, value| store.call(op, key, value))
                .map_err(jsc_error)?;
        }
        let (response, bundle_changes) = match source {
            JscProductSource::Asset(asset) => (
                evaluator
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
                Arc::default(),
            ),
            #[cfg(feature = "hermes-aot")]
            JscProductSource::Bytecode { bytes, packaged } => {
                let mut bundle_changes = Arc::default();
                if let Some(mut services) = packaged {
                    bundle_changes = services.bundle_changes;
                    evaluator
                        .install_host_service(move |request, bytes| {
                            services.host.call(request, bytes)
                        })
                        .map_err(jsc_error)?;
                    evaluator
                        .install_resident_bytecode_loader()
                        .map_err(jsc_error)?;
                }
                let response = evaluator
                    .evaluate_resident_bytecode(
                        bytes,
                        "qua.native.aot",
                        &JscSandboxLimits::default(),
                    )
                    .map_err(jsc_error)?;
                (response, bundle_changes)
            }
        };
        let namespace_id = response.module_namespace_id.ok_or_else(|| {
            NativeWindowSmokeError::new("Native app did not return a namespace id.")
        })?;
        Ok(Self {
            evaluator,
            namespace_id,
            bundle_changes,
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
                "Native app did not subscribe to renderer intents.",
            )),
        }
    }

    fn pump_jobs(&mut self) -> Result<(), NativeWindowSmokeError> {
        self.evaluator.pump_native_jobs().map_err(jsc_error)
    }

    fn drain_pipeline(&mut self) -> Result<JscPipelineBatch, NativeWindowSmokeError> {
        let messages = self
            .evaluator
            .drain_native_pipeline_messages()
            .map_err(jsc_error)?;
        let mut changes = self.bundle_changes.lock().map_err(|_| {
            NativeWindowSmokeError::new("Runtime package mounts are unavailable after a crash.")
        })?;
        Ok(JscPipelineBatch {
            messages,
            bundle_changes: std::mem::take(&mut changes),
        })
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

#[cfg(feature = "hermes-aot")]
fn development_source(path: &std::path::Path) -> Result<JscProductSource, NativeWindowSmokeError> {
    let bytes = std::fs::read(path).map_err(|error| {
        NativeWindowSmokeError::new(format!("Cannot read {}: {error}.", path.display()))
    })?;
    Ok(JscProductSource::Bytecode {
        bytes: bytes.into(),
        packaged: None,
    })
}

#[cfg(not(feature = "hermes-aot"))]
fn development_source(_path: &std::path::Path) -> Result<JscProductSource, NativeWindowSmokeError> {
    Err(NativeWindowSmokeError::new(format!(
        "{WINDOW_DEV_APP_BYTECODE_ENV} needs an executable built with the hermes-aot feature."
    )))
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
    let code = String::from_utf8(bytes.clone()).map_err(|error| {
        NativeWindowSmokeError::new(format!(
            "Native app asset {asset_url} is not UTF-8: {error}."
        ))
    })?;
    Ok(JscProductAsset {
        storage_path: product_storage::directory()
            .ok_or_else(|| NativeWindowSmokeError::new("Missing application data directory."))?,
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

fn publish_pipeline_batch(
    latest: &RwLock<JscProductSnapshot>,
    pipeline_sequence: &AtomicU64,
    event_loop_proxy: &EventLoopProxy<()>,
    batch: JscPipelineBatch,
) {
    let JscPipelineBatch {
        messages,
        bundle_changes,
    } = batch;
    if messages.is_empty() && bundle_changes.is_empty() {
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
        snapshot.pending_bundle_changes.extend(bundle_changes);
        snapshot.error = None;
        if projection_changed
            || !snapshot.pending_messages.is_empty()
            || !snapshot.pending_bundle_changes.is_empty()
        {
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
        "Native app asset read failed: {}.",
        error.message()
    ))
}

fn jsc_error(error: quajs_native_runtime::JscEvaluationError) -> NativeWindowSmokeError {
    let detail = error.detail.filter(|message| !message.is_empty());
    NativeWindowSmokeError::new(match detail {
        Some(detail) => format!("Native app failed: {} {detail}", error.message),
        None => format!("Native app failed: {}", error.message),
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
