import type { AssetType, QuaAssets } from '@quajs/assets'
import { createFakeCocosHost } from '@quajs/cocos-host/testing'
import { Pipeline } from '@quajs/pipeline'
import { LIVE2D_PLUGIN_ID } from '@quajs/plugin-live2d/contracts'
import { RenderToLogicEvents } from '@quajs/render-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { QuaSceneRendererController } from '../src'
import { emptySceneView } from '../src/defaults'
import { createAudioSceneRendererPlugin } from '../src/plugins/audio'
import { createBackgroundSceneRendererPlugin } from '../src/plugins/background'
import { createCharacterSceneRendererPlugin } from '../src/plugins/character'
import { createLive2DSceneRendererPlugin } from '../src/plugins/live2d'

type View = ReturnType<typeof emptySceneView>
type Plugin = ReturnType<typeof createAudioSceneRendererPlugin>

const renderers: QuaSceneRendererController[] = []

afterEach(async () => {
  while (renderers.length > 0)
    await renderers.pop()?.destroy()
})

/** Names starting with `missing` exist nowhere; names starting with `base` exist only outside packages. */
function createAssets(): QuaAssets {
  const load = async (type: AssetType, name: string, options?: { targetPackageId?: string }) => {
    const packageId = options?.targetPackageId
    if (name.includes('missing') || name.endsWith('manifest.json') || (packageId && name.startsWith('base')))
      throw Object.assign(new Error(`Asset not found: ${name}`), { code: 'ASSET_NOT_FOUND' })
    const json = { Version: 3, FileReferences: { Moc: 'hero.moc3', Textures: ['hero.png'] } }
    return {
      id: `${packageId ?? 'base'}:${type}:${name}`,
      type,
      name,
      path: name,
      bundleName: packageId ?? 'base',
      locale: 'default',
      data: new TextEncoder().encode(JSON.stringify(json)),
      size: 1,
      version: 1,
      mtime: 1,
      fromCache: false,
    }
  }
  return {
    getAsset: load,
    getJSON: async (type: AssetType, name: string, options?: { targetPackageId?: string }) =>
      JSON.parse(new TextDecoder().decode((await load(type, name, options)).data)),
    on() {},
    off() {},
  } as unknown as QuaAssets
}

async function start(view: View, plugins: Plugin[]) {
  const host = createFakeCocosHost()
  const pipeline = new Pipeline()
  const errors: string[] = []
  pipeline.on(RenderToLogicEvents.RENDER_ERROR, (context: { event: { payload: { error?: { message?: string }, message?: string } } }) => {
    errors.push(JSON.stringify(context.event.payload))
  })
  const renderer = new QuaSceneRendererController({ host, pipeline, assets: createAssets(), initialView: view, plugins })
  renderers.push(renderer)
  await renderer.start()
  const nodes = (kind: string) => [...host.nodesById.values()].filter(node => node.kind === kind)
  return { host, renderer, errors, nodes }
}

describe('scene renderer with missing assets', () => {
  it('uses base game art for package content that does not bundle it', async () => {
    const view = emptySceneView()
    view.background = { assetName: 'base-room.png', metadata: { contentPackageId: 'pack' } }
    const { errors, host } = await start(view, [createBackgroundSceneRendererPlugin()])
    await vi.waitFor(() => expect([...host.resourcesById.values()].map(resource => resource.source)).toContain('base-room.png'))
    expect(errors).toEqual([])
  })

  it('keeps the other background layers', async () => {
    const view = emptySceneView()
    view.background = { mode: 'layered', layers: [{ id: 'fog', assetName: 'missing-fog.png' }, { id: 'sky', assetName: 'sky.png', opacity: 0.4 }] }
    const { errors, nodes } = await start(view, [createBackgroundSceneRendererPlugin()])
    await vi.waitFor(() => expect(errors).toHaveLength(1))
    expect(errors[0]).toContain('missing-fog.png')
    expect(nodes('background-layer-item').find(node => node.name === 'sky')).toMatchObject({ sprite: { source: 'sky.png' }, transform: { opacity: 0.4 } })
  })

  it('keeps the other characters and finishes their entrance', async () => {
    const view = emptySceneView()
    view.characters = [
      { id: 'ghost', name: 'Ghost', visible: true, sprite: 'missing-ghost.png' },
      { id: 'alice', name: 'Alice', visible: true, sprite: 'alice.png' },
    ]
    const { errors, nodes } = await start(view, [createCharacterSceneRendererPlugin()])
    const alice = () => nodes('character').find(node => node.name === 'alice')
    await vi.waitFor(() => expect(alice()?.sprite?.source).toBe('alice.png'))
    await vi.waitFor(() => expect(alice()?.transform.opacity).toBe(1))
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('missing-ghost.png')
  })

  it('starts the other tracks and still stops the ones that ended', async () => {
    const view = emptySceneView()
    const track = (id: string, assetKey: string) => ({ id, kind: 'ambient', assetKey, state: 'playing' })
    view.plugins.audio = { ambients: [track('old', 'old.ogg'), track('wind', 'wind.ogg')] }
    const { host, renderer, errors } = await start(view, [createAudioSceneRendererPlugin()])
    await vi.waitFor(() => expect([...host.audioHandlesById.keys()].sort()).toEqual(['ambient:old', 'ambient:wind']))
    const old = host.audioHandlesById.get('ambient:old')!
    const stop = vi.spyOn(old, 'stop')

    renderer.setView({ ...view, plugins: { audio: { ambients: [track('broken', 'missing.ogg'), track('wind', 'wind.ogg'), track('rain', 'rain.ogg')] } } })
    await vi.waitFor(() => expect(host.audioHandlesById.has('ambient:rain')).toBe(true))
    await vi.waitFor(() => expect(stop).toHaveBeenCalled())
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('missing.ogg')
  })

  it('mounts the other Live2D models', async () => {
    const view = emptySceneView()
    const instance = (id: string, model: string) => ({ id, model, visible: true, plane: 'stage' as const })
    view.plugins[LIVE2D_PLUGIN_ID] = {
      revision: 1,
      instances: { broken: instance('broken', 'missing.model3.json'), hero: instance('hero', 'hero.model3.json') },
      characters: {},
    }
    const { host, errors } = await start(view, [createLive2DSceneRendererPlugin()])
    await vi.waitFor(() => expect(host.live2dModelsById.has('instance:hero')).toBe(true))
    await vi.waitFor(() => expect(errors).toHaveLength(1))
    expect(errors[0]).toContain('missing.model3.json')
  })
})
