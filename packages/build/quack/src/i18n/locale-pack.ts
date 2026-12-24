import type {
  AssetInfo,
  AssetType,
  BundleManifest,
  CompressionAlgorithm,
  EncryptionAlgorithm,
  RuntimeLocalePackTargetManifest,
  RuntimePackageManifest,
  RuntimePackageScriptManifest,
  VersionCompatibility,
} from '../core/types'
import type { HermesBytecodeOption } from '../runtime-package/bytecode'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import { compileLocalizedQuaScriptModuleToTsAsync } from '@quajs/script-compiler'
import { isValidSemverVersion } from '@quajs/utils'
import ts from 'typescript'
import { AssetDetector } from '../assets/asset-detector'
import { findScriptEntry, manifestAssetKey, quaScriptAssetName } from '../assets/asset-keys'
import { MetadataGenerator } from '../assets/metadata'
import { QPKBundler } from '../bundlers/qpk-bundler'
import { addHermesBytecode, targetsNative } from '../runtime-package/bytecode'
import { computeAssetMerkleRoot } from '../security/merkle'

export interface LocalePackBuildOptions {
  source: string
  base: string
  baseSource?: string
  locale: string
  targets: RuntimeLocalePackTargetManifest[]
  output: string
  packageId?: string
  version?: string
  priority?: number
  compatibility?: VersionCompatibility
  compression?: {
    level?: number
    algorithm?: CompressionAlgorithm
  }
  encryption?: {
    enabled?: boolean
    algorithm?: EncryptionAlgorithm
    key?: string
  }
  ignore?: string[]
  signature?: RuntimePackageManifest['signature']
  /** Adds Hermes bytecode next to each script. On by default when the base package targets Native. */
  hermesAot?: HermesBytecodeOption
}

export interface LocalePackBuildResult {
  output: string
  manifest: BundleManifest
  assets: AssetInfo[]
}

interface CompiledLocaleAssets {
  assets: AssetInfo[]
  scripts: RuntimePackageScriptManifest[]
}

export async function buildLocalePack(options: LocalePackBuildOptions): Promise<LocalePackBuildResult> {
  const locale = normalizeLocale(options.locale)
  const source = resolve(options.source)
  const output = resolve(options.output)
  const baseManifest = await readBaseManifest(resolve(options.base))
  const compatibility = resolveLocalePackCompatibility(options.compatibility, baseManifest.runtimePackage?.compatibility || baseManifest.compatibility)
  const detector = new AssetDetector(options.ignore || [])
  const sourceAssets = await detector.discoverAssets(source)
  const baseSourceAssets = options.baseSource
    ? await detector.discoverAssets(resolve(options.baseSource))
    : []
  const baseCandidates = [...baseSourceAssets, ...sourceAssets]
  const localeSourceAssets = sourceAssets.filter(asset => asset.locales.map(normalizeLocale).includes(locale))
  const version = options.version || baseManifest.runtimePackage?.version || baseManifest.version || '1.0.0'
  const compiled = await compileLocaleAssets(localeSourceAssets, baseCandidates, baseManifest, locale, source, version)
  const assets = compiled.assets.filter(asset => !baseManifestHasSameLocaleAsset(baseManifest, asset, locale))

  if (assets.length === 0) {
    throw new Error(`No changed localized assets found for locale "${locale}".`)
  }

  const resourceTypes = unique(assets.map(asset => asset.type))
  const runtimePackage = createLocaleRuntimePackage({
    baseManifest,
    locale,
    version,
    options,
    resourceTypes,
    scripts: compiled.scripts.filter(script =>
      assets.some(asset => asset.type === 'scripts' && manifestAssetKey(asset, locale) === script.assetName),
    ),
  })
  const { runtimePackage: basePackage } = baseManifest
  assets.push(...await addHermesBytecode(assets, runtimePackage, options.hermesAot ?? (basePackage && targetsNative(basePackage))))
  const compression = {
    algorithm: options.compression?.algorithm || 'none' as CompressionAlgorithm,
    level: options.compression?.level ?? 0,
  }
  const encryption = {
    enabled: options.encryption?.enabled ?? false,
    algorithm: options.encryption?.enabled ? options.encryption?.algorithm || 'xor' as EncryptionAlgorithm : 'none' as EncryptionAlgorithm,
  }
  const manifest = new MetadataGenerator().generateManifest(assets, runtimePackage.id, {
    format: 'qpk',
    compression,
    encryption,
    compatibility,
    version: runtimePackage.version,
  })
  manifest.runtimePackage = withRuntimePackageIntegrity(runtimePackage, computeAssetMerkleRoot(assets))
  manifest.merkleRoot = manifest.runtimePackage.integrity?.hash

  const qpk = new QPKBundler([], encryption.algorithm, options.encryption?.key)
  await qpk.createBundle(assets, manifest, output, {
    compress: compression.algorithm !== 'none',
    encrypt: encryption.enabled,
    compressionLevel: compression.level,
  })

  return { output, manifest, assets }
}

async function readBaseManifest(basePath: string): Promise<BundleManifest> {
  if (basePath.toLowerCase().endsWith('.qpk')) {
    return (await new QPKBundler().readBundle(basePath)).manifest
  }
  return JSON.parse(await readFile(basePath, 'utf8')) as BundleManifest
}

async function compileLocaleAssets(
  assets: AssetInfo[],
  baseCandidates: AssetInfo[],
  baseManifest: BundleManifest,
  locale: string,
  projectRoot: string,
  version: string,
): Promise<CompiledLocaleAssets> {
  const compiled: AssetInfo[] = []
  const scripts: RuntimePackageScriptManifest[] = []
  const basePackage = baseManifest.runtimePackage
  const baseScripts = new Map(baseCandidates
    .filter(asset => asset.type === 'scripts' && asset.relativePath.toLowerCase().endsWith('.qs') && (asset.locales[0] || 'default') === 'default')
    .map(asset => [quaScriptAssetName(asset, 'default'), asset]))

  for (const asset of assets) {
    if (asset.type !== 'scripts' || !asset.relativePath.toLowerCase().endsWith('.qs')) {
      compiled.push(asset)
      continue
    }

    const assetName = quaScriptAssetName(asset, locale)
    const baseAsset = baseScripts.get(assetName)
    if (!baseAsset) {
      throw new Error(`Localized QuaScript "${asset.relativePath}" requires --base-source with "${assetName.replace(/\.js$/i, '.qs')}".`)
    }

    const moduleId = findScriptEntry(basePackage, assetName, baseScripts.keys())?.id
    if (basePackage && !moduleId)
      throw new Error(`Runtime package "${basePackage.id}" has no script "${assetName}", so "${asset.relativePath}" cannot localize it.`)
    const localizedSource = await readFile(asset.path, 'utf8')
    const baseSource = await readFile(baseAsset.path, 'utf8')
    const compiledTs = await compileLocalizedQuaScriptModuleToTsAsync({
      baseSource,
      localizedSource,
      locale,
      projectRoot,
      // The same id as the base script has, so saves and read progress still match after a locale change.
      moduleId: moduleId ?? assetName,
    })
    const output = ts.transpileModule(compiledTs, {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2020,
      },
    }).outputText
    const content = Buffer.from(output, 'utf8')
    const relativePath = asset.relativePath.replace(/\.qs$/i, '.js')

    compiled.push({
      ...asset,
      name: basename(relativePath),
      relativePath,
      size: content.length,
      hash: createHash('sha256').update(content).digest('hex'),
      mimeType: 'text/javascript',
      content,
    })
    if (moduleId) {
      scripts.push({
        id: moduleId,
        version,
        assetName,
      })
    }
  }

  return { assets: compiled, scripts }
}

function createLocaleRuntimePackage(input: {
  baseManifest: BundleManifest
  locale: string
  version: string
  options: LocalePackBuildOptions
  resourceTypes: AssetType[]
  scripts: RuntimePackageScriptManifest[]
}): RuntimePackageManifest {
  const runtimeTargetIds = input.options.targets
    .filter(target => target.kind === 'runtimePackage')
    .map(target => target.id)
  const id = input.options.packageId || defaultLocalePackPackageId(input.options.targets, input.locale)
  return {
    id,
    version: input.version,
    priority: input.options.priority ?? input.baseManifest.runtimePackage?.priority,
    compatibility: input.options.compatibility || input.baseManifest.runtimePackage?.compatibility || input.baseManifest.compatibility,
    dependencies: unique([
      ...(input.baseManifest.runtimePackage?.dependencies || []),
      ...runtimeTargetIds,
    ]),
    localePack: {
      locale: input.locale,
      targets: input.options.targets.map(target => ({ ...target })),
      resourceTypes: input.resourceTypes,
    },
    scripts: input.scripts.length > 0 ? input.scripts : undefined,
    signature: input.options.signature,
    metadata: {
      kind: 'locale-pack',
      ...(input.baseManifest.runtimePackage?.metadata || {}),
    },
  }
}

function defaultLocalePackPackageId(targets: RuntimeLocalePackTargetManifest[], locale: string): string {
  if (targets.length === 1) {
    return `${targets[0].id}.locale.${locale}`
  }
  const hash = createHash('sha1')
    .update(targets.map(target => `${target.kind}:${target.id}`).sort().join('|'))
    .digest('hex')
    .slice(0, 8)
  return `locale.${locale}.${hash}`
}

function baseManifestHasSameLocaleAsset(manifest: BundleManifest, asset: AssetInfo, locale: string): boolean {
  const key = manifestAssetKey(asset, locale)
  const record = manifest.assets[asset.type]?.[key]
  if (!record) {
    return false
  }
  const variant = record.variants?.[locale]
  if (variant) {
    return variant.hash === asset.hash
  }
  return record.locales?.map(normalizeLocale).includes(locale) && record.hash === asset.hash
}

function withRuntimePackageIntegrity(runtimePackage: RuntimePackageManifest, merkleRoot: string): RuntimePackageManifest {
  return {
    ...runtimePackage,
    integrity: {
      ...(runtimePackage.integrity || {}),
      algorithm: runtimePackage.integrity?.algorithm || 'sha256',
      hash: merkleRoot,
    },
  }
}

function normalizeLocale(locale: string): string {
  return locale.toLowerCase().replace(/_/g, '-')
}

function unique<T>(items: T[]): T[] {
  return Array.from(new Set(items))
}

function resolveLocalePackCompatibility(
  compatibility: VersionCompatibility | undefined,
  baseCompatibility: VersionCompatibility | undefined,
): VersionCompatibility {
  const resolved = {
    ...baseCompatibility,
    ...compatibility,
  }
  if (!resolved?.minGameVersion) {
    throw new Error('Locale pack runtime packages require compatibility.minGameVersion.')
  }
  if (!isValidSemverVersion(resolved.minGameVersion)) {
    throw new Error(`Invalid minGameVersion format: ${resolved.minGameVersion}`)
  }
  return { ...resolved }
}
