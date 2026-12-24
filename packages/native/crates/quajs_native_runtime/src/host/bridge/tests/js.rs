use crate::host::bridge::{
    dispatch_native_host_api_request, dispatch_native_host_api_request_with_js,
    dispatch_native_host_api_request_with_js_registry, NativeHostApiRequest,
    NativeHostApiResponsePayload, NativeJsReleaseNamespaceRequest, NativeJsReleasePackageRequest,
};
use crate::host::InMemoryNativeHostApi;
use crate::js::{
    JsEvaluationError, JsEvaluationErrorCode, JsEvaluationRequest, JsEvaluationResponse,
    JsEvaluationResult, JsGameStepCommand, JsGameStepDescriptor, JsGameStepFactoryCallRequest,
    JsGameStepFactoryCallResponse, JsGameStepFactoryCallResult, JsGameStepResumeRequest,
    JsGameStepRunRequest, JsGameStepRunResponse, JsGameStepRunResult, JsModuleEvaluator,
    JsModuleExportCallRequest, JsModuleExportCallResponse, JsModuleExportCallResult,
    JsModuleNamespaceRegistry, JsModuleNamespaceSummary, JsPipelineListenerDispatchRequest,
    JsPipelineListenerDispatchResponse, JsPipelineListenerDispatchResult,
    JsPipelineSubscriptionChange, JsPipelineSubscriptionOperation,
};

use super::helpers::{host_info, js_request_for_asset};

#[test]
fn dispatches_js_evaluation_with_default_unsupported_runtime() {
    let mut host = InMemoryNativeHostApi::new(host_info());

    let response = dispatch_native_host_api_request(
        &mut host,
        NativeHostApiRequest::EvaluateJsModule(js_request_for_asset("scripts/opening.js")),
    );

    assert!(response.ok);
    match response.payload.unwrap() {
        NativeHostApiResponsePayload::JsEvaluation(evaluation) => {
            assert!(!evaluation.ok);
            assert_eq!(
                evaluation.error.unwrap().code,
                JsEvaluationErrorCode::UnsupportedRuntime
            );
        }
        _ => panic!("expected js evaluation payload"),
    }
}

#[test]
fn dispatches_js_evaluation_through_injected_evaluator() {
    struct TestJsEvaluator;

    impl JsModuleEvaluator for TestJsEvaluator {
        fn evaluate_module(&mut self, request: &JsEvaluationRequest) -> JsEvaluationResult {
            if request.module.asset_name == "scripts/fail.js" {
                return Err(JsEvaluationError {
                    code: JsEvaluationErrorCode::EvaluationFailed,
                    message: "test evaluation failed".to_string(),
                    asset_name: Some(request.module.asset_name.clone()),
                    detail: None,
                });
            }
            Ok(JsEvaluationResponse::success(format!(
                "{}:{}",
                request.module.package_id, request.module.asset_name
            )))
        }
    }

    let mut host = InMemoryNativeHostApi::new(host_info());
    let mut js = TestJsEvaluator;
    let response = dispatch_native_host_api_request_with_js(
        &mut host,
        &mut js,
        NativeHostApiRequest::EvaluateJsModule(js_request_for_asset("scripts/opening.js")),
    );

    assert!(response.ok);
    match response.payload.unwrap() {
        NativeHostApiResponsePayload::JsEvaluation(evaluation) => {
            assert!(evaluation.ok);
            assert_eq!(
                evaluation.module_namespace_id,
                Some("runtime.chapter.native-ui:scripts/opening.js".to_string())
            );
        }
        _ => panic!("expected js evaluation payload"),
    }
}

#[test]
fn dispatches_js_export_calls_through_injected_evaluator() {
    struct TestJsEvaluator;

    impl JsModuleEvaluator for TestJsEvaluator {
        fn evaluate_module(&mut self, request: &JsEvaluationRequest) -> JsEvaluationResult {
            Ok(JsEvaluationResponse::success(format!(
                "js:{}:{}",
                request.module.package_id, request.module.asset_name
            )))
        }

        fn call_module_export(
            &mut self,
            request: &JsModuleExportCallRequest,
        ) -> JsModuleExportCallResult {
            Ok(JsModuleExportCallResponse::success(Some(format!(
                "{{\"namespace\":\"{}\",\"exportName\":\"{}\",\"args\":{}}}",
                request.module_namespace_id,
                request.export_name,
                request.args_json.as_deref().unwrap_or("[]")
            ))))
        }
    }

    let mut host = InMemoryNativeHostApi::new(host_info());
    let mut js = TestJsEvaluator;
    let response = dispatch_native_host_api_request_with_js(
        &mut host,
        &mut js,
        NativeHostApiRequest::CallJsModuleExport(JsModuleExportCallRequest {
            module_namespace_id: "js:1".to_string(),
            export_name: "default".to_string(),
            args_json: Some("[{\"scene\":\"opening\"}]".to_string()),
        }),
    );

    assert!(response.ok);
    match response.payload.unwrap() {
        NativeHostApiResponsePayload::JsExportCall(call) => {
            assert!(call.ok);
            assert_eq!(
                call.value_json,
                Some(
                    "{\"namespace\":\"js:1\",\"exportName\":\"default\",\"args\":[{\"scene\":\"opening\"}]}".to_string()
                )
            );
        }
        payload => panic!("expected js export call payload, got {payload:?}"),
    }
}

#[test]
fn dispatches_js_game_step_calls_through_injected_evaluator() {
    #[derive(Default)]
    struct TestJsEvaluator {
        run_calls: usize,
    }

    impl JsModuleEvaluator for TestJsEvaluator {
        fn evaluate_module(&mut self, request: &JsEvaluationRequest) -> JsEvaluationResult {
            Ok(JsEvaluationResponse::success(format!(
                "js:{}:{}",
                request.module.package_id, request.module.asset_name
            )))
        }

        fn call_game_step_factory(
            &mut self,
            request: &JsGameStepFactoryCallRequest,
        ) -> JsGameStepFactoryCallResult {
            Ok(JsGameStepFactoryCallResponse::success(vec![
                JsGameStepDescriptor {
                    uuid: "intro.1".to_string(),
                    run_handle_id: format!("{}:run:1", request.module_namespace_id),
                    metadata_json: Some(format!(
                        "{{\"exportName\":\"{}\",\"scope\":{}}}",
                        request.export_name,
                        request.scope_json.as_deref().unwrap_or("{}")
                    )),
                },
            ]))
        }

        fn call_game_step_run(&mut self, _request: &JsGameStepRunRequest) -> JsGameStepRunResult {
            self.run_calls += 1;
            Ok(JsGameStepRunResponse::success(vec![JsGameStepCommand {
                target: "engine".to_string(),
                method: "clearChoices".to_string(),
                args_json: Some("[]".to_string()),
            }]))
        }

        fn resume_game_step_run(
            &mut self,
            _request: &JsGameStepResumeRequest,
        ) -> JsGameStepRunResult {
            self.run_calls += 1;
            Ok(JsGameStepRunResponse::success(vec![JsGameStepCommand {
                target: "engine".to_string(),
                method: "clearChoices".to_string(),
                args_json: Some("[]".to_string()),
            }]))
        }
    }

    let mut host = InMemoryNativeHostApi::new(host_info());
    let mut js = TestJsEvaluator::default();
    let factory = dispatch_native_host_api_request_with_js(
        &mut host,
        &mut js,
        NativeHostApiRequest::CallJsGameStepFactory(JsGameStepFactoryCallRequest {
            module_namespace_id: "js:1".to_string(),
            export_name: "default".to_string(),
            scope_json: Some("{\"route\":\"main\"}".to_string()),
        }),
    );

    match factory.payload.unwrap() {
        NativeHostApiResponsePayload::JsGameStepFactoryCall(call) => {
            assert!(call.ok);
            let steps = call.steps.unwrap();
            assert_eq!(steps[0].uuid, "intro.1");
            assert_eq!(steps[0].run_handle_id, "js:1:run:1");
            assert_eq!(
                steps[0].metadata_json,
                Some("{\"exportName\":\"default\",\"scope\":{\"route\":\"main\"}}".to_string())
            );
        }
        payload => panic!("expected js GameStep factory payload, got {payload:?}"),
    }

    let run = dispatch_native_host_api_request_with_js(
        &mut host,
        &mut js,
        NativeHostApiRequest::CallJsGameStepRun(JsGameStepRunRequest {
            run_handle_id: "js:1:run:1".to_string(),
            ctx_json: Some("{\"stepId\":\"intro.1\"}".to_string()),
        }),
    );

    match run.payload.unwrap() {
        NativeHostApiResponsePayload::JsGameStepRun(call) => {
            assert!(call.ok);
            assert_eq!(call.commands.unwrap()[0].method, "clearChoices");
        }
        payload => panic!("expected js GameStep run payload, got {payload:?}"),
    }

    let resume = dispatch_native_host_api_request_with_js(
        &mut host,
        &mut js,
        NativeHostApiRequest::ResumeJsGameStepRun(JsGameStepResumeRequest {
            resume_handle_id: "js:resume:1".to_string(),
            payload_json: Some("{\"choiceId\":\"go\"}".to_string()),
        }),
    );

    match resume.payload.unwrap() {
        NativeHostApiResponsePayload::JsGameStepRun(call) => {
            assert!(call.ok);
            assert_eq!(call.commands.unwrap()[0].method, "clearChoices");
        }
        payload => panic!("expected js GameStep resume payload, got {payload:?}"),
    }
    assert_eq!(js.run_calls, 2);
}

#[test]
fn dispatches_js_pipeline_listener_calls_through_injected_evaluator() {
    struct TestJsEvaluator;

    impl JsModuleEvaluator for TestJsEvaluator {
        fn evaluate_module(&mut self, request: &JsEvaluationRequest) -> JsEvaluationResult {
            Ok(JsEvaluationResponse::success(format!(
                "js:{}:{}",
                request.module.package_id, request.module.asset_name
            )))
        }

        fn dispatch_pipeline_listener(
            &mut self,
            request: &JsPipelineListenerDispatchRequest,
        ) -> JsPipelineListenerDispatchResult {
            Ok(JsPipelineListenerDispatchResponse::success(
                vec![JsGameStepCommand {
                    target: "engine".to_string(),
                    method: "showDialogue".to_string(),
                    args_json: Some(format!("[{{\"text\":{}}}]", request.context_json)),
                }],
                vec![JsPipelineSubscriptionChange {
                    op: JsPipelineSubscriptionOperation::Unsubscribe,
                    subscription_id: request.subscription_id.clone(),
                    module_namespace_id: "js:1".to_string(),
                    event: "plugin/custom_event".to_string(),
                }],
            ))
        }
    }

    let mut host = InMemoryNativeHostApi::new(host_info());
    let mut js = TestJsEvaluator;
    let response = dispatch_native_host_api_request_with_js(
        &mut host,
        &mut js,
        NativeHostApiRequest::DispatchJsPipelineListener(JsPipelineListenerDispatchRequest {
            subscription_id: "js:1:pipeline:1".to_string(),
            context_json: "{\"event\":{\"type\":\"plugin/custom_event\"}}".to_string(),
        }),
    );

    assert!(response.ok);
    match response.payload.unwrap() {
        NativeHostApiResponsePayload::JsPipelineListenerDispatch(call) => {
            assert!(call.ok);
            assert_eq!(call.commands.unwrap()[0].method, "showDialogue");
            assert_eq!(
                call.pipeline_subscriptions.unwrap()[0].op,
                JsPipelineSubscriptionOperation::Unsubscribe
            );
        }
        payload => panic!("expected js pipeline listener dispatch payload, got {payload:?}"),
    }
}

#[test]
fn dispatches_js_namespace_summary_and_release_with_registry() {
    struct TestJsEvaluator;

    impl JsModuleEvaluator for TestJsEvaluator {
        fn evaluate_module(&mut self, request: &JsEvaluationRequest) -> JsEvaluationResult {
            Ok(JsEvaluationResponse::success(format!(
                "js:{}:{}",
                request.module.package_id, request.module.asset_name
            )))
        }
    }

    let mut host = InMemoryNativeHostApi::new(host_info());
    let mut js = TestJsEvaluator;
    let mut registry = JsModuleNamespaceRegistry::new();

    for asset_name in ["scripts/opening.js", "scripts/menu.js"] {
        let response = dispatch_native_host_api_request_with_js_registry(
            &mut host,
            &mut js,
            &mut registry,
            NativeHostApiRequest::EvaluateJsModule(js_request_for_asset(asset_name)),
        );
        assert!(response.ok);
    }

    let summary = dispatch_native_host_api_request_with_js_registry(
        &mut host,
        &mut js,
        &mut registry,
        NativeHostApiRequest::GetJsNamespaceSummary,
    );
    assert_eq!(
        summary.payload,
        Some(NativeHostApiResponsePayload::JsNamespaceSummary(
            JsModuleNamespaceSummary {
                namespace_count: 2,
                package_count: 1,
                module_bytes: 6,
                code_bytes: 72,
                total_bytes: 78,
            }
        ))
    );

    let package_summary = dispatch_native_host_api_request_with_js_registry(
        &mut host,
        &mut js,
        &mut registry,
        NativeHostApiRequest::GetJsPackageNamespaceSummary(NativeJsReleasePackageRequest {
            package_id: "runtime.chapter.native-ui".to_string(),
        }),
    );
    assert_eq!(
        package_summary.payload,
        Some(NativeHostApiResponsePayload::JsNamespaceSummary(
            JsModuleNamespaceSummary {
                namespace_count: 2,
                package_count: 1,
                module_bytes: 6,
                code_bytes: 72,
                total_bytes: 78,
            }
        ))
    );

    let release_one = dispatch_native_host_api_request_with_js_registry(
        &mut host,
        &mut js,
        &mut registry,
        NativeHostApiRequest::ReleaseJsModuleNamespace(NativeJsReleaseNamespaceRequest {
            module_namespace_id: "js:runtime.chapter.native-ui:scripts/opening.js".to_string(),
        }),
    );
    match release_one.payload.unwrap() {
        NativeHostApiResponsePayload::JsNamespace(Some(record)) => {
            assert_eq!(record.asset_name, "scripts/opening.js");
            assert_eq!(record.package_id, "runtime.chapter.native-ui");
        }
        payload => panic!("expected js namespace payload, got {payload:?}"),
    }

    let release_missing = dispatch_native_host_api_request_with_js_registry(
        &mut host,
        &mut js,
        &mut registry,
        NativeHostApiRequest::ReleaseJsModuleNamespace(NativeJsReleaseNamespaceRequest {
            module_namespace_id: "js:missing".to_string(),
        }),
    );
    assert_eq!(
        release_missing.payload,
        Some(NativeHostApiResponsePayload::JsNamespace(None))
    );

    let release_package = dispatch_native_host_api_request_with_js_registry(
        &mut host,
        &mut js,
        &mut registry,
        NativeHostApiRequest::ReleaseJsPackageNamespaces(NativeJsReleasePackageRequest {
            package_id: "runtime.chapter.native-ui".to_string(),
        }),
    );
    match release_package.payload.unwrap() {
        NativeHostApiResponsePayload::JsNamespaces(records) => {
            assert_eq!(records.len(), 1);
            assert_eq!(records[0].asset_name, "scripts/menu.js");
        }
        payload => panic!("expected js namespaces payload, got {payload:?}"),
    }

    let empty_summary = dispatch_native_host_api_request_with_js_registry(
        &mut host,
        &mut js,
        &mut registry,
        NativeHostApiRequest::GetJsNamespaceSummary,
    );
    assert_eq!(
        empty_summary.payload,
        Some(NativeHostApiResponsePayload::JsNamespaceSummary(
            JsModuleNamespaceSummary::default()
        ))
    );
}

#[test]
fn dispatches_js_release_hooks_to_injected_evaluator() {
    #[derive(Default)]
    struct TrackingJsEvaluator {
        released: Vec<String>,
    }

    impl JsModuleEvaluator for TrackingJsEvaluator {
        fn evaluate_module(&mut self, request: &JsEvaluationRequest) -> JsEvaluationResult {
            Ok(JsEvaluationResponse::success(format!(
                "js:{}:{}",
                request.module.package_id, request.module.asset_name
            )))
        }

        fn release_module_namespace(&mut self, module_namespace_id: &str) {
            self.released.push(module_namespace_id.to_string());
        }
    }

    let mut host = InMemoryNativeHostApi::new(host_info());
    let mut js = TrackingJsEvaluator::default();
    let mut registry = JsModuleNamespaceRegistry::new();

    for asset_name in ["scripts/opening.js", "scripts/menu.js"] {
        let response = dispatch_native_host_api_request_with_js_registry(
            &mut host,
            &mut js,
            &mut registry,
            NativeHostApiRequest::EvaluateJsModule(js_request_for_asset(asset_name)),
        );
        assert!(response.ok);
    }

    let response = dispatch_native_host_api_request_with_js_registry(
        &mut host,
        &mut js,
        &mut registry,
        NativeHostApiRequest::ReleaseJsPackageNamespaces(NativeJsReleasePackageRequest {
            package_id: "runtime.chapter.native-ui".to_string(),
        }),
    );

    assert!(response.ok);
    assert_eq!(
        js.released,
        vec![
            "js:runtime.chapter.native-ui:scripts/menu.js",
            "js:runtime.chapter.native-ui:scripts/opening.js",
        ]
    );
}
