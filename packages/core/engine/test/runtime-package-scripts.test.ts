import type { GameStep, QuaEngine, RuntimeModuleLoader, Scene } from '../src/index'
import type { RuntimePackage } from './runtime-package-fixtures'
import { emitRenderToLogic, LogicToRenderEvents, onLogicToRender, RenderToLogicEvents } from '@quajs/render-core'
import { MemoryBackend } from '@quajs/store'
import { describe, expect, it, vi } from 'vitest'
import { UiOverlayPlugin } from '../src/index'
import { createGate, createPackage, enginePlugin, line, packageState, plugin, targets, until, useEngines } from './runtime-package-fixtures'

describe('scripts of runtime packages', () => {
  const { createEngine } = useEngines()

  describe('choices that lead to a script', () => {
    async function offer(engine: QuaEngine, target: unknown): Promise<void> {
      await engine.dialogue([line('fork')])
      await engine.showChoices([{ id: 'go', text: 'Go', target: target as any }])
    }

    it.each([
      ['its module fails to load', { moduleId: 'dlc.broken' }, 'broken module'],
      ['its module does not exist', { moduleId: 'dlc.missing' }, 'Unable to resolve story target'],
      ['its entry does not exist', { moduleId: 'dlc.story', stepId: 'gone' }, 'has no step matching'],
    ])('keep the player at the choice when %s', async (_reason, target, message) => {
      const engine = await createEngine(scripts({
        'dlc.story': [line('dlc-1'), line('dlc-2')],
        'dlc.broken': () => Promise.reject(new Error('broken module')),
      }))
      await load(engine, 'dlc', { scripts: script('dlc.story', 'dlc.broken') })
      await offer(engine, { kind: 'script', ...target })

      await expect(engine.jumpToChoice('go')).rejects.toThrow(message)

      expect(engine.getViewState().choices.map(choice => choice.id)).toEqual(['go'])
      expect(engine.getStoryPoint()).toMatchObject({ stepId: 'fork' })
      expect(engine.getViewState().dialogue.text).toBe('fork')
    })

    it('keep the player at the choice when a scene fails to load', async () => {
      const engine = await createEngine()
      engine.registerScene('broken', async () => {
        throw new Error('broken scene')
      })
      await engine.dialogue([line('start')])
      await offer(engine, { kind: 'scene', sceneId: 'broken' })
      const before = targets(engine)

      await expect(engine.jumpToChoice('go')).rejects.toThrow('broken scene')

      expect(engine.getViewState().choices.map(choice => choice.id)).toEqual(['go'])
      expect(targets(engine)).toEqual(before)
    })

    it('run from the requested entry', async () => {
      const engine = await createEngine(scripts({ 'dlc.story': [line('dlc-1'), line('dlc-2')] }))
      await load(engine, 'dlc', { scripts: script('dlc.story') })
      await offer(engine, { kind: 'script', moduleId: 'dlc.story', stepId: 'dlc-2' })
      await engine.jumpToChoice('go')
      expect(engine.getViewState()).toMatchObject({ choices: [], dialogue: { text: 'dlc-2' } })
    })

    it('ask the registry for a module that is not mounted', async () => {
      const resolveStoryTarget = vi.fn(async () => ({ source: createPackage('dlc', { scripts: script('dlc.story') }) as any }))
      const engine = await createEngine(scripts({ 'dlc.story': [line('dlc-1')] }), {
        runtimePackageRegistry: { resolvePackage: async () => undefined, resolveStoryTarget },
      })
      await offer(engine, { kind: 'script', moduleId: 'dlc.story' })
      await engine.jumpToChoice('go')
      expect(resolveStoryTarget).toHaveBeenCalledTimes(1)
      expect(engine.getViewState().dialogue.text).toBe('dlc-1')
    })
  })

  describe('limits', () => {
    it('apply to what script steps do, and end with the package', async () => {
      const failures: string[] = []
      const attempt = async (action: () => unknown) => {
        try {
          await action()
        }
        catch (error) {
          failures.push((error as Error).message)
        }
      }
      let ticks = 0
      const heard: unknown[] = []
      const engine = await createEngine(scripts({
        'dlc.story': [{
          uuid: 'dlc-1',
          run: async (ctx) => {
            await attempt(() => ctx.engine.saveToSlot('stolen'))
            await attempt(() => ctx.engine.timers.setInterval(() => void ticks++, 1))
            await attempt(() => ctx.engine.timers.setInterval(() => {}, 1))
            ctx.pipeline.on('dlc/ping', context => void heard.push(context.event.payload))
            await ctx.engine.showDialogue({ text: 'dlc' })
          },
        }],
      }), {
        trustPolicy: { allowUnsignedInDevelopment: true, defaultSideEffectLimits: { allowSaveMutations: false, maxActiveTimers: 1 } },
      })
      await load(engine, 'dlc', { scripts: script('dlc.story') })
      await engine.runScriptModule('dlc.story')

      expect(failures).toEqual([
        expect.stringContaining('not permitted to mutate save slots'),
        expect.stringContaining('exceeded maxActiveTimers limit'),
      ])
      expect(await engine.listSaveSlots()).toEqual([])
      await until(() => ticks > 0)
      await engine.getPipeline().emit('dlc/ping', 1)

      await engine.unloadRuntimePackage('dlc', { force: true })
      const ticksAtUnload = ticks
      await engine.getPipeline().emit('dlc/ping', 2)
      await new Promise(resolve => setTimeout(resolve, 10))
      expect(ticks).toBe(ticksAtUnload)
      expect(heard).toEqual([1])
    })

    it('do not apply to the player and host plugins while a script runs', async () => {
      const gate = createGate()
      const engine = await createEngine(scripts({ 'dlc.story': [line('dlc-1', () => gate.promise)] }), {
        trustPolicy: { allowUnsignedInDevelopment: true, defaultSideEffectLimits: { allowSaveMutations: false } },
      })
      engine.use({ name: 'autosave', init: () => {}, onStep: async ctx => void await ctx.engine.saveToSlot('auto') } as any)
      await load(engine, 'dlc', { scripts: script('dlc.story') })
      const running = engine.runScriptModule('dlc.story')
      await until(() => engine.getViewState().dialogue.text === 'dlc-1')
      await engine.saveToSlot('manual')
      gate.open()
      await running
      expect((await engine.listSaveSlots()).map(slot => slot.slotId).sort()).toEqual(['auto', 'manual'])
    })
  })

  it('do not start after the player loaded a save while they were loading', async () => {
    const gate = createGate()
    const engine = await createEngine(scripts({
      'dlc.story': async () => {
        await gate.promise
        return [line('dlc-1')]
      },
    }))
    await engine.dialogue([line('home')])
    await engine.saveToSlot('slot')
    await load(engine, 'dlc', { scripts: script('dlc.story') })
    const running = engine.runScriptModule('dlc.story')
    await engine.loadFromSlot('slot', { force: true })
    gate.open()
    await running
    expect(engine.getViewState().dialogue.text).toBe('home')
    expect(engine.getStoryPoint()?.stepId).toBe('home')
  })

  it('hand the story back to the base game', async () => {
    const engine = await createEngine(scripts({ 'dlc.story': [line('dlc-1')] }))
    await load(engine, 'dlc', { scripts: script('dlc.story') })
    engine.setStoryPoint({ stepId: 'start', chapterId: 'chapter-1', routeId: 'main' })
    await engine.runScriptModule('dlc.story')
    expect(engine.getStoryPoint()).toMatchObject({ contentPackageId: 'dlc', scriptModuleId: 'dlc.story', chapterId: 'chapter-1' })

    await engine.dialogue([line('home')])

    expect(engine.getStoryPoint()).toEqual({ stepId: 'home', chapterId: 'chapter-1', routeId: 'main', sceneId: undefined })
  })
})

describe('packages that start on demand', () => {
  const { createEngine } = useEngines()
  const scenes = [{ id: 'dorm', assetName: 'dorm.js' }]
  const loader: RuntimeModuleLoader = {
    loadSceneModule: async () => ({ default: async () => createScene('dorm') }) as any,
  }

  it.each([
    ['that name the package', { requiredRuntimePackages: ['dlc'] }],
    ['that only name the scene', {}],
  ])('wake up for scene targets %s', async (_name, requirement) => {
    const engine = await createEngine(loader)
    engine.registerScene('home', async () => createScene('home'))
    await engine.gotoScene({ kind: 'scene', sceneId: 'home' })
    await load(engine, 'dlc', { scenes, activationMode: 'on-demand' })
    expect(packageState(engine, 'dlc')).toBe('dormant')

    await engine.gotoScene({ kind: 'scene', sceneId: 'dorm', ...requirement })
    expect(engine.getCurrentSceneName()).toBe('dorm')
    expect(packageState(engine, 'dlc')).toBe('active')
  })

  it('join a package that is already being mounted', async () => {
    const gate = createGate()
    const dlc = createPackage('dlc')
    const resolvePackage = vi.fn(async () => ({ source: dlc as any }))
    const engine = await createEngine({}, {
      runtimePackageRegistry: { resolvePackage },
      trustPolicy: {
        allowUnsignedInDevelopment: true,
        verifySignature: async () => {
          await gate.promise
          return { trusted: true } as any
        },
      },
    })
    const loading = engine.loadRuntimePackageFromBytes(dlc, 'dlc.qpk')
    await new Promise(resolve => setTimeout(resolve, 5))
    const ensuring = Promise.all([engine.ensureRuntimePackages(['dlc']), engine.ensureRuntimePackages(['dlc'])])
    gate.open()
    await Promise.all([loading, ensuring])
    expect(packageState(engine, 'dlc')).toBe('active')
    expect(resolvePackage).not.toHaveBeenCalled()
  })

  it('apply their disable directives once, so waking them keeps what the player re-enabled', async () => {
    const engine = await createEngine({ loadEnginePluginModule: async record => plugin(record.id, () => {}) })
    await load(engine, 'classic', { plugins: [enginePlugin('classic-hud')] })
    await load(engine, 'remix', { disables: [{ targetKind: 'package', targetId: 'classic' }] })
    expect(packageState(engine, 'classic')).toBe('disabled')
    await engine.enableRuntimeTarget({ targetKind: 'package', targetId: 'classic' })

    await engine.disableRuntimeTarget({ targetKind: 'package', targetId: 'remix' })
    await engine.enableRuntimeTarget({ targetKind: 'package', targetId: 'remix' })
    expect([packageState(engine, 'remix'), packageState(engine, 'classic')]).toEqual(['active', 'active'])

    await engine.upgradeRuntimePackage('remix', createPackage('remix', { version: '1.1.0', disables: [{ targetKind: 'package', targetId: 'classic' }] }, 2))
    expect(packageState(engine, 'classic')).toBe('active')
  })
})

describe('locale packs', () => {
  const { createEngine } = useEngines()
  const pack = createPackage('story.zh', {
    dependencies: ['story'],
    scripts: [{ id: 'story.main', assetName: 'zh.js' }],
    localePack: { locale: 'zh-cn', targets: [{ kind: 'runtimePackage', id: 'story' }], resourceTypes: ['scripts'] },
  })
  const loader: RuntimeModuleLoader = {
    loadScriptModule: async record => ({ default: () => [line(record.assetName!)] }),
  }

  async function createLocalizedEngine() {
    const engine = await createEngine(loader, {
      runtimePackageRegistry: {
        resolvePackage: async () => undefined,
        resolveLocalePacks: async locale => locale === 'zh-cn' ? [{ source: pack as any }] : [],
      },
    })
    await load(engine, 'story', { scripts: [{ id: 'story.main', assetName: 'base.js' }] })
    return engine
  }

  const read = async (engine: QuaEngine) => {
    await engine.runScriptModule('story.main')
    return engine.getViewState().dialogue.text
  }

  it('can be requested every time the language changes', async () => {
    const engine = await createLocalizedEngine()
    const texts: unknown[] = []
    for (const locale of ['zh-cn', 'zh-cn', 'default', 'zh-cn']) {
      await engine.setLocale(locale, { ensurePacks: true })
      texts.push(await read(engine))
    }
    expect(texts).toEqual(['zh.js', 'zh.js', 'base.js', 'zh.js'])

    await engine.dialogue([line('home')])
    await engine.disableRuntimeTarget({ targetKind: 'package', targetId: 'story.zh' })
    await engine.setLocale('zh-cn', { ensurePacks: true })
    expect(engine.getLocale()).toBe('zh-cn')
  })

  it('stay in place when their base package is upgraded', async () => {
    const engine = await createLocalizedEngine()
    await engine.setLocale('zh-cn', { ensurePacks: true })
    await engine.upgradeRuntimePackage('story', createPackage('story', {
      version: '1.1.0',
      scripts: [{ id: 'story.main', assetName: 'base.js' }],
    }, 2))
    expect(packageState(engine, 'story.zh')).toBe('active')
    expect(await read(engine)).toBe('zh.js')
  })
})

describe('shared state', () => {
  const { createEngine } = useEngines()

  it('stops a package whose scope listener fails, not the code that wrote the scope', async () => {
    const engine = await createEngine({
      loadEnginePluginModule: async () => plugin('watcher', ({ engine }) => {
        engine.onScopeChange('stats', () => {
          throw new Error('listener failed')
        })
      }),
    })
    engine.defineScope('stats', { initialState: { gold: 1 }, externalAccess: 'read' })
    await load(engine, 'dlc', { plugins: [enginePlugin('watcher')] })
    const seen: unknown[] = []
    engine.onScopeChange('stats', next => void seen.push(next))

    engine.patchScopeState('stats', { gold: 2 })

    expect(seen).toEqual([{ gold: 2 }])
    await until(() => packageState(engine, 'dlc') === 'disabled')
    expect(engine.getScopeState('stats')).toEqual({ gold: 2 })
  })

  it('adapts an old scope once, whenever the scope gets defined', async () => {
    const adapter = vi.fn(({ gold }) => ({ gold: Number(gold) * 100 }))
    const backend = createSharedBackend()
    const first = await createEngine({}, { isolated: true, store: { storage: { backend } } })
    first.defineScope('stats', { version: 1, initialState: { gold: 5 } })
    await first.dialogue([line('home')])
    await first.saveToSlot('slot')

    const second = await createEngine({}, { isolated: true, store: { storage: { backend } }, compatibilityShims: { scopeAdapters: { stats: adapter as any } } })
    await second.loadFromSlot('slot', { force: true })
    second.defineScope('stats', { version: 2, initialState: { gold: 0 } })
    expect(second.getScopeState('stats')).toEqual({ gold: 500 })
    await second.saveToSlot('slot')
    await second.loadFromSlot('slot', { force: true })
    expect(second.getScopeState('stats')).toEqual({ gold: 500 })
    expect(adapter).toHaveBeenCalledTimes(1)
  })

  describe('that got a new version', () => {
    const release = (version: string) => ({ version, scripts: [{ id: 'dlc.story', assetName: 'dlc.story.js', version }] })
    const play = async (backend: typeof MemoryBackend, version: string, steps: GameStep[]) => {
      const engine = await createEngine(scripts({ 'dlc.story': steps }), {
        isolated: true,
        store: { storage: { backend } },
        runtimePackageRegistry: { resolvePackage: async () => ({ source: createPackage('dlc', release(version)) as any }) },
      })
      await engine.ensureRuntimePackages(['dlc'])
      return engine
    }

    it('still rewind through the steps an older save visited', async () => {
      const backend = createSharedBackend()
      const first = await play(backend, '1.0.0', ['a', 'b', 'c'].map(id => line(id)))
      await first.runScriptModule('dlc.story')
      await first.saveToSlot('slot')

      const second = await play(backend, '1.1.0', ['new', 'a', 'b', 'c'].map(id => line(id)))
      await second.loadFromSlot('slot', { force: true })
      await second.rollback()

      expect(second.getStoryPoint()).toMatchObject({ stepId: 'b', scriptModuleId: 'dlc.story' })
      expect(second.getViewState().dialogue.text).toBe('b')
    })

    it('stay where they are when a step they need is gone', async () => {
      const backend = createSharedBackend()
      const first = await play(backend, '1.0.0', ['a', 'b', 'c'].map(id => line(id)))
      await first.runScriptModule('dlc.story')
      await first.saveToSlot('slot')

      const second = await play(backend, '2.0.0', [line('c')])
      await second.loadFromSlot('slot', { force: true })

      await expect(second.rollback()).rejects.toThrow('Script module "dlc.story" version "2.0.0" no longer has step')
      expect(second.getStoryPoint()?.stepId).toBe('c')
      expect(second.getViewState().dialogue.text).toBe('c')
    })

    it('keep the lines the player has read', async () => {
      const read = (engine: QuaEngine) => engine.getStore().state.engine.flowControlProgress.readKeys
      const engine = await createEngine(scripts({ 'dlc.story': [line('a')] }))
      await load(engine, 'dlc', release('1.0.0'))
      await engine.runScriptModule('dlc.story')
      await emitRenderToLogic(engine.getPipeline(), RenderToLogicEvents.USER_ADVANCE, {})
      const keys = [...read(engine)]
      expect(keys).toHaveLength(1)

      await engine.upgradeRuntimePackage('dlc', createPackage('dlc', release('2.0.0'), 2))
      await engine.runScriptModule('dlc.story')
      await emitRenderToLogic(engine.getPipeline(), RenderToLogicEvents.USER_ADVANCE, {})
      expect(engine.getStoryPoint()?.scriptModuleVersion).toBe('2.0.0')
      expect(read(engine)).toEqual(keys)
    })
  })

  it('leaves snapshots of ended sessions out of new saves', async () => {
    const backend = createSharedBackend()
    const play = async () => {
      const engine = await createEngine({}, { isolated: true, store: { storage: { backend } } })
      for (const id of ['one', 'two', 'three'])
        await engine.dialogue([line(id)])
      await engine.saveToSlot('slot')
      return (await engine.getStore().getSlot('slot'))!.storeData.snapshots.length
    }
    const first = await play()
    expect(await play()).toBe(first)

    const third = await createEngine({}, { isolated: true, store: { storage: { backend } } })
    await third.loadFromSlot('slot', { force: true })
    expect(third.getViewState().dialogue.text).toBe('three')
    // A checkpoint restores the state from before its step ran.
    await third.jumpTo('one')
    expect(third.getStoryPoint()?.stepId).toBe('one')
    expect(third.getViewState().dialogue.text).toBe('')
  })
})

describe('host interface while a package tells the story', () => {
  const { createEngine } = useEngines()

  it.each([['without', []], ['with', [() => new UiOverlayPlugin()]]])('keeps host overlays and effects a package changed (%s UiOverlayPlugin)', async (_name, plugins) => {
    const engine = await createEngine(scripts({
      'dlc.story': [line('dlc-1', async ({ engine }) => {
        await engine.updateUI('hud', { modal: false, theme: 'dlc', gold: 1 })
        await engine.showUI('dlc-panel', { modal: false })
        await engine.applyEffect({ id: 'rain', type: 'rain', intensity: 5, options: { color: 'red' } } as any)
      })],
    }))
    for (const create of plugins)
      await engine.use(create())
    await engine.showUI('hud', { modal: false, theme: 'base', gold: 1 })
    await engine.applyEffect({ id: 'rain', type: 'rain', intensity: 1, options: { color: 'blue' } } as any)
    await load(engine, 'dlc', { scripts: script('dlc.story') })
    await engine.runScriptModule('dlc.story')
    expect(engine.getViewState().ui.overlays?.hud).toMatchObject({ theme: 'dlc', requiredRuntimePackages: ['dlc'] })

    await engine.dialogue([line('home')])
    await engine.unloadRuntimePackage('dlc', { force: true })
    expect(engine.getViewState().ui.overlays).toEqual({ hud: { modal: false, theme: 'base', gold: 1 } })
    expect(engine.getViewState().effects).toEqual([{ id: 'rain', type: 'rain', intensity: 1, options: { color: 'blue' } }])
  })

  it('keeps plugin projections the host started', async () => {
    const engine = await createEngine(scripts({
      'dlc.story': [line('dlc-1', async ({ engine }) => {
        await engine.setPluginProjection('camera', { zoom: 2 })
        await engine.setPluginProjection('dlc-weather', { rain: true })
      })],
    }))
    await engine.setPluginProjection('camera', { zoom: 1 })
    await load(engine, 'dlc', { scripts: script('dlc.story') })
    await engine.runScriptModule('dlc.story')
    await engine.dialogue([line('home')])
    await engine.unloadRuntimePackage('dlc', { force: true })
    expect(engine.getViewState().plugins).toMatchObject({ camera: { zoom: 2 } })
    expect(engine.getViewState().plugins).not.toHaveProperty('dlc-weather')
  })

  it('tells a renderer that starts late what is running', async () => {
    const engine = await createEngine()
    await engine.dialogue([line('home')])
    await load(engine, 'dlc', { plugins: [{ id: 'weather', version: '1.0.0', kind: 'renderer', assetName: 'weather.js' }] })
    const seen: string[] = []
    onLogicToRender(engine.getPipeline(), LogicToRenderEvents.RUNTIME_PACKAGE_PLUGIN, ({ packageId, plugins }) => void seen.push(`${packageId}:${plugins.map(item => item.id)}`))
    onLogicToRender(engine.getPipeline(), LogicToRenderEvents.VIEW_UPDATE, ({ view }) => void seen.push(String(view.dialogue.text)))
    await emitRenderToLogic(engine.getPipeline(), RenderToLogicEvents.RENDER_READY, {} as any)
    expect(seen).toEqual(['dlc:weather', 'home'])
  })
})

type ScriptSource = GameStep[] | (() => Promise<GameStep[]>)

function scripts(modules: Record<string, ScriptSource>): RuntimeModuleLoader {
  return {
    loadScriptModule: async (record) => {
      const source = modules[record.id]
      const steps = Array.isArray(source) ? source : await source()
      return { default: () => steps }
    },
  }
}

function script(...ids: string[]): NonNullable<RuntimePackage['scripts']> {
  return ids.map(id => ({ id, assetName: `${id}.js` }))
}

async function load(engine: QuaEngine, id: string, manifest: Partial<RuntimePackage> = {}): Promise<void> {
  await engine.loadRuntimePackageFromBytes(createPackage(id, manifest), `${id}.qpk`)
}

function createScene(name: string): Scene {
  return { name, init: async () => {}, run: async () => {} } as unknown as Scene
}

/** One storage that outlives the engines using it, like a browser database. */
function createSharedBackend(): typeof MemoryBackend {
  const shared = new MemoryBackend()
  return class {
    constructor() {
      return shared as any
    }
  } as unknown as typeof MemoryBackend
}
