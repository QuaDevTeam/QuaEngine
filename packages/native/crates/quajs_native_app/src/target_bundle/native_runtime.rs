use super::NativeTargetBundleManifest;

pub(super) fn check_native_runtime_info(
    manifest: &NativeTargetBundleManifest,
    diagnostics: &mut Vec<String>,
) {
    let Some(native_runtime) = manifest.native_runtime.as_ref() else {
        diagnostics
            .push("Native target bundle manifest must include nativeRuntime metadata.".to_string());
        return;
    };

    check_required_runtime_field(
        "jscVersion",
        native_runtime.jsc_version.as_deref(),
        diagnostics,
    );
    check_required_runtime_field(
        "nativeRuntimeVersion",
        native_runtime.native_runtime_version.as_deref(),
        diagnostics,
    );
    check_required_runtime_field(
        "assetAdapterVersion",
        native_runtime.asset_adapter_version.as_deref(),
        diagnostics,
    );
    check_required_runtime_field(
        "storeAdapterVersion",
        native_runtime.store_adapter_version.as_deref(),
        diagnostics,
    );

    if let Some(mode) = native_runtime.execution_mode.as_deref() {
        if mode != "aot" && mode != "jit" {
            diagnostics.push(format!(
                "Native target bundle manifest nativeRuntime.executionMode must be \"aot\" or \"jit\", but found \"{mode}\"."
            ));
        } else if manifest.platform.as_deref() == Some("ios") && mode == "jit" {
            diagnostics.push(
                "Native iOS target bundle manifest forbids runtime JIT execution; nativeRuntime.executionMode must be \"aot\"."
                    .to_string(),
            );
        } else if let Some(jsc_ver) = native_runtime
            .jsc_version
            .as_deref()
            .filter(|v| !v.trim().is_empty())
        {
            let is_hermes = jsc_ver.starts_with("hermes-static-");
            if mode == "aot" && !is_hermes {
                diagnostics.push(format!(
                    "Native target bundle manifest nativeRuntime.executionMode \"aot\" requires a Static Hermes AOT runtime version, not \"{jsc_ver}\"."
                ));
            } else if mode == "jit" && is_hermes {
                diagnostics.push(format!(
                    "Native target bundle manifest nativeRuntime.executionMode \"jit\" cannot pair with Static Hermes AOT runtime \"{jsc_ver}\"."
                ));
            }
        }
    }
}

fn check_required_runtime_field(field: &str, actual: Option<&str>, diagnostics: &mut Vec<String>) {
    match actual {
        Some(actual) if !actual.trim().is_empty() => {}
        Some(_) => diagnostics.push(format!(
            "Native target bundle manifest nativeRuntime.{field} must not be empty."
        )),
        None => diagnostics.push(format!(
            "Native target bundle manifest must include nativeRuntime.{field}."
        )),
    }
}
