use std::collections::BTreeMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex, RwLock};
use std::thread::JoinHandle;
use std::time::Duration;
use winit::event_loop::EventLoopProxy;

use quajs_native_runtime::{
    HermesAotEvaluator, InMemoryNativeHostApi, JscModuleEvaluator, JscModuleExportCallRequest,
    JscPipelineMessage, JscSandboxLimits, NativeHostApi, NativeMountedBundleInfo,
    NativeRendererIntent,
};

use super::error::NativeWindowSmokeError;

mod product_storage;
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
    evaluator: HermesAotEvaluator,
    namespace_id: String,
    bundle_changes: Arc<Mutex<Vec<RuntimeBundleChange>>>,
}

struct JscProductSource {
    bytecode: std::borrow::Cow<'static, [u8]>,
    /// Missing in a development window, which keeps its state in memory.
    packaged: Option<PackagedServices>,
}

struct PackagedServices {
    storage_path: std::path::PathBuf,
    host: Box<resident_host::ResidentHost>,
    bundle_changes: Arc<Mutex<Vec<RuntimeBundleChange>>>,
}

impl NativeWindowJscProduct {
    pub(super) fn load<H>(
        host: &H,
        event_loop_proxy: EventLoopProxy<()>,
    ) -> Result<Option<Self>, NativeWindowSmokeError>
    where
        H: NativeHostApi,
    {
        let source = if let Some(app) = crate::packaged_app::config() {
            packaged_source(host, app)?
        } else if let Some(path) = std::env::var_os(WINDOW_DEV_APP_BYTECODE_ENV) {
            development_source(std::path::Path::new(&path))?
        } else {
            return Ok(None);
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
        let mut evaluator = HermesAotEvaluator::new().map_err(jsc_error)?;
        let mut bundle_changes = Arc::default();
        if let Some(mut services) = source.packaged {
            bundle_changes = services.bundle_changes;
            let mut store = product_storage::ProductStorage::open(&services.storage_path)
                .map_err(|error| NativeWindowSmokeError::new(format!("Product storage: {error}")))?;
            evaluator
                .install_product_storage(move |op, key, value| store.call(op, key, value))
                .map_err(jsc_error)?;
            evaluator
                .install_host_service(move |request, bytes| services.host.call(request, bytes))
                .map_err(jsc_error)?;
            evaluator
                .install_resident_bytecode_loader()
                .map_err(jsc_error)?;
        }
        let response = evaluator
            .evaluate_resident_bytecode(
                source.bytecode,
                "qua.native.aot",
                &JscSandboxLimits::default(),
            )
            .map_err(jsc_error)?;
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

fn packaged_source<H>(
    host: &H,
    app: &crate::packaged_app::PackagedApp,
) -> Result<JscProductSource, NativeWindowSmokeError>
where
    H: NativeHostApi,
{
    let storage_path = product_storage::directory()
        .ok_or_else(|| NativeWindowSmokeError::new("Missing application data directory."))?;
    let bundle_changes = Arc::new(Mutex::new(Vec::new()));
    let resident_host = resident_host::ResidentHost::new(
        host,
        storage_path.with_file_name("qua-packages"),
        app.download_origins.clone(),
        bundle_changes.clone(),
    )
    .map_err(NativeWindowSmokeError::new)?;
    Ok(JscProductSource {
        bytecode: crate::packaged_app::embedded_bytecode(&app.app_bytecode_sha256)
            .map_err(NativeWindowSmokeError::new)?
            .into(),
        packaged: Some(PackagedServices {
            storage_path,
            host: Box::new(resident_host),
            bundle_changes,
        }),
    })
}

fn development_source(path: &std::path::Path) -> Result<JscProductSource, NativeWindowSmokeError> {
    let bytes = std::fs::read(path).map_err(|error| {
        NativeWindowSmokeError::new(format!("Cannot read {}: {error}.", path.display()))
    })?;
    Ok(JscProductSource {
        bytecode: bytes.into(),
        packaged: None,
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
