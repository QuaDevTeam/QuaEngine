import type { NativeUiSurfaceNodeProjection as Node } from '@quajs/quaui/runtime'
import { createFakeCocosHost } from '@quajs/cocos-host/testing'
import { Pipeline } from '@quajs/pipeline'
import { describe, expect, it, vi } from 'vitest'
import { QuaSceneRendererController } from '../src/controller'
import { emptySceneView } from '../src/defaults'
import { createQuiSceneRendererPlugin } from '../src/qui'

async function flush() {
  for (let i = 0; i < 200; i++) await Promise.resolve()
}

function button(over: Partial<Node> = {}): Node {
  return {
    id: 'save',
    kind: 'Button',
    visible: true,
    bounds: { x: 100, y: 100, width: 200, height: 60 },
    style: { backgroundColor: '#000000' },
    stateStyles: {
      hover: { bounds: { x: 100, y: 80, width: 200, height: 60 }, style: { backgroundColor: '#646464' } },
    },
    transitions: [{ property: 'all', durationMs: 100, delayMs: 0, easing: 'linear' }],
    intent: { event: 'test/save', action: 'save' },
    children: [{ id: 'label', kind: 'Text', visible: true, bounds: { x: 110, y: 110, width: 100, height: 30 }, text: 'Save', style: {} }],
    ...over,
  }
}

async function fixture(root: Node) {
  const host = createFakeCocosHost()
  const frames = new Map<number, (time: number) => void>()
  let time = 1000
  let sequence = 0
  host.runtime.now = () => time
  host.scheduler.requestFrame = (callback) => {
    frames.set(++sequence, callback)
    return sequence
  }
  host.scheduler.cancelFrame = (handle) => {
    frames.delete(handle)
  }
  const pipeline = new Pipeline()
  const view = emptySceneView()
  const show = (next: Node, key = 'test') => ({ ...view, ui: { ...view.ui, overlays: { test: { visible: true, surface: { key, root: next } } } } })
  const renderer = new QuaSceneRendererController({ host, pipeline, initialView: show(root), plugins: [createQuiSceneRendererPlugin({ surfaceKeys: ['test', 'other'] })] })
  await renderer.start()
  await flush()
  return {
    host,
    pipeline,
    renderer,
    frames,
    find: (id: string) => [...host.nodesById.values()].find(node => node.name === id && !node.destroyed)!,
    pointer: async (phase: 'move' | 'down' | 'up', x: number, y: number) => {
      await host.emitInput({ kind: 'pointer', phase, x, y })
      await flush()
    },
    at: (next: number) => {
      time = 1000 + next
      const callbacks = [...frames.values()]
      frames.clear()
      callbacks.forEach(callback => callback(time))
    },
    async project(next: Node, key?: string) {
      renderer.setView(show(next, key))
      await flush()
    },
  }
}

describe('qui transitions in scene hosts', () => {
  it('runs hover transitions on the host clock, moves children and stops at rest', async () => {
    const { host, renderer, frames, find, pointer, at } = await fixture(button())
    expect(frames.size).toBe(0)
    const save = find('save')
    const label = find('label')
    const text = vi.spyOn(host.nodes, 'setNodeText')
    await pointer('move', 150, 130)
    expect(save.transform.y).toBe(100)
    expect(frames.size).toBe(1)
    at(50)
    expect(find('save')).toBe(save)
    expect(save.transform.y).toBeCloseTo(90)
    expect(save.boxStyle?.backgroundColor).toBe('#323232')
    // The label is a host child, so it follows without being painted again.
    expect(label.parent).toBe(save)
    expect(label.transform).toMatchObject({ x: 10, y: 10 })
    expect(text).not.toHaveBeenCalled()
    at(120)
    expect(save.transform.y).toBe(80)
    expect(save.boxStyle?.backgroundColor).toBe('#646464')
    expect(frames.size).toBe(0)
    await renderer.destroy()
  })

  it('paints the last frame of a transition shorter than a host frame', async () => {
    const { renderer, frames, find, pointer, at } = await fixture(button({ transitions: [{ property: 'all', durationMs: 5, delayMs: 0, easing: 'linear' }] }))
    await pointer('move', 150, 130)
    at(16)
    expect(find('save').transform.y).toBe(80)
    expect(frames.size).toBe(0)
    await renderer.destroy()
  })

  it('keeps hover, press and running transitions when the surface is projected again', async () => {
    const { pipeline, renderer, frames, find, pointer, at, project } = await fixture(button())
    const saved = vi.fn()
    pipeline.on('test/save', saved)
    await pointer('move', 150, 130)
    at(50)
    await pointer('down', 150, 130)
    const before = find('save')
    await project(button({ children: [] }))
    const after = find('save')
    expect(after).not.toBe(before)
    expect(after.transform.y).toBeCloseTo(90)
    at(75)
    expect(after.transform.y).toBeCloseTo(85)
    await pointer('up', 150, 130)
    expect(saved).toHaveBeenCalledTimes(1)
    at(200)
    expect(after.transform.y).toBe(80)
    expect(frames.size).toBe(0)
    await renderer.destroy()
  })

  it('animates new projections of a surface but not a different surface', async () => {
    const { renderer, find, project, at, frames } = await fixture(button())
    await project(button({ style: { backgroundColor: '#c8c8c8' } }))
    at(50)
    expect(find('save').boxStyle?.backgroundColor).toBe('#646464')
    await project(button({ style: { backgroundColor: '#ffffff' } }), 'other')
    expect(find('save').boxStyle?.backgroundColor).toBe('#ffffff')
    at(60)
    expect(frames.size).toBe(0)
    await renderer.destroy()
  })

  it('prefers active over focus and hover', async () => {
    const states = { hover: '#111111', focus: '#222222', active: '#333333' }
    const bounds = { x: 100, y: 100, width: 200, height: 60 }
    const { renderer, find, pointer } = await fixture(button({
      kind: 'TextField',
      control: { kind: 'textField', value: '', multiline: false } as Node['control'],
      transitions: undefined,
      stateStyles: Object.fromEntries(Object.entries(states).map(([state, backgroundColor]) => [state, { bounds, style: { backgroundColor } }])),
    }))
    const color = () => find('save').boxStyle?.backgroundColor
    await pointer('move', 150, 130)
    expect(color()).toBe(states.hover)
    await pointer('down', 150, 130)
    expect(color()).toBe(states.active)
    await pointer('up', 150, 130)
    expect(color()).toBe(states.focus)
    await renderer.destroy()
  })

  it('scales children and reports pointer positions before the scale', async () => {
    const child: Node = {
      id: 'child',
      kind: 'Button',
      visible: true,
      bounds: { x: 120, y: 110, width: 50, height: 20 },
      events: { pointerDown: { event: 'test/down', action: 'down' } },
      intent: { event: 'test/child', action: 'child' },
    }
    const { pipeline, renderer, find, pointer } = await fixture({
      id: 'card',
      kind: 'Panel',
      visible: true,
      bounds: { x: 100, y: 100, width: 400, height: 200 },
      style: { scale: { x: 2, y: 2 } },
      children: [child],
    })
    const down = vi.fn()
    pipeline.on('test/down', down)
    expect(find('card').transform).toMatchObject({ x: 100, y: 100, width: 200, height: 100, scaleX: 2, scaleY: 2 })
    expect(find('child').transform).toMatchObject({ x: 20, y: 10, width: 50, height: 20 })
    // Painted at 140,120 and 100 by 40.
    await pointer('down', 160, 130)
    expect(down.mock.calls[0]?.[0].event.payload).toMatchObject({ x: 10, y: 5 })
    await renderer.destroy()
  })

  it('turns a node about its corner and reports pointer positions in it', async () => {
    const { pipeline, renderer, find, pointer } = await fixture({
      id: 'hinge',
      kind: 'Panel',
      visible: true,
      // 200 by 60 at 300,100 turned by 90 degrees about its left top corner.
      bounds: { x: 170, y: 170, width: 200, height: 60 },
      style: { rotateDeg: 90, transformOrigin: { x: 0, y: 0 } },
      children: [{ id: 'tab', kind: 'Button', visible: true, bounds: { x: 290, y: 180, width: 60, height: 20 }, style: { scale: { x: 2, y: 2 } }, intent: { event: 'test/tab', action: 'tab' }, events: { pointerDown: { event: 'test/down', action: 'down' } } }],
    })
    const down = vi.fn()
    pipeline.on('test/down', down)
    const { transform } = find('hinge')
    expect(transform).toMatchObject({ width: 200, height: 60, rotation: 90, blur: 0 })
    expect([transform.x, transform.y]).toEqual([expect.closeTo(300), expect.closeTo(100)])
    expect(find('tab').transform).toMatchObject({ x: 120, y: 10, width: 30, height: 10, rotation: 0 })
    // The tab hangs from 290,220 down to 270,280.
    await pointer('down', 280, 230)
    expect(down.mock.calls[0]?.[0].event.payload).toMatchObject({ x: expect.closeTo(5), y: expect.closeTo(5) })
    await pointer('up', 280, 230)
    await pointer('down', 300, 190)
    expect(down).toHaveBeenCalledTimes(1)
    await renderer.destroy()
  })

  it('repaints everything in a node whose filter changes', async () => {
    const dim = (value: number) => ({ filter: [{ name: 'brightness' as const, value }] })
    const root = button({
      style: { backgroundColor: '#ffffff', ...dim(1) },
      stateStyles: { hover: { bounds: { x: 100, y: 100, width: 200, height: 60 }, style: { backgroundColor: '#ffffff', ...dim(0.5) } } },
      children: [{ id: 'label', kind: 'Text', visible: true, bounds: { x: 110, y: 110, width: 100, height: 30 }, text: 'Save', style: { color: '#ff0000' }, children: [
        { id: 'aside', kind: 'Box', visible: true, bounds: { x: 110, y: 110, width: 10, height: 10 }, style: { backgroundColor: '#00ff00' } },
      ] }],
    })
    const { host, renderer, find, pointer, at } = await fixture(root)
    const text = vi.spyOn(host.nodes, 'setNodeText')
    const colors = () => [find('save').boxStyle?.backgroundColor, text.mock.lastCall?.[2]?.color, find('aside').boxStyle?.backgroundColor]
    await pointer('move', 150, 130)
    at(50)
    expect(colors()).toEqual(['#bfbfbf', '#bf0000', '#00bf00'])
    at(100)
    expect(colors()).toEqual(['#808080', '#800000', '#008000'])
    // Leaving without a transition of its own repaints them too.
    text.mockClear()
    await pointer('move', 10, 10)
    at(250)
    expect(colors()).toEqual(['#ffffff', '#ff0000', '#00ff00'])
    await renderer.destroy()
  })

  it('cancels its frame when the renderer is destroyed', async () => {
    const { renderer, frames, pointer } = await fixture(button())
    await pointer('move', 150, 130)
    expect(frames.size).toBe(1)
    await renderer.destroy()
    expect(frames.size).toBe(0)
  })
})
