import type { Live2DViewProjection } from '@quajs/plugin-live2d/contracts'
import type { SpineViewProjection } from '@quajs/plugin-spine/contracts'
import type { QuaViewProjection } from '@quajs/render-core'
import { MemoryAssetStorage, QuaAssets } from '@quajs/assets'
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
import { createFlowControlProjection, createViewLayoutProjection, emitLogicToRender, LogicToRenderEvents } from '@quajs/render-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { QuaRenderer } from '../src'
import { createCharacterRendererPlugin } from '../src/plugins/character'
import { createLive2DVueRendererPlugin } from '../src/plugins/live2d'
import { createSpineVueRendererPlugin } from '../src/plugins/spine'

async function flushVue(ticks = 6): Promise<void> {
  await nextTick()
  for (let i = 0; i < ticks; i += 1) {
    await new Promise(resolve => setTimeout(resolve, 10))
    await nextTick()
  }
}

async function createDynamicAssets(): Promise<QuaAssets> {
  const encoder = new TextEncoder()
  const files = new Map<string, Uint8Array>([
    [
      'live2d/hero/hero.model3.json',
      encoder.encode(JSON.stringify({
        Version: 3,
        FileReferences: {
          Moc: 'hero.moc3',
          Textures: ['textures/00.png'],
          Motions: {
            Idle: [{ File: 'motions/idle.motion3.json', Name: 'idle' }],
          },
        },
      })),
    ],
    ['live2d/hero/hero.moc3', new Uint8Array([1, 2, 3])],
    ['live2d/hero/textures/00.png', new Uint8Array([4, 5, 6])],
    ['live2d/hero/motions/idle.motion3.json', encoder.encode(JSON.stringify({ Version: 3 }))],
    ['spine/pet/pet.json', encoder.encode(JSON.stringify({ skeleton: { spine: '4.1' }, animations: { idle: {}, happy: {} } }))],
    ['spine/pet/pet.atlas', encoder.encode('pet.png\nsize: 32,32\nformat: RGBA8888\nfilter: Linear,Linear\nrepeat: none\n')],
    ['spine/pet/pet.png', new Uint8Array([7, 8, 9])],
  ])

  const assets = new QuaAssets({
    adapter: {
      name: 'vue-live2d-spine-test',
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
          mimeType: name.endsWith('.json') ? 'application/json' : 'application/octet-stream',
        })),
      }),
      getAsset: async (_id, record) => {
        const bytes = record?.name ? files.get(record.name) : undefined
        if (!bytes) {
          throw new Error(`Missing test asset: ${record?.name}`)
        }
        return bytes
      },
    },
  })
  await assets.initialize()
  return assets
}

function makeView(partial: Partial<QuaViewProjection> = {}): QuaViewProjection {
  return {
    layout: createViewLayoutProjection('landscape'),
    characters: [],
    dialogue: { visible: false, text: '' },
    choices: [],
    ui: { visible: true },
    flowControl: createFlowControlProjection(),
    effects: [],
    animations: [],
    plugins: {},
    ...partial,
  }
}

describe('@quajs/renderer-vue Live2D & Spine plugins', () => {
  const mountedApps: Array<() => void> = []

  afterEach(() => {
    while (mountedApps.length > 0) {
      mountedApps.pop()?.()
    }
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('renders standalone Live2D/Spine stage layers and takes over QuaCharacter without static sprite', async () => {
    const assets = await createDynamicAssets()
    const pipeline = new Pipeline()
    const mountedTargets: string[] = []
    const disposedTargets: string[] = []
    const endedEvents: string[] = []

    onLive2DRenderToLogic(pipeline, Live2DRenderToLogicEvents.MOTION_ENDED, payload => void endedEvents.push(`l2d:${payload.playbackId}`))
    onSpineRenderToLogic(pipeline, SpineRenderToLogicEvents.ANIMATION_ENDED, payload => void endedEvents.push(`spine:${payload.playbackId}`))

    let l2dDone: (() => void) | undefined
    let spineDone: ((playbackId: string, animation: string) => void) | undefined

    const live2dPlugin = createLive2DVueRendererPlugin({
      driver: {
        mount(ctx) {
          mountedTargets.push(`l2d:${ctx.targetKind}:${ctx.targetId}`)
          return {
            playMotion: (_motion, { onComplete }) => {
              l2dDone = onComplete
            },
            dispose: () => disposedTargets.push(`l2d:${ctx.targetKind}:${ctx.targetId}`),
          }
        },
      },
    })
    const spinePlugin = createSpineVueRendererPlugin({
      driver: {
        mount(ctx) {
          mountedTargets.push(`spine:${ctx.targetKind}:${ctx.targetId}`)
          return {
            setTrack: (_track, { onComplete }) => {
              spineDone = onComplete
            },
            dispose: () => disposedTargets.push(`spine:${ctx.targetKind}:${ctx.targetId}`),
          }
        },
      },
    })

    const initialView = makeView({
      background: {
        mode: 'image',
        assetName: 'room.png',
        characterLighting: { ambient: [0.85, 0.9, 1] },
      },
      characters: [
        {
          id: 'alice',
          name: 'Alice',
          visible: true,
          expression: 'smile',
          metadata: {
            live2d: {
              model: 'live2d/hero/hero.model3.json',
              motion: { playbackId: 'char-m1', group: 'Idle', loop: false },
            },
          },
        },
      ],
      plugins: {
        [LIVE2D_PLUGIN_ID]: {
          revision: 1,
          instances: {
            'stage-l2d': {
              id: 'stage-l2d',
              model: 'live2d/hero/hero.model3.json',
              visible: true,
              plane: 'stage',
              x: 1200,
              y: 600,
            },
          },
          characters: {},
        } satisfies Live2DViewProjection,
        [SPINE_PLUGIN_ID]: {
          revision: 1,
          instances: {
            'scene-pet': {
              id: 'scene-pet',
              skeleton: 'spine/pet/pet.json',
              visible: true,
              plane: 'scene',
              tracks: [{ trackIndex: 0, playbackId: 'pet-a1', animation: 'happy', loop: false }],
            },
          },
          characters: {},
        } satisfies SpineViewProjection,
      },
    })

    const host = document.createElement('div')
    document.body.append(host)
    const app = createApp(() => h(QuaRenderer, {
      pipeline,
      assets,
      initialView,
      plugins: [live2dPlugin, spinePlugin, createCharacterRendererPlugin({ transitions: false })],
    }))
    app.mount(host)
    mountedApps.push(() => app.unmount())
    await flushVue(10)

    const aliceEl = host.querySelector('[data-character-id="alice"]') as HTMLElement
    expect(aliceEl).not.toBeNull()
    expect(aliceEl.getAttribute('data-character-visual')).toBe('live2d')
    expect(aliceEl.getAttribute('data-character-lighting')).toBe('graded')
    expect(aliceEl.querySelector('.qua-character-live2d canvas')).toBeInstanceOf(HTMLCanvasElement)
    expect(aliceEl.querySelector('img.qua-character-sprite')).toBeNull()

    const stageL2dCanvas = host.querySelector('.qua-stage-plane [data-live2d-id="stage-l2d"] canvas')
    const sceneSpineCanvas = host.querySelector('.qua-stage-scene-content [data-spine-id="scene-pet"] canvas')
    expect(stageL2dCanvas).toBeInstanceOf(HTMLCanvasElement)
    expect(sceneSpineCanvas).toBeInstanceOf(HTMLCanvasElement)
    expect(mountedTargets).toContain('l2d:character:alice')
    expect(mountedTargets).toContain('l2d:instance:stage-l2d')
    expect(mountedTargets).toContain('spine:instance:scene-pet')

    // Preserves canvas node across VIEW_UPDATE
    await emitLogicToRender(pipeline, LogicToRenderEvents.VIEW_UPDATE, {
      view: { ...initialView, dialogue: { visible: true, text: 'Vue line' } },
    })
    await flushVue(6)
    expect(host.querySelector('.qua-stage-plane [data-live2d-id="stage-l2d"] canvas')).toBe(stageL2dCanvas)
    expect(host.querySelector('[data-character-id="alice"] canvas')).toBeInstanceOf(HTMLCanvasElement)

    l2dDone?.()
    spineDone?.('pet-a1', 'happy')
    await flushVue(4)
    expect(endedEvents).toContain('l2d:char-m1')
    expect(endedEvents).toContain('spine:pet-a1')

    app.unmount()
    mountedApps.length = 0
    await flushVue(4)
    expect(disposedTargets).toContain('l2d:character:alice')
    expect(disposedTargets).toContain('l2d:instance:stage-l2d')
    expect(disposedTargets).toContain('spine:instance:scene-pet')
  })
})
