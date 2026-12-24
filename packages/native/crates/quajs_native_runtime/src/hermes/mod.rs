//! Hermes bytecode runtime backend (`--features hermes-aot`).
//!
//! JavaScript is compiled ahead of time to Hermes bytecode (`.hbc`) and interpreted
//! without a JIT (`libhermesvmlean_a`). Plain-text JS is rejected.
//!
//! Hermes trusts bytecode: a crafted `.hbc` can corrupt memory, so callers must verify
//! hashes and signatures first. A separate heap does not sandbox untrusted bytecode.

use std::collections::BTreeMap;
use std::ffi::c_void;
use std::os::raw::c_char;
use std::ptr;
use std::time::Duration;

use serde::Deserialize;

use crate::host::NativeRendererIntent;
use crate::jsc::{
    is_forbidden_native_module_payload, is_forbidden_runtime_module_asset_name,
    validate_jsc_game_step_factory_call_request, validate_jsc_game_step_resume_request,
    validate_jsc_game_step_run_request, validate_jsc_module_export_call_request,
    validate_jsc_pipeline_listener_dispatch_request, JscEvaluationError, JscEvaluationErrorCode,
    JscEvaluationRequest, JscEvaluationResponse, JscEvaluationResult, JscGameStepCommand,
    JscGameStepDescriptor, JscGameStepFactoryCallRequest, JscGameStepFactoryCallResponse,
    JscGameStepFactoryCallResult, JscGameStepHelperCallRequest, JscGameStepPipelineEmitRequest,
    JscGameStepResumeRequest, JscGameStepRunRequest, JscGameStepRunResponse, JscGameStepRunResult,
    JscGameStepTranslationRequest, JscGameStepWaitRequest, JscModuleEvaluator,
    JscModuleExportCallRequest, JscModuleExportCallResponse, JscModuleExportCallResult,
    JscPipelineListenerDispatchRequest, JscPipelineListenerDispatchResponse,
    JscPipelineListenerDispatchResult, JscPipelineMessage, JscPipelineSubscriptionChange,
    JscRendererIntentDispatchResult, JscSandboxLimits,
};

const PRELUDE_HBC: &[u8] =
    include_bytes!(concat!(env!("OUT_DIR"), "/qua_hermes_bridge_prelude.hbc"));
const INTERRUPT_PROBE_HBC: &[u8] =
    include_bytes!(concat!(env!("OUT_DIR"), "/qua_hermes_interrupt_probe.hbc"));
/// Source URL reported in stack traces of the embedded app bundle.
const RESIDENT_APP_SOURCE_URL: &str = "qua-native:app.hbc";
/// Alignment that lets Hermes read embedded bytecode in place.
const BYTECODE_ALIGNMENT: usize = 8;

pub const HERMES_AOT_PIN_JSON: &str = include_str!("../../aot-hermes.json");
pub const HERMES_AOT_RUNTIME_VERSION: &str = env!("QUA_HERMES_AOT_RUNTIME_VERSION");

pub fn hermes_runtime_version() -> &'static str {
    HERMES_AOT_RUNTIME_VERSION
}

pub fn hermes_bytecode_version() -> u32 {
    unsafe { qua_hermes_bytecode_version() }
}

pub fn is_hermes_bytecode(bytes: &[u8]) -> Result<(), String> {
    let mut err = QuaHermesStringOut::default();
    let ok = unsafe { qua_hermes_is_bytecode(bytes.as_ptr(), bytes.len(), &mut err) };
    if ok {
        Ok(())
    } else {
        Err(err.into_string_or("Invalid Hermes bytecode"))
    }
}

#[repr(C)]
struct QuaHermesRuntimeOpaque {
    _private: [u8; 0],
}

#[repr(C)]
#[derive(Default)]
struct QuaHermesStringOut {
    data: *mut c_char,
    len: usize,
}

impl QuaHermesStringOut {
    fn into_string(self) -> Option<String> {
        if self.data.is_null() {
            return if self.len == 0 {
                Some(String::new())
            } else {
                None
            };
        }
        let bytes = unsafe { std::slice::from_raw_parts(self.data as *const u8, self.len) };
        let text = String::from_utf8_lossy(bytes).into_owned();
        unsafe { qua_hermes_string_free(self) };
        Some(text)
    }

    fn into_string_or(self, fallback: &str) -> String {
        self.into_string()
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| fallback.to_string())
    }
}

type ConsoleCallback =
    unsafe extern "C" fn(*mut c_void, *const c_char, usize, *const c_char, usize);
type StorageCallback = unsafe extern "C" fn(
    *mut c_void,
    *const c_char,
    usize,
    *const c_char,
    usize,
    *const c_char,
    usize,
    bool,
    *mut *mut c_char,
    *mut usize,
) -> bool;
type FreeRustBufFn = unsafe extern "C" fn(*mut c_char, usize);
type HostServiceCallback = unsafe extern "C" fn(
    *mut c_void,
    *const c_char,
    usize,
    *const u8,
    usize,
    bool,
    *mut bool,
    *mut *mut c_char,
    *mut usize,
) -> bool;

extern "C" {
    fn qua_hermes_string_free(out: QuaHermesStringOut);
    fn qua_hermes_is_bytecode(
        bytes: *const u8,
        len: usize,
        err_out: *mut QuaHermesStringOut,
    ) -> bool;
    fn qua_hermes_bytecode_version() -> u32;
    fn qua_hermes_runtime_new(
        prelude_hbc: *const u8,
        prelude_len: usize,
        probe_hbc: *const u8,
        probe_len: usize,
        max_heap_bytes: u64,
        console_cb: ConsoleCallback,
        console_ud: *mut c_void,
        free_rust_buf: FreeRustBufFn,
        err_out: *mut QuaHermesStringOut,
    ) -> *mut QuaHermesRuntimeOpaque;
    fn qua_hermes_runtime_free(handle: *mut QuaHermesRuntimeOpaque);
    fn qua_hermes_install_host_service(
        handle: *mut QuaHermesRuntimeOpaque,
        cb: HostServiceCallback,
        user_data: *mut c_void,
        err_out: *mut QuaHermesStringOut,
    ) -> bool;
    fn qua_hermes_install_storage(
        handle: *mut QuaHermesRuntimeOpaque,
        cb: StorageCallback,
        user_data: *mut c_void,
        err_out: *mut QuaHermesStringOut,
    ) -> bool;
    fn qua_hermes_install_bytecode_loader(
        handle: *mut QuaHermesRuntimeOpaque,
        err_out: *mut QuaHermesStringOut,
    ) -> bool;
    fn qua_hermes_eval_bytecode(
        handle: *mut QuaHermesRuntimeOpaque,
        hbc_bytes: *const u8,
        hbc_len: usize,
        is_static: bool,
        asset_ptr: *const c_char,
        asset_len: usize,
        ns_ptr: *const c_char,
        ns_len: usize,
        timeout_ms: u64,
        json_out: *mut QuaHermesStringOut,
        err_out: *mut QuaHermesStringOut,
    ) -> bool;
    fn qua_hermes_call_export(
        handle: *mut QuaHermesRuntimeOpaque,
        ns_ptr: *const c_char,
        ns_len: usize,
        export_ptr: *const c_char,
        export_len: usize,
        args_ptr: *const c_char,
        args_len: usize,
        has_args: bool,
        timeout_ms: u64,
        json_out: *mut QuaHermesStringOut,
        err_out: *mut QuaHermesStringOut,
    ) -> bool;
    fn qua_hermes_call_step_factory(
        handle: *mut QuaHermesRuntimeOpaque,
        ns_ptr: *const c_char,
        ns_len: usize,
        export_ptr: *const c_char,
        export_len: usize,
        scope_ptr: *const c_char,
        scope_len: usize,
        has_scope: bool,
        timeout_ms: u64,
        json_out: *mut QuaHermesStringOut,
        err_out: *mut QuaHermesStringOut,
    ) -> bool;
    fn qua_hermes_step_run_or_resume(
        handle: *mut QuaHermesRuntimeOpaque,
        is_resume: bool,
        handle_ptr: *const c_char,
        handle_len: usize,
        payload_ptr: *const c_char,
        payload_len: usize,
        has_payload: bool,
        timeout_ms: u64,
        json_out: *mut QuaHermesStringOut,
        err_out: *mut QuaHermesStringOut,
    ) -> bool;
    fn qua_hermes_dispatch_pipeline_listener(
        handle: *mut QuaHermesRuntimeOpaque,
        sub_ptr: *const c_char,
        sub_len: usize,
        ctx_ptr: *const c_char,
        ctx_len: usize,
        timeout_ms: u64,
        json_out: *mut QuaHermesStringOut,
        err_out: *mut QuaHermesStringOut,
    ) -> bool;
    fn qua_hermes_dispatch_intent(
        handle: *mut QuaHermesRuntimeOpaque,
        type_ptr: *const c_char,
        type_len: usize,
        payload_ptr: *const c_char,
        payload_len: usize,
        has_payload: bool,
        timeout_ms: u64,
        dispatched_out: *mut bool,
        err_out: *mut QuaHermesStringOut,
    ) -> bool;
    fn qua_hermes_drain_pipeline_json(
        handle: *mut QuaHermesRuntimeOpaque,
        json_out: *mut QuaHermesStringOut,
        err_out: *mut QuaHermesStringOut,
    ) -> bool;
    fn qua_hermes_next_timer_delay_ms(
        handle: *mut QuaHermesRuntimeOpaque,
        delay_out: *mut f64,
        err_out: *mut QuaHermesStringOut,
    ) -> bool;
    fn qua_hermes_pump_timers(
        handle: *mut QuaHermesRuntimeOpaque,
        timeout_ms: u64,
        err_out: *mut QuaHermesStringOut,
    ) -> bool;
    fn qua_hermes_release_namespace(
        handle: *mut QuaHermesRuntimeOpaque,
        ns_ptr: *const c_char,
        ns_len: usize,
    );
    fn qua_hermes_counts_json(
        handle: *mut QuaHermesRuntimeOpaque,
        json_out: *mut QuaHermesStringOut,
    ) -> bool;
}

unsafe extern "C" fn console_trampoline(
    _user_data: *mut c_void,
    level_ptr: *const c_char,
    level_len: usize,
    msg_ptr: *const c_char,
    msg_len: usize,
) {
    let _ = std::panic::catch_unwind(|| {
        let level = std::str::from_utf8(std::slice::from_raw_parts(
            level_ptr as *const u8,
            level_len,
        ))
        .unwrap_or("info");
        let message =
            String::from_utf8_lossy(std::slice::from_raw_parts(msg_ptr as *const u8, msg_len));
        let log_level = match level {
            "error" => log::Level::Error,
            "warn" => log::Level::Warn,
            "debug" => log::Level::Debug,
            "trace" => log::Level::Trace,
            _ => log::Level::Info,
        };
        log::log!(target: "quajs_hermes::console", log_level, "{message}");
    });
}

type StorageBox = Box<dyn FnMut(&str, &str, Option<&str>) -> Result<String, String>>;

unsafe extern "C" fn free_rust_string_buf(ptr: *mut c_char, len: usize) {
    if !ptr.is_null() && len > 0 {
        let _ = Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr as *mut u8, len));
    }
}

unsafe extern "C" fn storage_trampoline(
    user_data: *mut c_void,
    op_ptr: *const c_char,
    op_len: usize,
    key_ptr: *const c_char,
    key_len: usize,
    val_ptr: *const c_char,
    val_len: usize,
    has_val: bool,
    out_ptr: *mut *mut c_char,
    out_len: *mut usize,
) -> bool {
    let outcome = std::panic::catch_unwind(|| -> Result<String, String> {
        if user_data.is_null() {
            return Err("No product storage attached".into());
        }
        let callback = &mut *(user_data as *mut StorageBox);
        let op = std::str::from_utf8(std::slice::from_raw_parts(op_ptr as *const u8, op_len))
            .map_err(|_| "Invalid UTF-8 storage op".to_string())?;
        let key = std::str::from_utf8(std::slice::from_raw_parts(key_ptr as *const u8, key_len))
            .map_err(|_| "Invalid UTF-8 storage key".to_string())?;
        let val = if has_val && !val_ptr.is_null() {
            Some(
                std::str::from_utf8(std::slice::from_raw_parts(val_ptr as *const u8, val_len))
                    .map_err(|_| "Invalid UTF-8 storage value".to_string())?,
            )
        } else {
            None
        };
        callback(op, key, val)
    })
    .unwrap_or_else(|_| Err("Product storage operation panicked".into()));

    match outcome {
        Ok(text) => {
            write_boxed_slice(text.into_bytes(), out_ptr, out_len);
            true
        }
        Err(err) => {
            write_boxed_slice(err.into_bytes(), out_ptr, out_len);
            false
        }
    }
}

/// What a host service returns to JavaScript.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum HostServiceReply {
    Json(String),
    Bytes(Vec<u8>),
}

type HostServiceBox = Box<dyn FnMut(&str, Option<&[u8]>) -> Result<HostServiceReply, String>>;

unsafe extern "C" fn host_service_trampoline(
    user_data: *mut c_void,
    request_ptr: *const c_char,
    request_len: usize,
    bytes_ptr: *const u8,
    bytes_len: usize,
    has_bytes: bool,
    out_is_bytes: *mut bool,
    out_ptr: *mut *mut c_char,
    out_len: *mut usize,
) -> bool {
    let outcome = std::panic::catch_unwind(|| {
        let callback = &mut *(user_data as *mut HostServiceBox);
        let request = std::slice::from_raw_parts(request_ptr as *const u8, request_len);
        let request = std::str::from_utf8(request).map_err(|_| "Invalid UTF-8 host request")?;
        // An empty typed array may have no backing address.
        let bytes = has_bytes.then(|| match bytes_len {
            0 => &[][..],
            len => std::slice::from_raw_parts(bytes_ptr, len),
        });
        callback(request, bytes)
    })
    .unwrap_or_else(|_| Err("Host service panicked".into()));
    let (ok, is_bytes, payload) = match outcome {
        Ok(HostServiceReply::Json(text)) => (true, false, text.into_bytes()),
        Ok(HostServiceReply::Bytes(bytes)) => (true, true, bytes),
        Err(error) => (false, false, error.into_bytes()),
    };
    *out_is_bytes = is_bytes;
    write_boxed_slice(payload, out_ptr, out_len);
    ok
}

unsafe fn write_boxed_slice(bytes: Vec<u8>, out_ptr: *mut *mut c_char, out_len: *mut usize) {
    if bytes.is_empty() {
        *out_ptr = ptr::null_mut();
        *out_len = 0;
        return;
    }
    let boxed = bytes.into_boxed_slice();
    let len = boxed.len();
    let raw = Box::into_raw(boxed) as *mut u8 as *mut c_char;
    *out_ptr = raw;
    *out_len = len;
}

pub struct HermesAotEvaluator {
    raw: *mut QuaHermesRuntimeOpaque,
    storage: Option<Box<StorageBox>>,
    host_service: Option<Box<HostServiceBox>>,
    execution_limits: BTreeMap<String, u64>,
    next_namespace_index: u64,
}

impl Drop for HermesAotEvaluator {
    fn drop(&mut self) {
        if !self.raw.is_null() {
            unsafe { qua_hermes_runtime_free(self.raw) };
            self.raw = ptr::null_mut();
        }
        self.storage.take();
        self.host_service.take();
    }
}

impl HermesAotEvaluator {
    pub fn new() -> Result<Self, JscEvaluationError> {
        Self::new_with_max_heap_bytes(0)
    }

    pub fn new_with_max_heap_bytes(max_heap_bytes: u64) -> Result<Self, JscEvaluationError> {
        let mut err = QuaHermesStringOut::default();
        let raw = unsafe {
            qua_hermes_runtime_new(
                PRELUDE_HBC.as_ptr(),
                PRELUDE_HBC.len(),
                INTERRUPT_PROBE_HBC.as_ptr(),
                INTERRUPT_PROBE_HBC.len(),
                max_heap_bytes,
                console_trampoline,
                ptr::null_mut(),
                free_rust_string_buf,
                &mut err,
            )
        };
        if raw.is_null() {
            return Err(JscEvaluationError {
                code: JscEvaluationErrorCode::EvaluationFailed,
                message: "Failed to initialize Hermes AOT runtime.".to_string(),
                asset_name: None,
                detail: Some(err.into_string_or("Hermes runtime allocation failed")),
            });
        }
        Ok(Self {
            raw,
            storage: None,
            host_service: None,
            execution_limits: BTreeMap::new(),
            next_namespace_index: 0,
        })
    }

    pub fn install_product_storage(
        &mut self,
        operation: impl FnMut(&str, &str, Option<&str>) -> Result<String, String> + 'static,
    ) -> Result<(), JscEvaluationError> {
        let mut boxed: Box<StorageBox> = Box::new(Box::new(operation));
        let user_data = (&mut *boxed) as *mut StorageBox as *mut c_void;
        let mut err = QuaHermesStringOut::default();
        let ok = unsafe {
            qua_hermes_install_storage(self.raw, storage_trampoline, user_data, &mut err)
        };
        if !ok {
            return Err(JscEvaluationError {
                code: JscEvaluationErrorCode::EvaluationFailed,
                message: "Failed to install Hermes product storage.".to_string(),
                asset_name: None,
                detail: Some(err.into_string_or("Storage binding failed")),
            });
        }
        self.storage = Some(boxed);
        Ok(())
    }

    /// Exposes `__quaNativeHostService(request, bytes?)` to the app bundle. Like the bytecode
    /// loader, it belongs only on the runtime of the resident app.
    pub fn install_host_service(
        &mut self,
        service: impl FnMut(&str, Option<&[u8]>) -> Result<HostServiceReply, String> + 'static,
    ) -> Result<(), JscEvaluationError> {
        let mut boxed: Box<HostServiceBox> = Box::new(Box::new(service));
        let user_data = (&mut *boxed) as *mut HostServiceBox as *mut c_void;
        let mut err = QuaHermesStringOut::default();
        let ok = unsafe {
            qua_hermes_install_host_service(self.raw, host_service_trampoline, user_data, &mut err)
        };
        if !ok {
            return Err(JscEvaluationError {
                code: JscEvaluationErrorCode::EvaluationFailed,
                message: "Failed to install Hermes host services.".to_string(),
                asset_name: None,
                detail: Some(err.into_string_or("Host service binding failed")),
            });
        }
        self.host_service = Some(boxed);
        Ok(())
    }

    /// Exposes `__quaNativeEvaluateBytecode(bytes, sourceUrl)` to the app bundle so it can
    /// activate runtime packages it has already verified. Never call this on a runtime that
    /// evaluates untrusted code, because Hermes does not validate bytecode.
    pub fn install_resident_bytecode_loader(&mut self) -> Result<(), JscEvaluationError> {
        let mut err = QuaHermesStringOut::default();
        if unsafe { qua_hermes_install_bytecode_loader(self.raw, &mut err) } {
            return Ok(());
        }
        Err(JscEvaluationError {
            code: JscEvaluationErrorCode::EvaluationFailed,
            message: "Failed to install the Hermes bytecode loader.".to_string(),
            asset_name: None,
            detail: Some(err.into_string_or("Bytecode loader binding failed")),
        })
    }

    /// Evaluates the app bundle embedded in the executable. The bundle ships with the
    /// binary, so `max_module_bytes` does not apply to it.
    pub fn evaluate_resident_bytecode(
        &mut self,
        bytes: &'static [u8],
        package_id: &str,
        limits: &JscSandboxLimits,
    ) -> JscEvaluationResult {
        if limits.max_execution_time_ms > 60_000 {
            return Err(JscEvaluationError {
                code: JscEvaluationErrorCode::InvalidArguments,
                message: "Hermes AOT maxExecutionTimeMs must be between 0 and 60000.".to_string(),
                asset_name: None,
                detail: None,
            });
        }
        self.evaluate_bytecode(
            bytes,
            (bytes.as_ptr() as usize).is_multiple_of(BYTECODE_ALIGNMENT),
            RESIDENT_APP_SOURCE_URL,
            format!("hermes-aot:{}", sanitize_id(package_id)),
            limits.max_execution_time_ms,
        )
    }

    /// `is_static` lets Hermes keep a pointer to `bytes`; pass it only for `'static` data.
    fn evaluate_bytecode(
        &mut self,
        bytes: &[u8],
        is_static: bool,
        asset_name: &str,
        namespace_prefix: String,
        max_execution_time_ms: u64,
    ) -> JscEvaluationResult {
        self.next_namespace_index += 1;
        let ns_id = format!("{namespace_prefix}:ns:{}", self.next_namespace_index);
        let mut json_out = QuaHermesStringOut::default();
        let mut err_out = QuaHermesStringOut::default();
        let ok = unsafe {
            qua_hermes_eval_bytecode(
                self.raw,
                bytes.as_ptr(),
                bytes.len(),
                is_static,
                asset_name.as_ptr() as *const c_char,
                asset_name.len(),
                ns_id.as_ptr() as *const c_char,
                ns_id.len(),
                max_execution_time_ms,
                &mut json_out,
                &mut err_out,
            )
        };
        if !ok {
            return Err(JscEvaluationError {
                code: JscEvaluationErrorCode::EvaluationFailed,
                message: format!("Hermes AOT failed evaluating bytecode module \"{asset_name}\"."),
                asset_name: Some(asset_name.to_string()),
                detail: Some(err_out.into_string_or("HBC evaluation failed")),
            });
        }
        let reply: PreludeEvalReply = parse_prelude_json(&json_out.into_string_or("{}"))?;
        if !reply.ok {
            return Err(reply.into_error(Some(asset_name.to_string())));
        }
        self.execution_limits
            .insert(ns_id.clone(), max_execution_time_ms);
        Ok(JscEvaluationResponse::success(ns_id))
    }

    pub fn drain_native_pipeline_messages(
        &mut self,
    ) -> Result<Vec<JscPipelineMessage>, JscEvaluationError> {
        let mut json_out = QuaHermesStringOut::default();
        let mut err_out = QuaHermesStringOut::default();
        let ok = unsafe { qua_hermes_drain_pipeline_json(self.raw, &mut json_out, &mut err_out) };
        if !ok {
            return Err(JscEvaluationError {
                code: JscEvaluationErrorCode::EvaluationFailed,
                message: "Native Hermes AOT pipeline bridge could not be drained.".to_string(),
                asset_name: None,
                detail: Some(err_out.into_string_or("drainPipelineJson failed")),
            });
        }
        serde_json::from_str(&json_out.into_string_or("[]")).map_err(|err| JscEvaluationError {
            code: JscEvaluationErrorCode::EvaluationFailed,
            message: "Invalid pipeline message JSON from Hermes AOT bridge.".to_string(),
            asset_name: None,
            detail: Some(err.to_string()),
        })
    }

    pub fn native_job_delay(&self) -> Result<Option<Duration>, JscEvaluationError> {
        let mut millis = -1.0f64;
        let mut err_out = QuaHermesStringOut::default();
        let ok = unsafe { qua_hermes_next_timer_delay_ms(self.raw, &mut millis, &mut err_out) };
        if !ok {
            return Err(JscEvaluationError {
                code: JscEvaluationErrorCode::EvaluationFailed,
                message: "Failed querying Hermes AOT timer deadline.".to_string(),
                asset_name: None,
                detail: Some(err_out.into_string_or("nextTimerDelayMs failed")),
            });
        }
        Ok(if millis < 0.0 {
            None
        } else {
            Some(Duration::from_secs_f64((millis / 1000.0).min(86400.0)))
        })
    }

    pub fn pump_native_jobs(&mut self) -> Result<(), JscEvaluationError> {
        let budget = self.smallest_active_budget();
        let mut err_out = QuaHermesStringOut::default();
        let ok = unsafe { qua_hermes_pump_timers(self.raw, budget, &mut err_out) };
        if !ok {
            return Err(JscEvaluationError {
                code: JscEvaluationErrorCode::EvaluationFailed,
                message: "Native Hermes AOT timer callback failed.".to_string(),
                asset_name: None,
                detail: Some(err_out.into_string_or("pumpTimers failed")),
            });
        }
        Ok(())
    }

    pub fn namespace_count(&self) -> usize {
        self.read_counts().namespaces
    }

    pub fn step_run_handle_count(&self) -> usize {
        self.read_counts().step_runs
    }

    pub fn step_resume_handle_count(&self) -> usize {
        self.read_counts().step_resumes
    }

    pub fn pipeline_listener_handle_count(&self) -> usize {
        self.read_counts().listeners
    }

    fn read_counts(&self) -> PreludeCounts {
        let mut out = QuaHermesStringOut::default();
        if unsafe { qua_hermes_counts_json(self.raw, &mut out) } {
            serde_json::from_str(&out.into_string_or("{}")).unwrap_or_default()
        } else {
            PreludeCounts::default()
        }
    }

    fn smallest_active_budget(&self) -> u64 {
        self.execution_limits
            .values()
            .copied()
            .filter(|ms| *ms > 0)
            .min()
            .unwrap_or(0)
    }

    fn budget_for_namespace(&self, ns_id: &str) -> u64 {
        self.execution_limits.get(ns_id).copied().unwrap_or(0)
    }

    fn budget_for_prefixed_handle(&self, handle: &str) -> u64 {
        for (ns_id, limit) in &self.execution_limits {
            if handle
                .strip_prefix(ns_id)
                .is_some_and(|rest| rest.starts_with(':'))
            {
                return *limit;
            }
        }
        self.smallest_active_budget()
    }
}

impl JscModuleEvaluator for HermesAotEvaluator {
    fn evaluate_module(&mut self, request: &JscEvaluationRequest) -> JscEvaluationResult {
        validate_hermes_hbc_request(request)?;
        if let Err(detail) = is_hermes_bytecode(&request.module.bytes) {
            return Err(JscEvaluationError {
                code: JscEvaluationErrorCode::UnsupportedModuleAsset,
                message: format!(
                    "Hermes AOT runtime rejected module \"{}\": precompiled .hbc bytecode is required.",
                    request.module.asset_name
                ),
                asset_name: Some(request.module.asset_name.clone()),
                detail: Some(detail),
            });
        }
        self.evaluate_bytecode(
            &request.module.bytes,
            false,
            &request.module.asset_name,
            format!("hermes-hbc:{}", sanitize_id(&request.module.package_id)),
            request.limits.max_execution_time_ms,
        )
    }

    fn call_module_export(
        &mut self,
        request: &JscModuleExportCallRequest,
    ) -> JscModuleExportCallResult {
        validate_jsc_module_export_call_request(request)?;
        let budget = self.budget_for_namespace(&request.module_namespace_id);
        let (args_ptr, args_len, has_args) = match request.args_json.as_deref() {
            Some(args) => (args.as_ptr() as *const c_char, args.len(), true),
            None => (ptr::null(), 0, false),
        };
        let mut json_out = QuaHermesStringOut::default();
        let mut err_out = QuaHermesStringOut::default();
        let ok = unsafe {
            qua_hermes_call_export(
                self.raw,
                request.module_namespace_id.as_ptr() as *const c_char,
                request.module_namespace_id.len(),
                request.export_name.as_ptr() as *const c_char,
                request.export_name.len(),
                args_ptr,
                args_len,
                has_args,
                budget,
                &mut json_out,
                &mut err_out,
            )
        };
        if !ok {
            return Err(JscEvaluationError {
                code: JscEvaluationErrorCode::EvaluationFailed,
                message: format!("Hermes AOT export \"{}\" failed.", request.export_name),
                asset_name: None,
                detail: Some(err_out.into_string_or("callExport failed")),
            });
        }
        let reply: PreludeExportReply = parse_prelude_json(&json_out.into_string_or("{}"))?;
        if !reply.ok {
            return Err(reply.into_error());
        }
        Ok(JscModuleExportCallResponse::success(reply.value_json))
    }

    fn call_game_step_factory(
        &mut self,
        request: &JscGameStepFactoryCallRequest,
    ) -> JscGameStepFactoryCallResult {
        validate_jsc_game_step_factory_call_request(request)?;
        let budget = self.budget_for_namespace(&request.module_namespace_id);
        let (scope_ptr, scope_len, has_scope) = match request.scope_json.as_deref() {
            Some(s) => (s.as_ptr() as *const c_char, s.len(), true),
            None => (ptr::null(), 0, false),
        };
        let mut json_out = QuaHermesStringOut::default();
        let mut err_out = QuaHermesStringOut::default();
        let ok = unsafe {
            qua_hermes_call_step_factory(
                self.raw,
                request.module_namespace_id.as_ptr() as *const c_char,
                request.module_namespace_id.len(),
                request.export_name.as_ptr() as *const c_char,
                request.export_name.len(),
                scope_ptr,
                scope_len,
                has_scope,
                budget,
                &mut json_out,
                &mut err_out,
            )
        };
        if !ok {
            return Err(JscEvaluationError {
                code: JscEvaluationErrorCode::EvaluationFailed,
                message: "Hermes AOT GameStep factory call failed.".to_string(),
                asset_name: None,
                detail: Some(err_out.into_string_or("callStepFactory failed")),
            });
        }
        let reply: PreludeFactoryReply = parse_prelude_json(&json_out.into_string_or("{}"))?;
        if !reply.ok {
            return Err(reply.into_error());
        }
        Ok(JscGameStepFactoryCallResponse::success(
            reply.steps.unwrap_or_default(),
        ))
    }

    fn call_game_step_run(&mut self, request: &JscGameStepRunRequest) -> JscGameStepRunResult {
        validate_jsc_game_step_run_request(request)?;
        let budget = self.budget_for_prefixed_handle(&request.run_handle_id);
        let (ctx_ptr, ctx_len, has_ctx) = match request.ctx_json.as_deref() {
            Some(c) => (c.as_ptr() as *const c_char, c.len(), true),
            None => (ptr::null(), 0, false),
        };
        let mut json_out = QuaHermesStringOut::default();
        let mut err_out = QuaHermesStringOut::default();
        let ok = unsafe {
            qua_hermes_step_run_or_resume(
                self.raw,
                false,
                request.run_handle_id.as_ptr() as *const c_char,
                request.run_handle_id.len(),
                ctx_ptr,
                ctx_len,
                has_ctx,
                budget,
                &mut json_out,
                &mut err_out,
            )
        };
        if !ok {
            return Err(JscEvaluationError {
                code: JscEvaluationErrorCode::StepRunFailed,
                message: "Hermes AOT GameStep run failed.".to_string(),
                asset_name: None,
                detail: Some(err_out.into_string_or("startStepRun failed")),
            });
        }
        let reply: PreludeStepRunReply = parse_prelude_json(&json_out.into_string_or("{}"))?;
        reply.into_result()
    }

    fn resume_game_step_run(&mut self, request: &JscGameStepResumeRequest) -> JscGameStepRunResult {
        validate_jsc_game_step_resume_request(request)?;
        let budget = self.budget_for_prefixed_handle(&request.resume_handle_id);
        let (pay_ptr, pay_len, has_pay) = match request.payload_json.as_deref() {
            Some(p) => (p.as_ptr() as *const c_char, p.len(), true),
            None => (ptr::null(), 0, false),
        };
        let mut json_out = QuaHermesStringOut::default();
        let mut err_out = QuaHermesStringOut::default();
        let ok = unsafe {
            qua_hermes_step_run_or_resume(
                self.raw,
                true,
                request.resume_handle_id.as_ptr() as *const c_char,
                request.resume_handle_id.len(),
                pay_ptr,
                pay_len,
                has_pay,
                budget,
                &mut json_out,
                &mut err_out,
            )
        };
        if !ok {
            return Err(JscEvaluationError {
                code: JscEvaluationErrorCode::StepRunFailed,
                message: "Hermes AOT GameStep continuation resume failed.".to_string(),
                asset_name: None,
                detail: Some(err_out.into_string_or("beginStepResume failed")),
            });
        }
        let reply: PreludeStepRunReply = parse_prelude_json(&json_out.into_string_or("{}"))?;
        reply.into_result()
    }

    fn dispatch_pipeline_listener(
        &mut self,
        request: &JscPipelineListenerDispatchRequest,
    ) -> JscPipelineListenerDispatchResult {
        validate_jsc_pipeline_listener_dispatch_request(request)?;
        let budget = self.budget_for_prefixed_handle(&request.subscription_id);
        let mut json_out = QuaHermesStringOut::default();
        let mut err_out = QuaHermesStringOut::default();
        let ok = unsafe {
            qua_hermes_dispatch_pipeline_listener(
                self.raw,
                request.subscription_id.as_ptr() as *const c_char,
                request.subscription_id.len(),
                request.context_json.as_ptr() as *const c_char,
                request.context_json.len(),
                budget,
                &mut json_out,
                &mut err_out,
            )
        };
        if !ok {
            return Err(JscEvaluationError {
                code: JscEvaluationErrorCode::EvaluationFailed,
                message: "Hermes AOT pipeline listener dispatch failed.".to_string(),
                asset_name: None,
                detail: Some(err_out.into_string_or("dispatchPipelineListener failed")),
            });
        }
        let reply: PreludeListenerReply = parse_prelude_json(&json_out.into_string_or("{}"))?;
        if !reply.ok {
            return Err(reply.into_error());
        }
        Ok(JscPipelineListenerDispatchResponse::success(
            reply.commands.unwrap_or_default(),
            reply.pipeline_subscriptions.unwrap_or_default(),
        ))
    }

    fn dispatch_renderer_intent(
        &mut self,
        intent: &NativeRendererIntent,
    ) -> JscRendererIntentDispatchResult {
        let budget = self.smallest_active_budget();
        let (pay_ptr, pay_len, has_pay) = match intent.payload_json.as_deref() {
            Some(p) => (p.as_ptr() as *const c_char, p.len(), true),
            None => (ptr::null(), 0, false),
        };
        let mut dispatched = false;
        let mut err_out = QuaHermesStringOut::default();
        let ok = unsafe {
            qua_hermes_dispatch_intent(
                self.raw,
                intent.r#type.as_ptr() as *const c_char,
                intent.r#type.len(),
                pay_ptr,
                pay_len,
                has_pay,
                budget,
                &mut dispatched,
                &mut err_out,
            )
        };
        if !ok {
            return Err(JscEvaluationError {
                code: JscEvaluationErrorCode::EvaluationFailed,
                message: "Hermes AOT renderer intent dispatch failed.".to_string(),
                asset_name: None,
                detail: Some(err_out.into_string_or("dispatchIntent failed")),
            });
        }
        Ok(dispatched)
    }

    fn release_module_namespace(&mut self, module_namespace_id: &str) {
        self.execution_limits.remove(module_namespace_id);
        unsafe {
            qua_hermes_release_namespace(
                self.raw,
                module_namespace_id.as_ptr() as *const c_char,
                module_namespace_id.len(),
            );
        }
    }
}

fn sanitize_id(raw: &str) -> String {
    let out: String = raw
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || matches!(ch, '.' | '-' | '_') {
                ch
            } else {
                '_'
            }
        })
        .collect();
    if out.is_empty() {
        "pkg".to_string()
    } else {
        out
    }
}

fn is_supported_hermes_module_asset(asset_name: &str) -> bool {
    let stripped = asset_name
        .find(['?', '#'])
        .map_or(asset_name, |idx| &asset_name[..idx]);
    let base = stripped
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    base.ends_with(".hbc")
        || base.ends_with(".js")
        || base.ends_with(".mjs")
        || base.ends_with(".cjs")
}

fn validate_hermes_hbc_request(request: &JscEvaluationRequest) -> Result<(), JscEvaluationError> {
    let asset_name = request.module.asset_name.as_str();
    if request.limits.max_execution_time_ms > 60_000 {
        return Err(JscEvaluationError {
            code: JscEvaluationErrorCode::InvalidArguments,
            message: "Hermes AOT maxExecutionTimeMs must be between 0 and 60000.".to_string(),
            asset_name: Some(asset_name.to_string()),
            detail: None,
        });
    }
    if asset_name.is_empty() {
        return Err(JscEvaluationError {
            code: JscEvaluationErrorCode::MissingAssetName,
            message: "Hermes AOT module evaluation requires an assetName.".to_string(),
            asset_name: None,
            detail: None,
        });
    }
    if is_forbidden_runtime_module_asset_name(asset_name) {
        return Err(JscEvaluationError {
            code: JscEvaluationErrorCode::ForbiddenAssetName,
            message: format!(
                "Hermes AOT module assetName \"{asset_name}\" must be package-relative."
            ),
            asset_name: Some(asset_name.to_string()),
            detail: None,
        });
    }
    if is_forbidden_native_module_payload(asset_name) {
        return Err(JscEvaluationError {
            code: JscEvaluationErrorCode::ForbiddenNativePayload,
            message: format!(
                "Hermes AOT module assetName \"{asset_name}\" must not reference a native payload."
            ),
            asset_name: Some(asset_name.to_string()),
            detail: None,
        });
    }
    if !is_supported_hermes_module_asset(asset_name) {
        return Err(JscEvaluationError {
            code: JscEvaluationErrorCode::UnsupportedModuleAsset,
            message: format!("Hermes AOT module assetName \"{asset_name}\" must reference a .hbc or JS module asset."),
            asset_name: Some(asset_name.to_string()),
            detail: None,
        });
    }
    if request.module.bytes.len() as u64 > request.limits.max_module_bytes {
        return Err(JscEvaluationError {
            code: JscEvaluationErrorCode::ModuleTooLarge,
            message: format!("Hermes AOT module \"{asset_name}\" exceeds maxModuleBytes."),
            asset_name: Some(asset_name.to_string()),
            detail: Some(format!(
                "module bytes: {}; maxModuleBytes: {}",
                request.module.bytes.len(),
                request.limits.max_module_bytes
            )),
        });
    }
    Ok(())
}

fn parse_prelude_json<T: for<'de> Deserialize<'de>>(json: &str) -> Result<T, JscEvaluationError> {
    serde_json::from_str(json).map_err(|err| JscEvaluationError {
        code: JscEvaluationErrorCode::EvaluationFailed,
        message: "Failed decoding Hermes AOT prelude response.".to_string(),
        asset_name: None,
        detail: Some(err.to_string()),
    })
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PreludeCounts {
    namespaces: usize,
    step_runs: usize,
    step_resumes: usize,
    listeners: usize,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PreludeEvalReply {
    ok: bool,
    #[serde(default)]
    code: Option<JscEvaluationErrorCode>,
    #[serde(default)]
    message: Option<String>,
    #[serde(default)]
    detail: Option<String>,
}

impl PreludeEvalReply {
    fn into_error(self, asset_name: Option<String>) -> JscEvaluationError {
        JscEvaluationError {
            code: self
                .code
                .unwrap_or(JscEvaluationErrorCode::EvaluationFailed),
            message: self
                .message
                .unwrap_or_else(|| "Hermes AOT evaluation failed.".to_string()),
            asset_name,
            detail: self.detail,
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PreludeExportReply {
    ok: bool,
    #[serde(default)]
    value_json: Option<String>,
    #[serde(default)]
    code: Option<JscEvaluationErrorCode>,
    #[serde(default)]
    message: Option<String>,
    #[serde(default)]
    detail: Option<String>,
}

impl PreludeExportReply {
    fn into_error(self) -> JscEvaluationError {
        JscEvaluationError {
            code: self
                .code
                .unwrap_or(JscEvaluationErrorCode::EvaluationFailed),
            message: self
                .message
                .unwrap_or_else(|| "Hermes AOT export call failed.".to_string()),
            asset_name: None,
            detail: self.detail,
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PreludeFactoryReply {
    ok: bool,
    #[serde(default)]
    steps: Option<Vec<JscGameStepDescriptor>>,
    #[serde(default)]
    code: Option<JscEvaluationErrorCode>,
    #[serde(default)]
    message: Option<String>,
    #[serde(default)]
    detail: Option<String>,
}

impl PreludeFactoryReply {
    fn into_error(self) -> JscEvaluationError {
        JscEvaluationError {
            code: self
                .code
                .unwrap_or(JscEvaluationErrorCode::EvaluationFailed),
            message: self
                .message
                .unwrap_or_else(|| "Hermes AOT GameStep factory failed.".to_string()),
            asset_name: None,
            detail: self.detail,
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PreludeStepRunReply {
    ok: bool,
    #[serde(default)]
    commands: Option<Vec<JscGameStepCommand>>,
    #[serde(default)]
    pending_wait: Option<JscGameStepWaitRequest>,
    #[serde(default)]
    pending_translation: Option<JscGameStepTranslationRequest>,
    #[serde(default)]
    pending_pipeline_emit: Option<JscGameStepPipelineEmitRequest>,
    #[serde(default)]
    pending_helper_call: Option<JscGameStepHelperCallRequest>,
    #[serde(default)]
    pipeline_subscriptions: Option<Vec<JscPipelineSubscriptionChange>>,
    #[serde(default)]
    code: Option<JscEvaluationErrorCode>,
    #[serde(default)]
    message: Option<String>,
    #[serde(default)]
    detail: Option<String>,
}

impl PreludeStepRunReply {
    fn into_result(self) -> JscGameStepRunResult {
        if !self.ok {
            return Err(JscEvaluationError {
                code: self.code.unwrap_or(JscEvaluationErrorCode::StepRunFailed),
                message: self
                    .message
                    .unwrap_or_else(|| "Hermes AOT GameStep run failed.".to_string()),
                asset_name: None,
                detail: self.detail,
            });
        }
        let commands = self.commands.unwrap_or_default();
        let subscriptions = self.pipeline_subscriptions.unwrap_or_default();
        let resp = if let Some(wait) = self.pending_wait {
            JscGameStepRunResponse::pending(commands, wait)
        } else if let Some(tr) = self.pending_translation {
            JscGameStepRunResponse::pending_translation(commands, tr)
        } else if let Some(pe) = self.pending_pipeline_emit {
            JscGameStepRunResponse::pending_pipeline_emit(commands, pe)
        } else if let Some(hc) = self.pending_helper_call {
            JscGameStepRunResponse::pending_helper_call(commands, hc)
        } else {
            JscGameStepRunResponse::success(commands)
        };
        Ok(resp.with_pipeline_subscriptions(subscriptions))
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PreludeListenerReply {
    ok: bool,
    #[serde(default)]
    commands: Option<Vec<JscGameStepCommand>>,
    #[serde(default)]
    pipeline_subscriptions: Option<Vec<JscPipelineSubscriptionChange>>,
    #[serde(default)]
    code: Option<JscEvaluationErrorCode>,
    #[serde(default)]
    message: Option<String>,
    #[serde(default)]
    detail: Option<String>,
}

impl PreludeListenerReply {
    fn into_error(self) -> JscEvaluationError {
        JscEvaluationError {
            code: self
                .code
                .unwrap_or(JscEvaluationErrorCode::EvaluationFailed),
            message: self
                .message
                .unwrap_or_else(|| "Hermes AOT pipeline listener dispatch failed.".to_string()),
            asset_name: None,
            detail: self.detail,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::jsc::{JscRuntimeModuleKind, JscRuntimeModuleRecord};
    use std::collections::HashMap;
    use std::path::PathBuf;
    use std::process::Command;
    use std::sync::OnceLock;

    /// Bytecode for a small app bundle, shared by every runtime as the embedded app is.
    fn resident_app_bytecode() -> &'static [u8] {
        static BYTECODE: OnceLock<Vec<u8>> = OnceLock::new();
        BYTECODE.get_or_init(|| {
            compile_test_hbc(include_str!("resident_app_fixture.js"), "resident-app")
        })
    }

    fn compile_test_hbc(js_source: &str, tag: &str) -> Vec<u8> {
        let sdk_dir = std::env::var_os("QUA_HERMES_AOT_SDK_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                    .ancestors()
                    .nth(4)
                    .unwrap()
                    .join(".local/hermes-aot")
            });
        let exe = if cfg!(windows) {
            "hermesc.exe"
        } else {
            "hermesc"
        };
        let hermesc = sdk_dir.join("bin").join(exe);
        let pid = std::process::id();
        let tid = format!("{:?}", std::thread::current().id())
            .chars()
            .filter(|c| c.is_ascii_alphanumeric())
            .collect::<String>();
        let js_path = std::env::temp_dir().join(format!("qua-hermes-{tag}-{pid}-{tid}.js"));
        let hbc_path = std::env::temp_dir().join(format!("qua-hermes-{tag}-{pid}-{tid}.hbc"));
        std::fs::write(&js_path, js_source).unwrap();
        let status = Command::new(&hermesc)
            .args([
                "-O",
                "-w",
                "-Xes6-block-scoping",
                "-Xasync-generators",
                "-emit-async-break-check",
                "-emit-binary",
                "-out",
            ])
            .arg(&hbc_path)
            .arg(&js_path)
            .status()
            .expect("run hermesc");
        let _ = std::fs::remove_file(&js_path);
        assert!(status.success(), "hermesc should compile test JS");
        let bytes = std::fs::read(&hbc_path).unwrap();
        let _ = std::fs::remove_file(&hbc_path);
        bytes
    }

    #[test]
    fn resident_bytecode_executes_proxy_bigint_storage_and_intents() {
        let mut evaluator =
            HermesAotEvaluator::new().expect("Hermes AOT runtime should initialize");
        let mut records: HashMap<String, String> = HashMap::new();
        evaluator
            .install_product_storage(move |op, key, val| match op {
                "write" => {
                    records.insert(key.to_string(), val.unwrap_or_default().to_string());
                    Ok("true".into())
                }
                "read" => Ok(records.get(key).cloned().unwrap_or_default()),
                _ => Err("unsupported op".into()),
            })
            .expect("storage should install");

        let eval = evaluator
            .evaluate_resident_bytecode(
                resident_app_bytecode(),
                "demo.native.aot",
                &JscSandboxLimits::default(),
            )
            .expect("embedded bytecode should evaluate");
        let ns_id = eval.module_namespace_id.unwrap();

        let boot = evaluator
            .call_module_export(&JscModuleExportCallRequest {
                module_namespace_id: ns_id.clone(),
                export_name: "bootstrap".into(),
                args_json: Some("[]".into()),
            })
            .expect("bootstrap should resolve microtasks");
        assert_eq!(boot.value_json.as_deref(), Some("true"));

        let initial_msgs = evaluator.drain_native_pipeline_messages().unwrap();
        assert_eq!(initial_msgs.len(), 1);
        assert_eq!(initial_msgs[0].event, "view/update");
        assert!(initial_msgs[0]
            .payload_json
            .contains("\"proxyCount\":\"42\""));

        let stored = evaluator
            .call_module_export(&JscModuleExportCallRequest {
                module_namespace_id: ns_id.clone(),
                export_name: "writeAndReadStorage".into(),
                args_json: Some("[\"slot-1\",\"saved-ok\"]".into()),
            })
            .unwrap();
        assert_eq!(stored.value_json.as_deref(), Some("\"saved-ok\""));

        let dispatched = evaluator
            .dispatch_renderer_intent(&NativeRendererIntent {
                r#type: "ui/intent".into(),
                payload_json: Some("{\"action\":\"start\"}".into()),
            })
            .unwrap();
        assert!(dispatched);

        let after_intent = evaluator.drain_native_pipeline_messages().unwrap();
        assert_eq!(after_intent.len(), 1);
        assert!(after_intent[0]
            .payload_json
            .contains("\"weakTracked\":\"tracked\""));
        assert!(after_intent[0]
            .payload_json
            .contains("\"intentType\":\"ui/intent\""));

        evaluator
            .call_module_export(&JscModuleExportCallRequest {
                module_namespace_id: ns_id.clone(),
                export_name: "scheduleDelayedPing".into(),
                args_json: Some("[0]".into()),
            })
            .unwrap();
        assert!(evaluator.native_job_delay().unwrap().is_some());
        evaluator.pump_native_jobs().unwrap();
        let timer_msgs = evaluator.drain_native_pipeline_messages().unwrap();
        assert_eq!(timer_msgs.len(), 1);
        assert_eq!(timer_msgs[0].event, "timer/fired");

        evaluator
            .call_module_export(&JscModuleExportCallRequest {
                module_namespace_id: ns_id,
                export_name: "destroy".into(),
                args_json: Some("[]".into()),
            })
            .unwrap();
    }

    #[test]
    fn rejects_plain_text_js_source_fail_closed() {
        let mut evaluator = HermesAotEvaluator::new().unwrap();
        let plain_js = b"export function hello() { return 1; }";
        let err = evaluator
            .evaluate_module(&JscEvaluationRequest {
                module: JscRuntimeModuleRecord {
                    asset_name: "scripts/plain.js".into(),
                    bundle_name: "runtime.pkg".into(),
                    package_id: "runtime.pkg".into(),
                    kind: JscRuntimeModuleKind::Script,
                    code: String::from_utf8_lossy(plain_js).into_owned(),
                    bytes: plain_js.to_vec(),
                },
                module_graph: vec![],
                limits: JscSandboxLimits::default(),
            })
            .expect_err("Hermes AOT must reject plain-text JS");
        assert_eq!(err.code, JscEvaluationErrorCode::UnsupportedModuleAsset);
    }

    #[test]
    fn evaluates_precompiled_hbc_gamestep_continuations_and_cleans_up_on_release() {
        let hbc = compile_test_hbc(
            r#"(() => ({
                default(scope) {
                    return [{
                        uuid: 'step.aot.1',
                        metadata: { route: scope?.route ?? 'main' },
                        async run(ctx) {
                            const line = await ctx.t('greeting.key', { name: 'Rin' });
                            ctx.engine.showDialogue({ text: line });
                            await globalThis.__quaNativeSharedModules['@quajs/character'].showWithEngine(ctx.engine, 'mara', { expression: 'smile' });
                            const choice = await ctx.engine.waitFor('choice/select', (p) => p?.id === 'c1');
                            await ctx.pipeline.emit('story/branched', { picked: choice.id });
                            ctx.engine.gotoScene('next-scene');
                        }
                    }];
                }
            }))()"#,
            "gamestep",
        );

        let mut evaluator = HermesAotEvaluator::new().unwrap();
        let eval = evaluator
            .evaluate_module(&JscEvaluationRequest {
                module: JscRuntimeModuleRecord {
                    asset_name: "scripts/chapter.hbc".into(),
                    bundle_name: "runtime.ch2".into(),
                    package_id: "runtime.ch2".into(),
                    kind: JscRuntimeModuleKind::Script,
                    code: String::new(),
                    bytes: hbc,
                },
                module_graph: vec![],
                limits: JscSandboxLimits {
                    max_module_bytes: 1024 * 1024,
                    max_execution_time_ms: 2000,
                },
            })
            .expect(".hbc module should load");
        let ns_id = eval.module_namespace_id.unwrap();
        assert_eq!(evaluator.namespace_count(), 1);

        let factory = evaluator
            .call_game_step_factory(&JscGameStepFactoryCallRequest {
                module_namespace_id: ns_id.clone(),
                export_name: "default".into(),
                scope_json: Some("{\"route\":\"true-end\"}".into()),
            })
            .unwrap();
        let steps = factory.steps.unwrap();
        assert_eq!(steps.len(), 1);
        assert_eq!(steps[0].uuid, "step.aot.1");

        // 1. Suspends on ctx.t
        let run1 = evaluator
            .call_game_step_run(&JscGameStepRunRequest {
                run_handle_id: steps[0].run_handle_id.clone(),
                ctx_json: Some("{\"stepId\":\"step.aot.1\"}".into()),
            })
            .unwrap();
        let tr = run1.pending_translation.expect("should suspend on ctx.t");
        assert_eq!(tr.key, "greeting.key");

        // 2. Resume translation -> records showDialogue -> suspends on helper call
        let run2 = evaluator
            .resume_game_step_run(&JscGameStepResumeRequest {
                resume_handle_id: tr.resume_handle_id,
                payload_json: Some("\"Hello, Rin!\"".into()),
            })
            .unwrap();
        assert_eq!(run2.commands.as_ref().unwrap().len(), 1);
        assert_eq!(run2.commands.as_ref().unwrap()[0].method, "showDialogue");
        let hc = run2
            .pending_helper_call
            .expect("should suspend on character helper");
        assert_eq!(hc.module, "@quajs/character");
        assert_eq!(hc.export_name, "showWithEngine");

        // 3. Resume helper -> suspends on waitFor('choice/select')
        let run3 = evaluator
            .resume_game_step_run(&JscGameStepResumeRequest {
                resume_handle_id: hc.resume_handle_id,
                payload_json: Some("null".into()),
            })
            .unwrap();
        let wait = run3.pending_wait.expect("should suspend on waitFor");
        assert_eq!(wait.event, "choice/select");

        // Non-matching waitFor payload keeps waiting
        let run3_retry = evaluator
            .resume_game_step_run(&JscGameStepResumeRequest {
                resume_handle_id: wait.resume_handle_id,
                payload_json: Some("{\"id\":\"wrong\"}".into()),
            })
            .unwrap();
        let wait2 = run3_retry
            .pending_wait
            .expect("matcher rejected wrong choice");

        // Matching waitFor payload -> suspends on pipeline.emit
        let run4 = evaluator
            .resume_game_step_run(&JscGameStepResumeRequest {
                resume_handle_id: wait2.resume_handle_id,
                payload_json: Some("{\"id\":\"c1\"}".into()),
            })
            .unwrap();
        let pe = run4
            .pending_pipeline_emit
            .expect("should suspend on pipeline.emit");
        assert_eq!(pe.event, "story/branched");

        // 4. Resume pipeline.emit -> emits gotoScene and finishes!
        let run5 = evaluator
            .resume_game_step_run(&JscGameStepResumeRequest {
                resume_handle_id: pe.resume_handle_id,
                payload_json: None,
            })
            .unwrap();
        assert!(run5.pending_wait.is_none());
        assert_eq!(run5.commands.as_ref().unwrap().len(), 1);
        assert_eq!(run5.commands.as_ref().unwrap()[0].method, "gotoScene");

        evaluator.release_module_namespace(&ns_id);
        assert_eq!(evaluator.namespace_count(), 0);
        assert_eq!(evaluator.step_run_handle_count(), 0);
        assert_eq!(evaluator.step_resume_handle_count(), 0);
    }

    #[test]
    fn public_time_limit_watchdog_terminates_runaway_loop_and_parallel_vms_do_not_leak() {
        let loop_hbc =
            compile_test_hbc(r#"(() => ({ spin() { while (true) {} } }))()"#, "watchdog");
        let mut evaluator = HermesAotEvaluator::new_with_max_heap_bytes(64 << 20).unwrap();
        let ns_id = evaluator
            .evaluate_module(&JscEvaluationRequest {
                module: JscRuntimeModuleRecord {
                    asset_name: "scripts/loop.hbc".into(),
                    bundle_name: "sandbox".into(),
                    package_id: "sandbox".into(),
                    kind: JscRuntimeModuleKind::Script,
                    code: String::new(),
                    bytes: loop_hbc,
                },
                module_graph: vec![],
                limits: JscSandboxLimits {
                    max_module_bytes: 1024 * 1024,
                    max_execution_time_ms: 40,
                },
            })
            .unwrap()
            .module_namespace_id
            .unwrap();

        let err = evaluator
            .call_module_export(&JscModuleExportCallRequest {
                module_namespace_id: ns_id,
                export_name: "spin".into(),
                args_json: None,
            })
            .expect_err("watchdog must terminate runaway loop");
        assert_eq!(err.code, JscEvaluationErrorCode::EvaluationFailed);

        // Exercise parallel independent runtime creation/destruction across threads.
        let echo_hbc = std::sync::Arc::new(compile_test_hbc(
            r#"(() => ({ ping(n) { return n + 1; } }))()"#,
            "parallel",
        ));
        let mut threads = Vec::new();
        for t in 0..4 {
            let hbc = echo_hbc.clone();
            threads.push(std::thread::spawn(move || {
                for i in 0..25 {
                    let mut vm = HermesAotEvaluator::new_with_max_heap_bytes(32 << 20).unwrap();
                    let ns = vm
                        .evaluate_module(&JscEvaluationRequest {
                            module: JscRuntimeModuleRecord {
                                asset_name: "scripts/ping.hbc".into(),
                                bundle_name: "b".into(),
                                package_id: "p".into(),
                                kind: JscRuntimeModuleKind::Script,
                                code: String::new(),
                                bytes: (*hbc).clone(),
                            },
                            module_graph: vec![],
                            limits: JscSandboxLimits::default(),
                        })
                        .unwrap()
                        .module_namespace_id
                        .unwrap();
                    let val = vm
                        .call_module_export(&JscModuleExportCallRequest {
                            module_namespace_id: ns,
                            export_name: "ping".into(),
                            args_json: Some(format!("[{}]", t * 100 + i)),
                        })
                        .unwrap();
                    assert_eq!(val.value_json, Some(format!("{}", t * 100 + i + 1)));
                }
            }));
        }
        for th in threads {
            th.join()
                .expect("parallel HermesAotEvaluator thread should succeed");
        }
    }

    #[test]
    fn embedded_bytecode_is_reusable_across_consecutive_runtimes() {
        for cycle in 0..5 {
            let mut evaluator =
                HermesAotEvaluator::new().expect("Hermes AOT runtime should initialize");
            evaluator
                .install_product_storage(move |op, key, val| match op {
                    "write" => Ok(format!("{}:{}:{}", cycle, key, val.unwrap_or_default())),
                    "read" => Ok(format!("cycle-{cycle}")),
                    _ => Err("unsupported".into()),
                })
                .unwrap();
            let ns_id = evaluator
                .evaluate_resident_bytecode(
                    resident_app_bytecode(),
                    "demo.recreate",
                    &JscSandboxLimits::default(),
                )
                .expect("embedded bytecode should evaluate in a fresh runtime")
                .module_namespace_id
                .unwrap();
            let boot = evaluator
                .call_module_export(&JscModuleExportCallRequest {
                    module_namespace_id: ns_id.clone(),
                    export_name: "bootstrap".into(),
                    args_json: Some("[]".into()),
                })
                .unwrap();
            assert_eq!(boot.value_json.as_deref(), Some("true"));
            let msgs = evaluator.drain_native_pipeline_messages().unwrap();
            assert_eq!(msgs.len(), 1);
            assert!(msgs[0].payload_json.contains("\"proxyCount\":\"42\""));
            let read_back = evaluator
                .call_module_export(&JscModuleExportCallRequest {
                    module_namespace_id: ns_id.clone(),
                    export_name: "writeAndReadStorage".into(),
                    args_json: Some("[\"k\",\"v\"]".into()),
                })
                .unwrap();
            assert_eq!(
                read_back.value_json.as_deref(),
                Some(format!("\"cycle-{cycle}\"").as_str())
            );
            evaluator
                .call_module_export(&JscModuleExportCallRequest {
                    module_namespace_id: ns_id,
                    export_name: "destroy".into(),
                    args_json: Some("[]".into()),
                })
                .unwrap();
        }
    }

    #[test]
    fn namespace_prefix_collision_does_not_escape_execution_time_budget() {
        let benign_hbc = compile_test_hbc(
            r#"(() => ({ default() { return [{ uuid: 's.ok', async run() {} }]; } }))()"#,
            "ns-prefix-ok",
        );
        let runaway_step_hbc = compile_test_hbc(
            r#"(() => ({
                default() {
                    return [{
                        uuid: 's.spin',
                        async run() {
                            while (true) {
                                try { while (true) {} } catch (_) {}
                            }
                        }
                    }];
                }
            }))()"#,
            "ns-prefix-spin",
        );

        let mut evaluator = HermesAotEvaluator::new_with_max_heap_bytes(64 << 20).unwrap();
        // Register namespaces 1..=9 with `max_execution_time_ms = 0` (unlimited) under the same package prefix.
        for idx in 1..=9 {
            let ns = evaluator
                .evaluate_module(&JscEvaluationRequest {
                    module: JscRuntimeModuleRecord {
                        asset_name: format!("scripts/m{idx}.hbc"),
                        bundle_name: "pkg".into(),
                        package_id: "pkg".into(),
                        kind: JscRuntimeModuleKind::Script,
                        code: String::new(),
                        bytes: benign_hbc.clone(),
                    },
                    module_graph: vec![],
                    limits: JscSandboxLimits {
                        max_module_bytes: 1024 * 1024,
                        max_execution_time_ms: 0,
                    },
                })
                .unwrap()
                .module_namespace_id
                .unwrap();
            assert!(ns.ends_with(&format!(":ns:{idx}")));
        }

        // Namespace 10 shares prefix `hermes-hbc:pkg:ns:1` with namespace 1, but has a strict 40ms budget.
        let ns10 = evaluator
            .evaluate_module(&JscEvaluationRequest {
                module: JscRuntimeModuleRecord {
                    asset_name: "scripts/m10.hbc".into(),
                    bundle_name: "pkg".into(),
                    package_id: "pkg".into(),
                    kind: JscRuntimeModuleKind::Script,
                    code: String::new(),
                    bytes: runaway_step_hbc,
                },
                module_graph: vec![],
                limits: JscSandboxLimits {
                    max_module_bytes: 1024 * 1024,
                    max_execution_time_ms: 40,
                },
            })
            .unwrap()
            .module_namespace_id
            .unwrap();
        assert!(ns10.ends_with(":ns:10"));

        let steps = evaluator
            .call_game_step_factory(&JscGameStepFactoryCallRequest {
                module_namespace_id: ns10,
                export_name: "default".into(),
                scope_json: None,
            })
            .unwrap()
            .steps
            .unwrap();

        let err = evaluator
            .call_game_step_run(&JscGameStepRunRequest {
                run_handle_id: steps[0].run_handle_id.clone(),
                ctx_json: None,
            })
            .expect_err(
                "ns:10 step handle must enforce ns:10's 40ms watchdog, not ns:1's unlimited budget",
            );
        assert_eq!(err.code, JscEvaluationErrorCode::StepRunFailed);
    }

    #[test]
    fn concurrent_interleaved_gamesteps_isolate_helper_continuations_and_quascript_helpers() {
        let hbc = compile_test_hbc(
            r#"(() => {
                const loaderLeaked = typeof globalThis.__quaNativeEvaluateBytecode !== 'undefined';
                const eng = globalThis.__quaNativeSharedModules['@quajs/engine'];
                const ch = globalThis.__quaNativeSharedModules['@quajs/character'];
                const jsxRt = globalThis.__quaNativeSharedModules['@quajs/quaui/jsx-runtime'];
                const uiSurf = globalThis.__quaNativeSharedModules['@quajs/plugin-ui-surface'];
                return {
                    checkIsolation() {
                        const vnode = jsxRt.jsx('box', { id: 'hud', children: [uiSurf.UiSlot({ name: 'top' })] });
                        const target = eng.packageNode('dlc.ch2', 'ending', { lane: 'true' });
                        const img = eng.image('bg/sky.webp');
                        return { loaderLeaked, vnodeType: vnode.type, slotType: vnode.children[0].type, target, img };
                    },
                    default() {
                        return [
                            {
                                uuid: 'step.a',
                                async run(ctx) {
                                    await ctx.engine.waitFor(eng.RenderToLogicEvents.USER_ADVANCE);
                                    const text = await eng.resolveQuaText(ctx, ['Hello, ', ctx.t('hero.name'), '!']);
                                    await ch.showWithEngine(ctx.engine, 'rin', { expression: 'happy' });
                                    ctx.engine.showDialogue({ text });
                                }
                            },
                            {
                                uuid: 'step.b',
                                async run(ctx) {
                                    await ctx.engine.waitFor(eng.RenderToLogicEvents.USER_CHOICE_SELECT);
                                    await ch.hideWithEngine(ctx.engine, 'mara');
                                    ctx.engine.gotoScene('branch-b');
                                }
                            }
                        ];
                    }
                };
            })()"#,
            "interleaved-steps",
        );

        let mut evaluator = HermesAotEvaluator::new().unwrap();
        let ns_id = evaluator
            .evaluate_module(&JscEvaluationRequest {
                module: JscRuntimeModuleRecord {
                    asset_name: "scripts/interleaved.hbc".into(),
                    bundle_name: "runtime.interleaved".into(),
                    package_id: "runtime.interleaved".into(),
                    kind: JscRuntimeModuleKind::Script,
                    code: String::new(),
                    bytes: hbc,
                },
                module_graph: vec![],
                limits: JscSandboxLimits::default(),
            })
            .unwrap()
            .module_namespace_id
            .unwrap();

        let check: serde_json::Value = serde_json::from_str(
            evaluator
                .call_module_export(&JscModuleExportCallRequest {
                    module_namespace_id: ns_id.clone(),
                    export_name: "checkIsolation".into(),
                    args_json: None,
                })
                .unwrap()
                .value_json
                .as_deref()
                .unwrap(),
        )
        .unwrap();
        assert_eq!(check["loaderLeaked"], false);
        assert_eq!(check["vnodeType"], "box");
        assert_eq!(check["slotType"], "UiSlot");
        assert_eq!(check["target"]["kind"], "package-node");
        assert_eq!(check["target"]["packageId"], "dlc.ch2");
        assert_eq!(check["target"]["nodeId"], "ending");
        assert_eq!(check["img"]["type"], "images");
        assert_eq!(check["img"]["name"], "bg/sky.webp");

        let steps = evaluator
            .call_game_step_factory(&JscGameStepFactoryCallRequest {
                module_namespace_id: ns_id,
                export_name: "default".into(),
                scope_json: None,
            })
            .unwrap()
            .steps
            .unwrap();
        assert_eq!(steps.len(), 2);

        // Start Step A -> suspends on user/advance
        let a1 = evaluator
            .call_game_step_run(&JscGameStepRunRequest {
                run_handle_id: steps[0].run_handle_id.clone(),
                ctx_json: None,
            })
            .unwrap();
        let a_wait = a1.pending_wait.expect("Step A waits for user/advance");
        assert_eq!(a_wait.event, "user/advance");

        // Start Step B while Step A is suspended -> suspends on user/choice_select
        let b1 = evaluator
            .call_game_step_run(&JscGameStepRunRequest {
                run_handle_id: steps[1].run_handle_id.clone(),
                ctx_json: None,
            })
            .unwrap();
        let b_wait = b1
            .pending_wait
            .expect("Step B waits for user/choice_select");
        assert_eq!(b_wait.event, "user/choice_select");

        // Resume Step A -> resolveQuaText awaits ctx.t('hero.name')
        let a2 = evaluator
            .resume_game_step_run(&JscGameStepResumeRequest {
                resume_handle_id: a_wait.resume_handle_id,
                payload_json: Some("{}".into()),
            })
            .unwrap();
        let a_tr = a2
            .pending_translation
            .expect("Step A suspends on translation");
        assert_eq!(a_tr.key, "hero.name");

        // Resume Step A translation -> must suspend on Step A's showWithEngine helper (NOT Step B's state!)
        let a3 = evaluator
            .resume_game_step_run(&JscGameStepResumeRequest {
                resume_handle_id: a_tr.resume_handle_id,
                payload_json: Some("\"Rin\"".into()),
            })
            .unwrap();
        let a_hc = a3
            .pending_helper_call
            .expect("Step A suspends on its own helper call");
        assert_eq!(a_hc.export_name, "showWithEngine");

        // Interleave Step B resume -> Step B must suspend on hideWithEngine independently
        let b2 = evaluator
            .resume_game_step_run(&JscGameStepResumeRequest {
                resume_handle_id: b_wait.resume_handle_id,
                payload_json: Some("{\"choiceId\":\"c1\"}".into()),
            })
            .unwrap();
        let b_hc = b2
            .pending_helper_call
            .expect("Step B suspends on its own helper call");
        assert_eq!(b_hc.export_name, "hideWithEngine");

        // Finish Step A
        let a4 = evaluator
            .resume_game_step_run(&JscGameStepResumeRequest {
                resume_handle_id: a_hc.resume_handle_id,
                payload_json: Some("null".into()),
            })
            .unwrap();
        let a_cmds = a4.commands.unwrap();
        assert_eq!(a_cmds.len(), 1);
        assert_eq!(a_cmds[0].method, "showDialogue");
        assert!(a_cmds[0]
            .args_json
            .as_deref()
            .unwrap()
            .contains("Hello, Rin!"));

        // Finish Step B
        let b3 = evaluator
            .resume_game_step_run(&JscGameStepResumeRequest {
                resume_handle_id: b_hc.resume_handle_id,
                payload_json: Some("null".into()),
            })
            .unwrap();
        let b_cmds = b3.commands.unwrap();
        assert_eq!(b_cmds.len(), 1);
        assert_eq!(b_cmds[0].method, "gotoScene");
    }

    fn load_script(
        evaluator: &mut HermesAotEvaluator,
        js_source: &str,
        tag: &str,
        max_execution_time_ms: u64,
    ) -> String {
        evaluator
            .evaluate_module(&JscEvaluationRequest {
                module: JscRuntimeModuleRecord {
                    asset_name: format!("scripts/{tag}.hbc"),
                    bundle_name: "runtime.test".into(),
                    package_id: "runtime.test".into(),
                    kind: JscRuntimeModuleKind::Script,
                    code: String::new(),
                    bytes: compile_test_hbc(js_source, tag),
                },
                module_graph: vec![],
                limits: JscSandboxLimits {
                    max_module_bytes: 1024 * 1024,
                    max_execution_time_ms,
                },
            })
            .expect("test module should evaluate")
            .module_namespace_id
            .unwrap()
    }

    fn call(
        evaluator: &mut HermesAotEvaluator,
        namespace: &str,
        export: &str,
        args: serde_json::Value,
    ) -> Result<serde_json::Value, JscEvaluationError> {
        let response = evaluator.call_module_export(&JscModuleExportCallRequest {
            module_namespace_id: namespace.into(),
            export_name: export.into(),
            args_json: Some(args.to_string()),
        })?;
        Ok(response.value_json.map_or(serde_json::Value::Null, |json| {
            serde_json::from_str(&json).unwrap()
        }))
    }

    #[test]
    fn time_limit_expiring_in_native_code_does_not_interrupt_the_next_call() {
        let mut evaluator = HermesAotEvaluator::new().unwrap();
        evaluator
            .install_product_storage(|_, _, _| {
                std::thread::sleep(Duration::from_millis(80));
                Ok("slow".into())
            })
            .unwrap();
        let namespace = load_script(
            &mut evaluator,
            r#"(() => ({
                // The bridge serializes this result after the last break check in this module.
                slowResult() { return { toJSON: globalThis.__quaNativeProductStorage.bind(null, 'read', 'key') }; },
                ping(value) { return value + 1; }
            }))()"#,
            "native-overrun",
            20,
        );
        for round in 0..5 {
            assert_eq!(
                call(
                    &mut evaluator,
                    &namespace,
                    "slowResult",
                    serde_json::json!([])
                )
                .unwrap(),
                "slow"
            );
            assert_eq!(
                call(
                    &mut evaluator,
                    &namespace,
                    "ping",
                    serde_json::json!([round])
                )
                .unwrap(),
                round + 1
            );
        }
    }

    #[test]
    fn exhausting_the_heap_fails_the_runtime_without_aborting_the_process() {
        let mut evaluator = HermesAotEvaluator::new_with_max_heap_bytes(32 << 20).unwrap();
        let namespace = load_script(
            &mut evaluator,
            r#"(() => ({
                hoard() {
                    const kept = [];
                    while (true) kept.push(new Array(1000).fill(0.5));
                },
                ping() { return 1; }
            }))()"#,
            "heap-limit",
            0,
        );
        for export in ["hoard", "ping"] {
            let error = call(&mut evaluator, &namespace, export, serde_json::json!([]))
                .expect_err("a runtime that ran out of heap must stay failed");
            assert!(error.detail.unwrap().contains("heap limit"));
        }
        drop(evaluator);

        let mut fresh = HermesAotEvaluator::new().unwrap();
        let namespace = load_script(
            &mut fresh,
            "(() => ({ ping() { return 1; } }))()",
            "after-oom",
            0,
        );
        assert_eq!(
            call(&mut fresh, &namespace, "ping", serde_json::json!([])).unwrap(),
            1
        );
    }

    #[test]
    fn pipeline_listeners_reject_pending_continuations_and_stay_usable() {
        let mut evaluator = HermesAotEvaluator::new().unwrap();
        let namespace = load_script(
            &mut evaluator,
            r#"(() => ({
                default() {
                    return [{
                        uuid: 'listeners',
                        async run(ctx) {
                            ctx.pipeline.on('test/wait', () => ctx.engine.waitFor('user/advance'));
                            ctx.pipeline.on('test/late', async () => {
                                await Promise.resolve();
                                await ctx.t('late.key');
                            });
                            ctx.pipeline.on('test/swallowed', async () => {
                                try { await ctx.pipeline.emit('nested', {}); } catch {}
                            });
                            ctx.pipeline.on('test/never', () => new Promise(() => {}));
                            ctx.pipeline.on('test/throws', () => { throw new Error('listener bug'); });
                            ctx.pipeline.on('test/settles', async () => {
                                await Promise.resolve();
                                ctx.engine.gotoScene('after-listener');
                            });
                        }
                    }];
                }
            }))()"#,
            "listeners",
            0,
        );
        let steps = evaluator
            .call_game_step_factory(&JscGameStepFactoryCallRequest {
                module_namespace_id: namespace,
                export_name: "default".into(),
                scope_json: None,
            })
            .unwrap()
            .steps
            .unwrap();
        let subscriptions: BTreeMap<String, String> = evaluator
            .call_game_step_run(&JscGameStepRunRequest {
                run_handle_id: steps[0].run_handle_id.clone(),
                ctx_json: None,
            })
            .unwrap()
            .pipeline_subscriptions
            .unwrap()
            .into_iter()
            .map(|change| (change.event, change.subscription_id))
            .collect();
        let mut dispatch = |event: &str| {
            evaluator.dispatch_pipeline_listener(&JscPipelineListenerDispatchRequest {
                subscription_id: subscriptions[event].clone(),
                context_json: serde_json::json!({ "event": { "type": event } }).to_string(),
            })
        };
        for event in ["test/wait", "test/late", "test/swallowed", "test/never"] {
            let error = dispatch(event).expect_err("a listener cannot suspend");
            assert_eq!(
                error.code,
                JscEvaluationErrorCode::UnsupportedStepContextCommand,
                "{event}"
            );
            assert!(
                error.message.contains("pending continuation"),
                "{event}: {}",
                error.message
            );

            let commands = dispatch("test/settles").unwrap().commands.unwrap();
            assert_eq!(commands.len(), 1, "after {event}");
            assert_eq!(commands[0].method, "gotoScene");
        }
        let error = dispatch("test/throws").unwrap_err();
        assert_eq!(error.code, JscEvaluationErrorCode::EvaluationFailed);
        assert!(error.detail.unwrap().contains("listener bug"));
    }

    #[test]
    fn text_codecs_follow_the_encoding_standard() {
        let mut evaluator = HermesAotEvaluator::new().unwrap();
        let namespace = load_script(
            &mut evaluator,
            r#"(() => ({
                decode(bytes, options) { return new TextDecoder('utf-8', options).decode(Uint8Array.from(bytes)); },
                encode(text) { return Array.from(new TextEncoder().encode(text)); },
                stream(chunks) {
                    const decoder = new TextDecoder();
                    return chunks.map(chunk => decoder.decode(Uint8Array.from(chunk), { stream: true })).concat(decoder.decode());
                },
                latin1() { return new TextDecoder('latin1'); },
                loneSurrogate() { return Array.from(new TextEncoder().encode('a\ud800b')); }
            }))()"#,
            "codecs",
            0,
        );
        let mut run =
            |export: &str, args: serde_json::Value| call(&mut evaluator, &namespace, export, args);
        use serde_json::json;
        let text = "Qua \u{e9} \u{65e5}\u{672c} \u{1f3ae}";
        assert_eq!(
            run("encode", json!([text])).unwrap(),
            json!(text.as_bytes())
        );
        assert_eq!(run("decode", json!([text.as_bytes()])).unwrap(), text);
        assert_eq!(
            run("loneSurrogate", json!([])).unwrap(),
            json!([97, 0xef, 0xbf, 0xbd, 98])
        );
        // Truncated and invalid sequences become one U+FFFD per maximal subpart.
        assert_eq!(
            run("decode", json!([[0xc3, 0x28, 0xe2, 0x82, 0xff]])).unwrap(),
            "\u{fffd}(\u{fffd}\u{fffd}"
        );
        assert_eq!(
            run("decode", json!([[0xed, 0xa0, 0x80]])).unwrap(),
            "\u{fffd}\u{fffd}\u{fffd}"
        );
        assert_eq!(
            run("decode", json!([[0xef, 0xbb, 0xbf, 0x41]])).unwrap(),
            "A"
        );
        assert_eq!(
            run(
                "decode",
                json!([[0xef, 0xbb, 0xbf, 0x41], { "ignoreBOM": true }])
            )
            .unwrap(),
            "\u{feff}A"
        );
        assert!(run("decode", json!([[0xff], { "fatal": true }])).is_err());
        assert_eq!(
            run(
                "stream",
                json!([[[0xf0, 0x9f], [0x8e], [0xae, 0x21], [0xe2]]])
            )
            .unwrap(),
            json!(["", "", "\u{1f3ae}!", "", "\u{fffd}"])
        );
        assert!(run("latin1", json!([])).is_err());
    }

    #[test]
    fn resident_app_can_evaluate_verified_bytecode_modules() {
        let mut evaluator = HermesAotEvaluator::new().unwrap();
        evaluator.install_resident_bytecode_loader().unwrap();
        let namespace = load_script(
            &mut evaluator,
            r#"(() => ({
                load(bytes) {
                    // An offset view proves that only the viewed bytes are read.
                    const padded = new Uint8Array(bytes.length + 5).fill(255);
                    padded.set(bytes, 3);
                    const view = padded.subarray(3, 3 + bytes.length);
                    return globalThis.__quaNativeEvaluateBytecode(view, 'dlc/scripts/chapter.hbc').answer();
                }
            }))()"#,
            "resident-loader",
            0,
        );
        let module = compile_test_hbc("(() => ({ answer: () => 42 }))()", "resident-module");
        assert_eq!(
            call(
                &mut evaluator,
                &namespace,
                "load",
                serde_json::json!([module])
            )
            .unwrap(),
            42
        );
        let error = call(
            &mut evaluator,
            &namespace,
            "load",
            serde_json::json!([b"export {}"]),
        )
        .unwrap_err();
        assert!(format!("{error:?}").contains("plain-text JS"));
    }

    #[test]
    fn resident_app_calls_host_services_with_text_and_bytes() {
        let mut evaluator = HermesAotEvaluator::new().unwrap();
        evaluator
            .install_host_service(|request, bytes| match request {
                "sum" => Ok(HostServiceReply::Json(
                    bytes
                        .map_or(-1, |b| b.iter().map(|x| *x as i64).sum())
                        .to_string(),
                )),
                "reverse" => Ok(HostServiceReply::Bytes(
                    bytes.unwrap_or_default().iter().rev().copied().collect(),
                )),
                "panic" => panic!("host service test panic"),
                other => Err(format!("unknown request \u{201c}{other}\u{201d}")),
            })
            .unwrap();
        let namespace = load_script(
            &mut evaluator,
            r#"(() => ({
                run() {
                    const host = globalThis.__quaNativeHostService;
                    const fails = (...args) => {
                        try { host(...args); return ''; }
                        catch (error) { return error.message; }
                    };
                    const view = new Uint8Array([9, 1, 2, 3, 9]).subarray(1, 4);
                    const reversed = host('reverse', view);
                    return {
                        text: [host('sum'), host('sum', view), host('sum', new Uint8Array())],
                        bytes: Array.from(new Uint8Array(reversed)),
                        empty: host('reverse', new Uint8Array()).byteLength,
                        errors: [fails('nope'), fails('panic'), fails('sum', 'text'), fails(1)],
                    };
                }
            }))()"#,
            "host-service",
            0,
        );
        assert_eq!(
            call(&mut evaluator, &namespace, "run", serde_json::json!([])).unwrap(),
            serde_json::json!({
                "text": ["-1", "6", "0"],
                "bytes": [3, 2, 1],
                "empty": 0,
                "errors": [
                    "unknown request \u{201c}nope\u{201d}",
                    "Host service panicked",
                    "Expected a Uint8Array",
                    "Host services expect a request and optional bytes",
                ],
            })
        );
    }
}
