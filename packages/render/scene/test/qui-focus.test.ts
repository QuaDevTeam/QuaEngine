import type { NativeUiSurfaceNodeProjection as Node } from '@quajs/quaui/runtime'
import { createFakeCocosHost } from '@quajs/cocos-host/testing'
import { Pipeline } from '@quajs/pipeline'
import { RenderToLogicEvents } from '@quajs/render-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { QuaSceneRendererController } from '../src/controller'
import { emptySceneView } from '../src/defaults'
import { createInputSceneRendererPlugin } from '../src/plugins/input'
import { createQuiSceneRendererPlugin } from '../src/qui'

const RING = '#00ff00'
const PLAIN = '#000000'

async function flush() {
  for (let i = 0; i < 200; i++) await Promise.resolve()
}

function intent(action: string) {
  return { event: 'test/ui', action }
}

function box(id: string, x: number, y: number, over: Partial<Node> = {}): Node {
  return {
    id,
    kind: 'Button',
    visible: true,
    bounds: { x, y, width: 100, height: 40 },
    style: { backgroundColor: PLAIN },
    stateStyles: { 'focus-visible': { bounds: { x, y, width: 100, height: 40 }, style: { backgroundColor: RING } } },
    intent: intent(id),
    events: { focus: intent(`+${id}`), blur: intent(`-${id}`) },
    ...over,
  }
}

function panel(id: string, children: Node[], over: Partial<Node> = {}): Node {
  return { id, kind: 'Panel', visible: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, style: {}, children, ...over }
}

function field(id: string, x: number, y: number, over: Partial<Node> = {}) {
  return box(id, x, y, {
    kind: 'TextField',
    intent: undefined,
    control: { kind: 'textField', value: 'ab', multiline: false, change: intent('type') } as Node['control'],
    ...over,
  })
}

type Surfaces = Record<string, { root: Node, zIndex?: number, interactive?: boolean }>

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

async function fixture(surfaces: Surfaces) {
  const host = createFakeCocosHost()
  const pipeline = new Pipeline()
  const base = emptySceneView()
  const view = (surfaces: Surfaces, over: Record<string, unknown> = {}) => ({
    ...base,
    ...over,
    ui: { ...base.ui, overlays: Object.fromEntries(Object.entries(surfaces).map(([id, { root, ...overlay }]) =>
      [id, { visible: true, ...overlay, surface: { key: `key/${id}`, root } }])) },
  })
  const log: string[] = []
  const payloads: Record<string, unknown>[] = []
  pipeline.on('test/ui', ({ event }) => {
    const payload = event.payload as Record<string, any>
    log.push(`${payload.elementId}:${payload.action}${payload.metadata?.focusVisible ? '!' : ''}`)
    payloads.push(payload)
  })
  const renderer = new QuaSceneRendererController({ host, pipeline, initialView: view(surfaces), plugins: [
    createInputSceneRendererPlugin(),
    createQuiSceneRendererPlugin({ surfaceKeyPrefixes: ['key/'] }),
  ] })
  await renderer.start()
  await flush()
  cleanups.push(() => renderer.destroy())
  return {
    host,
    pipeline,
    payloads,
    show: async (surfaces: Surfaces, over?: Record<string, unknown>) => {
      renderer.setView(view(surfaces, over))
      await flush()
    },
    /** What was sent since the last call. */
    sent: () => log.splice(0),
    pointer: async (phase: 'down' | 'up', x: number, y: number) => {
      await host.emitInput({ kind: 'pointer', phase, x, y })
      await flush()
    },
    pad: async (button: number) => {
      await host.emitInput({ kind: 'gamepad', phase: 'down', metadata: { button } })
      await host.emitInput({ kind: 'gamepad', phase: 'up', metadata: { button } })
      await flush()
    },
    key: async (key: string, over: Record<string, unknown> = {}) => {
      await host.emitInput({ kind: 'keyboard', phase: 'down', key, code: key, ...over })
      await flush()
    },
    request: async (payload: Record<string, unknown>) => {
      await pipeline.emit('native-ui/focus', payload)
      await flush()
    },
    color: (id: string) => [...host.nodesById.values()].find(node => node.name === id && !node.destroyed)?.boxStyle?.backgroundColor,
  }
}

const DOWN = 13
const CONFIRM = 0

describe('focus in scene hosts', () => {
  it('focuses pressed controls without a ring and reports each change once', async () => {
    const ui = await fixture({ menu: { root: panel('root', [box('save', 100, 100), box('load', 300, 100)]) } })
    await ui.pointer('down', 150, 120)
    await ui.pointer('up', 150, 120)
    expect(ui.sent()).toEqual(['menu:+save', 'menu:save'])
    expect(ui.color('save')).toBe(PLAIN)
    await ui.pad(DOWN)
    expect(ui.sent()).toEqual(['menu:-save', 'menu:+load!'])
    expect(ui.color('load')).toBe(RING)
    await ui.pointer('down', 900, 900)
    expect(ui.sent()).toEqual(['menu:-load'])
    expect(ui.color('load')).toBe(PLAIN)
  })

  it('keeps focus across renders and while the window is in the background', async () => {
    const root = panel('root', [box('save', 100, 100), box('load', 300, 100)])
    const ui = await fixture({ menu: { root } })
    await ui.pad(DOWN)
    ui.sent()
    await ui.host.emitInput({ kind: 'focus', phase: 'blur' })
    await ui.host.emitInput({ kind: 'focus', phase: 'focus' })
    await ui.show({ menu: { root: panel('root', [box('load', 300, 100), box('save', 100, 100)]) } })
    expect(ui.sent()).toEqual([])
    expect(ui.color('save')).toBe(RING)
    await ui.show({ menu: { root: panel('root', [box('load', 300, 100)]) } })
    expect(ui.sent()).toEqual([])
    expect(ui.color('load')).toBe(PLAIN)
  })

  it('holds focus in a dialog, under a notice stacked over it, and returns it to the opener in another overlay', async () => {
    const hud = { root: panel('root', [box('open', 100, 100)]) }
    const dialog = { zIndex: 10, root: panel('dialog', [box('yes', 100, 400), box('no', 300, 400, { autoFocus: true })], { modal: true }) }
    const toast = { zIndex: 20, root: box('toast', 1500, 40) }
    const ui = await fixture({ hud, toast })
    await ui.pointer('down', 150, 120)
    await ui.pointer('up', 150, 120)
    ui.sent()
    await ui.show({ hud, toast, dialog })
    expect(ui.sent()).toEqual(['hud:-open', 'dialog:+no'])
    await ui.pointer('down', 1550, 60)
    await ui.pointer('up', 1550, 60)
    expect(ui.sent()).toEqual(['toast:toast'])
    await ui.pad(DOWN)
    await ui.pad(DOWN)
    await ui.pad(CONFIRM)
    expect(ui.sent()).toEqual(['dialog:-no', 'dialog:+yes!', 'dialog:-yes', 'dialog:+no!', 'dialog:no'])
    await ui.show({ hud, toast })
    expect(ui.sent()).toEqual(['hud:+open!'])
    expect(ui.color('open')).toBe(RING)
  })

  it('keeps the controller in an open dialog while the story offers choices', async () => {
    const choices = [{ id: 'read', text: 'Read', enabled: true }]
    const ui = await fixture({})
    const choice = vi.fn()
    ui.pipeline.on(RenderToLogicEvents.USER_CHOICE_SELECT, choice)
    await ui.show({ dialog: { root: panel('dialog', [box('yes', 100, 400)], { modal: true }) } }, { choices })
    await ui.pad(CONFIRM)
    expect(ui.sent()).toEqual(['dialog:+yes!', 'dialog:yes'])
    expect(choice).not.toHaveBeenCalled()
    await ui.show({ dialog: { root: panel('dialog', [box('yes', 100, 400)]) } }, { choices })
    await ui.pad(DOWN)
    await ui.pad(CONFIRM)
    expect(choice).toHaveBeenCalledTimes(1)
  })

  it('stops a controller on text fields, checkboxes and every radio', async () => {
    const radio = (id: string, x: number, checked: boolean) => box(id, x, 100, {
      kind: 'Radio',
      intent: undefined,
      control: { kind: 'radio', name: 'size', value: id, checked, change: intent('pick') } as Node['control'],
    })
    const ui = await fixture({ form: { root: panel('root', [
      field('name', 100, 100),
      box('agree', 250, 100, { kind: 'Checkbox', intent: undefined, control: { kind: 'checkbox', checked: false, change: intent('agree') } as Node['control'] }),
      radio('small', 400, true),
      radio('large', 550, false),
    ]) } })
    for (let i = 0; i < 4; i++) {
      await ui.pad(DOWN)
      await ui.pad(CONFIRM)
    }
    expect(ui.sent()).toEqual([
      'form:+name!',
      'form:-name',
      'form:+agree!',
      'form:agree',
      'form:-agree',
      'form:+small!',
      'form:-small',
      'form:+large!',
      'form:pick',
    ])
  })

  it('sends keys to the innermost binding around the focus, and to a dialog with no focus in it', async () => {
    const dialog = (children: Node[]) => ({ dialog: { root: panel('dialog', children, { modal: true, events: { keyDown: intent('key') } }) } })
    const ui = await fixture(dialog([field('name', 100, 100), box('own', 300, 100, { events: { keyDown: intent('own-key') } })]))
    await ui.key('Escape', { repeat: true, metadata: { shift: true } })
    expect(ui.sent()).toEqual(['dialog:key'])
    expect(ui.payloads.at(-1)!.metadata).toEqual({ key: 'Escape', code: 'Escape', shift: true, ctrl: false, alt: false, meta: false, repeat: true })
    await ui.pointer('down', 150, 120)
    await ui.key('c')
    expect(ui.sent()).toEqual(['dialog:+name!', 'dialog:key', 'dialog:type'])
    expect(ui.payloads.at(-1)).toMatchObject({ value: 'abc', surfaceKey: 'key/dialog' })
    await ui.pointer('down', 350, 120)
    await ui.key('c')
    expect(ui.sent()).toEqual(['dialog:-name', 'dialog:own-key'])
  })

  it('moves focus on native-ui/focus', async () => {
    const ui = await fixture({ a: { root: panel('root', [box('one', 100, 100)]) }, b: { root: panel('root', [box('two', 300, 100)]) } })
    await ui.request({ elementId: 'b', nodeId: 'two' })
    await ui.request({ elementId: 'b', nodeId: 'missing' })
    await ui.request({ elementId: 'gone', nodeId: 'two' })
    await ui.request({ elementId: 'a' })
    expect(ui.sent()).toEqual(['b:+two!'])
    await ui.request({ elementId: 'b' })
    expect(ui.sent()).toEqual(['b:-two'])
  })

  it('sends the focus intents of a render that a newer view replaced', async () => {
    const ui = await fixture({})
    const root = panel('root', [box('save', 100, 100, { autoFocus: true })])
    // Replaced while it paints, after focus has already moved.
    const paint = vi.spyOn(ui.host.nodes, 'createNode').mockImplementationOnce((...args) => {
      void ui.show({ menu: { root: panel('root', [box('save', 120, 100, { autoFocus: true })]) } })
      paint.mockRestore()
      return ui.host.nodes.createNode(...args)
    })
    await ui.show({ menu: { root } })
    await flush()
    expect(ui.sent()).toEqual(['menu:+save!'])
    expect(ui.color('save')).toBe(RING)
  })
})
