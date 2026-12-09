import { generateKeyPairSync } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  buildHostSdkArtifact,
  buildRuntimePackageBuffer,
  generateP384KeyPair,
  QUA_RUNTIME_SIGNATURE_ALGORITHM,
  readQpkBuffer,
  verifyQpkBuffer,
  verifyRuntimePackageSignature,
} from '../src'

describe('generative runtime package builder & host SDK', () => {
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
})
