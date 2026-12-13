import type { AssetProvider, AssetType, StoredAsset } from '../src/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AssetManager } from '../src/asset-manager'
import { MemoryAssetStorage } from '../src/database'

const now = 1_700_000_000_000

describe('assetManager core', () => {
  let storage: MemoryAssetStorage
  let assetManager: AssetManager

  beforeEach(() => {
    storage = new MemoryAssetStorage()
    assetManager = new AssetManager(storage, 'default')
  })

  it('retrieves bytes, text, json, and AssetData from platform-neutral storage', async () => {
    await storage.storeAsset(createStoredAsset({
      id: 'core:default:data:config.json',
      bundleName: 'core',
      type: 'data',
      name: 'config.json',
      data: utf8('{"enabled":true}'),
      mimeType: 'application/json',
    }))

    const asset = await assetManager.getAsset('data', 'config.json')

    expect(asset.data).toBeInstanceOf(Uint8Array)
    expect(asset.fromCache).toBe(true)
    expect(asset.mimeType).toBe('application/json')
    expect(await assetManager.getText('data', 'config.json')).toBe('{"enabled":true}')
    expect(await assetManager.getJSON<{ enabled: boolean }>('data', 'config.json')).toEqual({ enabled: true })
    expect(await assetManager.getBytes('data', 'config.json')).toEqual(utf8('{"enabled":true}'))
  })

  it('prefers provider assets before storage fallback', async () => {
    const provider: AssetProvider = {
      mode: 'memory',
      getManifest: vi.fn().mockResolvedValue({
        version: '1',
        assets: [{
          id: 'provider:default:data:config.json',
          name: 'config.json',
          type: 'data',
          locale: 'default',
          path: 'data/config.json',
          mimeType: 'application/json',
        }],
      }),
      getAsset: vi.fn().mockResolvedValue({
        id: 'provider:default:data:config.json',
        type: 'data',
        name: 'config.json',
        bundleName: 'provider',
        locale: 'default',
        data: utf8('{"source":"provider"}'),
        mimeType: 'application/json',
        size: 21,
        version: 1,
        mtime: now,
        fromCache: false,
      }),
    }

    await storage.storeAsset(createStoredAsset({
      id: 'core:default:data:config.json',
      bundleName: 'core',
      type: 'data',
      name: 'config.json',
      data: utf8('{"source":"storage"}'),
    }))
    assetManager = new AssetManager(storage, 'default', provider)

    expect(await assetManager.getJSON('data', 'config.json')).toEqual({ source: 'provider' })
    expect(provider.getAsset).toHaveBeenCalledWith('provider:default:data:config.json', expect.objectContaining({
      name: 'config.json',
    }))
  })

  it('lets higher-priority dynamic storage assets outrank provider records', async () => {
    const provider: AssetProvider = {
      mode: 'memory',
      getManifest: vi.fn().mockResolvedValue({
        version: '1',
        assets: [{
          id: 'provider:default:data:shared.txt',
          name: 'shared.txt',
          type: 'data',
          locale: 'default',
          path: 'data/shared.txt',
          bundlePriority: 1,
        }],
      }),
      getAsset: vi.fn().mockResolvedValue(utf8('provider')),
    }

    await storage.storeAsset(createStoredAsset({
      id: 'runtime:default:data:shared.txt',
      bundleName: 'runtime',
      type: 'data',
      name: 'shared.txt',
      data: utf8('runtime'),
      bundlePriority: 10,
      loadedAt: 200,
    }))
    assetManager = new AssetManager(storage, 'default', provider)

    expect(await assetManager.getText('data', 'shared.txt')).toBe('runtime')
    expect(provider.getAsset).not.toHaveBeenCalled()
  })

  it('uses locale fallback and bundle-specific lookup from storage', async () => {
    await storage.storeAssets([
      createStoredAsset({
        id: 'story:default:scripts:scene.js',
        bundleName: 'story',
        type: 'scripts',
        name: 'scene.js',
        locale: 'default',
        data: utf8('default'),
      }),
      createStoredAsset({
        id: 'story:zh-cn:scripts:scene.js',
        bundleName: 'story',
        type: 'scripts',
        name: 'scene.js',
        locale: 'zh-cn',
        data: utf8('localized'),
      }),
    ])

    expect(await assetManager.getText('scripts', 'scene.js', {
      bundleName: 'story',
      locale: 'zh-cn',
    })).toBe('localized')
    expect(await assetManager.getText('scripts', 'scene.js', {
      bundleName: 'story',
      locale: 'ja-jp',
    })).toBe('default')
  })

  it('throws a core AssetNotFoundError for missing assets', async () => {
    await expect(assetManager.getBytes('images', 'missing.png')).rejects.toThrow('Asset not found: images/missing.png')
  })

  it('runs processing plugins without depending on browser objects', async () => {
    await storage.storeAsset(createStoredAsset({
      id: 'core:default:data:value.txt',
      bundleName: 'core',
      type: 'data',
      name: 'value.txt',
      data: utf8('raw'),
    }))
    assetManager.registerProcessingPlugin({
      name: 'uppercase',
      version: '1.0.0',
      supportedTypes: ['data'],
      async processAsset(asset) {
        return {
          ...asset,
          data: utf8(bytesToText(asset.data).toUpperCase()),
          size: asset.data.byteLength,
        }
      },
    })

    expect(await assetManager.getText('data', 'value.txt')).toBe('RAW')
  })

  it('does not execute script assets in the platform-neutral asset core', async () => {
    await storage.storeAsset(createStoredAsset({
      id: 'core:default:scripts:value.js',
      bundleName: 'core',
      type: 'scripts',
      name: 'value.js',
      data: utf8('module.exports = { value: 42 };'),
    }))

    expect(await assetManager.getText('scripts', 'value.js')).toBe('module.exports = { value: 42 };')
    expect((assetManager as any).executeJS).toBeUndefined()
    expect(assetManager.getCacheStats()).toEqual({})
  })

  it('resolves getMediaMetadata from provider and bundle manifests without fetching or deserializing asset payloads', async () => {
    const provider: AssetProvider = {
      mode: 'memory',
      getManifest: vi.fn().mockResolvedValue({
        version: '1',
        assets: [{
          id: 'provider:default:audio:voice/line-01.ogg',
          name: 'voice/line-01.ogg',
          type: 'audio',
          locale: 'default',
          path: 'audio/voice/line-01.ogg',
          mimeType: 'audio/ogg',
          mediaMetadata: {
            format: 'OGG',
            duration: 3.25,
            sampleRate: 48000,
            channels: 1,
          },
        }],
      }),
      getAsset: vi.fn().mockRejectedValue(new Error('provider.getAsset must not be called for getMediaMetadata')),
    }

    const providerManager = new AssetManager(storage, 'default', provider)
    const providerMeta = await providerManager.getMediaMetadata('audio', 'voice/line-01.ogg')
    expect(providerMeta).toEqual({
      format: 'OGG',
      duration: 3.25,
      sampleRate: 48000,
      channels: 1,
    })
    expect(provider.getAsset).not.toHaveBeenCalled()

    await storage.storeBundle({
      name: 'voice-pack@1',
      logicalName: 'voice-pack',
      versionKey: 'voice-pack@1',
      version: 1,
      buildNumber: '1',
      hash: 'hash-1',
      active: true,
      totalSize: 1024,
      assetCount: 1,
      locales: ['default'],
      createdAt: now,
      updatedAt: now,
      manifest: {
        name: 'voice-pack',
        version: 1,
        buildNumber: '1',
        created: new Date(now).toISOString(),
        totalSize: 1024,
        locales: ['default'],
        defaultLocale: 'default',
        assets: {
          audio: {
            'voice/line-02.qaa': {
              name: 'voice/line-02.qaa',
              path: 'audio/voice/line-02.qaa',
              size: 1024,
              hash: 'h2',
              locales: ['default'],
              mimeType: 'application/x-quaaudio',
              mediaMetadata: {
                format: 'QAA',
                duration: 4.5,
                sampleRate: 48000,
                channels: 2,
              },
            },
          },
        } as any,
      },
    })

    const findAssetsSpy = vi.spyOn(storage, 'findAssets')
    const getAssetSpy = vi.spyOn(storage, 'getAssetWithLocaleFallback')
    const bundleManager = new AssetManager(storage, 'default')
    const bundleMeta = await bundleManager.getMediaMetadata('audio', 'voice/line-02.qaa')
    expect(bundleMeta).toEqual({
      format: 'QAA',
      duration: 4.5,
      sampleRate: 48000,
      channels: 2,
    })
    expect(findAssetsSpy).not.toHaveBeenCalled()
    expect(getAssetSpy).not.toHaveBeenCalled()
  })
})

function createStoredAsset(overrides: Partial<StoredAsset> & {
  id: string
  bundleName: string
  type: AssetType
  name: string
  data: Uint8Array
}): StoredAsset {
  return {
    locale: 'default',
    hash: '',
    size: overrides.data.byteLength,
    version: 1,
    mtime: now,
    createdAt: now,
    lastAccessed: now,
    ...overrides,
  }
}

function utf8(value: string): Uint8Array {
  return new TextEncoder().encode(value)
}

function bytesToText(value: Uint8Array): string {
  return new TextDecoder().decode(value)
}
