import type { NativeUiSurfaceNodeProjection as Node } from '@quajs/quaui/runtime'
import { Pipeline } from '@quajs/pipeline'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createQuiWebOverlayHost, createQuiWebSurface } from '../src/qui'
import { navigateQuiGamepad } from '../src/qui/gamepad'

const bounds = { x: 0, y: 0, width: 100, height: 40 }
const node = (id: string, extra: Partial<Node> = {}): Node => ({ id, kind: 'Panel', visible: true, bounds, ...extra })
const intent = (action: string) => ({ event: 'ui/intent', action })
const button = (id: string, extra: Partial<Node> = {}) => node(id, { kind: 'Button', intent: intent(id), events: { focus: intent(`+${id}`), blur: intent(`-${id}`) }, ...extra })

const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach(cleanup => cleanup())
  vi.restoreAllMocks()
})

function mount() {
  const container = document.createElement('div')
  document.body.append(container)
  cleanups.push(() => container.remove())
  return container
}

function recorder(pipeline: Pipeline) {
  const sent: string[] = []
  pipeline.on('ui/intent', ({ event }) => {
    const { elementId, action } = event.payload as Record<string, string>
    sent.push(`${elementId}:${action}`)
  })
  return async () => {
    await new Promise(resolve => setTimeout(resolve))
    return sent.splice(0)
  }
}

/** Every element is painted at its own place, so that hit tests find it. */
function paintApart() {
  const painted: Element[] = []
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (!painted.includes(this))
      painted.push(this)
    const at = painted.indexOf(this)
    return { left: at, right: at, top: 0, bottom: 0, x: at, y: 0, width: 0, height: 0, toJSON: () => '' }
  })
  document.elementFromPoint = x => painted[x] ?? null
}

describe('controller navigation on Web', () => {
  function screen() {
    paintApart()
    const container = mount()
    const pipeline = new Pipeline()
    const host = createQuiWebOverlayHost({ container, pipeline, surfaceKeyPrefixes: ['key/'] })
    cleanups.push(() => host.dispose())
    return {
      pipeline,
      sent: recorder(pipeline),
      press: (command: 'choice:next' | 'choice:previous' | 'choice:confirm', storyChoices = false, button?: number) =>
        navigateQuiGamepad(pipeline, { command, device: 'gamepad', source: 'test', metadata: { button } }, storyChoices),
      show: (overlays: Record<string, { root: Node, zIndex?: number }>) => host.update({
        layout: { preset: 'landscape', height: 1080, aspectRatio: 16 / 9, minAspectRatio: 4 / 3, maxAspectRatio: 21 / 9 },
        plugins: {},
        ui: { visible: true, overlays: Object.fromEntries(Object.entries(overlays).map(([id, { root, zIndex }]) => [id, { zIndex, surface: { key: `key/${id}`, root } }])) },
      } as any),
    }
  }

  it('stops on every kind of control, whatever role it was given', async () => {
    const ui = screen()
    ui.show({ form: { root: node('root', { children: [
      button('item', { role: 'menuitem' }),
      node('name', { kind: 'TextField', control: { kind: 'textField', value: 'ab', multiline: false, change: intent('type') } as Node['control'] }),
      node('agree', { kind: 'Checkbox', control: { kind: 'checkbox', checked: false, change: intent('agree') } as Node['control'] }),
      node('log', { kind: 'Scroll', children: [node('line', { kind: 'Text', text: 'Read only' })] }),
      button('off', { accessibility: { disabled: true } }),
    ] }) } })
    const stops: (string | undefined)[] = []
    for (let i = 0; i < 4; i++) {
      expect(ui.press('choice:next')).toBe(true)
      stops.push((document.activeElement as HTMLElement).dataset.quiId)
      ui.press('choice:confirm')
    }
    expect(stops).toEqual(['item', 'name', 'agree', 'item'])
    expect(await ui.sent()).toEqual(['form:+item', 'form:item', 'form:-item', 'form:agree', 'form:+item', 'form:item'])
  })

  it('moves a slider by its step and reports where it rests', async () => {
    const ui = screen()
    const values: unknown[] = []
    ui.pipeline.on('ui/intent', ({ event }) => {
      values.push((event.payload as Record<string, unknown>).value)
    })
    const parts = { progress: '', thumb: '', value: '' }
    const slider = (id: string, step: number) => node(id, { kind: 'Box', control: { kind: 'range', options: [], selectedIndex: 0, parts, scale: { value: 50, min: 0, max: 200, step }, change: intent(id), commit: intent(`${id}-saved`) } })
    ui.show({ form: { root: node('root', { children: [slider('volume', 25), slider('free', 0)] }) } })
    ui.press('choice:next')
    ui.press('choice:next', false, 15)
    ui.press('choice:next')
    ui.press('choice:previous', false, 14)
    expect(await ui.sent()).toEqual(['form:volume', 'form:volume-saved', 'form:free', 'form:free-saved'])
    expect(values).toEqual([75, 75, 48, 48])
  })

  it('stays in an open dialog under a notice and before story choices', async () => {
    const ui = screen()
    const hud = { root: node('root', { children: [button('open')] }) }
    const toast = { root: node('root', { children: [button('toast')] }), zIndex: 20 }
    const dialog = { root: node('dialog', { modal: true, children: [button('yes'), button('no', { autoFocus: true })] }), zIndex: 10 }
    ui.show({ hud, toast })
    expect(ui.press('choice:confirm', true)).toBe(false)
    ui.show({ hud, toast, dialog })
    expect((document.activeElement as HTMLElement).dataset.quiId).toBe('no')
    expect(ui.press('choice:next', true)).toBe(true)
    expect(ui.press('choice:confirm', true)).toBe(true)
    expect(await ui.sent()).toEqual(['dialog:+no', 'dialog:-no', 'dialog:+yes', 'dialog:yes'])
  })
})

it('moves focus on native-ui/focus in the matching window and overlay only', async () => {
  const pipeline = new Pipeline()
  const sent = recorder(pipeline)
  const [main, palette] = ['main', 'palette'].map((windowId) => {
    const container = mount()
    const surface = createQuiWebSurface({ container, pipeline, windowId, elementId: 'menu' })
    surface.update(node('root', { children: [button('save')] }))
    cleanups.push(() => surface.dispose())
    return { surface, save: container.querySelector<HTMLElement>('[data-qui-id="save"]')! }
  })
  await pipeline.emit('native-ui/focus', { windowId: 'palette', elementId: 'menu', nodeId: 'save' })
  expect(document.activeElement).toBe(palette!.save)
  await pipeline.emit('native-ui/focus', { windowId: 'main', elementId: 'menu' })
  await pipeline.emit('native-ui/focus', { windowId: 'palette', elementId: 'other' })
  expect(document.activeElement).toBe(palette!.save)
  await pipeline.emit('native-ui/focus', { windowId: 'palette', elementId: 'menu' })
  expect(document.activeElement).not.toBe(palette!.save)
  expect(await sent()).toEqual(['menu:+save', 'menu:-save'])
  main!.surface.dispose()
  await pipeline.emit('native-ui/focus', { windowId: 'main', elementId: 'menu', nodeId: 'save' })
  expect(document.activeElement).not.toBe(main!.save)
})
