use super::super::*;
use super::support::request_for_asset;

#[test]
fn accepts_package_relative_runtime_module_assets_under_limits() {
    let request = request_for_asset("scripts/opening.js", vec![1, 2, 3]);

    assert_eq!(request.limits.max_execution_time_ms, 0);
    assert_eq!(validate_jsc_evaluation_request(&request), Ok(()));

    let mut ui_surface_request = request_for_asset("ui/hud.js", vec![1, 2, 3]);
    ui_surface_request.module.kind = JscRuntimeModuleKind::UiSurface;
    assert_eq!(validate_jsc_evaluation_request(&ui_surface_request), Ok(()));

    let mut over_limit = request_for_asset("scripts/opening.js", vec![1]);
    over_limit.limits.max_execution_time_ms = 60_001;
    assert_eq!(
        validate_jsc_evaluation_request(&over_limit)
            .unwrap_err()
            .code,
        JscEvaluationErrorCode::InvalidArguments
    );

    for asset_name in [
        "scripts/opening.mjs",
        "migrations/save.cjs",
        "scripts/opening.js?cache=1",
        "scripts/opening.mjs#runtime",
        "scripts/opening.cjs?cache=1#runtime",
    ] {
        let request = request_for_asset(asset_name, vec![1]);
        assert_eq!(validate_jsc_evaluation_request(&request), Ok(()));
    }
}

#[test]
fn rejects_runtime_module_graph_entry_that_duplicates_entry_module_asset() {
    let mut request = request_for_asset("scripts/opening.js", vec![1]);
    request.module_graph.push(JscRuntimeModuleRecord {
        asset_name: "scripts/opening.js?cache=1".to_string(),
        bundle_name: request.module.bundle_name.clone(),
        package_id: request.module.package_id.clone(),
        kind: JscRuntimeModuleKind::Script,
        code: "export const duplicate = true;".to_string(),
        bytes: vec![1],
    });

    let error = validate_jsc_evaluation_request(&request).unwrap_err();

    assert_eq!(error.code, JscEvaluationErrorCode::ForbiddenAssetName);
    assert_eq!(
        error.asset_name,
        Some("scripts/opening.js?cache=1".to_string())
    );
}

#[test]
fn rejects_absolute_uri_parent_and_oversized_runtime_module_assets() {
    for asset_name in [
        "",
        "/tmp/opening.js",
        "\\tmp\\opening.js",
        "../opening.js",
        "scripts/../opening.js",
        " scripts/opening.js",
        "scripts/opening.js ",
        "scripts/\u{1B}opening.js",
        "scripts//opening.js",
        "scripts/./opening.js",
        "scripts/",
        "?module",
        "https://example.invalid/opening.js",
        "file:///tmp/opening.js",
    ] {
        let request = request_for_asset(asset_name, vec![1]);
        let error = validate_jsc_evaluation_request(&request).unwrap_err();
        assert!(matches!(
            error.code,
            JscEvaluationErrorCode::MissingAssetName | JscEvaluationErrorCode::ForbiddenAssetName
        ));
    }

    let mut request = request_for_asset("scripts/large.js", vec![0; 4]);
    request.limits.max_module_bytes = 3;
    let error = validate_jsc_evaluation_request(&request).unwrap_err();
    assert_eq!(error.code, JscEvaluationErrorCode::ModuleTooLarge);
    assert_eq!(error.asset_name, Some("scripts/large.js".to_string()));
}

#[test]
fn rejects_native_payload_and_non_js_runtime_module_assets() {
    for asset_name in [
        "scripts/native.node",
        "native/plugin.dll",
        "native/plugin.so",
        "native/plugin.dylib",
        "native/helper.wasm",
        "native/helper.wasm?raw",
        "native/helper.wasm#runtime",
        "native/helper.wasm?cache=1#runtime",
        "native/helper.class",
        "native/helper.class?raw",
    ] {
        let request = request_for_asset(asset_name, vec![1]);
        let error = validate_jsc_evaluation_request(&request).unwrap_err();
        assert_eq!(error.code, JscEvaluationErrorCode::ForbiddenNativePayload);
        assert_eq!(error.asset_name, Some(asset_name.to_string()));
    }

    for asset_name in [
        "ui/menu.qui.json",
        "styles/default.qss.json",
        "data/plugin.json",
    ] {
        let request = request_for_asset(asset_name, vec![1]);
        let error = validate_jsc_evaluation_request(&request).unwrap_err();
        assert_eq!(error.code, JscEvaluationErrorCode::UnsupportedModuleAsset);
        assert_eq!(error.asset_name, Some(asset_name.to_string()));
    }
}

#[test]
fn rejects_code_bytes_over_jsc_module_limit() {
    let mut request = request_for_asset("scripts/opening.js", vec![1]);
    request.module.code = "export const label = \"序章\"".to_string();
    request.limits.max_module_bytes = 4;

    let error = validate_jsc_evaluation_request(&request).unwrap_err();

    assert_eq!(error.code, JscEvaluationErrorCode::ModuleTooLarge);
    assert_eq!(error.asset_name, Some("scripts/opening.js".to_string()));
    assert_eq!(
        error.detail,
        Some("code bytes: 29; maxModuleBytes: 4".to_string())
    );
}

#[test]
fn validates_module_export_call_requests() {
    let request = JscModuleExportCallRequest {
        module_namespace_id: "jsc:1".to_string(),
        export_name: "default".to_string(),
        args_json: Some("[{\"scene\":\"opening\"}]".to_string()),
    };

    assert_eq!(validate_jsc_module_export_call_request(&request), Ok(()));

    let missing_namespace = JscModuleExportCallRequest {
        module_namespace_id: " ".to_string(),
        ..request.clone()
    };
    assert_eq!(
        validate_jsc_module_export_call_request(&missing_namespace)
            .unwrap_err()
            .code,
        JscEvaluationErrorCode::MissingModuleNamespace
    );

    let blocked_export = JscModuleExportCallRequest {
        export_name: "constructor".to_string(),
        ..request.clone()
    };
    assert_eq!(
        validate_jsc_module_export_call_request(&blocked_export)
            .unwrap_err()
            .code,
        JscEvaluationErrorCode::MissingExport
    );

    let invalid_args = JscModuleExportCallRequest {
        args_json: Some("{\"not\":\"array\"}".to_string()),
        ..request
    };
    assert_eq!(
        validate_jsc_module_export_call_request(&invalid_args)
            .unwrap_err()
            .code,
        JscEvaluationErrorCode::InvalidArguments
    );
}
