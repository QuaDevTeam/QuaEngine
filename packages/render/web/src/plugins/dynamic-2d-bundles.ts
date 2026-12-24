import type { AssetChange, AssetType, LoadAssetOptions, QuaAssets } from '@quajs/assets'
import { isAssetAffectedByChange } from '@quajs/assets'
import { assetContentIdentity } from '../assets'

interface AssetRead {
  type: AssetType
  name: string
  /** Missing until the read finished, and for assets that were not found. */
  identity?: string
}

export interface DynamicBundle<T> {
  value: Promise<T>
  isAffectedBy: (change: AssetChange) => boolean
  /** Identifies all files the bundle was built from, or `undefined` when they cannot be compared. */
  contentIdentity: () => string | undefined
}

/** Shares loaded Live2D/Spine models and knows which files each of them read. */
export class DynamicBundleCache<T> {
  private readonly bundles = new Map<string, DynamicBundle<T>>()

  load(key: string, assets: QuaAssets, read: (assets: QuaAssets) => Promise<T>): DynamicBundle<T> {
    const cached = this.bundles.get(key)
    if (cached)
      return cached
    const reads = new Map<string, AssetRead>()
    const bundle: DynamicBundle<T> = {
      value: read(recordReads(assets, reads)).catch((error) => {
        if (this.bundles.get(key) === bundle)
          this.bundles.delete(key)
        throw error
      }),
      isAffectedBy: change => [...reads.values()].some(({ type, name }) => isAssetAffectedByChange(change, type, name)),
      contentIdentity: () => {
        const found = [...reads.values()].filter(entry => entry.identity !== 'missing')
        return found.every(entry => entry.identity) ? JSON.stringify(found) : undefined
      },
    }
    this.bundles.set(key, bundle)
    return bundle
  }

  invalidate(change: AssetChange): void {
    for (const [key, bundle] of [...this.bundles]) {
      if (bundle.isAffectedBy(change))
        this.bundles.delete(key)
    }
  }

  clear(): void {
    this.bundles.clear()
  }
}

/** The two reads model loaders use. A file that was not found still counts: it may appear later. */
function recordReads(assets: QuaAssets, reads: Map<string, AssetRead>): QuaAssets {
  const record = async <R>(type: AssetType, name: string, options: LoadAssetOptions | undefined, read: () => Promise<R>, identify: (result: R) => string | undefined): Promise<R> => {
    const entry: AssetRead = { type, name }
    reads.set(JSON.stringify([type, name, options?.targetPackageId]), entry)
    try {
      const result = await read()
      entry.identity = identify(result)
      return result
    }
    catch (error) {
      entry.identity = 'missing'
      throw error
    }
  }
  return {
    getAsset: (type: AssetType, name: string, options?: LoadAssetOptions) =>
      record(type, name, options, () => assets.getAsset(type, name, options), assetContentIdentity),
    getJSON: (type: AssetType, name: string, options?: LoadAssetOptions) =>
      record(type, name, options, () => assets.getJSON(type, name, options), result => JSON.stringify(result)),
  } as unknown as QuaAssets
}
