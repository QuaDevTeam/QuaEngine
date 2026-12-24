import type { FakeCocosHostOptions, FakeCocosNode } from '@quajs/cocos-host/testing'
import type { NativeUiSurfaceNodeProjection as Node, NativeUiSurfaceTextRunProjection as Run } from '@quajs/quaui/runtime'
import type { QuaViewProjection } from '@quajs/render-core'
import type { SceneRendererPluginDefinition } from '../src/types'
import { createFakeCocosHost } from '@quajs/cocos-host/testing'
import { Pipeline } from '@quajs/pipeline'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { QuaSceneRendererController } from '../src/controller'
import { emptySceneView } from '../src/defaults'
import { createDialogueSceneRendererPlugin } from '../src/plugins/dialogue'
import { createInputSceneRendererPlugin } from '../src/plugins/input'
import { createQuiSceneRendererPlugin } from '../src/qui'
import { sceneFontsChanged } from '../src/text'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

async function flush() {
  for (let i = 0; i < 200; i++) await Promise.resolve()
}

async function start(view: QuaViewProjection, plugins: SceneRendererPluginDefinition[], measureText?: FakeCocosHostOptions['measureText']) {
  const host = createFakeCocosHost({ measureText })
  const pipeline = new Pipeline()
  const sent: string[] = []
  pipeline.on('test/ui', ({ event }) => {
    sent.push(String((event.payload as { action?: string }).action))
  })
  const renderer = new QuaSceneRendererController({ host, pipeline, initialView: view, plugins })
  await renderer.start()
  await flush()
  cleanups.push(() => renderer.destroy())
  return {
    host,
    sent,
    pieces: (parent: string) => [...host.nodesById.values()].filter(node => !node.destroyed && node.kind === 'Span' && node.text !== undefined && (node.parent?.name === parent || node.parent?.kind === parent)),
    pointer: async (phase: 'down' | 'move' | 'up', x: number, y: number) => {
      await host.emitInput({ kind: 'pointer', phase, x, y })
      await flush()
    },
    pad: async (button: number) => {
      await host.emitInput({ kind: 'gamepad', phase: 'down', metadata: { button } })
      await host.emitInput({ kind: 'gamepad', phase: 'up', metadata: { button } })
      await flush()
    },
    show: async (view: QuaViewProjection) => {
      renderer.setView(view)
      await flush()
    },
  }
}

const place = ({ text, transform: { x, y, width } }: FakeCocosNode) => [text, x, y, width]
const color = ({ text, textStyle }: FakeCocosNode) => [text, textStyle?.color]

describe('text with links', () => {
  const link = (id: string, text: string, over: Partial<Run> = {}): Run => ({ id, text, intent: { event: 'test/ui', action: id }, style: { color: '#0000ff' }, stateStyles: { hover: { color: '#ff0000' }, active: { color: '#00ff00' } }, ...over })
  const surface = (runs: Run[], width = 90, scale?: number) => {
    const text: Node = { id: 'note', kind: 'Text', visible: true, bounds: { x: 100, y: 50, width: width * (scale ?? 1), height: 48 * (scale ?? 1) }, style: { fontSize: 20, lineHeight: 24, color: '#111111', ...(scale ? { scale: { x: scale, y: scale } } : {}) }, text: runs.map(run => run.text).join(''), runs }
    const root: Node = { id: 'root', kind: 'Button', visible: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, style: {}, intent: { event: 'test/ui', action: 'behind' }, children: [text] }
    const base = emptySceneView()
    return { ...base, ui: { ...base.ui, overlays: { menu: { visible: true, surface: { key: 'key/menu', root } } } } } as QuaViewProjection
  }
  const plugins = () => [createInputSceneRendererPlugin(), createQuiSceneRendererPlugin({ surfaceKeyPrefixes: ['key/'] })]

  it('breaks lines with the fonts of the host, and again once another font arrives', async () => {
    let letter = 10
    const measureText = vi.fn((text: string, _style: { wrap?: boolean }) => ({ width: text.length * letter, height: 24, baseline: 18 }))
    const { host, pieces } = await start(surface([{ text: 'Go ' }, link('home', 'home now')]), plugins(), measureText)
    expect(measureText.mock.calls.every(([, style]) => style.wrap === false)).toBe(true)
    expect(pieces('note').map(place)).toEqual([['Go ', 0, 0, 30], ['home', 30, 0, 40], ['now', 0, 24, 30]])
    letter = 5
    sceneFontsChanged(host)
    await flush()
    expect(pieces('note').map(place)).toEqual([['Go ', 0, 0, 15], ['home now', 15, 0, 40]])
  })

  it('hovers, presses and activates a link on every line it takes, and lets the rest of the text through', async () => {
    const { pieces, pointer, sent } = await start(surface([{ text: 'Go ' }, link('home', 'home now')]), plugins(), text => ({ width: text.length * 10, height: 24 }))
    const colors = () => pieces('note').map(color)
    await pointer('move', 140, 60)
    expect(colors()).toEqual([['Go ', '#111111'], ['home', '#ff0000'], ['now', '#ff0000']])
    await pointer('down', 140, 60)
    expect(colors()[1]).toEqual(['home', '#00ff00'])
    // Down on one line and up on the other is still the same link.
    await pointer('up', 110, 85)
    expect(sent.splice(0)).toEqual(['home'])
    await pointer('down', 105, 60)
    expect(colors()[1]).toEqual(['home', '#0000ff'])
    await pointer('up', 105, 60)
    expect(sent.splice(0)).toEqual(['behind'])
  })

  it('finds links in scaled text', async () => {
    const { pointer, sent } = await start(surface([{ text: 'Go ' }, link('home', 'home')], 90, 2), plugins(), text => ({ width: text.length * 10, height: 24 }))
    await pointer('down', 100 + 60 + 70, 60)
    await pointer('up', 100 + 60 + 70, 60)
    expect(sent).toEqual(['home'])
  })

  it('ignores a disabled link', async () => {
    const { pieces, pointer, sent } = await start(surface([link('home', 'home', { accessibility: { disabled: true } })]), plugins(), text => ({ width: text.length * 10, height: 24 }))
    await pointer('move', 110, 60)
    await pointer('down', 110, 60)
    await pointer('up', 110, 60)
    expect(pieces('note').map(color)).toEqual([['home', '#0000ff']])
    expect(sent).toEqual([])
  })

  it('stops a controller once at each link, with a ring, and confirms it', async () => {
    const { pad, pieces, sent } = await start(surface([link('a', 'one two', { stateStyles: undefined }), { text: ' ' }, link('b', 'b')], 40), plugins(), text => ({ width: text.length * 10, height: 24 }))
    const ringed = () => pieces('note').filter(node => node.boxStyle?.borderWidth === 2).map(node => node.text)
    await pad(13)
    await pad(13)
    expect(ringed()).toEqual(['one', 'two'])
    await pad(0)
    expect(sent.splice(0)).toEqual(['a'])
    await pad(13)
    expect(ringed()).toEqual(['b'])
    await pad(0)
    expect(sent).toEqual(['b'])
  })
})

describe('dialogue with mixed styles', () => {
  const say = (dialogue: Record<string, unknown>) => ({ ...emptySceneView(), dialogue: { visible: true, ...dialogue } }) as QuaViewProjection
  const rich = (...blocks: Record<string, unknown>[][]) => ({ kind: 'rich-text', blocks: blocks.map(spans => ({ spans })) })
  const plugins = () => [createDialogueSceneRendererPlugin()]

  it('draws & and < as written, with the style of each span', async () => {
    const { pieces } = await start(say({
      characterName: 'R&D',
      text: rich([{ text: 'a < b & ' }, { text: 'c > d', color: '#ff0000', fontWeight: 'bold', fontStyle: 'oblique', fontSize: '150%', textDecoration: 'underline' }], [{ text: '&amp;' }]),
    }), plugins())
    expect(pieces('dialogue-box').map(({ text, textStyle }) => [text, textStyle?.color, textStyle?.fontWeight, textStyle?.fontStyle, textStyle?.fontSize])).toEqual([
      ['R&D', '#ffffff', 700, undefined, 32],
      ['a < b & ', '#ffffff', undefined, undefined, 32],
      ['c > d', '#ff0000', 700, 'italic', 48],
      ['&amp;', '#ffffff', undefined, undefined, 32],
    ])
    const [speaker, start_, , last] = pieces('dialogue-box').map(node => node.transform.y!)
    expect(speaker).toBeLessThan(start_!)
    expect(start_).toBeLessThan(last!)
  })

  it('reuses its nodes as the text grows and drops them for plain text', async () => {
    const { host, pieces, show } = await start(say({ text: rich([{ text: 'He' }]) }), plugins())
    const [node] = pieces('dialogue-box')
    const box = node!.parent!
    await show(say({ text: rich([{ text: 'Hello ' }, { text: 'you', textDecoration: 'underline' }]) }))
    expect(pieces('dialogue-box').map(item => item.text)).toEqual(['Hello ', 'you'])
    expect(pieces('dialogue-box')[0]).toBe(node)
    const lines = () => [...host.nodesById.values()].filter(item => !item.destroyed && item.name?.includes(':line:'))
    expect(lines()).toHaveLength(1)
    await show(say({ text: rich([{ text: 'Hello ' }, { text: 'you' }]) }))
    expect(lines()).toHaveLength(0)
    await show(say({ text: 'Plain' }))
    expect(pieces('dialogue-box')).toEqual([])
    expect([box.destroyed, box.text]).toEqual([false, 'Plain'])
    await show(say({ text: rich([{ text: 'Rich' }]) }))
    expect([box.text, pieces('dialogue-box').map(item => item.text)]).toEqual(['', ['Rich']])
  })
})
