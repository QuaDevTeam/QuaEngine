import type { AssetLoadingPluginOptions, NativeStartupDecision } from '../src'
import { MemoryAssetStorage } from '@quajs/assets'
import { QuaEngine } from '@quajs/engine'
import { MemoryBackend } from '@quajs/store'
import { describe, expect, it, vi } from 'vitest'
import { ASSET_LOADING_RENDERER_PROGRESS, ASSET_LOADING_RETRY, ASSET_LOADING_STARTUP_CHECK, AssetLoadingPlugin, defineBootstrap } from '../src'

async function setup(options?: AssetLoadingPluginOptions) {
  const engine = new QuaEngine({
    assets: { adapter: { name: 'memory', storage: new MemoryAssetStorage(), crypto: { sha256: async () => '' } } },
    store: { storage: { backend: MemoryBackend } },
  })
  const loading = new AssetLoadingPlugin(options)
  engine.use(loading)
  await engine.init()
  return { engine, loading }
}

describe('native window startup', () => {
  const images = [
    { assetType: 'images', assetName: 'title.webp' },
    { assetType: 'images', assetName: 'menu.webp' },
  ] as const

  it('keeps zeroes, validates times and leaves the built-in policy optional', async () => {
    for (const invalid of [-1, 0.5, Number.NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      for (const key of ['revealAfterMs', 'minVisibleMs', 'handoffGraceMs'])
        expect(() => new AssetLoadingPlugin({ nativeStartup: { [key]: invalid } })).toThrow(key)
    }
    const immediate = { revealAfterMs: 0, minVisibleMs: 0, handoffGraceMs: 0 }
    for (const nativeStartup of [undefined, 'skip', immediate] as const) {
      const { engine, loading } = await setup({ nativeStartup })
      await loading.run('Menu', async () => {
        expect(loading.getProjection()?.nativeStartup).toEqual(nativeStartup === 'skip' ? { skip: true } : nativeStartup)
      })
      expect(loading.getProjection()?.nativeStartup).toBeUndefined()
      await engine.destroy()
    }
  })

  it('rechecks on the same host clock and cannot finish or change the GPU task', async () => {
    const strategy = vi.fn<() => NativeStartupDecision>().mockReturnValueOnce({ waitMs: 150 }).mockReturnValue('skip')
    const timing = { revealAfterMs: 100, minVisibleMs: 500, handoffGraceMs: 10 }
    const { engine, loading } = await setup({ nativeStartup: { ...timing, strategy } })
    const pipeline = engine.getPipeline()
    const inspect = () => loading.getProjection()?.nativeStartup
    const run = loading.prepareRenderer('Title', images)
    await vi.waitFor(() => expect(loading.getProjection()?.preparation).toBeDefined())
    const preparation = loading.getProjection()!.preparation!
    const check = (checkId: number, elapsedMs: number) => pipeline.emit(ASSET_LOADING_STARTUP_CHECK, { checkId, elapsedMs, finishing: false })
    const first = inspect()!.checkId!
    expect(inspect()).toEqual({ ...timing, checkId: first })
    await check(first, 99)
    await check(first + 1, 101)
    await pipeline.emit(ASSET_LOADING_STARTUP_CHECK, { checkId: first, elapsedMs: 110 })
    expect(strategy).not.toHaveBeenCalled()
    await pipeline.emit(ASSET_LOADING_RENDERER_PROGRESS, { id: preparation.id, completed: 1, total: 2 })
    await check(first, 105)
    expect(strategy).toHaveBeenCalledExactlyOnceWith({
      title: 'Title',
      phase: 'loading-local',
      attempt: 1,
      progress: 0.5,
      elapsedMs: 105,
      finishing: false,
    })
    const second = inspect()!.checkId!
    expect(second).not.toBe(first)
    expect(inspect()).toEqual({ ...timing, revealAfterMs: 255, checkId: second })
    await check(first, 260)
    await check(second, 254)
    expect(strategy).toHaveBeenCalledTimes(1)
    await check(second, 260)
    expect(inspect()).toEqual({ ...timing, skip: true })
    expect(loading.getProjection()).toMatchObject({ visible: true, progress: 0.5, preparation })
    await pipeline.emit(ASSET_LOADING_RENDERER_PROGRESS, { id: preparation.id, completed: 2, total: 2, presented: false })
    await run
    await check(second, 500)
    expect(strategy).toHaveBeenCalledTimes(2)
    expect(loading.getProjection()?.visible).toBe(false)
    await engine.destroy()
  })

  it('drops stale checks across errors and retries, and can still decide in the handoff', async () => {
    const strategy = vi.fn(() => 'show' as const)
    const { engine, loading } = await setup({ nativeStartup: { strategy, minVisibleMs: 100 } })
    const pipeline = engine.getPipeline()
    const check = (checkId: number) => pipeline.emit(ASSET_LOADING_STARTUP_CHECK, { checkId, elapsedMs: 900, finishing: true })
    let oldId = 0
    const run = loading.run('Startup', async (report) => {
      if (!oldId) {
        oldId = loading.getProjection()!.nativeStartup!.checkId!
        throw new Error('retry')
      }
      report({ progress: 1 })
    }, async () => {
      const currentId = loading.getProjection()!.nativeStartup!.checkId!
      expect(currentId).not.toBe(oldId)
      await check(oldId)
      expect(strategy).not.toHaveBeenCalled()
      await check(currentId)
      expect(loading.getProjection()?.nativeStartup).toEqual({ minVisibleMs: 100 })
    })
    await vi.waitFor(() => expect(loading.getProjection()?.state).toBe('error'))
    expect(loading.getProjection()?.nativeStartup).toBeUndefined()
    await check(oldId)
    await pipeline.emit(ASSET_LOADING_RETRY, {})
    await run
    expect(strategy).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ attempt: 2, finishing: true, progress: 1 }))
    await engine.destroy()
  })

  it('clears the loading scene if a late strategy projection fails during the handoff', async () => {
    const { engine, loading } = await setup({ nativeStartup: { strategy: () => 'show' } })
    const task = vi.fn(async () => {})
    const release = vi.fn()
    const run = loading.run('Startup', task, async () => {
      const checkId = loading.getProjection()!.nativeStartup!.checkId!
      vi.spyOn(engine, 'setPluginProjection').mockRejectedValueOnce(new Error('late projection'))
      await engine.getPipeline().emit(ASSET_LOADING_STARTUP_CHECK, { checkId, elapsedMs: 800, finishing: true }).catch(() => {})
      return release
    })
    await expect(run).rejects.toThrow('late projection')
    expect(task).toHaveBeenCalledTimes(1)
    expect(release).toHaveBeenCalledTimes(1)
    expect(loading.getProjection()?.visible).toBe(false)
    await engine.destroy()
  })

  it('publishes 100% before the visible minimum ends and starts the outro exactly once', async () => {
    const { engine, loading } = await setup({ nativeStartup: { minVisibleMs: 2000 } })
    const outro = vi.fn(async () => {})
    const run = loading.prepareRenderer('Title', images, outro)
    await vi.waitFor(() => expect(loading.getProjection()?.preparation).toBeDefined())
    const id = loading.getProjection()!.preparation!.id
    const done = { id, completed: 2, total: 2, presented: true }
    await engine.getPipeline().emit(ASSET_LOADING_RENDERER_PROGRESS, { ...done, handoffPending: true })
    await vi.waitFor(() => expect(loading.getProjection()).toMatchObject({ progress: 1, visible: true }))
    expect(outro).not.toHaveBeenCalled()
    await engine.getPipeline().emit(ASSET_LOADING_RENDERER_PROGRESS, { ...done, id: 'stale' })
    expect(outro).not.toHaveBeenCalled()
    await engine.getPipeline().emit(ASSET_LOADING_RENDERER_PROGRESS, done)
    await run
    expect(outro).toHaveBeenCalledExactlyOnceWith({ presented: true })
    expect(loading.getProjection()?.visible).toBe(false)
    await engine.destroy()
  })

  it.each([
    () => {
      throw new Error('custom strategy')
    },
    () => ({ waitMs: 0 }),
    () => Promise.reject(new Error('async callback')) as unknown as NativeStartupDecision,
  ])('falls back on an invalid decision without retrying work', async (strategy) => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { engine, loading } = await setup({ nativeStartup: { revealAfterMs: 5, strategy } })
    const task = vi.fn(async () => {
      const checkId = loading.getProjection()!.nativeStartup!.checkId!
      await engine.getPipeline().emit(ASSET_LOADING_STARTUP_CHECK, { checkId, elapsedMs: 10, finishing: false })
      expect(loading.getProjection()?.nativeStartup).toEqual({ revealAfterMs: 5 })
    })
    try {
      await loading.run('Menu', task)
      expect(task).toHaveBeenCalledTimes(1)
      expect(warning).toHaveBeenCalledWith(expect.stringMatching(/strategy failed/), expect.any(Error))
    }
    finally {
      warning.mockRestore()
      await engine.destroy()
    }
  })
})

describe('asset loading scene lifecycle', () => {
  it.each([true, false])('reports actual loader presentation (%s) only for the matching completion', async (presented) => {
    const { engine, loading } = await setup()
    const handoff = vi.fn(async () => {})
    const run = loading.prepareRenderer('Startup', [{ assetType: 'images', assetName: 'title.webp' }], handoff)
    await vi.waitFor(() => expect(loading.getProjection()?.preparation).toBeDefined())
    const id = loading.getProjection()!.preparation!.id
    await engine.getPipeline().emit(ASSET_LOADING_RENDERER_PROGRESS, { id: 'old', completed: 1, total: 1, presented: !presented })
    await engine.getPipeline().emit(ASSET_LOADING_RENDERER_PROGRESS, { id, completed: 1, total: 1, presented })
    await run
    expect(handoff).toHaveBeenCalledExactlyOnceWith({ presented })
    await engine.destroy()
  })

  it('waits for matching GPU readiness, rejects stale reports, and retries a failed preparation', async () => {
    const { engine, loading } = await setup()
    const run = loading.prepareRenderer('Startup', [{ assetType: 'images', assetName: 'title.webp' }])
    const finished = vi.fn()
    void run.then(finished)
    await vi.waitFor(() => expect(loading.getProjection()?.preparation).toBeDefined())
    expect(loading.getProjection()?.phase).toBe('loading-local')
    const first = loading.getProjection()!.preparation!.id
    await engine.getPipeline().emit(ASSET_LOADING_RENDERER_PROGRESS, { id: 'stale', completed: 1, total: 1 })
    expect(finished).not.toHaveBeenCalled()
    await engine.getPipeline().emit(ASSET_LOADING_RENDERER_PROGRESS, { id: first, error: 'decode failed' })
    await vi.waitFor(() => expect(loading.getProjection()?.state).toBe('error'))
    expect(finished).not.toHaveBeenCalled()
    await engine.getPipeline().emit(ASSET_LOADING_RETRY, {})
    await vi.waitFor(() => {
      expect(loading.getProjection()?.preparation?.id).toBeDefined()
      expect(loading.getProjection()?.preparation?.id).not.toBe(first)
    })
    const second = loading.getProjection()!.preparation!.id
    expect(loading.getProjection()?.phase).toBe('loading-local')
    await engine.getPipeline().emit(ASSET_LOADING_RENDERER_PROGRESS, { id: first, completed: 1, total: 1 })
    await engine.getPipeline().emit(ASSET_LOADING_RENDERER_PROGRESS, { id: second, completed: 2, total: 1 })
    expect(finished).not.toHaveBeenCalled()
    await engine.getPipeline().emit(ASSET_LOADING_RENDERER_PROGRESS, { id: second, completed: 1, total: 1 })
    await run
    expect(loading.getProjection()).toMatchObject({ visible: false, state: 'ready', progress: 1 })
    expect(loading.getProjection()?.preparation).toBeUndefined()
    await engine.destroy()
  })

  it('disposes the pending renderer waiter without advancing continuation', async () => {
    const { engine, loading } = await setup()
    const run = loading.prepareRenderer('Startup', [{ assetType: 'images', assetName: 'title.webp' }])
    const rejected = expect(run).rejects.toThrow('disposed')
    await vi.waitFor(() => expect(loading.getProjection()?.preparation).toBeDefined())
    await engine.destroy()
    await rejected
  })
  it('holds continuation on failure, retries by pipeline intent, and preserves the story point', async () => {
    const { engine, loading } = await setup()
    await engine.setStoryPoint({ sceneId: 'chapter', stepId: 'entry' })
    const point = engine.getStoryPoint()
    let calls = 0
    const run = loading.run('Chapter two', async (report) => {
      calls++
      report({ phase: 'downloading', progress: null, loaded: 17 })
      if (calls === 1)
        throw new Error('network disconnected')
      return 'mounted'
    })
    const finished = vi.fn()
    void run.then(finished)
    await vi.waitFor(() => expect(loading.getProjection()?.state).toBe('error'))
    expect(finished).not.toHaveBeenCalled()
    expect(loading.getProjection()).toMatchObject({ visible: true, error: 'network disconnected', attempt: 1, progress: null })
    await engine.getPipeline().emit(ASSET_LOADING_RETRY, {})
    await expect(run).resolves.toBe('mounted')
    expect(loading.getProjection()).toMatchObject({ visible: false, state: 'ready', progress: 1, attempt: 2 })
    expect(engine.getStoryPoint()).toEqual(point)
    await engine.destroy()
  })

  it('rejects overlapping scenes and releases a pending retry on teardown', async () => {
    const { engine, loading } = await setup()
    const run = loading.run('Startup', async () => {
      throw new Error('offline')
    })
    const rejected = expect(run).rejects.toThrow('disposed')
    await vi.waitFor(() => expect(loading.getProjection()?.state).toBe('error'))
    await expect(loading.run('Other', async () => 1)).rejects.toThrow('already active')
    await loading.destroy()
    await rejected
    await engine.destroy()
  })

  it('releases a scene that finishes initializing after loading is disposed', async () => {
    const { engine, loading } = await setup()
    let complete!: (release: () => void) => void
    const handoff = new Promise<() => void>((resolve) => {
      complete = resolve
    })
    const beforeReveal = vi.fn(() => handoff)
    const release = vi.fn()
    const run = loading.run('Startup', async () => 1, beforeReveal)
    const rejected = expect(run).rejects.toThrow('disposed')
    await vi.waitFor(() => expect(beforeReveal).toHaveBeenCalledOnce())
    await engine.destroy()
    await rejected
    expect(release).not.toHaveBeenCalled()
    complete(release)
    await handoff
    expect(release).toHaveBeenCalledOnce()
  })
})

describe('optional project bootstrap', () => {
  it('coalesces starts, retries preparation and reveals the initialized destination before run', async () => {
    const { engine, loading } = await setup()
    const visits: string[] = []
    engine.registerScene('intro', () => ({
      name: 'intro',
      init() { visits.push(`init:${loading.getProjection()?.visible}`) },
      run() { visits.push(`run:${loading.getProjection()?.visible}`) },
    }))
    let attempts = 0
    const startup = defineBootstrap({
      entry: () => ({ kind: 'scene', sceneId: 'intro' }),
      async prepare(report) {
        report({ progress: 0.5 })
        if (++attempts === 1)
          throw new Error('retry')
      },
    })
    const first = startup.start(engine)
    expect(startup.start(engine)).toBe(first)
    await vi.waitFor(() => expect(loading.getProjection()?.state).toBe('error'))
    expect(visits).toEqual([])
    await engine.getPipeline().emit(ASSET_LOADING_RETRY, {})
    await first
    await startup.start(engine)
    expect(visits).toEqual(['init:true', 'run:false'])
    await engine.destroy()
  })

  it('enters the selected scene with no preparation or loading frame', async () => {
    const { engine, loading } = await setup()
    engine.registerScene('menu', () => ({ name: 'menu', init() {}, run() {} }))
    expect(engine.getCurrentSceneName()).toBeFalsy()
    await defineBootstrap({ entry: { kind: 'scene', sceneId: 'menu' } }).start(engine)
    expect(loading.getProjection()).toBeUndefined()
    expect(engine.getCurrentSceneName()).toBe('menu')
    await engine.destroy()
  })
})
