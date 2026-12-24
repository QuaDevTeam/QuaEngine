import type { AssetRuntimeAdapter, StoredAsset, StoredBundle } from '@quajs/assets'
import type { NativeRuntimeBundleAsset, QuaNativeResidentHost } from '@quajs/native-contracts'
import { MemoryAssetStorage } from '@quajs/assets'

declare const TextDecoder: {
  new(): { decode: (input: Uint8Array) => string }
}

export interface NativeResidentAssetsAdapterOptions {
  host: QuaNativeResidentHost
  now?: () => number
}

/**
 * Creates the QuaAssets adapter of a packaged Hermes app. Bundles come from the app's package
 * folder by file name or from an allowed server by URL. A downloaded package is stored once its
 * signature is verified, so later starts need no connection. The renderer can read every runtime
 * package that is loaded.
 */
export function createNativeResidentAssetsAdapter(options: NativeResidentAssetsAdapterOptions): AssetRuntimeAdapter {
  const { host, now } = options
  return {
    name: 'native-resident',
    storage: new NativeResidentAssetStorage(host),
    fetcher: {
      async fetchBytes(source, { cache = true, ...download } = {}) {
        const data = !isUrl(source)
          ? host.readInstalledPackage(source)
          : (cache && host.readDownloadedPackage(source)) || await host.download(source, { ...download, package: true })
        return { data, size: data.byteLength }
      },
      async fetchJSON(url, { signal, timeout } = {}) {
        return JSON.parse(new TextDecoder().decode(await host.download(url, { signal, timeout })))
      },
    },
    crypto: { sha256: async data => host.hashBytes(data) },
    now,
  }
}

function isUrl(source: string): boolean {
  return /^[a-z][a-z\d+.-]*:\/\//i.test(source)
}

/** Keeps assets in memory and mounts the active version of each runtime package for the renderer. */
export class NativeResidentAssetStorage extends MemoryAssetStorage {
  private readonly mounted = new Set<string>()

  constructor(private readonly host: QuaNativeResidentHost) {
    super()
  }

  override async commitBundle(bundle: StoredBundle, assets: StoredAsset[]): Promise<void> {
    const added = assets.filter(asset => !this.assets.has(asset.id))
    try {
      // The base class publishes through `storeBundle`, which mounts the bundle.
      await super.commitBundle(bundle, assets)
    }
    catch (error) {
      for (const asset of added) this.assets.delete(asset.id)
      throw error
    }
  }

  override async storeBundle(bundle: StoredBundle): Promise<void> {
    const previous = new Map(this.bundles)
    await super.storeBundle(bundle)
    try {
      this.syncMounts()
    }
    catch (error) {
      // A package the renderer cannot read must not become active.
      this.bundles = previous
      throw error
    }
    // The engine only stores a runtime package after it has verified the signature.
    if (bundle.runtimePackageId && bundle.hash)
      this.host.keepDownload(bundle.hash)
  }

  override async deleteBundle(name: string): Promise<void> {
    await super.deleteBundle(name)
    this.syncMounts()
  }

  override async clearAll(): Promise<void> {
    await super.clearAll()
    this.syncMounts()
  }

  private syncMounts(): void {
    const active = new Map<string, StoredBundle>()
    for (const bundle of this.bundles.values()) {
      if (bundle.active && bundle.runtimePackageId)
        active.set(bundle.versionKey || bundle.name, bundle)
    }
    // Mount first, so an upgraded package never looks unmounted.
    for (const [name, bundle] of active) {
      if (!this.mounted.has(name)) {
        this.mount(name, bundle)
        this.mounted.add(name)
      }
    }
    for (const name of this.mounted) {
      if (!active.has(name)) {
        this.host.unmountRuntimeBundle(name)
        this.mounted.delete(name)
      }
    }
  }

  private mount(name: string, bundle: StoredBundle): void {
    this.host.mountRuntimeBundle({
      bundle: {
        name,
        logicalName: bundle.logicalName,
        version: bundle.version,
        hash: bundle.hash,
        runtimePackageId: bundle.runtimePackageId!,
      },
      textureFormat: bundle.manifest.assetTarget?.nativeTextureFormat,
      assets: this.rendererAssets(name),
    })
  }

  private* rendererAssets(bundleVersionKey: string): Generator<NativeRuntimeBundleAsset> {
    for (const { bundleVersionKey: owner, type, path, name, data } of this.assets.values()) {
      if (owner !== bundleVersionKey || type === 'scripts')
        continue
      const relative = path || name
      yield { path: `assets/${relative.startsWith(`${type}/`) ? '' : `${type}/`}${relative}`, data }
    }
  }
}
