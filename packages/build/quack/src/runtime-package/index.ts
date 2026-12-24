import type { DecoratorMapping } from '@quajs/script-compiler'
import type {
  AssetInfo,
  AssetType,
  BundleManifest,
  RuntimePackageActivationMode,
  RuntimePackageContentMode,
  RuntimePackageContractManifest,
  RuntimePackageDisableDirective,
  RuntimePackageEnableDirective,
  RuntimePackageManifest,
  RuntimePackageMigrationLineage,
  RuntimePackagePluginManifest,
  RuntimePackageSceneManifest,
  RuntimePackageScriptManifest,
  RuntimePackageStoreMigrationManifest,
  RuntimePackageStoryGraphDeltaManifest,
  RuntimePackageUiSurfaceManifest,
  ScopeExternalAccess,
  VersionCompatibility,
} from '../core/types'
import type { QpkSignatureOptions } from '../security/signature'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join, posix } from 'node:path'
import {
  createRuntimeSurfaceKey,
  isValidRuntimeSurfaceKey,
  QUA_RUNTIME_SIGNATURE_ALGORITHM,
} from '@quajs/assets'
import { assertNativeRuntimePackageGuard } from '@quajs/native-contracts'
import { analyzeQssSource } from '@quajs/quaui/runtime'
import { compileQuaScriptModuleToTs } from '@quajs/script-compiler'
import ts from 'typescript'
import { defaultScriptModuleId } from '../assets/asset-keys'
import { QPKBundler } from '../bundlers/qpk-bundler'
import { compileHermesBytecode } from '../production/hermes-bytecode'
import { buildRunner } from '../production/process'
import { computeAssetMerkleRoot } from '../security/merkle'
import { signRuntimePackageManifest } from '../security/signature'

export interface UpstreamPackageBuildContext {
  packageId: string
  decorators?: DecoratorMapping
  assetPaths?: readonly string[] | ReadonlySet<string>
}

export interface BuildRuntimePackageInput {
  packageId: string
  version: string
  bundleName?: string
  bundleVersion?: number
  /** Distinguishes builds of one bundle version (default: derived from the package content). */
  buildNumber?: string
  sequence?: number
  priority?: number
  compatibility?: VersionCompatibility
  dependencies?: string[]
  contentMode?: RuntimePackageContentMode
  activationMode?: RuntimePackageActivationMode
  disables?: RuntimePackageDisableDirective[]
  enables?: RuntimePackageEnableDirective[]
  contract?: RuntimePackageContractManifest
  migrationLineage?: RuntimePackageMigrationLineage
  metadata?: Record<string, unknown>
  /** Virtual source/asset files keyed by package-relative path (e.g. `scripts/scene.ts`, `ui/hud.tsx`, `styles/hud.qss`, `images/bg.png`). */
  files: Record<string, string | Uint8Array>
  /** Explicit manifest entry declarations. Unspecified entries can be provided directly here. */
  scripts?: RuntimePackageScriptManifest[]
  scenes?: RuntimePackageSceneManifest[]
  plugins?: RuntimePackagePluginManifest[]
  uiSurfaces?: RuntimePackageUiSurfaceManifest[]
  storyGraphDeltas?: RuntimePackageStoryGraphDeltaManifest[]
  storeMigrations?: RuntimePackageStoreMigrationManifest[]
  /** Optional base game + upstream package decorator mappings and existing asset paths for additive collision detection. */
  baseDecorators?: DecoratorMapping
  baseAssetPaths?: readonly string[] | ReadonlySet<string>
  upstreamPackages?: readonly UpstreamPackageBuildContext[]
  /** Embed full virtual source snapshot inside `data/source-snapshot.json` for future migration (default: `true`). */
  embedSourceSnapshot?: boolean
  /** Auto-generate `data/contract.d.ts` from exported TypeScript declarations (default: `true` when `contract` or TS files exist). */
  emitContractDts?: boolean
  /** Optional ECDSA P-384 signing options. */
  signing?: QpkSignatureOptions
  /**
   * Optional Hermes `.hbc` precompiled bytecode variant emission (`variants["hermes-hbc-100"]`).
   * Emits self-contained `.hbc` bytecode alongside `.js` assets before Merkle root and P-384 v2 signing.
   */
  hermesAot?: boolean | { enabled?: boolean, sdkDir?: string }
  /** Compress manifest with LZMA (default: `false`). */
  compress?: boolean
  /** Validate package with the Quack gatekeeper before returning (default: `true`). */
  validate?: boolean
  /** Target locale list (default: `['default']`). */
  locales?: string[]
  defaultLocale?: string
}

export interface RuntimePackageValidationDiagnostic {
  severity: 'error' | 'warning'
  code: string
  message: string
  assetName?: string
}

export interface RuntimePackageValidationResult {
  valid: boolean
  diagnostics: RuntimePackageValidationDiagnostic[]
}

export interface BuildRuntimePackageResult {
  buffer: Buffer
  manifest: BundleManifest
  runtimePackage: RuntimePackageManifest
  assets: AssetInfo[]
  contractDts?: string
  validation: RuntimePackageValidationResult
}

export interface HostSdkAssetCatalogEntry {
  assetId: string
  type: AssetType
  mimeType?: string
  tags?: string[]
  description?: string
  metadata?: Record<string, unknown>
}

export interface HostSdkScopeContract {
  scopeId: string
  schemaVersion: number
  externalAccess: ScopeExternalAccess
  description?: string
  schema?: Record<string, unknown>
}

export interface HostSdkUiSlotContract {
  slotName: string
  description?: string
  propsSchema?: Record<string, unknown>
}

export interface HostSdkActionContract {
  name: string
  description?: string
  payloadSchema?: Record<string, unknown>
}

export interface HostSdkDecoratorContract {
  name: string
  module: string
  helper: string
  description?: string
  signature?: string
}

export interface HostSdkArtifact {
  schemaVersion: 1
  generatedAt: string
  gameId: string
  gameVersion: string
  engineContractVersion: string
  hostContractVersion: string
  pluginContracts: Record<string, string>
  /** Strictly public `.d.ts` files — NEVER raw implementation source code. */
  declarations: Record<string, string>
  assetCatalog: HostSdkAssetCatalogEntry[]
  designTokens: Record<string, string>
  scopes: HostSdkScopeContract[]
  uiSlots: HostSdkUiSlotContract[]
  hostActions: HostSdkActionContract[]
  quascriptDecorators: HostSdkDecoratorContract[]
  compatibilityShims?: {
    assetAliases?: Record<string, string>
    slotAliases?: Record<string, string>
    scopeAliases?: Record<string, string>
  }
}

export interface BuildHostSdkArtifactOptions {
  gameId: string
  gameVersion: string
  engineContractVersion?: string
  hostContractVersion?: string
  pluginContracts?: Record<string, string>
  /** Inline public `.d.ts` declarations keyed by logical path (must end with `.d.ts`). */
  declarations?: Record<string, string>
  /** Disk paths to public `.d.ts` files (must end with `.d.ts`; raw `.ts`/`.tsx`/`.qs` files are strictly rejected). */
  declarationFiles?: Record<string, string>
  assetCatalog?: HostSdkAssetCatalogEntry[]
  designTokens?: Record<string, string>
  /** Optional raw QSS token files to extract CSS custom properties (`--*`) from. */
  qssTokenSources?: readonly string[]
  scopes?: HostSdkScopeContract[]
  uiSlots?: HostSdkUiSlotContract[]
  hostActions?: HostSdkActionContract[]
  quascriptDecorators?: HostSdkDecoratorContract[]
  compatibilityShims?: HostSdkArtifact['compatibilityShims']
  /** Optional file path to emit `host-sdk.json`. */
  outputPath?: string
}

/**
 * Compile TypeScript / QuaUI TSX / QuaScript / QSS + static assets directly into an in-memory QPK Buffer
 * with automatic contract `.d.ts` extraction, source snapshot embedding, optional P-384 signing, and gatekeeper validation.
 */
export async function buildRuntimePackageBuffer(
  input: BuildRuntimePackageInput,
): Promise<BuildRuntimePackageResult> {
  if (!input.packageId || !input.packageId.trim()) {
    throw new Error('buildRuntimePackageBuffer requires a non-empty packageId.')
  }
  if (!input.version || !input.version.trim()) {
    throw new Error('buildRuntimePackageBuffer requires a non-empty version.')
  }

  const normalizedFiles = new Map<string, string | Uint8Array>()
  for (const [rawPath, content] of Object.entries(input.files || {})) {
    const normalizedPath = normalizePackageRelativePath(rawPath)
    if (normalizedFiles.has(normalizedPath))
      throw new Error(`Duplicate runtime package source path "${normalizedPath}".`)
    normalizedFiles.set(normalizedPath, content)
  }

  // Merge base + upstream QuaScript decorator mappings for `.qs` compilation.
  let mergedDecorators: DecoratorMapping | undefined = input.baseDecorators
    ? { ...input.baseDecorators }
    : undefined
  for (const upstream of input.upstreamPackages || []) {
    if (upstream.decorators) {
      mergedDecorators = {
        ...(mergedDecorators || {}),
        ...upstream.decorators,
      }
    }
  }

  const assets: AssetInfo[] = []
  const tsSourcesForDts = new Map<string, string>()
  const snapshotSources: Record<string, string> = {}

  for (const [filePath, rawContent] of normalizedFiles.entries()) {
    const ext = extname(filePath).toLowerCase()
    const sourceFile = ['.ts', '.tsx', '.qs', '.qss', '.json', '.js', '.mjs', '.cjs'].includes(ext)
    const textContent = typeof rawContent === 'string' ? rawContent : sourceFile ? new TextDecoder().decode(rawContent) : ''

    if (sourceFile) {
      snapshotSources[filePath] = textContent
    }

    if (ext === '.qs') {
      const jsPath = replaceExtension(filePath, '.js')
      const compiledTs = compileQuaScriptModuleToTs(textContent, {
        autoCollectDecorators: false,
        decoratorMappings: mergedDecorators,
        hotReload: false,
        moduleId: resolveScriptModuleId(input, stripTypePrefix(jsPath, 'scripts')),
      })
      tsSourcesForDts.set(replaceExtension(filePath, '.ts'), compiledTs)
      const jsCode = rewriteRelativeImports(transpileRuntimeTsToEsm(compiledTs, `${filePath}.ts`), filePath, normalizedFiles)
      assets.push(createVirtualAsset('scripts', stripTypePrefix(jsPath, 'scripts'), Buffer.from(jsCode, 'utf8'), 'application/javascript'))
      continue
    }

    if (ext === '.ts' || ext === '.tsx') {
      if (filePath.endsWith('.d.ts')) {
        assets.push(createVirtualAsset('data', stripTypePrefix(filePath, 'data'), Buffer.from(textContent, 'utf8'), 'text/plain'))
        continue
      }
      tsSourcesForDts.set(filePath, textContent)
      const jsCode = rewriteRelativeImports(transpileRuntimeTsToEsm(textContent, filePath), filePath, normalizedFiles)
      const jsPath = replaceExtension(filePath, '.js')
      assets.push(createVirtualAsset('scripts', stripTypePrefix(jsPath, 'scripts'), Buffer.from(jsCode, 'utf8'), 'application/javascript'))
      continue
    }

    if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
      const rewritten = rewriteRelativeImports(textContent, filePath, normalizedFiles)
      assets.push(createVirtualAsset('scripts', stripTypePrefix(filePath, 'scripts'), Buffer.from(rewritten, 'utf8'), 'application/javascript'))
      continue
    }

    if (ext === '.qss') {
      // Validate QSS syntax with QuaUI analyzer at build time.
      const qssDoc = analyzeQssSource(textContent)
      const qssErrors = (qssDoc.diagnostics || []).filter(d => d.severity === 'error')
      if (qssErrors.length > 0 && input.validate !== false) {
        const message = qssErrors.map(d => `[${d.code}] ${d.message}`).join('; ')
        throw new Error(`Invalid QSS in "${filePath}": ${message}`)
      }
      const rawData = Buffer.from(textContent, 'utf8')
      assets.push(createVirtualAsset('data', stripTypePrefix(filePath, 'data'), rawData, 'text/css'))
      const parsedAssetRel = `${stripTypePrefix(filePath, 'data')}.json`
      assets.push(createVirtualAsset('data', parsedAssetRel, Buffer.from(JSON.stringify(qssDoc), 'utf8'), 'application/json'))
      continue
    }

    const { type, name } = resolveRuntimeAssetPath(filePath)
    const buffer = typeof rawContent === 'string' ? Buffer.from(rawContent, 'utf8') : Buffer.from(rawContent)
    assets.push(createVirtualAsset(type, name, buffer, inferMimeType(ext)))
  }

  // Extract contract `.d.ts` when requested or when contract metadata exists.
  let contractDts: string | undefined
  let contractManifest = input.contract ? { ...input.contract } : undefined
  const shouldEmitContractDts = input.emitContractDts ?? (Boolean(contractManifest) || tsSourcesForDts.size > 0)
  if (shouldEmitContractDts && (tsSourcesForDts.size > 0 || contractManifest)) {
    const safePkgSegment = input.packageId.replace(/[^\w.-]/g, '_')
    const typesAssetName = stripTypePrefix(contractManifest?.typesAssetName || `${safePkgSegment}/contract.d.ts`, 'data')
    const supplied = assets.find(asset => asset.type === 'data' && asset.name === typesAssetName)
    contractDts = supplied?.content
      ? new TextDecoder().decode(supplied.content)
      : synthesizeContractDts(input.packageId, input.version, tsSourcesForDts, contractManifest)
    if (contractDts.trim().length > 0) {
      if (!supplied)
        assets.push(createVirtualAsset('data', typesAssetName, Buffer.from(contractDts, 'utf8'), 'text/plain'))
      contractManifest = { contractVersion: input.version, ...contractManifest, typesAssetName }
    }
  }

  // Embed compressed/serialized source snapshot for future base-game upgrades.
  let sourceSnapshotAssetName: string | undefined
  if (input.embedSourceSnapshot !== false) {
    const safePkgSegment = input.packageId.replace(/[^\w.-]/g, '_')
    sourceSnapshotAssetName = `${safePkgSegment}/source-snapshot.json`
    const snapshotPayload = {
      schemaVersion: 1,
      packageId: input.packageId,
      version: input.version,
      createdAt: new Date().toISOString(),
      compatibility: input.compatibility,
      dependencies: input.dependencies,
      contentMode: input.contentMode,
      activationMode: input.activationMode,
      disables: input.disables,
      enables: input.enables,
      contract: contractManifest,
      migrationLineage: input.migrationLineage,
      files: snapshotSources,
    }
    assets.push(createVirtualAsset(
      'data',
      sourceSnapshotAssetName,
      Buffer.from(JSON.stringify(snapshotPayload), 'utf8'),
      'application/json',
    ))
  }

  // Normalize manifest script/scene/plugin/uiSurface asset names (.ts/.tsx/.qs -> .js)
  const scripts = (input.scripts || []).map(entry => ({
    ...entry,
    assetName: normalizeCompiledScriptAssetName(entry.assetName),
  }))
  const scenes = (input.scenes || []).map(entry => ({
    ...entry,
    assetName: normalizeCompiledScriptAssetName(entry.assetName),
  }))
  const plugins = (input.plugins || []).map(entry => ({
    ...entry,
    ...(entry.assetName ? { assetName: normalizeCompiledScriptAssetName(entry.assetName) } : {}),
  }))
  const uiSurfaces = (input.uiSurfaces || []).map(entry => ({
    ...entry,
    assetName: normalizeCompiledScriptAssetName(entry.assetName),
    ...(entry.qssAssets?.length
      ? { qssAssets: entry.qssAssets.map(qssPath => stripTypePrefix(normalizePackageRelativePath(qssPath), 'data')) }
      : {}),
  }))
  const storeMigrations = (input.storeMigrations || []).map(entry => ({
    ...entry,
    assetName: normalizeCompiledScriptAssetName(entry.assetName),
  }))

  const hermesEnabled = typeof input.hermesAot === 'boolean' ? input.hermesAot : input.hermesAot?.enabled === true
  if (hermesEnabled) {
    const sdkDir = typeof input.hermesAot === 'object' ? input.hermesAot?.sdkDir : undefined
    await emitHermesBytecodeVariants({
      assets,
      scripts,
      scenes,
      plugins,
      uiSurfaces,
      storeMigrations,
      sdkDir,
    })
  }

  const groupedAssets: Record<AssetType, Record<string, AssetInfo>> = {
    images: {},
    characters: {},
    audio: {},
    video: {},
    fonts: {},
    scripts: {},
    data: {},
  }
  let totalSize = 0
  for (const asset of assets) {
    const group = groupedAssets[asset.type]
    if (Object.hasOwn(group, asset.name))
      throw new Error(`Duplicate runtime package asset "${asset.type}/${asset.name}".`)
    const { content: _content, ...metadata } = asset
    Object.defineProperty(group, asset.name, { value: metadata, enumerable: true })
    totalSize += asset.size
  }

  const merkleRoot = computeAssetMerkleRoot(assets)
  let runtimePackage: RuntimePackageManifest = {
    id: input.packageId,
    version: input.version,
    ...(input.sequence !== undefined ? { sequence: input.sequence } : {}),
    ...(input.priority !== undefined ? { priority: input.priority } : {}),
    ...(input.compatibility ? { compatibility: input.compatibility } : {}),
    ...(input.dependencies?.length ? { dependencies: [...input.dependencies] } : {}),
    ...(input.contentMode ? { contentMode: input.contentMode } : {}),
    ...(input.activationMode ? { activationMode: input.activationMode } : {}),
    ...(scripts.length > 0 ? { scripts } : {}),
    ...(scenes.length > 0 ? { scenes } : {}),
    ...(plugins.length > 0 ? { plugins } : {}),
    ...(uiSurfaces.length > 0 ? { uiSurfaces } : {}),
    ...(input.storyGraphDeltas?.length ? { storyGraphDeltas: input.storyGraphDeltas } : {}),
    ...(storeMigrations.length > 0 ? { storeMigrations } : {}),
    ...(input.disables?.length ? { disables: input.disables } : {}),
    ...(input.enables?.length ? { enables: input.enables } : {}),
    ...(contractManifest ? { contract: contractManifest } : {}),
    ...(sourceSnapshotAssetName ? { sourceSnapshotAssetName } : {}),
    ...(input.migrationLineage ? { migrationLineage: input.migrationLineage } : {}),
    integrity: {
      algorithm: 'sha256',
      hash: merkleRoot,
    },
    ...(input.metadata ? { metadata: input.metadata } : {}),
  }

  const now = Date.now()
  let manifest: BundleManifest = {
    name: input.bundleName || input.packageId,
    version: input.version,
    bundler: 'quack-runtime-package',
    created: new Date(now).toISOString(),
    createdAt: now,
    format: 'qpk',
    bundleVersion: input.bundleVersion ?? 1,
    ...(input.compatibility ? { compatibility: input.compatibility } : {}),
    compression: {
      algorithm: input.compress ? 'lzma' : 'none',
    },
    encryption: {
      enabled: false,
      algorithm: 'none',
    },
    locales: input.locales || ['default'],
    defaultLocale: input.defaultLocale || 'default',
    assets: groupedAssets,
    totalSize,
    totalFiles: assets.length,
    merkleRoot,
    runtimePackage,
  }
  // QuaAssets stores a bundle under its name, version and build number and never replaces one in place,
  // so every build needs its own identity to mount next to the previous version.
  manifest.buildNumber = input.buildNumber
    ?? createHash('sha256').update(JSON.stringify(manifest)).digest('hex').slice(0, 16)

  if (input.signing) {
    runtimePackage = await signRuntimePackageManifest(manifest, input.signing)
    manifest = {
      ...manifest,
      runtimePackage,
    }
  }

  const existingAssets = new Set<string>()
  for (const path of input.baseAssetPaths || []) {
    existingAssets.add(normalizePackageRelativePath(path))
  }
  for (const upstream of input.upstreamPackages || []) {
    for (const path of upstream.assetPaths || []) {
      existingAssets.add(normalizePackageRelativePath(path))
    }
  }

  const validation = validateRuntimePackage(manifest, assets, {
    existingAssetPaths: existingAssets,
    enforceAdditive: runtimePackage.contentMode === 'additive',
  })

  if (input.validate !== false && !validation.valid) {
    const messages = validation.diagnostics
      .filter(item => item.severity === 'error')
      .map(item => `[${item.code}] ${item.message}`)
      .join('; ')
    throw new Error(`Runtime package "${input.packageId}" failed build validation: ${messages}`)
  }

  const bundler = new QPKBundler()
  const buffer = await bundler.createBundleBuffer(assets, manifest, {
    compress: Boolean(input.compress),
    encrypt: false,
  })

  return {
    buffer,
    manifest,
    runtimePackage,
    assets,
    contractDts,
    validation,
  }
}

export interface ValidateRuntimePackageOptions {
  existingAssetPaths?: ReadonlySet<string> | readonly string[]
  enforceAdditive?: boolean
}

export function validateRuntimePackage(
  manifest: BundleManifest,
  assets: readonly AssetInfo[] = [],
  options: ValidateRuntimePackageOptions = {},
): RuntimePackageValidationResult {
  const diagnostics: RuntimePackageValidationDiagnostic[] = []
  const runtimePackage = manifest.runtimePackage
  if (!runtimePackage) {
    diagnostics.push({
      severity: 'error',
      code: 'missing-runtime-package',
      message: 'Bundle manifest is missing runtimePackage metadata.',
    })
    return { valid: false, diagnostics }
  }

  // 1. Native package guard (no native payloads, no path traversal, no target-core leakage)
  try {
    assertNativeRuntimePackageGuard({
      package: runtimePackage as any,
      bundle: {
        packageId: runtimePackage.id,
        bundleName: manifest.name,
        manifest: manifest as any,
      },
    })
  }
  catch (error) {
    diagnostics.push({
      severity: 'error',
      code: 'native-guard',
      message: error instanceof Error ? error.message : String(error),
    })
  }

  // 2. Signature algorithm enforcement (global ECDSA P-384 + SHA-384)
  if (runtimePackage.signature?.algorithm && runtimePackage.signature.algorithm !== QUA_RUNTIME_SIGNATURE_ALGORITHM) {
    diagnostics.push({
      severity: 'error',
      code: 'invalid-signature-algorithm',
      message: `Signature algorithm "${runtimePackage.signature.algorithm}" is unsupported; QuaEngine requires "${QUA_RUNTIME_SIGNATURE_ALGORITHM}".`,
    })
  }

  // 3. UI surface slash-key validation (no colons, safe wgpu characters)
  for (const surface of runtimePackage.uiSurfaces || []) {
    let surfaceKey = ''
    let validKey = false
    try {
      surfaceKey = createRuntimeSurfaceKey(runtimePackage.id, surface.id)
      validKey = isValidRuntimeSurfaceKey(surfaceKey) && !surface.id.includes(':')
    }
    catch {
      validKey = false
      surfaceKey = `runtime/${runtimePackage.id}/${surface.id}`
    }
    if (!validKey) {
      diagnostics.push({
        severity: 'error',
        code: 'invalid-ui-surface-key',
        assetName: surface.assetName,
        message: `UI surface "${surface.id}" produces invalid surface key "${surfaceKey}". Surface keys must use slash format "runtime/<packageId>/<surfaceId>" without colons.`,
      })
    }
  }

  // 4. Verify declared script/scene/plugin/uiSurface/migration/snapshot asset existence
  const presentScriptNames = new Set(Object.keys(manifest.assets?.scripts || {}))
  const presentDataNames = new Set(Object.keys(manifest.assets?.data || {}))
  for (const asset of assets) {
    if (asset.type === 'scripts') {
      presentScriptNames.add(asset.name)
    }
    if (asset.type === 'data') {
      presentDataNames.add(asset.name)
    }
  }

  const checkScriptAsset = (label: string, assetName?: string) => {
    if (!assetName)
      return
    const normalized = stripTypePrefix(normalizePackageRelativePath(assetName), 'scripts')
    if (!presentScriptNames.has(normalized) && !presentScriptNames.has(assetName)) {
      diagnostics.push({
        severity: 'error',
        code: 'missing-module-asset',
        assetName,
        message: `${label} references missing script asset "${assetName}".`,
      })
    }
  }

  const checkEntryVariants = (
    label: string,
    variants?: Record<string, { assetName?: string }>,
  ) => {
    for (const [variantKey, variant] of Object.entries(variants || {})) {
      if (!variant?.assetName || !variant.assetName.trim()) {
        diagnostics.push({
          severity: 'error',
          code: 'missing-module-asset',
          message: `${label} variant "${variantKey}" requires a non-empty script assetName.`,
        })
        continue
      }
      checkScriptAsset(`${label} variant "${variantKey}"`, variant.assetName)
    }
  }

  for (const script of runtimePackage.scripts || []) {
    checkScriptAsset(`Script "${script.id}"`, script.assetName)
    checkEntryVariants(`Script "${script.id}"`, script.variants)
  }
  for (const scene of runtimePackage.scenes || []) {
    checkScriptAsset(`Scene "${scene.id}"`, scene.assetName)
    checkEntryVariants(`Scene "${scene.id}"`, scene.variants)
  }
  for (const plugin of runtimePackage.plugins || []) {
    if (plugin.assetName) {
      checkScriptAsset(`Plugin "${plugin.id}"`, plugin.assetName)
    }
    checkEntryVariants(`Plugin "${plugin.id}"`, plugin.variants)
  }
  for (const surface of runtimePackage.uiSurfaces || []) {
    checkScriptAsset(`UI surface "${surface.id}"`, surface.assetName)
    checkEntryVariants(`UI surface "${surface.id}"`, surface.variants)
    for (const qssAsset of surface.qssAssets || []) {
      const qssNorm = stripTypePrefix(normalizePackageRelativePath(qssAsset), 'data')
      if (!presentDataNames.has(qssNorm) && !presentDataNames.has(qssAsset)) {
        diagnostics.push({
          severity: 'error',
          code: 'missing-qss-asset',
          assetName: qssAsset,
          message: `UI surface "${surface.id}" references missing QSS asset "${qssAsset}".`,
        })
      }
    }
  }
  for (const migration of runtimePackage.storeMigrations || []) {
    checkScriptAsset(`Store migration "${migration.id}"`, migration.assetName)
    checkEntryVariants(`Store migration "${migration.id}"`, migration.variants)
  }

  const declaresNative = [runtimePackage, ...runtimePackage.plugins || []].some(({ metadata }) =>
    metadata?.nativeRenderer || (metadata?.renderers as { native?: unknown } | undefined)?.native,
  )
  if (declaresNative) {
    const uncovered = [
      ...runtimePackage.scripts || [],
      ...runtimePackage.scenes || [],
      ...runtimePackage.plugins || [],
      ...runtimePackage.uiSurfaces || [],
      ...runtimePackage.storeMigrations || [],
    ].flatMap(({ assetName, variants }) =>
      assetName && !assetName.endsWith('.hbc') && !Object.keys(variants || {}).some(key => key.startsWith('hermes-hbc-')) ? [assetName] : [],
    )
    if (uncovered.length > 0) {
      diagnostics.push({
        severity: 'warning',
        code: 'missing-hermes-bytecode',
        assetName: uncovered[0],
        message: `Runtime package "${runtimePackage.id}" targets Native but has no Hermes bytecode for ${[...new Set(uncovered)].join(', ')}. Default Native releases cannot load it; build it with hermesAot: true.`,
      })
    }
  }

  // 5. Additive mode collision & non-destructive guard
  const enforceAdditive = options.enforceAdditive ?? runtimePackage.contentMode === 'additive'
  if (enforceAdditive) {
    const existing = options.existingAssetPaths
      ? (options.existingAssetPaths instanceof Set ? options.existingAssetPaths : new Set(options.existingAssetPaths))
      : new Set<string>()
    if (existing.size > 0) {
      const incoming = new Set<string>()
      for (const [type, records] of Object.entries(manifest.assets || {})) {
        for (const [name, info] of Object.entries(records || {})) {
          incoming.add(`${type}/${name}`)
          if (info.relativePath) {
            incoming.add(normalizePackageRelativePath(info.relativePath))
          }
        }
      }
      const collisions: string[] = []
      for (const candidate of incoming) {
        if (existing.has(candidate)) {
          collisions.push(candidate)
        }
      }
      for (const collision of collisions) {
        diagnostics.push({
          severity: 'error',
          code: 'additive-asset-collision',
          assetName: collision,
          message: `Additive runtime package "${runtimePackage.id}" collides with existing asset "${collision}".`,
        })
      }
    }
    for (const delta of runtimePackage.storyGraphDeltas || []) {
      if (delta.operation === 'remove') {
        diagnostics.push({
          severity: 'error',
          code: 'additive-story-remove',
          message: `Additive runtime package "${runtimePackage.id}" cannot use storyGraphDelta operation "remove" (delta "${delta.id}"). Use disables[] instead.`,
        })
      }
    }
  }

  return {
    valid: diagnostics.every(item => item.severity !== 'error'),
    diagnostics,
  }
}

/**
 * Build-time generator for `host-sdk.json` — provides ONLY public `.d.ts` contracts,
 * public asset catalog metadata, design tokens, scope/slot/hostAction schemas, and compatibility shims
 * with ZERO game source code disclosure (safe for player-side/local AI generation).
 */
export async function buildHostSdkArtifact(
  options: BuildHostSdkArtifactOptions,
): Promise<HostSdkArtifact> {
  const declarations: Record<string, string> = {}

  for (const [logicalPath, content] of Object.entries(options.declarations || {})) {
    assertDeclarationOnlyPath(logicalPath)
    declarations[normalizePackageRelativePath(logicalPath)] = content
  }

  for (const [logicalPath, diskPath] of Object.entries(options.declarationFiles || {})) {
    assertDeclarationOnlyPath(logicalPath)
    assertDeclarationOnlyPath(diskPath)
    declarations[normalizePackageRelativePath(logicalPath)] = await readFile(diskPath, 'utf8')
  }

  const designTokens: Record<string, string> = { ...(options.designTokens || {}) }
  for (const qssSource of options.qssTokenSources || []) {
    for (const [token, value] of extractCssCustomProperties(qssSource)) {
      designTokens[token] = value
    }
  }

  const artifact: HostSdkArtifact = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    gameId: options.gameId,
    gameVersion: options.gameVersion,
    engineContractVersion: options.engineContractVersion || '1.0.0',
    hostContractVersion: options.hostContractVersion || '1.0.0',
    pluginContracts: { ...(options.pluginContracts || {}) },
    declarations,
    assetCatalog: (options.assetCatalog || []).map(entry => ({ ...entry })),
    designTokens,
    scopes: (options.scopes || []).map(entry => ({ ...entry })),
    uiSlots: (options.uiSlots || []).map(entry => ({ ...entry })),
    hostActions: (options.hostActions || []).map(entry => ({ ...entry })),
    quascriptDecorators: (options.quascriptDecorators || []).map(entry => ({ ...entry })),
    ...(options.compatibilityShims ? { compatibilityShims: options.compatibilityShims } : {}),
  }

  if (options.outputPath) {
    await mkdir(dirname(options.outputPath), { recursive: true })
    await writeFile(options.outputPath, JSON.stringify(artifact, null, 2), 'utf8')
  }

  return artifact
}

function assertDeclarationOnlyPath(filePath: string): void {
  const normalized = filePath.replace(/\\/g, '/').trim().toLowerCase()
  if (!normalized.endsWith('.d.ts')) {
    throw new Error(
      `Host SDK artifact only permits public TypeScript declaration files (.d.ts) to prevent source code disclosure; rejected "${filePath}".`,
    )
  }
}

function extractCssCustomProperties(source: string): Array<[string, string]> {
  const results: Array<[string, string]> = []
  const regex = /(--[\w-]+)\s*:([^;{}]+);/g
  for (const match of source.matchAll(regex)) {
    const key = match[1]?.trim()
    const value = match[2]?.trim()
    if (key && value) {
      results.push([key, value])
    }
  }
  return results
}

function transpileRuntimeTsToEsm(source: string, fileName: string): string {
  const isTsx = fileName.toLowerCase().endsWith('.tsx')
  const result = ts.transpileModule(source, {
    fileName,
    reportDiagnostics: true,
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      jsx: isTsx ? ts.JsxEmit.ReactJSX : ts.JsxEmit.Preserve,
      jsxImportSource: '@quajs/quaui',
      esModuleInterop: true,
      verbatimModuleSyntax: false,
      isolatedModules: true,
    },
  })
  const syntaxErrors = (result.diagnostics || []).filter(d => d.category === ts.DiagnosticCategory.Error)
  if (syntaxErrors.length > 0) {
    const message = syntaxErrors
      .map(diag => ts.flattenDiagnosticMessageText(diag.messageText, '\n'))
      .join('; ')
    throw new Error(`Failed to compile runtime package module "${fileName}": ${message}`)
  }
  return result.outputText
}

const RUNTIME_MODULE_SOURCE_EXTENSIONS = ['.ts', '.tsx', '.js', '.mjs', '.cjs', '.qs'] as const

/**
 * Point relative imports at the emitted asset names. Authored paths can differ from them:
 * the `scripts/` prefix is dropped, sources become `.js`, and extensions may be omitted.
 */
function rewriteRelativeImports(code: string, filePath: string, files: ReadonlyMap<string, unknown>): string {
  const source = ts.createSourceFile('runtime.js', code, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS)
  const edits: { start: number, end: number, value: string }[] = []
  const visit = (node: ts.Node) => {
    const specifier = ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
      ? node.moduleSpecifier
      : ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword ? node.arguments[0] : undefined
    if (specifier && ts.isStringLiteralLike(specifier) && /^\.\.?\//.test(specifier.text)) {
      const value = resolveRelativeImport(specifier.text, filePath, files)
      if (value !== specifier.text)
        edits.push({ start: specifier.getStart(source), end: specifier.end, value: JSON.stringify(value) })
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  for (const edit of edits.reverse())
    code = code.slice(0, edit.start) + edit.value + code.slice(edit.end)
  return code
}

function resolveRelativeImport(specifier: string, filePath: string, files: ReadonlyMap<string, unknown>): string {
  const authored = posix.join(posix.dirname(filePath), specifier)
  const base = authored.replace(/\.(?:tsx?|[cm]?js|qs)$/, '')
  const target = [authored, ...RUNTIME_MODULE_SOURCE_EXTENSIONS.map(ext => `${base}${ext}`)]
    .find(candidate => files.has(candidate) && RUNTIME_MODULE_SOURCE_EXTENSIONS.some(ext => candidate.endsWith(ext)))
  if (!target)
    return specifier.replace(/\.(?:tsx?|qs)$/, '.js')
  const emitted = posix.relative(
    posix.dirname(normalizeCompiledScriptAssetName(filePath)),
    normalizeCompiledScriptAssetName(target),
  )
  return emitted.startsWith('.') ? emitted : `./${emitted}`
}

function synthesizeContractDts(
  packageId: string,
  version: string,
  tsSources: Map<string, string>,
  contract?: RuntimePackageContractManifest,
): string {
  const lines: string[] = [
    `// Auto-generated contract declarations for runtime package "${packageId}@${version}"`,
  ]
  for (const [fileName, source] of tsSources.entries()) {
    const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.ES2022, true, fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
    const exportedDecls: string[] = []
    for (const stmt of sf.statements) {
      const hasExport = ts.canHaveModifiers(stmt) && ts.getModifiers(stmt)?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)
      if (!hasExport)
        continue
      if (ts.isInterfaceDeclaration(stmt) || ts.isTypeAliasDeclaration(stmt)) {
        exportedDecls.push(stmt.getText(sf))
      }
      else if (ts.isFunctionDeclaration(stmt) && stmt.name) {
        const signature = ts.transpileDeclaration(stmt.getText(sf), {
          fileName,
          compilerOptions: { target: ts.ScriptTarget.ES2022, removeComments: true },
        }).outputText
        if (signature.trim())
          exportedDecls.push(signature.trim())
      }
      else if (ts.isVariableStatement(stmt)) {
        for (const decl of stmt.declarationList.declarations) {
          if (ts.isIdentifier(decl.name)) {
            const typeText = decl.type ? decl.type.getText(sf) : 'unknown'
            exportedDecls.push(`export declare const ${decl.name.text}: ${typeText};`)
          }
        }
      }
    }
    if (exportedDecls.length > 0) {
      lines.push(`// From ${fileName}`)
      lines.push(...exportedDecls)
    }
  }

  if (contract?.exports?.scopes?.length) {
    lines.push('// Exported scopes')
    for (const scope of contract.exports.scopes) {
      lines.push(`// Scope "${scope.scopeId}" (v${scope.schemaVersion}, ${scope.access})${scope.description ? `: ${scope.description}` : ''}`)
    }
  }
  if (contract?.exports?.apis?.length) {
    lines.push('// Exported package APIs')
    for (const api of contract.exports.apis) {
      lines.push(`// API "${api.apiName}" (v${api.version})${api.signature ? `: ${api.signature}` : ''}`)
    }
  }
  if (contract?.exports?.uiSlots?.length) {
    lines.push('// Exported UI Slots')
    for (const slot of contract.exports.uiSlots) {
      lines.push(`// <UiSlot name="${slot.slotName}" />${slot.description ? ` — ${slot.description}` : ''}`)
    }
  }

  return `${lines.join('\n')}\n`
}

function createVirtualAsset(
  type: AssetType,
  name: string,
  content: Buffer,
  mimeType: string,
): AssetInfo {
  const normalizedName = normalizePackageRelativePath(name)
  const relativePath = `${type}/${normalizedName}`
  const hash = createHash('sha256').update(content).digest('hex')
  return {
    name: normalizedName,
    path: `assets/${relativePath}`,
    relativePath,
    size: content.length,
    hash,
    type,
    locales: ['default'],
    mimeType,
    mtime: Date.now(),
    content: new Uint8Array(content),
  }
}

function normalizePackageRelativePath(value: string): string {
  const normalized = value.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '')
  if (!normalized || normalized.split('/').some(seg => seg === '..' || seg === '')) {
    throw new Error(`Invalid package-relative path "${value}".`)
  }
  return normalized
}

function stripTypePrefix(filePath: string, type: AssetType): string {
  const prefix = `${type}/`
  return filePath.startsWith(prefix) ? filePath.slice(prefix.length) : filePath
}

function replaceExtension(filePath: string, nextExt: string): string {
  const ext = extname(filePath)
  return ext ? `${filePath.slice(0, -ext.length)}${nextExt}` : `${filePath}${nextExt}`
}

function resolveScriptModuleId(input: BuildRuntimePackageInput, assetName: string): string {
  const declared = input.scripts?.find(script => normalizeCompiledScriptAssetName(script.assetName) === assetName)
  return declared?.id || defaultScriptModuleId(input.packageId, assetName)
}

function normalizeCompiledScriptAssetName(assetName: string): string {
  const normalized = stripTypePrefix(normalizePackageRelativePath(assetName), 'scripts')
  const lower = normalized.toLowerCase()
  if (lower.endsWith('.ts') || lower.endsWith('.tsx') || lower.endsWith('.qs')) {
    return replaceExtension(normalized, '.js')
  }
  return normalized
}

/** Resolve an authored static asset path to its canonical runtime catalog entry. */
export function resolveRuntimeAssetPath(path: string): { type: AssetType, name: string } {
  const normalized = normalizePackageRelativePath(path)
  const type = inferAssetType(normalized)
  return { type, name: stripTypePrefix(normalized, type) }
}

function inferAssetType(filePath: string): AssetType {
  const firstSegment = filePath.split('/')[0]?.toLowerCase()
  if (firstSegment === 'images' || firstSegment === 'characters' || firstSegment === 'audio' || firstSegment === 'video' || firstSegment === 'fonts' || firstSegment === 'scripts' || firstSegment === 'data') {
    return firstSegment
  }
  const ext = extname(filePath).toLowerCase()
  if (['.png', '.jpg', '.jpeg', '.webp', '.avif', '.gif', '.svg'].includes(ext))
    return 'images'
  if (['.mp3', '.ogg', '.opus', '.wav', '.flac', '.m4a', '.aac', '.qaa'].includes(ext))
    return 'audio'
  if (['.mp4', '.webm', '.mov', '.qlx'].includes(ext))
    return 'video'
  if (['.woff2', '.woff', '.ttf', '.otf'].includes(ext))
    return 'fonts'
  if (['.js', '.mjs', '.cjs', '.hbc', '.ts', '.tsx', '.qs'].includes(ext))
    return 'scripts'
  return 'data'
}

function inferMimeType(ext: string): string {
  switch (ext) {
    case '.json':
      return 'application/json'
    case '.png':
      return 'image/png'
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg'
    case '.webp':
      return 'image/webp'
    case '.svg':
      return 'image/svg+xml'
    case '.mp3':
      return 'audio/mpeg'
    case '.ogg':
      return 'audio/ogg'
    case '.wav':
      return 'audio/wav'
    case '.woff2':
      return 'font/woff2'
    case '.ttf':
      return 'font/ttf'
    case '.qss':
    case '.css':
      return 'text/css'
    default:
      return 'application/octet-stream'
  }
}

/**
 * Package modules that `entryName` can load. Bytecode files are self-contained, so each
 * one should carry only its own modules. A computed import can reach any module.
 */
function collectReachableModules(entryName: string, cjsSources: ReadonlyMap<string, string>): Set<string> {
  const reachable = new Set([entryName])
  // Sets visit members added during iteration, so this walks the whole graph.
  for (const name of reachable) {
    let computedImport = false
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'require') {
        const specifier = node.arguments[0]
        if (!specifier || !ts.isStringLiteralLike(specifier)) {
          computedImport = true
        }
        else if (specifier.text.startsWith('.')) {
          const path = posix.join(posix.dirname(name), specifier.text)
          const target = [path, `${path}.js`].find(candidate => cjsSources.has(candidate))
          if (target)
            reachable.add(target)
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(ts.createSourceFile(name, cjsSources.get(name)!, ts.ScriptTarget.ES2022))
    if (computedImport)
      return new Set(cjsSources.keys())
  }
  return reachable
}

async function emitHermesBytecodeVariants(options: {
  assets: AssetInfo[]
  scripts: RuntimePackageScriptManifest[]
  scenes: RuntimePackageSceneManifest[]
  plugins: RuntimePackagePluginManifest[]
  uiSurfaces: RuntimePackageUiSurfaceManifest[]
  storeMigrations: RuntimePackageStoreMigrationManifest[]
  sdkDir?: string
}): Promise<void> {
  const scriptAssets = new Map<string, string>()
  for (const asset of options.assets) {
    if (asset.type === 'scripts' && asset.content && !asset.name.toLowerCase().endsWith('.hbc')) {
      scriptAssets.set(asset.name, new TextDecoder().decode(asset.content))
    }
  }
  if (scriptAssets.size === 0)
    return

  const cjsFactories = new Map<string, string>()
  for (const [name, esmSource] of scriptAssets.entries()) {
    const cjs = ts.transpileModule(esmSource, {
      fileName: name,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText
    cjsFactories.set(name, cjs)
  }

  const entryRecords: Array<{
    assetName?: string
    variants?: Record<string, { assetName: string, version?: string, exportName?: string, runtimePackageId?: string, bundleName?: string, metadata?: Record<string, unknown> }>
  }> = [
    ...options.scripts,
    ...options.scenes,
    ...options.plugins,
    ...options.uiSurfaces,
    ...options.storeMigrations,
  ]
  const uniqueEntryNames = new Set<string>()
  for (const rec of entryRecords) {
    if (rec.assetName && scriptAssets.has(rec.assetName)) {
      uniqueEntryNames.add(rec.assetName)
    }
  }
  if (uniqueEntryNames.size === 0)
    return

  const tempDir = await mkdtemp(join(tmpdir(), 'qua-runtime-hbc-'))
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...(options.sdkDir ? { QUA_HERMES_AOT_SDK_DIR: options.sdkDir } : {}),
  }
  const run = buildRunner(process.cwd(), env)
  const emittedByEntry = new Map<string, { hbcAssetName: string, hbcVersion: number }>()

  try {
    for (const entryName of uniqueEntryNames) {
      const reachable = collectReachableModules(entryName, cjsFactories)
      const factoryEntries = [...cjsFactories]
        .filter(([key]) => reachable.has(key))
        .map(([key, body]) => `${JSON.stringify(key)}: function(exports, require, module) {\n${body}\n}`)
        .join(',\n')
      const hbcAssetName = replaceExtension(entryName, '.hbc')
      const bundledJs = `(() => {
  const shared = globalThis.__quaDirectSharedModules || globalThis.__quaNativeSharedModules || Object.create(null);
  const localFactories = {\n${factoryEntries}\n  };
  const cache = Object.create(null);
  const dirnameOf = (p) => {
    const idx = p.lastIndexOf('/');
    return idx >= 0 ? p.slice(0, idx) : '';
  };
  const resolveLocal = (fromDir, spec) => {
    const parts = fromDir ? fromDir.split('/') : [];
    for (const seg of spec.split('/')) {
      if (!seg || seg === '.') continue;
      if (seg === '..') {
        if (parts.length === 0) throw new Error('Runtime package import escapes package root: ' + spec);
        parts.pop();
      } else {
        parts.push(seg);
      }
    }
    const candidate = parts.join('/');
    if (Object.prototype.hasOwnProperty.call(localFactories, candidate)) return candidate;
    if (Object.prototype.hasOwnProperty.call(localFactories, candidate + '.js')) return candidate + '.js';
    return candidate;
  };
  const load = (fromDir, spec) => {
    if (typeof spec !== 'string') throw new Error('Invalid module specifier.');
    if (!spec.startsWith('./') && !spec.startsWith('../')) {
      if (Object.prototype.hasOwnProperty.call(shared, spec)) return shared[spec];
      throw new Error('Disallowed external runtime package import: ' + spec);
    }
    const key = resolveLocal(fromDir, spec);
    if (Object.prototype.hasOwnProperty.call(cache, key)) return cache[key].exports;
    const fn = localFactories[key];
    if (typeof fn !== 'function') throw new Error('Missing package-local module: ' + key);
    const mod = { exports: {} };
    cache[key] = mod;
    fn(mod.exports, (next) => load(dirnameOf(key), next), mod);
    return mod.exports;
  };
  const mod = { exports: {} };
  cache[${JSON.stringify(entryName)}] = mod;
  localFactories[${JSON.stringify(entryName)}](mod.exports, (next) => load(dirnameOf(${JSON.stringify(entryName)}), next), mod);
  return mod.exports;
})();\n`
      // Stack traces show this file name, and it must not vary between builds.
      const entryDir = join(tempDir, String(emittedByEntry.size))
      await mkdir(entryDir)
      const jsPath = join(entryDir, basename(replaceExtension(entryName, '.js')))
      const hbcPath = join(entryDir, 'module.hbc')
      await writeFile(jsPath, bundledJs, 'utf8')
      const { hbcVersion } = await compileHermesBytecode({
        root: process.cwd(),
        jsSourcePath: jsPath,
        hbcOutputPath: hbcPath,
        env,
        run,
      })
      const hbcBytes = await readFile(hbcPath)
      options.assets.push(createVirtualAsset('scripts', hbcAssetName, hbcBytes, 'application/octet-stream'))
      emittedByEntry.set(entryName, { hbcAssetName, hbcVersion })
    }
  }
  finally {
    await rm(tempDir, { recursive: true, force: true })
  }

  for (const rec of entryRecords) {
    if (!rec.assetName)
      continue
    const info = emittedByEntry.get(rec.assetName)
    if (!info)
      continue
    rec.variants = {
      ...(rec.variants || {}),
      [`hermes-hbc-${info.hbcVersion}`]: {
        assetName: info.hbcAssetName,
      },
    }
  }
}
