//! Services the packaged app calls to install runtime packages: signature checks, the
//! installed-package folder, downloads, and mounts the renderer can read.
use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use quajs_native_runtime::{
    hash_bytes_hex, parse_p384_verifying_key, HostServiceReply, InMemoryNativeHostApi,
    NativeHostApi, NativeMountedBundleInfo, NativeSignatureVerifyRequest,
};
use serde::Deserialize;

use super::RuntimeBundleChange;
use crate::host_assets::validate_package_relative_asset_name;
use downloads::Downloads;

mod downloads;

const MAX_PACKAGE_BYTES: u64 = 1024 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
enum Request {
    GetHostInfo,
    /// Hashes the attached bytes with SHA-256.
    HashBytes,
    SetTrustedKeys {
        keys: BTreeMap<String, String>,
    },
    /// Checks the signature of the attached bytes.
    VerifySignature {
        signature: Vec<u8>,
        key_id: Option<String>,
        algorithm: Option<String>,
    },
    /// Collects the attached bytes for the next `mountRuntimeBundle`.
    StageRuntimeAsset {
        path: String,
    },
    DiscardStagedAssets,
    MountRuntimeBundle {
        bundle: NativeMountedBundleInfo,
        texture_format: Option<String>,
    },
    UnmountRuntimeBundle {
        name: String,
    },
    ListInstalledPackages,
    ReadInstalledPackage {
        name: String,
    },
    StartDownload {
        url: String,
    },
    PollDownload {
        id: u32,
    },
    TakeDownload {
        id: u32,
        package: bool,
    },
    CancelDownload {
        id: u32,
    },
    /// Keeps the verified package with this SHA-256 for later starts.
    KeepDownload {
        hash: String,
    },
    ReadDownloadedPackage {
        url: String,
    },
    RemoveDownloadedPackage {
        url: String,
    },
}

pub(super) struct ResidentHost {
    host: InMemoryNativeHostApi,
    trusted_keys: Option<BTreeMap<String, String>>,
    base_bundles: BTreeSet<String>,
    staged: BTreeMap<String, Arc<[u8]>>,
    packages: PathBuf,
    downloads: Downloads,
    changes: Arc<Mutex<Vec<RuntimeBundleChange>>>,
}

impl ResidentHost {
    pub(super) fn new(
        base: &impl NativeHostApi,
        packages: PathBuf,
        download_origins: Vec<String>,
        changes: Arc<Mutex<Vec<RuntimeBundleChange>>>,
    ) -> Result<Self, String> {
        let bundles = base.list_mounted_bundles().map_err(|e| e.message())?;
        Ok(Self {
            host: InMemoryNativeHostApi::new(base.host_info()),
            trusted_keys: None,
            base_bundles: bundles.into_iter().map(|bundle| bundle.name).collect(),
            staged: BTreeMap::new(),
            downloads: Downloads::new(download_origins, packages.join(".downloads")),
            packages,
            changes,
        })
    }

    pub(super) fn call(
        &mut self,
        request: &str,
        bytes: Option<&[u8]>,
    ) -> Result<HostServiceReply, String> {
        let request = serde_json::from_str(request)
            .map_err(|error| format!("Invalid Native host request: {error}"))?;
        let attached = || bytes.ok_or("This Native host request needs bytes");
        match request {
            Request::GetHostInfo => json(&self.host.host_info()),
            Request::HashBytes => {
                json(&hash_bytes_hex(attached()?, "sha256").map_err(|e| e.message())?)
            }
            Request::SetTrustedKeys { keys } => self.set_trusted_keys(keys),
            Request::VerifySignature {
                signature,
                key_id,
                algorithm,
            } => json(
                &self
                    .host
                    .verify_signature(&NativeSignatureVerifyRequest {
                        bytes: attached()?.to_vec(),
                        signature,
                        key_id,
                        algorithm,
                    })
                    .map_err(|e| e.message())?,
            ),
            Request::StageRuntimeAsset { path } => {
                validate_package_relative_asset_name("runtime package", &path)?;
                self.staged.insert(path, attached()?.into());
                json(&true)
            }
            Request::DiscardStagedAssets => {
                self.staged.clear();
                json(&true)
            }
            Request::MountRuntimeBundle {
                bundle,
                texture_format,
            } => {
                // Staged assets belong to this mount only, even when it is rejected.
                let assets = std::mem::take(&mut self.staged);
                self.mount(bundle, texture_format, assets)
            }
            Request::UnmountRuntimeBundle { name } => {
                self.push(RuntimeBundleChange::Unmount(name))?;
                json(&true)
            }
            Request::ListInstalledPackages => self.list_installed_packages(),
            Request::ReadInstalledPackage { name } => self.read_installed_package(&name),
            Request::StartDownload { url } => json(&self.downloads.start(url)?),
            Request::PollDownload { id } => json(&self.downloads.poll(id)?),
            Request::TakeDownload { id, package } => self
                .downloads
                .take(id, package)
                .map(HostServiceReply::Bytes),
            Request::CancelDownload { id } => {
                self.downloads.cancel(id);
                json(&true)
            }
            Request::KeepDownload { hash } => {
                self.downloads.keep(&hash);
                json(&true)
            }
            Request::ReadDownloadedPackage { url } => match self.downloads.read(&url) {
                Some(bytes) => Ok(HostServiceReply::Bytes(bytes)),
                None => json(&()),
            },
            Request::RemoveDownloadedPackage { url } => {
                self.downloads.remove(&url);
                json(&true)
            }
        }
    }

    /// The first call decides which keys this process trusts, so code that runs later
    /// cannot add its own.
    fn set_trusted_keys(
        &mut self,
        keys: BTreeMap<String, String>,
    ) -> Result<HostServiceReply, String> {
        if let Some(existing) = &self.trusted_keys {
            return if *existing == keys {
                json(&true)
            } else {
                Err("Trusted signing keys were already set for this app".into())
            };
        }
        for (id, key) in &keys {
            parse_p384_verifying_key(key)
                .map_err(|error| format!("Trusted signing key \"{id}\": {}", error.message()))?;
        }
        for (id, key) in &keys {
            self.host.register_trusted_public_key(id, key);
        }
        self.trusted_keys = Some(keys);
        json(&true)
    }

    fn mount(
        &mut self,
        bundle: NativeMountedBundleInfo,
        texture_format: Option<String>,
        assets: BTreeMap<String, Arc<[u8]>>,
    ) -> Result<HostServiceReply, String> {
        if bundle.name.trim().is_empty()
            || bundle
                .runtime_package_id
                .as_deref()
                .is_none_or(|id| id.trim().is_empty())
        {
            return Err("A runtime package mount needs a bundle name and a package id".into());
        }
        if self.base_bundles.contains(&bundle.name) {
            return Err(format!(
                "Runtime package bundle \"{}\" would replace a bundle of the base game",
                bundle.name
            ));
        }
        let texture_suffix = match texture_format.as_deref() {
            None => None,
            Some("astc") => Some(".qua-astc"),
            Some("bc7") => Some(".qua-bc7"),
            Some(format) => return Err(format!("Unknown Native texture format \"{format}\"")),
        };
        self.push(RuntimeBundleChange::Mount {
            bundle,
            assets,
            texture_suffix,
        })?;
        json(&true)
    }

    fn push(&self, change: RuntimeBundleChange) -> Result<(), String> {
        self.changes
            .lock()
            .map_err(|_| "Runtime package mounts are unavailable after a crash")?
            .push(change);
        Ok(())
    }

    fn list_installed_packages(&self) -> Result<HostServiceReply, String> {
        let entries = match std::fs::read_dir(&self.packages) {
            Ok(entries) => entries,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                return json(&Vec::<String>::new());
            }
            Err(error) => return Err(format!("Installed packages: {error}")),
        };
        let mut names = Vec::new();
        for entry in entries {
            let entry = entry.map_err(|error| format!("Installed packages: {error}"))?;
            let is_file = entry.file_type().is_ok_and(|kind| kind.is_file());
            if let (true, Ok(name)) = (is_file, entry.file_name().into_string()) {
                if is_package_file_name(&name) {
                    names.push(name);
                }
            }
        }
        names.sort();
        json(&names)
    }

    fn read_installed_package(&self, name: &str) -> Result<HostServiceReply, String> {
        if !is_package_file_name(name) {
            return Err(format!("\"{name}\" is not an installed .qpk file name"));
        }
        let path = self.packages.join(name);
        let failed = |error| format!("Installed package \"{name}\": {error}");
        // The folder is writable by the player, so links must not reach outside it.
        let metadata = std::fs::symlink_metadata(&path).map_err(failed)?;
        if !metadata.is_file() {
            return Err(format!("Installed package \"{name}\" is not a file"));
        }
        if metadata.len() > MAX_PACKAGE_BYTES {
            return Err(format!("Installed package \"{name}\" exceeds 1 GiB"));
        }
        std::fs::read(&path)
            .map(HostServiceReply::Bytes)
            .map_err(failed)
    }
}

fn is_package_file_name(name: &str) -> bool {
    name.len() > ".qpk".len()
        && name.len() <= 255
        && name.ends_with(".qpk")
        && !name.starts_with('.')
        && !name
            .chars()
            .any(|ch| ch.is_control() || r#"/\:*?"<>|"#.contains(ch))
}

fn json(value: &impl serde::Serialize) -> Result<HostServiceReply, String> {
    serde_json::to_string(value)
        .map(HostServiceReply::Json)
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Value};

    use crate::startup::{compile_time_native_app_config, create_native_startup_host_info};

    use super::*;

    // Signature of `PAYLOAD` by the key below, made with WebCrypto.
    const PAYLOAD: &[u8] = b"runtime package manifest";
    const KEY: &str = "base64:MHYwEAYHKoZIzj0CAQYFK4EEACIDYgAEOtj3JwWi4Hw8vhEckC578C4tguA0ClIn2suzkEpqyzGFU8+mn5OnFE1Pd6GQAZnr3q4s/T0cYROESCvUAlcwG0yt0SOo/JLsg0n2Mx2/J7Hb/2z/rb4mBnGKtBlxUV4K";
    const SIGNATURE: &str = "a7d009d65f0beaa58cabeb49b83051481d884b786dace88d30f15563db9f4f5df3c887c6c2cdb01dd4d4d7dfb111ed3f42b5fd9835b2ccd43ee8ac13d484005f69ac7891195212ab742d827d4b89e37909a76810d0cd0f4d9383b63e591b68d3";

    struct Fixture {
        service: ResidentHost,
        changes: Arc<Mutex<Vec<RuntimeBundleChange>>>,
        directory: PathBuf,
    }

    impl Fixture {
        fn new(name: &str) -> Self {
            let directory = std::env::temp_dir()
                .join(format!("qua-resident-host-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&directory);
            let info = create_native_startup_host_info(compile_time_native_app_config(), None)
                .expect("host info should build");
            let base = InMemoryNativeHostApi::new(info).with_bundle_assets(
                bundle("main"),
                Vec::new(),
                None,
            );
            let changes = Arc::new(Mutex::new(Vec::new()));
            Self {
                service: ResidentHost::new(
                    &base,
                    directory.join("packages"),
                    Vec::new(),
                    changes.clone(),
                )
                .unwrap(),
                changes,
                directory,
            }
        }

        fn call(&mut self, request: Value, bytes: Option<&[u8]>) -> Result<Value, String> {
            match self.service.call(&request.to_string(), bytes)? {
                HostServiceReply::Json(text) => Ok(serde_json::from_str(&text).unwrap()),
                HostServiceReply::Bytes(bytes) => Ok(json!(bytes)),
            }
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.directory);
        }
    }

    fn bundle(name: &str) -> NativeMountedBundleInfo {
        NativeMountedBundleInfo {
            name: name.into(),
            logical_name: None,
            version: Some(1),
            hash: None,
            runtime_package_id: Some("event".into()),
        }
    }

    fn signature() -> Vec<u8> {
        (0..SIGNATURE.len())
            .step_by(2)
            .map(|at| u8::from_str_radix(&SIGNATURE[at..at + 2], 16).unwrap())
            .collect()
    }

    #[test]
    fn verifies_signatures_only_with_the_keys_registered_first() {
        let mut fixture = Fixture::new("keys");
        let verify = json!({"op": "verifySignature", "signature": signature(), "keyId": "studio"});
        assert!(fixture.call(verify.clone(), Some(PAYLOAD)).is_err());

        let broken = json!({"op": "setTrustedKeys", "keys": {"studio": "not a key"}});
        assert!(fixture.call(broken, None).is_err());
        let keys = json!({"op": "setTrustedKeys", "keys": {"studio": KEY}});
        fixture.call(keys.clone(), None).unwrap();
        // Restarting the game registers the same keys again.
        fixture.call(keys, None).unwrap();
        let other = json!({"op": "setTrustedKeys", "keys": {"studio": KEY, "extra": KEY}});
        assert!(fixture.call(other, None).is_err());

        assert_eq!(fixture.call(verify.clone(), Some(PAYLOAD)).unwrap(), true);
        assert_eq!(
            fixture.call(verify.clone(), Some(b"changed")).unwrap(),
            false
        );
        assert!(fixture.call(verify, None).is_err());
        let unknown = json!({"op": "verifySignature", "signature": signature(), "keyId": "extra"});
        assert_eq!(fixture.call(unknown, Some(PAYLOAD)).unwrap(), false);
    }

    #[test]
    fn mounts_take_the_staged_assets_and_leave_none_behind() {
        let mut fixture = Fixture::new("mounts");
        let stage = |path: &str| json!({"op": "stageRuntimeAsset", "path": path});
        for path in ["../escape.png", "/absolute.png", "assets//empty.png"] {
            assert!(fixture.call(stage(path), Some(b"x")).is_err());
        }
        fixture
            .call(stage("assets/images/a.png"), Some(b"a"))
            .unwrap();
        let mount = |name: &str| json!({"op": "mountRuntimeBundle", "bundle": bundle(name), "textureFormat": "bc7"});
        assert!(fixture.call(mount("main"), None).is_err());
        fixture.call(mount("event@1"), None).unwrap();
        fixture
            .call(stage("assets/images/b.png"), Some(b"b"))
            .unwrap();
        fixture
            .call(json!({"op": "discardStagedAssets"}), None)
            .unwrap();
        fixture
            .call(stage("assets/images/c.png"), Some(b""))
            .unwrap();
        fixture.call(mount("event@2"), None).unwrap();
        fixture
            .call(
                json!({"op": "unmountRuntimeBundle", "name": "event@1"}),
                None,
            )
            .unwrap();

        let changes = std::mem::take(&mut *fixture.changes.lock().unwrap());
        let seen: Vec<_> = changes
            .iter()
            .map(|change| match change {
                RuntimeBundleChange::Mount {
                    bundle,
                    assets,
                    texture_suffix,
                } => (
                    bundle.name.as_str(),
                    assets.keys().cloned().collect::<Vec<_>>().join(","),
                    *texture_suffix,
                ),
                RuntimeBundleChange::Unmount(name) => (name.as_str(), "unmount".into(), None),
            })
            .collect();
        assert_eq!(
            seen,
            [
                // The rejected mount of "main" had already used up the first asset.
                ("event@1", String::new(), Some(".qua-bc7")),
                ("event@2", "assets/images/c.png".into(), Some(".qua-bc7")),
                ("event@1", "unmount".into(), None),
            ]
        );
    }

    #[test]
    fn reads_only_package_files_inside_the_package_folder() {
        let mut fixture = Fixture::new("files");
        let list = json!({"op": "listInstalledPackages"});
        assert_eq!(fixture.call(list.clone(), None).unwrap(), json!([]));

        let packages = fixture.directory.join("packages");
        std::fs::create_dir_all(packages.join("folder.qpk")).unwrap();
        std::fs::write(fixture.directory.join("outside.qpk"), b"secret").unwrap();
        std::fs::write(packages.join("event.qpk"), b"QPK").unwrap();
        std::fs::write(packages.join("notes.txt"), b"x").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(
            fixture.directory.join("outside.qpk"),
            packages.join("link.qpk"),
        )
        .unwrap();
        assert_eq!(fixture.call(list, None).unwrap(), json!(["event.qpk"]));

        let read = |name: &str| json!({"op": "readInstalledPackage", "name": name});
        assert_eq!(
            fixture.call(read("event.qpk"), None).unwrap(),
            json!(b"QPK")
        );
        for name in [
            "../outside.qpk",
            "link.qpk",
            "folder.qpk",
            "notes.txt",
            "missing.qpk",
            ".qpk",
            r"..\outside.qpk",
        ] {
            assert!(fixture.call(read(name), None).is_err(), "{name}");
        }
    }

    #[test]
    fn hashes_bytes_and_rejects_unknown_requests() {
        let mut fixture = Fixture::new("misc");
        assert_eq!(
            fixture
                .call(json!({"op": "hashBytes"}), Some(b"abc"))
                .unwrap(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        let info = fixture.call(json!({"op": "getHostInfo"}), None).unwrap();
        assert_eq!(
            info["runtime"]["jsEngineVersion"],
            quajs_native_runtime::HERMES_AOT_RUNTIME_VERSION
        );
        assert!(fixture.call(json!({"op": "writeFile"}), None).is_err());
    }
}
