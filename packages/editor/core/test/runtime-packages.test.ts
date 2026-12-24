import { createMemoryAssetsAdapter } from '@quajs/assets-memory'
import { QuaEngine } from '@quajs/engine'
import { describe, expect, it } from 'vitest'
import { executeRuntimePackageCommand } from '../src/preview/runtime-packages.js'
import { readEngineStorage } from '../src/preview/runtime-storage.js'

describe('@quajs/editor-core runtime packages & scope inspection', () => {
  it('exposes engine:scopes, engine:runtime-packages, engine:disabled-targets, and engine:faults in storage catalog and runtime package commands', async () => {
    const engine = new QuaEngine({
      assets: { adapter: createMemoryAssetsAdapter() },
      appVersion: '1.0.0',
    })
    await engine.init()
    engine.defineScope('core/public', { initialState: { gold: 42 }, externalAccess: 'read' })
    engine.defineScope('core/secret', { initialState: { key: 'hidden' }, externalAccess: 'private' })

    const catalog = await readEngineStorage(engine, { action: 'catalog' })
    const sourceIds = (catalog.sources || []).map(s => s.id)
    expect(sourceIds).toEqual(expect.arrayContaining([
      'engine:scopes',
      'engine:runtime-packages',
      'engine:disabled-targets',
      'engine:faults',
    ]))

    const scopesPage = await readEngineStorage(engine, { action: 'page', source: 'engine:scopes' })
    expect(scopesPage.rows?.map(r => r.key)).toEqual(expect.arrayContaining(['core/public', 'core/secret']))

    const disabledRes = await executeRuntimePackageCommand(engine, {
      kind: 'disable',
      targetKind: 'story-node',
      targetId: 'node.deprecated',
      reason: 'editor-test',
    })
    expect(disabledRes.snapshot.disabledTargets).toEqual([
      expect.objectContaining({ targetKind: 'story-node', targetId: 'node.deprecated' }),
    ])

    const faultRes = await executeRuntimePackageCommand(engine, {
      kind: 'simulate-fault',
      packageId: 'gen.sim-pkg',
      phase: 'ui-render',
      message: 'simulated boom',
    })
    expect(faultRes.snapshot.faults).toEqual([
      expect.objectContaining({ packageId: 'gen.sim-pkg', phase: 'ui-render' }),
    ])

    const faultsPage = await readEngineStorage(engine, { action: 'page', source: 'engine:faults' })
    expect(faultsPage.rows?.length).toBe(1)

    // Extract player-safe context omits private scopes
    const safeContext = await executeRuntimePackageCommand(engine, {
      kind: 'extract-context',
      disclosurePolicy: 'player-safe',
    })
    expect(safeContext.contextDetail?.text).toContain('core/public')
    expect(safeContext.contextDetail?.text).not.toContain('core/secret')
  })
  it('hot-loads package bytes under the requested bundle name', async () => {
    const engine = new QuaEngine({
      assets: { adapter: createMemoryAssetsAdapter() },
      appVersion: '1.0.0',
      trustPolicy: { allowUnsignedInDevelopment: true },
    })
    await engine.init()
    const bytesBase64 = (id: string) => Buffer.from(createPackage(id)).toString('base64')
    const named = await executeRuntimePackageCommand(engine, { kind: 'load', bytesBase64: bytesBase64('gen.named'), bundleName: 'draft' })
    expect(named.snapshot.packages).toEqual([
      expect.objectContaining({ id: 'gen.named', state: 'active', bundleName: 'draft' }),
    ])
    const unnamed = await executeRuntimePackageCommand(engine, { kind: 'load', bytesBase64: bytesBase64('gen.unnamed') })
    expect(unnamed.snapshot.packages).toContainEqual(expect.objectContaining({ id: 'gen.unnamed', bundleName: 'gen.unnamed' }))
    await engine.destroy()
  })
})

/** The smallest QPK: a header followed by its manifest. */
function createPackage(id: string): Uint8Array {
  const manifest = new TextEncoder().encode(JSON.stringify({
    name: id,
    version: '1.0.0',
    bundler: 'quack',
    created: '2026-01-01T00:00:00Z',
    format: 'qpk',
    bundleVersion: 1,
    buildNumber: 'b1',
    locales: ['default'],
    defaultLocale: 'default',
    assets: {},
    runtimePackage: { id, version: '1.0.0' },
  }))
  const bytes = new Uint8Array(32 + manifest.length)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, 0x51504B00, false)
  view.setUint32(4, 1, true)
  view.setUint32(12, 32, true)
  view.setBigUint64(16, 32n, true)
  view.setBigUint64(24, BigInt(manifest.length), true)
  bytes.set(manifest, 32)
  return bytes
}
