import type { AssetInfo, AssetPipelineDomain, BundleManifest, RuntimePackageManifest } from '../core/types'
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign as nodeSign, verify as nodeVerify } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import {
  canonicalJson,
  QUA_RUNTIME_SIGNATURE_ALGORITHM,
  QUA_RUNTIME_SIGNATURE_RAW_BYTES,
  QUA_RUNTIME_SIGNATURE_SCHEMA,
} from '@quajs/assets'
import { compressQpkManifestLzma } from '../bundlers/qpk-bundler'
import { readQpkBuffer, readQpkBundle, readQpkSummary } from '../qpk-reader'
import { computeAssetMerkleRoot } from './merkle'

export {
  canonicalJson,
  QUA_RUNTIME_SIGNATURE_ALGORITHM,
  QUA_RUNTIME_SIGNATURE_RAW_BYTES,
  QUA_RUNTIME_SIGNATURE_SCHEMA,
}

export interface GeneratedP384KeyPair {
  privateKeyPem: string
  publicKeyPem: string
  privateKeyJwk: Record<string, unknown>
  publicKeyJwk: Record<string, unknown>
}

/** Generate an ECDSA P-384 (`secp384r1`) keypair in both PEM and JWK formats. */
export function generateP384KeyPair(): GeneratedP384KeyPair {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'secp384r1' })
  return {
    privateKeyPem: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    publicKeyPem: publicKey.export({ format: 'pem', type: 'spki' }).toString(),
    privateKeyJwk: privateKey.export({ format: 'jwk' }) as Record<string, unknown>,
    publicKeyJwk: publicKey.export({ format: 'jwk' }) as Record<string, unknown>,
  }
}

export interface RuntimePackageSignaturePayload {
  schema: typeof QUA_RUNTIME_SIGNATURE_SCHEMA
  bundle: Omit<BundleManifest, 'runtimePackage'>
  runtimePackage: RuntimePackageManifest
}

export interface QpkSignatureOptions {
  keyId?: string
  privateKey: QpkKeyInput
}

export interface QpkVerifyOptions {
  expectedKeyId?: string
  publicKey?: QpkKeyInput
  requireSignature?: boolean
}

export interface QpkVerifyResult {
  valid: boolean
  errors: string[]
}

export async function signQpkFile(qpkPath: string, options: QpkSignatureOptions): Promise<BundleManifest> {
  const summary = await readQpkSummary(qpkPath)
  const { assets, manifest } = await readQpkBundle(qpkPath)
  if (!manifest.runtimePackage) {
    throw new Error('QPK bundle does not contain runtimePackage metadata.')
  }
  if (summary.header.encrypted || manifest.encryption?.enabled) {
    throw new Error('Signing encrypted QPK files is not supported. Sign before encryption or disable manifest encryption for runtime packages.')
  }

  const signedRuntimePackage = await signRuntimePackageManifest(manifest, options)
  const signedManifest: BundleManifest = {
    ...manifest,
    runtimePackage: signedRuntimePackage,
  }
  await rewriteQpkFile(qpkPath, signedManifest, assets, {
    compress: summary.header.compressed || signedManifest.compression?.algorithm === 'lzma',
    compressionLevel: signedManifest.compression?.level,
  })
  return signedManifest
}

export async function signRuntimePackageManifest(
  manifest: BundleManifest,
  options: QpkSignatureOptions,
): Promise<RuntimePackageManifest> {
  if (!manifest.runtimePackage) {
    throw new Error('Bundle manifest does not contain runtimePackage metadata.')
  }
  if (manifest.format !== 'qpk') {
    throw new Error('Runtime package signing only supports QPK bundles.')
  }

  const payload = createRuntimePackageSignaturePayload(manifest)
  const bytes = new TextEncoder().encode(canonicalJson(payload))
  const key = createPrivateKeyObject(options.privateKey)
  assertP384Key(key, 'private')
  const rawSignature = nodeSign('sha384', bytes, {
    key,
    dsaEncoding: 'ieee-p1363',
  })
  if (rawSignature.length !== QUA_RUNTIME_SIGNATURE_RAW_BYTES) {
    throw new Error(`Expected ${QUA_RUNTIME_SIGNATURE_RAW_BYTES}-byte IEEE P1363 ECDSA P-384 signature, received ${rawSignature.length} bytes.`)
  }
  return {
    ...manifest.runtimePackage,
    signature: {
      algorithm: QUA_RUNTIME_SIGNATURE_ALGORITHM,
      keyId: options.keyId || manifest.runtimePackage.signature?.keyId,
      value: base64UrlEncode(rawSignature),
    },
  }
}

export async function verifyQpkFile(qpkPath: string, options: QpkVerifyOptions = {}): Promise<QpkVerifyResult> {
  let bundle: Awaited<ReturnType<typeof readQpkBundle>>
  try {
    bundle = await readQpkBundle(qpkPath)
  }
  catch (error) {
    return {
      valid: false,
      errors: [`Failed to read QPK: ${error instanceof Error ? error.message : String(error)}`],
    }
  }
  return verifyDecodedQpkBundle(bundle, options)
}

export async function verifyQpkBuffer(
  buffer: Buffer | Uint8Array,
  options: QpkVerifyOptions = {},
): Promise<QpkVerifyResult> {
  let bundle: Awaited<ReturnType<typeof readQpkBuffer>>
  try {
    bundle = await readQpkBuffer(buffer)
  }
  catch (error) {
    return {
      valid: false,
      errors: [`Failed to read QPK buffer: ${error instanceof Error ? error.message : String(error)}`],
    }
  }
  return verifyDecodedQpkBundle(bundle, options)
}

function verifyDecodedQpkBundle(
  bundle: { manifest: BundleManifest, assets: Map<string, Buffer> },
  options: QpkVerifyOptions = {},
): QpkVerifyResult {
  const errors: string[] = []
  const signatureRequired = Boolean(options.requireSignature || options.publicKey || options.expectedKeyId)
  errors.push(...verifyQpkStructure(bundle.manifest, bundle.assets))
  errors.push(...verifyManifestMerkleRoot(bundle.manifest))
  if (!bundle.manifest.runtimePackage) {
    if (signatureRequired) {
      errors.push('QPK bundle does not contain runtimePackage metadata required for signature verification.')
    }
  }
  else {
    errors.push(...verifyRuntimePackageIntegrity(bundle.manifest))
    const signature = bundle.manifest.runtimePackage.signature
    if (signatureRequired && !signature?.value) {
      errors.push(`Runtime package "${bundle.manifest.runtimePackage.id}" is missing a required signature.`)
    }
    if (signatureRequired && signature?.value && !options.publicKey) {
      errors.push('A trusted public key is required to verify the runtime package signature.')
    }
    if (signature?.algorithm && signature.algorithm !== QUA_RUNTIME_SIGNATURE_ALGORITHM) {
      errors.push(`Runtime package "${bundle.manifest.runtimePackage.id}" uses unsupported signature algorithm "${signature.algorithm}"; QuaEngine requires "${QUA_RUNTIME_SIGNATURE_ALGORITHM}".`)
    }
    if (signature?.value && options.expectedKeyId && signature.keyId !== options.expectedKeyId) {
      errors.push(`Runtime package "${bundle.manifest.runtimePackage.id}" signature keyId mismatch: expected ${options.expectedKeyId}, got ${signature.keyId || '<missing>'}.`)
    }
    if (signature?.value && options.publicKey) {
      const verified = tryVerifyRuntimePackageSignature(bundle.manifest, options.publicKey)
      if (!verified) {
        errors.push(`Runtime package "${bundle.manifest.runtimePackage.id}" failed signature verification.`)
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  }
}

export function verifyRuntimePackageSignature(manifest: BundleManifest, publicKey: QpkKeyInput): boolean {
  const runtimePackage = manifest.runtimePackage
  const signature = runtimePackage?.signature
  if (!runtimePackage || !signature?.value) {
    return false
  }
  if (signature.algorithm && signature.algorithm !== QUA_RUNTIME_SIGNATURE_ALGORITHM) {
    return false
  }
  const rawSignature = base64UrlDecode(signature.value)
  if (rawSignature.length !== QUA_RUNTIME_SIGNATURE_RAW_BYTES) {
    return false
  }
  const payload = createRuntimePackageSignaturePayload(manifest)
  const bytes = new TextEncoder().encode(canonicalJson(payload))
  const key = createPublicKeyObject(publicKey)
  assertP384Key(key, 'public')
  return nodeVerify('sha384', bytes, {
    key,
    dsaEncoding: 'ieee-p1363',
  }, rawSignature)
}

function tryVerifyRuntimePackageSignature(manifest: BundleManifest, publicKey: QpkKeyInput): boolean {
  try {
    return verifyRuntimePackageSignature(manifest, publicKey)
  }
  catch {
    return false
  }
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

export function stripRuntimePackageSignature(runtimePackage: RuntimePackageManifest): RuntimePackageManifest {
  const { signature: _signature, ...rest } = runtimePackage
  return JSON.parse(canonicalJson(rest)) as RuntimePackageManifest
}

export function base64UrlEncode(bytes: Uint8Array | Buffer): string {
  return Buffer.from(bytes)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '')
}

export function base64UrlDecode(value: string): Buffer {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
  const padding = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4))
  return Buffer.from(`${normalized}${padding}`, 'base64')
}

export type QpkKeyInput = string | Buffer | Record<string, unknown>

export async function readKeyFile(path: string): Promise<QpkKeyInput> {
  const contents = await readFile(path)
  const text = contents.toString('utf8').trim()
  return text.startsWith('{') ? JSON.parse(text) as Record<string, unknown> : contents
}

export async function writeManifestJson(path: string, manifest: BundleManifest): Promise<void> {
  await writeFile(path, JSON.stringify(manifest, null, 2), 'utf8')
}

function verifyQpkStructure(manifest: BundleManifest, assets: Map<string, Buffer>): string[] {
  const errors: string[] = []
  const seen = new Set<string>()
  const matchedManifestPaths = new Set<string>()
  for (const [path, data] of assets.entries()) {
    if (!isSafeQpkPath(path)) {
      errors.push(`Unsafe QPK asset path: ${path}`)
    }
    if (seen.has(path)) {
      errors.push(`Duplicate QPK asset path: ${path}`)
    }
    seen.add(path)
    const manifestAsset = findManifestAssetForPath(manifest, path)
    if (!manifestAsset) {
      errors.push(`QPK asset is not declared in manifest: ${path}`)
      continue
    }
    matchedManifestPaths.add(path)
    if (manifestAsset.hash) {
      const actualHash = createHash('sha256').update(data).digest('hex')
      if (actualHash !== manifestAsset.hash) {
        errors.push(`Hash mismatch for ${path}: expected ${manifestAsset.hash}, got ${actualHash}`)
      }
    }
    else if (manifest.runtimePackage?.signature?.value) {
      errors.push(`Signed runtime package asset is missing its content hash: ${path}`)
    }
  }
  for (const asset of listManifestAssets(manifest)) {
    if (isCocosHybridExternalManifestAsset(manifest, asset)) {
      continue
    }
    const path = qpkPathForManifestAsset(asset)
    if (path && !matchedManifestPaths.has(path)) {
      errors.push(`Manifest asset is missing from QPK data: ${path}`)
    }
  }
  return errors
}

function verifyManifestMerkleRoot(manifest: BundleManifest): string[] {
  if (!manifest.merkleRoot) {
    return []
  }
  const root = computeAssetMerkleRoot(listManifestAssets(manifest))
  return root === manifest.merkleRoot
    ? []
    : [`Merkle root mismatch: expected ${manifest.merkleRoot}, got ${root}`]
}

function verifyRuntimePackageIntegrity(manifest: BundleManifest): string[] {
  const errors: string[] = []
  const runtimePackage = manifest.runtimePackage
  if (!runtimePackage) {
    return errors
  }
  const algorithm = runtimePackage.integrity?.algorithm || 'sha256'
  if (algorithm !== 'sha256') {
    errors.push(`Runtime package "${runtimePackage.id}" uses unsupported integrity algorithm "${algorithm}".`)
  }
  if (!manifest.merkleRoot) {
    errors.push(`Runtime package "${runtimePackage.id}" is missing bundle merkleRoot.`)
  }
  if (!runtimePackage.integrity?.hash) {
    errors.push(`Runtime package "${runtimePackage.id}" is missing integrity hash.`)
  }
  if (runtimePackage.integrity?.hash && manifest.merkleRoot && runtimePackage.integrity.hash !== manifest.merkleRoot) {
    errors.push(`Runtime package "${runtimePackage.id}" integrity hash mismatch.`)
  }
  return errors
}

function findManifestAssetForPath(manifest: BundleManifest, path: string): { hash?: string } | undefined {
  for (const [type, records] of Object.entries(manifest.assets || {})) {
    const names = (file: { path?: string, relativePath?: string }) =>
      file.path === path || file.relativePath === path || path === `assets/${type}/${file.relativePath?.replace(new RegExp(`^${type}/`), '')}`
    for (const asset of Object.values(records || {})) {
      // The record has the name of the default file but may hold the hash of a translated one.
      const match = Object.values(asset.variants || {}).find(names) ?? (names(asset) ? asset : undefined)
      if (match)
        return match
    }
  }
  return undefined
}

export function listManifestAssets(manifest: BundleManifest): AssetInfo[] {
  const assets: AssetInfo[] = []
  for (const records of Object.values(manifest.assets || {})) {
    for (const asset of Object.values(records || {})) {
      const variants = Object.values(asset.variants || {})
      if (variants.length === 0) {
        assets.push(asset)
        continue
      }
      const seenVariants = new Set<string>()
      for (const variant of variants) {
        const variantKey = `${variant.relativePath}:${variant.hash}`
        if (seenVariants.has(variantKey)) {
          continue
        }
        seenVariants.add(variantKey)
        assets.push({
          ...asset,
          hash: variant.hash,
          locales: [variant.locale || 'default'],
          mediaMetadata: variant.mediaMetadata || asset.mediaMetadata,
          mimeType: variant.mimeType || asset.mimeType,
          mtime: variant.mtime || asset.mtime,
          path: variant.path,
          relativePath: variant.relativePath,
          size: variant.size,
          version: variant.version || asset.version,
          variants: undefined,
        })
      }
    }
  }
  return assets
}

function isCocosHybridExternalManifestAsset(manifest: BundleManifest, asset: AssetInfo): boolean {
  const hybrid = manifest.assetTarget?.cocos?.hybrid
  if (!hybrid?.enabled) {
    return false
  }
  const placement = hybrid.domains?.[asset.type as AssetPipelineDomain]
  return placement === 'cocos-bundle'
}

function qpkPathForManifestAsset(asset: AssetInfo): string | undefined {
  if (!asset.relativePath) {
    return undefined
  }
  const relativePath = asset.relativePath.startsWith(`${asset.type}/`)
    ? asset.relativePath.slice(asset.type.length + 1)
    : asset.relativePath
  return `assets/${asset.type}/${relativePath}`
}

function createPrivateKeyObject(key: QpkKeyInput) {
  return isJwkKey(key)
    ? createPrivateKey({ key: key as any, format: 'jwk' })
    : createPrivateKey(key)
}

function createPublicKeyObject(key: QpkKeyInput) {
  return isJwkKey(key)
    ? createPublicKey({ key: key as any, format: 'jwk' })
    : createPublicKey(key)
}

function assertP384Key(key: ReturnType<typeof createPrivateKey> | ReturnType<typeof createPublicKey>, kind: 'private' | 'public'): void {
  const curve = key.asymmetricKeyDetails?.namedCurve
  if (key.asymmetricKeyType !== 'ec' || (curve !== 'secp384r1' && curve !== 'P-384')) {
    throw new Error(
      `QuaEngine runtime package signing requires an ECDSA P-384 (secp384r1) ${kind} key (received type="${key.asymmetricKeyType || 'unknown'}", curve="${curve || 'none'}").`,
    )
  }
}

function isJwkKey(key: QpkKeyInput): key is Record<string, unknown> {
  return typeof key === 'object' && !Buffer.isBuffer(key) && 'kty' in key
}

function isSafeQpkPath(path: string): boolean {
  if (!path || path.startsWith('/') || path.startsWith('\\') || /^[a-z]:/i.test(path)) {
    return false
  }
  const segments = path.replace(/\\/g, '/').split('/')
  return segments.every(segment => segment !== '..' && segment !== '')
}

async function rewriteQpkFile(
  qpkPath: string,
  manifest: BundleManifest,
  assets: Map<string, Buffer>,
  options: { compress?: boolean, compressionLevel?: number } = {},
): Promise<void> {
  const assetChunks: Buffer[] = []
  for (const [path, data] of assets) {
    const pathBuffer = Buffer.from(path, 'utf8')
    const pathLength = Buffer.alloc(4)
    pathLength.writeUInt32LE(pathBuffer.length, 0)
    const dataLength = Buffer.alloc(4)
    dataLength.writeUInt32LE(data.length, 0)
    assetChunks.push(pathLength, pathBuffer, dataLength, data)
  }

  const assetData = Buffer.concat(assetChunks)
  const rawManifest = Buffer.from(JSON.stringify(manifest, null, 2), 'utf8')
  const compress = Boolean(options.compress)
  const manifestData = compress
    ? await compressQpkManifestLzma(rawManifest, options.compressionLevel)
    : rawManifest
  const header = Buffer.alloc(32)
  Buffer.from('QPK\0', 'ascii').copy(header, 0)
  header.writeUInt32LE(1, 4)
  header.writeUInt32LE(compress ? 1 : 0, 8)
  header.writeUInt32LE(32, 12)
  header.writeBigUInt64LE(BigInt(header.length + assetData.length), 16)
  header.writeBigUInt64LE(BigInt(manifestData.length), 24)

  await writeFile(qpkPath, Buffer.concat([header, assetData, manifestData]))
}
