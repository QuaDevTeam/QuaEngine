//! Downloads for runtime packages. A finished file is kept only after the app has verified
//! its signature, and is checked against its hash whenever it is read again.
use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use quajs_native_runtime::hash_bytes_hex;
use serde::Serialize;
use sha2::{Digest, Sha256};
use ureq::http::Uri;

use super::MAX_PACKAGE_BYTES;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(30);
const RESPONSE_TIMEOUT: Duration = Duration::from_secs(60);
/// The app cancels stalled transfers much earlier. This only ends an abandoned thread.
const BODY_TIMEOUT: Duration = Duration::from_secs(6 * 60 * 60);

pub(super) struct Downloads {
    origins: Vec<String>,
    directory: PathBuf,
    transfers: BTreeMap<u32, (String, Arc<Mutex<Transfer>>)>,
    /// Finished files the app has not verified yet, by SHA-256.
    unverified: BTreeMap<String, (String, PathBuf)>,
    next_id: u32,
}

#[derive(Default)]
struct Transfer {
    received: u64,
    total: u64,
    cancelled: bool,
    outcome: Option<Result<String, String>>,
}

#[derive(Serialize)]
pub(super) struct Progress {
    loaded: u64,
    /// Zero when the server does not announce a size.
    total: u64,
    done: bool,
}

impl Downloads {
    pub(super) fn new(origins: Vec<String>, directory: PathBuf) -> Self {
        for path in files(&directory).filter(|path| path.extension().is_some_and(|e| e == "part")) {
            let _ = fs::remove_file(path);
        }
        Self {
            origins,
            directory,
            transfers: BTreeMap::new(),
            unverified: BTreeMap::new(),
            next_id: 0,
        }
    }

    pub(super) fn start(&mut self, url: String) -> Result<u32, String> {
        let origin = origin(&url)?;
        if !self.origins.contains(&origin) {
            return Err(format!(
                "Downloads from {origin} are not allowed. Add it to targets.native.distribution.downloadOrigins."
            ));
        }
        fs::create_dir_all(&self.directory).map_err(|error| format!("Download folder: {error}"))?;
        self.next_id += 1;
        let id = self.next_id;
        let path = self.part_path(id);
        let transfer = Arc::new(Mutex::new(Transfer::default()));
        let (shared, request) = (transfer.clone(), url.clone());
        std::thread::Builder::new()
            .name("quaengine-download".into())
            .spawn(move || {
                let outcome = fetch(&request, &path, &shared);
                let mut transfer = lock(&shared);
                if outcome.is_err() || transfer.cancelled {
                    let _ = fs::remove_file(&path);
                }
                transfer.outcome = Some(outcome);
            })
            .map_err(|error| format!("Download thread: {error}"))?;
        self.transfers.insert(id, (url, transfer));
        Ok(id)
    }

    /// Reports a failed transfer as an error and forgets it.
    pub(super) fn poll(&mut self, id: u32) -> Result<Progress, String> {
        let (_, transfer) = self.transfers.get(&id).ok_or("Unknown download")?;
        let transfer = lock(transfer);
        let progress = Progress {
            loaded: transfer.received,
            total: transfer.total,
            done: transfer.outcome.is_some(),
        };
        let failure = match &transfer.outcome {
            Some(Err(error)) => Some(error.clone()),
            _ => None,
        };
        drop(transfer);
        match failure {
            None => Ok(progress),
            Some(error) => {
                self.transfers.remove(&id);
                Err(error)
            }
        }
    }

    /// Returns a finished download. `package` holds on to the file until `keep`.
    pub(super) fn take(&mut self, id: u32, package: bool) -> Result<Vec<u8>, String> {
        let (_, transfer) = self.transfers.get(&id).ok_or("Unknown download")?;
        let hash = match &lock(transfer).outcome {
            Some(Ok(hash)) => hash.clone(),
            _ => return Err("The download is not finished".into()),
        };
        let (url, _) = self.transfers.remove(&id).ok_or("Unknown download")?;
        let path = self.part_path(id);
        let bytes = fs::read(&path).map_err(|error| format!("Downloaded file: {error}"));
        if package && bytes.is_ok() {
            if let Some((_, old)) = self.unverified.insert(hash, (url_key(&url), path)) {
                let _ = fs::remove_file(old);
            }
        } else {
            let _ = fs::remove_file(path);
        }
        bytes
    }

    pub(super) fn cancel(&mut self, id: u32) {
        if let Some((_, transfer)) = self.transfers.remove(&id) {
            let mut transfer = lock(&transfer);
            transfer.cancelled = true;
            if transfer.outcome.is_some() {
                let _ = fs::remove_file(self.part_path(id));
            }
        }
    }

    /// Keeps a verified package for later starts, in place of what its URL returned before.
    /// The package is already loaded, so a full disk must not stop the game.
    pub(super) fn keep(&mut self, hash: &str) {
        let Some((key, path)) = self.unverified.remove(hash) else {
            return;
        };
        let kept = self.directory.join(format!("{key}-{hash}.qpk"));
        if let Err(error) = fs::rename(&path, &kept) {
            log::warn!("Keeping a downloaded package failed: {error}");
            let _ = fs::remove_file(path);
            return;
        }
        for old in self.kept(&key).filter(|path| *path != kept) {
            let _ = fs::remove_file(old);
        }
    }

    pub(super) fn read(&self, url: &str) -> Option<Vec<u8>> {
        for path in self.kept(&url_key(url)) {
            let expected = path.file_stem()?.to_str()?.rsplit('-').next()?.to_string();
            let small = fs::symlink_metadata(&path)
                .is_ok_and(|file| file.is_file() && file.len() <= MAX_PACKAGE_BYTES);
            if let Some(bytes) = small.then(|| fs::read(&path).ok()).flatten() {
                if hash_bytes_hex(&bytes, "sha256").is_ok_and(|hash| hash == expected) {
                    return Some(bytes);
                }
            }
            let _ = fs::remove_file(path);
        }
        None
    }

    pub(super) fn remove(&self, url: &str) {
        for path in self.kept(&url_key(url)) {
            let _ = fs::remove_file(path);
        }
    }

    fn kept(&self, key: &str) -> impl Iterator<Item = PathBuf> {
        let prefix = format!("{key}-");
        files(&self.directory).filter(move |path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.starts_with(&prefix) && name.ends_with(".qpk"))
        })
    }

    fn part_path(&self, id: u32) -> PathBuf {
        self.directory
            .join(format!("{}-{id}.part", std::process::id()))
    }
}

impl Drop for Downloads {
    fn drop(&mut self) {
        for (_, transfer) in self.transfers.values() {
            lock(transfer).cancelled = true;
        }
    }
}

/// Streams the response to `path` and returns its SHA-256.
fn fetch(url: &str, path: &Path, transfer: &Mutex<Transfer>) -> Result<String, String> {
    let secure = url.starts_with("https:");
    let agent = ureq::Agent::new_with_config(
        ureq::Agent::config_builder()
            .https_only(secure)
            // An allowed server may hand over to its CDN, but never to plain HTTP.
            .max_redirects(if secure { 5 } else { 0 })
            .timeout_connect(Some(CONNECT_TIMEOUT))
            .timeout_recv_response(Some(RESPONSE_TIMEOUT))
            .timeout_recv_body(Some(BODY_TIMEOUT))
            .user_agent(concat!("QuaEngine/", env!("CARGO_PKG_VERSION")))
            .build(),
    );
    let failed = |error: String| format!("Downloading {url} failed: {error}");
    let mut response = agent.get(url).call().map_err(|e| failed(e.to_string()))?;
    if !response.status().is_success() {
        return Err(failed(format!("HTTP status {}", response.status())));
    }
    let total = response.body().content_length().unwrap_or(0);
    let too_large = || failed("the file exceeds 1 GiB".into());
    if total > MAX_PACKAGE_BYTES {
        return Err(too_large());
    }
    lock(transfer).total = total;
    let mut file = File::create(path).map_err(|e| failed(e.to_string()))?;
    let mut reader = response.body_mut().as_reader();
    let mut buffer = vec![0; 64 * 1024];
    let mut digest = Sha256::new();
    let mut received = 0;
    loop {
        let count = reader
            .read(&mut buffer)
            .map_err(|e| failed(e.to_string()))?;
        if count == 0 {
            break;
        }
        received += count as u64;
        if received > MAX_PACKAGE_BYTES {
            return Err(too_large());
        }
        file.write_all(&buffer[..count])
            .map_err(|e| failed(e.to_string()))?;
        digest.update(&buffer[..count]);
        let mut transfer = lock(transfer);
        if transfer.cancelled {
            return Err("The download was cancelled".into());
        }
        transfer.received = received;
    }
    file.sync_all().map_err(|e| failed(e.to_string()))?;
    Ok(format!("{:x}", digest.finalize()))
}

/// `https://host[:port]`. Plain HTTP is accepted from this device only, for development.
fn origin(url: &str) -> Result<String, String> {
    let invalid = || format!("\"{url}\" is not an HTTPS address");
    let uri: Uri = url.parse().map_err(|_| invalid())?;
    let host = uri.host().ok_or_else(invalid)?.to_ascii_lowercase();
    if uri
        .authority()
        .is_none_or(|part| part.as_str().contains('@'))
    {
        return Err(invalid());
    }
    let (scheme, default_port) = match uri.scheme_str() {
        Some("https") => ("https", 443),
        Some("http") if ["localhost", "127.0.0.1", "[::1]"].contains(&host.as_str()) => {
            ("http", 80)
        }
        _ => return Err(invalid()),
    };
    Ok(match uri.port_u16().filter(|port| *port != default_port) {
        Some(port) => format!("{scheme}://{host}:{port}"),
        None => format!("{scheme}://{host}"),
    })
}

fn url_key(url: &str) -> String {
    format!("{:x}", Sha256::digest(url))
}

fn files(directory: &Path) -> impl Iterator<Item = PathBuf> {
    fs::read_dir(directory)
        .into_iter()
        .flatten()
        .filter_map(|entry| entry.ok().map(|entry| entry.path()))
}

fn lock(transfer: &Mutex<Transfer>) -> MutexGuard<'_, Transfer> {
    transfer.lock().unwrap_or_else(PoisonError::into_inner)
}

#[cfg(test)]
mod tests;
