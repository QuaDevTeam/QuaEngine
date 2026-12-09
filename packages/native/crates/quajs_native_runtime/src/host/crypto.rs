//! Native cryptographic verification primitives for QuaEngine QPK runtime packages.
//!
//! Global standard algorithm: ECDSA over NIST P-384 (`secp384r1`) with SHA-384 (`ecdsa-p384-sha384`).
//! Signatures use raw 96-byte IEEE P1363 `(r || s)` encoding (with DER fallback for tooling interop).

use p384::ecdsa::{signature::Verifier, Signature, VerifyingKey};
use p384::pkcs8::DecodePublicKey;
use sha2::{Digest, Sha256, Sha384};

use super::api::{NativeHostApiError, NativeHostApiResult};

/// Canonical QuaEngine runtime package signature algorithm.
pub const QUA_RUNTIME_SIGNATURE_ALGORITHM: &str = "ecdsa-p384-sha384";

/// Fixed length of a raw IEEE P1363 ECDSA P-384 signature (`r || s`, 48 + 48 bytes).
pub const QUA_RUNTIME_SIGNATURE_RAW_BYTES: usize = 96;

/// Compute lowercase hex digest using SHA-256 or SHA-384.
pub fn hash_bytes_hex(bytes: &[u8], algorithm: &str) -> NativeHostApiResult<String> {
    let normalized = algorithm.trim().to_ascii_lowercase();
    match normalized.as_str() {
        "sha256" | "sha-256" => {
            let digest = Sha256::digest(bytes);
            Ok(bytes_to_lower_hex(&digest))
        }
        "sha384" | "sha-384" => {
            let digest = Sha384::digest(bytes);
            Ok(bytes_to_lower_hex(&digest))
        }
        _ => Err(NativeHostApiError::UnsupportedOperation(format!(
            "Native host hash algorithm \"{}\" is unsupported (supported: sha256, sha384).",
            algorithm
        ))),
    }
}

/// Parse an ECDSA P-384 public key from:
/// - SPKI PEM (`-----BEGIN PUBLIC KEY----- ...`)
/// - JWK JSON (`{"kty":"EC","crv":"P-384","x":"...","y":"..."}`)
/// - `base64:<...>` or `base64url:<...>` wrapping SPKI DER or 97-byte uncompressed SEC1 point
/// - Raw hex wrapping SPKI DER or 97-byte SEC1 point
pub fn parse_p384_verifying_key(key_material: &str) -> NativeHostApiResult<VerifyingKey> {
    let trimmed = key_material.trim();
    if trimmed.is_empty() {
        return Err(NativeHostApiError::InvalidRequest(
            "Trusted P-384 public key material must not be empty.".to_string(),
        ));
    }

    if trimmed.starts_with("-----BEGIN") {
        return VerifyingKey::from_public_key_pem(trimmed).map_err(|error| {
            NativeHostApiError::InvalidRequest(format!(
                "Invalid ECDSA P-384 SPKI PEM public key: {error}"
            ))
        });
    }

    if trimmed.starts_with('{') {
        let jwk: serde_json::Value = serde_json::from_str(trimmed).map_err(|error| {
            NativeHostApiError::InvalidRequest(format!("Invalid P-384 JWK JSON: {error}"))
        })?;
        let kty = jwk.get("kty").and_then(|value| value.as_str());
        let crv = jwk.get("crv").and_then(|value| value.as_str());
        if kty != Some("EC") || crv != Some("P-384") {
            return Err(NativeHostApiError::InvalidRequest(format!(
                "Unsupported JWK key parameters (expected kty=EC, crv=P-384, got kty={kty:?}, crv={crv:?})."
            )));
        }
        let x_str = jwk
            .get("x")
            .and_then(|value| value.as_str())
            .ok_or_else(|| {
                NativeHostApiError::InvalidRequest(
                    "P-384 JWK is missing coordinate \"x\".".to_string(),
                )
            })?;
        let y_str = jwk
            .get("y")
            .and_then(|value| value.as_str())
            .ok_or_else(|| {
                NativeHostApiError::InvalidRequest(
                    "P-384 JWK is missing coordinate \"y\".".to_string(),
                )
            })?;
        let x = decode_base64_or_url(x_str)?;
        let y = decode_base64_or_url(y_str)?;
        if x.len() != 48 || y.len() != 48 {
            return Err(NativeHostApiError::InvalidRequest(format!(
                "P-384 JWK coordinates must each be 48 bytes (got x={}, y={}).",
                x.len(),
                y.len()
            )));
        }
        let mut sec1 = Vec::with_capacity(97);
        sec1.push(0x04);
        sec1.extend_from_slice(&x);
        sec1.extend_from_slice(&y);
        return VerifyingKey::from_sec1_bytes(&sec1).map_err(|error| {
            NativeHostApiError::InvalidRequest(format!(
                "Invalid P-384 SEC1 point from JWK: {error}"
            ))
        });
    }

    let raw_bytes = if let Some(b64) = trimmed.strip_prefix("base64:") {
        decode_base64_or_url(b64)?
    } else if let Some(b64u) = trimmed.strip_prefix("base64url:") {
        decode_base64_or_url(b64u)?
    } else if trimmed.len() % 2 == 0 && trimmed.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        decode_hex(trimmed)?
    } else {
        decode_base64_or_url(trimmed)?
    };

    if raw_bytes.len() == 97 || raw_bytes.len() == 49 {
        if let Ok(key) = VerifyingKey::from_sec1_bytes(&raw_bytes) {
            return Ok(key);
        }
    }

    VerifyingKey::from_public_key_der(&raw_bytes).map_err(|error| {
        NativeHostApiError::InvalidRequest(format!(
            "Invalid ECDSA P-384 SPKI DER or SEC1 public key: {error}"
        ))
    })
}

/// Verify an ECDSA P-384 + SHA-384 signature over `payload`.
///
/// Rejects any non-`ecdsa-p384-sha384` algorithm (including legacy `ecdsa-p256-sha256` and `ed25519`).
pub fn verify_p384_signature(
    verifying_key: &VerifyingKey,
    payload: &[u8],
    signature_bytes: &[u8],
    algorithm: Option<&str>,
) -> NativeHostApiResult<bool> {
    if let Some(alg) = algorithm {
        if alg.trim() != QUA_RUNTIME_SIGNATURE_ALGORITHM {
            return Err(NativeHostApiError::InvalidRequest(format!(
                "Unsupported runtime package signature algorithm \"{}\"; QuaEngine requires \"{}\".",
                alg, QUA_RUNTIME_SIGNATURE_ALGORITHM
            )));
        }
    }

    let signature = if signature_bytes.len() == QUA_RUNTIME_SIGNATURE_RAW_BYTES {
        match Signature::from_slice(signature_bytes) {
            Ok(sig) => sig,
            Err(_) => return Ok(false),
        }
    } else {
        match Signature::from_der(signature_bytes) {
            Ok(sig) => sig,
            Err(_) => return Ok(false),
        }
    };

    Ok(verifying_key.verify(payload, &signature).is_ok())
}

fn bytes_to_lower_hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut output = String::with_capacity(bytes.len() * 2);
    for &byte in bytes {
        output.push(HEX[(byte >> 4) as usize] as char);
        output.push(HEX[(byte & 0x0f) as usize] as char);
    }
    output
}

fn decode_hex(input: &str) -> NativeHostApiResult<Vec<u8>> {
    if input.len() % 2 != 0 {
        return Err(NativeHostApiError::InvalidRequest(
            "Invalid hex string length.".to_string(),
        ));
    }
    let mut out = Vec::with_capacity(input.len() / 2);
    let bytes = input.as_bytes();
    let mut index = 0;
    while index < bytes.len() {
        let hi = hex_nibble(bytes[index])?;
        let lo = hex_nibble(bytes[index + 1])?;
        out.push((hi << 4) | lo);
        index += 2;
    }
    Ok(out)
}

fn hex_nibble(byte: u8) -> NativeHostApiResult<u8> {
    match byte {
        b'0'..=b'9' => Ok(byte - b'0'),
        b'a'..=b'f' => Ok(byte - b'a' + 10),
        b'A'..=b'F' => Ok(byte - b'A' + 10),
        _ => Err(NativeHostApiError::InvalidRequest(
            "Invalid hex character.".to_string(),
        )),
    }
}

fn decode_base64_or_url(input: &str) -> NativeHostApiResult<Vec<u8>> {
    let cleaned: Vec<u8> = input
        .bytes()
        .filter(|byte| !byte.is_ascii_whitespace())
        .collect();
    if cleaned.is_empty() {
        return Ok(Vec::new());
    }
    let mut output = Vec::with_capacity((cleaned.len() * 3) / 4);
    let mut buffer: u32 = 0;
    let mut bits: u32 = 0;
    for byte in cleaned {
        if byte == b'=' {
            break;
        }
        let value = match byte {
            b'A'..=b'Z' => byte - b'A',
            b'a'..=b'z' => byte - b'a' + 26,
            b'0'..=b'9' => byte - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            _ => {
                return Err(NativeHostApiError::InvalidRequest(
                    "Invalid base64/base64url character.".to_string(),
                ))
            }
        };
        buffer = (buffer << 6) | u32::from(value);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            output.push(((buffer >> bits) & 0xff) as u8);
        }
    }
    Ok(output)
}
