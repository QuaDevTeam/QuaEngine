import type { Live2DViewProjection } from '@quajs/plugin-live2d/contracts'
import type { SpineViewProjection } from '@quajs/plugin-spine/contracts'
import type { QuaViewProjection } from '@quajs/render-core'
import type { Root } from 'react-dom/client'
import { MemoryAssetStorage, QuaAssets } from '@quajs/assets'
import { Pipeline } from '@quajs/pipeline'
import { LIVE2D_PLUGIN_ID } from '@quajs/plugin-live2d/contracts'
import { SPINE_PLUGIN_ID } from '@quajs/plugin-spine/contracts'
import { createFlowControlProjection, createViewLayoutProjection } from '@quajs/render-core'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { QuaRenderer } from '../src'
import { createCharacterRendererPlugin } from '../src/plugins/character'
import { createLive2DRendererPlugin } from '../src/plugins/live2d'
import { createSpineRendererPlugin } from '../src/plugins/spine'

;

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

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
      name: 'react-live2d-spine-test',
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
      { id: 'hero', name: 'Hero', visible: true, metadata: { live2d: 'live2d/hero/hero.model3.json' } },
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
          prop: { id: 'prop', model: 'live2d/hero/hero.model3.json', visible: true, plane: 'stage' },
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

describe('@quajs/renderer-react Live2D & Spine plugins', () => {
  const roots: Root[] = []

  afterEach(async () => {
    for (const root of roots.splice(0)) {
      await act(async () => root.unmount())
    }
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('mounts Live2D and Spine plugins for standalone and character rendering through React', async () => {
    const assets = await createDynamicAssets()
    const pipeline = new Pipeline()
    const mounted: string[] = []
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    roots.push(root)

    await act(async () => {
      root.render(createElement(QuaRenderer, {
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
      }))
      await new Promise(resolve => setTimeout(resolve, 40))
    })

    expect(host.querySelector('[data-live2d-id="prop"] canvas')).toBeInstanceOf(HTMLCanvasElement)
    expect(host.querySelector('[data-spine-id="buddy"] canvas')).toBeInstanceOf(HTMLCanvasElement)
    expect(host.querySelector('[data-character-id="hero"]')?.getAttribute('data-character-visual')).toBe('live2d')
    expect(mounted).toContain('l2d:instance:prop')
    expect(mounted).toContain('l2d:character:hero')
    expect(mounted).toContain('spine:instance:buddy')
  })
})
