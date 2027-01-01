import type { NativeUiSurfaceNodeProjection as Node } from '@quajs/quaui/runtime'
import { createFakeCocosHost } from '@quajs/cocos-host/testing'
import { Pipeline } from '@quajs/pipeline'
import { Select } from '@quajs/quaui'
import { jsx } from '@quajs/quaui/jsx-runtime'
import { compileQuiTsxProjection } from '@quajs/quaui/runtime'
import { afterEach, describe, expect, it } from 'vitest'
import { QuaSceneRendererController } from '../src/controller'
import { emptySceneView } from '../src/defaults'
import { createInputSceneRendererPlugin } from '../src/plugins/input'
import { createQuiSceneRendererPlugin } from '../src/qui'

async function flush() {
  for (let i = 0; i < 200; i++) await Promise.resolve()
}

const intent = (action: string, value?: number) => ({ event: 'test/ui', action, ...(value === undefined ? {} : { metadata: { value } }) })
const parts = { progress: 'p', thumb: 't', value: 'v' }

function control(id: string, y: number, control: NonNullable<Node['control']>, over: Partial<Node> = {}): Node {
  return { id, kind: 'Box', visible: true, bounds: { x: 100, y, width: 200, height: 40 }, style: {}, control, ...over }
}

function volume(value: number, over?: Partial<Node>) {
  return control('volume', 0, { kind: 'range', options: [], selectedIndex: 0, parts, scale: { value, min: 0, max: 100, step: 10 }, change: intent('volume'), commit: intent('saved') }, over)
}

function quality(selectedIndex: number, over?: Partial<Node>) {
  return control('quality', 300, {
    kind: 'select',
    selectedIndex,
    parts: { value: 'label', chevron: 'chevron' },
    options: Array.from({ length: 12 }, (_, level) => ({ label: `Level ${level}`, intent: intent('quality', level) })),
  }, over)
}

const chevron: Node = { id: 'chevron', kind: 'Text', visible: true, bounds: { x: 270, y: 310, width: 20, height: 20 }, style: { shape: 'chevron-down' } }

function field(id: string, y: number, over: Record<string, unknown>) {
  return control(id, y, { kind: 'textField', value: '', multiline: false, change: intent(id), ...over } as Node['control'] & {})
}

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

async function fixture(children: Node[]) {
  const host = createFakeCocosHost()
  const pipeline = new Pipeline()
  const base = emptySceneView()
  const view = (children: Node[], visible = true) => ({
    ...base,
    ui: { ...base.ui, visible, overlays: { form: { visible: true, interactive: true, surface: { key: 'form', root: { id: 'form', kind: 'Panel', visible: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, style: {}, children } as Node } } } },
  })
  const log: string[] = []
  pipeline.on('test/ui', ({ event }) => {
    const { action, elementId, metadata, surfaceKey } = event.payload as Record<string, any>
    expect([elementId, surfaceKey]).toEqual(['form', 'form'])
    log.push(metadata?.value === undefined ? action : `${action} ${metadata.value}`)
  })
  const renderer = new QuaSceneRendererController({ host, pipeline, initialView: view(children), plugins: [
    createInputSceneRendererPlugin(),
    createQuiSceneRendererPlugin({ surfaceKeys: ['form'] }),
  ] })
  await renderer.start()
  await flush()
  cleanups.push(() => renderer.destroy())
  const pointer = async (phase: 'down' | 'move' | 'up' | 'wheel', x: number, y: number, metadata?: Record<string, unknown>) => {
    await host.emitInput({ kind: 'pointer', phase, x, y, metadata })
    await flush()
  }
  const nodes = () => [...host.nodesById.values()].filter(node => !node.destroyed)
  return {
    host,
    pointer,
    show: async (children: Node[], visible?: boolean) => {
      renderer.setView(view(children, visible))
      await flush()
    },
    sent: () => log.splice(0),
    click: async (x: number, y: number) => {
      await pointer('down', x, y)
      await pointer('up', x, y)
    },
    key: async (key: string, over: Record<string, unknown> = {}) => {
      await host.emitInput({ kind: 'keyboard', phase: 'down', key, code: key, ...over })
      await flush()
    },
    pad: async (button: number) => {
      await host.emitInput({ kind: 'gamepad', phase: 'down', metadata: { button } })
      await host.emitInput({ kind: 'gamepad', phase: 'up', metadata: { button } })
      await flush()
    },
    options: () => nodes().filter(node => node.kind === 'select-option').map(node => node.text),
    node: (name: string) => nodes().find(node => node.name === name),
    chevron: () => nodes().find(node => node.name === 'chevron')?.boxStyle?.shape,
  }
}

const [CONFIRM, CANCEL, DOWN, LEFT, RIGHT] = [0, 1, 13, 14, 15]

describe('form controls in scene hosts', () => {
  it('reports a slider while it is dragged and once it rests', async () => {
    const ui = await fixture([volume(20)])
    await ui.pointer('down', 200, 20)
    await ui.pointer('move', 203, 20)
    // The engine projects the first step while the drag goes on.
    await ui.show([volume(50)])
    // Past the control, and past the stage.
    await ui.pointer('move', 260, 700)
    await ui.pointer('move', 9000, 700)
    await ui.pointer('up', 9000, 700)
    expect(ui.sent()).toEqual(['volume 50', 'volume 80', 'volume 100', 'saved 100'])
    await ui.pointer('move', 150, 20)
    expect(ui.sent()).toEqual([])
  })

  it('ends a drag with the window, and drops it with its slider', async () => {
    const ui = await fixture([volume(20)])
    await ui.pointer('down', 200, 20)
    await ui.host.emitInput({ kind: 'focus', phase: 'blur' })
    await flush()
    expect(ui.sent()).toEqual(['volume 50', 'saved 50'])
    await ui.pointer('down', 260, 20)
    await ui.show([])
    await ui.pointer('up', 260, 20)
    expect(ui.sent()).toEqual(['volume 80'])
    await ui.show([volume(20, { accessibility: { disabled: true } })])
    await ui.click(260, 20)
    await ui.show([volume(20)])
    await ui.pointer('down', 260, 20, { button: 2 })
    expect(ui.sent()).toEqual([])
  })

  it('scrolls an open select and keeps it open across projections', async () => {
    const ui = await fixture([volume(20), quality(0), chevron])
    await ui.click(150, 320)
    expect(ui.options()).toHaveLength(8)
    expect(ui.chevron()).toBe('chevron-up')
    for (let i = 0; i < 9; i++) await ui.pointer('wheel', 150, 320, { deltaY: 40 })
    expect(ui.options()[0]).toBe('Level 2')
    await ui.show([volume(30), quality(0), chevron])
    expect(ui.options()[0]).toBe('Level 2')
    expect(ui.chevron()).toBe('chevron-up')
    await ui.key('Enter')
    expect(ui.sent()).toEqual(['quality 9'])
    expect(ui.options()).toEqual([])
    expect(ui.chevron()).toBe('chevron-down')
  })

  it('draws the arrow of a select without children as a shape', async () => {
    const { root } = compileQuiTsxProjection(jsx(Select, { id: 'speed', options: ['Slow', 'Fast'], selectedIndex: 1, onChange: 'speed', style: { width: 200, height: 40, fontSize: 20, color: '#aabbcc' } }))
    const ui = await fixture([root!])
    const arrow = () => ui.node('speed:select-chevron')
    expect(ui.node('speed:select-value')?.text).toBe('Fast')
    expect(arrow()?.text).toBeUndefined()
    expect(arrow()?.boxStyle).toMatchObject({ shape: 'chevron-down', backgroundColor: '#aabbcc' })
    expect(arrow()?.transform).toMatchObject({ width: 10, height: 6 })
    await ui.click(100, 20)
    expect(ui.options()).toEqual(['Slow', 'Fast'])
    expect(arrow()?.boxStyle?.shape).toBe('chevron-up')
  })

  it('keeps an arrow that is authored as text', async () => {
    const ui = await fixture([quality(0), { ...chevron, text: '⌄', style: {} }])
    await ui.click(150, 320)
    expect(ui.options()).toHaveLength(8)
    expect(ui.node('chevron')?.text).toBe('⌄')
    expect(ui.chevron()).toBeUndefined()
  })

  it('sends nothing for a file picker, which has no chooser here', async () => {
    const picker = control('files', 100, { kind: 'file', change: intent('picked'), cancel: intent('cancelled') }, { kind: 'Button', text: 'Add' })
    const ui = await fixture([picker])
    await ui.click(150, 120)
    await ui.pad(CONFIRM)
    expect(ui.sent()).toEqual([])
  })

  it('lets the pointer through a backdrop with no pointer events', async () => {
    const backdrop: Node = { id: 'tint', kind: 'Backdrop', visible: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, style: {} }
    const ui = await fixture([quality(0), backdrop])
    await ui.click(150, 320)
    expect(ui.options()).toEqual([])
    await ui.show([quality(0), { ...backdrop, pointerEventsNone: true }])
    await ui.click(150, 320)
    expect(ui.options()).toHaveLength(8)
  })

  it('closes a select that is gone, disabled or hidden', async () => {
    const ui = await fixture([quality(0)])
    for (const [children, visible] of [[[]], [[quality(0, { accessibility: { disabled: true } })]], [[quality(0)], false]] as [Node[], boolean?][]) {
      await ui.show([quality(0)])
      await ui.click(150, 320)
      expect(ui.options()).toHaveLength(8)
      await ui.show(children, visible)
      expect(ui.options()).toEqual([])
    }
  })

  it('sends nothing for the current option, and keeps its keys from the surface', async () => {
    const ui = await fixture([quality(1, { events: { keyDown: intent('key') } })])
    await ui.click(150, 320)
    await ui.key('End')
    await ui.key('Home')
    await ui.key('ArrowDown')
    await ui.key(' ')
    expect(ui.options()).toEqual([])
    expect(ui.sent()).toEqual([])
    await ui.key('x')
    expect(ui.sent()).toEqual(['key'])
  })

  it('steps sliders and opens selects from a controller', async () => {
    const ui = await fixture([volume(90), quality(0)])
    await ui.pad(DOWN)
    await ui.pad(RIGHT)
    await ui.show([volume(100), quality(0)])
    await ui.pad(RIGHT)
    expect(ui.sent()).toEqual(['volume 100', 'saved 100'])
    await ui.pad(DOWN)
    await ui.pad(LEFT)
    await ui.pad(RIGHT)
    expect(ui.sent()).toEqual(['quality 1'])
    await ui.pad(CONFIRM)
    expect(ui.options()).toHaveLength(8)
    await ui.pad(DOWN)
    await ui.pad(DOWN)
    expect(ui.sent()).toEqual([])
    await ui.pad(CONFIRM)
    expect(ui.sent()).toEqual(['quality 2'])
    await ui.pad(CONFIRM)
    await ui.pad(CANCEL)
    expect(ui.options()).toEqual([])
    expect(ui.sent()).toEqual([])
  })

  it('keeps text to what its field accepts', async () => {
    const ui = await fixture([
      field('pin', 0, { type: 'password', value: '123', maxLength: 4 }),
      field('amount', 100, { type: 'number', value: '1', max: 2 }),
      field('serial', 200, { value: 'QUA', readOnly: true, submit: intent('copy') }),
      field('notes', 400, { value: 'a', multiline: true }),
    ])
    await ui.click(150, 20)
    await ui.key('4')
    await ui.key('Process', { metadata: { text: '456' } })
    await ui.key('Backspace')
    expect(ui.sent()).toEqual(['pin 1234', 'pin 1234', 'pin 12'])
    await ui.click(150, 120)
    await ui.key('x')
    await ui.key('5')
    await ui.key('ArrowUp')
    expect(ui.sent()).toEqual(['amount 15', 'amount 2'])
    await ui.click(150, 220)
    await ui.key('x')
    await ui.key('Backspace')
    await ui.key('Enter')
    expect(ui.sent()).toEqual(['copy QUA'])
    await ui.click(150, 420)
    await ui.key('Enter')
    expect(ui.sent()).toEqual(['notes a\n'])
  })
})
