import type { Live2DViewProjection } from '@quajs/plugin-live2d/contracts'
import type { SpineViewProjection } from '@quajs/plugin-spine/contracts'
import { MemoryAssetStorage, QuaAssets } from '@quajs/assets'
import { createFakeCocosHost } from '@quajs/cocos-host/testing'
import { Pipeline } from '@quajs/pipeline'
import {
  LIVE2D_PLUGIN_ID,
  Live2DRenderToLogicEvents,
  onLive2DRenderToLogic,
} from '@quajs/plugin-live2d/contracts'
import {
  onSpineRenderToLogic,
  SPINE_PLUGIN_ID,
  SpineRenderToLogicEvents,
} from '@quajs/plugin-spine/contracts'
import { Box, Embed } from '@quajs/quaui'
import { analyzeQssSource, compileQuiTsxProjection } from '@quajs/quaui/runtime'
import { createViewLayoutProjection, emitLogicToRender, LogicToRenderEvents, onRenderToLogic, RenderToLogicEvents } from '@quajs/render-core'
import { describe, expect, it, vi } from 'vitest'
import { QuaSceneRendererController } from '../src'
import { emptySceneView } from '../src/defaults'
import { createCharacterSceneRendererPlugin } from '../src/plugins/character'
import { createEmbedSceneRendererPlugin } from '../src/plugins/embed'
import { createLive2DSceneRendererPlugin } from '../src/plugins/live2d'
import { createSpineSceneRendererPlugin } from '../src/plugins/spine'
import { createQuiSceneRendererPlugin } from '../src/qui'

async function flushScene(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i += 1) {
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

async function createDynamicAssets(): Promise<QuaAssets> {
  const encoder = new TextEncoder()
  const files = new Map<string, Uint8Array>([
    [
      'live2d/hero/hero.model3.json',
      encoder.encode(JSON.stringify({
        Version: 3,
        FileReferences: { Moc: 'hero.moc3', Textures: ['textures/00.png'] },
      })),
    ],
    ['live2d/hero/hero.moc3', new Uint8Array([1, 2, 3])],
    ['live2d/hero/textures/00.png', new Uint8Array([4, 5, 6])],
    ['spine/pet/pet.json', encoder.encode(JSON.stringify({ skeleton: { spine: '4.1' }, animations: { idle: {}, wave: {} } }))],
    ['spine/pet/pet.atlas', encoder.encode('pet.png\nsize: 32,32\nformat: RGBA8888\nfilter: Linear,Linear\nrepeat: none\n')],
    ['spine/pet/pet.png', new Uint8Array([7, 8, 9])],
  ])
  const assets = new QuaAssets({
    adapter: {
      name: 'scene-live2d-spine-test',
      storage: new MemoryAssetStorage(),
      crypto: { sha256: async () => '' },
    },
    provider: {
      mode: 'memory',
      getManifest: async () => ({
        version: '1',
        assets: [...files.keys()].map(name => ({
          id: `mem:${name}`,
          bundleName: 'memory',
          name,
          type: 'characters' as const,
          locale: 'default',
          path: `characters/${name}`,
          mimeType: 'application/octet-stream',
        })),
      }),
      getAsset: async (_id, record) => files.get(record?.name || '') || new Uint8Array(),
    },
  })
  await assets.initialize()
  return assets
}

describe('@quajs/renderer-scene Live2D & Spine plugins', () => {
  it('mounts standalone instances and character visuals onto SceneHost, forwards completion events, and disposes cleanly', async () => {
    const assets = await createDynamicAssets()
    const host = createFakeCocosHost()
    const pipeline = new Pipeline()
    const ended: string[] = []
    onLive2DRenderToLogic(pipeline, Live2DRenderToLogicEvents.MOTION_ENDED, p => void ended.push(`l2d:${p.targetKind}:${p.targetId}:${p.playbackId}`))
    onSpineRenderToLogic(pipeline, SpineRenderToLogicEvents.ANIMATION_ENDED, p => void ended.push(`spine:${p.targetKind}:${p.targetId}:${p.playbackId}:${p.animation}`))

    const controller = new QuaSceneRendererController({
      host,
      pipeline,
      assets,
      initialView: {
        ...emptySceneView(),
        layout: createViewLayoutProjection('landscape'),
        characters: [
          { id: 'heroine', name: 'Heroine', visible: true, metadata: { live2d: 'live2d/hero/hero.model3.json' } },
          { id: 'mascot', name: 'Mascot', visible: true, metadata: { spine: 'spine/pet/pet.json' } },
        ],
        plugins: {
          [LIVE2D_PLUGIN_ID]: {
            revision: 1,
            instances: {
              stageProp: {
                id: 'stageProp',
                model: 'live2d/hero/hero.model3.json',
                visible: true,
                plane: 'scene',
                x: 320,
                y: 440,
                motion: { playbackId: 'm-1', group: 'Idle', loop: false },
              },
            },
            characters: {},
          } satisfies Live2DViewProjection,
          [SPINE_PLUGIN_ID]: {
            revision: 1,
            instances: {
              banner: {
                id: 'banner',
                skeleton: 'spine/pet/pet.json',
                visible: true,
                plane: 'stage',
                skins: ['a', 'b'],
                tracks: [{ trackIndex: 0, playbackId: 's-1', animation: 'wave', loop: false }],
              },
            },
            characters: {},
          } satisfies SpineViewProjection,
        },
      },
      plugins: [
        createCharacterSceneRendererPlugin({ transitions: false }),
        createLive2DSceneRendererPlugin(),
        createSpineSceneRendererPlugin(),
      ],
    })

    await controller.start()
    await flushScene()

    const l2dInstance = host.live2dModelsById.get('instance:stageProp')
    const l2dChar = host.live2dModelsById.get('character:heroine')
    const spineInstance = host.spineSkeletonsById.get('instance:banner')
    const spineChar = host.spineSkeletonsById.get('character:mascot')

    expect(l2dInstance).toBeDefined()
    expect(l2dInstance!.node.transform.x).toBe(320)
    expect(l2dInstance!.node.transform.y).toBe(440)
    expect(l2dChar).toBeDefined()
    expect(spineInstance).toBeDefined()
    expect(spineInstance!.options.skins).toEqual(['a', 'b'])
    expect(spineChar).toBeDefined()

    l2dInstance!.emitMotionEnded({ playbackId: 'm-1', group: 'Idle' })
    spineChar!.emitAnimationEnded({ playbackId: 's-char', trackIndex: 0, animation: 'idle' })
    await flushScene()

    expect(ended).toEqual([
      'l2d:instance:stageProp:m-1',
      'spine:character:mascot:s-char:idle',
    ])

    // Update character binding only (without changing view.characters) -> triggers character re-projection via character identity
    await emitLogicToRender(pipeline, LogicToRenderEvents.VIEW_UPDATE, {
      view: {
        ...controller.getViewState(),
        plugins: {
          ...controller.getViewState().plugins,
          [LIVE2D_PLUGIN_ID]: {
            revision: 2,
            instances: {
              stageProp: {
                ...(controller.getViewState().plugins[LIVE2D_PLUGIN_ID] as Live2DViewProjection).instances.stageProp,
                expression: 'smile',
              },
            },
            characters: {
              heroine: {
                characterId: 'heroine',
                model: 'live2d/hero/hero.model3.json',
                expression: 'wink',
              },
            },
          } satisfies Live2DViewProjection,
        },
      },
    })
    await flushScene()
    expect(host.live2dModelsById.get('character:heroine')?.options.expression).toBe('wink')
    expect(host.live2dModelsById.get('instance:stageProp')?.options.expression).toBe('smile')

    await controller.destroy()
    expect(host.live2dModelsById.get('instance:stageProp')?.disposed).toBe(true)
    expect(host.live2dModelsById.get('character:heroine')?.disposed).toBe(true)
    expect(host.spineSkeletonsById.get('instance:banner')?.disposed).toBe(true)
    expect(host.spineSkeletonsById.get('character:mascot')?.disposed).toBe(true)
  })

  it('warns once and degrades cleanly when host omits live2d and spine capabilities', async () => {
    const host = createFakeCocosHost({ live2d: false, spine: false })
    const warn = vi.fn()
    host.runtime.warn = warn
    const pipeline = new Pipeline()
    const assets = await createDynamicAssets()
    const controller = new QuaSceneRendererController({
      host,
      pipeline,
      assets,
      initialView: {
        ...emptySceneView(),
        plugins: {
          [LIVE2D_PLUGIN_ID]: {
            revision: 1,
            instances: {
              a: { id: 'a', model: 'live2d/hero/hero.model3.json', visible: true, plane: 'stage' },
              b: { id: 'b', model: 'live2d/hero/hero.model3.json', visible: true, plane: 'scene' },
            },
            characters: {},
          } satisfies Live2DViewProjection,
          [SPINE_PLUGIN_ID]: {
            revision: 1,
            instances: {
              s1: { id: 's1', skeleton: 'spine/pet/pet.json', visible: true, plane: 'stage', tracks: [] },
            },
            characters: {},
          } satisfies SpineViewProjection,
        },
      },
      plugins: [createLive2DSceneRendererPlugin(), createSpineSceneRendererPlugin()],
    })

    await controller.start()
    await flushScene()

    const warnMessages = warn.mock.calls.map(call => String(call[0]))
    expect(warnMessages.filter(msg => msg.includes('Live2D'))).toHaveLength(1)
    expect(warnMessages.filter(msg => msg.includes('Spine'))).toHaveLength(1)

    await controller.destroy()
  })

  it('mounts QUI <Embed /> nodes, stage embedLayers, and character.metadata.embed onto SceneHost and cleans up on unmount', async () => {
    const assets = await createDynamicAssets()
    const embedMounts = new Map<string, { type?: string, src?: string, updates: unknown[], disposed: boolean }>()
    const fakeHost = createFakeCocosHost()
    const host = Object.assign(fakeHost, {
      embed: {
        mountEmbed: (_node: unknown, options: { id: string, type?: string, src?: string, props?: Record<string, unknown> }) => {
          const entry = { type: options.type, src: options.src, updates: [options.props], disposed: false }
          embedMounts.set(options.id, entry)
          return {
            update(next: { props?: Record<string, unknown> }) {
              entry.updates.push(next.props)
            },
            dispose() {
              entry.disposed = true
            },
          }
        },
      },
    })

    const qss = analyzeQssSource('Embed { padding: 10px; border-width: 2px; border-style: solid; border-color: #ffffff; }')
    const surface = compileQuiTsxProjection(
      Box({
        id: 'card',
        width: 300,
        height: 200,
        children: [
          Embed({ id: 'avatar', type: 'live2d', src: 'live2d/hero/hero.model3.json', x: 20, y: 10, width: 200, height: 180, props: { expression: 'smile' } }),
          Embed({ id: 'badge', type: 'shaderCard', x: 220, y: 10, width: 60, height: 40, props: { glow: 2 } }),
          Embed({ id: 'free-slot', x: 10, y: 120, width: 80, height: 40 }),
        ],
      }),
      { qss },
    )

    const pipeline = new Pipeline()
    const controller = new QuaSceneRendererController({
      host,
      pipeline,
      assets,
      initialView: {
        ...emptySceneView(),
        characters: [{
          id: 'hero-embed',
          name: 'HeroEmbed',
          visible: true,
          sprite: '',
          position: { x: 960, y: 540 },
          opacity: 1,
          layer: 0,
          metadata: {
            embed: {
              src: 'embeds/aura.wgsl',
              width: 300,
              height: 400,
            },
          },
        }],
        ui: {
          visible: true,
          overlays: {
            hud: {
              visible: true,
              renderMode: 'render-only',
              surface: { key: 'hud-card', root: surface.root as Record<string, unknown> },
            },
          },
        },
        plugins: {
          embedLayers: {
            items: [{
              id: 'fx-stage',
              type: 'spineMask',
              plane: 'stage',
              x: 400,
              y: 300,
              width: 240,
              height: 240,
              props: { intensity: 0.8 },
            }],
          },
        },
      },
      plugins: [
        createCharacterSceneRendererPlugin(),
        createQuiSceneRendererPlugin({ surfaceKeys: ['hud-card'] }),
        createEmbedSceneRendererPlugin(),
      ],
    })

    await controller.start()
    await flushScene()

    expect(fakeHost.live2dModelsById.size).toBe(1)
    expect([...fakeHost.live2dModelsById.values()][0]!.options.expression).toBe('smile')
    expect(embedMounts.get('stage:stage:fx-stage')?.type).toBe('spineMask')
    expect(embedMounts.get('character:hero-embed')?.src).toBe('embeds/aura.wgsl')
    const badgeKey = [...embedMounts.keys()].find(key => key.includes('badge'))!
    const freeKey = [...embedMounts.keys()].find(key => key.includes('free-slot'))!
    expect(embedMounts.get(badgeKey)?.type).toBe('shaderCard')
    expect(embedMounts.get(freeKey)).toMatchObject({ type: undefined, src: undefined })

    await controller.destroy()
    expect([...fakeHost.live2dModelsById.values()][0]!.disposed).toBe(true)
    expect(embedMounts.get('stage:stage:fx-stage')?.disposed).toBe(true)
    expect(embedMounts.get('character:hero-embed')?.disposed).toBe(true)
    expect(embedMounts.get(badgeKey)?.disposed).toBe(true)
    expect(embedMounts.get(freeKey)?.disposed).toBe(true)
  })

  it('forwards embed handle events to RenderToLogicEvents.EMBED_EVENT across QUI, stage, and character embeds', async () => {
    const fakeHost = createFakeCocosHost()
    const surface = compileQuiTsxProjection(
      Box({
        id: 'card',
        width: 300,
        height: 200,
        children: [
          Embed({ id: 'qui-badge', type: 'shaderCard', src: 'embeds/qui', x: 10, y: 10, width: 80, height: 40 }),
        ],
      }),
    )
    const pipeline = new Pipeline()
    const received: unknown[] = []
    const off = onRenderToLogic(pipeline, RenderToLogicEvents.EMBED_EVENT, (payload) => {
      received.push(payload)
    })

    const controller = new QuaSceneRendererController({
      host: fakeHost,
      pipeline,
      initialView: {
        ...emptySceneView(),
        characters: [{
          id: 'hero-embed',
          name: 'HeroEmbed',
          visible: true,
          sprite: '',
          position: { x: 960, y: 540 },
          opacity: 1,
          layer: 0,
          metadata: { embed: { src: 'embeds/char' } },
        }],
        ui: {
          visible: true,
          overlays: {
            hud: {
              visible: true,
              renderMode: 'render-only',
              surface: { key: 'hud-card', root: surface.root as Record<string, unknown> },
            },
          },
        },
        plugins: {
          embedLayers: {
            items: [{ id: 'stage-slot', type: 'cam', src: 'embeds/stage', plane: 'stage', x: 20, y: 30, width: 120, height: 90 }],
          },
        },
      },
      plugins: [
        createCharacterSceneRendererPlugin(),
        createQuiSceneRendererPlugin({ surfaceKeys: ['hud-card'] }),
        createEmbedSceneRendererPlugin(),
      ],
    })

    await controller.start()
    await flushScene()

    const stageRecord = fakeHost.embedMountsById.get('stage:stage:stage-slot')!
    const charRecord = fakeHost.embedMountsById.get('character:hero-embed')!
    const quiKey = [...fakeHost.embedMountsById.keys()].find(key => key.includes('qui-badge'))!
    const quiRecord = fakeHost.embedMountsById.get(quiKey)!

    stageRecord.emitEvent('ready', { frame: 1 })
    charRecord.emitEvent('ping', { ok: true })
    quiRecord.emitEvent('clicked', { x: 12 })
    await flushScene(2)

    expect(received).toEqual([
      {
        mountId: 'stage:stage:stage-slot',
        nodeId: 'stage-slot',
        targetKind: 'stage',
        plane: 'stage',
        type: 'cam',
        src: 'embeds/stage',
        event: 'ready',
        payload: { frame: 1 },
      },
      {
        mountId: 'character:hero-embed',
        nodeId: 'hero-embed',
        targetKind: 'character',
        src: 'embeds/char',
        event: 'ping',
        payload: { ok: true },
      },
      {
        mountId: quiKey,
        nodeId: 'qui-badge',
        targetKind: 'qui',
        overlayId: 'hud',
        type: 'shaderCard',
        src: 'embeds/qui',
        event: 'clicked',
        payload: { x: 12 },
      },
    ])

    off()
    await controller.destroy()
  })
})
