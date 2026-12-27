import { MemoryBackend, useStore } from '@quajs/store'
import { describe, expect, it } from 'vitest'
import { editContent } from '../src/core/runtime-provenance'
import { initEngine, QuaEngine, reportError, Scene, UI_OVERLAY_HOST_SCENE_ID, UiOverlayPlugin } from '../src/index'
import { useEngines } from './runtime-package-fixtures'

describe('engine review regressions', () => {
  const { createEngine } = useEngines()

  it('settles previous third-party edits when the owner package updates its own content', () => {
    const base = {
      id: 'hero',
      name: 'Hero',
      visible: true,
      expression: 'neutral',
      metadata: {
        contentPackageId: 'pkg-owner',
        requiredRuntimePackages: ['pkg-owner'],
      },
    }
    const patchedByAddon = editContent(base, {
      ...base,
      expression: 'addon-smile',
    }, 'pkg-addon')
    expect(patchedByAddon.metadata?.requiredRuntimePackages).toEqual(['pkg-owner', 'pkg-addon'])

    const updatedByOwner = editContent(patchedByAddon, {
      ...patchedByAddon,
      expression: 'owner-calm',
    }, 'pkg-owner')
    expect(updatedByOwner.expression).toBe('owner-calm')
    expect(updatedByOwner.metadata?.requiredRuntimePackages).toEqual(['pkg-owner'])
    expect(updatedByOwner.metadata?.runtimePackageEdits).toBeUndefined()
  })

  it('keeps isolated QuaEngine instances out of global QuaStoreManager and clears global singleton after destroy', async () => {
    const main = await createEngine()
    const isolated = await createEngine({}, { isolated: true })
    expect(useStore('quaengine-main')).toBe(main.getStore())
    expect(isolated.getStore()).not.toBe(main.getStore())

    await isolated.destroy()
    expect(useStore('quaengine-main')).toBe(main.getStore())

    await initEngine((main as any).config)
    const singleton = QuaEngine.getInstance()
    await singleton.destroy()
    expect(QuaEngine.peekInstance()).toBeNull()
    await expect(reportError(new Error('after destroy'))).rejects.toThrow('Engine not initialized')
  })

  it('supports re-entrant MemoryBackend transactions without deadlocking and rolls back inner savepoints cleanly', async () => {
    const backend = new MemoryBackend()
    await backend.init()

    const makeSnap = (id: string, v: number) => ({
      id,
      timestamp: new Date('2026-01-01T00:00:00.000Z'),
      state: { v },
      version: 1,
    })

    await backend.transaction('readwrite', async (outer) => {
      await outer!.saveSnapshot(makeSnap('outer-key', 1) as any)

      // Nested failed readwrite transaction rolls back only inner writes
      await expect(outer!.transaction!('readwrite', async (inner) => {
        await inner!.saveSnapshot(makeSnap('inner-aborted', 99) as any)
        throw new Error('abort inner')
      })).rejects.toThrow('abort inner')

      // Nested successful readwrite transaction commits
      await outer!.transaction!('readwrite', async (inner) => {
        await inner!.saveSnapshot(makeSnap('inner-committed', 2) as any)
      })
    })

    expect((await backend.getSnapshot('outer-key'))?.state).toEqual({ v: 1 })
    expect(await backend.getSnapshot('inner-aborted')).toBeUndefined()
    expect((await backend.getSnapshot('inner-committed'))?.state).toEqual({ v: 2 })

    await expect(backend.transaction('readonly', async (ro) => {
      await ro!.transaction!('readwrite', async () => {})
    })).rejects.toThrow('Cannot start a readwrite transaction inside a readonly transaction.')
  })

  it('deduplicates concurrent engine.init() calls and prevents showUI/hideUI races from trapping UiOverlayHostScene', async () => {
    class StoryScene extends Scene {
      readonly name = 'story'
      override async init(): Promise<void> {}
      override async run(): Promise<void> {}
    }

    const engine = new QuaEngine({
      isolated: true,
      assets: {
        adapter: {
          name: 'race-test-memory',
          storage: {
            async open() {},
            async close() {},
            async getAsset() { return undefined },
            async storeAsset() {},
            async storeAssets() {},
            async findAssets() { return [] },
            async getAssetWithLocaleFallback() { return undefined },
            async deleteAssetsByBundle() { return 0 },
            async storeBundle() {},
            async getBundle() { return undefined },
            async getAllBundles() { return [] },
            async deleteBundle() {},
            async clearAll() {},
            async getDatabaseSize() { return 0 },
            async cleanupAssets() { return 0 },
            async getCacheStats() {
              return { totalAssets: 0, totalBundles: 0, totalSize: 0, oldestAsset: null, newestAsset: null }
            },
          },
          crypto: { async sha256() { return '' } },
        },
      },
      store: { storage: { backend: MemoryBackend } },
    })
    engine.use(new UiOverlayPlugin())

    await Promise.all([engine.init(), engine.init()])
    engine.registerScene('story', () => new StoryScene())
    await engine.loadScene(new StoryScene())
    expect(engine.getCurrentSceneName()).toBe('story')

    // Race showUI with an immediate hideUI while createCheckpoint awaits
    await Promise.all([
      engine.showUI('menu', { modal: true }),
      engine.hideUI('menu'),
    ])
    expect(engine.getCurrentSceneName()).not.toBe(UI_OVERLAY_HOST_SCENE_ID)
    expect(engine.getViewState().ui.overlays?.menu).toBeUndefined()

    await engine.destroy()
  })
})
