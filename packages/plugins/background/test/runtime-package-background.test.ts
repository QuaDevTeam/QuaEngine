import type { QuaEngineInterface } from '@quajs/engine'
import { describe, expect, it } from 'vitest'
import { createPackage, migration, useEngines } from '../../../core/engine/test/runtime-package-fixtures'
import { BackgroundPlugin, setBackgroundWithEngine } from '../src/index'

describe('the background of a runtime package that leaves', () => {
  const { createEngine } = useEngines()

  const play = async (duration: number) => {
    const engine = await createEngine({
      loadScriptModule: async () => ({
        default: () => [{
          uuid: 'dlc-1',
          run: async (ctx: { engine: QuaEngineInterface }) => {
            await setBackgroundWithEngine(ctx.engine, 'dlc.png', { transition: { type: 'crossfade', duration } })
          },
        }],
      }),
    })
    await engine.use(new BackgroundPlugin() as any)
    await setBackgroundWithEngine(engine as any, 'room.png', { transition: { type: 'instant' } })
    await engine.loadRuntimePackageFromBytes(createPackage('dlc', { scripts: [{ id: 'dlc.story', assetName: 'story.js' }] }), 'dlc.qpk')
    return { engine, story: engine.runScriptModule('dlc.story').catch(() => {}) }
  }

  it('gives way to the one of the game', async () => {
    const { engine, story } = await play(5)
    await story
    expect(engine.getViewState().background).toMatchObject({ assetName: 'dlc.png', metadata: { contentPackageId: 'dlc' } })

    await engine.unloadRuntimePackage('dlc', { force: true })
    expect(engine.getViewState().background).toMatchObject({ mode: 'image', assetName: 'room.png' })
    expect(engine.getRuntimeViewRequiredPackageIds()).toEqual([])
  })

  it('gives way to the one of the game in the middle of a transition', async () => {
    const { engine, story } = await play(200)
    await expect.poll(() => engine.getViewState().animations.length).toBeGreaterThan(0)

    await engine.unloadRuntimePackage('dlc', { force: true })
    await story
    expect(engine.getViewState()).toMatchObject({ background: { mode: 'image', assetName: 'room.png' }, animations: [] })
    expect(engine.getViewState().background?.layers).toBeUndefined()
    expect(engine.getRuntimeViewRequiredPackageIds()).toEqual([])
  })

  it('gives way when the package changed it from outside the story', async () => {
    let changed: Promise<void> | undefined
    const engine = await createEngine({
      loadStoreMigrationModule: async () => ({
        default: async (ctx) => {
          changed = setBackgroundWithEngine(ctx.engine as any, 'dlc.png', { transition: { type: 'crossfade', duration: 200 } }).catch(() => {})
        },
      }),
    })
    await engine.use(new BackgroundPlugin() as any)
    await setBackgroundWithEngine(engine as any, 'room.png', { transition: { type: 'instant' } })
    await engine.loadRuntimePackage(createPackage('dlc', { storeMigrations: [migration('dlc')] }))
    await expect.poll(() => engine.getViewState().animations.length).toBeGreaterThan(0)

    await engine.unloadRuntimePackage('dlc', { force: true })
    await changed
    expect(engine.getViewState()).toMatchObject({ background: { mode: 'image', assetName: 'room.png' }, animations: [] })
    expect(engine.getRuntimeViewRequiredPackageIds()).toEqual([])
  })
})
