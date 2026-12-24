import type { BuildRuntimePackageInput } from '../src'
import { createHash, generateKeyPairSync } from 'node:crypto'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { MemoryAssetStorage, QuaAssets } from '@quajs/assets'
import { describe, expect, it, vi } from 'vitest'
import {
  buildHostSdkArtifact,
  buildRuntimePackageBuffer,
  generateP384KeyPair,
  HermesSdkError,
  QUA_RUNTIME_SIGNATURE_ALGORITHM,
  readQpkBuffer,
  validateRuntimePackage,
  verifyQpkBuffer,
  verifyRuntimePackageSignature,
} from '../src'

const hermesSdkStaged = Boolean(process.env.QUA_HERMES_AOT_SDK_DIR) || existsSync(resolve(import.meta.dirname, '../../../../.local/hermes-aot/sdk-manifest.json'))

describe('generative runtime package builder & host SDK', () => {
  it('gives unchanged script lines the same step ids on every build and in every version, so saves keep resolving', async () => {
    const build = async (extra: Record<string, string> = {}, version = '1.0.0') => {
      const built = await buildRuntimePackageBuffer({
        packageId: 'gen.stable',
        version,
        scripts: [{ id: 'fishing-intro', assetName: 'scripts/intro.qs' }],
        files: { 'scripts/intro.qs': 'Narrator: Cast your line.\n\nNarrator: Wait for a bite.\n', ...extra },
      })
      const script = (await readQpkBuffer(built.buffer)).assets.get('assets/scripts/intro.js')!
      return new TextDecoder().decode(script).match(/qs:[\w.:-]+/g)!
    }

    const ids = await build()
    expect(new Set(ids).size).toBeGreaterThanOrEqual(2)
    expect(ids.every(id => id.startsWith('qs:fishing-intro:'))).toBe(true)
    expect(await build()).toEqual(ids)
    expect(await build({ 'scripts/side.qs': 'Narrator: Elsewhere.\n' })).toEqual(ids)
    expect(await build({}, '2.0.0')).toEqual(ids)

    const extended = 'Narrator: Dawn breaks.\n\nNarrator: Cast your line.\n\nNarrator: Wait for a bite.\n'
    expect((await build({ 'scripts/intro.qs': extended }, '2.1.0')).filter(id => ids.includes(id))).toEqual(ids)
  })

  it('mounts a later version next to the previous one without choosing bundle numbers', async () => {
    const build = async (version: string, text: string) => new Uint8Array((await buildRuntimePackageBuffer({
      packageId: 'gen.tides',
      version,
      files: { 'data/tide.txt': text },
    })).buffer)
    const first = await build('1.0.0', 'low')
    const second = await build('1.1.0', 'high')
    const assets = new QuaAssets({
      adapter: {
        name: 'runtime-package-versions-test',
        storage: new MemoryAssetStorage(),
        crypto: { sha256: async data => createHash('sha256').update(data).digest('hex') },
      },
    })
    await assets.initialize()

    const mountedFirst = await assets.loadDynamicBundleFromBytes(first, 'tides-1.qpk')
    const mountedSecond = await assets.loadDynamicBundleFromBytes(second, 'tides-2.qpk')
    expect(mountedSecond.bundleVersionKey).not.toBe(mountedFirst.bundleVersionKey)
    expect(await assets.getText('data', 'tide.txt', { targetPackageId: 'gen.tides' })).toBe('high')

    // The same file keeps its identity, so loading it again reuses what is stored.
    expect((await assets.loadDynamicBundleFromBytes(second, 'tides-2.qpk')).bundleVersionKey).toBe(mountedSecond.bundleVersionKey)
    await assets.unloadDynamicBundle(mountedSecond.bundleVersionKey!)
    expect(await assets.getText('data', 'tide.txt', { targetPackageId: 'gen.tides' })).toBe('low')
  })

  it('compiles TSX + QSS + QuaScript into a signed ECDSA P-384 QPK buffer with contract.d.ts and source snapshot', async () => {
    const keys = generateP384KeyPair()
    const built = await buildRuntimePackageBuffer({
      packageId: 'gen.fishing-minigame',
      version: '1.0.0',
      contentMode: 'additive',
      activationMode: 'on-demand',
      compatibility: {
        minGameVersion: '1.0.0',
        maxGameVersion: '1.99.99',
        engineContractVersion: '^1.0.0',
      },
      contract: {
        contractVersion: '1.0.0',
        exports: {
          scopes: [{ scopeId: 'gen.fishing-minigame/state', schemaVersion: 1, access: 'read' }],
          uiSlots: [{ slotName: 'fishing-hud.toolbar' }],
        },
      },
      uiSurfaces: [
        {
          id: 'fishing-hud',
          assetName: 'ui/fishing-hud.tsx',
          qssAssets: ['styles/fishing.qss'],
          openOnActivate: false,
        },
      ],
      scripts: [
        { id: 'fishing-intro', assetName: 'scripts/intro.qs' },
      ],
      upstreamPackages: [
        {
          packageId: 'gen.upstream-voice',
          decorators: {
            Announce: {
              module: '@quajs/character',
              function: 'narrateWithEngine',
            },
          },
        },
      ],
      files: {
        'ui/fishing-hud.tsx': `
          import { defineUiSurface, UiSlot } from '@quajs/plugin-ui-surface'
          export interface FishingHudState { score: number }
          export default defineUiSurface({
            id: 'fishing-hud',
            render() {
              return <Panel id="hud"><Text>Fishing</Text><UiSlot name="fishing-hud.toolbar" /></Panel>
            },
          })
        `,
        'styles/fishing.qss': `
          #hud {
            width: 320px;
            background-color: #112233;
          }
        `,
        'scripts/intro.qs': `
          @Announce("Welcome to the harbor!")
          Narrator: Cast your line.
        `,
      },
      signing: {
        keyId: 'device-p384',
        privateKey: keys.privateKeyPem,
      },
    })

    expect(built.validation.valid).toBe(true)
    expect(built.runtimePackage.signature?.algorithm).toBe(QUA_RUNTIME_SIGNATURE_ALGORITHM)
    expect(built.runtimePackage.signature?.keyId).toBe('device-p384')
    expect(built.runtimePackage.sourceSnapshotAssetName).toBe('gen.fishing-minigame/source-snapshot.json')
    expect(built.runtimePackage.contract?.typesAssetName).toBe('gen.fishing-minigame/contract.d.ts')
    expect(built.contractDts).toContain('export interface FishingHudState')

    const verified = await verifyQpkBuffer(built.buffer, {
      expectedKeyId: 'device-p384',
      publicKey: keys.publicKeyPem,
      requireSignature: true,
    })
    expect(verified).toEqual({ valid: true, errors: [] })
    expect(await verifyQpkBuffer(built.buffer, { requireSignature: true })).toMatchObject({ valid: false })
    expect(verifyRuntimePackageSignature(built.manifest, keys.publicKeyJwk)).toBe(true)

    const decoded = await readQpkBuffer(built.buffer)
    expect(decoded.assets.has('assets/scripts/ui/fishing-hud.js')).toBe(true)
    expect(decoded.assets.has('assets/scripts/intro.js')).toBe(true)
    expect(decoded.assets.has('assets/data/styles/fishing.qss')).toBe(true)
    expect(decoded.assets.has('assets/data/styles/fishing.qss.json')).toBe(true)
    expect(decoded.assets.has('assets/data/gen.fishing-minigame/contract.d.ts')).toBe(true)
    expect(decoded.assets.has('assets/data/gen.fishing-minigame/source-snapshot.json')).toBe(true)

    expect(decoded.manifest.assets.scripts?.['ui/fishing-hud.js']).not.toHaveProperty('content')
    const renamed = { ...built.manifest, name: 'different-bundle' }
    expect(verifyRuntimePackageSignature(renamed, keys.publicKeyPem)).toBe(false)
    expect(verifyRuntimePackageSignature({ ...built.manifest, assets: {} }, keys.publicKeyPem)).toBe(false)

    const compiledTsx = decoded.assets.get('assets/scripts/ui/fishing-hud.js')!.toString('utf8')
    expect(compiledTsx).toContain('@quajs/quaui/jsx-runtime')
  })

  it('rejects colliding compiled asset paths', async () => {
    await expect(buildRuntimePackageBuffer({
      packageId: 'duplicate',
      version: '1',
      files: { 'scripts/a.ts': 'export {}', 'scripts/a.js': 'export {}' },
    })).rejects.toThrow('Duplicate runtime package asset')
  })

  it('rewrites side-effect and dynamic imports and keeps implementation defaults out of declarations', async () => {
    const built = await buildRuntimePackageBuffer({
      packageId: 'imports',
      version: '1',
      files: {
        'entry.ts': 'import "./side.ts"; export function pick<T>(x: T, label: string = "implementation default"): T { return x }',
        'lazy.js': 'export const load = () => import("./side.ts"); export const text = "import from example.ts"',
        'side.ts': 'export {}',
      },
    })
    const { assets } = await readQpkBuffer(built.buffer)
    expect(assets.get('assets/scripts/entry.js')!.toString()).toContain('import "./side.js"')
    expect(assets.get('assets/scripts/lazy.js')!.toString()).toContain('import("./side.js")')
    expect(built.contractDts).toMatch(/pick<T>\(x: T, label\?: string\): T/)
    expect(built.contractDts).not.toContain('implementation default')
  })

  it('points relative imports at emitted assets across the scripts/ prefix and omitted extensions', async () => {
    const built = await buildRuntimePackageBuffer({
      packageId: 'layout',
      version: '1',
      files: {
        'scripts/story/intro.ts': 'import { hero } from "../../lib/names"; import "../shared.ts"; import "./missing"; export default hero',
        'scripts/shared.ts': 'export * from "../lib/names.js"',
        'lib/names.ts': 'export const hero = "Alice"; export const lazy = () => import("../scripts/story/intro")',
      },
    })
    const { assets } = await readQpkBuffer(built.buffer)
    const intro = assets.get('assets/scripts/story/intro.js')!.toString()
    expect(intro).toContain('from "../lib/names.js"')
    expect(intro).toContain('import "../shared.js"')
    expect(intro).toContain('import "./missing"')
    expect(assets.get('assets/scripts/shared.js')!.toString()).toContain('from "./lib/names.js"')
    expect(assets.get('assets/scripts/lib/names.js')!.toString()).toContain('import("../story/intro.js")')
  })

  it('preserves explicitly supplied contract declarations and requires a signature when a verification key is supplied', async () => {
    const declaration = 'export declare const shop: string'
    const built = await buildRuntimePackageBuffer({
      packageId: 'shop',
      version: '1',
      contract: { contractVersion: '1', typesAssetName: 'data/api.d.ts' },
      files: { 'data/api.d.ts': declaration, 'shop.ts': 'export const item = 1' },
    })
    expect(built.contractDts).toBe(declaration)
    expect(built.runtimePackage.contract?.typesAssetName).toBe('api.d.ts')
    expect(await verifyQpkBuffer(built.buffer, { publicKey: generateP384KeyPair().publicKeyPem })).toMatchObject({ valid: false })
  })

  it('rejects legacy P-256 keys, additive asset collisions, and colon UI surface IDs', async () => {
    const p256 = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    await expect(buildRuntimePackageBuffer({
      packageId: 'gen.bad-key',
      version: '1.0.0',
      files: { 'scripts/a.ts': 'export const ok = true' },
      scripts: [{ id: 'a', assetName: 'scripts/a.ts' }],
      signing: {
        keyId: 'p256-key',
        privateKey: p256.privateKey.export({ format: 'pem', type: 'pkcs8' }),
      },
    })).rejects.toThrow(/P-384/)

    await expect(buildRuntimePackageBuffer({
      packageId: 'gen.collision',
      version: '1.0.0',
      contentMode: 'additive',
      baseAssetPaths: ['images/bg.png'],
      files: { 'images/bg.png': new Uint8Array([1, 2, 3]) },
    })).rejects.toThrow(/additive-asset-collision/)

    await expect(buildRuntimePackageBuffer({
      packageId: 'gen.bad-surface',
      version: '1.0.0',
      uiSurfaces: [{ id: 'bad:colon', assetName: 'ui/bad.tsx' }],
      files: { 'ui/bad.tsx': 'export default { id: "bad:colon", render: () => null }' },
    })).rejects.toThrow(/invalid-ui-surface-key/)

    await expect(buildRuntimePackageBuffer({
      packageId: 'gen.bad-qss',
      version: '1.0.0',
      files: { 'styles/broken.qss': '#hud { width: 100px' },
    })).rejects.toThrow(/Invalid QSS/)
  })

  it('builds a zero-source-disclosure Host SDK artifact and rejects non-.d.ts files', async () => {
    const sdk = await buildHostSdkArtifact({
      gameId: 'starlight-chronicle',
      gameVersion: '2.1.0',
      engineContractVersion: '1.0.0',
      hostContractVersion: '1.0.0',
      pluginContracts: { '@quajs/plugin-ui-surface': '1.0.0' },
      declarations: {
        'types/game-api.d.ts': 'export interface WorldState { day: number }',
      },
      qssTokenSources: [
        ':root { --qua-accent: #55aaff; --qua-surface-bg: rgba(16, 20, 32, 0.92); }',
      ],
      assetCatalog: [
        { assetId: 'images/harbor.png', type: 'images', tags: ['exterior', 'harbor'] },
      ],
      scopes: [
        { scopeId: 'core/world', schemaVersion: 1, externalAccess: 'read' },
      ],
      uiSlots: [
        { slotName: 'hud.top-right', description: 'Top-right HUD badges' },
      ],
      hostActions: [
        { name: 'grantGold', description: 'Grant gold safely through host policy' },
      ],
    })

    expect(sdk.schemaVersion).toBe(1)
    expect(sdk.designTokens['--qua-accent']).toBe('#55aaff')
    expect(sdk.declarations['types/game-api.d.ts']).toContain('WorldState')
    expect(sdk.scopes).toHaveLength(1)
    expect(sdk.uiSlots[0].slotName).toBe('hud.top-right')

    await expect(buildHostSdkArtifact({
      gameId: 'starlight-chronicle',
      gameVersion: '2.1.0',
      declarations: {
        'src/secret-ending.ts': 'export const secret = true',
      },
    })).rejects.toThrow(/only permits public TypeScript declaration files/)
  })

  it('validates entry bytecode variant asset existence', async () => {
    const baseBuilt = await buildRuntimePackageBuffer({
      packageId: 'dlc.variant-check',
      version: '1.0.0',
      scripts: [{ id: 'ch2', assetName: 'scripts/ch2.ts' }],
      files: {
        'scripts/ch2.ts': 'export default function ch2() { return [] }',
      },
    })

    const brokenManifest = structuredClone(baseBuilt.manifest)
    brokenManifest.runtimePackage!.scripts![0]!.variants = {
      'hermes-hbc-100': { assetName: 'missing-ch2.hbc' },
    }
    const check = validateRuntimePackage(brokenManifest, baseBuilt.assets)
    expect(check.valid).toBe(false)
    expect(check.diagnostics.some(d => d.code === 'missing-module-asset' && d.assetName === 'missing-ch2.hbc')).toBe(true)
  })

  it.skipIf(!hermesSdkStaged)('emits signed .hbc variants for scripts and uiSurfaces', async () => {
    const keys = generateP384KeyPair()
    const hbcBuilt = await buildRuntimePackageBuffer({
      packageId: 'dlc.hermes-signed',
      version: '1.0.0',
      hermesAot: true,
      signing: {
        keyId: 'studio-p384',
        privateKey: keys.privateKeyPem,
      },
      scripts: [{ id: 'opening', assetName: 'scripts/opening.ts' }],
      uiSurfaces: [{ id: 'badge', assetName: 'ui/badge.tsx' }],
      files: {
        'scripts/helper.ts': 'export const label = "AOT-DLC"',
        'scripts/opening.ts': 'import { label } from "./helper"\nexport default function opening() { return [{ uuid: "s1", async run() { return label } }] }',
        'ui/badge.tsx': 'export default { id: "badge", render: () => ({ type: "box", props: {}, children: ["ok"] }) }',
      },
    })
    expect(hbcBuilt.runtimePackage.scripts?.[0]?.variants?.['hermes-hbc-100']?.assetName).toBe('opening.hbc')
    expect(hbcBuilt.runtimePackage.uiSurfaces?.[0]?.variants?.['hermes-hbc-100']?.assetName).toBe('ui/badge.hbc')
    expect(hbcBuilt.manifest.assets.scripts['opening.hbc']).toBeDefined()
    expect(hbcBuilt.manifest.assets.scripts['ui/badge.hbc']).toBeDefined()
    const verified = await verifyQpkBuffer(hbcBuilt.buffer, { publicKey: keys.publicKeyPem })
    expect(verified.valid).toBe(true)
  })

  it.skipIf(!hermesSdkStaged)('embeds only reachable modules in reproducible bytecode', async () => {
    const build = async () => {
      const built = await buildRuntimePackageBuffer({
        packageId: 'dlc.reachable',
        version: '1.0.0',
        hermesAot: true,
        scripts: [
          { id: 'one', assetName: 'scripts/chapters/one.ts' },
          { id: 'any', assetName: 'scripts/any.ts' },
        ],
        files: {
          'scripts/chapters/one.ts': 'import { shared } from "../shared"\nexport default () => shared + "one-marker"',
          'scripts/shared.ts': 'export const shared = "shared-marker"\nexport const lazy = () => import("./chapters/lazy")',
          'scripts/chapters/lazy.ts': 'export default "lazy-marker"',
          'scripts/unrelated.ts': 'export default "unrelated-marker"',
          'scripts/any.ts': 'export default (name: string) => import("./" + name)',
        },
      })
      const bytecode = (name: string) => Buffer.from(built.assets.find(asset => asset.name === name)!.content!)
      return { one: bytecode('chapters/one.hbc'), any: bytecode('any.hbc') }
    }
    const [first, second] = await Promise.all([build(), build()])
    expect(first).toEqual(second)
    const markers = (bytes: Buffer) => ['one', 'shared', 'lazy', 'unrelated'].filter(name => bytes.includes(`${name}-marker`))
    expect(markers(first.one)).toEqual(['one', 'shared', 'lazy'])
    // A computed import can name any module in the package.
    expect(markers(first.any)).toEqual(['one', 'shared', 'lazy', 'unrelated'])
  })

  const buildScript = async (options: Pick<BuildRuntimePackageInput, 'metadata' | 'hermesAot'>) => await buildRuntimePackageBuffer({
    packageId: 'dlc.script',
    version: '1.0.0',
    ...options,
    scripts: [{ id: 'ch2', assetName: 'scripts/ch2.ts' }],
    files: { 'scripts/ch2.ts': 'export default () => []' },
  })
  const nativeMetadata = {
    nativeRenderer: { packageName: '@quajs/native-renderer', versionRange: '^0.1.0', capabilityIds: [], nativeCode: false },
  }

  it.skipIf(!hermesSdkStaged)('compiles packages that target Native without being asked', async () => {
    const native = await buildScript({ metadata: nativeMetadata })
    expect(native.runtimePackage.scripts?.[0]?.variants).toEqual({ 'hermes-hbc-100': { assetName: 'ch2.hbc' } })
    expect(native.validation).toEqual({ valid: true, diagnostics: [] })

    const other = await buildScript({})
    expect(other.runtimePackage.scripts?.[0]?.variants).toBeUndefined()
    expect(Object.keys(other.manifest.assets.scripts)).toEqual(['ch2.js'])
  })

  it('refuses to build a Native package without the Hermes SDK, unless told to', async () => {
    vi.stubEnv('QUA_HERMES_AOT_SDK_DIR', join(tmpdir(), 'no-hermes-sdk'))
    try {
      await expect(buildScript({ metadata: nativeMetadata })).rejects.toThrow(/Hermes AOT SDK[\s\S]*set hermesAot to false/)
      await expect(buildScript({ metadata: nativeMetadata })).rejects.toBeInstanceOf(HermesSdkError)

      const text = await buildScript({ metadata: nativeMetadata, hermesAot: false })
      expect(text.validation).toEqual({
        valid: true,
        diagnostics: [expect.objectContaining({ severity: 'warning', code: 'missing-hermes-bytecode', assetName: 'ch2.js' })],
      })
      expect((await buildScript({})).validation.diagnostics).toEqual([])
    }
    finally {
      vi.unstubAllEnvs()
    }
  })
})
