import type { AssetRuntimeAdapter } from '@quajs/assets'
import type { GameStep } from '@quajs/engine'
import { MemoryAssetStorage } from '@quajs/assets'
import { QuaEngine } from '@quajs/engine'
import { MemoryBackend } from '@quajs/store'
import { afterEach, describe, expect, it } from 'vitest'
import {
  getStoryChapterSelectProjection,
  getStoryGraphProjection,
  lockStoryNodeWithEngine,
  recordChoiceEdgesWithEngine,
  registerStoryGraphWithEngine,
  setStoryChapterSelectWithEngine,
  setStoryMetadataWithEngine,
  StoryGraphPlugin,
  unlockStoryNodeWithEngine,
} from '../src'

/** Chapters the player has reached stay reachable until something explicitly locks them. */
describe('story history', () => {
  const engines: QuaEngine[] = []

  afterEach(async () => {
    while (engines.length > 0)
      await engines.pop()?.destroy()
    QuaEngine.resetInstance()
  })

  async function createEngine(): Promise<QuaEngine> {
    const engine = new QuaEngine({
      assets: { adapter: createMemoryAdapter() },
      store: { storage: { backend: SharedSlotBackend } },
      trustPolicy: { allowUnsignedInDevelopment: true },
      saves: { preview: { defaults: { mode: 'disabled' } } },
    })
    engines.push(engine)
    engine.use(new StoryGraphPlugin())
    await engine.init()
    return engine
  }

  it('keeps chapters of packages that build on an upgraded one', async () => {
    const engine = await createEngine()
    await engine.loadRuntimePackage(createPackageChapter('base'))
    await engine.loadRuntimePackage(createPackageChapter('sequel', { dependencies: ['base'] }))
    await unlockStoryNodeWithEngine(engine, 'sequel-chapter')

    await engine.upgradeRuntimePackage('base', createPackageChapter('base', { version: '2.0.0', bundleVersion: 2 }))
    expect(chapters(engine)).toEqual({ 'base-chapter': false, 'sequel-chapter': true })

    await engine.disableRuntimeTarget({ targetKind: 'package', targetId: 'sequel' })
    await engine.enableRuntimeTarget({ targetKind: 'package', targetId: 'sequel' })
    expect(chapters(engine)).toEqual({ 'base-chapter': false, 'sequel-chapter': true })
  })

  for (const withPackage of [false, true]) {
    const suffix = withPackage ? ' with a runtime package active' : ''

    it(`keeps chapters and unlocks when rewinding${suffix}`, async () => {
      const engine = await createEngine()
      if (withPackage)
        await loadPackageChapter(engine, 'dlc')
      await engine.dialogue([chapter('a'), chapter('b'), chapter('c')])

      await engine.rollback('a')

      expect(engine.getStoryPoint()?.stepId).toBe('a')
      expect(chapters(engine)).toEqual({ a: true, b: true, c: true, ...(withPackage ? { 'dlc-chapter': false } : {}) })
    })

    it(`keeps chapters and unlocks from this session when loading an older save${suffix}`, async () => {
      const engine = await createEngine()
      if (withPackage)
        await loadPackageChapter(engine, 'dlc')
      await engine.dialogue([chapter('a')])
      await engine.saveToSlot('early')
      await engine.dialogue([chapter('b')])

      await engine.loadFromSlot('early', { force: true })

      expect(engine.getStoryPoint()?.stepId).toBe('a')
      expect(chapters(engine)).toMatchObject({ a: true, b: true })
    })

    it(`restores saved chapters in a new session${suffix}`, async () => {
      const first = await createEngine()
      await registerStoryGraphWithEngine(first, { id: 'default', nodes: [{ id: 'a', title: 'Old title', point: { stepId: 'a' } }] })
      await first.dialogue([chapter('a'), chapter('b')])
      await first.saveToSlot('slot')
      await engines.pop()?.destroy()
      QuaEngine.resetInstance()

      const engine = await createEngine()
      await registerStoryGraphWithEngine(engine, {
        id: 'default',
        nodes: [{ id: 'a', title: 'New title', point: { stepId: 'a' } }, { id: 'added', point: { stepId: 'added' } }],
      })
      if (withPackage)
        await loadPackageChapter(engine, 'dlc')
      await engine.loadFromSlot('slot', { force: true })
      expect(chapters(engine)).toMatchObject({ a: true, b: true })

      // Later streamed content rebuilds the graph and must not drop them.
      await loadPackageChapter(engine, 'next')
      expect(chapters(engine)).toMatchObject({ 'a': true, 'b': true, 'next-chapter': false })
      const nodes = getStoryGraphProjection(engine).graphs.default.nodes
      expect(nodes.find(node => node.id === 'a')?.title).toBe('New title')
      expect(nodes.some(node => node.id === 'added')).toBe(true)
    })
  }

  it('locks a chapter only on request', async () => {
    const engine = await createEngine()
    await engine.dialogue([chapter('a'), chapter('b')])
    await lockStoryNodeWithEngine(engine, 'b')
    await engine.rollback('a')
    expect(chapters(engine)).toEqual({ a: true, b: false })
  })

  it('keeps content recorded by the story while packages come and go', async () => {
    const engine = await createEngine()
    await registerStoryGraphWithEngine(engine, { id: 'default', nodes: [{ id: 'start', point: { stepId: 'start' } }] })
    await loadPackageChapter(engine, 'first')
    await engine.setStoryPoint({ stepId: 'start', nodeId: 'start' })
    await setStoryMetadataWithEngine(engine, { metadata: { mood: 'calm' } })
    await setStoryChapterSelectWithEngine(engine, { title: 'Start' })
    await recordChoiceEdgesWithEngine(engine, [{ id: 'go', text: 'Go', metadata: { target: 'second-chapter' } }])

    await loadPackageChapter(engine, 'second')

    const graph = getStoryGraphProjection(engine).graphs.default
    expect(graph.nodes.find(node => node.id === 'start')).toMatchObject({ chapterSelect: { title: 'Start' }, metadata: { mood: 'calm' } })
    expect(graph.nodes.find(node => node.id === 'second-chapter')).toMatchObject({ title: 'second', point: { contentPackageId: 'second' } })
    expect(graph.edges).toEqual([expect.objectContaining({ from: 'start', to: 'second-chapter' })])

    await engine.unloadRuntimePackage('second', { force: true })
    await loadPackageChapter(engine, 'third')
    expect(chapters(engine)).toEqual({ 'start': true, 'first-chapter': false, 'third-chapter': false })
    // The choice still points at its target, which is undefined again until a package provides it.
    const rebuilt = getStoryGraphProjection(engine).graphs.default
    expect(rebuilt.edges).toEqual([expect.objectContaining({ from: 'start', to: 'second-chapter' })])
    expect(rebuilt.nodes.find(node => node.id === 'second-chapter')?.title).toBeUndefined()
  })

  it('applies earlier unlocks again when a removed package returns', async () => {
    const engine = await createEngine()
    await loadPackageChapter(engine, 'dlc')
    await unlockStoryNodeWithEngine(engine, 'dlc-chapter')
    await engine.unloadRuntimePackage('dlc', { force: true })
    expect(chapters(engine)).toEqual({})

    await loadPackageChapter(engine, 'dlc')
    expect(chapters(engine)).toEqual({ 'dlc-chapter': true })
  })
})

function chapter(id: string): GameStep {
  return {
    uuid: id,
    run: async ({ engine }) => {
      await setStoryChapterSelectWithEngine(engine, { title: id })
    },
  }
}

async function loadPackageChapter(engine: QuaEngine, id: string): Promise<void> {
  await engine.loadRuntimePackage(createPackageChapter(id))
}

function createPackageChapter(id: string, options: { version?: string, bundleVersion?: number, dependencies?: string[] } = {}): Uint8Array {
  const { version = '1.0.0', bundleVersion = 1, dependencies = [] } = options
  const manifest = new TextEncoder().encode(JSON.stringify({
    name: id,
    version,
    bundler: 'quack',
    created: '2026-01-01T00:00:00Z',
    format: 'qpk',
    bundleVersion,
    buildNumber: `b${bundleVersion}`,
    locales: ['default'],
    defaultLocale: 'default',
    assets: {},
    runtimePackage: {
      id,
      version,
      dependencies,
      storyGraphDeltas: [{
        id: `delta:${id}`,
        graphId: 'default',
        nodes: [{
          id: `${id}-chapter`,
          title: id,
          point: { stepId: `${id}-step`, requiredRuntimePackages: dependencies },
          chapterSelect: { title: id },
        }],
      }],
    },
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

function chapters(engine: QuaEngine): Record<string, boolean> {
  return Object.fromEntries(getStoryChapterSelectProjection(engine).nodes.map(node => [node.nodeId, node.unlocked]))
}

const slots = new MemoryBackend()

/** Slots outlive one engine, as they do on a player's device. */
class SharedSlotBackend extends MemoryBackend {
  override getGameSlotIndex = slots.getGameSlotIndex.bind(slots)
  override saveGameSlotIndex = slots.saveGameSlotIndex.bind(slots)
  override getGameSlotPayload = slots.getGameSlotPayload.bind(slots)
  override saveGameSlotPayload = slots.saveGameSlotPayload.bind(slots)
}

function createMemoryAdapter(): AssetRuntimeAdapter {
  return {
    name: 'story-history-test-memory',
    storage: new MemoryAssetStorage(),
    fetcher: {
      fetchBytes: async (url: string) => {
        throw new Error(`Not found: ${url}`)
      },
    },
    crypto: {
      sha256: async (data) => {
        const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(data))
        return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
      },
    },
  }
}
