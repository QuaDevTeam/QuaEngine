use std::collections::VecDeque;
use std::sync::{Arc, Mutex, OnceLock};

use quajs_native_runtime::{NativeAssetReadRequest, NativeHostApi, NativeHostApiError};
use quajs_wgpu_renderer::audio::{
    AudioBackendAssetLoad, AudioBackendCommandKind, AudioBackendCommandPlan, AudioBackendTrackState,
};

use crate::host_assets::{
    native_asset_read_urls, ordered_package_candidates, resolve_native_asset_read_candidates,
    NativeAssetBundleCandidate,
};

use super::types::{
    failure_from_command, failure_from_track, metadata_from_track, NativeAudioAssetHostSyncFailure,
    NativeAudioAssetHostSyncFailureKind, NativeAudioAssetHostSyncLoad,
    NativeAudioAssetHostSyncReport,
};
use super::validation::validate_audio_load_command;

pub fn sync_audio_assets_from_host(
    host: &impl NativeHostApi,
    plan: &AudioBackendCommandPlan,
) -> NativeAudioAssetHostSyncReport {
    let mut report = NativeAudioAssetHostSyncReport {
        command_count: plan.commands.len(),
        ..Default::default()
    };

    for command in &plan.commands {
        if !matches!(command.kind, AudioBackendCommandKind::LoadAsset) {
            report.ignored_command_count += 1;
            continue;
        }
        report.load_asset_command_count += 1;

        let track = match validate_audio_load_command(command) {
            Ok(track) => track,
            Err(message) => {
                report.record_failure(failure_from_command(command, message));
                continue;
            }
        };

        match read_audio_asset_bytes(host, track) {
            Ok(read) => {
                report.record_loaded(NativeAudioAssetHostSyncLoad {
                    backend_load: AudioBackendAssetLoad {
                        track_id: track.id.clone(),
                        resource_id: track.media_resource_id.clone(),
                        asset_type: track.asset_type.clone(),
                        asset_name: track.asset_name.clone(),
                        package_id: read.package_id.clone(),
                        bytes: read.bytes,
                    },
                    bundle_name: read.bundle_name.clone(),
                    metadata: metadata_from_track(track, read.package_id.as_deref()),
                });
            }
            Err(failure) => report.record_failure(failure),
        }
    }

    report
}

struct NativeAudioAssetRead {
    bytes: Vec<u8>,
    bundle_name: Option<String>,
    package_id: Option<String>,
}

fn read_audio_asset_bytes(
    host: &impl NativeHostApi,
    track: &AudioBackendTrackState,
) -> Result<NativeAudioAssetRead, NativeAudioAssetHostSyncFailure> {
    let candidates = read_candidates(host, track)?;
    let mut last_missing: Option<NativeAudioAssetHostSyncFailure> = None;

    for url in native_asset_read_urls(&track.asset_type, &track.asset_name) {
        for candidate in &candidates {
            let read_request = NativeAssetReadRequest {
                url: url.clone(),
                bundle_name: candidate.bundle_name.clone(),
                asset_id: Some(track.media_resource_id.as_str().to_string()),
            };

            match host.read_asset_bytes(&read_request) {
                Ok(bytes) => {
                    let resolved = if quaaudio::is_qaar(&bytes) {
                        resolve_qaar_from_host(host, track, candidate, &bytes)?
                    } else {
                        bytes
                    };
                    return Ok(NativeAudioAssetRead {
                        bytes: resolved,
                        bundle_name: candidate.bundle_name.clone(),
                        package_id: candidate.package_id.clone(),
                    });
                }
                Err(NativeHostApiError::AssetNotFound(_)) => {
                    last_missing = Some(failure_from_track(
                        NativeAudioAssetHostSyncFailureKind::MissingAsset,
                        track,
                        candidate.bundle_name.clone(),
                        candidate.package_id.clone(),
                        format!("Native audio asset \"{}\" was not found.", track.asset_name),
                    ));
                }
                Err(error) => {
                    return Err(failure_from_track(
                        NativeAudioAssetHostSyncFailureKind::HostError,
                        track,
                        candidate.bundle_name.clone(),
                        candidate.package_id.clone(),
                        error.message(),
                    ));
                }
            }
        }
    }

    Err(last_missing.unwrap_or_else(|| {
        failure_from_track(
            NativeAudioAssetHostSyncFailureKind::MissingAsset,
            track,
            None,
            None,
            format!("Native audio asset \"{}\" was not found.", track.asset_name),
        )
    }))
}

fn read_candidates(
    host: &impl NativeHostApi,
    track: &AudioBackendTrackState,
) -> Result<Vec<NativeAssetBundleCandidate>, NativeAudioAssetHostSyncFailure> {
    let package_ids = ordered_package_candidates(track.package_candidates.iter());
    let candidates = resolve_native_asset_read_candidates(host, &package_ids).map_err(|error| {
        failure_from_track(
            NativeAudioAssetHostSyncFailureKind::HostError,
            track,
            None,
            None,
            error.message(),
        )
    })?;

    if !package_ids.is_empty() && candidates.is_empty() {
        return Err(failure_from_track(
            NativeAudioAssetHostSyncFailureKind::MissingAsset,
            track,
            None,
            package_ids.first().cloned(),
            format!(
                "Native audio asset \"{}\" could not be resolved because no mounted bundle matched package candidate(s): {}.",
                track.asset_name,
                package_ids.join(", ")
            ),
        ));
    }

    Ok(candidates)
}

const MAX_CACHED_SOLID_BANKS: usize = 4;

#[derive(Clone, Debug, PartialEq, Eq)]
struct CachedBankKey {
    bundle_name: Option<String>,
    version: Option<u32>,
    hash: Option<String>,
    bank_rel: String,
}

fn solid_bank_cache() -> &'static Mutex<VecDeque<(CachedBankKey, Arc<quaaudio::SolidBankArchive>)>>
{
    static CACHE: OnceLock<Mutex<VecDeque<(CachedBankKey, Arc<quaaudio::SolidBankArchive>)>>> =
        OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(VecDeque::with_capacity(MAX_CACHED_SOLID_BANKS)))
}

fn read_solid_bank_shared_bytes(
    host: &impl NativeHostApi,
    track: &AudioBackendTrackState,
    candidate: &NativeAssetBundleCandidate,
    bank_path: &str,
    bank_rel: &str,
) -> Result<Arc<[u8]>, NativeAudioAssetHostSyncFailure> {
    for bank_url in native_asset_read_urls("data", bank_rel) {
        match host.read_shared_asset_bytes(&NativeAssetReadRequest {
            url: bank_url,
            bundle_name: candidate.bundle_name.clone(),
            asset_id: None,
        }) {
            Ok(bytes) => return Ok(bytes),
            Err(NativeHostApiError::AssetNotFound(_)) => continue,
            Err(error) => {
                return Err(failure_from_track(
                    NativeAudioAssetHostSyncFailureKind::HostError,
                    track,
                    candidate.bundle_name.clone(),
                    candidate.package_id.clone(),
                    error.message(),
                ));
            }
        }
    }
    Err(failure_from_track(
        NativeAudioAssetHostSyncFailureKind::MissingAsset,
        track,
        candidate.bundle_name.clone(),
        candidate.package_id.clone(),
        format!(
            "QuaAudio solid bank \"{}\" referenced by \"{}\" was not found.",
            bank_path, track.asset_name
        ),
    ))
}

fn resolve_mounted_bundle_identity(
    host: &impl NativeHostApi,
    candidate: &NativeAssetBundleCandidate,
) -> Option<(Option<u32>, Option<String>)> {
    let bundles = host.list_mounted_bundles().ok()?;
    let matched = match candidate.bundle_name.as_deref() {
        Some(name) => bundles.iter().find(|bundle| bundle.name == name),
        None if bundles.len() == 1 => bundles.first(),
        None => None,
    }?;
    if matched.version.is_none() && matched.hash.is_none() {
        return None;
    }
    Some((matched.version, matched.hash.clone()))
}

fn open_cached_solid_bank(
    host: &impl NativeHostApi,
    track: &AudioBackendTrackState,
    candidate: &NativeAssetBundleCandidate,
    bank_path: &str,
    bank_rel: &str,
) -> Result<Arc<quaaudio::SolidBankArchive>, NativeAudioAssetHostSyncFailure> {
    let cache_key =
        resolve_mounted_bundle_identity(host, candidate).map(|(version, hash)| CachedBankKey {
            bundle_name: candidate.bundle_name.clone(),
            version,
            hash,
            bank_rel: bank_rel.to_string(),
        });

    if let Some(ref key) = cache_key {
        let mut cache = solid_bank_cache().lock().unwrap_or_else(|e| e.into_inner());
        if let Some(pos) = cache.iter().position(|(cached_key, _)| cached_key == key) {
            if let Some(entry) = cache.remove(pos) {
                let archive = entry.1.clone();
                cache.push_front(entry);
                return Ok(archive);
            }
        }
    }

    let bank_bytes = read_solid_bank_shared_bytes(host, track, candidate, bank_path, bank_rel)?;
    let archive = Arc::new(
        quaaudio::SolidBankArchive::open(bank_bytes).map_err(|error| {
            failure_from_track(
                NativeAudioAssetHostSyncFailureKind::HostError,
                track,
                candidate.bundle_name.clone(),
                candidate.package_id.clone(),
                format!(
                    "Failed opening QuaAudio solid bank \"{}\": {error}",
                    bank_path
                ),
            )
        })?,
    );

    if let Some(key) = cache_key {
        let mut cache = solid_bank_cache().lock().unwrap_or_else(|e| e.into_inner());
        if let Some(pos) = cache.iter().position(|(cached_key, _)| cached_key == &key) {
            cache.remove(pos);
        } else if cache.len() >= MAX_CACHED_SOLID_BANKS {
            cache.pop_back();
        }
        cache.push_front((key, archive.clone()));
    }

    Ok(archive)
}

fn resolve_qaar_from_host(
    host: &impl NativeHostApi,
    track: &AudioBackendTrackState,
    candidate: &NativeAssetBundleCandidate,
    qaar_bytes: &[u8],
) -> Result<Vec<u8>, NativeAudioAssetHostSyncFailure> {
    let ptr = quaaudio::QaarPointer::decode(qaar_bytes).map_err(|error| {
        failure_from_track(
            NativeAudioAssetHostSyncFailureKind::HostError,
            track,
            candidate.bundle_name.clone(),
            candidate.package_id.clone(),
            format!(
                "Invalid QuaAudio QAAR pointer for \"{}\": {error}",
                track.asset_name
            ),
        )
    })?;
    let bank_rel = ptr
        .bank_path
        .strip_prefix("data/")
        .unwrap_or(&ptr.bank_path);
    let archive = open_cached_solid_bank(host, track, candidate, &ptr.bank_path, bank_rel)?;
    let decoded = archive.decode_track(&ptr.track_key).map_err(|error| {
        failure_from_track(
            NativeAudioAssetHostSyncFailureKind::HostError,
            track,
            candidate.bundle_name.clone(),
            candidate.package_id.clone(),
            format!(
                "Failed decoding QuaAudio bank track \"{}\": {error}",
                ptr.track_key
            ),
        )
    })?;

    // Pack decoded f32 PCM into a lightweight internal `QAAP` envelope for Rodio playback
    let mut out = Vec::with_capacity(16 + decoded.pcm_f32.len() * 4);
    out.extend_from_slice(b"QAAP");
    out.extend_from_slice(&decoded.sample_rate.to_le_bytes());
    out.extend_from_slice(&(decoded.channels as u32).to_le_bytes());
    out.extend_from_slice(&(decoded.pcm_f32.len() as u32).to_le_bytes());
    for &sample in &decoded.pcm_f32 {
        out.extend_from_slice(&sample.to_le_bytes());
    }
    Ok(out)
}
