import type { AssetType, QuaAssets } from '@quajs/assets'

export type TrackSceneAsset = (type: AssetType, name: string) => number

/** The assets something was made from, to tell whether a later asset change concerns it. */
export class SceneAssetLookups {
  private readonly entries = new Map<string, { type: AssetType, name: string, revision: number }>()

  get size(): number {
    return this.entries.size
  }

  /** The first revision counts: whatever was read before a change is out of date. */
  add(type: AssetType, name: string, revision: number): void {
    const key = assetLookupKey(type, name)
    if (!this.entries.has(key))
      this.entries.set(key, { type, name, revision })
  }

  isCurrent(track: TrackSceneAsset): boolean {
    return [...this.entries.values()].every(({ type, name, revision }) => track(type, name) === revision)
  }
}

export function assetLookupKey(type: AssetType, name: string): string {
  return `${type}\0${name}`
}

/** Reports the asset each read names, so direct reads are followed like `resolveAsset`. */
export function observeAssetReads(assets: QuaAssets, onRead: TrackSceneAsset): QuaAssets {
  return new Proxy(assets, {
    get(target, key) {
      const member = Reflect.get(target, key, target)
      if (typeof member !== 'function')
        return member
      return (...args: unknown[]) => {
        if (typeof args[0] === 'string' && typeof args[1] === 'string')
          onRead(args[0] as AssetType, args[1])
        return Reflect.apply(member, target, args)
      }
    },
  })
}
