use crate::host::bridge::{
    NativeAssetReadRequest, NativeHostApiRequest, NativeHostApiResponse,
    NativeHostApiResponsePayload, NativeJsReleaseNamespaceRequest, NativeJsReleasePackageRequest,
    NativeRendererIntent,
};
use crate::js::{JsModuleExportCallRequest, JsModuleExportCallResponse};

use super::helpers::js_request_for_asset;

#[test]
fn serializes_bridge_requests_and_responses_with_ts_field_names() {
    let request = NativeHostApiRequest::ReadAssetBytes(NativeAssetReadRequest {
        url: "images/bg.png".to_string(),
        bundle_name: Some("base".to_string()),
        asset_id: Some("bg".to_string()),
    });
    let response = NativeHostApiResponse::success(NativeHostApiResponsePayload::StorageKeys(vec![
        "profile/save-1".to_string(),
    ]));

    let request_json = serde_json::to_value(request).unwrap();
    let response_json = serde_json::to_value(response).unwrap();

    assert_eq!(request_json["method"], "readAssetBytes");
    assert_eq!(request_json["params"]["bundleName"], "base");
    assert_eq!(request_json["params"]["assetId"], "bg");
    assert_eq!(response_json["ok"], true);
    assert_eq!(response_json["payload"]["type"], "storageKeys");
    assert_eq!(response_json["payload"]["value"][0], "profile/save-1");

    let js_request =
        NativeHostApiRequest::EvaluateJsModule(js_request_for_asset("scripts/opening.js"));
    let js_json = serde_json::to_value(js_request).unwrap();
    assert_eq!(js_json["method"], "evaluateJsModule");
    assert_eq!(
        js_json["params"]["module"]["assetName"],
        "scripts/opening.js"
    );

    let call_export = serde_json::to_value(NativeHostApiRequest::CallJsModuleExport(
        JsModuleExportCallRequest {
            module_namespace_id: "js:1".to_string(),
            export_name: "default".to_string(),
            args_json: Some("[{\"scene\":\"opening\"}]".to_string()),
        },
    ))
    .unwrap();
    assert_eq!(call_export["method"], "callJsModuleExport");
    assert_eq!(call_export["params"]["moduleNamespaceId"], "js:1");
    assert_eq!(call_export["params"]["exportName"], "default");

    let call_response = serde_json::to_value(NativeHostApiResponse::success(
        NativeHostApiResponsePayload::JsExportCall(JsModuleExportCallResponse::success(Some(
            "{\"ok\":true}".to_string(),
        ))),
    ))
    .unwrap();
    assert_eq!(call_response["payload"]["type"], "jsExportCall");
    assert_eq!(
        call_response["payload"]["value"]["valueJson"],
        "{\"ok\":true}"
    );

    let release_namespace = serde_json::to_value(NativeHostApiRequest::ReleaseJsModuleNamespace(
        NativeJsReleaseNamespaceRequest {
            module_namespace_id: "js:module:1".to_string(),
        },
    ))
    .unwrap();
    assert_eq!(release_namespace["method"], "releaseJsModuleNamespace");
    assert_eq!(
        release_namespace["params"]["moduleNamespaceId"],
        "js:module:1"
    );

    let package_summary = serde_json::to_value(NativeHostApiRequest::GetJsPackageNamespaceSummary(
        NativeJsReleasePackageRequest {
            package_id: "runtime.chapter.native-ui".to_string(),
        },
    ))
    .unwrap();
    assert_eq!(package_summary["method"], "getJsPackageNamespaceSummary");
    assert_eq!(
        package_summary["params"]["packageId"],
        "runtime.chapter.native-ui"
    );

    let drain_request = serde_json::to_value(NativeHostApiRequest::DrainRendererIntents).unwrap();
    assert_eq!(drain_request["method"], "drainRendererIntents");
    assert!(drain_request.get("params").is_none());

    let intent_response = serde_json::to_value(NativeHostApiResponse::success(
        NativeHostApiResponsePayload::RendererIntents(vec![NativeRendererIntent {
            r#type: "choice/select".to_string(),
            payload_json: Some("{\"choiceId\":\"stay\"}".to_string()),
        }]),
    ))
    .unwrap();
    assert_eq!(intent_response["payload"]["type"], "rendererIntents");
    assert_eq!(
        intent_response["payload"]["value"][0]["type"],
        "choice/select"
    );
    assert_eq!(
        intent_response["payload"]["value"][0]["payloadJson"],
        "{\"choiceId\":\"stay\"}"
    );
}
