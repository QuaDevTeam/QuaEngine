use super::*;
use crate::host::{NativeHostInfoBuilder, NativePlatform, NativeProfile};

#[test]
fn serializes_host_api_contracts_with_ts_field_names() {
    let bundle = NativeMountedBundleInfo {
        name: "base".to_string(),
        logical_name: Some("base-assets".to_string()),
        version: Some(2),
        hash: Some("hash".to_string()),
        runtime_package_id: Some("runtime.chapter.1".to_string()),
    };
    let asset_request = NativeAssetReadRequest {
        url: "images/bg.png".to_string(),
        bundle_name: Some("base".to_string()),
        asset_id: Some("bg".to_string()),
    };
    let signature_request = NativeSignatureVerifyRequest {
        bytes: vec![1, 2],
        signature: vec![3, 4],
        key_id: Some("test-key".to_string()),
        algorithm: Some("ecdsa-p384-sha384".to_string()),
    };
    let intent = NativeRendererIntent {
        r#type: "ui/intent".to_string(),
        payload_json: Some("{\"action\":\"close\"}".to_string()),
    };

    let bundle_json = serde_json::to_value(bundle).unwrap();
    let asset_json = serde_json::to_value(asset_request).unwrap();
    let signature_json = serde_json::to_value(signature_request).unwrap();
    let intent_json = serde_json::to_value(intent).unwrap();

    assert_eq!(bundle_json["logicalName"], "base-assets");
    assert_eq!(bundle_json["runtimePackageId"], "runtime.chapter.1");
    assert_eq!(asset_json["bundleName"], "base");
    assert_eq!(asset_json["assetId"], "bg");
    assert_eq!(signature_json["keyId"], "test-key");
    assert_eq!(intent_json["type"], "ui/intent");
    assert_eq!(intent_json["payloadJson"], "{\"action\":\"close\"}");
}

#[test]
fn in_memory_host_reads_assets_storage_bundles_and_intents_without_external_io() {
    let bundle = NativeMountedBundleInfo {
        name: "base".to_string(),
        logical_name: None,
        version: Some(1),
        hash: None,
        runtime_package_id: None,
    };
    let mut host = InMemoryNativeHostApi::new(host_info())
        .with_asset("images/bg.png", vec![1, 2, 3])
        .with_mounted_bundle(bundle.clone());

    assert_eq!(host.host_info().app.bundle_id, "dev.quajs.fixture");
    assert_eq!(
        host.read_asset_bytes(&NativeAssetReadRequest {
            url: "images/bg.png".to_string(),
            bundle_name: None,
            asset_id: None,
        })
        .unwrap(),
        vec![1, 2, 3]
    );
    assert_eq!(host.list_mounted_bundles().unwrap(), vec![bundle]);

    host.write_storage("profile/save-1", vec![9, 8, 7]).unwrap();
    host.write_storage("settings/global", vec![1]).unwrap();

    assert_eq!(
        host.read_storage("profile/save-1").unwrap(),
        Some(vec![9, 8, 7])
    );
    assert_eq!(
        host.list_storage_keys("profile/").unwrap(),
        vec!["profile/save-1".to_string()]
    );

    host.delete_storage("profile/save-1").unwrap();
    assert_eq!(host.read_storage("profile/save-1").unwrap(), None);

    host.emit_renderer_intent(NativeRendererIntent {
        r#type: "ui/intent".to_string(),
        payload_json: None,
    })
    .unwrap();
    assert_eq!(host.renderer_intents().len(), 1);
    assert_eq!(
        host.drain_renderer_intents().unwrap(),
        vec![NativeRendererIntent {
            r#type: "ui/intent".to_string(),
            payload_json: None,
        }]
    );
    assert!(host.renderer_intents().is_empty());
}

#[test]
fn in_memory_host_rejects_missing_assets_empty_storage_keys_and_unwired_crypto() {
    let mut host = InMemoryNativeHostApi::new(host_info());

    assert_eq!(
        host.read_asset_bytes(&NativeAssetReadRequest {
            url: "missing.png".to_string(),
            bundle_name: None,
            asset_id: None,
        })
        .unwrap_err(),
        NativeHostApiError::AssetNotFound("missing.png".to_string())
    );
    assert_eq!(
        host.write_storage(" ", vec![1]).unwrap_err(),
        NativeHostApiError::InvalidRequest("Native storage key must not be empty.".to_string())
    );
    assert_eq!(
        host.hash_bytes(b"hello", "sha256").unwrap(),
        "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
    );
    assert_eq!(
        host.hash_bytes(b"hello", "sha384").unwrap(),
        "59e1748777448c69de6b800d7a33bbfb9ff1b463e44354c3553bcdb9c666fa90125a3c79f90397bdf5f6a13de828684f"
    );
    assert!(matches!(
        host.hash_bytes(&[1, 2, 3], "md5").unwrap_err(),
        NativeHostApiError::UnsupportedOperation(_)
    ));
    assert!(matches!(
        host.verify_signature(&NativeSignatureVerifyRequest {
            bytes: vec![1],
            signature: vec![2],
            key_id: None,
            algorithm: None,
        })
        .unwrap_err(),
        NativeHostApiError::UnsupportedOperation(_)
    ));
}

#[test]
fn in_memory_host_verifies_ecdsa_p384_sha384_signatures_and_rejects_tampering_or_legacy_alg() {
    use p384::ecdsa::{signature::Signer, Signature, SigningKey};
    use p384::pkcs8::EncodePublicKey;

    // Deterministic non-zero 48-byte test scalar (never used in production).
    let mut scalar = [0u8; 48];
    scalar[47] = 7;
    let signing_key = SigningKey::from_slice(&scalar).expect("valid test P-384 signing key");
    let verifying_key = signing_key.verifying_key();
    let spki_pem = verifying_key
        .to_public_key_pem(p384::pkcs8::LineEnding::LF)
        .expect("SPKI PEM");

    let payload = b"{\"id\":\"pkg.gen\",\"version\":\"1.0.0\"}";
    let signature: Signature = signing_key.sign(payload);
    let raw_sig = signature.to_bytes().to_vec();
    assert_eq!(raw_sig.len(), 96);

    let host =
        InMemoryNativeHostApi::new(host_info()).with_trusted_public_key("prod-p384", spki_pem);

    assert!(host
        .verify_signature(&NativeSignatureVerifyRequest {
            bytes: payload.to_vec(),
            signature: raw_sig.clone(),
            key_id: Some("prod-p384".to_string()),
            algorithm: Some("ecdsa-p384-sha384".to_string()),
        })
        .unwrap());

    // Tampered payload fails verification.
    assert!(!host
        .verify_signature(&NativeSignatureVerifyRequest {
            bytes: b"tampered".to_vec(),
            signature: raw_sig.clone(),
            key_id: Some("prod-p384".to_string()),
            algorithm: Some("ecdsa-p384-sha384".to_string()),
        })
        .unwrap());

    // Unknown key id returns false.
    assert!(!host
        .verify_signature(&NativeSignatureVerifyRequest {
            bytes: payload.to_vec(),
            signature: raw_sig.clone(),
            key_id: Some("unknown-key".to_string()),
            algorithm: Some("ecdsa-p384-sha384".to_string()),
        })
        .unwrap());

    // Legacy P-256 or Ed25519 algorithms are strictly rejected.
    assert!(matches!(
        host.verify_signature(&NativeSignatureVerifyRequest {
            bytes: payload.to_vec(),
            signature: raw_sig,
            key_id: Some("prod-p384".to_string()),
            algorithm: Some("ecdsa-p256-sha256".to_string()),
        })
        .unwrap_err(),
        NativeHostApiError::InvalidRequest(_)
    ));
}

#[test]
fn serializes_host_api_errors_for_bridge_responses() {
    let asset_error = NativeHostApiError::AssetNotFound("images/missing.png".to_string());
    let storage_error = NativeHostApiError::StorageKeyNotFound("profile/save-1".to_string());
    let invalid_error = NativeHostApiError::InvalidRequest("empty key".to_string());

    let asset_json = serde_json::to_value(asset_error.to_info()).unwrap();
    let storage_json = serde_json::to_value(storage_error.to_info()).unwrap();
    let invalid_json = serde_json::to_value(invalid_error.to_info()).unwrap();

    assert_eq!(asset_error.code(), NativeHostApiErrorCode::AssetNotFound);
    assert_eq!(asset_json["code"], "assetNotFound");
    assert_eq!(asset_json["assetUrl"], "images/missing.png");
    assert_eq!(storage_json["code"], "storageKeyNotFound");
    assert_eq!(storage_json["storageKey"], "profile/save-1");
    assert_eq!(invalid_json["code"], "invalidRequest");
    assert_eq!(invalid_json["detail"], "empty key");
}

fn host_info() -> NativeHostInfo {
    NativeHostInfoBuilder::new("Fixture", "dev.quajs.fixture")
        .app_version("1.0.0")
        .build_number("100")
        .profile(NativeProfile::Debug)
        .platform(NativePlatform::MacOs)
        .arch("arm64")
        .build()
}

#[test]
fn host_clones_share_immutable_assets_but_keep_storage_and_reads_independent() {
    let mut host = InMemoryNativeHostApi::new(host_info()).with_asset("base.qpk", vec![7; 1024]);
    host.write_storage("save", vec![1]).unwrap();
    let mut clone = host.clone();
    assert!(Arc::ptr_eq(
        &host.assets["base.qpk"],
        &clone.assets["base.qpk"]
    ));
    clone.write_storage("save", vec![2]).unwrap();
    assert_eq!(host.read_storage("save").unwrap(), Some(vec![1]));
    let request = NativeAssetReadRequest {
        url: "base.qpk".into(),
        bundle_name: None,
        asset_id: None,
    };
    let mut read = clone.read_asset_bytes(&request).unwrap();
    assert!(Arc::ptr_eq(
        &host.assets["base.qpk"],
        &clone.read_shared_asset_bytes(&request).unwrap()
    ));
    read[0] = 9;
    assert_eq!(host.read_asset_bytes(&request).unwrap()[0], 7);
    clone = clone.with_asset("base.qpk", vec![3]);
    assert_eq!(clone.read_asset_bytes(&request).unwrap(), vec![3]);
    assert_eq!(host.read_asset_bytes(&request).unwrap().len(), 1024);
}

#[test]
fn texture_variant_follows_the_winning_source_and_explicit_package_scope() {
    let bundle = |name: &str| NativeMountedBundleInfo {
        name: name.into(),
        logical_name: None,
        version: None,
        hash: None,
        runtime_package_id: None,
    };
    let host = InMemoryNativeHostApi::new(host_info())
        .with_bundle_assets(
            bundle("base"),
            vec![
                ("assets/images/bg".into(), vec![1]),
                (
                    "assets/data/qua-native-textures/images/bg.qua-astc".into(),
                    vec![2],
                ),
            ],
            Some(".qua-astc"),
        )
        .with_bundle_assets(
            bundle("patch"),
            vec![("assets/images/bg".into(), vec![3])],
            None,
        );
    let mut request = NativeAssetReadRequest {
        url: "assets/images/bg".into(),
        bundle_name: None,
        asset_id: None,
    };
    assert_eq!(
        &*host
            .read_shared_texture_bytes(&request, &[".qua-astc"])
            .unwrap(),
        &[3]
    );
    request.bundle_name = Some("base".into());
    assert_eq!(
        &*host
            .read_shared_texture_bytes(&request, &[".qua-astc"])
            .unwrap(),
        &[2]
    );
    assert_eq!(
        &*host
            .read_shared_texture_bytes(&request, &[".qua-bc7"])
            .unwrap(),
        &[1]
    );
}

#[test]
fn deferred_mount_verifies_on_first_read_and_retries_failed_reads() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    let calls = Arc::new(AtomicUsize::new(0));
    let probe = calls.clone();
    let path = "assets/images/bg.png".to_string();
    let host = InMemoryNativeHostApi::new(host_info()).with_deferred_bundle(
        NativeMountedBundleInfo {
            name: "main".into(),
            logical_name: None,
            version: None,
            hash: None,
            runtime_package_id: None,
        },
        std::slice::from_ref(&path),
        None,
        move || {
            if probe.fetch_add(1, Ordering::Relaxed) == 0 {
                return Err(NativeHostApiError::InvalidRequest("hash mismatch".into()));
            }
            Ok(vec![("assets/images/bg.png".into(), vec![1, 2])])
        },
    );
    let request = NativeAssetReadRequest {
        url: path,
        bundle_name: Some("main".into()),
        asset_id: None,
    };
    assert_eq!(calls.load(Ordering::Relaxed), 0);
    assert!(host.read_asset_bytes(&request).is_err());
    let bytes = host.read_shared_asset_bytes(&request).unwrap();
    assert_eq!(bytes.as_ref(), &[1, 2]);
    assert!(Arc::ptr_eq(
        &bytes,
        &host.clone().read_shared_asset_bytes(&request).unwrap()
    ));
    assert_eq!(calls.load(Ordering::Relaxed), 2);
}

fn runtime_bundle(name: &str) -> NativeMountedBundleInfo {
    NativeMountedBundleInfo {
        name: name.into(),
        logical_name: Some("event".into()),
        version: Some(1),
        hash: None,
        runtime_package_id: Some("event".into()),
    }
}

fn entries(items: &[(&str, u8)]) -> std::collections::BTreeMap<String, Arc<[u8]>> {
    items
        .iter()
        .map(|(path, byte)| (path.to_string(), Arc::from(vec![*byte])))
        .collect()
}

fn read(host: &InMemoryNativeHostApi, url: &str, bundle: Option<&str>) -> Option<Vec<u8>> {
    host.read_asset_bytes(&NativeAssetReadRequest {
        url: url.into(),
        bundle_name: bundle.map(str::to_owned),
        asset_id: None,
    })
    .ok()
}

#[test]
fn runtime_mounts_add_assets_without_hiding_the_base_game() {
    let (shared, own) = ("assets/images/bg.png", "assets/images/event.png");
    let mut host = InMemoryNativeHostApi::new(host_info()).with_bundle_assets(
        NativeMountedBundleInfo {
            runtime_package_id: None,
            ..runtime_bundle("main")
        },
        vec![(shared.into(), vec![1])],
        None,
    );
    host.mount_runtime_bundle(
        runtime_bundle("event@1"),
        entries(&[(shared, 2), (own, 3)]),
        None,
    )
    .unwrap();
    assert_eq!(read(&host, shared, None), Some(vec![1]));
    assert_eq!(read(&host, shared, Some("event@1")), Some(vec![2]));
    assert_eq!(read(&host, own, None), Some(vec![3]));

    // Mounting the same name again replaces its contents instead of listing it twice.
    host.mount_runtime_bundle(runtime_bundle("event@1"), entries(&[(own, 4)]), None)
        .unwrap();
    assert_eq!(read(&host, own, None), Some(vec![4]));
    assert_eq!(read(&host, shared, Some("event@1")), None);
    assert_eq!(host.list_mounted_bundles().unwrap().len(), 2);

    assert!(host.unmount_runtime_bundle("event@1"));
    assert!(!host.unmount_runtime_bundle("event@1"));
    assert_eq!(read(&host, own, None), None);
    assert_eq!(read(&host, own, Some("event@1")), None);
    assert_eq!(host.list_mounted_bundles().unwrap().len(), 1);
}

#[test]
fn unscoped_reads_move_to_another_runtime_package_when_their_owner_unmounts() {
    let path = "assets/images/event.png";
    let mut host = InMemoryNativeHostApi::new(host_info());
    host.mount_runtime_bundle(runtime_bundle("event@1"), entries(&[(path, 1)]), None)
        .unwrap();
    host.mount_runtime_bundle(runtime_bundle("event@2"), entries(&[(path, 2)]), None)
        .unwrap();
    assert_eq!(read(&host, path, None), Some(vec![1]));
    assert!(host.unmount_runtime_bundle("event@1"));
    assert_eq!(read(&host, path, None), Some(vec![2]));
}

#[test]
fn runtime_mounts_cannot_replace_or_unmount_the_base_game() {
    let path = "assets/images/bg.png";
    let mut host = InMemoryNativeHostApi::new(host_info()).with_bundle_assets(
        runtime_bundle("main"),
        vec![(path.into(), vec![1])],
        None,
    );
    assert!(host
        .mount_runtime_bundle(runtime_bundle("main"), entries(&[(path, 2)]), None)
        .is_err());
    assert!(!host.unmount_runtime_bundle("main"));
    assert_eq!(read(&host, path, Some("main")), Some(vec![1]));
}
