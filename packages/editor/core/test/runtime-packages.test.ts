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
})
