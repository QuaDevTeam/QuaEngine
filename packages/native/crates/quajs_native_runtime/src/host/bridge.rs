use serde::{Deserialize, Serialize};

use super::api::{
    NativeAssetReadRequest, NativeHostApi, NativeHostApiErrorInfo, NativeMountedBundleInfo,
    NativeRendererIntent, NativeSignatureVerifyRequest,
};
use super::info::NativeHostInfo;
use crate::js::{
    call_js_game_step_factory, call_js_game_step_run, call_js_module_export,
    dispatch_js_pipeline_listener, evaluate_js_module_with_registry, resume_js_game_step_run,
    JsEvaluationRequest, JsEvaluationResponse, JsGameStepFactoryCallRequest,
    JsGameStepFactoryCallResponse, JsGameStepResumeRequest, JsGameStepRunRequest,
    JsGameStepRunResponse, JsModuleEvaluator, JsModuleExportCallRequest,
    JsModuleExportCallResponse, JsModuleNamespaceRecord, JsModuleNamespaceRegistry,
    JsModuleNamespaceSummary, JsPipelineListenerDispatchRequest,
    JsPipelineListenerDispatchResponse, UnsupportedJsModuleEvaluator,
};

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(tag = "method", content = "params", rename_all = "camelCase")]
pub enum NativeHostApiRequest {
    GetHostInfo,
    ReadAssetBytes(NativeAssetReadRequest),
    ListMountedBundles,
    ReadStorage(NativeHostApiStorageKeyRequest),
    WriteStorage(NativeHostApiWriteStorageRequest),
    DeleteStorage(NativeHostApiStorageKeyRequest),
    ListStorageKeys(NativeHostApiListStorageKeysRequest),
    HashBytes(NativeHostApiHashBytesRequest),
    VerifySignature(NativeSignatureVerifyRequest),
    EvaluateJsModule(JsEvaluationRequest),
    CallJsModuleExport(JsModuleExportCallRequest),
    CallJsGameStepFactory(JsGameStepFactoryCallRequest),
    CallJsGameStepRun(JsGameStepRunRequest),
    ResumeJsGameStepRun(JsGameStepResumeRequest),
    DispatchJsPipelineListener(JsPipelineListenerDispatchRequest),
    ReleaseJsModuleNamespace(NativeJsReleaseNamespaceRequest),
    ReleaseJsPackageNamespaces(NativeJsReleasePackageRequest),
    GetJsNamespaceSummary,
    GetJsPackageNamespaceSummary(NativeJsReleasePackageRequest),
    EmitRendererIntent(NativeRendererIntent),
    DrainRendererIntents,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeHostApiStorageKeyRequest {
    pub key: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeHostApiWriteStorageRequest {
    pub key: String,
    pub value: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeHostApiListStorageKeysRequest {
    pub prefix: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeHostApiHashBytesRequest {
    pub bytes: Vec<u8>,
    pub algorithm: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeJsReleaseNamespaceRequest {
    pub module_namespace_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeJsReleasePackageRequest {
    pub package_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeHostApiResponse {
    pub ok: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub payload: Option<NativeHostApiResponsePayload>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<NativeHostApiErrorInfo>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(tag = "type", content = "value", rename_all = "camelCase")]
pub enum NativeHostApiResponsePayload {
    HostInfo(NativeHostInfo),
    AssetBytes(Vec<u8>),
    MountedBundles(Vec<NativeMountedBundleInfo>),
    StorageBytes(Option<Vec<u8>>),
    StorageKeys(Vec<String>),
    Hash(String),
    SignatureValid(bool),
    JsEvaluation(JsEvaluationResponse),
    JsExportCall(JsModuleExportCallResponse),
    JsGameStepFactoryCall(JsGameStepFactoryCallResponse),
    JsGameStepRun(JsGameStepRunResponse),
    JsPipelineListenerDispatch(JsPipelineListenerDispatchResponse),
    JsNamespace(Option<JsModuleNamespaceRecord>),
    JsNamespaces(Vec<JsModuleNamespaceRecord>),
    JsNamespaceSummary(JsModuleNamespaceSummary),
    RendererIntents(Vec<NativeRendererIntent>),
}

impl NativeHostApiResponse {
    pub fn success(payload: NativeHostApiResponsePayload) -> Self {
        Self {
            ok: true,
            payload: Some(payload),
            error: None,
        }
    }

    pub fn empty() -> Self {
        Self {
            ok: true,
            payload: None,
            error: None,
        }
    }

    pub fn error(error: NativeHostApiErrorInfo) -> Self {
        Self {
            ok: false,
            payload: None,
            error: Some(error),
        }
    }
}

pub fn dispatch_native_host_api_request(
    host: &mut impl NativeHostApi,
    request: NativeHostApiRequest,
) -> NativeHostApiResponse {
    let mut js = UnsupportedJsModuleEvaluator;
    dispatch_native_host_api_request_with_js(host, &mut js, request)
}

pub fn dispatch_native_host_api_request_with_js(
    host: &mut impl NativeHostApi,
    js: &mut impl JsModuleEvaluator,
    request: NativeHostApiRequest,
) -> NativeHostApiResponse {
    let mut registry = JsModuleNamespaceRegistry::new();
    dispatch_native_host_api_request_with_js_registry(host, js, &mut registry, request)
}

pub fn dispatch_native_host_api_request_with_js_registry(
    host: &mut impl NativeHostApi,
    js: &mut impl JsModuleEvaluator,
    registry: &mut JsModuleNamespaceRegistry,
    request: NativeHostApiRequest,
) -> NativeHostApiResponse {
    match request {
        NativeHostApiRequest::GetHostInfo => {
            NativeHostApiResponse::success(NativeHostApiResponsePayload::HostInfo(host.host_info()))
        }
        NativeHostApiRequest::ReadAssetBytes(request) => host
            .read_asset_bytes(&request)
            .map(NativeHostApiResponsePayload::AssetBytes)
            .map(NativeHostApiResponse::success)
            .unwrap_or_else(|error| NativeHostApiResponse::error(error.to_info())),
        NativeHostApiRequest::ListMountedBundles => host
            .list_mounted_bundles()
            .map(NativeHostApiResponsePayload::MountedBundles)
            .map(NativeHostApiResponse::success)
            .unwrap_or_else(|error| NativeHostApiResponse::error(error.to_info())),
        NativeHostApiRequest::ReadStorage(request) => host
            .read_storage(&request.key)
            .map(NativeHostApiResponsePayload::StorageBytes)
            .map(NativeHostApiResponse::success)
            .unwrap_or_else(|error| NativeHostApiResponse::error(error.to_info())),
        NativeHostApiRequest::WriteStorage(request) => host
            .write_storage(&request.key, request.value)
            .map(|_| NativeHostApiResponse::empty())
            .unwrap_or_else(|error| NativeHostApiResponse::error(error.to_info())),
        NativeHostApiRequest::DeleteStorage(request) => host
            .delete_storage(&request.key)
            .map(|_| NativeHostApiResponse::empty())
            .unwrap_or_else(|error| NativeHostApiResponse::error(error.to_info())),
        NativeHostApiRequest::ListStorageKeys(request) => host
            .list_storage_keys(&request.prefix)
            .map(NativeHostApiResponsePayload::StorageKeys)
            .map(NativeHostApiResponse::success)
            .unwrap_or_else(|error| NativeHostApiResponse::error(error.to_info())),
        NativeHostApiRequest::HashBytes(request) => host
            .hash_bytes(&request.bytes, &request.algorithm)
            .map(NativeHostApiResponsePayload::Hash)
            .map(NativeHostApiResponse::success)
            .unwrap_or_else(|error| NativeHostApiResponse::error(error.to_info())),
        NativeHostApiRequest::VerifySignature(request) => host
            .verify_signature(&request)
            .map(NativeHostApiResponsePayload::SignatureValid)
            .map(NativeHostApiResponse::success)
            .unwrap_or_else(|error| NativeHostApiResponse::error(error.to_info())),
        NativeHostApiRequest::EvaluateJsModule(request) => {
            NativeHostApiResponse::success(NativeHostApiResponsePayload::JsEvaluation(
                evaluate_js_module_with_registry(js, registry, &request),
            ))
        }
        NativeHostApiRequest::CallJsModuleExport(request) => NativeHostApiResponse::success(
            NativeHostApiResponsePayload::JsExportCall(call_js_module_export(js, &request)),
        ),
        NativeHostApiRequest::CallJsGameStepFactory(request) => {
            NativeHostApiResponse::success(NativeHostApiResponsePayload::JsGameStepFactoryCall(
                call_js_game_step_factory(js, &request),
            ))
        }
        NativeHostApiRequest::CallJsGameStepRun(request) => NativeHostApiResponse::success(
            NativeHostApiResponsePayload::JsGameStepRun(call_js_game_step_run(js, &request)),
        ),
        NativeHostApiRequest::ResumeJsGameStepRun(request) => NativeHostApiResponse::success(
            NativeHostApiResponsePayload::JsGameStepRun(resume_js_game_step_run(js, &request)),
        ),
        NativeHostApiRequest::DispatchJsPipelineListener(request) => {
            NativeHostApiResponse::success(
                NativeHostApiResponsePayload::JsPipelineListenerDispatch(
                    dispatch_js_pipeline_listener(js, &request),
                ),
            )
        }
        NativeHostApiRequest::ReleaseJsModuleNamespace(request) => {
            let released = registry.release_namespace(&request.module_namespace_id);
            if let Some(record) = &released {
                js.release_module_namespace(&record.id);
            }
            NativeHostApiResponse::success(NativeHostApiResponsePayload::JsNamespace(released))
        }
        NativeHostApiRequest::ReleaseJsPackageNamespaces(request) => {
            let released = registry.release_package(&request.package_id);
            js.release_module_namespaces(&released);
            NativeHostApiResponse::success(NativeHostApiResponsePayload::JsNamespaces(released))
        }
        NativeHostApiRequest::GetJsNamespaceSummary => NativeHostApiResponse::success(
            NativeHostApiResponsePayload::JsNamespaceSummary(registry.summary()),
        ),
        NativeHostApiRequest::GetJsPackageNamespaceSummary(request) => {
            NativeHostApiResponse::success(NativeHostApiResponsePayload::JsNamespaceSummary(
                registry.package_summary(&request.package_id),
            ))
        }
        NativeHostApiRequest::EmitRendererIntent(event) => host
            .emit_renderer_intent(event)
            .map(|_| NativeHostApiResponse::empty())
            .unwrap_or_else(|error| NativeHostApiResponse::error(error.to_info())),
        NativeHostApiRequest::DrainRendererIntents => host
            .drain_renderer_intents()
            .map(NativeHostApiResponsePayload::RendererIntents)
            .map(NativeHostApiResponse::success)
            .unwrap_or_else(|error| NativeHostApiResponse::error(error.to_info())),
    }
}

#[cfg(test)]
mod tests;
