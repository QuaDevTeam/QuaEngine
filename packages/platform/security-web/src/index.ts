import type {
  AssetType,
  BundleManifest,
  DynamicBundleRecord,
  QuaAssets,
  RuntimePackageContentMode,
  RuntimePackageManifest,
  RuntimePackageSignaturePayload,
} from '@quajs/assets'
import type {
  RuntimeLoadedMigrationModule,
  RuntimeLoadedPluginModule,
  RuntimeLoadedSceneModule,
  RuntimeLoadedScriptModule,
  RuntimeLoadedUiSurfaceModule,
  RuntimeModuleLoadContext,
  RuntimeModuleLoader,
  RuntimePackagePluginManifest,
  RuntimePackageSideEffectLimits,
  RuntimeTrustPolicy,
  RuntimeTrustVerificationResult,
} from '@quajs/engine'
import type { RendererPlugin } from '@quajs/render-core'
import {
  base64UrlDecode,
  base64UrlEncode,
  canonicalJson,
  createBundleVersionKey,
  createRuntimePackageSignatureBytes,
  createRuntimePackageSignaturePayload,
  QUA_RUNTIME_SIGNATURE_ALGORITHM,
  QUA_RUNTIME_SIGNATURE_RAW_BYTES,
  QUA_RUNTIME_SIGNATURE_SCHEMA,
  stripRuntimePackageSignature,
} from '@quajs/assets'
import { parse } from 'es-module-lexer/js'

export {
  base64UrlDecode,
  base64UrlEncode,
  canonicalJson,
  createRuntimePackageSignatureBytes,
  createRuntimePackageSignaturePayload,
  QUA_RUNTIME_SIGNATURE_ALGORITHM,
  QUA_RUNTIME_SIGNATURE_RAW_BYTES,
  QUA_RUNTIME_SIGNATURE_SCHEMA,
  stripRuntimePackageSignature,
}
export type { RuntimePackageSignaturePayload }

export type QuaCspMode = 'both' | 'hash' | 'nonce'
export type QuaRuntimeModuleUrlMode = 'blob-only' | 'same-origin-with-blob-fallback' | 'data-url'

interface RuntimeWebModuleRecord {
  assetName?: string
  module?: unknown
}

export interface WebRuntimeTrustKey {
  id: string
  key: JsonWebKey | string | CryptoKey
  /** `'trusted'` runs directly in resident JS realm (`executionMode: 'direct'`); `'sandboxed'` runs in isolated Worker/sandbox. Defaults to `'trusted'`. */
  trustLevel?: 'trusted' | 'sandboxed'
  contentPolicy?: RuntimePackageContentMode
  writableExternalScopes?: readonly string[]
  sideEffectLimits?: RuntimePackageSideEffectLimits
}

export interface WebRuntimeTrustPolicyOptions {
  allowUnsignedInDevelopment?: boolean
  keys: readonly WebRuntimeTrustKey[]
  requireSignature?: boolean
  defaultContentPolicy?: RuntimePackageContentMode
  defaultSideEffectLimits?: RuntimePackageSideEffectLimits
}

export interface RuntimePackageSignatureVerifyOptions {
  keys: readonly WebRuntimeTrustKey[]
}

export interface QuaCspPolicyOptions {
  allowRuntimeBlobModules?: boolean
  connectSrc?: readonly string[]
  hashes?: {
    scripts?: readonly string[]
    styles?: readonly string[]
  }
  mode?: QuaCspMode
  nonce?: string
  reportUri?: string
  trustedTypes?: boolean
}

export type QuaCspPolicy = Record<string, string[]>

export type WebSandboxedModuleEvaluator = (
  record: RuntimeWebModuleRecord,
  code: string,
  ctx: RuntimeModuleLoadContext,
) => Promise<Record<string, unknown>>

export interface WebRuntimeModuleLoaderOptions {
  allowBlobFallback?: boolean
  assets?: QuaAssets
  moduleUrlMode?: QuaRuntimeModuleUrlMode
  resolveBundleName?: (packageId: string) => string | Promise<string>
  /**
   * Host singleton modules exposed to trusted (`executionMode: 'direct'`) QPK modules
   * (e.g. `@quajs/quaui`, `@quajs/quaui/jsx-runtime`, `@quajs/quaui/runtime`,
   * `@quajs/plugin-ui-surface`, `@quajs/engine`).
   */
  sharedModules?: Readonly<Record<string, Record<string, unknown>>>
  /** Optional isolated evaluator for `executionMode: 'sandboxed'` (untrusted/UGC) packages. */
  sandboxEvaluator?: WebSandboxedModuleEvaluator
}

export interface WebRuntimeRendererPluginLoaderOptions extends WebRuntimeModuleLoaderOptions {}

interface ModuleUrlHandle {
  dynamic?: boolean
  cleanup: () => void
  url: string
}

const SHARED_MODULE_REGISTRY_KEY = '__QUA_WEB_SHARED_MODULES__'
let loaderCounter = 0

function getGlobalSharedModuleRegistry(): Record<string, Record<string, Record<string, unknown>>> {
  const g = globalThis as unknown as Record<string, Record<string, Record<string, Record<string, unknown>>>>
  if (!g[SHARED_MODULE_REGISTRY_KEY]) {
    g[SHARED_MODULE_REGISTRY_KEY] = Object.create(null)
  }
  return g[SHARED_MODULE_REGISTRY_KEY]
}

export async function generateWebP384KeyPair(): Promise<{
  privateKey: CryptoKey
  publicKey: CryptoKey
  publicJwk: JsonWebKey
  privateJwk: JsonWebKey
}> {
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-384' },
    true,
    ['sign', 'verify'],
  )
  const publicJwk = await crypto.subtle.exportKey('jwk', pair.publicKey)
  const privateJwk = await crypto.subtle.exportKey('jwk', pair.privateKey)
  return {
    privateKey: pair.privateKey,
    publicKey: pair.publicKey,
    publicJwk,
    privateJwk,
  }
}

export async function signRuntimePackageManifestWeb(
  manifest: BundleManifest,
  options: { privateKey: CryptoKey | JsonWebKey, keyId?: string },
): Promise<RuntimePackageManifest> {
  if (!manifest.runtimePackage) {
    throw new Error('Bundle manifest does not contain runtimePackage metadata.')
  }
  const key = typeof CryptoKey !== 'undefined' && options.privateKey instanceof CryptoKey
    ? options.privateKey
    : await crypto.subtle.importKey('jwk', options.privateKey as JsonWebKey, { name: 'ECDSA', namedCurve: 'P-384' }, false, ['sign'])
  if (key.algorithm.name !== 'ECDSA' || (key.algorithm as EcKeyAlgorithm).namedCurve !== 'P-384')
    throw new Error('Runtime package signing requires an ECDSA P-384 private key.')
  const bytes = createRuntimePackageSignatureBytes(manifest)
  const rawSig = new Uint8Array(await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-384' },
    key,
    toArrayBuffer(bytes),
  ))
  return {
    ...manifest.runtimePackage,
    signature: {
      algorithm: QUA_RUNTIME_SIGNATURE_ALGORITHM,
      keyId: options.keyId || manifest.runtimePackage.signature?.keyId,
      value: base64UrlEncode(rawSig),
    },
  }
}

export function createWebRuntimeTrustPolicy(options: WebRuntimeTrustPolicyOptions): RuntimeTrustPolicy {
  return {
    allowUnsignedInDevelopment: options.allowUnsignedInDevelopment,
    requireSignature: options.requireSignature,
    defaultContentPolicy: options.defaultContentPolicy,
    defaultSideEffectLimits: options.defaultSideEffectLimits,
    verifyPackage: async (ctx): Promise<boolean | RuntimeTrustVerificationResult> => {
      if (
        !ctx.package.signature?.value
        && options.allowUnsignedInDevelopment === true
        && options.requireSignature !== true
        && !isProductionEnvironment()
      ) {
        return {
          trusted: true,
          trustLevel: 'trusted',
          executionMode: 'direct',
          contentPolicy: options.defaultContentPolicy ?? ctx.package.contentMode ?? 'unrestricted',
          sideEffectLimits: options.defaultSideEffectLimits,
        }
      }
      const matched = await verifyRuntimePackageSignatureWithKey(ctx, { keys: options.keys })
      if (!matched) {
        return false
      }
      const trustLevel = matched.trustLevel ?? 'trusted'
      return {
        trusted: true,
        keyId: matched.id,
        trustLevel,
        executionMode: trustLevel === 'sandboxed' ? 'sandboxed' : 'direct',
        contentPolicy: matched.contentPolicy ?? options.defaultContentPolicy ?? ctx.package.contentMode ?? 'unrestricted',
        writableExternalScopes: matched.writableExternalScopes,
        sideEffectLimits: {
          ...(options.defaultSideEffectLimits || {}),
          ...(matched.sideEffectLimits || {}),
        },
      }
    },
  }
}

export async function verifyRuntimePackageSignature(
  ctx: { bundle: DynamicBundleRecord, package: RuntimePackageManifest },
  options: RuntimePackageSignatureVerifyOptions,
): Promise<boolean> {
  return (await verifyRuntimePackageSignatureWithKey(ctx, options)) !== undefined
}

async function verifyRuntimePackageSignatureWithKey(
  ctx: { bundle: DynamicBundleRecord, package: RuntimePackageManifest },
  options: RuntimePackageSignatureVerifyOptions,
): Promise<WebRuntimeTrustKey | undefined> {
  const signature = ctx.package.signature
  if (!signature?.value) {
    return undefined
  }
  if (signature.algorithm && signature.algorithm !== QUA_RUNTIME_SIGNATURE_ALGORITHM) {
    return undefined
  }
  const keyRecord = options.keys.find(key => key.id === signature.keyId)
  if (!keyRecord) {
    return undefined
  }

  let signatureBytes: Uint8Array
  try {
    signatureBytes = base64UrlDecode(signature.value)
  }
  catch {
    return undefined
  }
  if (signatureBytes.byteLength !== QUA_RUNTIME_SIGNATURE_RAW_BYTES) {
    return undefined
  }

  const manifest: BundleManifest = {
    ...ctx.bundle.manifest,
    runtimePackage: ctx.package,
  }
  const bytes = createRuntimePackageSignatureBytes(manifest)
  try {
    const key = await importPublicKey(keyRecord.key)
    const valid = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-384' },
      key,
      toArrayBuffer(signatureBytes),
      toArrayBuffer(bytes),
    )
    return valid ? keyRecord : undefined
  }
  catch {
    return undefined
  }
}

export interface WebRuntimeModuleLoader extends RuntimeModuleLoader {
  /** Release any registered shared-module bindings held by this loader instance. */
  dispose: () => void
}

export function createWebRuntimeModuleLoader(options: WebRuntimeModuleLoaderOptions = {}): WebRuntimeModuleLoader {
  const retained = new Set<() => void>()
  const loaderId = `web-loader-${++loaderCounter}`
  if (options.sharedModules && Object.keys(options.sharedModules).length > 0) {
    getGlobalSharedModuleRegistry()[loaderId] = { ...options.sharedModules }
  }

  const loadModule = async <T>(record: RuntimeWebModuleRecord, ctx: RuntimeModuleLoadContext): Promise<T> => {
    // Untrusted/UGC packages with executionMode: 'sandboxed' MUST NOT fall back to direct resident execution.
    if (ctx.executionMode === 'sandboxed') {
      if (!record.assetName) {
        throw new Error('Sandboxed runtime module manifest is missing assetName.')
      }
      const asset = await ctx.assets.getAsset('scripts' as AssetType, record.assetName, {
        bundleName: ctx.bundle.bundleName,
        bundleVersionKey: ctx.bundle.bundleVersionKey,
        targetPackageId: ctx.package.id,
        locale: ctx.locale,
      })
      const code = new TextDecoder().decode(asset.data)
      if (options.sandboxEvaluator) {
        return await options.sandboxEvaluator(record, code, ctx) as T
      }
      throw new Error(`Sandboxed runtime package ${ctx.package.id} requires an explicit sandboxEvaluator.`)
    }

    const handle = await createModuleUrlGraph(record, ctx, options, loaderId)
    return await importModuleUrl<T>(handle, retained)
  }

  return {
    loadEnginePluginModule: (record, ctx) => loadModule<RuntimeLoadedPluginModule>(record, ctx),
    loadSceneModule: (record, ctx) => loadModule<RuntimeLoadedSceneModule>(record, ctx),
    loadScriptModule: (record, ctx) => loadModule<RuntimeLoadedScriptModule>(record, ctx),
    loadStoreMigrationModule: (record, ctx) => loadModule<RuntimeLoadedMigrationModule>(record, ctx),
    loadUiSurfaceModule: (record, ctx) => loadModule<RuntimeLoadedUiSurfaceModule>(record, ctx),
    dispose: () => {
      retained.forEach(release => release())
      retained.clear()
      delete getGlobalSharedModuleRegistry()[loaderId]
    },
  }
}

export function createWebRuntimeRendererPluginLoader(options: WebRuntimeRendererPluginLoaderOptions = {}) {
  const retained = new Set<() => void>()
  const loaderId = `web-renderer-loader-${++loaderCounter}`
  if (options.sharedModules && Object.keys(options.sharedModules).length > 0) {
    getGlobalSharedModuleRegistry()[loaderId] = { ...options.sharedModules }
  }
  const moduleLoader = createWebRuntimeModuleImporter(options, loaderId, retained)
  const load = async (pluginManifest: unknown, context: { packageId: string }): Promise<RendererPlugin | undefined> => {
    if (!isRuntimePackagePluginManifest(pluginManifest) || pluginManifest.kind !== 'renderer') {
      return undefined
    }
    const loaded = await moduleLoader<RuntimeLoadedPluginModule>(pluginManifest, context.packageId)
    const candidate = selectExport(loaded, pluginManifest.exportName, ['Plugin', 'default'])
    return isRendererPlugin(candidate) ? candidate : undefined
  }
  return Object.assign(load, { dispose() {
    retained.forEach(release => release())
    retained.clear()
    delete getGlobalSharedModuleRegistry()[loaderId]
  } })
}

export function createQuaCspPolicy(options: QuaCspPolicyOptions = {}): QuaCspPolicy {
  const mode = options.mode || 'hash'
  const scriptSrc = new Set<string>(['\'self\''])
  const styleSrc = new Set<string>(['\'self\''])
  const connectSrc = new Set<string>(['\'self\'', ...(options.connectSrc || [])])

  if (mode === 'nonce' || mode === 'both') {
    scriptSrc.add(`'nonce-${options.nonce || '__QUA_CSP_NONCE__'}'`)
    styleSrc.add(`'nonce-${options.nonce || '__QUA_CSP_NONCE__'}'`)
    scriptSrc.add('\'strict-dynamic\'')
  }
  if (mode === 'hash' || mode === 'both') {
    for (const hash of options.hashes?.scripts || []) {
      scriptSrc.add(hash)
    }
    for (const hash of options.hashes?.styles || []) {
      styleSrc.add(hash)
    }
  }
  if (options.allowRuntimeBlobModules) {
    scriptSrc.add('blob:')
  }

  const policy: QuaCspPolicy = {
    'base-uri': ['\'self\''],
    'connect-src': Array.from(connectSrc),
    'default-src': ['\'none\''],
    'font-src': ['\'self\'', 'blob:', 'data:'],
    'frame-ancestors': ['\'none\''],
    'img-src': ['\'self\'', 'blob:', 'data:'],
    'media-src': ['\'self\'', 'blob:', 'data:'],
    'object-src': ['\'none\''],
    'script-src': Array.from(scriptSrc),
    'style-src': Array.from(styleSrc),
  }
  if (options.trustedTypes) {
    policy['require-trusted-types-for'] = ['\'script\'']
    policy['trusted-types'] = ['quaengine']
  }
  if (options.reportUri) {
    policy['report-uri'] = [options.reportUri]
  }
  return policy
}

export function serializeCspPolicy(policy: QuaCspPolicy): string {
  return Object.entries(policy)
    .map(([directive, values]) => `${directive} ${values.join(' ')}`)
    .join('; ')
}

function createWebRuntimeModuleImporter(options: WebRuntimeModuleLoaderOptions, loaderId: string, retained: Set<() => void>) {
  return async <T>(record: RuntimeWebModuleRecord, packageId: string): Promise<T> => {
    if (!options.assets) {
      throw new Error('Runtime renderer plugin loading requires QuaAssets.')
    }
    const preferredBundleName = await options.resolveBundleName?.(packageId) || packageId
    const bundle = await options.assets.getBundleManifest(preferredBundleName)
    const runtimePackage = bundle?.runtimePackage
    if (!runtimePackage || runtimePackage.id !== packageId) {
      throw new Error(`Runtime package "${packageId}" is not available to the Web renderer.`)
    }
    const handle = await createModuleUrlGraph(record, {
      assets: options.assets,
      bundle: {
        assetCount: 0,
        bundleName: preferredBundleName,
        bundleVersionKey: createBundleVersionKey(preferredBundleName, bundle.bundleVersion || 1, bundle.buildNumber || 'unknown', bundle.assetTarget?.name),
        bundleVersion: bundle.bundleVersion || 1,
        hash: '',
        loadedAt: Date.now(),
        manifest: bundle,
        packageId,
        priority: runtimePackage.priority || 0,
        version: runtimePackage.version,
      },
      package: runtimePackage,
    }, options, loaderId)
    return await importModuleUrl<T>(handle, retained)
  }
}

async function importModuleUrl<T>(handle: ModuleUrlHandle, retained: Set<() => void>): Promise<T> {
  try {
    const result = await import(/* @vite-ignore */ handle.url) as T
    if (handle.dynamic)
      retained.add(handle.cleanup)
    return result
  }
  finally {
    if (!retained.has(handle.cleanup))
      handle.cleanup()
  }
}

async function createModuleUrlGraph(
  record: RuntimeWebModuleRecord,
  ctx: RuntimeModuleLoadContext,
  options: WebRuntimeModuleLoaderOptions,
  loaderId: string,
): Promise<ModuleUrlHandle> {
  const mode = options.moduleUrlMode || 'same-origin-with-blob-fallback'
  if (mode === 'same-origin-with-blob-fallback' && typeof record.module === 'string' && isSameOriginUrl(record.module)) {
    return { url: record.module, cleanup: () => {} }
  }

  const allowBlobFallback = options.allowBlobFallback !== false
    && (options.allowBlobFallback === true || mode === 'blob-only' || mode === 'data-url')
  if (!allowBlobFallback) {
    throw new Error('Runtime module loading requires an explicit same-origin module URL or Blob fallback enabled.')
  }
  if (!record.assetName) {
    throw new Error('Runtime module manifest is missing assetName.')
  }

  const cleanupFns: Array<() => void> = []
  let dynamic = false
  const resolvedCache = new Map<string, string>()
  const resolving = new Set<string>()
  const sharedShimUrls = new Map<string, string>()
  const useDataUrl = mode === 'data-url' || typeof URL.createObjectURL !== 'function'

  const createScriptUrl = (code: string): string => {
    if (useDataUrl) {
      const encoded = base64StandardEncode(new TextEncoder().encode(code))
      return `data:text/javascript;base64,${encoded}`
    }
    const blob = new Blob([code], { type: 'text/javascript' })
    const url = URL.createObjectURL(blob)
    cleanupFns.push(() => URL.revokeObjectURL(url))
    return url
  }

  const getSharedModuleUrl = (specifier: string): string | undefined => {
    const existing = sharedShimUrls.get(specifier)
    if (existing) {
      return existing
    }
    const sharedMod = options.sharedModules?.[specifier]
    if (!sharedMod) {
      return undefined
    }
    const lines: string[] = [
      `const __m = globalThis[${JSON.stringify(SHARED_MODULE_REGISTRY_KEY)}][${JSON.stringify(loaderId)}][${JSON.stringify(specifier)}];`,
    ]
    for (const key of Object.keys(sharedMod)) {
      if (key === 'default') {
        continue
      }
      if (/^[A-Z_$][\w$]*$/i.test(key)) {
        lines.push(`export const ${key} = __m[${JSON.stringify(key)}];`)
      }
    }
    lines.push('export default ("default" in __m ? __m.default : __m);')
    const url = createScriptUrl(lines.join('\n'))
    sharedShimUrls.set(specifier, url)
    return url
  }

  const resolveAssetModule = async (assetName: string): Promise<string> => {
    const existing = resolvedCache.get(assetName)
    if (existing) {
      return existing
    }
    if (resolving.has(assetName)) {
      throw new Error(`Circular runtime module import detected involving "${assetName}" in package "${ctx.package.id}".`)
    }
    resolving.add(assetName)
    try {
      const asset = await ctx.assets.getAsset('scripts' as AssetType, assetName, {
        bundleName: ctx.bundle.bundleName,
        bundleVersionKey: ctx.bundle.bundleVersionKey,
        targetPackageId: ctx.package.id,
        locale: ctx.locale,
      })
      const source = new TextDecoder().decode(asset.data)

      // Collect all specifiers to rewrite (relative intra-package & registered host singletons)
      const [imports] = await parse(source)
      const spans = imports.flatMap(item => item.n === undefined
        ? []
        : [{
            specifier: item.n,
            start: item.d >= 0 ? item.s + 1 : item.s,
            end: item.d >= 0 ? item.e - 1 : item.e,
          }])
      dynamic ||= imports.some(item => item.d >= 0)
      const replacements = new Map<string, string>()
      for (const span of spans) {
        const spec = span.specifier
        if (spec.startsWith('./') || spec.startsWith('../')) {
          const targetAsset = resolveRelativeAssetName(assetName, spec)
          const targetUrl = await resolveAssetModule(targetAsset)
          replacements.set(spec, targetUrl)
        }
        else {
          const sharedUrl = getSharedModuleUrl(spec)
          if (sharedUrl) {
            replacements.set(spec, sharedUrl)
          }
        }
      }

      let rewritten = source
      if (spans.length > 0 && replacements.size > 0) {
        let out = ''
        let cursor = 0
        for (const span of spans) {
          const replacement = replacements.get(span.specifier)
          if (!replacement) {
            continue
          }
          out += source.slice(cursor, span.start) + replacement
          cursor = span.end
        }
        out += source.slice(cursor)
        rewritten = out
      }

      const url = createScriptUrl(rewritten)
      resolvedCache.set(assetName, url)
      return url
    }
    finally {
      resolving.delete(assetName)
    }
  }

  const cleanup = () => {
    while (cleanupFns.length) cleanupFns.pop()?.()
  }
  try {
    const url = await resolveAssetModule(record.assetName)
    return { url, cleanup, dynamic: dynamic && cleanupFns.length > 0 }
  }
  catch (error) {
    cleanup()
    throw error
  }
}

function resolveRelativeAssetName(baseAssetName: string, relativeSpecifier: string): string {
  const parts = baseAssetName.replace(/\\/g, '/').split('/')
  parts.pop()
  for (const part of relativeSpecifier.replace(/\\/g, '/').split('/')) {
    if (part === '..') {
      if (parts.length === 0) {
        throw new Error(`Runtime module import "${relativeSpecifier}" escapes QPK root from "${baseAssetName}".`)
      }
      parts.pop()
    }
    else if (part && part !== '.') {
      parts.push(part)
    }
  }
  return parts.join('/')
}

async function importPublicKey(key: JsonWebKey | string | CryptoKey): Promise<CryptoKey> {
  if (typeof CryptoKey !== 'undefined' && key instanceof CryptoKey) {
    return key
  }
  if (typeof key === 'string') {
    const spki = pemToArrayBuffer(key)
    return await crypto.subtle.importKey('spki', spki, {
      name: 'ECDSA',
      namedCurve: 'P-384',
    }, false, ['verify'])
  }
  const jwk = key as JsonWebKey
  return await crypto.subtle.importKey('jwk', jwk, {
    name: 'ECDSA',
    namedCurve: 'P-384',
  }, false, ['verify'])
}

function isSameOriginUrl(url: string): boolean {
  try {
    if (!globalThis.location)
      return false
    const parsed = new URL(url, globalThis.location.href)
    return ['https:', 'http:'].includes(parsed.protocol) && parsed.origin === globalThis.location.origin
  }
  catch {
    return false
  }
}

function isProductionEnvironment(): boolean {
  return (globalThis as typeof globalThis & {
    process?: { env?: { NODE_ENV?: string } }
  }).process?.env?.NODE_ENV === 'production'
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const base64 = pem
    .replace(/-----BEGIN PUBLIC KEY-----/g, '')
    .replace(/-----END PUBLIC KEY-----/g, '')
    .replace(/\s+/g, '')
  return toArrayBuffer(base64UrlDecode(base64.replace(/\+/g, '-').replace(/\//g, '_')))
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}

function base64StandardEncode(bytes: Uint8Array): string {
  const encoded = base64UrlEncode(bytes).replace(/-/g, '+').replace(/_/g, '/')
  const pad = encoded.length % 4 === 0 ? '' : '='.repeat(4 - (encoded.length % 4))
  return `${encoded}${pad}`
}

function selectExport(module: Record<string, unknown>, exportName: string | undefined, fallbackNames: string[]): unknown {
  if (exportName && exportName in module) {
    return module[exportName]
  }
  for (const name of fallbackNames) {
    if (name in module) {
      return module[name]
    }
  }
  return undefined
}

function isRuntimePackagePluginManifest(value: unknown): value is RuntimePackagePluginManifest {
  return Boolean(value && typeof value === 'object' && 'kind' in value && 'id' in value)
}

function isRendererPlugin(value: unknown): value is RendererPlugin {
  return Boolean(value && typeof value === 'object' && typeof (value as RendererPlugin).name === 'string')
}
