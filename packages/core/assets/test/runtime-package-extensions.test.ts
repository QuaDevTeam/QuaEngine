import type { AssetRuntimeAdapter, BundleManifest, StoredBundle } from '../src/types'
import { describe, expect, it, vi } from 'vitest'
import {
  base64UrlDecode,
  base64UrlEncode,
  canonicalJson,
  createRuntimePackageSignatureBytes,
  createRuntimePackageSignaturePayload,
  createRuntimeSurfaceKey,
  detectAdditiveAssetCollisions,
  evaluateCompatibility,
  hasExecutableRuntimeEntrypoints,
  isValidRuntimeSurfaceKey,
  MemoryAssetStorage,
  QUA_RUNTIME_SIGNATURE_ALGORITHM,
  QUA_RUNTIME_SIGNATURE_RAW_BYTES,
  QuaAssets,
  satisfiesSemverConstraint,
} from '../src/index'

function createQpkBuffer(manifest: BundleManifest, files: Record<string, Uint8Array>): Uint8Array {
  const encoder = new TextEncoder()
  const chunks: Uint8Array[] = []
  let assetBytesTotal = 0
  for (const [path, data] of Object.entries(files)) {
    const pathBytes = encoder.encode(path)
    const entry = new Uint8Array(4 + pathBytes.length + 4 + data.length)
    const view = new DataView(entry.buffer)
    view.setUint32(0, pathBytes.length, true)
    entry.set(pathBytes, 4)
    view.setUint32(4 + pathBytes.length, data.length, true)
    entry.set(data, 8 + pathBytes.length)
    chunks.push(entry)
    assetBytesTotal += entry.length
  }
  const manifestBytes = encoder.encode(JSON.stringify(manifest))
  const header = new Uint8Array(32)
  const headerView = new DataView(header.buffer)
  header.set([0x51, 0x50, 0x4B, 0x00], 0)
  headerView.setUint32(4, 1, true)
  headerView.setUint32(8, 0, true)
  headerView.setUint32(12, 32, true)
  headerView.setBigUint64(16, BigInt(32 + assetBytesTotal), true)
  headerView.setBigUint64(24, BigInt(manifestBytes.length), true)

  const total = 32 + assetBytesTotal + manifestBytes.length
  const out = new Uint8Array(total)
  out.set(header, 0)
  let offset = 32
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  out.set(manifestBytes, offset)
  return out
}

async function sha256Hex(data: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(data))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

function createMemoryAdapter(fetchMap: Record<string, Uint8Array> = {}): {
  adapter: AssetRuntimeAdapter
  storage: MemoryAssetStorage
  fetchBytes: ReturnType<typeof vi.fn>
} {
  const storage = new MemoryAssetStorage()
  const fetchBytes = vi.fn(async (url: string) => {
    const payload = fetchMap[url]
    if (!payload) {
      throw new Error(`Not found: ${url}`)
    }
    return { data: new Uint8Array(payload), size: payload.byteLength }
  })
  return {
    storage,
    fetchBytes,
    adapter: {
      name: 'memory-test',
      storage,
      fetcher: { fetchBytes },
      crypto: { sha256: sha256Hex },
    },
  }
}

describe('runtime signature contract, compatibility, O(1) index, aliases, and cache-first dynamic bundles', () => {
  it('exposes global P-384 signature constants, canonical payload, base64url round-trip, and slash surface keys', () => {
    expect(QUA_RUNTIME_SIGNATURE_ALGORITHM).toBe('ecdsa-p384-sha384')
    expect(QUA_RUNTIME_SIGNATURE_RAW_BYTES).toBe(96)

    const sample = Uint8Array.from({ length: 96 }, (_, i) => (i * 7 + 13) & 0xFF)
    const encoded = base64UrlEncode(sample)
    expect(encoded).not.toMatch(/[+/=]/)
    expect(base64UrlDecode(encoded)).toEqual(sample)

    expect(createRuntimeSurfaceKey('pkg-shop', 'hud-main')).toBe('runtime/pkg-shop/hud-main')
    expect(isValidRuntimeSurfaceKey('runtime/pkg-shop/hud-main')).toBe(true)
    expect(isValidRuntimeSurfaceKey('runtime:pkg-shop:hud-main')).toBe(false)
    expect(isValidRuntimeSurfaceKey('runtime/../escape/hud')).toBe(false)
    expect(isValidRuntimeSurfaceKey('custom/pkg/hud')).toBe(false)

    const manifest: BundleManifest = {
      name: 'pkg-shop',
      version: '1.0.0',
      bundler: 'quack',
      created: '2026-01-01T00:00:00Z',
      format: 'qpk',
      bundleVersion: 2,
      merkleRoot: 'abc123',
      locales: ['default'],
      defaultLocale: 'default',
      assets: {},
      runtimePackage: {
        id: 'pkg-shop',
        version: '1.0.0',
        uiSurfaces: [{ id: 'shop', assetName: 'ui/shop.js' }],
        signature: {
          algorithm: QUA_RUNTIME_SIGNATURE_ALGORITHM,
          keyId: 'k1',
          value: encoded,
        },
      },
    }

    expect(hasExecutableRuntimeEntrypoints(manifest.runtimePackage!)).toBe(true)
    const payload = createRuntimePackageSignaturePayload(manifest)
    expect(payload.runtimePackage.signature).toBeUndefined()
    expect(canonicalJson(payload)).toBe(new TextDecoder().decode(createRuntimePackageSignatureBytes(manifest)))
  })

  it('evaluates extended VersionCompatibility and marks newer-host mismatches as upgradeCandidate', () => {
    expect(satisfiesSemverConstraint('1.4.2', '^1.2.0')).toBe(true)
    expect(satisfiesSemverConstraint('2.0.0', '^1.2.0')).toBe(false)
    expect(satisfiesSemverConstraint('1.2.9', '~1.2.0')).toBe(true)
    expect(satisfiesSemverConstraint('1.3.0', '~1.2.0')).toBe(false)
    expect(satisfiesSemverConstraint('1.5.0', '>=1.2.0 <2.0.0')).toBe(true)

    const evalTooNew = evaluateCompatibility(
      {
        minGameVersion: '1.0.0',
        maxGameVersion: '1.9.9',
        engineContractVersion: '^1.0.0',
        hostContractVersion: '^1.0.0',
        pluginContracts: { 'ui-surface': '^1.0.0' },
      },
      {
        appVersion: '2.0.0',
        engineContractVersion: '2.0.0',
        hostContractVersion: '2.0.0',
        pluginContracts: { 'ui-surface': '2.0.0' },
      },
      'Runtime package "pkg-old"',
    )
    expect(evalTooNew.compatible).toBe(false)
    expect(evalTooNew.upgradeCandidate).toBe(true)
    expect(evalTooNew.failures.map(f => f.reason)).toEqual([
      'game-version-too-new',
      'engine-contract-mismatch',
      'host-contract-mismatch',
      'plugin-contract-mismatch',
    ])

    const evalTooOld = evaluateCompatibility(
      { minGameVersion: '3.0.0' },
      { appVersion: '2.0.0' },
    )
    expect(evalTooOld.compatible).toBe(false)
    expect(evalTooOld.upgradeCandidate).toBe(false)

    const evalMissingPlugin = evaluateCompatibility(
      { pluginContracts: { '@quajs/plugin-ui-surface': '^1.0.0' } },
      { appVersion: '1.0.0', pluginContracts: {} },
      'Runtime package "pkg-needs-plugin"',
    )
    expect(evalMissingPlugin.compatible).toBe(false)
    expect(evalMissingPlugin.failures).toHaveLength(1)
    expect(evalMissingPlugin.failures[0].reason).toBe('plugin-contract-mismatch')
    expect(evalMissingPlugin.failures[0].actual).toBeUndefined()
    expect(evalMissingPlugin.failures[0].message).toContain('not installed')
  })

  it('routes lookups in O(1) across 120 bundles without repeatedly calling storage.getAllBundles, supports assetAliases, and detects additive collisions', async () => {
    const { adapter, storage } = createMemoryAdapter()
    const assets = new QuaAssets({ adapter, appVersion: '1.0.0' })
    await assets.initialize()

    for (let i = 0; i < 120; i++) {
      const pkgId = `pkg-${i}`
      const content = new TextEncoder().encode(`payload-${i}`)
      const hash = await sha256Hex(content)
      const manifest: BundleManifest = {
        name: pkgId,
        version: '1.0.0',
        bundler: 'quack',
        created: '2026-01-01T00:00:00Z',
        format: 'qpk',
        bundleVersion: 1,
        buildNumber: `b${i}`,
        locales: ['default'],
        defaultLocale: 'default',
        assets: {
          data: {
            [`item-${i}.txt`]: {
              name: `item-${i}.txt`,
              path: `assets/data/item-${i}.txt`,
              relativePath: `data/item-${i}.txt`,
              size: content.byteLength,
              hash,
              type: 'data',
              locales: ['default'],
            },
          },
        },
        runtimePackage: {
          id: pkgId,
          version: '1.0.0',
        },
      }
      const bytes = createQpkBuffer(manifest, { [`assets/data/item-${i}.txt`]: content })
      await assets.loadDynamicBundleFromBytes(bytes, `${pkgId}.qpk`)
    }

    const getAllSpy = vi.spyOn(storage, 'getAllBundles')
    for (let i = 0; i < 30; i++) {
      const idx = i * 4
      expect(await assets.getText('data', `item-${idx}.txt`, { targetPackageId: `pkg-${idx}` })).toBe(`payload-${idx}`)
    }
    // Index is built lazily at most once (not 30 times!).
    expect(getAllSpy.mock.calls.length).toBeLessThanOrEqual(1)

    // Test assetAliases fallback
    assets.setAssetAliases({ 'data/legacy-item.txt': 'data/item-42.txt' })
    expect(await assets.getText('data', 'legacy-item.txt')).toBe('payload-42')

    // Test additive collision detection
    const existingBundles: StoredBundle[] = await assets.getMountedBundles()
    const collidingManifest: BundleManifest = {
      name: 'pkg-new',
      version: '1.0.0',
      bundler: 'quack',
      created: '2026-01-01T00:00:00Z',
      format: 'qpk',
      locales: ['default'],
      defaultLocale: 'default',
      assets: {
        data: {
          'item-10.txt': {
            name: 'item-10.txt',
            path: 'assets/data/item-10.txt',
            relativePath: 'data/item-10.txt',
            size: 1,
            hash: 'x',
            type: 'data',
            locales: ['default'],
          },
        },
      },
      runtimePackage: { id: 'pkg-new', version: '1.0.0', contentMode: 'additive' },
    }
    const collisions = detectAdditiveAssetCollisions(collidingManifest, existingBundles)
    expect(collisions).toHaveLength(1)
    expect(collisions[0].existingPackageId).toBe('pkg-10')
  })

  it('serves cached dynamic bundles without fetching when expected identity matches', async () => {
    const data = new TextEncoder().encode('cached-pkg-body')
    const dataHash = await sha256Hex(data)
    const manifest: BundleManifest = {
      name: 'pkg-cached',
      version: '1.0.0',
      bundler: 'quack',
      created: '2026-01-01T00:00:00Z',
      format: 'qpk',
      bundleVersion: 1,
      buildNumber: 'b1',
      locales: ['default'],
      defaultLocale: 'default',
      assets: {
        data: {
          'hello.txt': {
            name: 'hello.txt',
            path: 'assets/data/hello.txt',
            relativePath: 'data/hello.txt',
            size: data.byteLength,
            hash: dataHash,
            type: 'data',
            locales: ['default'],
          },
        },
      },
      runtimePackage: {
        id: 'pkg-cached',
        version: '1.0.0',
      },
    }
    const qpkBytes = createQpkBuffer(manifest, { 'assets/data/hello.txt': data })
    const qpkHash = await sha256Hex(qpkBytes)
    const { adapter, fetchBytes } = createMemoryAdapter({ 'pkg-cached.qpk': qpkBytes })
    const assets = new QuaAssets({ adapter, appVersion: '1.0.0' })
    await assets.initialize()

    const expected = { name: 'pkg-cached', version: 1, buildNumber: 'b1', hash: qpkHash }
    await assets.loadDynamicBundle('pkg-cached.qpk', { expected })
    expect(fetchBytes).toHaveBeenCalledTimes(1)

    let sawCacheHit = false
    const cachedRecord = await assets.loadDynamicBundle('pkg-cached.qpk', {
      expected,
      onState: (state) => {
        if (state.phase === 'ready' && state.cacheHit)
          sawCacheHit = true
      },
    })
    expect(fetchBytes).toHaveBeenCalledTimes(1)
    expect(sawCacheHit).toBe(true)
    expect(cachedRecord.packageId).toBe('pkg-cached')
  })
})
