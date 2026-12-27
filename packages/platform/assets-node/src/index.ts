import type {
  AssetCacheStats,
  AssetFetchResult,
  AssetFindCriteria,
  AssetRuntimeAdapter,
  AssetStorage,
  QuaAssetsConfig,
  StoredAsset,
  StoredBundle,
} from '@quajs/assets'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  compareStoredBundles,
  findBestRankedAssetRecord,
  getBundleLogicalName,
  getBundleStorageKey,
  isBundleIdentityMatch,
  QuaAssets,
  selectBestStoredBundle,
} from '@quajs/assets'
import lzma from 'lzma-native'

export interface NodeAssetsAdapterOptions {
  cacheDir?: string
  rootDir?: string
  storage?: AssetStorage
  now?: () => number
}

export function createNodeAssetsAdapter(options: NodeAssetsAdapterOptions = {}): AssetRuntimeAdapter {
  return {
    name: 'node',
    storage: options.storage || new FileSystemAssetStorage(options.cacheDir),
    fetcher: {
      async fetchBytes(url, fetchOptions = {}): Promise<AssetFetchResult> {
        if (/^https?:\/\//.test(url)) {
          const response = await fetch(url, { signal: fetchOptions.signal as AbortSignal | undefined })
          if (!response.ok) {
            throw new Error(`Failed to fetch ${url}: ${response.status} ${response.statusText}`)
          }
          const data = new Uint8Array(await response.arrayBuffer())
          fetchOptions.onProgress?.(data.byteLength, Number(response.headers.get('content-length') || data.byteLength))
          return {
            data,
            mimeType: response.headers.get('content-type') || undefined,
            size: data.byteLength,
          }
        }

        const path = resolveFileUrl(url, options.rootDir)
        const data = new Uint8Array(await readFile(path))
        fetchOptions.onProgress?.(data.byteLength, data.byteLength)
        return {
          data,
          size: data.byteLength,
        }
      },
      async fetchJSON<T = unknown>(url: string): Promise<T> {
        const fetched = await this.fetchBytes(url)
        const bytes = fetched instanceof Uint8Array ? fetched : fetched.data
        return JSON.parse(new TextDecoder().decode(bytes)) as T
      },
    },
    crypto: {
      async sha256(data) {
        return createHash('sha256').update(data).digest('hex')
      },
    },
    codec: {
      async lzmaDecompress(data) {
        return new Uint8Array(await lzma.decompress(Buffer.from(data)))
      },
    },
    now: options.now,
  }
}

export function createNodeAssets(config: Omit<QuaAssetsConfig, 'adapter'> & {
  adapter?: AssetRuntimeAdapter
  node?: NodeAssetsAdapterOptions
}): QuaAssets {
  return new QuaAssets({
    ...config,
    adapter: config.adapter || createNodeAssetsAdapter(config.node),
  })
}

export class FileSystemAssetStorage implements AssetStorage {
  private assets = new Map<string, StoredAsset>()
  private bundles = new Map<string, StoredBundle>()
  private root: string

  constructor(cacheDir = join(process.cwd(), '.qua-assets-cache')) {
    this.root = cacheDir
  }

  async open(): Promise<void> {
    await mkdir(this.root, { recursive: true })
    await this.loadIndex()
  }

  async close(): Promise<void> {
    await this.saveIndex()
  }

  async getAsset(id: string): Promise<StoredAsset | undefined> {
    const metadata = this.assets.get(id)
    if (!metadata)
      return undefined
    let data: Uint8Array
    try {
      data = new Uint8Array(await readFile(this.assetPath(id)))
    }
    catch {
      return undefined
    }
    const current = this.assets.get(id)
    if (!current)
      return undefined
    const lastAccessed = Date.now()
    this.assets.set(id, { ...current, data: new Uint8Array(), lastAccessed })
    return { ...current, data, lastAccessed }
  }

  async storeAsset(asset: StoredAsset): Promise<void> {
    await mkdir(dirname(this.assetPath(asset.id)), { recursive: true })
    await writeFile(this.assetPath(asset.id), asset.data)
    this.assets.set(asset.id, { ...asset, data: new Uint8Array(), lastAccessed: Date.now() })
    await this.saveIndex()
  }

  async storeAssets(assets: StoredAsset[]): Promise<void> {
    if (assets.length === 0)
      return
    await mkdir(join(this.root, 'assets'), { recursive: true })
    const now = Date.now()
    for (const asset of assets) {
      await writeFile(this.assetPath(asset.id), asset.data)
      this.assets.set(asset.id, { ...asset, data: new Uint8Array(), lastAccessed: now })
    }
    await this.saveIndex()
  }

  async findAssets(criteria: AssetFindCriteria): Promise<StoredAsset[]> {
    const results: StoredAsset[] = []
    for (const asset of this.assets.values()) {
      if ((!criteria.bundleVersionKey || asset.bundleVersionKey === criteria.bundleVersionKey)
        && (!criteria.bundleName || matchesBundleCriteria(asset, criteria.bundleName))
        && (!criteria.type || asset.type === criteria.type)
        && (!criteria.locale || asset.locale === criteria.locale)
        && (!criteria.name || matchesAssetName(asset, criteria.name))) {
        const loaded = await this.getAsset(asset.id)
        if (loaded)
          results.push(loaded)
      }
    }
    return results
  }

  async getAssetWithLocaleFallback(bundleName: string, type: any, name: string, preferredLocale = 'default', bundleVersionKey?: string): Promise<StoredAsset | undefined> {
    const activeBundle = bundleVersionKey ? undefined : this.resolveBundle(bundleName)
    return findBestRankedAssetRecord(await this.findAssets({
      bundleName,
      bundleVersionKey: bundleVersionKey || activeBundle?.versionKey,
      type,
      name,
    }), preferredLocale)
  }

  async deleteAsset(id: string): Promise<void> {
    this.assets.delete(id)
    await rm(this.assetPath(id), { force: true })
    await this.saveIndex()
  }

  async deleteAssetsByBundle(bundleName: string): Promise<number> {
    const bundle = this.resolveBundle(bundleName)
    const versionKey = bundle?.versionKey
    const ids = Array.from(this.assets.values())
      .filter(asset => matchesBundleForDeletion(asset, bundleName, versionKey))
      .map(asset => asset.id)
    for (const id of ids) {
      this.assets.delete(id)
    }
    await Promise.all(ids.map(id => rm(this.assetPath(id), { force: true })))
    if (ids.length > 0) {
      await this.saveIndex()
    }
    return ids.length
  }

  async storeBundle(bundle: StoredBundle): Promise<void> {
    const logicalName = getBundleLogicalName(bundle)
    const active = bundle.active !== false
    if (active) {
      for (const [key, existing] of this.bundles.entries()) {
        if (getBundleLogicalName(existing) === logicalName) {
          this.bundles.set(key, { ...existing, active: false })
        }
      }
    }
    const stored: StoredBundle = {
      ...bundle,
      logicalName,
      versionKey: bundle.versionKey || bundle.name,
      active,
      lastUpdated: Date.now(),
    }
    this.bundles.set(getBundleStorageKey(stored), stored)
    await this.saveIndex()
  }

  async getBundle(name: string): Promise<StoredBundle | undefined> {
    return this.resolveBundle(name)
  }

  async getAllBundles(): Promise<StoredBundle[]> {
    return Array.from(this.bundles.values())
  }

  async deleteBundle(name: string): Promise<void> {
    const bundle = this.resolveBundle(name)
    if (!bundle) {
      return
    }
    await this.deleteAssetsByBundle(bundle.versionKey || bundle.name)
    this.bundles.delete(getBundleStorageKey(bundle))
    if (bundle.active) {
      this.promoteNextActiveBundle(getBundleLogicalName(bundle))
    }
    await this.saveIndex()
  }

  async clearAll(): Promise<void> {
    this.assets.clear()
    this.bundles.clear()
    await rm(this.root, { recursive: true, force: true })
    await mkdir(this.root, { recursive: true })
    await this.saveIndex()
  }

  async getDatabaseSize(): Promise<number> {
    let total = 0
    for (const asset of this.assets.values()) {
      total += asset.size
    }
    return total
  }

  async cleanupAssets(maxSize: number): Promise<number> {
    const current = await this.getDatabaseSize()
    if (current <= maxSize)
      return 0

    let removed = 0
    let removedSize = 0
    const inactiveBundles = Array.from(this.bundles.values())
      .filter(bundle => bundle.active === false)
      .sort((a, b) => a.lastUpdated - b.lastUpdated)
    for (const bundle of inactiveBundles) {
      const bundleKey = bundle.versionKey || bundle.name
      const bundleAssets = Array.from(this.assets.values())
        .filter(asset => matchesBundleForDeletion(asset, bundleKey, bundle.versionKey))
      const bundleSize = bundleAssets.reduce((sum, asset) => sum + asset.size, 0)
      await this.deleteBundle(bundleKey)
      removed += bundleAssets.length
      removedSize += bundleSize
      if (current - removedSize <= maxSize)
        return removed
    }

    const pinnedBundleKeys = new Set(
      Array.from(this.bundles.values())
        .filter(bundle => bundle.active !== false)
        .map(getBundleStorageKey),
    )
    const assets = Array.from(this.assets.values())
      .filter(asset => !pinnedBundleKeys.has(asset.bundleVersionKey || asset.bundleName))
      .sort((a, b) => a.lastAccessed - b.lastAccessed)
    for (const asset of assets) {
      await this.deleteAsset(asset.id)
      removed++
      removedSize += asset.size
      if (current - removedSize <= maxSize)
        break
    }
    return removed
  }

  async getCacheStats(): Promise<AssetCacheStats> {
    const assets = Array.from(this.assets.values())
    const totalSize = await this.getDatabaseSize()
    return {
      totalAssets: assets.length,
      totalBundles: this.bundles.size,
      totalSize,
      oldestAsset: assets.length ? new Date(Math.min(...assets.map(asset => asset.lastAccessed))) : null,
      newestAsset: assets.length ? new Date(Math.max(...assets.map(asset => asset.lastAccessed))) : null,
    }
  }

  private assetPath(id: string): string {
    return join(this.root, 'assets', encodeURIComponent(id))
  }

  private resolveBundle(name: string): StoredBundle | undefined {
    const exact = this.bundles.get(name)
    if (exact)
      return exact

    const matches = Array.from(this.bundles.values()).filter(bundle => isBundleIdentityMatch(bundle, name))
    const active = matches.filter(bundle => bundle.active)
    return selectBestStoredBundle(active.length > 0 ? active : matches)
  }

  private promoteNextActiveBundle(logicalName: string): void {
    const candidates = Array.from(this.bundles.entries())
      .filter(([, bundle]) => getBundleLogicalName(bundle) === logicalName)
      .sort(([, left], [, right]) => compareStoredBundles(left, right))
    const next = candidates[0]
    if (!next)
      return
    const [key, bundle] = next
    this.bundles.set(key, { ...bundle, active: true })
  }

  private async loadIndex(): Promise<void> {
    try {
      const index = JSON.parse(await readFile(join(this.root, 'index.json'), 'utf8')) as {
        assets: StoredAsset[]
        bundles: StoredBundle[]
      }
      this.assets = new Map(index.assets.map(asset => [asset.id, asset]))
      this.bundles = new Map(index.bundles.map(bundle => [bundle.versionKey || bundle.name, bundle]))
    }
    catch {
      this.assets.clear()
      this.bundles.clear()
    }
  }

  private indexWriteChain: Promise<void> = Promise.resolve()
  private indexWriteSeq = 0

  private async saveIndex(): Promise<void> {
    const task = this.indexWriteChain.catch(() => {}).then(async () => {
      await mkdir(this.root, { recursive: true })
      const payload = JSON.stringify({
        assets: Array.from(this.assets.values()).map(asset => ({ ...asset, data: [] })),
        bundles: Array.from(this.bundles.values()),
      })
      const tempPath = join(this.root, `index.json.${process.pid}.${++this.indexWriteSeq}.tmp`)
      await writeFile(tempPath, payload)
      await rename(tempPath, join(this.root, 'index.json'))
    })
    this.indexWriteChain = task.catch(() => {})
    await task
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

function resolveFileUrl(url: string, rootDir = process.cwd()): string {
  if (url.startsWith('file://')) {
    return fileURLToPath(url)
  }
  return resolve(rootDir, url)
}
