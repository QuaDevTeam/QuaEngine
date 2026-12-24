use serde::{Deserialize, Serialize};

mod registry;
mod renderer_bridge;
mod validation;

pub use registry::{
    js_module_namespace_id, JsModuleNamespaceRecord, JsModuleNamespaceRegistry,
    JsModuleNamespaceSummary,
};
pub use renderer_bridge::JsRendererIntentHost;
pub use validation::{
    is_forbidden_native_module_payload, is_forbidden_runtime_module_asset_name,
    is_supported_js_module_asset, validate_js_evaluation_request,
    validate_js_game_step_factory_call_request, validate_js_game_step_resume_request,
    validate_js_game_step_run_request, validate_js_module_export_call_request,
    validate_js_pipeline_listener_dispatch_request,
};

pub const UNSUPPORTED_JS_ENGINE_VERSION: &str = "unsupported";

pub fn js_engine_version() -> &'static str {
    #[cfg(feature = "hermes-aot")]
    {
        crate::hermes::HERMES_AOT_RUNTIME_VERSION
    }
    #[cfg(not(feature = "hermes-aot"))]
    {
        UNSUPPORTED_JS_ENGINE_VERSION
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum JsRuntimeModuleKind {
    Script,
    Scene,
    EnginePlugin,
    StoreMigration,
    UiSurface,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JsRuntimeModuleRecord {
    pub asset_name: String,
    pub bundle_name: String,
    pub package_id: String,
    pub kind: JsRuntimeModuleKind,
    pub code: String,
    pub bytes: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JsSandboxLimits {
    pub max_module_bytes: u64,
    pub max_execution_time_ms: u64,
}

impl Default for JsSandboxLimits {
    fn default() -> Self {
        Self {
            max_module_bytes: 4 * 1024 * 1024,
            max_execution_time_ms: 0,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JsEvaluationRequest {
    pub module: JsRuntimeModuleRecord,
    pub limits: JsSandboxLimits,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JsEvaluationResponse {
    pub ok: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub module_namespace_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<JsEvaluationError>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JsModuleExportCallRequest {
    pub module_namespace_id: String,
    pub export_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub args_json: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JsModuleExportCallResponse {
    pub ok: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value_json: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<JsEvaluationError>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JsPipelineMessage {
    pub event: String,
    pub payload_json: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JsGameStepFactoryCallRequest {
    pub module_namespace_id: String,
    pub export_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scope_json: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JsGameStepDescriptor {
    pub uuid: String,
    pub run_handle_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub metadata_json: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JsGameStepFactoryCallResponse {
    pub ok: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub steps: Option<Vec<JsGameStepDescriptor>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<JsEvaluationError>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JsGameStepRunRequest {
    pub run_handle_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ctx_json: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JsGameStepWaitRequest {
    pub resume_handle_id: String,
    pub event: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JsGameStepTranslationRequest {
    pub resume_handle_id: String,
    pub key: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub options_json: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JsGameStepPipelineEmitRequest {
    pub resume_handle_id: String,
    pub event: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub payload_json: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum JsPipelineSubscriptionOperation {
    Subscribe,
    Unsubscribe,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JsPipelineSubscriptionChange {
    pub op: JsPipelineSubscriptionOperation,
    pub subscription_id: String,
    pub module_namespace_id: String,
    pub event: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JsPipelineListenerDispatchRequest {
    pub subscription_id: String,
    pub context_json: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JsPipelineListenerDispatchResponse {
    pub ok: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub commands: Option<Vec<JsGameStepCommand>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pipeline_subscriptions: Option<Vec<JsPipelineSubscriptionChange>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<JsEvaluationError>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JsGameStepHelperCallRequest {
    pub resume_handle_id: String,
    pub module: String,
    pub export_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub args_json: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JsGameStepResumeRequest {
    pub resume_handle_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub payload_json: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JsGameStepCommand {
    pub target: String,
    pub method: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub args_json: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JsGameStepRunResponse {
    pub ok: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub commands: Option<Vec<JsGameStepCommand>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pending_wait: Option<JsGameStepWaitRequest>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pending_translation: Option<JsGameStepTranslationRequest>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pending_pipeline_emit: Option<JsGameStepPipelineEmitRequest>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pending_helper_call: Option<JsGameStepHelperCallRequest>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pipeline_subscriptions: Option<Vec<JsPipelineSubscriptionChange>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<JsEvaluationError>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum JsEvaluationErrorCode {
    MissingAssetName,
    ForbiddenAssetName,
    ForbiddenNativePayload,
    UnsupportedModuleAsset,
    ModuleTooLarge,
    MissingModuleNamespace,
    MissingExportName,
    MissingExport,
    ExportNotCallable,
    InvalidArguments,
    InvalidScope,
    InvalidStepContext,
    InvalidStepFactoryResult,
    InvalidStepDescriptor,
    MissingRunHandle,
    MissingResumeHandle,
    InvalidWaitEvent,
    InvalidTranslationRequest,
    InvalidPipelineRequest,
    InvalidHelperCallRequest,
    InvalidResumePayload,
    StepRunFailed,
    UnsupportedStepContextCommand,
    UnsupportedReturnValue,
    EvaluationFailed,
    UnsupportedRuntime,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JsEvaluationError {
    pub code: JsEvaluationErrorCode,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asset_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

impl JsEvaluationResponse {
    pub fn success(module_namespace_id: impl Into<String>) -> Self {
        Self {
            ok: true,
            module_namespace_id: Some(module_namespace_id.into()),
            error: None,
        }
    }

    pub fn error(error: JsEvaluationError) -> Self {
        Self {
            ok: false,
            module_namespace_id: None,
            error: Some(error),
        }
    }
}

impl JsModuleExportCallResponse {
    pub fn success(value_json: Option<String>) -> Self {
        Self {
            ok: true,
            value_json,
            error: None,
        }
    }

    pub fn error(error: JsEvaluationError) -> Self {
        Self {
            ok: false,
            value_json: None,
            error: Some(error),
        }
    }
}

impl JsGameStepFactoryCallResponse {
    pub fn success(steps: Vec<JsGameStepDescriptor>) -> Self {
        Self {
            ok: true,
            steps: Some(steps),
            error: None,
        }
    }

    pub fn error(error: JsEvaluationError) -> Self {
        Self {
            ok: false,
            steps: None,
            error: Some(error),
        }
    }
}

impl JsGameStepRunResponse {
    pub fn success(commands: Vec<JsGameStepCommand>) -> Self {
        Self {
            ok: true,
            commands: Some(commands),
            pending_wait: None,
            pending_translation: None,
            pending_pipeline_emit: None,
            pending_helper_call: None,
            pipeline_subscriptions: None,
            error: None,
        }
    }

    pub fn with_pipeline_subscriptions(
        mut self,
        subscriptions: Vec<JsPipelineSubscriptionChange>,
    ) -> Self {
        if !subscriptions.is_empty() {
            self.pipeline_subscriptions = Some(subscriptions);
        }
        self
    }

    pub fn pending(commands: Vec<JsGameStepCommand>, pending_wait: JsGameStepWaitRequest) -> Self {
        Self {
            ok: true,
            commands: Some(commands),
            pending_wait: Some(pending_wait),
            pending_translation: None,
            pending_pipeline_emit: None,
            pending_helper_call: None,
            pipeline_subscriptions: None,
            error: None,
        }
    }

    pub fn pending_translation(
        commands: Vec<JsGameStepCommand>,
        pending_translation: JsGameStepTranslationRequest,
    ) -> Self {
        Self {
            ok: true,
            commands: Some(commands),
            pending_wait: None,
            pending_translation: Some(pending_translation),
            pending_pipeline_emit: None,
            pending_helper_call: None,
            pipeline_subscriptions: None,
            error: None,
        }
    }

    pub fn pending_pipeline_emit(
        commands: Vec<JsGameStepCommand>,
        pending_pipeline_emit: JsGameStepPipelineEmitRequest,
    ) -> Self {
        Self {
            ok: true,
            commands: Some(commands),
            pending_wait: None,
            pending_translation: None,
            pending_pipeline_emit: Some(pending_pipeline_emit),
            pending_helper_call: None,
            pipeline_subscriptions: None,
            error: None,
        }
    }

    pub fn pending_helper_call(
        commands: Vec<JsGameStepCommand>,
        pending_helper_call: JsGameStepHelperCallRequest,
    ) -> Self {
        Self {
            ok: true,
            commands: Some(commands),
            pending_wait: None,
            pending_translation: None,
            pending_pipeline_emit: None,
            pending_helper_call: Some(pending_helper_call),
            pipeline_subscriptions: None,
            error: None,
        }
    }

    pub fn error(error: JsEvaluationError) -> Self {
        Self {
            ok: false,
            commands: None,
            pending_wait: None,
            pending_translation: None,
            pending_pipeline_emit: None,
            pending_helper_call: None,
            pipeline_subscriptions: None,
            error: Some(error),
        }
    }
}

impl JsPipelineListenerDispatchResponse {
    pub fn success(
        commands: Vec<JsGameStepCommand>,
        subscriptions: Vec<JsPipelineSubscriptionChange>,
    ) -> Self {
        Self {
            ok: true,
            commands: Some(commands),
            pipeline_subscriptions: if subscriptions.is_empty() {
                None
            } else {
                Some(subscriptions)
            },
            error: None,
        }
    }

    pub fn error(error: JsEvaluationError) -> Self {
        Self {
            ok: false,
            commands: None,
            pipeline_subscriptions: None,
            error: Some(error),
        }
    }
}

pub type JsEvaluationResult = Result<JsEvaluationResponse, JsEvaluationError>;
pub type JsModuleExportCallResult = Result<JsModuleExportCallResponse, JsEvaluationError>;
pub type JsGameStepFactoryCallResult = Result<JsGameStepFactoryCallResponse, JsEvaluationError>;
pub type JsGameStepRunResult = Result<JsGameStepRunResponse, JsEvaluationError>;
pub type JsPipelineListenerDispatchResult =
    Result<JsPipelineListenerDispatchResponse, JsEvaluationError>;
pub type JsRendererIntentDispatchResult = Result<bool, JsEvaluationError>;

pub trait JsModuleEvaluator {
    fn evaluate_module(&mut self, request: &JsEvaluationRequest) -> JsEvaluationResult;

    fn call_module_export(
        &mut self,
        request: &JsModuleExportCallRequest,
    ) -> JsModuleExportCallResult {
        Err(JsEvaluationError {
            code: JsEvaluationErrorCode::UnsupportedRuntime,
            message:
                "JavaScript module export calls are not available in this native runtime build."
                    .to_string(),
            asset_name: None,
            detail: Some(format!(
                "No JavaScript engine has been installed for namespace \"{}\".",
                request.module_namespace_id
            )),
        })
    }

    fn call_game_step_factory(
        &mut self,
        request: &JsGameStepFactoryCallRequest,
    ) -> JsGameStepFactoryCallResult {
        Err(JsEvaluationError {
            code: JsEvaluationErrorCode::UnsupportedRuntime,
            message:
                "JavaScript GameStep factory calls are not available in this native runtime build."
                    .to_string(),
            asset_name: None,
            detail: Some(format!(
                "No JavaScript engine has been installed for namespace \"{}\".",
                request.module_namespace_id
            )),
        })
    }

    fn call_game_step_run(&mut self, request: &JsGameStepRunRequest) -> JsGameStepRunResult {
        Err(JsEvaluationError {
            code: JsEvaluationErrorCode::UnsupportedRuntime,
            message:
                "JavaScript GameStep run calls are not available in this native runtime build."
                    .to_string(),
            asset_name: None,
            detail: Some(format!(
                "No JavaScript engine has been installed for run handle \"{}\".",
                request.run_handle_id
            )),
        })
    }

    fn resume_game_step_run(&mut self, request: &JsGameStepResumeRequest) -> JsGameStepRunResult {
        Err(JsEvaluationError {
            code: JsEvaluationErrorCode::UnsupportedRuntime,
            message:
                "JavaScript GameStep continuation resume calls are not available in this native runtime build."
                    .to_string(),
            asset_name: None,
            detail: Some(format!(
                "No JavaScript engine has been installed for resume handle \"{}\".",
                request.resume_handle_id
            )),
        })
    }

    fn dispatch_pipeline_listener(
        &mut self,
        request: &JsPipelineListenerDispatchRequest,
    ) -> JsPipelineListenerDispatchResult {
        Err(JsEvaluationError {
            code: JsEvaluationErrorCode::UnsupportedRuntime,
            message: "JavaScript pipeline listener dispatch calls are not available in this native runtime build."
                .to_string(),
            asset_name: None,
            detail: Some(format!(
                "No JavaScript engine has been installed for subscription \"{}\".",
                request.subscription_id
            )),
        })
    }

    fn dispatch_renderer_intent(
        &mut self,
        _intent: &crate::host::NativeRendererIntent,
    ) -> JsRendererIntentDispatchResult {
        Ok(false)
    }

    fn release_module_namespace(&mut self, _module_namespace_id: &str) {}

    fn release_module_namespaces(&mut self, records: &[JsModuleNamespaceRecord]) {
        for record in records {
            self.release_module_namespace(&record.id);
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct UnsupportedJsModuleEvaluator;

impl JsModuleEvaluator for UnsupportedJsModuleEvaluator {
    fn evaluate_module(&mut self, request: &JsEvaluationRequest) -> JsEvaluationResult {
        Err(JsEvaluationError {
            code: JsEvaluationErrorCode::UnsupportedRuntime,
            message: "JavaScript module evaluation is not available in this native runtime build."
                .to_string(),
            asset_name: Some(request.module.asset_name.clone()),
            detail: Some("No JavaScript engine has been installed.".to_string()),
        })
    }
}

pub fn evaluate_js_module(
    evaluator: &mut impl JsModuleEvaluator,
    request: &JsEvaluationRequest,
) -> JsEvaluationResponse {
    if let Err(error) = validate_js_evaluation_request(request) {
        return JsEvaluationResponse::error(error);
    }

    match evaluator.evaluate_module(request) {
        Ok(response) => response,
        Err(error) => JsEvaluationResponse::error(error),
    }
}

pub fn evaluate_js_module_with_registry(
    evaluator: &mut impl JsModuleEvaluator,
    registry: &mut JsModuleNamespaceRegistry,
    request: &JsEvaluationRequest,
) -> JsEvaluationResponse {
    let response = evaluate_js_module(evaluator, request);
    if let (true, Some(module_namespace_id)) =
        (response.ok, response.module_namespace_id.as_deref())
    {
        registry.register_evaluated_module(module_namespace_id, request);
    }
    response
}

pub fn call_js_module_export(
    evaluator: &mut impl JsModuleEvaluator,
    request: &JsModuleExportCallRequest,
) -> JsModuleExportCallResponse {
    if let Err(error) = validation::validate_js_module_export_call_request(request) {
        return JsModuleExportCallResponse::error(error);
    }

    match evaluator.call_module_export(request) {
        Ok(response) => response,
        Err(error) => JsModuleExportCallResponse::error(error),
    }
}

pub fn call_js_game_step_factory(
    evaluator: &mut impl JsModuleEvaluator,
    request: &JsGameStepFactoryCallRequest,
) -> JsGameStepFactoryCallResponse {
    if let Err(error) = validation::validate_js_game_step_factory_call_request(request) {
        return JsGameStepFactoryCallResponse::error(error);
    }

    match evaluator.call_game_step_factory(request) {
        Ok(response) => response,
        Err(error) => JsGameStepFactoryCallResponse::error(error),
    }
}

pub fn call_js_game_step_run(
    evaluator: &mut impl JsModuleEvaluator,
    request: &JsGameStepRunRequest,
) -> JsGameStepRunResponse {
    if let Err(error) = validation::validate_js_game_step_run_request(request) {
        return JsGameStepRunResponse::error(error);
    }

    match evaluator.call_game_step_run(request) {
        Ok(response) => response,
        Err(error) => JsGameStepRunResponse::error(error),
    }
}

pub fn resume_js_game_step_run(
    evaluator: &mut impl JsModuleEvaluator,
    request: &JsGameStepResumeRequest,
) -> JsGameStepRunResponse {
    if let Err(error) = validation::validate_js_game_step_resume_request(request) {
        return JsGameStepRunResponse::error(error);
    }

    match evaluator.resume_game_step_run(request) {
        Ok(response) => response,
        Err(error) => JsGameStepRunResponse::error(error),
    }
}

pub fn dispatch_js_pipeline_listener(
    evaluator: &mut impl JsModuleEvaluator,
    request: &JsPipelineListenerDispatchRequest,
) -> JsPipelineListenerDispatchResponse {
    if let Err(error) = validation::validate_js_pipeline_listener_dispatch_request(request) {
        return JsPipelineListenerDispatchResponse::error(error);
    }

    match evaluator.dispatch_pipeline_listener(request) {
        Ok(response) => response,
        Err(error) => JsPipelineListenerDispatchResponse::error(error),
    }
}

pub fn dispatch_js_renderer_intent(
    evaluator: &mut impl JsModuleEvaluator,
    intent: &crate::host::NativeRendererIntent,
) -> JsRendererIntentDispatchResult {
    evaluator.dispatch_renderer_intent(intent)
}

#[cfg(test)]
mod tests;
