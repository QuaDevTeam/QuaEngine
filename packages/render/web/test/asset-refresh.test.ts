import type { QuaAssets } from '@quajs/assets'
import type { Live2DViewProjection } from '@quajs/plugin-live2d/contracts'
import type { QuaViewProjection } from '@quajs/render-core'
import type { QuaWebDomRendererPlugin } from '../src/dom'
import { createHash } from 'node:crypto'
import { QuaAssets as Assets, MemoryAssetStorage } from '@quajs/assets'
import { Pipeline } from '@quajs/pipeline'
import { LIVE2D_PLUGIN_ID, Live2DRenderToLogicEvents, onLive2DRenderToLogic } from '@quajs/plugin-live2d/contracts'
import { emitLogicToRender, LogicToRenderEvents } from '@quajs/render-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getWebAssetMemoryEntries, WebAssetUrlHandle } from '../src/assets'
import { createQuaWebRendererController } from '../src/controller'
import { emptyView } from '../src/defaults'
import { DialogueTypewriterRuntime } from '../src/dialogue-typewriter'
import { createQuaWebDomRenderer } from '../src/dom'
import { WebFontFaceRegistry } from '../src/fonts'
import { createBackgroundWebRendererPlugin } from '../src/plugins/background'
import { createLive2DWebRendererPlugin } from '../src/plugins/live2d'
import { createVisualNovelWebRendererPlugins } from '../src/plugins/preset'

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe('asset changes in the DOM renderer', () => {
  it('keeps the background and renders once when an unrelated package unloads', async () => {
    const assets = await createAssets({ 'images/room.png': 'room' })
    await assets.mount('gen', Object.fromEntries(Array.from({ length: 100 }, (_, index) => [`images/gen-${index}.png`, `${index}`])))
    const scene = await mountBackground(assets.quaAssets, { mode: 'image', assetName: 'room.png' })
    const src = scene.src()
    expect(src).toMatch(/^blob:/)

    scene.snapshots.length = 0
    await assets.unmount('gen')
    expect(scene.snapshots).toEqual([src])
    await settle()
    expect(scene.src()).toBe(src)
    await scene.destroy()
  })

  it('does not restart a background video when its own bytes stay the same', async () => {
    const assets = await createAssets({ 'video/loop.webm': 'loop' })
    const scene = await mountBackground(assets.quaAssets, { mode: 'video', video: { assetName: 'loop.webm' } })
    const video = document.querySelector('video')!
    const src = video.getAttribute('src')
    const removed = vi.spyOn(video, 'removeAttribute')
    assets.quaAssets.setLocale('en-us')
    await settle()
    expect(document.querySelector('video')).toBe(video)
    expect(video.getAttribute('src')).toBe(src)
    expect(removed).not.toHaveBeenCalledWith('src')
    await scene.destroy()
  })

  it('shows art a newly mounted package overrides, without a gap', async () => {
    const assets = await createAssets({ 'images/room.png': 'room' })
    const scene = await mountBackground(assets.quaAssets, { mode: 'image', assetName: 'room.png' })
    const base = scene.src()
    scene.snapshots.length = 0
    await assets.mount('gen', { 'images/room.png': 'room at night' })
    await settle()
    expect(scene.snapshots).toEqual([base])
    const night = scene.src()
    expect(night).not.toBe(base)

    await assets.unmount('gen')
    await settle()
    expect(scene.src()).not.toBe(night)
    await scene.destroy()
  })

  it('loads an image that was missing until its package arrived, and drops it afterwards', async () => {
    const assets = await createAssets({})
    const scene = await mountBackground(assets.quaAssets, { mode: 'image', assetName: 'late.png' })
    expect(scene.src()).toBeNull()
    await assets.mount('gen', { 'images/late.png': 'late' })
    await settle()
    expect(scene.src()).toMatch(/^blob:/)
    await assets.unmount('gen')
    await settle()
    expect(scene.src()).toBeNull()
    await scene.destroy()
  })
})

describe('change delivery', () => {
  it('handles a change once when the engine forwards it through the pipeline', async () => {
    const { quaAssets } = await createAssets({ 'images/room.png': 'room' })
    const pipeline = new Pipeline()
    quaAssets.on('asset:changed', change => void emitLogicToRender(pipeline, LogicToRenderEvents.ASSET_CHANGED, change))
    const controller = createQuaWebRendererController({ pipeline, assets: quaAssets })
    await controller.start()
    const revision = controller.getSnapshot().assetRevision
    quaAssets.setLocale('en-us')
    await settle()
    expect(controller.getSnapshot().assetRevision).toBe(revision + 1)

    // A renderer whose logic runs elsewhere only hears about changes this way.
    await emitLogicToRender(pipeline, LogicToRenderEvents.ASSET_CHANGED, { type: 'changed', assetId: 'locale:ja-jp', timestamp: 0 })
    expect(controller.getSnapshot().assetRevision).toBe(revision + 2)
    await controller.destroy()
  })

  it('discards bytes read before a change that affects them', async () => {
    const files: Record<string, string> = { 'room.png': 'old' }
    let release!: () => void
    let held: Promise<void> | undefined = new Promise((resolve) => {
      release = resolve
    })
    const listeners = new Set<(change: unknown) => void>()
    const assets = {
      on: (_event: string, listener: (change: unknown) => void) => listeners.add(listener),
      off: (_event: string, listener: (change: unknown) => void) => listeners.delete(listener),
      async getAsset(_type: string, name: string) {
        const content = files[name]!
        const wait = held
        held = undefined
        await wait
        return { data: new TextEncoder().encode(content), hash: content }
      },
    } as unknown as QuaAssets
    const controller = createQuaWebRendererController({ pipeline: new Pipeline(), assets, autoReady: false })
    await controller.start()
    const handle = () => new WebAssetUrlHandle({ getAssets: () => assets, getType: () => 'images', getName: () => 'room.png' })
    const first = handle()
    const second = handle()
    const loading = first.load()
    files['room.png'] = 'new'
    for (const listener of listeners)
      listener({ type: 'changed', assetId: 'bundle:base@2', assets: [{ type: 'images', name: 'room.png' }], timestamp: 0 })
    release()
    await loading
    await second.load()
    expect(second.getState().url).toBeDefined()
    expect(second.getState().url).not.toBe(first.getState().url)
    await first.load()
    expect(first.getState().url).toBe(second.getState().url)
    first.dispose()
    second.dispose()
    await controller.destroy()
    expect(listeners.size).toBe(0)
  })
})

describe('visuals built from several files', () => {
  const manifest = JSON.stringify({
    version: 1,
    family: 'alice',
    base: { asset: 'base.png' },
    expressions: { happy: { layers: [{ asset: 'happy.png', fallback: 'neutral.png' }] } },
  })
  const alice = { id: 'alice', name: 'Alice', visible: true, sprite: 'alice/base.png', expression: 'happy' }

  it('keeps sprite expression layers through repeated renders', async () => {
    const assets = await createAssets({
      'characters/alice/sprite.manifest.json': manifest,
      'characters/alice/base.png': 'base',
      'characters/alice/happy.png': 'happy',
    })
    const scene = await mountView(assets.quaAssets, { characters: [alice] as any }, createVisualNovelWebRendererPlugins())
    const layers = () => [...scene.container.querySelectorAll('.qua-sprite-layer')].map(layer => Boolean(layer.getAttribute('src')))
    expect(layers()).toEqual([true, true])
    const read = vi.spyOn(assets.quaAssets, 'getAsset')
    const parse = vi.spyOn(assets.quaAssets, 'getJSON')
    for (let index = 0; index < 3; index++) {
      scene.renderer.controller.refresh()
      expect(layers()).toEqual([true, true])
      await settle()
    }
    expect(read).not.toHaveBeenCalled()
    expect(parse).not.toHaveBeenCalled()
    await scene.destroy()
  })

  it('uses a sprite layer fallback, also on the first paint of later renders', async () => {
    const assets = await createAssets({
      'characters/alice/sprite.manifest.json': manifest,
      'characters/alice/base.png': 'base',
      'characters/alice/neutral.png': 'neutral',
    })
    const scene = await mountView(assets.quaAssets, { characters: [alice] as any }, createVisualNovelWebRendererPlugins())
    const expression = () => scene.container.querySelector('.qua-sprite-layer--expression')?.getAttribute('src')
    const neutral = expression()
    expect(neutral).toMatch(/^blob:/)
    scene.renderer.controller.refresh()
    expect(expression()).toBe(neutral)

    await assets.mount('gen', { 'characters/alice/happy.png': 'happy' })
    await settle()
    expect(expression()).toMatch(/^blob:/)
    expect(expression()).not.toBe(neutral)
    await scene.destroy()
  })

  it('binds a dialogue avatar once while an animation updates the box', async () => {
    const assets = await createAssets({ 'images/face.png': 'face' })
    const scene = await mountView(assets.quaAssets, {
      dialogue: { ...emptyView().dialogue, visible: true, text: 'Hello', avatar: { name: 'face.png' } } as any,
      animations: [{ id: 'pan', state: 'running', startedAt: Date.now(), duration: 60_000, playbackRate: 1, resolvedTracks: [] }] as any,
    }, createVisualNovelWebRendererPlugins())
    const avatar = scene.container.querySelector('.qua-dialogue-avatar')
    const src = avatar?.getAttribute('src')
    expect(src).toMatch(/^blob:/)
    await new Promise(resolve => setTimeout(resolve, 60))
    expect(scene.container.querySelectorAll('.qua-dialogue-avatar')).toHaveLength(1)
    expect(scene.container.querySelector('.qua-dialogue-avatar')).toBe(avatar)
    expect(avatar?.getAttribute('src')).toBe(src)
    expect(getWebAssetMemoryEntries(assets.quaAssets).map(entry => entry.refs)).toEqual([1])
    await scene.destroy()
  })

  it('reports a broken Live2D model once and replaces a mounted one only when its files change', async () => {
    const model = (moc: string) => ({
      'characters/hero/hero.model3.json': JSON.stringify({ Version: 3, FileReferences: { Moc: 'hero.moc3', Textures: ['hero.png'] } }),
      'characters/hero/hero.moc3': moc,
      'characters/hero/hero.png': 'texture',
    })
    const assets = await createAssets({})
    const errors = vi.fn()
    const mounted: string[] = []
    const dispose = vi.fn()
    const plugin = createLive2DWebRendererPlugin({
      driver: { name: 'fake', mount: ({ bundle }: any) => {
        mounted.push(new TextDecoder().decode(bundle.mocBytes))
        return { dispose } as any
      } },
    })
    const live2d = { revision: 1, instances: { hero: { id: 'hero', model: 'hero/hero.model3.json', visible: true, plane: 'stage' } }, characters: {} } satisfies Live2DViewProjection
    const scene = await mountView(assets.quaAssets, { plugins: { [LIVE2D_PLUGIN_ID]: live2d } }, [plugin], (pipeline) => {
      onLive2DRenderToLogic(pipeline, Live2DRenderToLogicEvents.ERROR, errors)
    })
    for (let index = 0; index < 5; index++) {
      scene.renderer.controller.refresh()
      await settle()
    }
    expect(errors).toHaveBeenCalledTimes(1)

    await assets.mount('gen', model('v1'))
    await settle()
    expect(mounted).toEqual(['v1'])

    assets.quaAssets.setLocale('en-us')
    await assets.mount('other', { 'images/other.png': 'other' })
    await settle()
    expect(mounted).toEqual(['v1'])

    await assets.mount('gen', model('v2'), 2)
    await settle()
    expect(mounted).toEqual(['v1', 'v2'])
    expect(dispose).toHaveBeenCalledTimes(1)
    await scene.destroy()
  })
})

describe('fonts and typewriter sounds', () => {
  it('replaces a loaded font face when its file changes', async () => {
    const added: string[] = []
    const removed: string[] = []
    class FakeFontFace {
      readonly content: string
      constructor(_family: string, source: ArrayBuffer) { this.content = new TextDecoder().decode(source) }
      async load() { return this }
    }
    vi.stubGlobal('FontFace', FakeFontFace)
    const fontDocument = { fonts: { add: (face: FakeFontFace) => added.push(face.content), delete: (face: FakeFontFace) => removed.push(face.content) } } as unknown as Document
    const assets = await createAssets({ 'fonts/main.woff2': 'v1' })
    const registry = new WebFontFaceRegistry({
      getAssets: () => assets.quaAssets,
      getProjection: () => ({ revision: 1, faces: [{ family: 'Main', assetName: 'main.woff2' }] }),
      document: fontDocument,
    })
    await registry.sync()
    await settle()
    assets.quaAssets.setLocale('en-us')
    await settle()
    expect(added).toEqual(['v1'])
    await assets.mount('gen', { 'fonts/main.woff2': 'v2' })
    await settle()
    expect(added).toEqual(['v1', 'v2'])
    expect(removed).toEqual(['v1'])
    expect(registry.getRecords().map(record => record.state)).toEqual(['loaded'])
    await registry.destroy()
    vi.unstubAllGlobals()
  })

  it('loads a typewriter sound that arrives late and follows its upgrades', async () => {
    const played: string[] = []
    vi.stubGlobal('AudioContext', class {
      state = 'running'
      currentTime = 0
      destination = {}
      async decodeAudioData(bytes: ArrayBuffer) { return new TextDecoder().decode(bytes) }
      createGain() { return { gain: { setValueAtTime() {} }, connect() {}, disconnect() {} } }
      createBufferSource() {
        return { buffer: '', playbackRate: { setValueAtTime() {} }, connect() {}, disconnect() {}, start(this: { buffer: string }) {
          played.push(this.buffer)
        } }
      }

      async close() {}
    })
    const assets = await createAssets({})
    let now = 1_000
    const runtime = new DialogueTypewriterRuntime({ getAssets: () => assets.quaAssets, now: () => now })
    const type = async (ms: number) => {
      now += ms
      runtime.project({ visible: true, revision: 1, text: 'A long enough line of text', typewriter: { enabled: true, charactersPerSecond: 10, sound: { assetKey: 'click.ogg', intervalMs: 0 } } } as any)
      await settle()
    }
    await type(0)
    await type(200)
    expect(played).toEqual([])
    await assets.mount('gen', { 'audio/click.ogg': 'v1' })
    await type(200)
    await type(200)
    expect(played.at(-1)).toBe('v1')
    await assets.mount('gen', { 'audio/click.ogg': 'v2' }, 2)
    await type(200)
    await type(200)
    expect(played.at(-1)).toBe('v2')
    runtime.destroy()
    vi.unstubAllGlobals()
  })
})

async function mountView(
  assets: QuaAssets,
  patch: Partial<QuaViewProjection>,
  plugins: readonly QuaWebDomRendererPlugin[],
  observe?: (pipeline: Pipeline) => void,
) {
  const container = document.createElement('div')
  document.body.append(container)
  const pipeline = new Pipeline()
  observe?.(pipeline)
  const renderer = createQuaWebDomRenderer({ container, pipeline, assets, initialView: { ...emptyView(), ...patch }, plugins, autoReady: false })
  await renderer.mount()
  await settle()
  return { container, renderer, destroy: () => renderer.unmount() }
}

async function mountBackground(assets: QuaAssets, background: Record<string, unknown>) {
  const { container, renderer, destroy } = await mountView(assets, { background: background as any }, [createBackgroundWebRendererPlugin()])
  const src = () => container.querySelector('.qua-background')?.getAttribute('src') ?? null
  const snapshots: Array<string | null> = []
  renderer.controller.subscribe(() => snapshots.push(src()))
  return { src, snapshots, destroy }
}

async function createAssets(base: Record<string, string>) {
  const packages = new Map<string, Uint8Array>()
  const quaAssets = new Assets({
    endpoint: 'https://cdn.test',
    adapter: {
      name: 'asset-refresh-test',
      storage: new MemoryAssetStorage(),
      crypto: { sha256: async (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex') },
      fetcher: { fetchBytes: async (url: string) => packages.get(url.split('/').pop()!)! },
    } as any,
  })
  await quaAssets.initialize()
  packages.set('base.qpk', createQpk('base', base, false))
  await quaAssets.loadBundle('base.qpk')
  return {
    quaAssets,
    async mount(id: string, files: Record<string, string>, version = 1) {
      await quaAssets.loadDynamicBundleFromBytes(createQpk(id, files, true, version), `${id}.qpk`)
    },
    unmount: (id: string) => quaAssets.unloadDynamicBundle(id),
  }
}

async function settle() {
  for (let index = 0; index < 5; index++)
    await new Promise(resolve => setTimeout(resolve, 0))
}

function createQpk(id: string, files: Record<string, string>, runtime: boolean, version = 1): Uint8Array {
  const encoder = new TextEncoder()
  const assets: Record<string, Record<string, unknown>> = {}
  const chunks = Object.entries(files).map(([path, content]) => {
    const [type, ...rest] = path.split('/')
    const name = rest.join('/')
    ;(assets[type!] ||= {})[name] = {
      name,
      path,
      relativePath: path,
      type,
      size: content.length,
      hash: createHash('sha256').update(content).digest('hex'),
      locales: ['default'],
      version: 1,
    }
    const entry = encoder.encode(`....assets/${path}....${content}`)
    const view = new DataView(entry.buffer)
    view.setUint32(0, path.length + 7, true)
    view.setUint32(4 + path.length + 7, content.length, true)
    return entry
  })
  const manifest = encoder.encode(JSON.stringify({
    name: id,
    version: '1.0.0',
    bundleVersion: version,
    bundler: 'test',
    created: new Date(0).toISOString(),
    format: 'qpk',
    locales: ['default'],
    defaultLocale: 'default',
    assets,
    ...(runtime
      ? { runtimePackage: { id, version: '1.0.0', priority: 10, scripts: [], plugins: [], storyGraphDeltas: [], storeMigrations: [] } }
      : {}),
  }))
  const dataSize = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0)
  const bytes = new Uint8Array(32 + dataSize + manifest.byteLength)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, 0x51504B00, false)
  view.setUint32(4, 1, true)
  view.setUint32(12, 32, true)
  view.setUint32(16, 32 + dataSize, true)
  view.setUint32(24, manifest.byteLength, true)
  let offset = 32
  for (const chunk of [...chunks, manifest]) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}
