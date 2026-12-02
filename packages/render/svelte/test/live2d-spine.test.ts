import type { Live2DViewProjection } from '@quajs/plugin-live2d/contracts'
import type { SpineViewProjection } from '@quajs/plugin-spine/contracts'
import type { QuaViewProjection } from '@quajs/render-core'
import { MemoryAssetStorage, QuaAssets } from '@quajs/assets'
import { Pipeline } from '@quajs/pipeline'
import { LIVE2D_PLUGIN_ID } from '@quajs/plugin-live2d/contracts'
import { SPINE_PLUGIN_ID } from '@quajs/plugin-spine/contracts'
import { createFlowControlProjection, createViewLayoutProjection } from '@quajs/render-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { quaRenderer } from '../src'
import { createCharacterRendererPlugin } from '../src/plugins/character'
import { createLive2DRendererPlugin } from '../src/plugins/live2d'
import { createSpineRendererPlugin } from '../src/plugins/spine'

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
    ['spine/pet/pet.json', encoder.encode(JSON.stringify({ skeleton: { spine: '4.1' }, animations: { idle: {} } }))],
    ['spine/pet/pet.atlas', encoder.encode('pet.png\nsize: 32,32\nformat: RGBA8888\nfilter: Linear,Linear\nrepeat: none\n')],
    ['spine/pet/pet.png', new Uint8Array([7, 8, 9])],
  ])
  const assets = new QuaAssets({
    adapter: {
      name: 'svelte-live2d-spine-test',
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

function makeView(): QuaViewProjection {
  return {
    layout: createViewLayoutProjection('landscape'),
    characters: [
      { id: 'companion', name: 'Companion', visible: true, metadata: { spine: 'spine/pet/pet.json' } },
    ],
    dialogue: { visible: false, text: '' },
    choices: [],
    ui: { visible: true },
    flowControl: createFlowControlProjection(),
    effects: [],
    animations: [],
    plugins: {
      [LIVE2D_PLUGIN_ID]: {
        revision: 1,
        instances: {
          mascot: { id: 'mascot', model: 'live2d/hero/hero.model3.json', visible: true, plane: 'stage' },
        },
        characters: {},
      } satisfies Live2DViewProjection,
      [SPINE_PLUGIN_ID]: {
        revision: 1,
        instances: {
          buddy: { id: 'buddy', skeleton: 'spine/pet/pet.json', visible: true, plane: 'subject', tracks: [] },
        },
        characters: {},
      } satisfies SpineViewProjection,
    },
  }
}

describe('@quajs/renderer-svelte Live2D & Spine plugins', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('mounts Live2D and Spine plugins through the Svelte renderer action', async () => {
    const assets = await createDynamicAssets()
    const pipeline = new Pipeline()
    const mounted: string[] = []
    const root = document.createElement('div')
    document.body.append(root)

    const action = quaRenderer(root, {
      pipeline,
      assets,
      initialView: makeView(),
      plugins: [
        createLive2DRendererPlugin({
          driver: {
            mount(ctx) {
              mounted.push(`l2d:${ctx.targetKind}:${ctx.targetId}`)
              return { dispose: () => {} }
            },
          },
        }),
        createSpineRendererPlugin({
          driver: {
            mount(ctx) {
              mounted.push(`spine:${ctx.targetKind}:${ctx.targetId}`)
              return { dispose: () => {} }
            },
          },
        }),
        createCharacterRendererPlugin({ transitions: false }),
      ],
    })

    await new Promise(resolve => setTimeout(resolve, 50))

    expect(root.querySelector('[data-live2d-id="mascot"] canvas')).toBeInstanceOf(HTMLCanvasElement)
    expect(root.querySelector('[data-spine-id="buddy"] canvas')).toBeInstanceOf(HTMLCanvasElement)
    expect(root.querySelector('[data-character-id="companion"]')?.getAttribute('data-character-visual')).toBe('spine')
    expect(mounted).toContain('l2d:instance:mascot')
    expect(mounted).toContain('spine:instance:buddy')
    expect(mounted).toContain('spine:character:companion')

    action?.destroy?.()
  })
})
