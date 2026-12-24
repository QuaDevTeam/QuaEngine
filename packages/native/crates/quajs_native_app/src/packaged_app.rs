//! Distribution startup is rooted at the executable, never the working directory.
//! The signed executable pins the launch manifest, which pins every QPK and target manifest.
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct PackagedAppDelivery {
    pub mode: String,
    /// SHA-256 of the bytecode embedded in the executable.
    #[serde(default)]
    pub sha256: Option<String>,
}

pub(crate) const HERMES_BYTECODE_DELIVERY: &str = "hermes-bytecode";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct PackagedApp {
    #[serde(default)]
    pub app_asset: Option<String>,
    #[serde(default)]
    pub app_delivery: Option<PackagedAppDelivery>,
    /// Servers this app may download from.
    #[serde(default)]
    #[cfg_attr(not(feature = "hermes-aot"), allow(dead_code))]
    pub download_origins: Vec<String>,
    pub bundles: Vec<PackagedResource>,
    pub target_manifest_sha256: String,
    #[serde(skip)]
    pub resources: PathBuf,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct PackagedResource {
    pub file: String,
    pub sha256: String,
    #[serde(default)]
    pub deferred: Option<DeferredResource>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct DeferredResource {
    pub name: String,
    pub paths: Vec<String>,
    pub version: Option<u32>,
    pub hash: Option<String>,
    pub package_id: Option<String>,
    pub texture: Option<String>,
}

static APP: OnceLock<PackagedApp> = OnceLock::new();

pub(crate) fn enabled() -> bool {
    option_env!("QUA_NATIVE_DISTRIBUTION_SHA256").is_some_and(|value| !value.is_empty())
}

pub(crate) fn config() -> Option<&'static PackagedApp> {
    APP.get()
}

/// Returns the app bytecode compiled into this executable after checking that it is the
/// one the signed launch manifest was written for.
#[cfg(feature = "hermes-aot")]
pub(crate) fn embedded_bytecode(expected_sha256: &str) -> Result<&'static [u8], String> {
    #[cfg(qua_embedded_app_bytecode)]
    {
        /// Hermes reads aligned bytecode in place instead of copying it to the heap.
        #[repr(C, align(16))]
        struct Aligned<T: ?Sized>(T);
        static BYTECODE: &Aligned<[u8]> = &Aligned(*include_bytes!(concat!(
            env!("OUT_DIR"),
            "/qua_native_app.hbc"
        )));
        let actual = env!("QUA_NATIVE_APP_BYTECODE_SHA256");
        if actual != expected_sha256 {
            return Err(format!(
                "Embedded app bytecode does not match the launch manifest (expected {expected_sha256}, embedded {actual})."
            ));
        }
        Ok(&BYTECODE.0)
    }
    #[cfg(not(qua_embedded_app_bytecode))]
    {
        let _ = expected_sha256;
        Err("This executable was built without embedded app bytecode; set QUA_NATIVE_APP_BYTECODE when compiling it.".into())
    }
}

pub(crate) fn initialize() -> Result<(), Box<dyn std::error::Error>> {
    if !enabled() {
        return Ok(());
    }
    #[cfg(all(target_os = "android", feature = "native-window"))]
    let resources = PathBuf::from("resources");
    #[cfg(not(all(target_os = "android", feature = "native-window")))]
    let resources = {
        let executable = std::env::current_exe()?;
        let parent = executable
            .parent()
            .ok_or("Executable has no parent directory")?;
        if cfg!(target_os = "macos") {
            parent.join("../Resources")
        } else if cfg!(target_os = "ios") {
            // "Resources" identifies a legacy macOS bundle to Apple's signing tools.
            parent.join("QuaContent")
        } else {
            parent.join("resources")
        }
    };
    let bytes = read_verified(
        &resources.join("native-app.json"),
        option_env!("QUA_NATIVE_DISTRIBUTION_SHA256").unwrap_or(""),
    )?;
    let mut app: PackagedApp = serde_json::from_slice(&bytes)?;
    validate_packaged_app_config(&app, cfg!(target_os = "ios"), cfg!(feature = "hermes-aot"))?;
    app.resources = resources;
    // NativeActivity can be recreated in the same signed process.
    if let Err(new) = APP.set(app) {
        if APP
            .get()
            .is_none_or(|existing| existing.resources != new.resources)
        {
            return Err("Packaged resource directory changed during application restart".into());
        }
    }
    Ok(())
}

pub(crate) fn read_verified(path: &Path, expected: &str) -> Result<Vec<u8>, std::io::Error> {
    #[cfg(all(target_os = "android", feature = "native-window"))]
    let bytes = crate::android_activity::read_asset(path)?;
    #[cfg(not(all(target_os = "android", feature = "native-window")))]
    let bytes = {
        if std::fs::metadata(path)?.len() > 1024 * 1024 * 1024 {
            return Err(std::io::Error::other("Packaged resource exceeds 1 GiB"));
        }
        std::fs::read(path)?
    };
    let digest = format!("{:x}", Sha256::digest(&bytes));
    if digest != expected {
        return Err(std::io::Error::other(format!(
            "Packaged resource integrity check failed: {}",
            path.display()
        )));
    }
    Ok(bytes)
}

pub(crate) fn validate_packaged_app_config(
    app: &PackagedApp,
    is_ios: bool,
    is_hermes_aot: bool,
) -> Result<(), String> {
    if app.bundles.is_empty() || app.bundles.len() > 128 {
        return Err("Packaged application requires 1–128 QPK bundles".into());
    }
    for bundle in &app.bundles {
        if bundle.file.contains(['/', '\\']) || !bundle.file.ends_with(".qpk") {
            return Err("Invalid packaged QPK filename".into());
        }
    }

    let delivery_mode = app
        .app_delivery
        .as_ref()
        .map(|delivery| delivery.mode.as_str());

    match delivery_mode {
        Some(HERMES_BYTECODE_DELIVERY) => {
            if !is_hermes_aot {
                return Err("Packaged Hermes bytecode requires the hermes-aot runtime".into());
            }
            if app.app_asset.is_some() {
                return Err(
                    "Packaged Hermes bytecode must not expose a plain-text appAsset".into(),
                );
            }
            let delivery = app.app_delivery.as_ref().unwrap();
            let valid_hash = delivery.sha256.as_deref().is_some_and(|hash| {
                hash.len() == 64 && hash.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
            });
            if !valid_hash {
                return Err("Invalid app bytecode SHA-256 in packaged application".into());
            }
        }
        Some("qpk-asset") | None => {
            if is_ios {
                return Err(
                    "iOS packaged distribution forbids JIT/plain-text appAsset; build with Hermes AOT"
                        .into(),
                );
            }
            if is_hermes_aot {
                return Err(
                    "Hermes AOT executable refuses plain-text appAsset delivery; expected hermes-bytecode appDelivery"
                        .into(),
                );
            }
            let Some(app_asset) = app.app_asset.as_deref() else {
                return Err(
                    "Packaged application requires appAsset or hermes-bytecode appDelivery".into(),
                );
            };
            if app_asset.contains(['\\', ':'])
                || app_asset
                    .split('/')
                    .any(|part| part.is_empty() || part == "." || part == "..")
                || ![".js", ".mjs", ".cjs"]
                    .iter()
                    .any(|extension| app_asset.ends_with(extension))
            {
                return Err("Invalid packaged app asset".into());
            }
        }
        Some(other) => {
            return Err(format!("Unsupported packaged appDelivery mode: {other}"));
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pinned_resources_reject_modified_bytes() {
        let path =
            std::env::temp_dir().join(format!("qua-distribution-integrity-{}", std::process::id()));
        std::fs::write(&path, b"original").unwrap();
        let hash = format!("{:x}", Sha256::digest(b"original"));
        assert_eq!(read_verified(&path, &hash).unwrap(), b"original");
        std::fs::write(&path, b"modified").unwrap();
        assert!(read_verified(&path, &hash).is_err());
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn validates_bytecode_delivery_and_blocks_plain_text_on_ios_or_hermes_aot() {
        let valid_aot: PackagedApp = serde_json::from_value(serde_json::json!({
            "appDelivery": {
                "mode": "hermes-bytecode",
                "sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
            },
            "bundles": [{ "file": "content-0.qpk", "sha256": "abc" }],
            "targetManifestSha256": "def"
        }))
        .unwrap();
        assert!(validate_packaged_app_config(&valid_aot, true, true).is_ok());
        assert!(validate_packaged_app_config(&valid_aot, false, true).is_ok());
        assert!(validate_packaged_app_config(&valid_aot, false, false).is_err());

        let invalid_hash: PackagedApp = serde_json::from_value(serde_json::json!({
            "appDelivery": {
                "mode": "hermes-bytecode",
                "sha256": "0123"
            },
            "bundles": [{ "file": "content-0.qpk", "sha256": "abc" }],
            "targetManifestSha256": "def"
        }))
        .unwrap();
        assert!(validate_packaged_app_config(&invalid_hash, false, true).is_err());

        let jit_app: PackagedApp = serde_json::from_value(serde_json::json!({
            "appAsset": "assets/scripts/native-app.mjs",
            "bundles": [{ "file": "content-0.qpk", "sha256": "abc" }],
            "targetManifestSha256": "def"
        }))
        .unwrap();
        assert!(validate_packaged_app_config(&jit_app, false, false).is_ok());
        assert!(
            validate_packaged_app_config(&jit_app, true, false).is_err(),
            "iOS must reject plain-text appAsset fail-closed"
        );
        assert!(
            validate_packaged_app_config(&jit_app, false, true).is_err(),
            "hermes-aot binary must reject plain-text appAsset fail-closed"
        );
    }
}
