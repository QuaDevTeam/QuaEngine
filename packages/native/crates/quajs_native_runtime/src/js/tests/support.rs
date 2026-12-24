use super::super::*;

pub(super) fn request_for_asset(asset_name: &str, bytes: Vec<u8>) -> JsEvaluationRequest {
    JsEvaluationRequest {
        module: JsRuntimeModuleRecord {
            asset_name: asset_name.to_string(),
            bundle_name: "runtime.chapter.native-ui".to_string(),
            package_id: "runtime.chapter.native-ui".to_string(),
            kind: JsRuntimeModuleKind::Script,
            code: String::new(),
            bytes,
        },
        limits: JsSandboxLimits::default(),
    }
}
