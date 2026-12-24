import type { StoredAsset, StoredBundle } from '@quajs/assets'
import type { NativeRuntimeBundleMount, QuaNativeResidentHost } from '@quajs/native-contracts'
import { describe, expect, it, vi } from 'vitest'
import { createNativeResidentAssetsAdapter } from '../src'

function setup() {
  const events: string[] = []
  const mounts = new Map<string, { mount: NativeRuntimeBundleMount, files: Record<string, number[]> }>()
  const host = {
    hashBytes: vi.fn(() => 'digest'),
    readInstalledPackage: vi.fn(() => new Uint8Array([1, 2, 3])),
    download: vi.fn(async () => new TextEncoder().encode('{"latest":"2"}')),
    keepDownload: vi.fn(),
    readDownloadedPackage: vi.fn((): Uint8Array | undefined => undefined),
    mountRuntimeBundle: vi.fn((mount: NativeRuntimeBundleMount) => {
      const files = Object.fromEntries(Array.from(mount.assets, asset => [asset.path, Array.from(asset.data)]))
      mounts.set(mount.bundle.name, { mount, files })
      events.push(`mount ${mount.bundle.name}`)
    }),
    unmountRuntimeBundle: vi.fn((name: string) => {
      mounts.delete(name)
      events.push(`unmount ${name}`)
    }),
  }
  const adapter = createNativeResidentAssetsAdapter({ host: host as unknown as QuaNativeResidentHost })
  const commit = (version: number, overrides: Partial<StoredBundle> = {}, assets?: StoredAsset[]) =>
    adapter.storage.commitBundle!(createBundle(version, overrides), assets ?? [createAsset(version)])
  return { adapter, commit, events, host, mounts, storage: adapter.storage }
}

function createAsset(version: number, overrides: Partial<StoredAsset> = {}): StoredAsset {
  const type = overrides.type ?? 'images'
  const path = overrides.path ?? `${type}/event.png`
  return {
    id: `event@${version}:default:${type}:${path}`,
    bundleName: 'event',
    logicalBundleName: 'event',
    bundleVersionKey: `event@${version}`,
    name: 'event.png',
    type,
    locale: 'default',
    data: new Uint8Array([version]),
    hash: '',
    size: 1,
    version: 1,
    bundleVersion: version,
    mtime: 1,
    createdAt: 1,
    lastAccessed: 1,
    path,
    ...overrides,
  }
}

function createBundle(version: number, overrides: Partial<StoredBundle> = {}): StoredBundle {
  return {
    name: 'event',
    logicalName: 'event',
    versionKey: `event@${version}`,
    active: true,
    version,
    buildNumber: '1',
    format: 'qpk',
    hash: `hash-${version}`,
    size: 1,
    assetCount: 1,
    locales: ['default'],
    createdAt: 1,
    lastUpdated: 1,
    runtimePackageId: 'dlc.event',
    manifest: { name: 'event', version: 1, assetTarget: { name: 'native', nativeTextureFormat: 'astc' } } as unknown as StoredBundle['manifest'],
    ...overrides,
  }
}

describe('resident Native assets', () => {
  it('fetches installed packages and hashes them natively', async () => {
    const { adapter, host } = setup()
    await expect(adapter.fetcher!.fetchBytes('event.qpk')).resolves.toEqual({ data: new Uint8Array([1, 2, 3]), size: 3 })
    expect(host.readInstalledPackage).toHaveBeenCalledWith('event.qpk')
    await expect(adapter.crypto.sha256(new Uint8Array([1]))).resolves.toBe('digest')
  })

  it('downloads by URL unless a verified copy is stored', async () => {
    const { adapter, host } = setup()
    const url = 'https://cdn.example.com/event.qpk'
    const onProgress = vi.fn()
    await expect(adapter.fetcher!.fetchBytes(url, { onProgress, timeout: 5 })).resolves.toMatchObject({ size: 14 })
    expect(host.download).toHaveBeenLastCalledWith(url, { onProgress, timeout: 5, package: true })

    host.readDownloadedPackage.mockReturnValue(new Uint8Array([9]))
    await expect(adapter.fetcher!.fetchBytes(url)).resolves.toEqual({ data: new Uint8Array([9]), size: 1 })
    expect(host.download).toHaveBeenCalledTimes(1)
    await adapter.fetcher!.fetchBytes(url, { cache: false })
    expect(host.download).toHaveBeenCalledTimes(2)

    await expect(adapter.fetcher!.fetchJSON!('https://cdn.example.com/index.json')).resolves.toEqual({ latest: '2' })
    expect(host.download).toHaveBeenLastCalledWith('https://cdn.example.com/index.json', {})
    expect(host.readInstalledPackage).not.toHaveBeenCalled()
  })

  it('stores a download only when its package was committed and mounted', async () => {
    const { commit, host } = setup()
    host.mountRuntimeBundle.mockImplementationOnce(() => {
      throw new Error('rejected')
    })
    await expect(commit(1)).rejects.toThrow('rejected')
    expect(host.keepDownload).not.toHaveBeenCalled()
    await commit(1)
    expect(host.keepDownload.mock.calls).toEqual([['hash-1']])
  })

  it('mounts a runtime package under the paths the renderer reads', async () => {
    const { commit, mounts } = setup()
    await commit(1, {}, [
      createAsset(1),
      createAsset(1, { type: 'data', path: 'qua-native-textures/images/event.png.qua-astc', name: 'event.png.qua-astc' }),
      createAsset(1, { type: 'audio', path: 'theme.ogg', name: 'theme.ogg' }),
      createAsset(1, { type: 'scripts', path: 'scripts/opening.hbc', name: 'opening.hbc' }),
    ])
    const { mount, files } = mounts.get('event@1')!
    expect(mount.bundle).toEqual({ name: 'event@1', logicalName: 'event', version: 1, hash: 'hash-1', runtimePackageId: 'dlc.event' })
    expect(mount.textureFormat).toBe('astc')
    expect(Object.keys(files).sort()).toEqual([
      'assets/audio/theme.ogg',
      'assets/data/qua-native-textures/images/event.png.qua-astc',
      'assets/images/event.png',
    ])
  })

  it('leaves bundles of the base game to the host', async () => {
    const { commit, events } = setup()
    await commit(1, { runtimePackageId: undefined })
    expect(events).toEqual([])
  })

  it('switches versions without a gap and returns to the older one when the newer is removed', async () => {
    const { commit, events, mounts, storage } = setup()
    await commit(1)
    await commit(2)
    await commit(2)
    expect(events).toEqual(['mount event@1', 'mount event@2', 'unmount event@1'])
    await storage.deleteBundle('event@2')
    expect(events.slice(3)).toEqual(['mount event@1', 'unmount event@2'])
    expect(mounts.get('event@1')!.files).toEqual({ 'assets/images/event.png': [1] })
    await storage.clearAll()
    expect(mounts.size).toBe(0)
  })

  it('keeps the previous version when the host rejects a mount', async () => {
    const { commit, host, mounts, storage } = setup()
    await commit(1)
    host.mountRuntimeBundle.mockImplementationOnce(() => {
      throw new Error('rejected')
    })
    await expect(commit(2)).rejects.toThrow('rejected')
    expect([...mounts.keys()]).toEqual(['event@1'])
    expect((await storage.getBundle('event'))?.versionKey).toBe('event@1')
    expect((await storage.getAllBundles()).map(bundle => bundle.versionKey)).toEqual(['event@1'])
    await expect(storage.hasAssets!([createAsset(2).id])).resolves.toBe(false)
    await commit(2)
    expect([...mounts.keys()]).toEqual(['event@2'])
  })
})
