import type { BundleManifest, DynamicBundleRecord, RuntimePackageManifest } from '@quajs/assets'
import { webcrypto } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  base64UrlEncode,
  canonicalJson,
  createQuaCspPolicy,
  createRuntimePackageSignaturePayload,
  createWebRuntimeModuleLoader,
  createWebRuntimeTrustPolicy,
  generateWebP384KeyPair,
  QUA_RUNTIME_SIGNATURE_ALGORITHM,
  serializeCspPolicy,
  signRuntimePackageManifestWeb,
  verifyRuntimePackageSignature,
} from '../src/index'

describe('@quajs/security-web', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('verifies ECDSA P-384 + SHA-384 runtime package signatures with 96-byte raw IEEE P-1363 signatures and rejects P-256', async () => {
    const { privateKey, publicJwk } = await generateWebP384KeyPair()
    const manifest = createRuntimeManifest()
    const signedPackage = await signRuntimePackageManifestWeb(manifest, {
      privateKey,
      keyId: 'test-p384-key',
    })
    expect(signedPackage.signature?.algorithm).toBe('ecdsa-p384-sha384')
    expect(QUA_RUNTIME_SIGNATURE_ALGORITHM).toBe('ecdsa-p384-sha384')

    const bundle: DynamicBundleRecord = createDynamicBundle({
      ...manifest,
      runtimePackage: signedPackage,
    })

    await expect(verifyRuntimePackageSignature(
      { bundle, package: signedPackage },
      { keys: [{ id: 'test-p384-key', key: publicJwk }] },
    )).resolves.toBe(true)

    // P-256 must be rejected globally
    const p256 = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
    await expect(signRuntimePackageManifestWeb(manifest, { privateKey: p256.privateKey as CryptoKey })).rejects.toThrow(/P-384/)
    await expect(verifyRuntimePackageSignature(
      { bundle: { ...bundle, manifest: { ...bundle.manifest, defaultLocale: 'ja' } }, package: signedPackage },
      { keys: [{ id: 'test-p384-key', key: publicJwk }] },
    )).resolves.toBe(false)
    const p256Sig = await webcrypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      p256.privateKey,
      new TextEncoder().encode(canonicalJson(createRuntimePackageSignaturePayload(manifest))),
    )
    const legacyPkg: RuntimePackageManifest = {
      ...manifest.runtimePackage!,
      signature: {
        algorithm: 'ecdsa-p256-sha256',
        keyId: 'legacy-p256',
        value: base64UrlEncode(new Uint8Array(p256Sig)),
      },
    }
    await expect(verifyRuntimePackageSignature(
      { bundle: createDynamicBundle({ ...manifest, runtimePackage: legacyPkg }), package: legacyPkg },
      { keys: [{ id: 'legacy-p256', key: await webcrypto.subtle.exportKey('jwk', p256.publicKey) }] },
    )).resolves.toBe(false)
  })

  it('returns trust-level executionMode routing (trusted -> direct, sandboxed -> sandboxed) and sideEffectLimits', async () => {
    const trustedPair = await generateWebP384KeyPair()
    const ugcPair = await generateWebP384KeyPair()
    const manifest = createRuntimeManifest()

    const trustedPkg = await signRuntimePackageManifestWeb(manifest, { privateKey: trustedPair.privateKey, keyId: 'official' })
    const ugcPkg = await signRuntimePackageManifestWeb(manifest, { privateKey: ugcPair.privateKey, keyId: 'ugc' })

    const policy = createWebRuntimeTrustPolicy({
      keys: [
        { id: 'official', key: trustedPair.publicJwk, trustLevel: 'trusted', contentPolicy: 'additive', sideEffectLimits: { allowSaveMutations: false } },
        { id: 'ugc', key: ugcPair.publicJwk, trustLevel: 'sandboxed', contentPolicy: 'additive' },
      ],
    })

    const trustedResult = await policy.verifyPackage?.({
      bundle: createDynamicBundle({ ...manifest, runtimePackage: trustedPkg }),
      package: trustedPkg,
    })
    expect(trustedResult).toMatchObject({
      trusted: true,
      keyId: 'official',
      trustLevel: 'trusted',
      executionMode: 'direct',
      contentPolicy: 'additive',
      sideEffectLimits: { allowSaveMutations: false },
    })

    const ugcResult = await policy.verifyPackage?.({
      bundle: createDynamicBundle({ ...manifest, runtimePackage: ugcPkg }),
      package: ugcPkg,
    })
    expect(ugcResult).toMatchObject({
      trusted: true,
      keyId: 'ugc',
      trustLevel: 'sandboxed',
      executionMode: 'sandboxed',
      contentPolicy: 'additive',
    })
  })

  it('allows unsigned packages only when development mode explicitly opts in', async () => {
    const policy = createWebRuntimeTrustPolicy({ keys: [], allowUnsignedInDevelopment: true })
    expect(policy.allowUnsignedInDevelopment).toBe(true)
    const devResult = await policy.verifyPackage?.({
      bundle: createDynamicBundle(createRuntimeManifest()),
      package: createRuntimeManifest().runtimePackage!,
    })
    expect(devResult).toMatchObject({ trusted: true, executionMode: 'direct' })

    const strictPolicy = createWebRuntimeTrustPolicy({ keys: [], allowUnsignedInDevelopment: true, requireSignature: true })
    await expect(Promise.resolve(strictPolicy.verifyPackage?.({
      bundle: createDynamicBundle(createRuntimeManifest()),
      package: createRuntimeManifest().runtimePackage!,
    }))).resolves.toBe(false)
  })

  it('loads direct modules with host sharedModules singletons, relative intra-package imports, loadUiSurfaceModule, and routes sandboxed packages to sandboxEvaluator', async () => {
    const sharedSentinel = { tag: 'HOST_SINGLETON' }
    const files: Record<string, string> = {
      'ui/helper.js': `export const factor = 7;`,
      'ui/shop.js': `
        import { sentinel } from '@quajs/quaui';
        import { factor } from './helper.js';
        export default function render() { return { sentinel, value: factor * 6 }; }
      `,
    }
    const assets = {
      async getAsset(_type: string, name: string) {
        const src = files[name]
        if (!src)
          throw new Error(`Missing ${name}`)
        return { data: new TextEncoder().encode(src) }
      },
    } as any

    const sandboxEvaluator = vi.fn(async (_rec, code) => ({ sandboxedCodeLength: code.length }))
    const loader = createWebRuntimeModuleLoader({
      moduleUrlMode: 'data-url',
      sharedModules: {
        '@quajs/quaui': { sentinel: sharedSentinel },
      },
      sandboxEvaluator,
    })

    const manifest = createRuntimeManifest()
    const directMod = await loader.loadUiSurfaceModule!(
      { id: 'shop', assetName: 'ui/shop.js' },
      { assets, bundle: createDynamicBundle(manifest), package: manifest.runtimePackage!, executionMode: 'direct' },
    )
    const output = (directMod.default as () => { sentinel: unknown, value: number })()
    expect(output.sentinel).toBe(sharedSentinel)
    expect(output.value).toBe(42)

    const sandboxMod = await loader.loadUiSurfaceModule!(
      { id: 'shop', assetName: 'ui/shop.js' },
      { assets, bundle: createDynamicBundle(manifest), package: manifest.runtimePackage!, executionMode: 'sandboxed' },
    )
    expect(sandboxEvaluator).toHaveBeenCalledTimes(1)
    expect(sandboxMod.sandboxedCodeLength).toBeGreaterThan(0)
  })

  it('allows WebAssembly only on request, and never JavaScript eval', () => {
    const script = (options?: Parameters<typeof createQuaCspPolicy>[0]) => createQuaCspPolicy(options)['script-src']
    expect(script()).toEqual(['\'self\''])
    expect(script({ allowWebAssembly: true })).toEqual(['\'self\'', '\'wasm-unsafe-eval\''])
  })

  it('keeps blob runtime modules opt-in in CSP and loader behavior', async () => {
    expect(serializeCspPolicy(createQuaCspPolicy()).includes('script-src \'self\' blob:')).toBe(false)
    expect(serializeCspPolicy(createQuaCspPolicy({ allowRuntimeBlobModules: true }))).toContain('script-src \'self\' blob:')

    const loader = createWebRuntimeModuleLoader({ allowBlobFallback: false })
    await expect(loader.loadScriptModule?.(
      { id: 'module', packageId: 'pkg', bundleName: 'pkg', assetName: 'module.js' },
      { assets: createFakeAssets(), bundle: createDynamicBundle(createRuntimeManifest()), package: createRuntimeManifest().runtimePackage! },
    )).rejects.toThrow('Blob fallback enabled')
  })

  it('preserves string/JSX literals containing import-like text, detects circular imports, and cleans up on dispose()', async () => {
    const files: Record<string, string> = {
      'ui/text.js': `
        import { sentinel } from '@quajs/quaui';
        // comment mentioning from '@quajs/quaui'
        export const label = 'Hello from "@quajs/quaui" and import("./fake.js")';
        export const ref = sentinel;
      `,
      'ui/cycle-a.js': `import { b } from './cycle-b.js'; export const a = b + 1;`,
      'ui/cycle-b.js': `import { a } from './cycle-a.js'; export const b = a + 1;`,
    }
    const assets = {
      async getAsset(_type: string, name: string) {
        const src = files[name]
        if (!src)
          throw new Error(`Missing ${name}`)
        return { data: new TextEncoder().encode(src) }
      },
    } as any

    const sentinel = { id: 'ok' }
    const loader = createWebRuntimeModuleLoader({
      moduleUrlMode: 'data-url',
      sharedModules: { '@quajs/quaui': { sentinel } },
    })
    const manifest = createRuntimeManifest()

    const mod = await loader.loadUiSurfaceModule!(
      { id: 'text', assetName: 'ui/text.js' },
      { assets, bundle: createDynamicBundle(manifest), package: manifest.runtimePackage!, executionMode: 'direct' },
    )
    expect(mod.label).toBe('Hello from "@quajs/quaui" and import("./fake.js")')
    expect(mod.ref).toBe(sentinel)

    await expect(loader.loadUiSurfaceModule!(
      { id: 'cycle', assetName: 'ui/cycle-a.js' },
      { assets, bundle: createDynamicBundle(manifest), package: manifest.runtimePackage!, executionMode: 'direct' },
    )).rejects.toThrow(/Circular runtime module import/)

    loader.dispose()
  })
})

function createRuntimeManifest(): BundleManifest {
  return {
    name: 'pkg',
    version: '1.0.0',
    bundler: 'test',
    created: '2026-01-01T00:00:00.000Z',
    format: 'qpk',
    bundleVersion: 1,
    compression: { algorithm: 'none' },
    encryption: { enabled: false, algorithm: 'none' },
    locales: ['default'],
    defaultLocale: 'default',
    assets: {},
    merkleRoot: 'abc',
    runtimePackage: {
      id: 'pkg',
      version: '1.0.0',
      integrity: {
        algorithm: 'sha256',
        hash: 'abc',
      },
      scripts: [{
        id: 'module',
        assetName: 'module.js',
      }],
    },
  }
}

function createDynamicBundle(manifest: BundleManifest): DynamicBundleRecord {
  return {
    assetCount: 0,
    bundleName: 'pkg',
    bundleVersion: 1,
    hash: manifest.merkleRoot || '',
    loadedAt: 1,
    manifest,
    packageId: manifest.runtimePackage?.id,
    priority: 0,
    version: manifest.runtimePackage?.version,
  }
}

function createFakeAssets() {
  return {
    getAsset: vi.fn(),
  } as any
}
