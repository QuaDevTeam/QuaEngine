import type { AssetRuntimeAdapter, BundleManifest } from '@quajs/assets'
import type { EngineContext, EnginePlugin, RuntimeModuleLoader } from '../src/index'
import { MemoryAssetStorage } from '@quajs/assets'
import { createStore } from '@quajs/store'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  BaseEnginePlugin,
  getUiOverlayHostProjection,
  LogicToRenderEvents,
  QuaEngine,
  Scene,
  UiOverlayPlugin,
} from '../src/index'

function createQpkBytes(manifest: BundleManifest, files: Record<string, Uint8Array>): Uint8Array {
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

  const out = new Uint8Array(32 + assetBytesTotal + manifestBytes.length)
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

async function buildTestPackage(
  id: string,
  version: string,
  runtimePackage: Partial<NonNullable<BundleManifest['runtimePackage']>> = {},
  extraData: Record<string, string> = {},
  bundleVersion = 1,
): Promise<Uint8Array> {
  const files: Record<string, Uint8Array> = {}
  const dataAssets: Record<string, any> = {}
  for (const [name, content] of Object.entries(extraData)) {
    const bytes = new TextEncoder().encode(content)
    const hash = await sha256Hex(bytes)
    files[`assets/data/${name}`] = bytes
    dataAssets[name] = {
      name,
      path: `assets/data/${name}`,
      relativePath: `data/${name}`,
      size: bytes.byteLength,
      hash,
      type: 'data',
      locales: ['default'],
    }
  }
  const manifest: BundleManifest = {
    name: id,
    version,
    bundler: 'quack',
    created: '2026-01-01T00:00:00Z',
    format: 'qpk',
    bundleVersion,
    buildNumber: `v${version}-b${bundleVersion}`,
    locales: ['default'],
    defaultLocale: 'default',
    assets: Object.keys(dataAssets).length ? { data: dataAssets } : {},
    runtimePackage: {
      id,
      version,
      ...runtimePackage,
    },
  }
  return createQpkBytes(manifest, files)
}

function createMemoryAdapter(fetchMap: Record<string, Uint8Array> = {}): AssetRuntimeAdapter {
  return {
    name: 'memory-lifecycle-test',
    storage: new MemoryAssetStorage(),
    fetcher: {
      async fetchBytes(url: string) {
        const bytes = fetchMap[url]
        if (!bytes) {
          throw new Error(`Not found: ${url}`)
        }
        return { data: new Uint8Array(bytes), size: bytes.byteLength }
      },
    },
    crypto: { sha256: sha256Hex },
  }
}

describe('generative runtime architecture, scopes, lifecycle hooks, quarantine, and upgrades', () => {
  const engines: QuaEngine[] = []

  afterEach(async () => {
    while (engines.length > 0) {
      await engines.pop()?.destroy().catch(() => {})
    }
    QuaEngine.resetInstance()
  })

  function trackEngine(engine: QuaEngine): QuaEngine {
    engines.push(engine)
    return engine
  }

  it('supports regular custom save/load/rewind lifecycle hooks, extra plugin stores without rollback history, and scope lifecycles', async () => {
    const events: string[] = []
    let blockNextSave = false
    let customRollbackCalled = false

    const extraStore = createStore({
      name: 'custom-inventory',
      state: { gold: 10 },
      mutations: {
        setGold(state: any, gold: number) {
          state.gold = gold
        },
      },
    })

    const engine = trackEngine(new QuaEngine({
      appVersion: '1.0.0',
      assets: { adapter: createMemoryAdapter() },
      rollback: { saves: { includeRollbackHistory: false } },
      saves: { preview: { defaults: { mode: 'disabled' } } },
      lifecycle: {
        onBeforeSave(ctx) {
          events.push(`beforeSave:${ctx.slotId}`)
          if (blockNextSave) {
            return { mode: 'block', reason: 'combat-in-progress' }
          }
          return { mode: 'custom', metadataPatch: { chapterTag: 'boss-prep' } }
        },
        onAfterSave(ctx) {
          events.push(`afterSave:${ctx.slotId}`)
        },
        onAfterLoad(ctx) {
          events.push(`afterLoad:${ctx.slotId}:${String(ctx.slotMetadata?.chapterTag)}`)
        },
      },
    }))

    class MetaPlugin extends BaseEnginePlugin {
      readonly name = 'meta-plugin'
      readonly id = 'meta'
      override onBeforeSave() {
        return { mode: 'custom' as const, extraData: { badge: 'gold-star' } }
      }

      override onAfterLoad(ctx: any) {
        events.push(`pluginAfterLoad:${ctx.pluginSaveData?.meta?.badge}`)
      }
    }

    engine.use(new MetaPlugin())
    await engine.init()
    engine.registerPluginStore('custom-inventory', extraStore)

    // Define scopes with custom lifecycles
    engine.defineScope('session', { initialState: { hp: 100 }, lifecycle: { onRollback: 'restore', onLoad: 'restore' } })
    engine.defineScope('meta-memory', { initialState: { deaths: 0 }, lifecycle: { onRollback: 'preserve', onLoad: 'preserve' } })
    engine.defineScope('ephemeral', { initialState: { draft: 'tmp' }, lifecycle: { onSave: 'exclude', onLoad: 'merge' } })

    // Run 2 steps so rollback has history
    await engine.dialogue([
      {
        uuid: 'step-1',
        run: async () => {
          engine.patchScopeState('session', { hp: 80 })
          engine.patchScopeState('meta-memory', { deaths: 1 })
        },
      },
      {
        uuid: 'step-2',
        run: async () => {
          engine.patchScopeState('session', { hp: 40 })
          engine.patchScopeState('meta-memory', { deaths: 2 })
        },
      },
    ])

    // Rollback to step-1: 'session' restores to 80, 'meta-memory' preserves 2!
    await engine.rollback('step-1')
    expect(engine.getScopeValue('session', 'hp')).toBe(80)
    expect(engine.getScopeValue('meta-memory', 'deaths')).toBe(2)

    // Test custom rollback hook interception
    const unregisterCustomRollback = engine.registerLifecycleHooks({
      onResolveRollback() {
        return {
          mode: 'custom',
          handler: async () => {
            customRollbackCalled = true
          },
        }
      },
    })
    await engine.rollback('step-1')
    expect(customRollbackCalled).toBe(true)
    unregisterCustomRollback()

    // Test save block
    blockNextSave = true
    await expect(engine.saveToSlot('slot-1')).rejects.toThrow('combat-in-progress')
    blockNextSave = false

    // Test save with decoupled extraStore (includeRollbackHistory is false!)
    extraStore.commit('setGold', 250)
    engine.patchScopeState('session', { hp: 55 })
    await engine.saveToSlot('slot-1')

    // Mutate after save
    extraStore.commit('setGold', 0)
    engine.patchScopeState('session', { hp: 5 })
    engine.patchScopeState('meta-memory', { deaths: 9 })

    // Load slot-1: extraStore restores 250, session restores 55, meta-memory preserves 9!
    await engine.loadFromSlot('slot-1', { force: true })
    expect(extraStore.state.gold).toBe(250)
    expect(engine.getScopeValue('session', 'hp')).toBe(55)
    expect(engine.getScopeValue('meta-memory', 'deaths')).toBe(9)
    expect(events).toEqual([
      'beforeSave:slot-1',
      'beforeSave:slot-1',
      'afterSave:slot-1',
      'afterLoad:slot-1:boss-prep',
      'pluginAfterLoad:gold-star',
    ])
  })

  it('enforces Player Sovereignty (force: true overrides dynamic package load block), cross-package scope access, side-effect limits, PRNG, timers, and Fault Quarantine', async () => {
    const pkgABytes = await buildTestPackage('pkg-a', '1.0.0', {
      contentMode: 'additive',
      plugins: [{ id: 'pkg-a-plugin', kind: 'engine', assetName: 'plugins/a.js' }],
    }, { 'a-only.txt': 'hello' })
    const pkgBBytes = await buildTestPackage('pkg-b', '1.0.0', {
      contentMode: 'additive',
      dependencies: ['pkg-a'],
      plugins: [{ id: 'pkg-b-plugin', kind: 'engine', assetName: 'plugins/b.js' }],
    }, { 'b-only.txt': 'world' })
    const collidingBytes = await buildTestPackage('pkg-collide', '1.0.0', {
      contentMode: 'additive',
    }, { 'a-only.txt': 'overwrite-attempt' })

    let pkgAFacade!: any
    let pkgBFacade!: any
    let throwOnStep = false
    const faults: any[] = []

    const loader: RuntimeModuleLoader = {
      async loadEnginePluginModule(record) {
        if (record.id === 'pkg-a-plugin') {
          return {
            default: {
              name: 'pkg-a-plugin',
              init(ctx: EngineContext) {
                pkgAFacade = ctx.engine
                ctx.engine.defineScope('pkg-a:private', { initialState: { secret: 1 }, externalAccess: 'private' })
                ctx.engine.defineScope('pkg-a:readonly', { initialState: { level: 5 }, externalAccess: 'read' })
                ctx.engine.defineScope('pkg-a:log', { initialState: { items: [] as string[] }, externalAccess: 'append' })
                ctx.engine.registerPackageApi('pkg-a', 'double', (n: unknown) => Number(n) * 2)
              },
              onBeforeLoad() {
                return { mode: 'block' as const, reason: 'pkg-a-forbids-load' }
              },
              onStep() {
                if (throwOnStep) {
                  throw new Error('boom-inside-pkg-a')
                }
              },
            } satisfies EnginePlugin,
          }
        }
        return {
          default: {
            name: 'pkg-b-plugin',
            init(ctx: EngineContext) {
              pkgBFacade = ctx.engine
            },
          } satisfies EnginePlugin,
        }
      },
    }

    const engine = trackEngine(new QuaEngine({
      appVersion: '1.0.0',
      assets: { adapter: createMemoryAdapter() },
      saves: { preview: { defaults: { mode: 'disabled' } } },
      runtimeModuleLoader: loader,
      trustPolicy: {
        allowUnsignedInDevelopment: true,
        verifyPackage: () => ({
          trusted: true,
          executionMode: 'direct',
          contentPolicy: 'additive',
          sideEffectLimits: {
            allowSaveMutations: false,
            maxActiveOverlays: 1,
            maxActiveTimers: 1,
            maxScopeBytes: 512,
          },
        }),
      },
    }))
    engine.use(new UiOverlayPlugin())
    await engine.init()
    engine.getPipeline().on(LogicToRenderEvents.RUNTIME_PACKAGE_FAULT, (ctx: any) => {
      faults.push(ctx.event.payload)
    })

    await engine.loadRuntimePackageFromBytes(pkgABytes, 'pkg-a.qpk')
    await engine.loadRuntimePackageFromBytes(pkgBBytes, 'pkg-b.qpk')

    // Additive asset collision rejected
    await expect(engine.loadRuntimePackageFromBytes(collidingBytes, 'pkg-collide.qpk')).rejects.toThrow(/cannot overwrite existing assets/)

    // Cross-package scope access enforcement
    expect(() => pkgBFacade.getScopeState('pkg-a:private')).toThrow(/private scope/)
    expect(pkgBFacade.getScopeValue('pkg-a:readonly', 'level')).toBe(5)
    const listener = vi.fn()
    pkgBFacade.onScopeChange('later-private', listener)
    pkgAFacade.defineScope('later-private', { initialState: { value: 1 } })
    pkgAFacade.patchScopeState('later-private', { value: 2 })
    expect(listener).not.toHaveBeenCalled()
    expect(() => pkgBFacade.patchScopeState('pkg-a:readonly', { level: 9 })).toThrow(/not allowed to write/)
    expect(pkgBFacade.appendScopeEntry('pkg-a:log', 'items', 'quest-1')).toEqual(['quest-1'])
    expect(() => pkgBFacade.setScopeState('pkg-a:log', { items: [] })).toThrow(/not allowed to write/)

    // Cross-package API call
    expect(await engine.callPackageApi<number>('pkg-a', 'double', 21)).toBe(42)

    // Side-effect limits
    expect(() => pkgAFacade.saveToSlot('illegal')).toThrow(/not permitted to mutate save slots/)
    await pkgAFacade.showUI('hud-1', { hostMode: 'none', overlayStack: 'hud' })
    // Non-modal HUD must NOT hijack active scene into UiOverlayHostSceneShell
    expect(getUiOverlayHostProjection(engine)).toBeUndefined()
    await expect(pkgAFacade.showUI('hud-2', { hostMode: 'none', overlayStack: 'hud' })).rejects.toThrow(/maxActiveOverlays/)

    // Timer limit + manual advance
    let timerFired = 0
    const handle = pkgAFacade.timers.setTimeout(() => {
      timerFired++
    }, 100)
    expect(() => pkgAFacade.timers.setTimeout(() => {}, 100)).toThrow(/maxActiveTimers/)
    await engine.timers.advance(100)
    expect(timerFired).toBe(1)
    handle.clear()

    // Deterministic save-aware PRNG
    const rng = engine.createScopedRandom('combat', 12345)
    const firstRoll = rng.int(1, 1000)
    await engine.saveToSlot('rng-slot')
    const secondRoll = rng.int(1, 1000)
    // Player Sovereignty: without force, pkg-a blocks; with force: true, load succeeds!
    await expect(engine.loadFromSlot('rng-slot')).rejects.toThrow('pkg-a-forbids-load')
    await engine.loadFromSlot('rng-slot', { force: true })
    expect(rng.int(1, 1000)).toBe(secondRoll)
    expect(firstRoll).not.toBe(secondRoll)

    // Fault Quarantine: uncaught throw inside pkg-a's onStep quarantines ONLY pkg-a, main dialogue finishes cleanly!
    throwOnStep = true
    let mainGameContinued = false
    await engine.dialogue([
      {
        uuid: 'safe-step',
        run: () => {
          mainGameContinued = true
        },
      },
    ])
    expect(mainGameContinued).toBe(true)
    expect(engine.isRuntimeTargetDisabled('package', 'pkg-a')).toBe(true)
    expect(faults).toHaveLength(1)
    expect(faults[0]).toMatchObject({ packageId: 'pkg-a', phase: 'plugin-hook', quarantined: true })
  })

  it('supports reversible disables[], on-demand dormancy/eviction, incompatible-suspended fallback, and atomic same-ID upgradeRuntimePackage preserving scopes', async () => {
    const v1Snapshot = JSON.stringify({ files: { 'src/plugin.ts': 'export default {}' } })
    const pkgV1 = await buildTestPackage('pkg-shop', '1.0.0', {
      compatibility: { minGameVersion: '1.0.0', maxGameVersion: '1.9.9' },
      sourceSnapshotAssetName: 'source-snapshot.json',
      activationMode: 'on-demand',
      plugins: [{ id: 'shop-plugin', kind: 'engine', assetName: 'shop.js' }],
    }, { 'source-snapshot.json': v1Snapshot }, 1)

    const pkgV2 = await buildTestPackage('pkg-shop', '2.0.0', {
      compatibility: { minGameVersion: '1.0.0', maxGameVersion: '2.9.9' },
      migrationLineage: {
        migratedFromVersion: '1.0.0',
        migratedFromGameVersion: '1.0.0',
        migratedAt: '2026-12-08T00:00:00Z',
        reason: 'base-game-2.0',
      },
      plugins: [{ id: 'shop-plugin', kind: 'engine', assetName: 'shop-v2.js' }],
    }, {}, 2)

    const disablePkg = await buildTestPackage('pkg-retire', '1.0.0', {
      disables: [{ targetKind: 'package', targetId: 'pkg-shop', reason: 'replaced by v2 bazaar' }],
    })

    const upgradeAlerts: any[] = []
    const loader: RuntimeModuleLoader = {
      async loadEnginePluginModule(record) {
        return {
          default: {
            name: record.assetName === 'shop-v2.js' ? 'shop-plugin-v2' : 'shop-plugin-v1',
            init(ctx: EngineContext) {
              ctx.engine.defineScope('shop:data', { initialState: { balance: 100, migrated: false } })
              if (record.assetName === 'shop-v2.js') {
                ctx.engine.patchScopeState('shop:data', { migrated: true })
              }
            },
          } satisfies EnginePlugin,
        }
      },
    }

    const engine = trackEngine(new QuaEngine({
      appVersion: '2.0.0',
      assets: { adapter: createMemoryAdapter() },
      runtimeModuleLoader: loader,
      trustPolicy: { allowUnsignedInDevelopment: true },
    }))
    await engine.init()
    engine.getPipeline().on(LogicToRenderEvents.RUNTIME_PACKAGE_UPGRADE_REQUIRED, (ctx: any) => {
      upgradeAlerts.push(ctx.event.payload)
    })

    // 1. Base game is 2.0.0, pkgV1 has maxGameVersion 1.9.9 -> with suspendIfIncompatible: true, suspends cleanly and exposes sourceSnapshot!
    const suspended = await engine.loadRuntimePackageFromBytes(pkgV1, 'pkg-shop-v1.qpk', { suspendIfIncompatible: true })
    expect(suspended.state).toBe('incompatible-suspended')
    expect(upgradeAlerts).toHaveLength(1)
    expect(upgradeAlerts[0]).toMatchObject({ packageId: 'pkg-shop', hasSourceSnapshot: true, suspended: true })
    expect(await engine.getPackageSourceSnapshot('pkg-shop')).toEqual({ files: { 'src/plugin.ts': 'export default {}' } })

    // Pre-existing player scope state owned by pkg-shop from v1
    await engine.withRuntimePackageContext('pkg-shop', scoped =>
      scoped.defineScope('shop:data', { initialState: { balance: 777, migrated: false } }))

    // 2. Atomic same-ID upgradeRuntimePackage upgrades pkg-shop to v2.0.0 while preserving player balance = 777!
    const upgraded = await engine.upgradeRuntimePackage('pkg-shop', pkgV2)
    expect(upgraded.state).toBe('active')
    expect(upgraded.version).toBe('2.0.0')
    expect(engine.getScopeState('shop:data')).toEqual({ balance: 777, migrated: true })

    // 3. Evict to dormant & wake back up
    const rendererUnloads: string[] = []
    engine.getPipeline().on(LogicToRenderEvents.RUNTIME_PACKAGE_UNLOAD, ({ event }) => {
      rendererUnloads.push((event.payload as { packageId: string }).packageId)
    })
    const evicted = await engine.evictDormantPackages({ maxActive: 0 })
    expect(evicted).toEqual(['pkg-shop'])
    expect(rendererUnloads).toEqual(['pkg-shop'])
    expect(engine.getRuntimePackages().find(p => p.id === 'pkg-shop')?.state).toBe('dormant')
    await engine.wakeRuntimePackage('pkg-shop')
    expect(engine.getRuntimePackages().find(p => p.id === 'pkg-shop')?.state).toBe('active')

    // 4. Additive disable via another package's disables[] directive (reversible, bundle stays mounted!)
    await engine.loadRuntimePackageFromBytes(disablePkg, 'pkg-retire.qpk')
    expect(engine.isRuntimeTargetDisabled('package', 'pkg-shop')).toBe(true)
    expect(rendererUnloads).toEqual(['pkg-shop', 'pkg-shop'])
    expect(engine.getRuntimePackages().find(p => p.id === 'pkg-shop')?.state).toBe('disabled')
    await engine.enableRuntimeTarget({ targetKind: 'package', targetId: 'pkg-shop' })
    expect(engine.isRuntimeTargetDisabled('package', 'pkg-shop')).toBe(false)
    expect(engine.getRuntimePackages().find(p => p.id === 'pkg-shop')?.state).toBe('active')
  })

  it('restores exact player state and active callbacks when upgrading a package fails', async () => {
    const makeVersion = (version: string, assetName: string, bundleVersion: number) =>
      buildTestPackage('wallet', version, { plugins: [{ id: 'balance', kind: 'engine', assetName }] }, {}, bundleVersion)
    const previous = await makeVersion('1.0.0', 'wallet.js', 1)
    const candidate = await makeVersion('2.0.0', 'missing.js', 2)
    const engine = trackEngine(new QuaEngine({
      assets: { adapter: createMemoryAdapter() },
      trustPolicy: { allowUnsignedInDevelopment: true },
      runtimeModuleLoader: {
        async loadEnginePluginModule(record) {
          if (record.assetName === 'missing.js')
            throw new Error('missing upgrade entry')
          return { default: {
            name: 'wallet-plugin',
            init(ctx: EngineContext) {
              const wallet = ctx.engine.defineScope('wallet:funds', { initialState: { balance: 0 } })
              ctx.engine.patchScopeState('wallet:funds', { balance: wallet.balance + 5 })
              ctx.engine.registerPackageApi('wallet', 'balance', () => ctx.engine.getScopeValue('wallet:funds', 'balance'))
            },
          } }
        },
      },
    }))
    await engine.init()
    await engine.loadRuntimePackageFromBytes(previous, 'wallet.qpk')
    engine.patchScopeState('wallet:funds', { balance: 145 })
    await expect(engine.upgradeRuntimePackage('wallet', candidate)).rejects.toThrow('missing upgrade entry')
    expect(engine.getRuntimePackages()).toMatchObject([{ id: 'wallet', version: '1.0.0', state: 'active' }])
    expect(await engine.callPackageApi('wallet', 'balance')).toBe(145)
    expect((await engine.upgradeRuntimePackage('wallet', previous)).state).toBe('active')
    expect(await engine.callPackageApi('wallet', 'balance')).toBe(145)
  })

  it('supports Scene.rollbackPolicy = block for regular non-dynamic gameplay scenes', async () => {
    class MiniGameScene extends Scene {
      readonly name = 'minigame'
      override readonly rollbackPolicy = 'block' as const
      override init() {}
      override run() {}
    }

    const engine = trackEngine(new QuaEngine({
      appVersion: '1.0.0',
      assets: { adapter: createMemoryAdapter() },
    }))
    await engine.init()
    engine.registerScene('minigame', () => new MiniGameScene())
    await engine.gotoScene({ kind: 'scene', sceneId: 'minigame' })
    await expect(engine.rollback()).rejects.toThrow(/blocked by scene "minigame"/)
  })

  it('enforces scope onSave exclude, rollback notifications, scoped pipeline isolation, host protection, resolvePackageUpgrade, and isolated engines', async () => {
    const pkgBytes = await buildTestPackage('pkg-iso', '1.0.0', {
      plugins: [{ id: 'iso-plugin', kind: 'engine', assetName: 'iso.js' }],
    })
    const stalePkgBytes = await buildTestPackage('pkg-stale', '1.0.0', {
      compatibility: { minGameVersion: '1.0.0', maxGameVersion: '1.9.9' },
    })
    const upgradedPkgBytes = await buildTestPackage('pkg-stale', '2.0.0', {
      compatibility: { minGameVersion: '1.0.0', maxGameVersion: '2.9.9' },
    }, {}, 2)

    let pkgFacade!: any
    const hostPlugin = new (class extends BaseEnginePlugin {
      readonly name = 'host-core-plugin'
    })()

    const loader: RuntimeModuleLoader = {
      async loadEnginePluginModule() {
        return {
          default: {
            name: 'iso-plugin',
            init(ctx: EngineContext) {
              pkgFacade = ctx.engine
            },
          } satisfies EnginePlugin,
        }
      },
    }

    let upgradeCallbackCalled = false
    const engine = trackEngine(new QuaEngine({
      appVersion: '2.0.0',
      assets: { adapter: createMemoryAdapter() },
      saves: { preview: { defaults: { mode: 'disabled' } } },
      runtimeModuleLoader: loader,
      runtimePackageRegistry: {
        resolvePackage: () => undefined,
        resolvePackageUpgrade: (packageId, info) => {
          upgradeCallbackCalled = true
          expect(packageId).toBe('pkg-stale')
          expect(info.currentVersion).toBe('1.0.0')
          return { source: upgradedPkgBytes }
        },
      },
      trustPolicy: { allowUnsignedInDevelopment: true },
    }))
    engine.use(hostPlugin)
    await engine.init()

    // Isolated engine can coexist alongside the active singleton without throwing.
    const isolatedEngine = trackEngine(new QuaEngine({
      isolated: true,
      appVersion: '2.0.0',
      assets: { adapter: createMemoryAdapter() },
    }))
    await isolatedEngine.init()

    await engine.loadRuntimePackageFromBytes(pkgBytes, 'pkg-iso.qpk')

    // Scoped pipeline.off(event) with no listener removes ONLY the package's own listeners, never host listeners.
    let hostCalls = 0
    let pkgCalls = 0
    engine.getPipeline().on('custom:ping', () => {
      hostCalls += 1
    })
    pkgFacade.getPipeline().on('custom:ping', () => {
      pkgCalls += 1
    })
    pkgFacade.getPipeline().off('custom:ping')
    await engine.getPipeline().emit('custom:ping', {})
    expect(hostCalls).toBe(1)
    expect(pkgCalls).toBe(0)

    // Runtime package cannot disable non-dynamic host plugins or hijack another package's API namespace.
    await expect(pkgFacade.disableRuntimeTarget({
      targetKind: 'plugin',
      targetId: 'host-core-plugin',
    })).rejects.toThrow(/cannot disable non-dynamic host plugin/)
    expect(() => pkgFacade.registerPackageApi('other-pkg', 'steal', () => 1)).toThrow(/cannot register API "steal" under another package id "other-pkg"/)

    // onSave: 'exclude' strips scope from serialized save payload and restores initialState on load.
    engine.defineScope('ephemeral-restore', {
      initialState: { secretToken: 'initial' },
      lifecycle: { onSave: 'exclude', onLoad: 'restore', onRollback: 'restore' },
    })
    const rollbackChanges: unknown[] = []
    engine.onScopeChange('ephemeral-restore', next => rollbackChanges.push(next))
    await engine.dialogue([
      {
        uuid: 's1',
        run: () => { engine.setScopeState('ephemeral-restore', { secretToken: 'step-1-val' }) },
      },
      {
        uuid: 's2',
        run: () => { engine.setScopeState('ephemeral-restore', { secretToken: 'step-2-val' }) },
      },
    ])
    await engine.rollback('s1')
    expect(engine.getScopeValue('ephemeral-restore', 'secretToken')).toBe('step-1-val')
    expect(rollbackChanges.at(-1)).toEqual({ secretToken: 'step-1-val' })

    engine.setScopeState('ephemeral-restore', { secretToken: 'must-not-be-saved' })
    await engine.saveToSlot('exclude-check')
    const rawSlot = await engine.getStore().getSlot('exclude-check')
    expect(rawSlot).toBeDefined()
    expect(JSON.stringify(rawSlot)).not.toContain('must-not-be-saved')
    await engine.loadFromSlot('exclude-check', { force: true })
    expect(engine.getScopeState('ephemeral-restore')).toEqual({ secretToken: 'initial' })
    pkgFacade.defineScope('transient', { initialState: { value: 'initial' }, lifecycle: { onSave: 'exclude' } })
    pkgFacade.patchScopeState('transient', { value: 'hidden-when-disabled' })
    await engine.disableRuntimeTarget({ targetKind: 'package', targetId: 'pkg-iso' })
    await engine.saveToSlot('disabled-package')
    expect(JSON.stringify(await engine.getStore().getSlot('disabled-package'))).not.toContain('hidden-when-disabled')

    // resolvePackageUpgrade fires when only runtimePackage.compatibility has maxGameVersion (no bundle.manifest.compatibility).
    const upgraded = await engine.loadRuntimePackageFromBytes(stalePkgBytes, 'pkg-stale.qpk')
    expect(upgradeCallbackCalled).toBe(true)
    expect(upgraded.version).toBe('2.0.0')
    expect(upgraded.state).toBe('active')
  })
})
