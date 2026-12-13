import type {
  AssetData,
  AssetInfo,
  AssetLocale,
  AssetManifest,
  AssetManifestRecord,
  AssetProcessingPlugin,
  AssetProvider,
  AssetQueryResult,
  AssetStorage,
  AssetType,
  LoadAssetOptions,
  MediaMetadata,
  StoredAsset,
  StoredBundle,
} from './types'
import { getBundleLogicalName } from './bundle-identity'
import { bytesToUtf8 } from './encoding'
import { createLocaleFallbackChain, findBestAssetRecord, findBestRankedAssetRecord, findBestTargetRankedAssetRecord, normalizeLocale } from './providers'
import { AssetNotFoundError } from './types'

interface AssetRoutingIndex {
  bundlesByKey: Map<string, StoredBundle>
  bundlesByName: Map<string, StoredBundle[]>
  activeKeys: Set<string>
  allBundles: StoredBundle[]
}

const KNOWN_ASSET_TYPES = new Set<AssetType>(['images', 'characters', 'audio', 'video', 'fonts', 'scripts', 'data'])

export class AssetManager {
  private storage: AssetStorage
  private processingPlugins = new Map<AssetType, AssetProcessingPlugin[]>()
  private defaultLocale: AssetLocale
  private provider?: AssetProvider
  private providerManifest?: AssetManifest
  private appVersion?: string
  private bundleIndex?: AssetRoutingIndex
  private assetAliases = new Map<string, string>()

  constructor(storage: AssetStorage, defaultLocale: AssetLocale = 'default', provider?: AssetProvider, appVersion?: string) {
    this.storage = storage
    this.defaultLocale = defaultLocale
    this.provider = provider
    this.appVersion = appVersion
  }

  setDefaultLocale(locale: AssetLocale): void {
    this.defaultLocale = locale
  }

  invalidateBundleIndex(): void {
    this.bundleIndex = undefined
  }

  upsertBundleIndex(bundle: StoredBundle): void {
    if (!this.bundleIndex) {
      return
    }
    const key = bundle.versionKey || bundle.name
    const logicalName = getBundleLogicalName(bundle)
    const isActive = bundle.active !== false
    if (isActive) {
      for (const [existingKey, candidate] of this.bundleIndex.bundlesByKey.entries()) {
        if (existingKey !== key && getBundleLogicalName(candidate) === logicalName && candidate.active) {
          const deactivated = { ...candidate, active: false }
          this.bundleIndex.bundlesByKey.set(existingKey, deactivated)
          this.bundleIndex.activeKeys.delete(existingKey)
          const idx = this.bundleIndex.allBundles.indexOf(candidate)
          if (idx !== -1) {
            this.bundleIndex.allBundles[idx] = deactivated
          }
        }
      }
    }
    const normalizedBundle = { ...bundle, active: isActive }
    const existing = this.bundleIndex.bundlesByKey.get(key)
    this.bundleIndex.bundlesByKey.set(key, normalizedBundle)
    if (isActive) {
      this.bundleIndex.activeKeys.add(key)
    }
    else {
      this.bundleIndex.activeKeys.delete(key)
    }
    if (existing) {
      const idx = this.bundleIndex.allBundles.indexOf(existing)
      if (idx !== -1) {
        this.bundleIndex.allBundles[idx] = normalizedBundle
      }
      else {
        this.bundleIndex.allBundles.push(normalizedBundle)
      }
    }
    else {
      this.bundleIndex.allBundles.push(normalizedBundle)
    }
    this.rebuildBundlesByName(this.bundleIndex)
  }

  removeBundleIndex(key: string): void {
    if (!this.bundleIndex) {
      return
    }
    const existing = this.bundleIndex.bundlesByKey.get(key)
    if (!existing) {
      this.bundleIndex = undefined
      return
    }
    this.bundleIndex.bundlesByKey.delete(key)
    this.bundleIndex.activeKeys.delete(key)
    this.bundleIndex.allBundles = this.bundleIndex.allBundles.filter(b => b !== existing)
    this.rebuildBundlesByName(this.bundleIndex)
  }

  setAssetAliases(aliases: Readonly<Record<string, string>>): void {
    this.assetAliases.clear()
    for (const [from, to] of Object.entries(aliases)) {
      if (from && to && from !== to) {
        this.assetAliases.set(from, to)
      }
    }
  }

  addAssetAlias(from: string, to: string): void {
    if (from && to && from !== to) {
      this.assetAliases.set(from, to)
    }
  }

  getAssetAliases(): Record<string, string> {
    return Object.fromEntries(this.assetAliases.entries())
  }

  registerProcessingPlugin(plugin: AssetProcessingPlugin): void {
    for (const type of plugin.supportedTypes) {
      if (!this.processingPlugins.has(type)) {
        this.processingPlugins.set(type, [])
      }
      this.processingPlugins.get(type)!.push(plugin)
    }
  }

  setProvider(provider?: AssetProvider): void {
    this.provider = provider
    this.providerManifest = undefined
    this.cleanup()
  }

  clearManifestCache(): void {
    this.providerManifest = undefined
  }

  async getAsset(
    type: AssetType,
    name: string,
    options: LoadAssetOptions = {},
  ): Promise<AssetData> {
    const result = await this.getAssetQueryResult(type, name, options)
    return toAssetData(result)
  }

  async getBytes(
    type: AssetType,
    name: string,
    options: LoadAssetOptions = {},
  ): Promise<Uint8Array> {
    const result = await this.getAssetQueryResult(type, name, options)
    return new Uint8Array(result.data)
  }

  async getText(
    type: AssetType,
    name: string,
    options: LoadAssetOptions = {},
  ): Promise<string> {
    const bytes = await this.getBytes(type, name, options)
    return bytesToUtf8(bytes)
  }

  async getJSON<T = unknown>(
    type: AssetType,
    name: string,
    options: LoadAssetOptions = {},
  ): Promise<T> {
    return JSON.parse(await this.getText(type, name, options)) as T
  }

  async getAssetBatch(
    type: AssetType,
    names: string[],
    options: LoadAssetOptions = {},
  ): Promise<Map<string, AssetData>> {
    const results = new Map<string, AssetData>()
    await Promise.allSettled(names.map(async (name) => {
      results.set(name, await this.getAsset(type, name, options))
    }))
    return results
  }

  async hasAsset(
    type: AssetType,
    name: string,
    options: LoadAssetOptions = {},
  ): Promise<boolean> {
    try {
      await this.getAssetQueryResult(type, name, options)
      return true
    }
    catch {
      return false
    }
  }

  async getMediaMetadata(
    type: AssetType,
    name: string,
    options: LoadAssetOptions = {},
  ): Promise<MediaMetadata | null> {
    return await this.getMediaMetadataInternal(type, name, options, 0)
  }

  private async getMediaMetadataInternal(
    type: AssetType,
    name: string,
    options: LoadAssetOptions,
    aliasDepth: number,
  ): Promise<MediaMetadata | null> {
    try {
      if ((this.processingPlugins.get(type)?.length ?? 0) === 0) {
        const locale = options.locale || this.defaultLocale
        const appVersion = options.appVersion || this.appVersion
        const ignoreCompatibility = options.ignoreCompatibility === true
        const providerRecord = options.bundleVersionKey ? null : await this.getProviderRecord(type, name, options)
        const manifestRecord = await this.findBundleManifestRecord(type, name, options, locale, appVersion, ignoreCompatibility)

        if (providerRecord && (!manifestRecord || isProviderRecordPreferred(providerRecord, manifestRecord as unknown as StoredAsset, locale, appVersion))) {
          return providerRecord.mediaMetadata || null
        }
        if (manifestRecord) {
          return manifestRecord.mediaMetadata || null
        }
        if (!options.bundleVersionKey && aliasDepth < 4) {
          const aliasTarget = this.resolveAssetAlias(type, name)
          if (aliasTarget) {
            return await this.getMediaMetadataInternal(aliasTarget.type, aliasTarget.name, options, aliasDepth + 1)
          }
        }
      }

      const result = await this.getAssetQueryResult(type, name, options)
      return result.asset.mediaMetadata || null
    }
    catch {
      return null
    }
  }

  cleanup(): void {
    this.bundleIndex = undefined
  }

  getCacheStats(): Record<string, never> {
    return {}
  }

  clearAssetCache(_assetId: string): void {}

  async preloadAssets(requests: Array<{
    type: AssetType
    name: string
    options?: LoadAssetOptions
  }>): Promise<void> {
    await Promise.allSettled(requests.map(({ type, name, options }) =>
      this.getAssetQueryResult(type, name, options),
    ))
  }

  private async getAssetQueryResult(
    type: AssetType,
    name: string,
    options: LoadAssetOptions = {},
    aliasDepth = 0,
  ): Promise<AssetQueryResult> {
    const locale = options.locale || this.defaultLocale
    const bundleName = options.bundleName
    const appVersion = options.appVersion || this.appVersion
    const providerRecord = options.bundleVersionKey ? null : await this.getProviderRecord(type, name, options)
    let asset: StoredAsset | undefined

    const ignoreCompatibility = options.ignoreCompatibility === true
    if (options.bundleVersionKey && !bundleName && !options.targetPackageId) {
      const assets = await this.storage.findAssets({
        bundleVersionKey: options.bundleVersionKey,
        type,
        name,
      })
      asset = findBestRankedAssetRecord(assets, locale, appVersion, ignoreCompatibility)
    }
    else if (options.targetPackageId) {
      const assets = await this.storage.findAssets({ type, name, bundleVersionKey: options.bundleVersionKey })
      const index = await this.ensureBundleIndexForAssets(assets)
      asset = this.findBestTargetLocaleMatch(assets, index, options.targetPackageId, locale, appVersion, options.bundleVersionKey, ignoreCompatibility)
    }
    else if (bundleName) {
      const assets = await this.storage.findAssets({
        bundleName,
        bundleVersionKey: options.bundleVersionKey,
        type,
        name,
      })
      const index = await this.ensureBundleIndexForAssets(assets)
      asset = this.findBestBundleLocaleMatch(assets, index, bundleName, locale, appVersion, options.bundleVersionKey, ignoreCompatibility)
    }
    else {
      const assets = await this.storage.findAssets({ type, name })
      const index = await this.ensureBundleIndexForAssets(assets)
      asset = this.findBestLocaleMatch(assets, index, locale, appVersion, ignoreCompatibility)
    }

    if (providerRecord && isProviderRecordPreferred(providerRecord, asset, locale, appVersion)) {
      return await this.getProviderAsset(providerRecord)
    }

    if (!asset) {
      const aliasTarget = !options.bundleVersionKey && aliasDepth < 4 ? this.resolveAssetAlias(type, name) : undefined
      if (aliasTarget) {
        return await this.getAssetQueryResult(aliasTarget.type, aliasTarget.name, options, aliasDepth + 1)
      }
      throw new AssetNotFoundError(type, name)
    }

    const processedAsset = await this.processAsset(asset)
    return {
      asset: processedAsset,
      data: new Uint8Array(processedAsset.data),
      fromCache: true,
    }
  }

  private resolveAssetAlias(type: AssetType, name: string): { type: AssetType, name: string } | undefined {
    const typedKey = `${type}/${name}`
    const mapped = this.assetAliases.get(typedKey) ?? this.assetAliases.get(name)
    if (!mapped) {
      return undefined
    }
    const slashIndex = mapped.indexOf('/')
    if (slashIndex > 0) {
      const maybeType = mapped.slice(0, slashIndex) as AssetType
      if (KNOWN_ASSET_TYPES.has(maybeType)) {
        return { type: maybeType, name: mapped.slice(slashIndex + 1) }
      }
    }
    return { type, name: mapped }
  }

  private async getBundleIndex(forceRefresh = false): Promise<AssetRoutingIndex> {
    if (this.bundleIndex && !forceRefresh) {
      return this.bundleIndex
    }
    const allBundles = await this.storage.getAllBundles()
    const bundlesByKey = new Map<string, StoredBundle>()
    const activeKeys = new Set<string>()
    for (const bundle of allBundles) {
      const key = bundle.versionKey || bundle.name
      bundlesByKey.set(key, bundle)
      if (bundle.active) {
        activeKeys.add(key)
      }
    }
    const index: AssetRoutingIndex = {
      bundlesByKey,
      bundlesByName: new Map(),
      activeKeys,
      allBundles,
    }
    this.rebuildBundlesByName(index)
    this.bundleIndex = index
    return index
  }

  private rebuildBundlesByName(index: AssetRoutingIndex): void {
    index.bundlesByName.clear()
    for (const bundle of index.allBundles) {
      const keys = new Set<string>()
      keys.add(bundle.name)
      if (bundle.logicalName)
        keys.add(bundle.logicalName)
      if (bundle.versionKey)
        keys.add(bundle.versionKey)
      for (const nameKey of keys) {
        const list = index.bundlesByName.get(nameKey)
        if (list) {
          list.push(bundle)
        }
        else {
          index.bundlesByName.set(nameKey, [bundle])
        }
      }
    }
  }

  private async ensureBundleIndexForAssets(assets: readonly StoredAsset[]): Promise<AssetRoutingIndex> {
    let index = await this.getBundleIndex()
    if (assets.length > 0) {
      const hasUnindexedBundle = assets.some((asset) => {
        const key = asset.bundleVersionKey || asset.bundleName
        return Boolean(key && asset.bundleVersionKey && !index.bundlesByKey.has(key))
      })
      if (hasUnindexedBundle) {
        index = await this.getBundleIndex(true)
      }
    }
    return index
  }

  private async getProviderRecord(
    type: AssetType,
    name: string,
    options: LoadAssetOptions,
  ): Promise<AssetManifestRecord | null> {
    if (!this.provider)
      return null

    const manifest = await this.getProviderManifest()
    const records = options.targetPackageId
      ? manifest.assets.filter(record => record.runtimePackageId === options.targetPackageId)
      : manifest.assets
    const record = findBestAssetRecord(
      records,
      type,
      name,
      options.locale || this.defaultLocale,
      options.bundleName,
      options.appVersion || this.appVersion,
    )

    return record || null
  }

  private async getProviderAsset(
    record: AssetManifestRecord,
  ): Promise<AssetQueryResult> {
    const provider = this.provider
    if (!provider) {
      throw new AssetNotFoundError(record.type, record.name)
    }
    const providerResult = await provider.getAsset(record.id, record)
    const now = Date.now()
    const data = providerResult instanceof Uint8Array
      ? providerResult
      : providerResult.data
    const asset: StoredAsset = {
      id: record.id,
      bundleName: record.bundleName || provider.mode,
      logicalBundleName: record.bundleName || provider.mode,
      bundleVersionKey: record.bundleVersionKey,
      name: record.name,
      type: record.type,
      locale: record.locale || 'default',
      data: new Uint8Array(data),
      hash: record.hash || (providerResult instanceof Uint8Array ? '' : providerResult.hash || ''),
      mimeType: record.mimeType || (providerResult instanceof Uint8Array ? undefined : providerResult.mimeType),
      size: record.size ?? data.byteLength,
      version: record.version || 1,
      bundleVersion: record.bundleVersion,
      mtime: record.mtime || now,
      path: record.path,
      createdAt: now,
      lastAccessed: now,
      mediaMetadata: record.mediaMetadata,
      compatibility: record.compatibility,
      runtimePackageId: record.runtimePackageId,
      bundlePriority: record.bundlePriority,
      loadedAt: record.loadedAt,
    }

    const processedAsset = await this.processAsset(asset)
    return {
      asset: processedAsset,
      data: new Uint8Array(processedAsset.data),
      fromCache: false,
    }
  }

  private async getProviderManifest(): Promise<AssetManifest> {
    if (!this.providerManifest) {
      this.providerManifest = await this.provider!.getManifest()
    }
    return this.providerManifest
  }

  private findBestLocaleMatch(
    assets: StoredAsset[],
    index: AssetRoutingIndex,
    preferredLocale: AssetLocale,
    appVersion?: string,
    ignoreCompatibility = false,
  ): StoredAsset | undefined {
    return findBestRankedAssetRecord(filterActiveBundleAssets(assets, index), preferredLocale, appVersion, ignoreCompatibility)
  }

  private findBestBundleLocaleMatch(
    assets: StoredAsset[],
    index: AssetRoutingIndex,
    bundleName: string,
    preferredLocale: AssetLocale,
    appVersion?: string,
    bundleVersionKey?: string,
    ignoreCompatibility = false,
  ): StoredAsset | undefined {
    if (bundleVersionKey) {
      return findBestRankedAssetRecord(assets, preferredLocale, appVersion, ignoreCompatibility)
    }

    const activeBundle = this.selectActiveBundle(index, bundleName)
    if (activeBundle?.versionKey) {
      const activeAssets = assets.filter(asset => asset.bundleVersionKey === activeBundle.versionKey)
      return findBestRankedAssetRecord(activeAssets, preferredLocale, appVersion, ignoreCompatibility)
    }

    return findBestRankedAssetRecord(assets, preferredLocale, appVersion, ignoreCompatibility)
  }

  private findBestTargetLocaleMatch(
    assets: StoredAsset[],
    index: AssetRoutingIndex,
    targetPackageId: string,
    preferredLocale: AssetLocale,
    appVersion?: string,
    bundleVersionKey?: string,
    ignoreCompatibility = false,
  ): StoredAsset | undefined {
    const fallbackChain = createLocaleFallbackChain(preferredLocale)
    const candidates = assets.filter((asset) => {
      const bundle = index.bundlesByKey.get(asset.bundleVersionKey || asset.bundleName)
      if (!bundleVersionKey && index.activeKeys.size > 0 && asset.bundleVersionKey && !index.activeKeys.has(asset.bundleVersionKey)) {
        return false
      }
      if (asset.runtimePackageId === targetPackageId) {
        return true
      }
      const localePack = bundle?.manifest.runtimePackage?.localePack
      if (!localePack || !fallbackChain.includes(normalizeLocale(localePack.locale))) {
        return false
      }
      return localePack.targets.some(target =>
        target.kind === 'runtimePackage'
        && target.id === targetPackageId,
      )
    })
    return findBestTargetRankedAssetRecord(candidates, preferredLocale, appVersion, ignoreCompatibility)
  }

  private selectActiveBundle(index: AssetRoutingIndex, bundleName: string): StoredBundle | undefined {
    const matches = index.bundlesByName.get(bundleName) || []
    const active = matches.filter(bundle => bundle.active)
    return active[0] || matches[0]
  }

  private async processAsset(asset: StoredAsset): Promise<StoredAsset> {
    const plugins = this.processingPlugins.get(asset.type) || []
    let processedAsset = asset

    for (const plugin of plugins) {
      processedAsset = await plugin.processAsset(processedAsset)
    }

    return processedAsset
  }

  private async findBundleManifestRecord(
    type: AssetType,
    name: string,
    options: LoadAssetOptions,
    locale: AssetLocale,
    appVersion?: string,
    ignoreCompatibility = false,
  ): Promise<AssetManifestRecord | undefined> {
    const index = await this.getBundleIndex()
    if (index.allBundles.length === 0) {
      return undefined
    }
    const fallbackChain = createLocaleFallbackChain(locale)
    const candidateBundles = index.allBundles.filter((bundle) => {
      if (options.bundleVersionKey) {
        if (bundle.versionKey !== options.bundleVersionKey && bundle.name !== options.bundleVersionKey) {
          return false
        }
      }
      else if (index.activeKeys.size > 0 && bundle.versionKey && !index.activeKeys.has(bundle.versionKey)) {
        return false
      }
      if (options.bundleName) {
        const logicalName = bundle.logicalName || bundle.manifest?.name
        if (bundle.name !== options.bundleName && logicalName !== options.bundleName && bundle.versionKey !== options.bundleName) {
          return false
        }
      }
      if (options.targetPackageId) {
        const pkgId = bundle.runtimePackageId || bundle.manifest?.runtimePackage?.id
        if (pkgId !== options.targetPackageId) {
          const localePack = bundle.manifest?.runtimePackage?.localePack
          const matchesLocalePack = Boolean(
            localePack
            && fallbackChain.includes(normalizeLocale(localePack.locale))
            && localePack.targets.some(t => t.kind === 'runtimePackage' && t.id === options.targetPackageId),
          )
          if (!matchesLocalePack) {
            return false
          }
        }
      }
      return true
    })

    const records: AssetManifestRecord[] = []
    for (const bundle of candidateBundles) {
      const group = bundle.manifest?.assets?.[type]
      if (!group) {
        continue
      }
      for (const [key, info] of Object.entries(group)) {
        if (!matchesBundleManifestAssetName(info, key, name)) {
          continue
        }
        records.push(...expandBundleManifestRecords(bundle, type, key, info))
      }
    }

    if (records.length === 0) {
      return undefined
    }
    return options.targetPackageId
      ? findBestTargetRankedAssetRecord(records, locale, appVersion, ignoreCompatibility)
      : findBestRankedAssetRecord(records, locale, appVersion, ignoreCompatibility)
  }
}

function matchesBundleManifestAssetName(asset: AssetInfo, key: string, name: string): boolean {
  return key === name
    || asset.name === name
    || asset.path === name
    || asset.relativePath === name
    || asset.path?.endsWith(`/${name}`) === true
    || asset.relativePath?.endsWith(`/${name}`) === true
}

function expandBundleManifestRecords(
  bundle: StoredBundle,
  type: AssetType,
  key: string,
  asset: AssetInfo,
): AssetManifestRecord[] {
  const records: AssetManifestRecord[] = []
  const variants = Object.entries(asset.variants || {})
  const variantLocales = new Set<AssetLocale>()
  for (const [locale, variant] of variants) {
    const variantLocale = variant.locale || locale
    variantLocales.add(variantLocale)
    records.push(toBundleManifestRecord(bundle, type, key, {
      ...asset,
      ...variant,
      name: asset.name,
      type,
      locales: [variantLocale],
      compatibility: variant.compatibility || asset.compatibility,
      mediaMetadata: variant.mediaMetadata || asset.mediaMetadata,
      mimeType: variant.mimeType || asset.mimeType,
    }, variantLocale))
  }
  const baseLocales = (asset.locales?.length ? asset.locales : [bundle.manifest.defaultLocale || 'default'])
    .filter(locale => !variantLocales.has(locale))
  for (const locale of baseLocales) {
    records.push(toBundleManifestRecord(bundle, type, key, asset, locale))
  }
  return records
}

function toBundleManifestRecord(
  bundle: StoredBundle,
  type: AssetType,
  key: string,
  asset: AssetInfo,
  locale: AssetLocale,
): AssetManifestRecord {
  const assetName = asset.name || key
  const path = asset.path || asset.relativePath || assetName
  return {
    id: `${bundle.versionKey || bundle.name}:${locale}:${type}:${path}`,
    bundleName: bundle.name,
    logicalBundleName: bundle.logicalName || bundle.manifest.name || bundle.name,
    bundleVersionKey: bundle.versionKey,
    name: assetName,
    type,
    locale,
    path,
    hash: asset.hash,
    size: asset.size,
    version: asset.version,
    bundleVersion: bundle.version,
    mtime: asset.mtime,
    mimeType: asset.mimeType,
    mediaMetadata: asset.mediaMetadata,
    compatibility: asset.compatibility || bundle.compatibility || bundle.manifest.compatibility,
    runtimePackageId: bundle.runtimePackageId || bundle.manifest.runtimePackage?.id,
    bundlePriority: bundle.priority,
    loadedAt: bundle.loadedAt,
  }
}

function toAssetData(result: AssetQueryResult): AssetData {
  return {
    id: result.asset.id,
    type: result.asset.type,
    name: result.asset.name,
    bundleName: result.asset.bundleName,
    logicalBundleName: result.asset.logicalBundleName,
    bundleVersionKey: result.asset.bundleVersionKey,
    locale: result.asset.locale,
    data: new Uint8Array(result.data),
    hash: result.asset.hash,
    mimeType: result.asset.mimeType,
    mediaMetadata: result.asset.mediaMetadata,
    size: result.asset.size,
    version: result.asset.version,
    bundleVersion: result.asset.bundleVersion,
    mtime: result.asset.mtime,
    fromCache: result.fromCache,
    path: result.asset.path,
    compatibility: result.asset.compatibility,
    runtimePackageId: result.asset.runtimePackageId,
    bundlePriority: result.asset.bundlePriority,
    loadedAt: result.asset.loadedAt,
  }
}

function isProviderRecordPreferred(
  providerRecord: AssetManifestRecord,
  storageAsset: StoredAsset | undefined,
  locale: AssetLocale,
  appVersion?: string,
): boolean {
  if (!storageAsset) {
    return true
  }
  return findBestRankedAssetRecord([providerRecord, storageAsset], locale, appVersion) === providerRecord
}

function filterActiveBundleAssets(assets: StoredAsset[], index: AssetRoutingIndex): StoredAsset[] {
  if (index.allBundles.length === 0 || index.activeKeys.size === 0) {
    return assets
  }
  return assets.filter(asset => !asset.bundleVersionKey || index.activeKeys.has(asset.bundleVersionKey))
}
