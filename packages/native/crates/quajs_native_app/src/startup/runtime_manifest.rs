use quajs_native_runtime::{are_jsc_runtime_versions_compatible, NativeHostInfo};

use crate::target_bundle::{
    NativeStartupError, NativeTargetBundleManifest, TargetBundleNativeRuntimeInfo,
};

pub(super) fn validate_manifest_runtime_against_host(
    manifest: &NativeTargetBundleManifest,
    host_info: &NativeHostInfo,
) -> Result<(), NativeStartupError> {
    let Some(runtime) = manifest.native_runtime.as_ref() else {
        return Ok(());
    };

    let mut diagnostics = Vec::new();
    check_manifest_runtime_metadata(runtime, host_info, &mut diagnostics);

    if diagnostics.is_empty() {
        Ok(())
    } else {
        Err(NativeStartupError::new(diagnostics))
    }
}

fn check_manifest_runtime_metadata(
    runtime: &TargetBundleNativeRuntimeInfo,
    host_info: &NativeHostInfo,
    diagnostics: &mut Vec<String>,
) {
    if let Some(actual) = runtime.jsc_version.as_deref() {
        let expected = host_info.runtime.jsc_version.as_str();
        if !are_jsc_runtime_versions_compatible(actual, expected) {
            diagnostics.push(format!(
                "Native target bundle manifest nativeRuntime.jscVersion \"{actual}\" does not match host runtime value \"{expected}\"."
            ));
        }
    }
    check_runtime_field(
        "nativeRuntimeVersion",
        runtime.native_runtime_version.as_deref(),
        host_info.runtime.native_runtime_version.as_str(),
        diagnostics,
    );
    check_runtime_field(
        "assetAdapterVersion",
        runtime.asset_adapter_version.as_deref(),
        host_info.runtime.asset_adapter_version.as_str(),
        diagnostics,
    );
    check_runtime_field(
        "storeAdapterVersion",
        runtime.store_adapter_version.as_deref(),
        host_info.runtime.store_adapter_version.as_str(),
        diagnostics,
    );
    if let (Some(actual_mode), Some(expected_mode)) = (
        runtime.execution_mode.as_deref(),
        host_info.runtime.execution_mode.as_deref(),
    ) {
        if actual_mode != expected_mode {
            diagnostics.push(format!(
                "Native target bundle manifest nativeRuntime.executionMode \"{actual_mode}\" does not match host runtime value \"{expected_mode}\"."
            ));
        }
    }
    let host_is_hermes = host_info.runtime.jsc_version.starts_with("hermes-static-");
    match runtime.execution_mode.as_deref() {
        Some("aot") if !host_is_hermes => {
            diagnostics.push(format!(
                "Native target bundle manifest nativeRuntime.executionMode \"aot\" requires a Static Hermes AOT host runtime, not \"{}\".",
                host_info.runtime.jsc_version
            ));
        }
        Some("jit") if host_is_hermes => {
            diagnostics.push(format!(
                "Native target bundle manifest nativeRuntime.executionMode \"jit\" cannot pair with Static Hermes AOT host runtime \"{}\".",
                host_info.runtime.jsc_version
            ));
        }
        _ => {}
    }
}

fn check_runtime_field(
    field: &str,
    actual: Option<&str>,
    expected: &str,
    diagnostics: &mut Vec<String>,
) {
    if let Some(actual) = actual {
        if actual != expected {
            diagnostics.push(format!(
                "Native target bundle manifest nativeRuntime.{field} \"{actual}\" does not match host runtime value \"{expected}\"."
            ));
        }
    }
}
