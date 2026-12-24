import type { AssetType, BundleManifest, RuntimePackageManifest, StoredBundle } from './types'
import { utf8ToBytes } from './encoding'

export const QUA_RUNTIME_SIGNATURE_ALGORITHM = 'ecdsa-p384-sha384' as const
export const QUA_RUNTIME_SIGNATURE_SCHEMA = 'quajs.runtime-package-signature.v2' as const
/** Raw IEEE P1363 signature length for ECDSA P-384 (48-byte r || 48-byte s). */
export const QUA_RUNTIME_SIGNATURE_RAW_BYTES = 96 as const

export interface RuntimePackageSignaturePayload {
  schema: typeof QUA_RUNTIME_SIGNATURE_SCHEMA
  bundle: Omit<BundleManifest, 'runtimePackage'>
  runtimePackage: RuntimePackageManifest
}

export interface AdditiveAssetCollision {
  type: AssetType
  name: string
  path: string
  existingBundleName: string
  existingPackageId?: string
}

const BASE64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
const BASE64URL_DECODE_TABLE = new Int16Array(128).fill(-1)
for (let i = 0; i < BASE64URL_ALPHABET.length; i++) {
  BASE64URL_DECODE_TABLE[BASE64URL_ALPHABET.charCodeAt(i)] = i
}
BASE64URL_DECODE_TABLE['+'.charCodeAt(0)] = 62
BASE64URL_DECODE_TABLE['/'.charCodeAt(0)] = 63

const RUNTIME_SURFACE_SEGMENT = /^[\w.-]+$/

/**
 * Validate canonical dynamic UI surface keys.
 * Uses slash format `runtime/<packageId>/<surfaceId>` with NO colons so keys
 * pass Rust wgpu `validate_asset_reference` / `has_uri_scheme` checks.
 */
export function isValidRuntimeSurfaceKey(key: string): boolean {
  if (!key || key.includes(':') || key.includes('?') || key.includes('#') || key.includes('\\')) {
    return false
  }
  const segments = key.split('/')
  if (segments.length < 3 || segments[0] !== 'runtime') {
    return false
  }
  return segments.every(segment =>
    segment.length > 0
    && segment !== '.'
    && segment !== '..'
    && RUNTIME_SURFACE_SEGMENT.test(segment),
  )
}

export function createRuntimeSurfaceKey(packageId: string, surfaceId: string): string {
  const key = `runtime/${packageId}/${surfaceId}`
  if (!isValidRuntimeSurfaceKey(key)) {
    throw new Error(`Invalid runtime surface key "${key}". Use safe slash-separated segments without colons or path traversal.`)
  }
  return key
}

export function hasExecutableRuntimeEntrypoints(runtimePackage: RuntimePackageManifest): boolean {
  return Boolean(
    runtimePackage.scripts?.length
    || runtimePackage.scenes?.length
    || runtimePackage.plugins?.length
    || runtimePackage.storeMigrations?.length
    || runtimePackage.uiSurfaces?.length,
  )
}

export function createRuntimePackageSignaturePayload(manifest: BundleManifest): RuntimePackageSignaturePayload {
  if (!manifest.runtimePackage) {
    throw new Error('Bundle manifest does not contain runtimePackage metadata.')
  }
  const { runtimePackage, ...bundle } = manifest
  return {
    schema: QUA_RUNTIME_SIGNATURE_SCHEMA,
    bundle,
    runtimePackage: stripRuntimePackageSignature(runtimePackage),
  }
}

export function createRuntimePackageSignatureBytes(manifest: BundleManifest): Uint8Array {
  return utf8ToBytes(canonicalJson(createRuntimePackageSignaturePayload(manifest)))
}

export function stripRuntimePackageSignature(runtimePackage: RuntimePackageManifest): RuntimePackageManifest {
  const { signature: _signature, ...rest } = runtimePackage
  return JSON.parse(canonicalJson(rest)) as RuntimePackageManifest
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortCanonical(value))
}

function sortCanonical(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortCanonical)
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, item]) => item !== undefined)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([key, item]) => [key, sortCanonical(item)]),
    )
  }
  return value
}

/** Platform-neutral RFC 4648 base64url encoder (works in browsers, Node, Hermes and QuickJS). */
export function base64UrlEncode(bytes: Uint8Array): string {
  let out = ''
  const len = bytes.length
  let i = 0
  while (i + 2 < len) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2]
    out += BASE64URL_ALPHABET[(n >>> 18) & 63]
      + BASE64URL_ALPHABET[(n >>> 12) & 63]
      + BASE64URL_ALPHABET[(n >>> 6) & 63]
      + BASE64URL_ALPHABET[n & 63]
    i += 3
  }
  const rem = len - i
  if (rem === 1) {
    const n = bytes[i] << 16
    out += BASE64URL_ALPHABET[(n >>> 18) & 63] + BASE64URL_ALPHABET[(n >>> 12) & 63]
  }
  else if (rem === 2) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8)
    out += BASE64URL_ALPHABET[(n >>> 18) & 63]
      + BASE64URL_ALPHABET[(n >>> 12) & 63]
      + BASE64URL_ALPHABET[(n >>> 6) & 63]
  }
  return out
}

/** Platform-neutral RFC 4648 base64url (and standard base64) decoder. */
export function base64UrlDecode(value: string): Uint8Array {
  const cleaned = value.trim().replace(/=+$/g, '')
  const len = cleaned.length
  if (len % 4 === 1) {
    throw new Error('Invalid base64url string length')
  }
  const outLen = Math.floor((len * 3) / 4)
  const out = new Uint8Array(outLen)
  let outIndex = 0
  let i = 0
  while (i < len) {
    const c0 = decodeChar(cleaned, i++)
    const c1 = decodeChar(cleaned, i++)
    const hasC2 = i < len
    const c2 = hasC2 ? decodeChar(cleaned, i++) : 0
    const hasC3 = i < len
    const c3 = hasC3 ? decodeChar(cleaned, i++) : 0

    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3
    out[outIndex++] = (triple >>> 16) & 0xFF
    if (hasC2 && outIndex < outLen) {
      out[outIndex++] = (triple >>> 8) & 0xFF
    }
    if (hasC3 && outIndex < outLen) {
      out[outIndex++] = triple & 0xFF
    }
  }
  return out
}

function decodeChar(input: string, index: number): number {
  const code = input.charCodeAt(index)
  const val = code < 128 ? BASE64URL_DECODE_TABLE[code] : -1
  if (val < 0) {
    throw new Error(`Invalid base64url character at index ${index}`)
  }
  return val
}

/**
 * Detect whether an additive runtime package manifest collides with any asset
 * already owned by the base game or another mounted runtime package.
 * Same-package upgrades (`existingPackageId === candidatePackageId`) are allowed.
 */
export function detectAdditiveAssetCollisions(
  candidateManifest: BundleManifest,
  existingBundles: readonly StoredBundle[],
): AdditiveAssetCollision[] {
  const candidatePackageId = candidateManifest.runtimePackage?.id
  const existingIndex = new Map<string, { bundleName: string, packageId?: string }>()

  for (const bundle of existingBundles) {
    if (bundle.active === false) {
      continue
    }
    const existingPackageId = bundle.runtimePackageId || bundle.manifest.runtimePackage?.id
    if (candidatePackageId && existingPackageId === candidatePackageId) {
      continue
    }
    for (const [assetType, records] of Object.entries(bundle.manifest.assets || {})) {
      for (const [key, info] of Object.entries(records || {})) {
        const assetName = info.name || key
        const assetPath = info.path || info.relativePath || assetName
        existingIndex.set(`${assetType}:${assetName}`, { bundleName: bundle.name, packageId: existingPackageId })
        existingIndex.set(`${assetType}:${assetPath}`, { bundleName: bundle.name, packageId: existingPackageId })
      }
    }
  }

  const collisions: AdditiveAssetCollision[] = []
  const seen = new Set<string>()
  for (const [rawType, records] of Object.entries(candidateManifest.assets || {})) {
    const assetType = rawType as AssetType
    for (const [key, info] of Object.entries(records || {})) {
      const assetName = info.name || key
      const assetPath = info.path || info.relativePath || assetName
      const hit = existingIndex.get(`${assetType}:${assetName}`) || existingIndex.get(`${assetType}:${assetPath}`)
      if (hit) {
        const dedupKey = `${assetType}:${assetName}:${hit.bundleName}`
        if (!seen.has(dedupKey)) {
          seen.add(dedupKey)
          collisions.push({
            type: assetType,
            name: assetName,
            path: assetPath,
            existingBundleName: hit.bundleName,
            existingPackageId: hit.packageId,
          })
        }
      }
    }
  }
  return collisions
}
