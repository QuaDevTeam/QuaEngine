use std::cell::Cell;

use quajs_native_runtime::{jsc_runtime_version, NativeHostInfoBuilder};

use crate::target_bundle::tests::native_manifest;

use super::*;

#[test]
fn compile_time_config_uses_safe_defaults() {
    let config = compile_time_native_app_config();

    assert!(!config.name.is_empty());
    assert!(!config.bundle_id.is_empty());
    assert!(!config.version.is_empty());
    assert!(!config.build_number.is_empty());
}

#[test]
fn host_info_uses_signed_app_config_and_rust_renderer_capabilities() {
    let host_info = create_host_info(NativeAppConfig::new(
        "Fixture",
        "dev.quajs.fixture",
        "1.2.3",
        "456",
    ));

    assert_eq!(host_info.app.name, "Fixture");
    assert_eq!(host_info.app.bundle_id, "dev.quajs.fixture");
    assert_eq!(host_info.app.version, "1.2.3");
    assert_eq!(host_info.app.build_number, "456");
    assert_eq!(host_info.renderer.package_name, "@quajs/native-renderer");
    assert!(host_info
        .renderer
        .capability_manifest_hash
        .starts_with("sha256:"));
    assert_eq!(host_info.runtime.jsc_version, jsc_runtime_version());
    assert_ne!(host_info.runtime.jsc_version, "pending");
    assert_eq!(
        host_info.runtime.native_runtime_version,
        env!("CARGO_PKG_VERSION")
    );
    assert_eq!(
        host_info.runtime.asset_adapter_version,
        env!("CARGO_PKG_VERSION")
    );
    assert_eq!(
        host_info.runtime.store_adapter_version,
        env!("CARGO_PKG_VERSION")
    );
    assert!(host_info.has_capability("native-wgpu.ui.surface@1"));
    assert!(host_info.has_capability("native-wgpu.input.pointer@1"));
    for id in ["native-wgpu.input.touch@1", "native-wgpu.input.gamepad@1"] {
        assert_eq!(
            host_info.has_capability(id),
            cfg!(any(feature = "native-window", feature = "embedded-sdk")),
            "{id}"
        );
    }
    assert_eq!(
        host_info.has_capability("native-wgpu.input.text@1"),
        !cfg!(feature = "embedded-sdk")
    );
    assert_eq!(
        host_info.has_capability("native-wgpu.audio@1"),
        cfg!(all(
            any(feature = "native-window", feature = "embedded-sdk"),
            feature = "native-audio-rodio"
        ))
    );
}

#[test]
fn startup_capabilities_declare_audio_only_when_rodio_backend_is_enabled() {
    let capabilities = native_startup_renderer_capabilities();
    let audio = capabilities
        .iter()
        .find(|capability| capability.id == "native-wgpu.audio@1");

    assert_eq!(
        audio.is_some(),
        cfg!(all(
            any(feature = "native-window", feature = "embedded-sdk"),
            feature = "native-audio-rodio"
        ))
    );
    if let Some(audio) = audio {
        assert_eq!(audio.fallback, "reject-package");
        assert_eq!(audio.projection_keys, vec!["view.plugins.audio"]);
        assert_eq!(audio.asset_kinds, vec!["audio"]);
        assert!(audio.intent_events.is_empty());
    }
}

#[test]
fn accepts_native_target_bundle_manifest_before_building_host_info() {
    let manifest = native_manifest();
    let created = Cell::new(false);
    let host_info =
        create_native_startup_host_info_with(fixture_app_config(), Some(&manifest), |config| {
            created.set(true);
            create_host_info(config)
        })
        .expect("native manifest validates");

    assert!(created.get());
    assert_eq!(host_info.app.bundle_id, "dev.quajs.fixture");
}

#[test]
fn rejects_renderer_manifest_drift_after_building_host_info() {
    let mut manifest = native_manifest();
    let native_renderer = manifest
        .native_renderer
        .as_mut()
        .expect("native renderer metadata exists");
    native_renderer.version = Some("0.0.0".to_string());
    native_renderer.capability_manifest_hash = Some("sha256:stale-capabilities".to_string());
    native_renderer
        .capability_ids
        .push("native-wgpu.spatial-audio@1".to_string());
    let created = Cell::new(false);
    let error =
        create_native_startup_host_info_with(fixture_app_config(), Some(&manifest), |config| {
            created.set(true);
            create_host_info(config)
        })
        .expect_err("renderer metadata drift is rejected");

    assert!(created.get());
    assert!(error
        .to_string()
        .contains("nativeRenderer.version \"0.0.0\" does not match host renderer version"));
    assert!(error
        .to_string()
        .contains("nativeRenderer.capabilityManifestHash \"sha256:stale-capabilities\""));
    assert!(error
        .to_string()
        .contains("nativeRenderer.capabilityIds includes \"native-wgpu.spatial-audio@1\""));
}

#[test]
fn rejects_renderer_manifest_that_omits_host_capabilities_after_building_host_info() {
    let mut manifest = native_manifest();
    let native_renderer = manifest
        .native_renderer
        .as_mut()
        .expect("native renderer metadata exists");
    native_renderer
        .capability_ids
        .retain(|capability_id| capability_id != "native-wgpu.input.pointer@1");
    let created = Cell::new(false);
    let error =
        create_native_startup_host_info_with(fixture_app_config(), Some(&manifest), |config| {
            created.set(true);
            create_host_info(config)
        })
        .expect_err("omitted renderer capability metadata is rejected");

    assert!(created.get());
    assert!(error.to_string().contains(
        "nativeRenderer.capabilityIds omits host renderer capability \"native-wgpu.input.pointer@1\""
    ));
}

#[test]
fn rejects_renderer_backend_version_drift_after_building_host_info() {
    let mut manifest = native_manifest();
    manifest
        .native_renderer
        .as_mut()
        .expect("native renderer metadata exists")
        .backend_version = Some("wgpu-manifest".to_string());
    let created = Cell::new(false);
    let error =
        create_native_startup_host_info_with(fixture_app_config(), Some(&manifest), |config| {
            created.set(true);
            NativeHostInfoBuilder::new(config.name, config.bundle_id)
                .app_version(config.version)
                .build_number(config.build_number)
                .renderer_version(env!("CARGO_PKG_VERSION"))
                .backend_version(Some("wgpu-host"))
                .jsc_version(jsc_runtime_version())
                .native_runtime_version(env!("CARGO_PKG_VERSION"))
                .asset_adapter_version(env!("CARGO_PKG_VERSION"))
                .store_adapter_version(env!("CARGO_PKG_VERSION"))
                .capabilities(native_startup_renderer_capabilities())
                .build()
        })
        .expect_err("renderer backend version drift is rejected");

    assert!(created.get());
    assert!(error.to_string().contains(
        "nativeRenderer.backendVersion \"wgpu-manifest\" does not match host renderer backendVersion \"wgpu-host\""
    ));
}

#[test]
fn rejects_runtime_manifest_drift_after_building_host_info() {
    let mut manifest = native_manifest();
    let native_runtime = manifest
        .native_runtime
        .as_mut()
        .expect("native runtime metadata exists");
    native_runtime.jsc_version = Some("jsc-manifest".to_string());
    native_runtime.asset_adapter_version = Some("assets-manifest".to_string());
    native_runtime.store_adapter_version = Some("store-manifest".to_string());
    let created = Cell::new(false);
    let error =
        create_native_startup_host_info_with(fixture_app_config(), Some(&manifest), |config| {
            created.set(true);
            NativeHostInfoBuilder::new(config.name, config.bundle_id)
                .app_version(config.version)
                .build_number(config.build_number)
                .renderer_version(env!("CARGO_PKG_VERSION"))
                .jsc_version("jsc-host")
                .native_runtime_version(env!("CARGO_PKG_VERSION"))
                .asset_adapter_version("assets-host")
                .store_adapter_version("store-host")
                .capabilities(native_startup_renderer_capabilities())
                .build()
        })
        .expect_err("runtime metadata drift is rejected");

    assert!(created.get());
    assert!(error.to_string().contains(
        "nativeRuntime.jscVersion \"jsc-manifest\" does not match host runtime value \"jsc-host\""
    ));
    assert!(error.to_string().contains(
        "nativeRuntime.assetAdapterVersion \"assets-manifest\" does not match host runtime value \"assets-host\""
    ));
    assert!(error.to_string().contains(
        "nativeRuntime.storeAdapterVersion \"store-manifest\" does not match host runtime value \"store-host\""
    ));
}

#[test]
fn accepts_different_underlying_jsc_engine_builds_with_matching_bridge_abi() {
    let mut manifest = native_manifest();
    manifest
        .native_runtime
        .as_mut()
        .expect("native runtime metadata exists")
        .jsc_version = Some("javascriptcore-22625.2.8.11.9;javascriptcore-c-api-1".to_string());

    let host_info =
        create_native_startup_host_info_with(fixture_app_config(), Some(&manifest), |config| {
            NativeHostInfoBuilder::new(config.name, config.bundle_id)
                .app_version(config.version)
                .build_number(config.build_number)
                .renderer_version(env!("CARGO_PKG_VERSION"))
                .jsc_version("javascriptcore-22626.1.17.11.6;javascriptcore-c-api-1")
                .native_runtime_version(env!("CARGO_PKG_VERSION"))
                .asset_adapter_version(env!("CARGO_PKG_VERSION"))
                .store_adapter_version(env!("CARGO_PKG_VERSION"))
                .capabilities(native_startup_renderer_capabilities())
                .build()
        })
        .expect("different WebKit revisions sharing javascriptcore-c-api-1 are compatible");

    assert_eq!(
        host_info.runtime.jsc_version,
        "javascriptcore-22626.1.17.11.6;javascriptcore-c-api-1"
    );
}

#[test]
fn rejects_jsc_bridge_abi_mismatch_even_when_engine_provider_matches() {
    let mut manifest = native_manifest();
    manifest
        .native_runtime
        .as_mut()
        .expect("native runtime metadata exists")
        .jsc_version = Some("javascriptcore-22626.1.17.11.6;javascriptcore-c-api-1".to_string());

    let error =
        create_native_startup_host_info_with(fixture_app_config(), Some(&manifest), |config| {
            NativeHostInfoBuilder::new(config.name, config.bundle_id)
                .app_version(config.version)
                .build_number(config.build_number)
                .renderer_version(env!("CARGO_PKG_VERSION"))
                .jsc_version("javascriptcore-22626.1.17.11.6;javascriptcore-c-api-2")
                .native_runtime_version(env!("CARGO_PKG_VERSION"))
                .asset_adapter_version(env!("CARGO_PKG_VERSION"))
                .store_adapter_version(env!("CARGO_PKG_VERSION"))
                .capabilities(native_startup_renderer_capabilities())
                .build()
        })
        .expect_err("bridge ABI mismatch must fail");

    assert!(error.to_string().contains("nativeRuntime.jscVersion"));
}

#[test]
fn rejects_foreign_target_bundle_manifest_before_building_host_info() {
    let mut manifest = native_manifest();
    manifest.dependencies.extend([
        crate::target_bundle::TargetBundleReference::Specifier(
            "@quajs/renderer-web/plugins/ui".to_string(),
        ),
        crate::target_bundle::TargetBundleReference::Specifier(
            "@quajs/cocos-host/runtime".to_string(),
        ),
    ]);
    let created = Cell::new(false);
    let error =
        create_native_startup_host_info_with(fixture_app_config(), Some(&manifest), |config| {
            created.set(true);
            create_host_info(config)
        })
        .expect_err("foreign target manifest is rejected");

    assert!(!created.get());
    assert!(error
        .to_string()
        .contains("mixes target bootstrap core adapters for web, cocos, native"));
}

#[test]
fn rejects_manifest_app_identity_mismatch_before_building_host_info() {
    let manifest = native_manifest();
    let created = Cell::new(false);
    let error = create_native_startup_host_info_with(
        NativeAppConfig::new("Fixture", "dev.quajs.other", "1.0.0", "100"),
        Some(&manifest),
        |config| {
            created.set(true);
            create_host_info(config)
        },
    )
    .expect_err("app identity mismatch is rejected");

    assert!(!created.get());
    assert!(error
        .to_string()
        .contains("app.bundleId expected \"dev.quajs.other\""));
}

#[test]
fn rejects_execution_mode_mismatch_against_jsc_and_hermes_aot_hosts() {
    let mut aot_manifest = native_manifest();
    {
        let rt = aot_manifest.native_runtime.as_mut().unwrap();
        rt.jsc_version = Some("hermes-static-d660d29e;hermes-aot-c-api-1;hbc-100".to_string());
        rt.execution_mode = Some("aot".to_string());
    }
    let jsc_err = create_native_startup_host_info_with(
        fixture_app_config(),
        Some(&aot_manifest),
        |config| {
            NativeHostInfoBuilder::new(config.name, config.bundle_id)
                .app_version(config.version)
                .build_number(config.build_number)
                .renderer_version(env!("CARGO_PKG_VERSION"))
                .jsc_version("javascriptcore-22626.1.17.11.6;javascriptcore-c-api-1")
                .execution_mode(None::<&str>)
                .native_runtime_version(env!("CARGO_PKG_VERSION"))
                .asset_adapter_version(env!("CARGO_PKG_VERSION"))
                .store_adapter_version(env!("CARGO_PKG_VERSION"))
                .capabilities(native_startup_renderer_capabilities())
                .build()
        },
    )
    .expect_err("JSC host must reject executionMode aot");
    assert!(jsc_err
        .to_string()
        .contains("executionMode \"aot\" requires a Static Hermes AOT host runtime"));

    let mut jit_manifest = native_manifest();
    {
        let rt = jit_manifest.native_runtime.as_mut().unwrap();
        rt.jsc_version = Some("javascriptcore-22626.1.17.11.6;javascriptcore-c-api-1".to_string());
        rt.execution_mode = Some("jit".to_string());
    }
    let hermes_err = create_native_startup_host_info_with(
        fixture_app_config(),
        Some(&jit_manifest),
        |config| {
            NativeHostInfoBuilder::new(config.name, config.bundle_id)
                .app_version(config.version)
                .build_number(config.build_number)
                .renderer_version(env!("CARGO_PKG_VERSION"))
                .jsc_version("hermes-static-d660d29e;hermes-aot-c-api-1;hbc-100")
                .execution_mode(Some("aot"))
                .native_runtime_version(env!("CARGO_PKG_VERSION"))
                .asset_adapter_version(env!("CARGO_PKG_VERSION"))
                .store_adapter_version(env!("CARGO_PKG_VERSION"))
                .capabilities(native_startup_renderer_capabilities())
                .build()
        },
    )
    .expect_err("Hermes AOT host must reject executionMode jit");
    assert!(hermes_err
        .to_string()
        .contains("executionMode \"jit\" does not match host runtime value \"aot\""));
}

fn fixture_app_config() -> NativeAppConfig {
    NativeAppConfig::new("Fixture", "dev.quajs.fixture", "1.0.0", "100")
}
