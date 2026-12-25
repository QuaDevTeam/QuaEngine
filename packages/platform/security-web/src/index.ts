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
  /** Let the page compile WebAssembly, for example for live audio effects. Adds `'wasm-unsafe-eval'`, but not `'unsafe-eval'`. */
  allowWebAssembly?: boolean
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
  /**
   * `same-origin-with-blob-fallback` (default) imports the `module` URL of a manifest entry when it is
   * same-origin and serves exactly the package file named by `assetName`. The other modes ignore `module`.
   */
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

/**
 * Module URLs of one mounted bundle. Identical code of one asset keeps one URL, so entry modules that
 * import the same file share one instance of it.
 */
interface ModuleGraph {
  /** Module URL by asset name and code. */
  urls: Map<string, string>
  /** Keys of `urls` that belong to a completed import. */
  loaded: Set<string>
  /** Same-origin URLs whose code equals the file in this bundle. */
  hosted: Set<string>
  objectUrls: string[]
}

interface ModuleGraphStore {
  /** The graph lives as long as `owner`, or until `forget` or `dispose`. */
  get: (owner: object) => ModuleGraph
  forget: (owner: object) => void
  dispose: () => void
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
  const graphs = createModuleGraphStore()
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

    return await importRuntimeModule<T>(record, ctx, options, loaderId, graphs.get(ctx.bundle))
  }

  return {
    loadEnginePluginModule: (record, ctx) => loadModule<RuntimeLoadedPluginModule>(record, ctx),
    loadSceneModule: (record, ctx) => loadModule<RuntimeLoadedSceneModule>(record, ctx),
    loadScriptModule: (record, ctx) => loadModule<RuntimeLoadedScriptModule>(record, ctx),
    loadStoreMigrationModule: (record, ctx) => loadModule<RuntimeLoadedMigrationModule>(record, ctx),
    loadUiSurfaceModule: (record, ctx) => loadModule<RuntimeLoadedUiSurfaceModule>(record, ctx),
    dispose: () => {
      graphs.dispose()
      delete getGlobalSharedModuleRegistry()[loaderId]
    },
  }
}

export function createWebRuntimeRendererPluginLoader(options: WebRuntimeRendererPluginLoaderOptions = {}) {
  const graphs = createModuleGraphStore()
  const loaderId = `web-renderer-loader-${++loaderCounter}`
  if (options.sharedModules && Object.keys(options.sharedModules).length > 0) {
    getGlobalSharedModuleRegistry()[loaderId] = { ...options.sharedModules }
  }
  const moduleLoader = createWebRuntimeModuleImporter(options, loaderId, graphs)
  const load = async (pluginManifest: unknown, context: { packageId: string }): Promise<RendererPlugin | undefined> => {
    if (!isRuntimePackagePluginManifest(pluginManifest) || pluginManifest.kind !== 'renderer') {
      return undefined
    }
    const loaded = await moduleLoader<RuntimeLoadedPluginModule>(pluginManifest, context.packageId)
    const candidate = selectExport(loaded, pluginManifest.exportName, ['Plugin', 'default'])
    return isRendererPlugin(candidate) ? candidate : undefined
  }
  return Object.assign(load, { dispose() {
    graphs.dispose()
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
  if (options.allowWebAssembly) {
    scriptSrc.add('\'wasm-unsafe-eval\'')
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

function createWebRuntimeModuleImporter(options: WebRuntimeModuleLoaderOptions, loaderId: string, graphs: ModuleGraphStore) {
  /** The renderer gets no unload call, so a package keeps its graph until another build of it loads. */
  const mounted = new Map<string, { bundleVersionKey: string }>()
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
    const bundleVersionKey = createBundleVersionKey(preferredBundleName, bundle.bundleVersion || 1, bundle.buildNumber || 'unknown', bundle.assetTarget?.name)
    let owner = mounted.get(packageId)
    if (owner?.bundleVersionKey !== bundleVersionKey) {
      if (owner)
        graphs.forget(owner)
      owner = { bundleVersionKey }
      mounted.set(packageId, owner)
    }
    return await importRuntimeModule<T>(record, {
      assets: options.assets,
      bundle: {
        assetCount: 0,
        bundleName: preferredBundleName,
        bundleVersionKey,
        bundleVersion: bundle.bundleVersion || 1,
        hash: '',
        loadedAt: Date.now(),
        manifest: bundle,
        packageId,
        priority: runtimePackage.priority || 0,
        version: runtimePackage.version,
      },
      package: runtimePackage,
    }, options, loaderId, graphs.get(owner))
  }
}

function createModuleGraphStore(): ModuleGraphStore {
  const byOwner = new WeakMap<object, ModuleGraph>()
  const live = new Set<ModuleGraph>()
  const release = (graph: ModuleGraph) => {
    graph.objectUrls.splice(0).forEach(url => URL.revokeObjectURL(url))
    graph.urls.clear()
    graph.loaded.clear()
    graph.hosted.clear()
    live.delete(graph)
  }
  // Unmounting a bundle drops its record, and nothing can import its modules after that.
  const registry = typeof FinalizationRegistry === 'function'
    ? new FinalizationRegistry<ModuleGraph>(release)
    : undefined
  return {
    get(owner) {
      let graph = byOwner.get(owner)
      if (!graph) {
        graph = { urls: new Map(), loaded: new Set(), hosted: new Set(), objectUrls: [] }
        byOwner.set(owner, graph)
        live.add(graph)
        registry?.register(owner, graph)
      }
      return graph
    },
    forget(owner) {
      const graph = byOwner.get(owner)
      byOwner.delete(owner)
      if (graph)
        release(graph)
    },
    dispose: () => live.forEach(release),
  }
}

async function importRuntimeModule<T>(
  record: RuntimeWebModuleRecord,
  ctx: RuntimeModuleLoadContext,
  options: WebRuntimeModuleLoaderOptions,
  loaderId: string,
  graph: ModuleGraph,
): Promise<T> {
  const used = new Set<string>()
  const url = await resolveModuleUrl(record, ctx, options, loaderId, graph, used)
  try {
    const module = await import(/* @vite-ignore */ url) as T
    used.forEach(key => graph.loaded.add(key))
    return module
  }
  catch (error) {
    // Browsers remember a failed module by its URL. New URLs let the next attempt run the code again.
    for (const key of used) {
      if (!graph.loaded.has(key))
        graph.urls.delete(key)
    }
    throw error
  }
}

async function resolveModuleUrl(
  record: RuntimeWebModuleRecord,
  ctx: RuntimeModuleLoadContext,
  options: WebRuntimeModuleLoaderOptions,
  loaderId: string,
  graph: ModuleGraph,
  used: Set<string>,
): Promise<string> {
  const mode = options.moduleUrlMode || 'same-origin-with-blob-fallback'
  if (mode === 'same-origin-with-blob-fallback' && typeof record.module === 'string' && isSameOriginUrl(record.module)) {
    // `import()` resolves relative URLs against the importing script, not the page, so it gets the checked URL.
    const { href } = new URL(record.module, globalThis.location.href)
    await verifyHostedModule(href, record.assetName, ctx, graph)
    return href
  }

  const allowBlobFallback = options.allowBlobFallback !== false
    && (options.allowBlobFallback === true || mode === 'blob-only' || mode === 'data-url')
  if (!allowBlobFallback) {
    throw new Error('Runtime module loading requires an explicit same-origin module URL or Blob fallback enabled.')
  }
  if (!record.assetName) {
    throw new Error('Runtime module manifest is missing assetName.')
  }

  const resolvedCache = new Map<string, string>()
  const resolving = new Set<string>()
  const useDataUrl = mode === 'data-url' || typeof URL.createObjectURL !== 'function'

  const createScriptUrl = (name: string, code: string): string => {
    const key = `${name}\n${code}`
    used.add(key)
    let url = graph.urls.get(key)
    if (!url) {
      if (useDataUrl) {
        url = `data:text/javascript;base64,${base64StandardEncode(new TextEncoder().encode(code))}`
      }
      else {
        url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
        graph.objectUrls.push(url)
      }
      graph.urls.set(key, url)
    }
    return url
  }

  const getSharedModuleUrl = (specifier: string): string | undefined => {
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
    return createScriptUrl(specifier, lines.join('\n'))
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
      const source = await readPackageModule(assetName, ctx)

      // Collect all specifiers to rewrite (relative intra-package & registered host singletons)
      const spans = await parseImports(source)
      const replacements = new Map<string, string>()
      for (const span of spans) {
        const spec = span.specifier
        if (isRelativeSpecifier(spec)) {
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

      // The name also separates equal files of different packages, which data URLs would merge.
      const sourceName = encodeURI(`${ctx.package.id}@${ctx.package.version}/${assetName}`)
      const url = createScriptUrl(assetName, `${rewritten}\n//# sourceURL=qua-package/${sourceName}`)
      resolvedCache.set(assetName, url)
      return url
    }
    finally {
      resolving.delete(assetName)
    }
  }

  return await resolveAssetModule(record.assetName)
}

/** Code that ran from a URL. The browser keeps a module for as long as the page lives, whatever the server sends later. */
const hostedModules = new Map<string, string>()

/**
 * The signature of a package covers its own files, not the ones a server returns. A module
 * loaded by URL therefore has to be the file of the package, and so do the files it imports.
 */
async function verifyHostedModule(
  moduleUrl: string,
  assetName: string | undefined,
  ctx: RuntimeModuleLoadContext,
  graph: ModuleGraph,
): Promise<void> {
  if (!assetName)
    throw new Error(`Runtime module "${moduleUrl}" needs an assetName, so it can be compared with the file in package "${ctx.package.id}".`)

  const checked = new Map<string, string>()
  const check = async (url: string, name: string): Promise<void> => {
    if (checked.has(url) || graph.hosted.has(url))
      return
    const source = await readPackageModule(name, ctx)
    checked.set(url, source)
    const response = await fetch(url, { credentials: 'same-origin', redirect: 'error' })
    if (!response.ok)
      throw new Error(`Runtime module "${url}" of package "${ctx.package.id}" could not be loaded (HTTP ${response.status}).`)
    if (await response.text() !== source)
      throw new Error(`Runtime module "${url}" differs from "${name}" in package "${ctx.package.id}@${ctx.package.version}".`)
    if ((hostedModules.get(url) ?? source) !== source)
      throw new Error(`Runtime module "${url}" already ran with other code on this page. Give every version of package "${ctx.package.id}" its own URL.`)
    await Promise.all((await parseImports(source))
      .filter(item => isRelativeSpecifier(item.specifier))
      .map(item => check(new URL(item.specifier, url).href, resolveRelativeAssetName(name, item.specifier))))
  }
  await check(moduleUrl, assetName)

  for (const [url, source] of checked) {
    hostedModules.set(url, source)
    graph.hosted.add(url)
  }
}

async function readPackageModule(assetName: string, ctx: RuntimeModuleLoadContext): Promise<string> {
  const asset = await ctx.assets.getAsset('scripts' as AssetType, assetName, {
    bundleName: ctx.bundle.bundleName,
    bundleVersionKey: ctx.bundle.bundleVersionKey,
    targetPackageId: ctx.package.id,
    locale: ctx.locale,
  })
  return new TextDecoder().decode(asset.data)
}

async function parseImports(source: string): Promise<Array<{ specifier: string, start: number, end: number }>> {
  const [imports] = await parse(source)
  return imports.flatMap(item => item.n === undefined
    ? []
    : [{
        specifier: item.n,
        start: item.d >= 0 ? item.s + 1 : item.s,
        end: item.d >= 0 ? item.e - 1 : item.e,
      }])
}

function isRelativeSpecifier(specifier: string): boolean {
  return specifier.startsWith('./') || specifier.startsWith('../')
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
