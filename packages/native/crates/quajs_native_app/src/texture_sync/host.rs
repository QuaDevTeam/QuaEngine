use quajs_native_runtime::{NativeAssetReadRequest, NativeHostApi, NativeHostApiError};
use quajs_wgpu_renderer::resources::{NativeTextureUploadRequest, NativeTextureUploadSyncPlan};

use crate::host_assets::{
    native_asset_read_urls, resolve_native_asset_read_candidates, NativeAssetBundleCandidate,
};

use super::metadata::{ordered_package_candidates, upload_metadata_from_request};
use super::types::{
    failure, NativeTextureReleaseHostSyncFailure, NativeTextureUploadHostSyncFailure,
    NativeTextureUploadHostSyncFailureKind, NativeTextureUploadHostSyncReport,
    NativeTextureUploadSink,
};
use super::validation::validate_texture_upload_request;

pub fn sync_pending_texture_uploads_from_host<H, S>(
    host: &H,
    sink: &mut S,
    sync: &NativeTextureUploadSyncPlan,
) -> NativeTextureUploadHostSyncReport
where
    H: NativeHostApi,
    S: NativeTextureUploadSink,
{
    let mut report = NativeTextureUploadHostSyncReport {
        pending_request_count: sync.pending_requests.len(),
        already_resident_count: sync.resident_resource_ids.len(),
        orphaned_resident_count: sync.orphaned_resident_resource_ids.len(),
        ..Default::default()
    };

    sink.retain_pending_texture_uploads(
        &sync
            .pending_requests
            .iter()
            .map(|request| request.resource_id.as_str().to_string())
            .chain(
                sync.resident_resource_ids
                    .iter()
                    .map(|id| id.as_str().to_string()),
            )
            .collect(),
    );
    release_orphaned_resident_textures(sink, sync, &mut report);

    for request in &sync.pending_requests {
        if let Err(message) = validate_texture_upload_request(request) {
            report.record_failure(failure(
                NativeTextureUploadHostSyncFailureKind::InvalidRequest,
                request,
                None,
                None,
                message,
            ));
            continue;
        }

        if let Some(result) = sink.poll_texture_upload(&request.resource_id) {
            match result {
                Ok(true) => {
                    report.uploaded_count += 1;
                    report
                        .uploaded_resource_ids
                        .push(request.resource_id.clone());
                }
                Ok(false) => {}
                Err(error) => report.record_failure(failure(
                    NativeTextureUploadHostSyncFailureKind::UploadError,
                    request,
                    None,
                    None,
                    error.to_string(),
                )),
            }
            continue;
        }

        let read = match read_texture_asset_bytes(host, request, sink) {
            Ok(read) => read,
            Err(read_failure) => {
                report.record_failure(read_failure);
                continue;
            }
        };
        let metadata = upload_metadata_from_request(request, read.package_id.as_deref());

        match sink.request_texture_upload(request, read.bytes, metadata) {
            Ok(false) => {}
            Ok(true) => {
                report.uploaded_count += 1;
                report
                    .uploaded_resource_ids
                    .push(request.resource_id.clone());
            }
            Err(error) => {
                report.record_failure(failure(
                    NativeTextureUploadHostSyncFailureKind::UploadError,
                    request,
                    read.bundle_name,
                    read.package_id,
                    error.to_string(),
                ));
            }
        }
    }

    report
}

fn release_orphaned_resident_textures<S>(
    sink: &mut S,
    sync: &NativeTextureUploadSyncPlan,
    report: &mut NativeTextureUploadHostSyncReport,
) where
    S: NativeTextureUploadSink,
{
    for resource_id in &sync.orphaned_resident_resource_ids {
        match sink.retire_texture_resource(resource_id) {
            Ok(true) => {
                report.released_orphaned_count += 1;
                report
                    .released_orphaned_resource_ids
                    .push(resource_id.clone());
            }
            Ok(false) => {}
            Err(error) => {
                report.record_release_failure(NativeTextureReleaseHostSyncFailure {
                    resource_id: resource_id.clone(),
                    message: error.to_string(),
                });
            }
        }
    }
}

pub(super) struct NativeTextureAssetRead {
    pub(super) bytes: std::sync::Arc<[u8]>,
    pub(super) bundle_name: Option<String>,
    pub(super) package_id: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct NativeTextureAssetReadCandidate(NativeAssetBundleCandidate);

pub(super) fn read_texture_asset_bytes(
    host: &impl NativeHostApi,
    request: &NativeTextureUploadRequest,
    sink: &impl NativeTextureUploadSink,
) -> Result<NativeTextureAssetRead, NativeTextureUploadHostSyncFailure> {
    let candidates = read_candidates(host, request)?;
    let mut first_missing: Option<NativeTextureUploadHostSyncFailure> = None;

    for candidate in &candidates {
        for url in native_asset_read_urls(&request.asset_type, &request.asset_name) {
            let read_request = NativeAssetReadRequest {
                url,
                bundle_name: candidate.0.bundle_name.clone(),
                asset_id: Some(request.resource_id.as_str().to_string()),
            };

            let selected = host
                .read_shared_texture_bytes(&read_request, sink.texture_variant_suffixes())
                .and_then(|bytes| {
                    // Block padding can push a source that fits the adapter beyond its
                    // 2D limit. Read the same package's full-canvas image in that case.
                    if sink.texture_variant_fits(&bytes) {
                        Ok(bytes)
                    } else {
                        host.read_shared_texture_bytes(&read_request, &[])
                    }
                });
            match selected {
                Ok(bytes) => {
                    return Ok(NativeTextureAssetRead {
                        bytes,
                        bundle_name: candidate.0.bundle_name.clone(),
                        package_id: candidate.0.package_id.clone(),
                    });
                }
                Err(NativeHostApiError::AssetNotFound(_)) => {
                    first_missing.get_or_insert_with(|| {
                        failure(
                            NativeTextureUploadHostSyncFailureKind::MissingAsset,
                            request,
                            candidate.0.bundle_name.clone(),
                            candidate.0.package_id.clone(),
                            format!(
                                "Native texture asset \"{}\" was not found.",
                                request.asset_name
                            ),
                        )
                    });
                }
                Err(error) => {
                    return Err(failure(
                        NativeTextureUploadHostSyncFailureKind::HostError,
                        request,
                        candidate.0.bundle_name.clone(),
                        candidate.0.package_id.clone(),
                        error.message(),
                    ));
                }
            }
        }
    }

    Err(first_missing.unwrap_or_else(|| {
        failure(
            NativeTextureUploadHostSyncFailureKind::MissingAsset,
            request,
            None,
            None,
            format!(
                "Native texture asset \"{}\" was not found.",
                request.asset_name
            ),
        )
    }))
}

fn read_candidates(
    host: &impl NativeHostApi,
    request: &NativeTextureUploadRequest,
) -> Result<Vec<NativeTextureAssetReadCandidate>, NativeTextureUploadHostSyncFailure> {
    let package_ids = ordered_package_candidates(request);
    if package_ids.is_empty() {
        return Ok(resolve_native_asset_read_candidates(host, &[])
            .map_err(|error| {
                failure(
                    NativeTextureUploadHostSyncFailureKind::HostError,
                    request,
                    None,
                    None,
                    error.message(),
                )
            })?
            .into_iter()
            .map(NativeTextureAssetReadCandidate)
            .collect());
    }

    let candidates = resolve_native_asset_read_candidates(host, &package_ids).map_err(|error| {
        failure(
            NativeTextureUploadHostSyncFailureKind::HostError,
            request,
            None,
            None,
            error.message(),
        )
    })?;

    if candidates.is_empty() {
        return Err(failure(
            NativeTextureUploadHostSyncFailureKind::MissingAsset,
            request,
            None,
            package_ids.first().cloned(),
            format!(
                "Native texture asset \"{}\" could not be resolved because no mounted bundle matched package candidate(s): {}.",
                request.asset_name,
                package_ids.join(", ")
            ),
        ));
    }

    Ok(candidates
        .into_iter()
        .map(NativeTextureAssetReadCandidate)
        .collect())
}
