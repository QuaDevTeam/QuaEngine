import type { NativeUiSurfaceNodeProjection as Node } from '@quajs/quaui/runtime'
import { readFileSync } from 'node:fs'
import { createFakeCocosHost } from '@quajs/cocos-host/testing'
import { Pipeline } from '@quajs/pipeline'
import { RenderToLogicEvents } from '@quajs/render-core'
import { afterEach, describe, expect, it } from 'vitest'
import { QuaSceneRendererController } from '../src/controller'
import { emptySceneView } from '../src/defaults'
import { createInputSceneRendererPlugin } from '../src/plugins/input'
import { createQuiSceneRendererPlugin } from '../src/qui'

interface Step extends Record<string, unknown> {
  show?: string | Record<string, string> | null
  press?: [number, number]
  move?: [number, number]
  release?: [number, number]
  tick?: number
  cancel?: true
  wheel?: [number, number]
  by?: [number, number]
  key?: string
  on?: string
  shift?: boolean
  button?: number
  pointer?: number
  time?: number
  touch?: boolean
  sent?: [string, string, Record<string, unknown>?][]
}
const { surfaces, sequences } = JSON.parse(readFileSync(new URL('../../../quaui/test/fixtures/pointer.json', import.meta.url), 'utf8')) as { surfaces: Record<string, Node>, sequences: Record<string, Step[]> }
const SESSION = ['wheel', 'contextMenu', 'doubleClick', 'dragStart', 'drag', 'dragEnd', 'dragEnter', 'dragLeave', 'drop']

/** Nodes that get a key in some sequence. A binding makes them focusable. */
const keyed = new Set(Object.values(sequences).flat().map(step => step.on))

/** Names the node in every intent, which a payload leaves out. */
function named(node: Node): Node {
  const mark = <T>(value: T): T => value && typeof value === 'object'
    ? ('action' in value
        ? { ...value, metadata: { ...(value as { metadata?: object }).metadata, on: node.id } }
        : Object.fromEntries(Object.entries(value).map(([key, value]) => [key, mark(value)]))) as T
    : value
  return {
    ...node,
    intent: mark(node.intent),
    events: mark({ ...node.events, ...(keyed.has(node.id) ? { keyDown: { event: 'ui/intent', action: 'key' } } : {}) }),
    children: node.children?.map(named),
  }
}

async function flush() {
  for (let i = 0; i < 60; i++) await Promise.resolve()
}

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

async function fixture(options: Parameters<typeof createInputSceneRendererPlugin>[0] = {}) {
  const host = createFakeCocosHost()
  const pipeline = new Pipeline()
  let time = 0
  let handle = 0
  const timers = new Map<number, { at: number, run: () => void }>()
  host.runtime.now = () => time
  host.scheduler.setTimeout = (run, ms) => {
    timers.set(++handle, { at: time + ms, run })
    return handle
  }
  host.scheduler.clearTimeout = handle => void timers.delete(handle)
  const base = emptySceneView()
  const log: { id: string, action: string, elementId: string, metadata: Record<string, any> }[] = []
  const commands: string[] = []
  const clicks: unknown[] = []
  pipeline.on('ui/intent', ({ event }) => {
    const { action, elementId, metadata = {} } = event.payload as { action: string, elementId: string, metadata?: Record<string, any> }
    log.push({ action, elementId, metadata, id: `${elementId === 'ui' ? '' : elementId}${metadata.on}` })
  })
  pipeline.on(RenderToLogicEvents.USER_INPUT_COMMAND, ({ event }) => void commands.push((event.payload as { command: string }).command))
  pipeline.on(RenderToLogicEvents.USER_CLICK, ({ event }) => void clicks.push(event.payload))
  const renderer = new QuaSceneRendererController({ host, pipeline, initialView: base, plugins: [
    createInputSceneRendererPlugin(options),
    createQuiSceneRendererPlugin({ surfaceKeyPrefixes: ['key/'] }),
  ] })
  await renderer.start()
  await flush()
  cleanups.push(() => renderer.destroy())
  const show = async (roots: Record<string, Node>) => {
    renderer.setView({ ...base, ui: { ...base.ui, overlays: Object.fromEntries(Object.entries(roots).map(([id, root], zIndex) =>
      [id, { visible: true, zIndex, surface: { key: `key/${id}`, root: named(root) } }])) } })
    await flush()
  }
  const emit = async (event: Parameters<typeof host.emitInput>[0]) => {
    await host.emitInput(event)
    await flush()
  }
  return {
    host,
    pipeline,
    commands,
    clicks,
    show,
    emit,
    /** What was sent since the last call. */
    sent: () => log.splice(0),
    pointer: (phase: 'down' | 'move' | 'up' | 'wheel', x: number, y: number, metadata?: Record<string, unknown>) => emit({ kind: 'pointer', phase, x, y, metadata }),
    async wait(until: number) {
      time = until
      for (const [handle, { at, run }] of [...timers]) {
        if (at <= time && timers.delete(handle))
          run()
      }
      await flush()
    },
  }
}

const rounded = (value: unknown) => typeof value === 'number' ? Math.round(value * 1e6) / 1e6 + 0 : value

describe('shared pointer sequences in scene hosts', () => {
  for (const [name, steps] of Object.entries(sequences)) {
    it(name, async () => {
      const ui = await fixture()
      let shown: Record<string, Node> = {}
      for (const [index, step] of steps.entries()) {
        const at = `step ${index + 1}: ${JSON.stringify(step)}`
        const metadata = { button: step.button, pointerId: step.pointer, pointerType: step.touch ? 'touch' : 'mouse' }
        if (step.time !== undefined)
          await ui.wait(step.time)
        if ('show' in step) {
          shown = step.show == null ? {} : typeof step.show === 'string' ? { ui: surfaces[step.show]! } : Object.fromEntries(Object.entries(step.show).map(([id, name]) => [id, surfaces[name]!]))
          await ui.show(shown)
        }
        else if (step.press) {
          await ui.pointer('down', ...step.press, metadata)
        }
        else if (step.move) {
          await ui.pointer('move', ...step.move, metadata)
        }
        else if (step.release) {
          await ui.pointer('up', ...step.release, metadata)
        }
        else if (step.tick !== undefined) {
          await ui.wait(step.tick)
        }
        else if (step.cancel) {
          await ui.emit({ kind: 'focus', phase: 'blur' })
        }
        else if (step.wheel) {
          // The sequences leave the viewport where it was, and the session does not turn the wheel itself.
          await ui.show({})
          await ui.show(shown)
          await ui.pointer('wheel', ...step.wheel, { deltaX: step.by![0], deltaY: step.by![1], shift: step.shift })
        }
        else if (step.key) {
          if (step.on)
            await ui.pipeline.emit('native-ui/focus', { elementId: 'ui', nodeId: step.on })
          await ui.emit({ kind: 'keyboard', phase: 'down', key: step.key, code: step.key, metadata: { shift: step.shift } })
        }
        const sent = ui.sent().filter(({ action }) => SESSION.includes(action))
        const expected = (step.sent ?? []).map(([id, event, data]) =>
          [id, event, data && step.wheel && step.shift ? { ...data, deltaX: step.by![1], deltaY: 0 } : data] as const)
        expect(sent.map(({ action, id }) => [id, action]), at).toEqual(expected.map(([id, event]) => [id, event]))
        expected.forEach(([,, data = {}], index) =>
          expect(Object.fromEntries(Object.keys(data).map(key => [key, rounded(sent[index]!.metadata[key])])), at).toEqual(data))
      }
    })
  }
})

const intent = (action: string) => ({ event: 'ui/intent', action })
function box(id: string, x: number, y: number, over: Partial<Node> = {}): Node {
  return { id, kind: 'Box', visible: true, bounds: { x, y, width: 100, height: 100 }, style: {}, ...over }
}
/** A node that covers nothing itself. */
const root = (...children: Node[]) => box('root', 0, 0, { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, children })

describe('pointer input in scene hosts', () => {
  it('activates and advances with the primary button only', async () => {
    const ui = await fixture()
    await ui.show({ ui: root(box('open', 0, 0, { intent: intent('open') })) })
    for (const button of [2, 1]) {
      await ui.pointer('down', 50, 50, { button })
      await ui.pointer('up', 50, 50, { button })
      await ui.pointer('down', 500, 500, { button })
      await ui.pointer('up', 500, 500, { button })
    }
    expect(ui.sent()).toEqual([])
    expect(ui.commands).toEqual([])
    expect(ui.clicks).toEqual([])
    await ui.pointer('down', 50, 50)
    await ui.pointer('up', 50, 50)
    expect(ui.sent().map(({ action }) => action)).toEqual(['open'])
    expect(ui.commands).toEqual([])
    await ui.pointer('down', 500, 500, { button: 0 })
    expect(ui.commands).toEqual(['advance'])
  })

  it('lets an application bind the other buttons', async () => {
    const ui = await fixture({ bindings: [{ source: 'pointer', button: 2, command: 'ui:menu' }] })
    await ui.pointer('down', 500, 500, { button: 2 })
    expect(ui.commands).toEqual(['ui:menu'])
  })

  it('keeps the story still while a node uses the pointer', async () => {
    const ui = await fixture()
    await ui.show({ ui: root(box('grip', 0, 0, { events: { drag: intent('drag') } })) })
    await ui.pointer('down', 50, 50)
    await ui.pointer('move', 500, 500)
    await ui.pointer('up', 500, 500)
    expect(ui.sent().map(({ action }) => action)).toEqual(['drag'])
    expect(ui.commands).toEqual([])
  })

  it('gives the wheel to a node before the input bindings', async () => {
    const ui = await fixture({ bindings: [{ source: 'wheel', direction: 'up', command: 'ui:menu' }] })
    await ui.show({ ui: root(box('map', 0, 0, { events: { wheel: intent('zoom') } })) })
    await ui.pointer('wheel', 50, 50, { deltaY: -72 })
    expect(ui.sent()).toMatchObject([{ id: 'map', action: 'zoom', metadata: { deltaX: 0, deltaY: -72, stageX: 50 } }])
    expect(ui.commands).toEqual([])
    await ui.pointer('wheel', 500, 500, { deltaY: -72 })
    expect(ui.commands).toEqual(['ui:menu'])
  })

  it('uses Escape for a drag before anything else', async () => {
    const ui = await fixture()
    await ui.show({ ui: root(box('grip', 0, 0, { events: { dragEnd: intent('dragEnd') } })) })
    const escape = () => ui.emit({ kind: 'keyboard', phase: 'down', key: 'Escape', code: 'Escape' })
    await ui.pointer('down', 50, 50)
    await ui.pointer('move', 90, 50)
    await escape()
    expect(ui.sent()).toMatchObject([{ action: 'dragEnd', metadata: { cancelled: true } }])
    expect(ui.commands).toEqual([])
    await ui.emit({ kind: 'keyboard', phase: 'up', key: 'Escape', code: 'Escape' })
    await escape()
    expect(ui.commands).toEqual(['ui:cancel'])
  })

  it('passes a click through nodes that only listen to the pointer', async () => {
    const ui = await fixture()
    const events = { pointerEnter: intent('enter'), pointerLeave: intent('leave'), pointerDown: intent('down') }
    await ui.show({ ui: root(box('row', 100, 100, {
      intent: intent('open'),
      events,
      children: [box('icon', 110, 110, { bounds: { x: 110, y: 110, width: 20, height: 20 }, events: { pointerEnter: intent('enter') } }), box('grip', 170, 170, { bounds: { x: 170, y: 170, width: 20, height: 20 }, events: { drag: intent('drag') } })],
    })) })
    const did = () => ui.sent().map(({ action, id }) => `${id} ${action}`)
    await ui.pointer('move', 120, 120)
    expect(did()).toEqual(['row enter', 'icon enter'])
    await ui.pointer('down', 120, 120)
    await ui.pointer('up', 120, 120)
    expect(did()).toEqual(['row down', 'row open'])
    await ui.pointer('move', 180, 180)
    expect(did()).toEqual([])
    await ui.pointer('down', 180, 180)
    await ui.pointer('up', 180, 180)
    expect(did()).toEqual(['row down', 'row open'])
    await ui.pointer('move', 500, 500)
    expect(did()).toEqual(['row leave'])
  })

  it('paints the dragged node as pressed and no other as hovered', async () => {
    const ui = await fixture()
    const states = (x: number) => ({
      hover: { bounds: { x, y: 0, width: 100, height: 100 }, style: { backgroundColor: '#0000ff' } },
      active: { bounds: { x, y: 0, width: 100, height: 100 }, style: { backgroundColor: '#ff0000' } },
    })
    await ui.show({ ui: root(
      box('grip', 0, 0, { stateStyles: states(0), events: { drag: intent('drag') } }),
      box('other', 200, 0, { stateStyles: states(200), intent: intent('other') }),
    ) })
    const color = (id: string) => [...ui.host.nodesById.values()].find(node => node.name === id && !node.destroyed)?.boxStyle?.backgroundColor
    await ui.pointer('down', 50, 50)
    await ui.pointer('move', 250, 50)
    expect([color('grip'), color('other')]).toEqual(['#ff0000', undefined])
    await ui.pointer('up', 250, 50)
    expect([color('grip'), color('other')]).toEqual([undefined, '#0000ff'])
  })
})
