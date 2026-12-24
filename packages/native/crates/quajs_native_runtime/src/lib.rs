#[cfg(feature = "hermes-aot")]
pub mod hermes;
pub mod host;
pub mod jsc;

#[cfg(feature = "hermes-aot")]
pub use hermes::{
    hermes_bytecode_version, hermes_runtime_version, is_hermes_bytecode, HermesAotEvaluator,
    HermesShUnitCreator, HERMES_AOT_PIN_JSON, HERMES_AOT_RUNTIME_VERSION,
};
#[cfg(feature = "javascriptcore")]
pub use jsc::{compile_direct_module_bundle, transpile_esm_to_system_js, JavaScriptCoreEvaluator};

pub use host::{
    capability_manifest_hash, current_platform, current_profile, dispatch_native_host_api_request,
    dispatch_native_host_api_request_with_jsc, dispatch_native_host_api_request_with_jsc_registry,
    hash_bytes_hex, parse_p384_verifying_key, verify_p384_signature, InMemoryNativeHostApi,
    NativeAppInfo, NativeAssetReadRequest, NativeHostApi, NativeHostApiError,
    NativeHostApiErrorCode, NativeHostApiErrorInfo, NativeHostApiHashBytesRequest,
    NativeHostApiListStorageKeysRequest, NativeHostApiRequest, NativeHostApiResponse,
    NativeHostApiResponsePayload, NativeHostApiResult, NativeHostApiStorageKeyRequest,
    NativeHostApiWriteStorageRequest, NativeHostInfo, NativeHostInfoBuilder,
    NativeJscReleaseNamespaceRequest, NativeJscReleasePackageRequest, NativeMountedBundleInfo,
    NativePlatform, NativeProfile, NativeRendererInfo, NativeRendererIntent, NativeRuntimeInfo,
    NativeSignatureVerifyRequest, RendererCapability, QUA_RUNTIME_SIGNATURE_ALGORITHM,
    QUA_RUNTIME_SIGNATURE_RAW_BYTES,
};
pub use jsc::{
    are_jsc_runtime_versions_compatible, call_jsc_game_step_factory, call_jsc_game_step_run,
    call_jsc_module_export, dispatch_jsc_pipeline_listener, dispatch_jsc_renderer_intent,
    evaluate_jsc_module, evaluate_jsc_module_with_registry, extract_jsc_bridge_abi,
    is_forbidden_runtime_module_asset_name, jsc_module_namespace_id, jsc_runtime_version,
    resume_jsc_game_step_run, validate_jsc_evaluation_request,
    validate_jsc_game_step_factory_call_request, validate_jsc_game_step_resume_request,
    validate_jsc_game_step_run_request, validate_jsc_module_export_call_request,
    validate_jsc_pipeline_listener_dispatch_request, JscEvaluationError, JscEvaluationErrorCode,
    JscEvaluationRequest, JscEvaluationResponse, JscEvaluationResult, JscGameStepCommand,
    JscGameStepDescriptor, JscGameStepFactoryCallRequest, JscGameStepFactoryCallResponse,
    JscGameStepFactoryCallResult, JscGameStepHelperCallRequest, JscGameStepPipelineEmitRequest,
    JscGameStepResumeRequest, JscGameStepRunRequest, JscGameStepRunResponse, JscGameStepRunResult,
    JscGameStepTranslationRequest, JscGameStepWaitRequest, JscModuleEvaluator,
    JscModuleExportCallRequest, JscModuleExportCallResponse, JscModuleExportCallResult,
    JscModuleNamespaceRecord, JscModuleNamespaceRegistry, JscModuleNamespaceSummary,
    JscPipelineListenerDispatchRequest, JscPipelineListenerDispatchResponse,
    JscPipelineListenerDispatchResult, JscPipelineMessage, JscPipelineSubscriptionChange,
    JscPipelineSubscriptionOperation, JscRendererIntentDispatchResult, JscRendererIntentHost,
    JscRuntimeModuleKind, JscRuntimeModuleRecord, JscSandboxLimits, UnsupportedJscModuleEvaluator,
    JSC_BRIDGE_ABI_PREFIX, JSC_PROVIDER_PREFIX, UNSUPPORTED_JSC_VERSION,
};

pub const MOBILE_JSC_DISTRIBUTIONS: &str = include_str!("../mobile-jsc.json");
