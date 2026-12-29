import type { EngineContext, QuaEngine, RuntimeModuleLoader } from '../src/index'
import { describe, expect, it } from 'vitest'
import { createGate, createPackage, enginePlugin, line, migration, packageState, plugin, targets, until, useEngines } from './runtime-package-fixtures'

/** Runtime packages stream in while the player keeps playing, saving and rewinding. */
describe('player state while runtime packages change', () => {
  const { createEngine } = useEngines()

  describe('stopping a package', () => {
    it('tells host plugins once for every way a package can stop', async () => {
      const stops: string[] = []
      const track = (hook: string) => (ctx: EngineContext) => {
        stops.push([ctx.runtimePackage!.package.id, hook, ctx.runtimePackage!.reason].filter(Boolean).join(':'))
      }
      const engine = await createEngine({
        loadEnginePluginModule: async record => plugin(`${record.id}-plugin`, () => {
          if (record.id === 'broken')
            throw new Error('broken')
        }),
      })
      await engine.use({
        name: 'host',
        init: () => {},
        onRuntimePackageActivate: track('start'),
        onRuntimePackageDeactivate: track('stop'),
        onRuntimePackageUnload: track('unload'),
      })
      const flush = () => stops.splice(0)

      await engine.loadRuntimePackage(createPackage('a'))
      expect(flush()).toEqual(['a:start'])
      await engine.disableRuntimeTarget({ targetKind: 'package', targetId: 'a' })
      await engine.disableRuntimeTarget({ targetKind: 'package', targetId: 'a' })
      expect(flush()).toEqual(['a:stop:disable'])
      await engine.enableRuntimeTarget({ targetKind: 'package', targetId: 'a' })
      await engine.quarantineRuntimePackage('a', 'test', new Error('fault'))
      expect(flush()).toEqual(['a:start', 'a:stop:disable'])
      await engine.recoverFromFaultedPackage('a')
      await engine.evictDormantPackages({ maxActive: 0 })
      expect(flush()).toEqual(['a:start', 'a:stop:dormant'])
      await engine.wakeRuntimePackage('a')
      await engine.upgradeRuntimePackage('a', createPackage('a', { version: '2.0.0' }, 2))
      expect(flush()).toEqual(['a:start', 'a:stop:upgrade', 'a:start'])
      expect(await engine.getAssets().getMountedBundles()).toContainEqual(expect.objectContaining({ runtimePackageId: 'a', version: 2 }))
      await engine.unloadRuntimePackage('a')
      expect(flush()).toEqual(['a:stop:unload', 'a:unload'])

      await expect(engine.loadRuntimePackage(createPackage('broken', { plugins: [enginePlugin('broken')] }))).rejects.toThrow('broken')
      expect(flush()).toEqual(['broken:stop:activation-failed', 'broken:unload'])
    })
  })

  describe('failed activation', () => {
    it('keeps progress made while the package was loading', async () => {
      const gate = createGate()
      const engine = await createEngine({
        loadEnginePluginModule: async () => plugin('slow', async (ctx) => {
          ctx.engine.defineScope('slow:data', { initialState: { ready: true } })
          await ctx.engine.setPluginProjection('slow', { visible: true })
          await gate.promise
          throw new Error('generated plugin failed')
        }),
      })
      engine.defineScope('player', { initialState: { gold: 0 } })
      await engine.dialogue([line('s1')])

      const activation = engine.loadRuntimePackage(createPackage('slow', { plugins: [enginePlugin('slow')] }))
      const failed = expect(activation).rejects.toThrow('generated plugin failed')
      await until(() => Boolean(engine.getPluginProjection('slow')))
      await engine.dialogue([line('s2'), line('s3')])
      engine.patchScopeState('player', { gold: 500 })
      gate.open()
      await failed

      expect(engine.getStoryPoint()?.stepId).toBe('s3')
      expect(engine.getViewState().dialogue.text).toBe('s3')
      expect(engine.getScopeState('player')).toEqual({ gold: 500 })
      expect(engine.getPluginProjection('slow')).toBeUndefined()
      expect(engine.getScopeState('slow:data')).toBeUndefined()
    })

    it('undoes its own edits to shared state without touching the player\'s', async () => {
      const gate = createGate()
      const engine = await createEngine({
        loadStoreMigrationModule: async () => ({ default: async (ctx) => {
          ctx.engine.patchScopeState('player', { title: 'Generated' })
          ctx.store.commit('upsertScope', { id: 'raw', ownerPackageId: 'edits', version: 1, externalAccess: 'private', data: {} })
          await gate.promise
          throw new Error('migration failed')
        } }),
      })
      engine.defineScope('player', { initialState: { title: 'Hero', gold: 0 }, externalAccess: 'write' })

      const activation = engine.loadRuntimePackage(createPackage('edits', { storeMigrations: [migration('edits')] }))
      const failed = expect(activation).rejects.toThrow('migration failed')
      await until(() => engine.getScopeValue('player', 'title') === 'Generated')
      engine.patchScopeState('player', { gold: 20 })
      gate.open()
      await failed

      expect(engine.getScopeState('player')).toEqual({ title: 'Hero', gold: 20 })
      expect(engine.getScopeState('raw')).toBeUndefined()
      expect(engine.getRuntimeStateSnapshot().appliedRuntimeMigrations).toEqual([])
    })

    it('keeps other packages that activated in the meantime', async () => {
      const gate = createGate()
      const engine = await createEngine({
        loadEnginePluginModule: async () => plugin('bad', async () => {
          await gate.promise
          throw new Error('bad package')
        }),
        loadStoreMigrationModule: async () => ({ default: async (ctx) => {
          ctx.engine.defineScope('good:data', { initialState: { value: 42 } })
        } }),
      })
      const failed = expect(engine.loadRuntimePackage(createPackage('bad', { plugins: [enginePlugin('bad')] }))).rejects.toThrow('bad package')
      await until(() => engine.getRuntimePackages().some(item => item.id === 'bad'))
      await engine.loadRuntimePackage(createPackage('good', { storeMigrations: [migration('good')] }))
      gate.open()
      await failed

      const runtime = engine.getRuntimeStateSnapshot()
      expect(runtime.runtimePackages.good?.state).toBe('active')
      expect(runtime.appliedRuntimeMigrations).toEqual(['good:good.migration:1'])
      expect(engine.getScopeState('good:data')).toEqual({ value: 42 })
    })

    it('re-enables packages it had disabled', async () => {
      const engine = await createEngine({
        loadEnginePluginModule: async record => record.id === 'next'
          ? { default: {
              name: 'next',
              init: () => {},
              onRuntimePackageActivate: () => {
                throw new Error('replacement failed')
              },
            } }
          : plugin(record.id, () => {}),
      })
      await engine.loadRuntimePackage(createPackage('current', { plugins: [enginePlugin('current')] }))
      await expect(engine.loadRuntimePackage(createPackage('next', {
        plugins: [enginePlugin('next')],
        disables: [{ targetKind: 'package', targetId: 'current' }],
      }))).rejects.toThrow('replacement failed')

      expect(engine.isRuntimeTargetDisabled('package', 'current')).toBe(false)
      expect(packageState(engine, 'current')).toBe('active')
      await engine.ensureRuntimePackages(['current'])
    })

    it('does not activate a package that was unloaded while it was activating', async () => {
      const gate = createGate()
      const engine = await createEngine({ loadEnginePluginModule: async () => plugin('gone', () => gate.promise) })
      const failed = expect(engine.loadRuntimePackage(createPackage('gone', { plugins: [enginePlugin('gone')] }))).rejects.toThrow('while it was activating')
      await until(() => engine.getRuntimePackages().some(item => item.id === 'gone'))
      await engine.unloadRuntimePackage('gone')
      gate.open()
      await failed

      expect(packageState(engine, 'gone')).toBe('unloaded')
      expect(engine.hasPlugin('gone')).toBe(false)
      await expect(engine.activateRuntimePackage('gone')).rejects.toThrow('Load it again')
    })
  })

  it('keeps progress made during a failed upgrade', async () => {
    const gate = createGate()
    const engine = await createEngine({
      loadEnginePluginModule: async (record) => {
        if (record.version === '2.0.0') {
          await gate.promise
          throw new Error('broken upgrade')
        }
        return plugin('shop', (ctx) => {
          const shop = ctx.engine.defineScope('shop:data', { initialState: { visits: 0 } })
          ctx.engine.patchScopeState('shop:data', { visits: Number(shop.visits) + 1 })
        })
      },
    })
    await engine.loadRuntimePackage(createPackage('shop', { plugins: [enginePlugin('shop', '1.0.0')] }))
    await engine.withRuntimePackageContext('shop', scoped => scoped.setPluginProjection('shop-view', { open: true, contentPackageId: 'shop' }))
    await engine.dialogue([line('s1')])

    const failed = expect(engine.upgradeRuntimePackage('shop', createPackage('shop', { version: '2.0.0', plugins: [enginePlugin('shop', '2.0.0')] }, 2)))
      .rejects
      .toThrow('broken upgrade')
    await until(() => engine.getRuntimeStateSnapshot().runtimePackages.shop?.version === '2.0.0')
    await engine.dialogue([line('s2')])
    engine.patchScopeState('shop:data', { gold: 9 })
    gate.open()
    await failed

    expect(engine.getStoryPoint()?.stepId).toBe('s2')
    expect(engine.getScopeState('shop:data')).toEqual({ visits: 1, gold: 9 })
    expect(engine.getPluginProjection('shop-view')).toMatchObject({ open: true })
    expect(engine.getRuntimePackages()).toMatchObject([{ id: 'shop', version: '1.0.0', state: 'active' }])
    expect(engine.getRuntimeStateSnapshot().runtimePackages.shop).toMatchObject({ version: '1.0.0', state: 'active' })
  })

  describe('restored saves', () => {
    const wallet: RuntimeModuleLoader = {
      loadStoreMigrationModule: async () => ({ default: async (ctx) => {
        const data = ctx.engine.defineScope('wallet', { initialState: { value: 1 } })
        ctx.engine.setScopeState('wallet', { ...data, value: 42 })
      } }),
    }

    it('applies migrations the save has never seen to active packages', async () => {
      const engine = await createEngine(wallet)
      await engine.dialogue([line('s1')])
      await engine.saveToSlot('before')
      await engine.loadRuntimePackage(createPackage('wallet', { storeMigrations: [migration('wallet')] }))
      engine.setScopeState('wallet', { value: 99 })
      await engine.saveToSlot('after')

      await engine.loadFromSlot('before', { force: true })
      expect(engine.getScopeState('wallet')).toEqual({ value: 42 })
      expect(engine.getRuntimeStateSnapshot().appliedRuntimeMigrations).toEqual(['wallet:wallet.migration:1'])
      expect(engine.getRuntimeStateSnapshot().runtimePackages.wallet?.state).toBe('active')

      await engine.loadFromSlot('after', { force: true })
      expect(engine.getScopeState('wallet')).toEqual({ value: 99 })
    })

    it('keeps a package disabled until the player enables it again', async () => {
      const engine = await createEngine()
      await engine.loadRuntimePackage(createPackage('extra'))
      await engine.dialogue([line('s1')])
      await engine.saveToSlot('enabled')
      await engine.disableRuntimeTarget({ targetKind: 'package', targetId: 'extra' })

      await engine.loadFromSlot('enabled', { force: true })
      expect(engine.isRuntimeTargetDisabled('package', 'extra')).toBe(true)
      expect(packageState(engine, 'extra')).toBe('disabled')

      await engine.enableRuntimeTarget({ targetKind: 'package', targetId: 'extra' })
      await engine.ensureRuntimePackages(['extra'])
      expect(packageState(engine, 'extra')).toBe('active')
    })

    it('honours a saved opt-out but not a saved fault', async () => {
      const engine = await createEngine()
      await engine.loadRuntimePackage(createPackage('muted'))
      await engine.loadRuntimePackage(createPackage('crashed'))
      await engine.dialogue([line('s1')])
      await engine.disableRuntimeTarget({ targetKind: 'package', targetId: 'muted' })
      await engine.quarantineRuntimePackage('crashed', 'test', new Error('fault'))
      await engine.saveToSlot('disabled')
      await engine.enableRuntimeTarget({ targetKind: 'package', targetId: 'muted' })
      await engine.recoverFromFaultedPackage('crashed')

      await engine.loadFromSlot('disabled', { force: true })
      expect(packageState(engine, 'muted')).toBe('disabled')
      expect(packageState(engine, 'crashed')).toBe('active')
      expect(engine.isRuntimeTargetDisabled('package', 'crashed')).toBe(false)
      expect(engine.getRuntimePackageFaults()).toEqual([])
    })
  })

  describe('rewind history', () => {
    it('survives package activation between and during steps', async () => {
      const engine = await createEngine()
      await engine.dialogue([line('a'), line('b')])
      await engine.loadRuntimePackage(createPackage('between'))
      const reading = createGate()
      const dialogue = engine.dialogue([line('c', () => reading.promise), line('d'), line('e')])
      await until(() => engine.getStoryPoint()?.stepId === 'c')
      await engine.loadRuntimePackage(createPackage('during'))
      reading.open()
      await dialogue

      expect(targets(engine)).toEqual(['a', 'b', 'c', 'd'])
      for (const stepId of ['d', 'c', 'b', 'a']) {
        await engine.rollback(stepId)
        expect(engine.getViewState().dialogue.text).toBe(stepId)
      }
      expect(packageState(engine, 'between')).toBe('active')
      expect(engine.getRuntimeStateSnapshot().runtimePackages).toMatchObject({ between: { state: 'active' }, during: { state: 'active' } })
      await engine.rollForward('e')
      expect(engine.getViewState().dialogue.text).toBe('e')
    })

    it('keeps the state of active packages when rewinding to before they activated', async () => {
      const engine = await createEngine({
        loadEnginePluginModule: async () => plugin('late', (ctx) => {
          ctx.engine.defineScope('late:scope', { initialState: { ready: true } })
        }),
        loadStoreMigrationModule: async () => ({ default: async ctx => void await ctx.engine.setPluginProjection('late-defaults', { applied: true }) }),
      })
      await engine.dialogue([line('a'), line('b')])
      await engine.loadRuntimePackage(createPackage('late', { plugins: [enginePlugin('late')], storeMigrations: [migration('late')] }))
      await engine.dialogue([line('c')])

      await engine.rollback('a')
      expect(engine.getScopeState('late:scope')).toEqual({ ready: true })
      expect(engine.getPluginProjection('late-defaults')).toMatchObject({ applied: true })
      await engine.ensureRuntimePackages(['late'])
    })

    it('lists only targets whose packages can still be provided', async () => {
      const engine = await createEngine()
      await engine.dialogue([line('a')])
      await engine.loadRuntimePackage(createPackage('dlc'))
      await engine.dialogue([line('b', undefined, ['dlc']), line('c')])
      await engine.unloadRuntimePackage('dlc', { force: true })

      expect(targets(engine)).toEqual(['a'])
      await engine.rollback('a')
      expect(engine.getViewState().dialogue.text).toBe('a')
    })

    it('rewinds through steps that were visited more than once', async () => {
      const engine = await createEngine()
      const loop = ['x', 'y', 'z']
      let visit = 0
      const steps = () => loop.map(id => line(id, async ctx => void await ctx.engine.showDialogue({ text: `${id}${visit}` })))
      await engine.dialogue(steps())
      visit = 1
      await engine.dialogue(steps())

      expect(targets(engine)).toEqual(['x', 'y', 'z', 'x', 'y'])
      await engine.rollback('x')
      expect(engine.getRollbackTargets().map(target => target.entryIndex)).toEqual([0, 1, 2])
      await engine.rollback(1)
      expect(engine.getStoryPoint()?.stepId).toBe('y')
      expect(targets(engine)).toEqual(['x'])
    })
  })

  describe('changes to content the package does not own', () => {
    it('are undone while the character stays', async () => {
      const engine = await createEngine(edits({
        stage: async (host) => {
          await host.moveCharacter('alice', { x: 900 })
          await host.setCharacterExpression('alice', 'shocked')
          await host.showCharacter({ id: 'guest', name: 'Guest', sprite: 'guest.png' })
        },
      }))
      await engine.showCharacter({ id: 'alice', name: 'Alice', sprite: 'alice.png', position: { x: 100 } })
      const before = structuredClone(engine.getViewState().characters)

      await engine.loadRuntimePackage(createPackage('stage', { storeMigrations: [migration('stage')] }))
      expect(engine.getViewState().characters).toMatchObject([
        { id: 'alice', position: { x: 900 }, expression: 'shocked', metadata: { requiredRuntimePackages: ['stage'] } },
        { id: 'guest', metadata: { contentPackageId: 'stage' } },
      ])

      await engine.unloadRuntimePackage('stage', { force: true })
      expect(engine.getViewState().characters).toEqual(before)
    })

    it('are kept where the game changed the same thing afterwards', async () => {
      const engine = await createEngine(edits({
        stage: async (host) => {
          await host.moveCharacter('alice', { x: 900 })
          await host.setCharacterExpression('alice', 'shocked')
        },
      }))
      await engine.showCharacter({ id: 'alice', name: 'Alice', sprite: 'alice.png', expression: 'calm', position: { x: 100 } })
      await engine.loadRuntimePackage(createPackage('stage', { storeMigrations: [migration('stage')] }))
      await engine.moveCharacter('alice', { x: 300 })

      await engine.unloadRuntimePackage('stage', { force: true })
      expect(engine.getViewState().characters).toMatchObject([{ id: 'alice', position: { x: 300 }, expression: 'calm' }])
    })

    it.each([['first', 'second'], ['second', 'first']])('are undone in any order when packages overlap (%s, then %s)', async (one, other) => {
      const engine = await createEngine(edits({
        first: host => host.setCharacterExpression('alice', 'first'),
        second: host => host.setCharacterExpression('alice', 'second'),
      }))
      await engine.showCharacter({ id: 'alice', name: 'Alice', sprite: 'alice.png', expression: 'calm' })
      for (const id of ['first', 'second'])
        await engine.loadRuntimePackage(createPackage(id, { storeMigrations: [migration(id)] }))
      expect(engine.getViewState().characters[0]?.expression).toBe('second')

      await engine.unloadRuntimePackage(one, { force: true })
      expect(engine.getViewState().characters[0]?.expression).toBe(other)
      await engine.unloadRuntimePackage(other, { force: true })
      expect(engine.getViewState().characters[0]?.expression).toBe('calm')
      expect(engine.getRuntimeViewRequiredPackageIds()).toEqual([])
    })

    it('are undone while the background stays', async () => {
      const engine = await createEngine(edits({
        weather: async (host) => {
          const background = host.getViewState().background!
          await host.setBackgroundProjection({
            ...background,
            layers: [
              ...background.layers!.map(layer => ({ ...layer, opacity: 0.5 })),
              { id: 'rain', assetName: 'rain.png' },
            ],
          })
        },
      }))
      await engine.setBackgroundProjection({ mode: 'layered', layers: [{ id: 'sky', assetName: 'sky.png', opacity: 1 }] })
      const before = structuredClone(engine.getViewState().background)

      await engine.loadRuntimePackage(createPackage('weather', { storeMigrations: [migration('weather')] }))
      expect(engine.getViewState().background).toMatchObject({
        layers: [{ id: 'sky', opacity: 0.5 }, { id: 'rain', metadata: { contentPackageId: 'weather' } }],
        metadata: { requiredRuntimePackages: ['weather'] },
      })

      await engine.unloadRuntimePackage('weather', { force: true })
      expect(engine.getViewState().background).toEqual(before)
    })
  })

  describe('a background the package replaced', () => {
    const room = { mode: 'image' as const, assetName: 'room.png', opacity: 0.8 }
    const shows = (...names: Array<string | undefined>) => async (host: EngineContext['engine']) => {
      for (const assetName of names)
        await host.setBackgroundProjection(assetName ? { mode: 'image', assetName } : undefined)
    }
    const shown = (engine: QuaEngine) => engine.getViewState().background?.assetName
    const load = (engine: QuaEngine, id: string) => engine.loadRuntimePackage(createPackage(id, { storeMigrations: [migration(id)] }))
    const unload = (engine: QuaEngine, id: string) => engine.unloadRuntimePackage(id, { force: true })

    it.each([
      ['with its own', ['a.png'], 'a.png'],
      ['several times', ['a.png', 'a2.png'], 'a2.png'],
      ['after clearing it', [undefined, 'a.png'], 'a.png'],
      ['with nothing', [undefined], undefined],
      ['and then with nothing', ['a.png', undefined], undefined],
    ])('comes back when it was replaced %s', async (_how, pictures, onScreen) => {
      const engine = await createEngine(edits({ a: shows(...pictures) }))
      await engine.setBackgroundProjection(room)

      await load(engine, 'a')
      expect(shown(engine)).toBe(onScreen)
      // What is hidden below does not count as content in use.
      expect(engine.getRuntimeViewRequiredPackageIds()).toEqual(onScreen ? ['a'] : [])

      await unload(engine, 'a')
      expect(engine.getViewState().background).toEqual(room)
      expect(engine.getRuntimeStateSnapshot().replacedBackgrounds).toBeUndefined()
    })

    it.each([
      [['a', 'b'], ['b.png', 'room.png']],
      [['b', 'a'], ['a.png', 'room.png']],
    ])('comes back in whatever order overlapping packages leave (%j)', async (order, expected) => {
      const engine = await createEngine(edits({ a: shows('a.png'), b: shows('b.png') }))
      await engine.setBackgroundProjection(room)
      await load(engine, 'a')
      await load(engine, 'b')

      for (const [index, id] of order.entries()) {
        await unload(engine, id)
        expect(shown(engine)).toBe(expected[index])
      }
    })

    it('stays gone once the game shows another one', async () => {
      const engine = await createEngine(edits({ a: shows('a.png') }))
      await engine.setBackgroundProjection(room)
      await load(engine, 'a')
      await engine.setBackgroundProjection({ mode: 'image', assetName: 'garden.png' })
      await unload(engine, 'a')
      expect(shown(engine)).toBe('garden.png')

      await load(engine, 'a')
      await engine.setBackgroundProjection(undefined)
      await unload(engine, 'a')
      expect(shown(engine)).toBeUndefined()
    })

    it('comes back after a save made with the package on screen is loaded', async () => {
      const engine = await createEngine(edits({ a: shows('a.png') }))
      await engine.setBackgroundProjection(room)
      await load(engine, 'a')
      await engine.saveToSlot('slot')
      await engine.setBackgroundProjection({ mode: 'image', assetName: 'garden.png' })

      await engine.loadFromSlot('slot', { force: true })
      expect(shown(engine)).toBe('a.png')
      await unload(engine, 'a')
      expect(engine.getViewState().background).toEqual(room)
    })

    it('is not one of a package that has ended since', async () => {
      const engine = await createEngine(edits({ a: shows('a.png'), b: shows('b.png') }))
      await engine.setBackgroundProjection(room)
      await load(engine, 'a')
      await load(engine, 'b')
      await engine.saveToSlot('slot')
      await unload(engine, 'b')
      await unload(engine, 'a')
      await load(engine, 'b')

      await engine.loadFromSlot('slot', { force: true })
      await unload(engine, 'b')
      expect(shown(engine)).toBe('room.png')
    })

    it('belongs to its scene', async () => {
      const engine = await createEngine(edits({ a: shows('a.png') }))
      for (const name of ['home', 'shop'])
        engine.registerScene(name, () => ({ name, init: async () => {}, run: async () => {} }) as any)
      await engine.gotoScene({ kind: 'scene', sceneId: 'home' })
      await engine.setBackgroundProjection(room)
      await load(engine, 'a')

      await engine.pushScene({ kind: 'scene', sceneId: 'shop' })
      expect(engine.getRuntimeStateSnapshot().replacedBackgrounds).toBeUndefined()
      await engine.popScene()
      expect(shown(engine)).toBe('a.png')
      await unload(engine, 'a')
      expect(engine.getViewState().background).toEqual(room)
    })
  })
})

function edits(changes: Record<string, (engine: EngineContext['engine']) => Promise<void>>): RuntimeModuleLoader {
  return {
    loadStoreMigrationModule: async record => ({
      default: async ctx => void await changes[record.id.replace('.migration', '')]!(ctx.engine),
    }),
  }
}
