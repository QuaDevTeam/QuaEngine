use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};

use super::info::NativeHostInfo;

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeMountedBundleInfo {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub logical_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hash: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub runtime_package_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeAssetReadRequest {
    pub url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bundle_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asset_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeSignatureVerifyRequest {
    pub bytes: Vec<u8>,
    pub signature: Vec<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub key_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub algorithm: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeRendererIntent {
    pub r#type: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub payload_json: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NativeHostApiError {
    AssetNotFound(String),
    StorageKeyNotFound(String),
    UnsupportedOperation(String),
    InvalidRequest(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum NativeHostApiErrorCode {
    AssetNotFound,
    StorageKeyNotFound,
    UnsupportedOperation,
    InvalidRequest,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeHostApiErrorInfo {
    pub code: NativeHostApiErrorCode,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asset_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub storage_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

impl NativeHostApiError {
    pub fn code(&self) -> NativeHostApiErrorCode {
        match self {
            NativeHostApiError::AssetNotFound(_) => NativeHostApiErrorCode::AssetNotFound,
            NativeHostApiError::StorageKeyNotFound(_) => NativeHostApiErrorCode::StorageKeyNotFound,
            NativeHostApiError::UnsupportedOperation(_) => {
                NativeHostApiErrorCode::UnsupportedOperation
            }
            NativeHostApiError::InvalidRequest(_) => NativeHostApiErrorCode::InvalidRequest,
        }
    }

    pub fn message(&self) -> String {
        match self {
            NativeHostApiError::AssetNotFound(url) => {
                format!("Native asset \"{}\" was not found.", url)
            }
            NativeHostApiError::StorageKeyNotFound(key) => {
                format!("Native storage key \"{}\" was not found.", key)
            }
            NativeHostApiError::UnsupportedOperation(detail) => {
                format!("Native host operation is unsupported: {}", detail)
            }
            NativeHostApiError::InvalidRequest(detail) => {
                format!("Invalid native host request: {}", detail)
            }
        }
    }

    pub fn to_info(&self) -> NativeHostApiErrorInfo {
        NativeHostApiErrorInfo {
            code: self.code(),
            message: self.message(),
            asset_url: match self {
                NativeHostApiError::AssetNotFound(url) => Some(url.clone()),
                _ => None,
            },
            storage_key: match self {
                NativeHostApiError::StorageKeyNotFound(key) => Some(key.clone()),
                _ => None,
            },
            detail: match self {
                NativeHostApiError::UnsupportedOperation(detail)
                | NativeHostApiError::InvalidRequest(detail) => Some(detail.clone()),
                _ => None,
            },
        }
    }
}

pub type NativeHostApiResult<T> = Result<T, NativeHostApiError>;

pub trait NativeHostApi {
    fn host_info(&self) -> NativeHostInfo;
    fn read_asset_bytes(&self, request: &NativeAssetReadRequest) -> NativeHostApiResult<Vec<u8>>;
    /// Native resource preparation can inspect resident headers without copying a QPK asset.
    fn read_shared_asset_bytes(
        &self,
        request: &NativeAssetReadRequest,
    ) -> NativeHostApiResult<Arc<[u8]>> {
        self.read_asset_bytes(request).map(Arc::from)
    }
    /// Select a renderer-only representation of the resolved source within its owning QPK.
    fn read_shared_texture_bytes(
        &self,
        request: &NativeAssetReadRequest,
        _suffixes: &[&str],
    ) -> NativeHostApiResult<Arc<[u8]>> {
        self.read_shared_asset_bytes(request)
    }
    fn list_mounted_bundles(&self) -> NativeHostApiResult<Vec<NativeMountedBundleInfo>>;
    fn read_storage(&self, key: &str) -> NativeHostApiResult<Option<Vec<u8>>>;
    fn write_storage(&mut self, key: &str, value: Vec<u8>) -> NativeHostApiResult<()>;
    fn delete_storage(&mut self, key: &str) -> NativeHostApiResult<()>;
    fn list_storage_keys(&self, prefix: &str) -> NativeHostApiResult<Vec<String>>;
    fn hash_bytes(&self, bytes: &[u8], algorithm: &str) -> NativeHostApiResult<String>;
    fn verify_signature(&self, request: &NativeSignatureVerifyRequest)
        -> NativeHostApiResult<bool>;
    fn emit_renderer_intent(&mut self, event: NativeRendererIntent) -> NativeHostApiResult<()>;
    fn drain_renderer_intents(&mut self) -> NativeHostApiResult<Vec<NativeRendererIntent>>;
}

type SharedEntries = BTreeMap<String, Arc<[u8]>>;
type BundleReader = dyn Fn() -> NativeHostApiResult<Vec<(String, Vec<u8>)>> + Send + Sync;

struct DeferredBundle {
    load: Box<BundleReader>,
    entries: Mutex<Option<SharedEntries>>,
}

impl std::fmt::Debug for DeferredBundle {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("DeferredBundle")
    }
}

impl MountedAssets {
    fn lookup(&self, path: &str) -> NativeHostApiResult<Option<Arc<[u8]>>> {
        if let Some(bundle) = &self.deferred {
            let mut guard = bundle
                .entries
                .lock()
                .map_err(|_| NativeHostApiError::InvalidRequest("QPK cache lock failed".into()))?;
            if guard.is_none() {
                let loaded = (bundle.load)()?;
                *guard = Some(
                    loaded
                        .into_iter()
                        .map(|(path, bytes)| (path, Arc::from(bytes)))
                        .collect(),
                );
            }
            return Ok(guard
                .as_ref()
                .and_then(|entries| entries.get(path))
                .cloned());
        }
        Ok(self.entries.get(path).cloned())
    }
}

#[derive(Debug, Clone)]
struct MountedAssets {
    deferred: Option<Arc<DeferredBundle>>,
    entries: BTreeMap<String, Arc<[u8]>>,
    texture_suffix: Option<&'static str>,
}

#[derive(Debug, Clone)]
pub struct InMemoryNativeHostApi {
    host_info: NativeHostInfo,
    assets: BTreeMap<String, Arc<[u8]>>,
    bundle_assets: BTreeMap<String, MountedAssets>,
    asset_owners: BTreeMap<String, String>,
    mounted_bundles: Vec<NativeMountedBundleInfo>,
    runtime_bundles: BTreeSet<String>,
    storage: BTreeMap<String, Vec<u8>>,
    renderer_intents: Vec<NativeRendererIntent>,
    trusted_public_keys: BTreeMap<String, String>,
}

impl InMemoryNativeHostApi {
    pub fn new(host_info: NativeHostInfo) -> Self {
        Self {
            host_info,
            assets: BTreeMap::new(),
            bundle_assets: BTreeMap::new(),
            asset_owners: BTreeMap::new(),
            mounted_bundles: Vec::new(),
            runtime_bundles: BTreeSet::new(),
            storage: BTreeMap::new(),
            renderer_intents: Vec::new(),
            trusted_public_keys: BTreeMap::new(),
        }
    }

    /// Register an ECDSA P-384 trusted public key (SPKI PEM, JWK JSON, SPKI DER, or SEC1).
    pub fn with_trusted_public_key(
        mut self,
        key_id: impl Into<String>,
        public_key_material: impl Into<String>,
    ) -> Self {
        self.trusted_public_keys
            .insert(key_id.into(), public_key_material.into());
        self
    }

    pub fn register_trusted_public_key(
        &mut self,
        key_id: impl Into<String>,
        public_key_material: impl Into<String>,
    ) {
        self.trusted_public_keys
            .insert(key_id.into(), public_key_material.into());
    }

    pub fn remove_trusted_public_key(&mut self, key_id: &str) -> bool {
        self.trusted_public_keys.remove(key_id).is_some()
    }

    pub fn with_asset(mut self, url: impl Into<String>, bytes: impl Into<Vec<u8>>) -> Self {
        let url = url.into();
        self.asset_owners.remove(&url);
        self.assets.insert(url, Arc::from(bytes.into()));
        self
    }

    pub fn with_bundle_assets(
        mut self,
        bundle: NativeMountedBundleInfo,
        assets: Vec<(String, Vec<u8>)>,
        texture_suffix: Option<&'static str>,
    ) -> Self {
        let mut scoped = BTreeMap::new();
        for (url, bytes) in assets {
            let bytes: Arc<[u8]> = bytes.into();
            self.assets.insert(url.clone(), bytes.clone());
            self.asset_owners.insert(url.clone(), bundle.name.clone());
            scoped.insert(url, bytes);
        }
        self.bundle_assets.insert(
            bundle.name.clone(),
            MountedAssets {
                entries: scoped,
                deferred: None,
                texture_suffix,
            },
        );
        self.with_mounted_bundle(bundle)
    }

    /// Only the pinned member index is resident at launch. The application
    /// reader verifies the entire archive before publishing any of its bytes.
    pub fn with_deferred_bundle(
        mut self,
        bundle: NativeMountedBundleInfo,
        paths: &[String],
        texture_suffix: Option<&'static str>,
        load: impl Fn() -> NativeHostApiResult<Vec<(String, Vec<u8>)>> + Send + Sync + 'static,
    ) -> Self {
        for path in paths {
            self.asset_owners.insert(path.clone(), bundle.name.clone());
        }
        self.bundle_assets.insert(
            bundle.name.clone(),
            MountedAssets {
                entries: BTreeMap::new(),
                texture_suffix,
                deferred: Some(Arc::new(DeferredBundle {
                    load: Box::new(load),
                    entries: Mutex::new(None),
                })),
            },
        );
        self.with_mounted_bundle(bundle)
    }

    /// Mounts a runtime package while the app runs, replacing an earlier mount of the same name.
    /// Scoped reads see the package. Unscoped reads see it only for names the base game lacks.
    pub fn mount_runtime_bundle(
        &mut self,
        bundle: NativeMountedBundleInfo,
        assets: BTreeMap<String, Arc<[u8]>>,
        texture_suffix: Option<&'static str>,
    ) -> NativeHostApiResult<()> {
        if !self.unmount_runtime_bundle(&bundle.name)
            && self.bundle_assets.contains_key(&bundle.name)
        {
            return Err(NativeHostApiError::InvalidRequest(format!(
                "Runtime package bundle \"{}\" would replace a bundle of the base game.",
                bundle.name
            )));
        }
        for url in assets.keys() {
            if !self.assets.contains_key(url) {
                self.asset_owners
                    .entry(url.clone())
                    .or_insert_with(|| bundle.name.clone());
            }
        }
        self.bundle_assets.insert(
            bundle.name.clone(),
            MountedAssets {
                deferred: None,
                entries: assets,
                texture_suffix,
            },
        );
        self.runtime_bundles.insert(bundle.name.clone());
        self.mounted_bundles.push(bundle);
        Ok(())
    }

    /// Returns whether a runtime package was mounted under `name`. Base game bundles stay mounted.
    pub fn unmount_runtime_bundle(&mut self, name: &str) -> bool {
        if !self.runtime_bundles.remove(name) {
            return false;
        }
        self.mounted_bundles.retain(|bundle| bundle.name != name);
        let Some(removed) = self.bundle_assets.remove(name) else {
            return true;
        };
        for url in removed.entries.keys() {
            if self.asset_owners.get(url).is_none_or(|owner| owner != name) {
                continue;
            }
            let next = self.mounted_bundles.iter().find(|bundle| {
                self.runtime_bundles.contains(&bundle.name)
                    && self
                        .bundle_assets
                        .get(&bundle.name)
                        .is_some_and(|assets| assets.entries.contains_key(url))
            });
            match next {
                Some(bundle) => self.asset_owners.insert(url.clone(), bundle.name.clone()),
                None => self.asset_owners.remove(url),
            };
        }
        true
    }

    pub fn with_mounted_bundle(mut self, bundle: NativeMountedBundleInfo) -> Self {
        self.mounted_bundles.push(bundle);
        self
    }

    pub fn renderer_intents(&self) -> &[NativeRendererIntent] {
        &self.renderer_intents
    }

    /// Borrowed diagnostics: inspecting a QPK must not clone all resident asset bytes.
    pub fn inspect_assets(&self) -> impl Iterator<Item = (&str, &[u8])> {
        self.assets
            .iter()
            .map(|(key, value)| (key.as_str(), value.as_ref()))
    }

    pub fn inspect_storage(&self) -> impl Iterator<Item = (&str, &[u8])> {
        self.storage
            .iter()
            .map(|(key, value)| (key.as_str(), value.as_slice()))
    }
}

impl NativeHostApi for InMemoryNativeHostApi {
    fn host_info(&self) -> NativeHostInfo {
        self.host_info.clone()
    }

    fn read_asset_bytes(&self, request: &NativeAssetReadRequest) -> NativeHostApiResult<Vec<u8>> {
        self.read_shared_asset_bytes(request)
            .map(|bytes| bytes.to_vec())
    }

    fn read_shared_asset_bytes(
        &self,
        request: &NativeAssetReadRequest,
    ) -> NativeHostApiResult<Arc<[u8]>> {
        let owner = request
            .bundle_name
            .as_ref()
            .or_else(|| self.asset_owners.get(&request.url));
        if let Some(assets) = owner.and_then(|name| self.bundle_assets.get(name)) {
            return assets
                .lookup(&request.url)?
                .ok_or_else(|| NativeHostApiError::AssetNotFound(request.url.clone()));
        }
        self.assets
            .get(&request.url)
            .cloned()
            .ok_or_else(|| NativeHostApiError::AssetNotFound(request.url.clone()))
    }

    fn read_shared_texture_bytes(
        &self,
        request: &NativeAssetReadRequest,
        suffixes: &[&str],
    ) -> NativeHostApiResult<Arc<[u8]>> {
        let owner = request
            .bundle_name
            .as_ref()
            .or_else(|| self.asset_owners.get(&request.url));
        if let Some(assets) = owner.and_then(|name| self.bundle_assets.get(name)) {
            // Resolve the source first. A replacement without variants must use its own pixels.
            let source = assets
                .lookup(&request.url)?
                .ok_or_else(|| NativeHostApiError::AssetNotFound(request.url.clone()))?;
            if let (Some(path), Some(suffix)) = (
                request.url.strip_prefix("assets/"),
                assets
                    .texture_suffix
                    .filter(|suffix| suffixes.contains(suffix)),
            ) {
                if let Some(bytes) =
                    assets.lookup(&format!("assets/data/qua-native-textures/{path}{suffix}"))?
                {
                    return Ok(bytes.clone());
                }
            }
            return Ok(source.clone());
        }
        self.read_shared_asset_bytes(request)
    }

    fn list_mounted_bundles(&self) -> NativeHostApiResult<Vec<NativeMountedBundleInfo>> {
        Ok(self.mounted_bundles.clone())
    }

    fn read_storage(&self, key: &str) -> NativeHostApiResult<Option<Vec<u8>>> {
        Ok(self.storage.get(key).cloned())
    }

    fn write_storage(&mut self, key: &str, value: Vec<u8>) -> NativeHostApiResult<()> {
        if key.trim().is_empty() {
            return Err(NativeHostApiError::InvalidRequest(
                "Native storage key must not be empty.".to_string(),
            ));
        }
        self.storage.insert(key.to_string(), value);
        Ok(())
    }

    fn delete_storage(&mut self, key: &str) -> NativeHostApiResult<()> {
        self.storage.remove(key);
        Ok(())
    }

    fn list_storage_keys(&self, prefix: &str) -> NativeHostApiResult<Vec<String>> {
        Ok(self
            .storage
            .keys()
            .filter(|key| key.starts_with(prefix))
            .cloned()
            .collect())
    }

    fn hash_bytes(&self, bytes: &[u8], algorithm: &str) -> NativeHostApiResult<String> {
        super::crypto::hash_bytes_hex(bytes, algorithm)
    }

    fn verify_signature(
        &self,
        request: &NativeSignatureVerifyRequest,
    ) -> NativeHostApiResult<bool> {
        if self.trusted_public_keys.is_empty() {
            return Err(NativeHostApiError::UnsupportedOperation(
                "No trusted ECDSA P-384 public keys are registered on this native host."
                    .to_string(),
            ));
        }
        let key_material = if let Some(key_id) = request.key_id.as_deref() {
            match self.trusted_public_keys.get(key_id) {
                Some(material) => material,
                None => return Ok(false),
            }
        } else if let Some(material) = self.trusted_public_keys.get("default") {
            material
        } else if self.trusted_public_keys.len() == 1 {
            self.trusted_public_keys.values().next().unwrap()
        } else {
            return Ok(false);
        };
        let verifying_key = super::crypto::parse_p384_verifying_key(key_material)?;
        super::crypto::verify_p384_signature(
            &verifying_key,
            &request.bytes,
            &request.signature,
            request.algorithm.as_deref(),
        )
    }

    fn emit_renderer_intent(&mut self, event: NativeRendererIntent) -> NativeHostApiResult<()> {
        self.renderer_intents.push(event);
        Ok(())
    }

    fn drain_renderer_intents(&mut self) -> NativeHostApiResult<Vec<NativeRendererIntent>> {
        Ok(std::mem::take(&mut self.renderer_intents))
    }
}

#[cfg(test)]
mod tests;
