import type {
  AssetChange,
  AssetChangeListener,
  AssetData,
  AssetFetchResult,
  AssetFindCriteria,
  AssetManifest,
  AssetManifestRecord,
  AssetProvider,
  AssetRuntimeAdapter,
  AssetStorage,
  BundleIdentity,
  BundleLoadProgress,
  LoadBundleOptions,
  QuaAssetsConfig,
  StoredAsset,
  StoredBundle,
} from '@quajs/assets'
import type { Table } from 'dexie'
import {
  compareStoredBundles,
  findBestRankedAssetRecord,
  getBundleLogicalName,
  getBundleStorageKey,
  isBundleIdentityMatch,
  QuaAssets,
  selectBestStoredBundle,
} from '@quajs/assets'
import Dexie from 'dexie'

export interface WebAssetsAdapterOptions {
  databaseName?: string
  databaseVersion?: number
  fetcher?: typeof fetch
  now?: () => number
  storage?: AssetStorage
}

/** Persistent byte storage shared by engine and renderer assets; no in-memory mirror. */
export function createWebAssetStorage(options: Pick<WebAssetsAdapterOptions, 'databaseName' | 'databaseVersion'> = {}): AssetStorage {
  return new IndexedDBAssetStorage(options.databaseName, options.databaseVersion) as unknown as AssetStorage
}

export interface WebAssetObjectUrlHandle {
  url: string
  revoke: () => void
}

export function createWebAssetsAdapter(options: WebAssetsAdapterOptions = {}): AssetRuntimeAdapter {
  const fetcher = options.fetcher || globalThis.fetch.bind(globalThis)
  return {
    name: 'web',
    storage: options.storage || createWebAssetStorage(options),
    fetcher: {
      async fetchBytes(url, fetchOptions = {}): Promise<AssetFetchResult> {
        return await withRequestDeadline(fetchOptions.signal, fetchOptions.timeout, async (signal, touch) => {
          const response = await fetcher(url, {
            cache: fetchOptions.cache === false ? 'no-cache' : 'default',
            signal,
          })
          touch()
          if (!response.ok) {
            throw new Error(`Failed to fetch ${url}: ${response.status} ${response.statusText}`)
          }

          const length = Number(response.headers.get('content-length') || 0)
          const encoding = response.headers.get('content-encoding')
          const total = (!encoding || encoding === 'identity') && Number.isFinite(length) && length > 0 ? length : 0
          if (!response.body || !fetchOptions.onProgress) {
            const data = new Uint8Array(await response.arrayBuffer())
            fetchOptions.onProgress?.(data.byteLength, total)
            return {
              data,
              mimeType: response.headers.get('content-type') || undefined,
              size: data.byteLength,
            }
          }

          const reader = response.body.getReader()
          const chunks: Uint8Array[] = []
          let loaded = 0
          try {
            while (true) {
              const { done, value } = await reader.read()
              touch()
              if (done)
                break
              chunks.push(value)
              loaded += value.byteLength
              fetchOptions.onProgress(loaded, total)
            }
          }
          catch (error) {
            await reader.cancel(error).catch(() => {})
            throw error
          }
          finally {
            reader.releaseLock()
          }

          return {
            data: concatBytes(chunks),
            mimeType: response.headers.get('content-type') || undefined,
            size: loaded,
          }
        })
      },
      async fetchJSON<T = unknown>(url: string, options: { cache?: boolean, signal?: unknown, timeout?: number } = {}): Promise<T> {
        return await withRequestDeadline(options.signal, options.timeout, async (signal) => {
          const response = await fetcher(url, {
            cache: options.cache === false ? 'no-cache' : 'default',
            signal,
          })
          if (!response.ok) {
            throw new Error(`Failed to fetch JSON ${url}: ${response.status} ${response.statusText}`)
          }
          return await response.json() as T
        })
      },
    },
    crypto: {
      async sha256(data) {
        const hash = await crypto.subtle.digest('SHA-256', toArrayBuffer(data))
        return Array.from(new Uint8Array(hash)).map(byte => byte.toString(16).padStart(2, '0')).join('')
      },
    },
    codec: {
      lzmaDecompress: decompressLzma,
    },
    now: options.now,
  }
}

/** Decodes on this thread: the package's main entry starts a worker from a URL that bundlers do not emit. */
async function decompressLzma(data: Uint8Array): Promise<Uint8Array> {
  const imported = await import('lzma-web/dist/lzma_worker.js')
  // Bundlers expose this CommonJS file either as named exports or only as the default one.
  const decompress = imported.decompress ?? imported.default.decompress
  const result = await new Promise<string | ArrayLike<number>>((resolve, reject) => {
    decompress(data, (output, error) => error ? reject(error) : resolve(output))
  })
  return typeof result === 'string' ? new TextEncoder().encode(result) : Uint8Array.from(result)
}

async function withRequestDeadline<T>(
  signal: unknown,
  timeout: number | undefined,
  task: (signal: AbortSignal | undefined, touch: () => void) => Promise<T>,
): Promise<T> {
  const caller = signal as AbortSignal | undefined
  if (!timeout)
    return await task(caller, () => {})
  const controller = new AbortController()
  const abort = () => controller.abort(caller?.reason)
  if (caller?.aborted)
    abort()
  else caller?.addEventListener('abort', abort, { once: true })
  let timer: ReturnType<typeof setTimeout> | undefined
  // Large packs on slow connections may take minutes. Time out inactivity,
  // not a healthy transfer whose chunks keep arriving.
  const touch = () => {
    clearTimeout(timer)
    timer = setTimeout(() => controller.abort(new Error('Resource request timed out')), timeout)
  }
  touch()
  try {
    return await task(controller.signal, touch)
  }
  finally {
    clearTimeout(timer)
    caller?.removeEventListener('abort', abort)
  }
}

export function createWebAssets(config: Omit<QuaAssetsConfig, 'adapter'> & {
  adapter?: AssetRuntimeAdapter
  web?: WebAssetsAdapterOptions
}): QuaAssets {
  return new QuaAssets({
    ...config,
    adapter: config.adapter || createWebAssetsAdapter(config.web),
  })
}

export interface WebAssetRuntimeProgress extends BundleLoadProgress {
  bundleIndex: number
  bundleCount: number
}

export interface WebInitialBundle {
  filename: string
  expected: BundleIdentity
}

export interface WebAssetRuntimeConfig extends Omit<QuaAssetsConfig, 'adapter'> {
  adapter?: AssetRuntimeAdapter
  web?: WebAssetsAdapterOptions
  initialBundles?: string | WebInitialBundle | readonly (string | WebInitialBundle)[]
  initialBundleOptions?: LoadBundleOptions
  onProgress?: (progress: WebAssetRuntimeProgress) => void
}

export async function createWebAssetRuntime(config: WebAssetRuntimeConfig): Promise<QuaAssets> {
  const { initialBundles, initialBundleOptions, onProgress, ...assetsConfig } = config
  const assets = createWebAssets(assetsConfig)
  await assets.initialize()
  const bundleList = normalizeBundleList(initialBundles)
  for (let index = 0; index < bundleList.length; index++) {
    const entry = bundleList[index]
    const bundleName = typeof entry === 'string' ? entry : entry.filename
    await assets.loadBundle(bundleName, {
      ...initialBundleOptions,
      expected: typeof entry === 'string' ? initialBundleOptions?.expected : entry.expected,
      onProgress: (loaded, total) => {
        initialBundleOptions?.onProgress?.(loaded, total)
      },
      onState: (state) => {
        initialBundleOptions?.onState?.(state)
        onProgress?.({ ...state, bundleIndex: index, bundleCount: bundleList.length })
      },
    })
  }
  return assets
}

export interface ViteDevAssetRuntimeConfig extends WebAssetRuntimeConfig {
  hmr?: DevVfsAssetProviderOptions['hmr']
  fetcher?: typeof fetch
  manifestUrl?: string
  assetBaseUrl?: string
}

export async function createViteDevAssetRuntime(options: ViteDevAssetRuntimeConfig = {}): Promise<QuaAssets> {
  const provider = createDevVfsProvider({
    manifestUrl: options.manifestUrl,
    assetBaseUrl: options.assetBaseUrl,
    hmr: options.hmr,
    fetcher: options.fetcher,
  })
  return await createWebAssetRuntime({
    ...options,
    provider,
    web: {
      databaseName: 'QuaAssetsDev',
      ...options.web,
      fetcher: options.web?.fetcher || options.fetcher,
    },
  })
}

export async function getBlob(assets: QuaAssets, type: Parameters<QuaAssets['getAsset']>[0], name: string, options?: Parameters<QuaAssets['getAsset']>[2]): Promise<Blob> {
  return assetDataToBlob(await assets.getAsset(type, name, options))
}

export async function getBlobURL(assets: QuaAssets, type: Parameters<QuaAssets['getAsset']>[0], name: string, options?: Parameters<QuaAssets['getAsset']>[2]): Promise<string> {
  const asset = await assets.getAsset(type, name, options)
  return createObjectURL(asset)
}

export function assetDataToBlob(assetData: AssetData): Blob {
  return new Blob([toArrayBuffer(assetData.data)], { type: assetData.mimeType || 'application/octet-stream' })
}

export function createObjectURL(assetData: AssetData): string {
  return URL.createObjectURL(assetDataToBlob(assetData))
}

export function createObjectURLHandle(assetData: AssetData): WebAssetObjectUrlHandle {
  const url = createObjectURL(assetData)
  return {
    url,
    revoke: () => revokeObjectURL(url),
  }
}

export function revokeObjectURL(url: string): void {
  URL.revokeObjectURL(url)
}

export interface DevVfsAssetProviderOptions {
  manifestUrl?: string
  assetBaseUrl?: string
  hmr?: {
    on: (event: string, listener: (change: AssetChange) => void) => void
    off?: (event: string, listener: (change: AssetChange) => void) => void
  }
  fetcher?: typeof fetch
}

export class DevVfsAssetProvider implements AssetProvider {
  mode = 'dev-vfs' as const
  private manifestUrl: string
  private assetBaseUrl: string
  private hmr?: DevVfsAssetProviderOptions['hmr']
  private fetcher: typeof fetch
  private manifest: AssetManifest | null = null
  private recordsById = new Map<string, AssetManifestRecord>()

  constructor(options: DevVfsAssetProviderOptions = {}) {
    this.manifestUrl = options.manifestUrl || '/@qua-assets/manifest.json'
    this.assetBaseUrl = options.assetBaseUrl || '/@qua-assets/'
    this.hmr = options.hmr
    this.fetcher = options.fetcher || globalThis.fetch.bind(globalThis)
  }

  async init(): Promise<void> {
    await this.refreshManifest()
  }

  async getManifest(): Promise<AssetManifest> {
    if (!this.manifest) {
      await this.refreshManifest()
    }
    return this.manifest!
  }

  async getAsset(id: string, record?: AssetManifestRecord): Promise<AssetData> {
    const assetRecord = record || this.recordsById.get(id)
    if (!assetRecord) {
      throw new Error(`Asset not found in dev VFS manifest: ${id}`)
    }
    const response = await this.fetcher(this.getAssetUrl(assetRecord), { cache: 'no-cache' })
    if (!response.ok) {
      throw new Error(`Failed to fetch dev VFS asset ${id}: ${response.status} ${response.statusText}`)
    }
    const data = new Uint8Array(await response.arrayBuffer())
    return {
      id: assetRecord.id,
      type: assetRecord.type,
      name: assetRecord.name,
      bundleName: assetRecord.bundleName || this.mode,
      locale: assetRecord.locale || 'default',
      data,
      hash: assetRecord.hash,
      mimeType: assetRecord.mimeType || response.headers.get('content-type') || undefined,
      mediaMetadata: assetRecord.mediaMetadata,
      size: assetRecord.size ?? data.byteLength,
      version: assetRecord.version || 1,
      mtime: assetRecord.mtime || Date.now(),
      fromCache: false,
    }
  }

  watch(listener: AssetChangeListener): () => void {
    if (!this.hmr)
      return () => {}

    const handler = (change: AssetChange) => {
      this.applyManifestChange(change)
      listener(change)
    }
    this.hmr.on('qua-assets:update', handler)
    return () => this.hmr?.off?.('qua-assets:update', handler)
  }

  private async refreshManifest(): Promise<void> {
    const response = await this.fetcher(this.manifestUrl, { cache: 'no-cache' })
    if (!response.ok) {
      throw new Error(`Failed to fetch dev VFS manifest: ${response.status} ${response.statusText}`)
    }
    this.setManifest(await response.json() as AssetManifest)
  }

  private setManifest(manifest: AssetManifest): void {
    this.manifest = manifest
    this.recordsById.clear()
    for (const record of manifest.assets) {
      this.recordsById.set(record.id, record)
    }
  }

  private applyManifestChange(change: AssetChange): void {
    if (!this.manifest)
      return
    if (change.type === 'removed') {
      this.recordsById.delete(change.assetId)
      this.manifest.assets = this.manifest.assets.filter(record => record.id !== change.assetId)
      return
    }
    if (!change.record)
      return
    const index = this.manifest.assets.findIndex(record => record.id === change.assetId)
    if (index === -1) {
      this.manifest.assets.push(change.record)
    }
    else {
      this.manifest.assets[index] = change.record
    }
    this.recordsById.set(change.assetId, change.record)
  }

  private getAssetUrl(record: AssetManifestRecord): string {
    if (/^https?:\/\//.test(record.path) || record.path.startsWith('/')) {
      return record.path
    }
    return `${this.assetBaseUrl.replace(/\/$/, '')}/${record.path.replace(/^\//, '')}`
  }
}

export function createDevVfsProvider(options?: DevVfsAssetProviderOptions): DevVfsAssetProvider {
  return new DevVfsAssetProvider(options)
}

function normalizeBundleList(bundles: WebAssetRuntimeConfig['initialBundles']): (string | WebInitialBundle)[] {
  if (!bundles)
    return []
  return Array.isArray(bundles) ? [...bundles] : [bundles as string | WebInitialBundle]
}

type IndexedAsset = StoredAsset & { lookupKeys: string[] }

class IndexedDBAssetStorage extends Dexie {
  assets!: Table<IndexedAsset, string>
  bundles!: Table<StoredBundle, string>

  constructor(databaseName = 'QuaAssetsDB', version = 3) {
    super(databaseName)
    this.version(version).stores({
      assets: 'id, bundleName, logicalBundleName, bundleVersionKey, name, type, locale, hash, version, lastAccessed, createdAt, size, [lastAccessed+size], *lookupKeys',
      bundles: 'versionKey, name, logicalName, version, buildNumber, hash, lastUpdated, createdAt, active',
    }).upgrade(transaction => transaction.table('assets').toCollection().modify((asset) => {
      asset.lookupKeys = assetLookupKeys(asset)
    }))
  }

  async storeAsset(asset: StoredAsset): Promise<void> {
    await this.assets.put({ ...asset, lookupKeys: assetLookupKeys(asset), lastAccessed: Date.now() })
  }

  async storeAssets(assets: StoredAsset[]): Promise<void> {
    const now = Date.now()
    // Bound IndexedDB structured-clone work; bulkPut of a whole QPK duplicates
    // all of its bytes while the deserialized archive is still alive.
    let batch: IndexedAsset[] = []
    let bytes = 0
    for (const asset of assets) {
      if (batch.length && bytes + asset.data.byteLength > 8 * 1024 * 1024) {
        await this.assets.bulkPut(batch)
        batch = []
        bytes = 0
      }
      batch.push({ ...asset, lookupKeys: assetLookupKeys(asset), lastAccessed: now })
      bytes += asset.data.byteLength
    }
    if (batch.length)
      await this.assets.bulkPut(batch)
  }

  async hasAssets(ids: readonly string[]): Promise<boolean> {
    if (ids.length === 0)
      return true
    return (await this.assets.where('id').anyOf([...ids]).primaryKeys()).length === new Set(ids).size
  }

  async commitBundle(bundle: StoredBundle, assets: StoredAsset[]): Promise<void> {
    await this.transaction('rw', this.bundles, this.assets, async () => {
      await this.storeAssets(assets)
      await this.storeBundle(bundle)
    })
  }

  async getAsset(id: string): Promise<StoredAsset | undefined> {
    const asset = await this.assets.get(id)
    if (asset) {
      await this.assets.put({ ...asset, lookupKeys: assetLookupKeys(asset), lastAccessed: Date.now() })
    }
    return asset
  }

  async findAssets(criteria: AssetFindCriteria): Promise<StoredAsset[]> {
    // Resolve canonical names AND path aliases through an index. A JS filter
    // over all characters would deserialize the entire cast on every expression.
    const collection = criteria.name
      ? this.assets.where('lookupKeys').equals(criteria.name)
      : criteria.bundleVersionKey
        ? this.assets.where('bundleVersionKey').equals(criteria.bundleVersionKey)
        : criteria.type
          ? this.assets.where('type').equals(criteria.type)
          : this.assets.toCollection()
    return await collection
      .filter(asset =>
        (!criteria.bundleVersionKey || asset.bundleVersionKey === criteria.bundleVersionKey)
        && (!criteria.bundleName || matchesBundleCriteria(asset, criteria.bundleName))
        && (!criteria.type || asset.type === criteria.type)
        && (!criteria.locale || asset.locale === criteria.locale)
        && (!criteria.name || matchesAssetName(asset, criteria.name)),
      )
      .toArray()
  }

  async getAssetWithLocaleFallback(bundleName: string, type: any, name: string, preferredLocale = 'default', bundleVersionKey?: string): Promise<StoredAsset | undefined> {
    const activeBundle = bundleVersionKey ? undefined : await this.resolveBundle(bundleName)
    return findBestRankedAssetRecord(await this.findAssets({
      bundleName,
      bundleVersionKey: bundleVersionKey || activeBundle?.versionKey,
      type,
      name,
    }), preferredLocale)
  }

  async deleteAsset(id: string): Promise<void> {
    await this.assets.delete(id)
  }

  async deleteAssetsByBundle(bundleName: string): Promise<number> {
    const bundle = await this.resolveBundle(bundleName)
    const versionKey = bundle?.versionKey
    return await this.assets
      .filter(asset => matchesBundleForDeletion(asset, bundleName, versionKey))
      .delete()
  }

  async storeBundle(bundle: StoredBundle): Promise<void> {
    await this.transaction('rw', this.bundles, async () => {
      const logicalName = getBundleLogicalName(bundle)
      const active = bundle.active !== false
      if (active) {
        const existing = await this.bundles
          .filter(candidate => getBundleLogicalName(candidate) === logicalName)
          .toArray()
        await Promise.all(existing.map(candidate =>
          this.bundles.put({ ...candidate, active: false }),
        ))
      }
      const stored: StoredBundle = {
        ...bundle,
        logicalName,
        versionKey: bundle.versionKey || bundle.name,
        active,
        lastUpdated: Date.now(),
      }
      await this.bundles.put(stored)
    })
  }

  async getBundle(name: string): Promise<StoredBundle | undefined> {
    return await this.resolveBundle(name)
  }

  async getAllBundles(): Promise<StoredBundle[]> {
    return await this.bundles.toArray()
  }

  async deleteBundle(name: string): Promise<void> {
    await this.transaction('rw', this.bundles, this.assets, async () => {
      const bundle = await this.resolveBundle(name)
      if (!bundle) {
        return
      }
      await this.deleteAssetsByBundle(bundle.versionKey || bundle.name)
      await this.bundles.delete(getBundleStorageKey(bundle))
      if (bundle.active) {
        await this.promoteNextActiveBundle(getBundleLogicalName(bundle))
      }
    })
  }

  async clearAll(): Promise<void> {
    await this.transaction('rw', this.bundles, this.assets, async () => {
      await this.bundles.clear()
      await this.assets.clear()
    })
  }

  async getDatabaseSize(): Promise<number> {
    let size = 0
    await this.assets.orderBy('size').eachKey((key) => {
      size += Number(key)
    })
    return size
  }

  async cleanupAssets(maxSize: number): Promise<number> {
    const currentSize = await this.getDatabaseSize()
    if (currentSize <= maxSize)
      return 0
    // Evict whole inactive versions, never individual members of mounted packs.
    // An active working set may exceed the soft cache budget.
    return await this.transaction('rw', this.bundles, this.assets, async () => {
      const bundles = (await this.bundles.toArray()).filter(bundle => bundle.active === false).sort((a, b) => a.lastUpdated - b.lastUpdated)
      let size = currentSize
      let removed = 0
      for (const bundle of bundles) {
        if (size <= maxSize)
          break
        removed += await this.assets.where('bundleVersionKey').equals(bundle.versionKey || bundle.name).delete()
        await this.bundles.delete(bundle.versionKey || bundle.name)
        size -= bundle.size
      }
      // Loose provider/dev records have no bundle row and remain ordinary LRU cache.
      const pinnedIds = new Set<string>()
      const active = (await this.bundles.toArray()).filter(bundle => bundle.active !== false)
      for (const bundle of active) {
        for (const id of await this.assets.where('bundleVersionKey').equals(bundle.versionKey || bundle.name).primaryKeys()) pinnedIds.add(id)
      }
      const orphanIds: string[] = []
      await this.assets.orderBy('[lastAccessed+size]').until(() => size <= maxSize).eachKey((key, cursor) => {
        const id = String(cursor.primaryKey)
        if (pinnedIds.has(id))
          return
        orphanIds.push(id)
        size -= Number((key as number[])[1])
      })
      await this.assets.bulkDelete(orphanIds)
      return removed + orphanIds.length
    })
  }

  async getCacheStats() {
    let totalAssets = 0
    let totalSize = 0
    let oldest = Infinity
    let newest = -Infinity
    // Index keys carry the counters; statistics never deserialize image bytes.
    await this.assets.orderBy('[lastAccessed+size]').eachKey((key) => {
      const [accessed, size] = key as number[]
      totalAssets += 1
      totalSize += size
      oldest = Math.min(oldest, accessed)
      newest = Math.max(newest, accessed)
    })
    return {
      totalAssets,
      totalBundles: await this.bundles.count(),
      totalSize,
      oldestAsset: totalAssets ? new Date(oldest) : null,
      newestAsset: totalAssets ? new Date(newest) : null,
    }
  }

  private async resolveBundle(name: string): Promise<StoredBundle | undefined> {
    const exact = await this.bundles.get(name)
    if (exact)
      return exact

    const matches = await this.bundles
      .filter(bundle => isBundleIdentityMatch(bundle, name))
      .toArray()
    const active = matches.filter(bundle => bundle.active)
    return selectBestStoredBundle(active.length > 0 ? active : matches)
  }

  private async promoteNextActiveBundle(logicalName: string): Promise<void> {
    const candidates = (await this.bundles
      .filter(bundle => getBundleLogicalName(bundle) === logicalName)
      .toArray())
      .sort(compareStoredBundles)
    const next = candidates[0]
    if (!next)
      return
    await this.bundles.put({ ...next, active: true })
  }
}

function matchesBundleCriteria(asset: StoredAsset, bundleName: string, activeBundle?: StoredBundle): boolean {
  if (activeBundle?.versionKey) {
    return asset.bundleVersionKey === activeBundle.versionKey
  }
  return asset.bundleName === bundleName
    || asset.logicalBundleName === bundleName
    || asset.bundleVersionKey === bundleName
}

function matchesAssetName(asset: StoredAsset, name: string): boolean {
  return asset.name === name || asset.path === name || asset.path?.endsWith(`/${name}`) === true
}

function matchesBundleForDeletion(asset: StoredAsset, bundleName: string, versionKey?: string): boolean {
  if (versionKey) {
    return asset.bundleVersionKey === versionKey
  }
  return asset.bundleName === bundleName
    || asset.logicalBundleName === bundleName
    || asset.bundleVersionKey === bundleName
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0)
  const result = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    result.set(chunk, offset)
    offset += chunk.byteLength
  }
  return result
}

function toArrayBuffer(data: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(data.byteLength)
  new Uint8Array(buffer).set(data)
  return buffer
}

function assetLookupKeys(asset: StoredAsset): string[] {
  const names = new Set([asset.name])
  if (asset.path) {
    const parts = asset.path.split('/')
    for (let index = 0; index < parts.length; index++) names.add(parts.slice(index).join('/'))
  }
  return [...names]
}
