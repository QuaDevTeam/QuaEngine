import type { AssetChange, AssetType, QuaAssets } from '@quajs/assets'
import type { ActiveAnimationProjection, QuaViewProjection } from '@quajs/render-core'
import { createFakeCocosHost } from '@quajs/cocos-host/testing'
import { Pipeline } from '@quajs/pipeline'
import { LIVE2D_PLUGIN_ID } from '@quajs/plugin-live2d/contracts'
import { SPINE_PLUGIN_ID } from '@quajs/plugin-spine/contracts'
import { createQuaAudioPointer } from '@quajs/quaaudio/header'
import { collectTrackValues, LogicToRenderEvents, RenderToLogicEvents } from '@quajs/render-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { QuaSceneRendererController } from '../src'
import { emptySceneView } from '../src/defaults'
import { createAudioSceneRendererPlugin } from '../src/plugins/audio'
import { createBackgroundSceneRendererPlugin } from '../src/plugins/background'
import { createCharacterSceneRendererPlugin } from '../src/plugins/character'
import { createChoicesSceneRendererPlugin } from '../src/plugins/choices'
import { createDialogueSceneRendererPlugin } from '../src/plugins/dialogue'
import { createEmbedSceneRendererPlugin } from '../src/plugins/embed'
import { createLive2DSceneRendererPlugin } from '../src/plugins/live2d'
import { createSpineSceneRendererPlugin } from '../src/plugins/spine'
import { createUiSceneRendererPlugin } from '../src/plugins/ui'

type Plugin = ReturnType<typeof createAudioSceneRendererPlugin>
type Host = ReturnType<typeof createFakeCocosHost>

interface FakeFile { content: string | Uint8Array, hash?: string, bundleVersionKey?: string }

const renderers: QuaSceneRendererController[] = []

afterEach(async () => {
  while (renderers.length > 0)
    await renderers.pop()?.destroy()
})

/** Files are keyed by name, or by `package/name` for one package only. */
function createAssets(initial: Record<string, string | FakeFile> = {}) {
  const files = new Map(Object.entries(initial))
  const listeners = new Set<(change: AssetChange) => void>()
  const reads: string[] = []
  const load = async (type: AssetType, name: string, options?: { targetPackageId?: string }) => {
    reads.push(name)
    const key = options?.targetPackageId ? `${options.targetPackageId}/${name}` : name
    const file = files.get(key)
    if (file === undefined)
      throw Object.assign(new Error(`Asset not found: ${key}`), { code: 'ASSET_NOT_FOUND' })
    const { content, hash, bundleVersionKey } = typeof file === 'string' ? { content: file } as FakeFile : file
    const data = typeof content === 'string' ? new TextEncoder().encode(content) : content
    return { id: `${options?.targetPackageId ?? 'base'}:${type}:${name}`, type, name, path: name, bundleName: 'base', locale: 'default', data, hash, bundleVersionKey, size: 1, version: 1, mtime: 1, fromCache: false }
  }
  const assets = {
    getAsset: load,
    getJSON: async (type: AssetType, name: string, options?: { targetPackageId?: string }) => JSON.parse(new TextDecoder().decode((await load(type, name, options)).data)),
    on: (_event: string, listener: (change: AssetChange) => void) => listeners.add(listener),
    off: (_event: string, listener: (change: AssetChange) => void) => listeners.delete(listener),
  } as unknown as QuaAssets
  const announce = (change: Partial<AssetChange>) => {
    const event = { type: 'changed', assetId: 'bundle:test', timestamp: 1, ...change } as AssetChange
    for (const listener of listeners)
      listener(event)
    return event
  }
  return {
    assets,
    files,
    reads,
    announce,
    /** A bundle that only brings files nothing on screen uses. */
    announceUnrelated: () => announce({ type: 'added', assets: [{ type: 'images', name: 'elsewhere.png' }] }),
  }
}

async function start(view: QuaViewProjection, plugins: Plugin[], assets: QuaAssets, prepare?: (host: Host) => void) {
  const host = createFakeCocosHost()
  prepare?.(host)
  const pipeline = new Pipeline()
  const errors: string[] = []
  pipeline.on(RenderToLogicEvents.RENDER_ERROR, (context: { event: { payload: unknown } }) => {
    errors.push(JSON.stringify(context.event.payload))
  })
  const created: string[] = []
  const createResource = host.assets.createResource
  host.assets.createResource = async (...args) => {
    created.push(args[2]?.source || '')
    return createResource(...args)
  }
  const renderer = new QuaSceneRendererController({ host, pipeline, assets, initialView: view, plugins })
  renderers.push(renderer)
  await renderer.start()
  const nodes = (kind: string) => [...host.nodesById.values()].filter(node => node.kind === kind)
  const node = (kind: string) => nodes(kind)[0]
  return { host, pipeline, renderer, errors, created, nodes, node }
}

function animation(target: string, property: string, from: number, to: number, duration = 160): ActiveAnimationProjection {
  return {
    id: `move:${target}`,
    state: 'running',
    startedAt: Date.now(),
    duration,
    playbackRate: 1,
    resolvedTracks: [{ target, property, keyframes: [{ at: 0, value: from }, { at: duration, value: to }] }],
  } as unknown as ActiveAnimationProjection
}

function text(node: { sprite?: { native?: unknown } } | undefined): string | undefined {
  return node?.sprite && new TextDecoder().decode(node.sprite.native as Uint8Array)
}

/** Records on every tick whether something is missing from the screen. */
function watch(isShown: () => boolean) {
  let missing = 0
  const timer = setInterval(() => {
    if (!isShown())
      missing += 1
  }, 2)
  return () => {
    clearInterval(timer)
    return missing
  }
}

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/** Decoding takes a few frames, so whatever is taken down too early leaves a visible gap. */
function slowDecoding(host: Host) {
  const create = host.assets.createResource
  host.assets.createResource = async (...args) => {
    await wait(20)
    return create(...args)
  }
}

const alice = { id: 'alice', name: 'Alice', visible: true, sprite: 'alice/base.png', expression: 'smile' }
const aliceFiles = {
  'alice/sprite.manifest.json': JSON.stringify({
    version: 1,
    family: 'alice',
    base: { asset: 'alice/base.png' },
    expressions: { smile: { layers: [{ asset: 'alice/smile.png' }] }, cry: { layers: [{ asset: 'alice/cry.png' }] } },
  }),
  'alice/base.png': 'base',
  'alice/smile.png': 'smile',
  'alice/cry.png': 'cry',
}
const modelFiles = {
  'hero.model3.json': JSON.stringify({ Version: 3, FileReferences: { Moc: 'hero.moc3', Textures: ['hero.png'] } }),
  'hero.moc3': 'moc',
  'hero.png': 'texture',
  'pet.json': JSON.stringify({ skeleton: { spine: '4.1' }, animations: {} }),
  'pet.atlas': 'pet.png\nsize: 32,32\nformat: RGBA8888\nfilter: Linear,Linear\nrepeat: none\n',
  'pet.png': 'page',
}

describe('characters', () => {
  it('keeps a character on screen while it and the camera move', async () => {
    const { assets, reads } = createAssets(aliceFiles)
    const view = { ...emptySceneView(), characters: [alice] }
    const { host, renderer, created, nodes, node } = await start(view, [createCharacterSceneRendererPlugin()], assets)
    await vi.waitFor(() => expect(nodes('character-sprite-layer')).toHaveLength(2))
    const drawn = [node('character'), ...nodes('character-sprite-layer')]
    const before = { reads: reads.length, created: [...created] }
    const missing = watch(() => nodes('character-sprite-layer').filter(part => part.sprite).length === 2)

    renderer.setView({ ...view, animations: [animation('character:alice', 'position.x', 0, 400), animation('camera:main', 'x', 0, 80)] })
    await vi.waitFor(() => expect(node('character')?.transform.x).toBe(400))
    expect(missing()).toBe(0)
    expect([node('character'), ...nodes('character-sprite-layer')]).toEqual(drawn)
    expect(node('character')).toBe(drawn[0])
    expect(created).toEqual(before.created)
    expect(reads).toHaveLength(before.reads)
    expect(host.resourceReleaseCounts.size).toBe(0)
  })

  it('applies the opacity of a sprite layer once', async () => {
    const { assets } = createAssets({
      ...aliceFiles,
      'alice/sprite.manifest.json': JSON.stringify({
        version: 1,
        family: 'alice',
        base: { asset: 'alice/base.png' },
        expressions: { smile: { layers: [{ asset: 'alice/smile.png', opacity: 0.5 }] } },
      }),
    })
    const { nodes } = await start({ ...emptySceneView(), characters: [alice] }, [createCharacterSceneRendererPlugin()], assets)
    await vi.waitFor(() => expect(nodes('character-sprite-layer')).toHaveLength(2))
    const layer = nodes('character-sprite-layer').find(part => part.transform.opacity === 0.5)
    expect(layer).toBeDefined()
    expect(layer?.spriteOptions?.opacity).toBeUndefined()
  })

  it('animates one sprite layer without loading the character again', async () => {
    const { assets, reads } = createAssets(aliceFiles)
    const view = { ...emptySceneView(), characters: [alice] }
    const { renderer, nodes } = await start(view, [createCharacterSceneRendererPlugin()], assets)
    await vi.waitFor(() => expect(nodes('character-sprite-layer')).toHaveLength(2))
    const face = nodes('character-sprite-layer')[1]!
    const before = reads.length

    renderer.setView({ ...view, animations: [animation('spriteLayer:alice:expression', 'opacity', 1, 0.25)] })
    await vi.waitFor(() => expect(face.transform.opacity).toBe(0.25))
    expect(nodes('character-sprite-layer')[1]).toBe(face)
    expect(reads).toHaveLength(before)
  })

  it('shows the old expression until the new one is loaded', async () => {
    const { assets } = createAssets(aliceFiles)
    const view = { ...emptySceneView(), characters: [alice] }
    const { host, renderer, created, nodes } = await start(view, [createCharacterSceneRendererPlugin()], assets, slowDecoding)
    await vi.waitFor(() => expect(nodes('character-sprite-layer').map(text)).toEqual(['base', 'smile']))
    const missing = watch(() => ['base,smile', 'base,cry'].includes(nodes('character-sprite-layer').map(text).join()))

    renderer.setView({ ...view, characters: [{ ...alice, expression: 'cry', position: { x: 90 } }] })
    await vi.waitFor(() => expect(nodes('character-sprite-layer').map(text)).toEqual(['base', 'cry']))
    expect(missing()).toBe(0)
    expect(created).toEqual(['alice/base.png', 'alice/smile.png', 'alice/cry.png'])
    expect([...host.resourcesById.values()].map(resource => resource.source).sort()).toEqual(['alice/base.png', 'alice/cry.png'])
  })

  it('returns to defaults that a later view leaves out', async () => {
    const { assets } = createAssets(aliceFiles)
    const view = { ...emptySceneView(), characters: [{ ...alice, position: { x: 90, y: 40, scale: 2, rotation: 5 }, layer: 3 }] }
    const { renderer, node } = await start(view, [createCharacterSceneRendererPlugin({ transitions: false })], assets)
    await vi.waitFor(() => expect(node('character')?.transform).toMatchObject({ x: 90, scaleX: 2, rotation: 5, zIndex: 3 }))
    renderer.setView({ ...view, characters: [alice] })
    await vi.waitFor(() => expect(node('character')?.transform).toMatchObject({ x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, zIndex: 0 }))
  })

  it('removes a character who leaves, and keeps the drawing order of the rest', async () => {
    const { assets } = createAssets({ 'a.png': 'a', 'b.png': 'b', 'c.png': 'c' })
    const person = (id: string) => ({ id, name: id, visible: true, sprite: `${id}.png` })
    const view = { ...emptySceneView(), characters: [person('a'), person('b')] }
    const { host, renderer, node } = await start(view, [createCharacterSceneRendererPlugin({ transitions: false })], assets)
    const order = () => host.nodes.getNodeChildren!(node('character-layer')!).map(child => (child as { name?: string }).name)
    await vi.waitFor(() => expect(host.resourcesById.size).toBe(2))
    const b = host.nodes.getNodeChildren!(node('character-layer')!)[1]

    renderer.setView({ ...view, characters: [person('c'), person('b')] })
    await vi.waitFor(() => expect(order()).toEqual(['c', 'b']))
    expect(host.nodes.getNodeChildren!(node('character-layer')!)[1]).toBe(b)
    expect([...host.resourcesById.values()].map(resource => resource.source).sort()).toEqual(['b.png', 'c.png'])
  })

  it('updates Live2D, Spine and embed characters instead of mounting them again', async () => {
    const { assets, announce, announceUnrelated, files } = createAssets(modelFiles)
    const characters = [
      { id: 'hero', name: 'Hero', visible: true, metadata: { live2d: 'hero.model3.json' } },
      { id: 'pet', name: 'Pet', visible: true, metadata: { spine: 'pet.json' } },
      { id: 'clock', name: 'Clock', visible: true, metadata: { embed: { type: 'clock' } } },
    ]
    const view = { ...emptySceneView(), characters }
    const mounts: string[] = []
    const { host, renderer } = await start(view, [createLive2DSceneRendererPlugin(), createSpineSceneRendererPlugin(), createEmbedSceneRendererPlugin(), createCharacterSceneRendererPlugin()], assets, (host) => {
      const { mountModel } = host.live2d!
      host.live2d!.mountModel = (...args) => {
        mounts.push('hero')
        return mountModel(...args)
      }
      const { mountSkeleton } = host.spine!
      host.spine!.mountSkeleton = (...args) => {
        mounts.push('pet')
        return mountSkeleton(...args)
      }
      const { mountEmbed } = host.embed!
      host.embed!.mountEmbed = (...args) => {
        mounts.push('clock')
        return mountEmbed(...args)
      }
    })
    await vi.waitFor(() => expect([...mounts].sort()).toEqual(['clock', 'hero', 'pet']))

    renderer.setView({ ...view, animations: [animation('camera:main', 'x', 0, 80), animation('character:hero', 'position.x', 0, 80)] })
    await wait(100)
    const smiling = { ...view, characters: characters.map(character => ({ ...character, expression: 'smile' })), plugins: { [LIVE2D_PLUGIN_ID]: { revision: 2, instances: {}, characters: { hero: { model: 'hero.model3.json', expression: 'smile' } } }, [SPINE_PLUGIN_ID]: { revision: 2, instances: {}, characters: {} } } }
    renderer.setView(smiling)
    await vi.waitFor(() => expect(host.live2dModelsById.get('character:hero')?.options.expression).toBe('smile'))
    announceUnrelated()
    await wait(20)
    expect([...mounts].sort()).toEqual(['clock', 'hero', 'pet'])

    files.set('hero.png', 'new texture')
    announce({ assets: [{ type: 'characters', name: 'hero.png' }] })
    await vi.waitFor(() => expect(mounts.filter(id => id === 'hero')).toHaveLength(2))
    expect(new TextDecoder().decode(host.live2dModelsById.get('character:hero')!.options.textures[0]!.bytes)).toBe('new texture')
    expect(mounts.filter(id => id !== 'hero').sort()).toEqual(['clock', 'pet'])
  })

  it('keeps the old look until another kind of visual is ready, and puts the model away afterwards', async () => {
    const { assets } = createAssets({ ...modelFiles, 'hero-still.png': 'still' })
    const person = { id: 'hero', name: 'Hero', visible: true }
    const drawn = { ...emptySceneView(), characters: [{ ...person, sprite: 'hero-still.png' }] }
    const modelled = { ...emptySceneView(), characters: [{ ...person, metadata: { live2d: 'hero.model3.json' } }] }
    const { host, renderer, nodes, node } = await start(drawn, [createLive2DSceneRendererPlugin(), createCharacterSceneRendererPlugin()], assets, (host) => {
      const { mountModel } = host.live2d!
      host.live2d!.mountModel = async (...args) => {
        await wait(20)
        return mountModel(...args)
      }
      slowDecoding(host)
    })
    await vi.waitFor(() => expect(text(node('character'))).toBe('still'))
    const model = () => host.live2dModelsById.get('character:hero')
    const missing = watch(() => nodes('character').some(item => item.sprite) || model()?.disposed === false)
    renderer.setView(modelled)
    await vi.waitFor(() => expect(model()).toBeDefined())
    await vi.waitFor(() => expect(nodes('character')).toHaveLength(1))
    expect(host.resourcesById.size).toBe(0)
    const mounted = model()!
    renderer.setView(drawn)
    await vi.waitFor(() => expect(text(node('character'))).toBe('still'))
    await vi.waitFor(() => expect(mounted.disposed).toBe(true))
    expect(nodes('character')).toHaveLength(1)
    expect(missing()).toBe(0)
  })

  it('keeps a model whose files turn out to be the same', async () => {
    const hashed = Object.fromEntries(Object.entries(modelFiles).map(([name, content]) => [name, { content, hash: `hash:${content}` }]))
    const { assets, announce, reads } = createAssets(hashed)
    const view = { ...emptySceneView(), characters: [{ id: 'hero', name: 'Hero', visible: true, metadata: { live2d: 'hero.model3.json' } }] }
    const { host } = await start(view, [createLive2DSceneRendererPlugin(), createCharacterSceneRendererPlugin()], assets)
    await vi.waitFor(() => expect(host.live2dModelsById.has('character:hero')).toBe(true))
    const model = host.live2dModelsById.get('character:hero')
    const before = reads.length
    announce({ assetId: 'locale:ja' })
    await vi.waitFor(() => expect(reads.length).toBeGreaterThan(before))
    await wait(20)
    expect(host.live2dModelsById.get('character:hero')).toBe(model)
    expect(model?.disposed).toBe(false)
  })
})

describe('asset changes', () => {
  const room = { ...emptySceneView(), background: { mode: 'image', assetName: 'room.png' } } as QuaViewProjection

  it('leaves the picture alone when a change does not concern it', async () => {
    const { assets, reads, announceUnrelated } = createAssets({ 'room.png': 'room' })
    const { host, node, created } = await start(room, [createBackgroundSceneRendererPlugin()], assets)
    await vi.waitFor(() => expect(text(node('background'))).toBe('room'))
    const picture = node('background')
    const setSprite = vi.spyOn(host.nodes, 'setNodeSprite')
    const missing = watch(() => Boolean(node('background')?.sprite))
    announceUnrelated()
    await wait(30)
    expect(missing()).toBe(0)
    expect(node('background')).toBe(picture)
    expect(setSprite).not.toHaveBeenCalled()
    expect(reads.filter(name => name === 'room.png')).toHaveLength(1)
    expect(created).toEqual(['room.png'])
  })

  it('handles a change once when the assets and the engine both announce it', async () => {
    const { assets, announceUnrelated } = createAssets({ 'room.png': 'room' })
    const { pipeline, renderer } = await start(room, [createBackgroundSceneRendererPlugin()], assets)
    const before = renderer.getSnapshot().assetRevision
    await pipeline.emit(LogicToRenderEvents.ASSET_CHANGED, announceUnrelated())
    expect(renderer.getSnapshot().assetRevision).toBe(before + 1)
    await pipeline.emit(LogicToRenderEvents.ASSET_CHANGED, announceUnrelated())
    expect(renderer.getSnapshot().assetRevision).toBe(before + 2)
  })

  it.each([
    ['an upgrade under the same id', { assets: [{ type: 'images', name: 'room.png' }] }],
    ['a locale switch', { assetId: 'locale:ja' }],
  ] as Array<[string, Partial<AssetChange>]>)('replaces the picture after %s without a gap', async (_name, change) => {
    const { assets, files, announce } = createAssets({ 'room.png': 'room' })
    const { host, node } = await start(room, [createBackgroundSceneRendererPlugin()], assets, slowDecoding)
    await vi.waitFor(() => expect(text(node('background'))).toBe('room'))
    const missing = watch(() => Boolean(node('background')?.sprite))
    files.set('room.png', 'new room')
    announce(change)
    await vi.waitFor(() => expect(text(node('background'))).toBe('new room'))
    expect(missing()).toBe(0)
    expect(host.resourcesById.size).toBe(1)
  })

  it('shows art from a package mounted later, and the base art again without it', async () => {
    const { assets, files, announce } = createAssets({ 'room.png': 'room' })
    const view = { ...room, background: { mode: 'image', assetName: 'room.png', metadata: { contentPackageId: 'pack' } } } as QuaViewProjection
    const { node } = await start(view, [createBackgroundSceneRendererPlugin()], assets)
    await vi.waitFor(() => expect(text(node('background'))).toBe('room'))
    files.set('pack/room.png', 'pack room')
    announce({ type: 'added', assets: [{ type: 'images', name: 'room.png' }] })
    await vi.waitFor(() => expect(text(node('background'))).toBe('pack room'))
    files.delete('pack/room.png')
    announce({ type: 'removed', assets: [{ type: 'images', name: 'room.png' }] })
    await vi.waitFor(() => expect(text(node('background'))).toBe('room'))
  })

  it('keeps the previous background until the next one is loaded, then draws layers in order', async () => {
    const { assets } = createAssets({ 'room.png': 'room', 'sky.png': 'sky', 'fog.png': 'fog' })
    const { host, renderer, node, nodes } = await start(room, [createBackgroundSceneRendererPlugin()], assets, slowDecoding)
    await vi.waitFor(() => expect(text(node('background'))).toBe('room'))
    const missing = watch(() => [...nodes('background'), ...nodes('background-layer-item')].some(item => item.sprite))
    const layers = (...names: string[]) => ({ ...room, background: { mode: 'layered', layers: names.map(id => ({ id, assetName: `${id}.png` })) } }) as QuaViewProjection
    const order = () => host.nodes.getNodeChildren!(node('background-layer')!).map(child => (child as { name?: string }).name)
    renderer.setView(layers('sky'))
    await vi.waitFor(() => expect(order()).toEqual(['sky']))
    renderer.setView(layers('fog', 'sky'))
    await vi.waitFor(() => expect(order()).toEqual(['fog', 'sky']))
    expect(missing()).toBe(0)
    expect([...host.resourcesById.values()].map(resource => resource.source).sort()).toEqual(['fog.png', 'sky.png'])
  })

  it('keeps a video running through other changes, and starts it again for a new playback', async () => {
    const { assets, announceUnrelated } = createAssets({ 'intro.mp4': 'intro' })
    const video = (playbackId: string, x = 0) => ({ ...room, background: { mode: 'video', assetName: 'intro.mp4', x, video: { assetName: 'intro.mp4', playbackId } } }) as unknown as QuaViewProjection
    const { host, pipeline, renderer, node } = await start(video('first'), [createBackgroundSceneRendererPlugin()], assets)
    const results: unknown[] = []
    pipeline.on(RenderToLogicEvents.VIDEO_RESULT, (context: { event: { payload: unknown } }) => {
      results.push(context.event.payload)
    })
    await vi.waitFor(() => expect(text(node('video-background'))).toBe('intro'))
    const first = node('video-background')
    const setSprite = vi.spyOn(host.nodes, 'setNodeSprite')
    announceUnrelated()
    renderer.setView(video('first', 40))
    await vi.waitFor(() => expect(first?.transform.x).toBe(40))
    expect(setSprite).not.toHaveBeenCalled()
    renderer.setView(video('second', 40))
    await vi.waitFor(() => expect(node('video-background')?.spriteOptions?.video?.playbackId).toBe('second'))
    expect(node('video-background')).not.toBe(first)
    expect(results).toEqual([])
  })

  it('keeps music playing unless its own file changed', async () => {
    const { assets, files, announce, announceUnrelated } = createAssets({ 'theme.ogg': 'theme' })
    const view = emptySceneView()
    view.plugins.audio = { bgm: { id: 'theme', kind: 'bgm', assetKey: 'theme.ogg', state: 'playing' } }
    const { host } = await start(view, [createAudioSceneRendererPlugin()], assets)
    await vi.waitFor(() => expect(host.audioHandlesById.get('bgm:theme')?.playing).toBe(true))
    const music = host.audioHandlesById.get('bgm:theme')!
    const stop = vi.spyOn(music, 'stop')
    announceUnrelated()
    await wait(20)
    expect(host.audioHandlesById.get('bgm:theme')).toBe(music)
    expect(stop).not.toHaveBeenCalled()

    files.set('theme.ogg', 'new theme')
    announce({ assets: [{ type: 'audio', name: 'theme.ogg' }] })
    await vi.waitFor(() => expect(host.audioHandlesById.get('bgm:theme')).not.toBe(music))
    expect(stop).toHaveBeenCalled()
    await vi.waitFor(() => expect(host.audioHandlesById.get('bgm:theme')?.playing).toBe(true))
  })
})

describe('quaAudio banks', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('mounts the bank of an upgraded package instead of reusing the old one', async () => {
    const banks = new Map<string, string>()
    vi.stubGlobal('__quaHasQuaAudioBank', (key: string) => banks.has(key))
    vi.stubGlobal('__quaMountQuaAudioBank', (key: string, bytes: Uint8Array) => banks.set(key, new TextDecoder().decode(bytes)))
    const pointer = createQuaAudioPointer({ bankPath: 'data/solid.qaab', trackKey: 'theme', sampleRate: 48000, channels: 2, totalSamples: 48000 })
    const release = (version: string) => ({
      'theme.ogg': { content: pointer, hash: version, bundleVersionKey: `pack@${version}` },
      'solid.qaab': { content: `bank ${version}` },
    })
    const { assets, files, announce } = createAssets(release('1'))
    const view = emptySceneView()
    view.plugins.audio = { bgm: { id: 'theme', kind: 'bgm', assetKey: 'theme.ogg', state: 'playing' } }
    const { host } = await start(view, [createAudioSceneRendererPlugin()], assets)
    await vi.waitFor(() => expect(host.audioHandlesById.get('bgm:theme')?.playing).toBe(true))
    const music = host.audioHandlesById.get('bgm:theme')
    for (const [name, file] of Object.entries(release('2')))
      files.set(name, file)
    announce({ assets: [{ type: 'audio', name: 'theme.ogg' }, { type: 'data', name: 'solid.qaab' }] })
    await vi.waitFor(() => expect(host.audioHandlesById.get('bgm:theme')).not.toBe(music))
    expect([...banks.values()]).toEqual(['bank 1', 'bank 2'])
  })
})

describe('dialogue avatar', () => {
  const line = (avatar: string, text: string) => ({
    ...emptySceneView(),
    dialogue: { visible: true, characterName: avatar, avatar: { type: 'images', name: `${avatar}.png` }, text, typewriter: { enabled: true, durationMs: 200 } },
  }) as unknown as QuaViewProjection

  it('loads once while the text is typed', async () => {
    const { assets, reads } = createAssets({ 'alice.png': 'alice' })
    const { created, node } = await start(line('alice', 'A line long enough to take a while'), [createDialogueSceneRendererPlugin()], assets)
    await vi.waitFor(() => expect(text(node('dialogue-avatar'))).toBe('alice'))
    const avatar = node('dialogue-avatar')
    const missing = watch(() => Boolean(node('dialogue-avatar')?.sprite))
    await vi.waitFor(() => expect(node('dialogue-box')?.text).toContain('take a while'))
    expect(missing()).toBe(0)
    expect(node('dialogue-avatar')).toBe(avatar)
    expect(created).toEqual(['alice.png'])
    expect(reads).toEqual(['alice.png'])
  })

  it('never shows the previous speaker beside the next line, and reports a missing avatar once', async () => {
    const { assets } = createAssets({ 'alice.png': 'alice' })
    const { errors, host, renderer, node } = await start(line('alice', 'Hi'), [createDialogueSceneRendererPlugin()], assets)
    await vi.waitFor(() => expect(text(node('dialogue-avatar'))).toBe('alice'))
    renderer.setView(line('missing', 'A line long enough to take a while'))
    await vi.waitFor(() => expect(node('dialogue-box')?.text).toContain('missing'))
    expect(node('dialogue-avatar')?.sprite).toBeUndefined()
    await vi.waitFor(() => expect(node('dialogue-box')?.text).toContain('take a while'))
    expect(errors).toHaveLength(1)
    expect(host.resourcesById.size).toBe(0)
  })
})

describe('dialogue text', () => {
  it('moves the loaded avatar over when plain text turns into rich text', async () => {
    const { assets, reads } = createAssets({ 'alice.png': 'alice' })
    const view = emptySceneView()
    const say = (text: unknown) => ({ ...view, dialogue: { visible: true, avatar: { type: 'images', name: 'alice.png' }, text } }) as unknown as QuaViewProjection
    const { host, renderer, node, nodes } = await start(say('Hi'), [createDialogueSceneRendererPlugin()], assets)
    await vi.waitFor(() => expect(text(node('dialogue-avatar'))).toBe('alice'))
    renderer.setView(say({ kind: 'rich-text', blocks: [{ spans: [{ text: 'Hello' }] }] }))
    await vi.waitFor(() => expect(node('Span')?.text).toBe('Hello'))
    expect(nodes('dialogue-box')).toHaveLength(1)
    expect(node('dialogue-box')?.text).toBe('')
    expect(host.nodes.getNodeChildren!(node('dialogue-box')!)).toEqual([node('dialogue-avatar'), node('Span')])
    expect(reads).toEqual(['alice.png'])
  })
})

describe('voice', () => {
  it('plays again when an interrupted line returns during its fade-out', async () => {
    const { assets } = createAssets({ 'line.ogg': 'line' })
    const silent = emptySceneView()
    const speaking = { ...silent, plugins: { audio: { voices: [{ id: 'line', kind: 'voice', assetKey: 'line.ogg', state: 'playing', playAt: 1, fadeOutMs: 200 }] } } } as QuaViewProjection
    const { host, renderer } = await start(speaking, [createAudioSceneRendererPlugin()], assets)
    const voice = () => host.audioHandlesById.get('voice:line')
    await vi.waitFor(() => expect(voice()?.playing).toBe(true))
    await renderer.actions.advance('test')
    await vi.waitFor(() => expect(voice()?.playing).toBe(false))
    renderer.setView(silent)
    await wait(20)
    renderer.setView(speaking)
    await vi.waitFor(() => expect(voice()?.playing).toBe(true))
    await wait(250)
    expect(voice()).toMatchObject({ playing: true, volume: 1, disposed: false })
  })
})

describe('choices and panels', () => {
  const skin = {
    'ui/dark/ui-skin.manifest.json': JSON.stringify({
      version: 1,
      family: 'ui/dark',
      skins: { panel: { base: { asset: 'panel.png' } }, button: { base: { asset: 'button.png' } } },
    }),
    'ui/dark/panel.png': 'panel',
    'ui/dark/button.png': 'button',
  }
  const plugins = { ui: { themeId: 'dark', defaults: { panel: 'panel', button: 'button' } } }
  const choosing = () => ({ ...emptySceneView(), plugins, choices: [{ id: 'yes', text: 'Yes', enabled: true }, { id: 'no', text: 'No', enabled: true }] }) as unknown as QuaViewProjection
  const menu = (overlay: Record<string, unknown> = {}) => {
    const view = emptySceneView()
    return { ...view, plugins, ui: { ...view.ui, overlays: { menu: { visible: true, title: 'Menu', ...overlay } } } } as unknown as QuaViewProjection
  }

  it('keep the choices and their skins while they move', async () => {
    const { assets, reads } = createAssets(skin)
    const { host, renderer, created, node, nodes } = await start(choosing(), [createChoicesSceneRendererPlugin()], assets)
    await vi.waitFor(() => expect(nodes('choice').map(text)).toEqual(['button', 'button']))
    const top = nodes('choice')[1]!.transform.y!

    renderer.setView({ ...choosing(), animations: [animation('choice:no', 'y', 0, 50), animation('choices:panel', 'opacity', 0, 1)] })
    await vi.waitFor(() => expect(nodes('choice')[1]?.transform.y).toBeGreaterThan(top))
    const [first, second] = nodes('choice')
    const before = { reads: reads.length, created: created.length, nodes: host.nodesById.size }
    host.nodes.setNodeBoxStyle?.(second!, { backgroundColor: 'hovered' } as never)

    await vi.waitFor(() => expect(second!.transform.y).toBe(top + 50))
    expect(nodes('choice')[0]).toBe(first)
    expect(nodes('choice')[1]).toBe(second)
    expect({ reads: reads.length, created: created.length, nodes: host.nodesById.size }).toEqual(before)
    expect(node('choice-layer')?.transform).toMatchObject({ opacity: 1, zIndex: 60 })
    expect(node('choice-layer')?.metadata.panel).toBeDefined()
  })

  it('keep a panel, its content and its surface while they move', async () => {
    const { assets } = createAssets(skin)
    const surface = vi.fn(({ context, parentNode }) => void context.host.nodes.createNode('surface', { parent: parentNode }))
    const view = menu()
    const overlays = { ...view.ui.overlays, map: { visible: true, renderMode: 'render-only', surface: { key: 'map' } } }
    const shown = { ...view, ui: { ...view.ui, overlays } } as unknown as QuaViewProjection
    const { host, renderer, node, nodes } = await start(shown, [createUiSceneRendererPlugin({ renderOnlySurfaces: { map: surface } })], assets)
    await vi.waitFor(() => expect(node('surface')).toBeDefined())

    renderer.setView({ ...shown, animations: [animation('ui:menu', 'scale', 0.5, 1), animation('ui:map', 'x', 0, 300)] })
    await vi.waitFor(() => expect(node('ui-render-only-overlay')?.transform.x).toBeGreaterThan(0))
    const kept = [node('ui-overlay'), node('ui-title'), node('surface')]
    const drawn = surface.mock.calls.length

    await vi.waitFor(() => expect(node('ui-render-only-overlay')?.transform.x).toBe(300))
    expect(node('ui-overlay')?.transform).toMatchObject({ scaleX: 1, scaleY: 1 })
    for (const [index, kind] of ['ui-overlay', 'ui-title', 'surface'].entries())
      expect(node(kind)).toBe(kept[index])
    expect(surface).toHaveBeenCalledTimes(drawn)
    expect(nodes('ui-overlay')).toHaveLength(1)
    expect(host.nodesById.has(node('ui-title')!.id)).toBe(true)
  })

  it('leaves QuaUI surfaces to the plugin that draws them', async () => {
    const { assets } = createAssets(skin)
    const view = menu()
    const overlays = { ...view.ui.overlays, status: { visible: true, surface: { key: 'surface/status' } } }
    const shown = { ...view, ui: { ...view.ui, overlays } } as unknown as QuaViewProjection
    const names = (found: { name?: string }[]) => found.map(item => item.name)
    const { nodes } = await start(shown, [createUiSceneRendererPlugin({ handledSurfaceKeyPrefixes: ['surface/'] })], assets)
    await vi.waitFor(() => expect(names(nodes('ui-overlay'))).toEqual(['menu']))

    const { nodes: all } = await start(shown, [createUiSceneRendererPlugin()], assets)
    await vi.waitFor(() => expect(names(all('ui-overlay')).sort()).toEqual(['menu', 'status']))
  })

  it('draw a panel again when an animation changes more than its place', async () => {
    const { assets } = createAssets(skin)
    const { renderer, node } = await start(menu({ width: 400 }), [createUiSceneRendererPlugin()], assets)
    await vi.waitFor(() => expect(node('ui-overlay')?.sprite).toBeDefined())
    const width = node('ui-title')!.transform.width!

    renderer.setView({ ...menu({ width: 400 }), animations: [animation('ui:menu', 'width', 400, 800)] })
    await vi.waitFor(() => expect(node('ui-title')?.transform.width).toBe(width + 400))
    expect(node('ui-overlay')?.transform.width).toBe(800)
  })

  it('draw a surface again while one of its parts moves', async () => {
    const { assets } = createAssets()
    const seen: number[] = []
    const surface = ({ context }: { context: { getViewState: () => QuaViewProjection, host: Host } }) => {
      seen.push(Number(collectTrackValues(context.getViewState().animations, 'ui:map:pin', context.host.runtime.now())[0]?.value ?? 0))
    }
    const view = menu({ renderMode: 'render-only', surface: { key: 'map' } })
    const map = { ...view, ui: { ...view.ui, overlays: { map: view.ui.overlays!.menu } } } as unknown as QuaViewProjection
    const { renderer } = await start(map, [createUiSceneRendererPlugin({ renderOnlySurfaces: { map: surface as never } })], assets)
    renderer.setView({ ...map, animations: [animation('ui:map:pin', 'x', 0, 10)] })
    await vi.waitFor(() => expect(seen.at(-1)).toBe(10))
    const drawn = seen.length
    await wait(60)
    expect(seen).toHaveLength(drawn)
  })

  it('end up in place when the art takes longer than the motion', async () => {
    const { assets } = createAssets(skin)
    const { renderer, node } = await start({ ...menu(), animations: [animation('ui:menu', 'x', 0, 300, 10), animation('ui:menu', 'width', 400, 800, 10)] }, [createUiSceneRendererPlugin()], assets, slowDecoding)
    void renderer
    await vi.waitFor(() => expect(node('ui-overlay')?.transform).toMatchObject({ x: 300, width: 800 }))
    await vi.waitFor(() => expect(text(node('ui-overlay'))).toBe('panel'))
    await wait(100)
    expect(node('ui-overlay')?.transform).toMatchObject({ x: 300, width: 800 })
    expect(node('ui-title')?.transform.width).toBe(800 - 64 - 160)
  })

  it('try missing art once, not on every frame', async () => {
    const { assets, reads } = createAssets()
    const { errors, renderer, node } = await start(menu(), [createUiSceneRendererPlugin()], assets)
    await vi.waitFor(() => expect(errors).toHaveLength(1))
    renderer.setView({ ...menu(), animations: [animation('ui:menu', 'x', 0, 300)] })
    await vi.waitFor(() => expect(errors).toHaveLength(2))
    const tried = reads.length
    await vi.waitFor(() => expect(node('ui-overlay')?.transform.x).toBe(300))
    expect(reads).toHaveLength(tried)
    expect(errors).toHaveLength(2)
  })

  it('call a custom choice renderer only for changes to the choices', async () => {
    const { assets } = createAssets()
    const render = vi.fn(async () => {})
    const { renderer } = await start(choosing(), [createChoicesSceneRendererPlugin({ render })], assets)
    renderer.setView({ ...choosing(), animations: [animation('camera:main', 'x', 0, 80)] })
    await vi.waitFor(() => expect(render).toHaveBeenCalledTimes(2))
    await wait(100)
    expect(render).toHaveBeenCalledTimes(2)

    renderer.setView({ ...choosing(), animations: [animation('choice:yes', 'x', 0, 80)] })
    await wait(100)
    expect(render.mock.calls.length).toBeGreaterThan(4)
  })
})

describe('a renderer started after a package was activated', () => {
  it('shows the package from the current view and assets alone', async () => {
    const { assets } = createAssets({ 'pack/room.png': 'pack room', 'pack/alice.png': 'pack alice' })
    const metadata = { contentPackageId: 'pack' }
    const view = {
      ...emptySceneView(),
      background: { mode: 'image', assetName: 'room.png', metadata },
      characters: [{ id: 'alice', name: 'Alice', visible: true, sprite: 'alice.png', metadata }],
    } as QuaViewProjection
    const { errors, node } = await start(view, [createBackgroundSceneRendererPlugin(), createCharacterSceneRendererPlugin()], assets)
    await vi.waitFor(() => expect([text(node('background')), text(node('character'))]).toEqual(['pack room', 'pack alice']))
    expect(errors).toEqual([])
  })
})

describe('closing a renderer', () => {
  it('drops a load that finishes while the plugins are being released', async () => {
    const { assets } = createAssets({ 'alice.png': 'alice' })
    let finishLoading = () => {}
    const holdLoading = (host: Host) => {
      const create = host.assets.createResource
      host.assets.createResource = async (...args) => {
        await new Promise<void>((resolve) => {
          finishLoading = resolve
        })
        return create(...args)
      }
    }
    // Plugins are released one after another, the last one first.
    const others = Array.from({ length: 100 }, (_, index) => ({
      name: `other-${index}`,
      setup: context => context.addDisposer(() => finishLoading()),
    }) as Plugin)
    const view = { ...emptySceneView(), characters: [{ ...alice, expression: undefined, sprite: 'alice.png' }] }
    const { renderer, errors, created } = await start(view, [createCharacterSceneRendererPlugin(), ...others], assets, holdLoading)
    await vi.waitFor(() => expect(created).toHaveLength(1))
    await renderer.destroy()
    await wait(20)
    expect(errors).toEqual([])
  })
})
