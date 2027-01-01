import type { NativeUiSurfaceNodeProjection as Node } from '@quajs/quaui/runtime'
import { Pipeline } from '@quajs/pipeline'
import { describe, expect, it, vi } from 'vitest'
import { resolveStageLayout, stageContentStyle } from '../src/layout'
import { createQuiWebOverlayHost, createQuiWebSurface } from '../src/qui'

const bounds = { x: 100, y: 50, width: 300, height: 100 }
const node = (id: string, extra: Partial<Node> = {}): Node => ({ id, kind: 'Panel', visible: true, bounds, ...extra })

describe('optional QUI DOM projection', () => {
  const pageView = (key: string, durationMs = 200) => ({
    plugins: {},
    ui: { visible: true, overlays: {
      app: { surface: {
        key: 'app',
        pageTransition: { key, durationMs },
        root: node(key, { kind: 'Stack', children: [
          node(`${key}-veil`, { kind: 'Backdrop', style: { backdropFilter: { blurRadius: 12 } } }),
          node(`${key}-content`, { opacity: 0.8 }),
        ] }),
      } },
    } },
  }) as Parameters<ReturnType<typeof createQuiWebOverlayHost>['update']>[0]

  it('keeps departing pages inert and fades backdrop siblings without isolating the stage', () => {
    const container = document.createElement('div')
    const host = createQuiWebOverlayHost({ container, pipeline: new Pipeline(), surfaceKeys: ['app'] })
    const clock = vi.spyOn(window.performance, 'now').mockReturnValue(0)
    const el = (id: string) => container.querySelector<HTMLElement>(`[data-qui-id="${id}"]`)!
    try {
      host.update(pageView('title'))
      const title = container.firstElementChild as HTMLElement
      expect(el('title-veil').style.opacity).toBe('1')
      host.update(pageView('settings'))
      expect(title.inert).toBe(true)
      expect(title.getAttribute('aria-hidden')).toBe('true')
      expect(container.querySelectorAll('[data-qui-surface="app"]')).toHaveLength(1)
      clock.mockReturnValue(50)
      host.update(pageView('settings'))
      expect(el('settings').style.opacity).toBe('1')
      expect(Number(el('settings-veil').style.opacity)).toBeCloseTo(0.15625)
      expect(Number(el('settings-content').style.opacity)).toBeCloseTo(0.125)
      host.update(pageView('title'))
      expect(title.inert).toBe(false)
      expect(el('title').parentNode).toBe(title)
      expect(Number(el('title-veil').style.opacity)).toBeCloseTo(0.84375)
      clock.mockReturnValue(100)
      host.update(pageView('title'))
      expect(container.children).toHaveLength(1)
      expect(el('title-content').style.opacity).toBe('0.8')
    }
    finally {
      clock.mockRestore()
      host.dispose()
    }
  })

  it('replaces pages immediately with reduced motion and drops pending frames on disposal', () => {
    const container = document.createElement('div')
    const host = createQuiWebOverlayHost({ container, pipeline: new Pipeline(), surfaceKeys: ['app'] })
    const media = vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList)
    try {
      host.update(pageView('a'))
      host.update(pageView('b'))
      expect(container.children).toHaveLength(1)
      expect(container.querySelector('[data-qui-id="a"]')).toBeNull()
      media.mockReturnValue({ matches: false } as MediaQueryList)
      host.update(pageView('c'))
      expect(container.children).toHaveLength(2)
    }
    finally {
      media.mockRestore()
      host.dispose()
    }
    expect(container.childElementCount).toBe(0)
  })

  it('keeps authored child coordinates through parent border and hover changes', () => {
    const container = document.createElement('div')
    const surface = createQuiWebSurface({ container, pipeline: new Pipeline(), elementId: 'chapters' })
    const style = { borderLeftWidth: 3, borderTopWidth: 1 }
    surface.update(node('row', {
      style,
      stateStyles: { hover: { bounds, style: { ...style, borderLeftWidth: 7 } } },
      children: [node('label', { kind: 'Text', bounds: { ...bounds, x: 120, y: 70 } })],
    }))
    const row = container.firstElementChild as HTMLElement
    const label = row.firstElementChild as HTMLElement
    expect(label.style.left).toBe('17px')
    expect(label.style.top).toBe('19px')
    row.dispatchEvent(new Event('pointerenter'))
    expect(label.style.left).toBe('13px')
    expect(label.style.top).toBe('19px')
    row.dispatchEvent(new Event('pointerleave'))
    expect(label.style.left).toBe('17px')
    expect(label.style.top).toBe('19px')
    surface.dispose()
  })
  it('keeps node identity and keyboard focus while projecting updated authoritative text', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    const pipeline = new Pipeline()
    const surface = createQuiWebSurface({ container, pipeline, elementId: 'menu' })
    const root = node('panel', { children: [node('start', { kind: 'Button', text: 'Start', bounds: { ...bounds, x: 120, y: 70 }, intent: { event: 'ui/intent', action: 'open', metadata: { arg0: 'story', action: 'forged', elementId: 'forged' } } })] })
    const intents: unknown[] = []
    pipeline.on('ui/intent', (context) => {
      intents.push(context.event.payload)
    })
    surface.update(root)
    const button = container.querySelector('button')!
    expect(button.style.left).toBe('20px')
    button.focus()
    surface.update({ ...root, children: [{ ...root.children![0], text: 'Continue' }] })
    expect(document.activeElement).toBe(button)
    expect(button.textContent).toBe('Continue')
    button.click()
    await vi.waitFor(() => expect(intents).toEqual([{ elementId: 'menu', action: 'open', arg0: 'story', choiceId: undefined }]))
    surface.dispose()
    expect(container.children).toHaveLength(0)
    container.remove()
  })

  it('disables inactive buttons, applies hover paint, and removes closed surfaces', () => {
    const container = document.createElement('div')
    const surface = createQuiWebSurface({ container, pipeline: new Pipeline(), elementId: 'menu' })
    surface.update(node('disabled', { kind: 'Button', text: 'Continue' }))
    expect((container.firstChild as HTMLButtonElement).disabled).toBe(true)
    surface.update(node('disabled', { kind: 'Button', text: 'Continue', intent: { event: 'ui/intent', action: 'continue' }, stateStyles: { hover: { bounds, style: { backgroundColor: '#ff0000' } } } }))
    container.firstChild!.dispatchEvent(new Event('pointerenter'))
    expect((container.firstChild as HTMLElement).style.backgroundColor).toBe('#ff0000')
    surface.update(undefined)
    expect(container.children).toHaveLength(0)
    surface.dispose()
  })

  it('commits only the declared control option through the pipeline', async () => {
    const container = document.createElement('div')
    const pipeline = new Pipeline()
    const payloads: unknown[] = []
    pipeline.on('ui/intent', (context) => {
      payloads.push(context.event.payload)
    })
    const surface = createQuiWebSurface({ container, pipeline, elementId: 'settings' })
    const options = ['quiet', 'loud'].map(value => ({ label: value, intent: { event: 'ui/intent' as const, action: 'settings-update', metadata: { value } } }))
    const control = { kind: 'range' as const, selectedIndex: 0, parts: { value: 'value', thumb: 'thumb', progress: 'progress' }, options }
    const root = node('volume', { control })
    surface.update(root)
    const input = container.querySelector('input')!
    input.value = '1'
    input.dispatchEvent(new Event('input'))
    await vi.waitFor(() => expect(payloads).toEqual([{ elementId: 'settings', action: 'settings-update', value: 'loud', choiceId: undefined }]))
    expect(root.control?.selectedIndex).toBe(0)
    surface.update(root)
    expect(input.value).toBe('0')
    surface.dispose()
  })
  it('hides complete subtrees and keeps DOM reading order aligned after reordering', () => {
    const container = document.createElement('div')
    document.body.append(container)
    const surface = createQuiWebSurface({ container, pipeline: new Pipeline(), elementId: 'menu' })
    const first = node('first', { kind: 'Button', text: 'First', intent: { event: 'ui/intent', action: 'first' } })
    const second = node('second', { kind: 'Button', text: 'Second', intent: { event: 'ui/intent', action: 'second' } })
    surface.update(node('parent', { children: [first, second] }))
    const focused = container.querySelector('button')!
    focused.focus()
    surface.update(node('parent', { children: [second, first] }))
    expect([...container.querySelectorAll('button')].map(button => button.textContent)).toEqual(['Second', 'First'])
    expect(document.activeElement).toBe(focused)
    surface.update(node('parent', { visible: false, children: [second, first] }))
    expect(focused.style.display).toBe('none')
    surface.dispose()
    container.remove()
  })
  it('uses the authored selected-label paint for semantic browser selects', () => {
    const container = document.createElement('div')
    const surface = createQuiWebSurface({ container, pipeline: new Pipeline(), elementId: 'settings' })
    surface.update(node('language', {
      control: { kind: 'select', selectedIndex: 0, parts: { value: 'selected' }, options: [{ label: '中文', intent: { event: 'ui/intent', action: 'language' } }] },
      style: { backgroundColor: '#fffdf6' },
      children: [node('selected', { kind: 'Text', text: '中文', style: { color: '#29453f', fontSize: 22 } })],
    }))
    const select = container.querySelector('select')!
    expect(select.style.color).toBe('#29453f')
    expect(select.style.backgroundColor).toBe('#fffdf6')
    expect(select.options[0]?.text).toBe('中文')
    surface.dispose()
  })
  it('preserves each scroll axis until its authored offset changes', () => {
    const container = document.createElement('div')
    const surface = createQuiWebSurface({ container, pipeline: new Pipeline(), elementId: 'backlog' })
    const root = node('history', { kind: 'Scroll', scrollOffsetX: 10, scrollOffsetY: 20 })
    surface.update(root)
    const scroll = container.firstElementChild as HTMLElement
    scroll.scrollLeft = 40
    scroll.scrollTop = 50
    surface.update({ ...root, scrollOffsetY: 75 })
    expect([scroll.scrollLeft, scroll.scrollTop]).toEqual([40, 75])
    surface.update({ ...root, scrollOffsetX: 0, scrollOffsetY: 75 })
    expect([scroll.scrollLeft, scroll.scrollTop]).toEqual([0, 75])
    surface.dispose()
  })

  it('uses the switch label and disabled state, and ignores keyboard activation bubbling from a child', async () => {
    const pipeline = new Pipeline()
    const selected = vi.fn()
    pipeline.on('ui/intent', selected)
    const container = document.createElement('div')
    const surface = createQuiWebSurface({ container, pipeline, elementId: 'settings' })
    const switchNode = node('sound', {
      kind: 'Button',
      control: { kind: 'switch', selectedIndex: 0, parts: { track: '', value: '', thumb: '' }, options: ['Off', 'On'].map(label => ({ label, intent: { event: 'ui/intent', action: label } })) },
      accessibility: { label: 'Music', disabled: true },
    })
    const root = node('row', { intent: { event: 'ui/intent', action: 'row' }, children: [switchNode] })
    surface.update(root)
    const control = container.querySelector('button')!
    expect(control.getAttribute('aria-label')).toBe('Music')
    expect(control.getAttribute('role')).toBe('switch')
    expect(control.disabled).toBe(true)
    control.click()
    control.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))
    expect(selected).not.toHaveBeenCalled()
    surface.update({ ...root, children: [{ ...switchNode, accessibility: { label: 'Music' } }] })
    expect(control.disabled).toBe(false)
    control.click()
    await vi.waitFor(() => expect(selected).toHaveBeenCalledTimes(1))
    expect(selected.mock.calls[0]![0].event.payload.action).toBe('On')
    surface.dispose()
  })

  it('mounts, updates, and disposes embeds (handlers and arbitrary DOM elements) inside styled QUI Embed nodes', () => {
    const container = document.createElement('div')
    const pipeline = new Pipeline()
    const updates: unknown[] = []
    const disposed = vi.fn()
    const mount = vi.fn((host: HTMLElement, embed) => {
      const child = document.createElement('canvas')
      child.dataset.type = embed.type ?? ''
      host.append(child)
      updates.push(embed.props)
      return {
        update(next) {
          updates.push(next.props)
        },
        dispose: disposed,
      }
    })
    const directVideo = document.createElement('video')
    const surface = createQuiWebSurface({
      container,
      pipeline,
      elementId: 'hud',
      embeds: {
        'shaderCard': mount,
        'live-preview': directVideo,
      },
    })
    surface.update(node('root', {
      kind: 'Box',
      children: [
        node('card', {
          kind: 'Embed',
          embed: { type: 'shaderCard', props: { shader: 'glow', step: 1 } },
          style: { borderRadius: 12, padding: { top: 4, right: 6, bottom: 4, left: 6 } },
        }),
        node('live-preview', {
          kind: 'Embed',
          embed: {},
          style: { objectFit: 'cover' },
        }),
      ],
    }))
    const card = container.querySelector<HTMLElement>('[data-qui-id="card"]')!
    expect(card.dataset.quiEmbedType).toBe('shaderCard')
    const host = card.querySelector<HTMLElement>('.qui-embed-host')!
    expect(host.style.width).toBe('288px')
    expect(host.style.height).toBe('92px')
    expect(mount).toHaveBeenCalledTimes(1)
    expect(directVideo.parentElement).toBe(container.querySelector('[data-qui-id="live-preview"] .qui-embed-host'))
    expect(directVideo.style.objectFit).toBe('cover')

    surface.update(node('root', {
      kind: 'Box',
      children: [
        node('card', {
          kind: 'Embed',
          embed: { type: 'shaderCard', props: { shader: 'glow', step: 2 } },
          style: { borderRadius: 12, padding: { top: 4, right: 6, bottom: 4, left: 6 } },
        }),
        node('live-preview', {
          kind: 'Embed',
          embed: {},
          style: { objectFit: 'contain' },
        }),
      ],
    }))
    expect(mount).toHaveBeenCalledTimes(1)
    expect(updates).toEqual([{ shader: 'glow', step: 1 }, { shader: 'glow', step: 2 }])
    expect(directVideo.style.objectFit).toBe('contain')
    surface.dispose()
    expect(disposed).toHaveBeenCalledOnce()
    expect(directVideo.parentElement).toBeNull()
  })

  it('hot-swaps Embed bindings live across active and future overlays via QuiWebOverlayHost.setEmbed and clearEmbeds', () => {
    const container = document.createElement('div')
    const pipeline = new Pipeline()
    const host = createQuiWebOverlayHost({
      container,
      pipeline,
      surfaceKeys: ['hud', 'popup'],
    })
    const makeView = (includePopup: boolean) => ({
      layout: { preset: 'landscape' as const, height: 1080, aspectRatio: 16 / 9, minAspectRatio: 4 / 3, maxAspectRatio: 21 / 9 },
      plugins: {},
      ui: {
        visible: true,
        overlays: {
          hud: {
            surface: {
              key: 'hud',
              root: node('hud-root', {
                kind: 'Box',
                children: [node('slot-a', { kind: 'Embed', embed: {} })],
              }),
            },
          },
          ...(includePopup
            ? {
                popup: {
                  surface: {
                    key: 'popup',
                    root: node('popup-root', {
                      kind: 'Box',
                      children: [node('slot-b', { kind: 'Embed', embed: {} })],
                    }),
                  },
                },
              }
            : {}),
        },
      },
    }) as any

    host.update(makeView(false))
    const el1 = document.createElement('canvas')
    const el2 = document.createElement('div')
    const dispose1 = vi.fn()
    host.setEmbed('slot-a', () => ({ element: el1, dispose: dispose1 }))
    expect(container.querySelector('[data-qui-id="slot-a"] .qui-embed-host')?.firstElementChild).toBe(el1)

    // Pre-register slot-b before popup mounts, then hot-swap slot-a without another update().
    host.setEmbed('slot-b', el2)
    host.setEmbed('slot-a', el2)
    expect(dispose1).toHaveBeenCalledOnce()
    expect(el1.parentElement).toBeNull()
    expect(container.querySelector('[data-qui-id="slot-a"] .qui-embed-host')?.firstElementChild).toBe(el2)

    // Mounting popup picks up the queued slot-b override automatically.
    const el2Popup = document.createElement('video')
    host.setEmbed('slot-b', el2Popup)
    host.update(makeView(true))
    expect(container.querySelector('[data-qui-id="slot-b"] .qui-embed-host')?.firstElementChild).toBe(el2Popup)

    host.clearEmbeds()
    expect(el2.parentElement).toBeNull()
    expect(el2Popup.parentElement).toBeNull()
    host.dispose()
  })
})

it('routes intents and scroll requests by host window when overlay and node IDs coincide', async () => {
  const pipeline = new Pipeline()
  const messages: unknown[] = []
  pipeline.on('ui/intent', ({ event }) => {
    messages.push(event.payload)
  })
  const hosts = ['main', 'palette'].map((windowId) => {
    const container = document.createElement('div')
    const renderer = createQuiWebSurface({ container, pipeline, windowId, elementId: 'menu' })
    renderer.update(node('scroll', { kind: 'Scroll', children: [
      node('send', { kind: 'Button', intent: { event: 'ui/intent', action: 'send', metadata: { windowId: 'forged' } } }),
    ] }))
    return { renderer, scroll: container.firstElementChild as HTMLElement, button: container.querySelector('button')! }
  })
  try {
    hosts[1].button.click()
    await vi.waitFor(() => expect(messages).toEqual([expect.objectContaining({ windowId: 'palette', elementId: 'menu', action: 'send' })]))
    for (const host of hosts) host.scroll.scrollTop = 12
    await pipeline.emit('native-ui/scroll', { windowId: 'palette', elementId: 'menu', nodeId: 'scroll', edge: 'start' })
    expect(hosts.map(host => host.scroll.scrollTop)).toEqual([12, 0])
    hosts[0].renderer.dispose()
    hosts[1].button.click()
    await vi.waitFor(() => expect(messages).toHaveLength(2))
  }
  finally {
    hosts.forEach(host => host.renderer.dispose())
  }
})

it('draws canvases at the density of the fitted stage and follows resizes, a rebuilt stage and DPR', () => {
  const resized = new Set<() => void>()
  // happy-dom has no layout: measure the observed probe from the stage scale it inherits.
  vi.stubGlobal('ResizeObserver', class {
    private notify = () => {}
    constructor(private readonly callback: (entries: unknown[]) => void) {}
    observe(element: HTMLElement) {
      this.notify = () => {
        const scale = element.closest('section')?.style.getPropertyValue('--qua-layout-scale') ?? 0
        this.callback([{ contentRect: { width: Number(scale) * 1000 } }])
      }
      resized.add(this.notify)
    }

    disconnect() {
      resized.delete(this.notify)
    }
  })
  const density = vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(1)
  const query = new EventTarget()
  const media = vi.spyOn(window, 'matchMedia').mockReturnValue(query as MediaQueryList)
  const container = document.createElement('div')
  // A rebuilt stage is a new element around the same container. Its own DPR is not needed.
  const mountStage = (width: number, height: number) => {
    const stage = document.createElement('section')
    for (const [name, value] of Object.entries(stageContentStyle(resolveStageLayout(undefined, { width, height }))))
      stage.style.setProperty(name, String(value))
    stage.append(container)
    document.body.replaceChildren(stage)
  }
  const resize = () => resized.forEach(callback => callback())
  const surface = createQuiWebSurface({ container, pipeline: new Pipeline(), elementId: 'chart' })
  try {
    mountStage(3840, 2160)
    surface.update(node('menu'))
    expect(resized.size).toBe(0)
    expect(container.childElementCount).toBe(1)

    surface.update(node('menu', { children: [node('chart', { kind: 'Canvas', canvas: { commands: [] } })] }))
    const canvas = container.querySelector('canvas')!
    const size = () => [canvas.width, canvas.height]
    resize()
    expect(size()).toEqual([600, 200])

    mountStage(960, 540)
    resize()
    expect(size()).toEqual([150, 50])

    density.mockReturnValue(3)
    query.dispatchEvent(new Event('change'))
    expect(size()).toEqual([450, 150])

    // Detached while a renderer rebuilds its stage: keep the last density.
    container.remove()
    resize()
    expect(size()).toEqual([450, 150])

    document.body.replaceChildren(container)
    resize()
    expect(size()).toEqual([900, 300])

    surface.dispose()
    expect(resized.size).toBe(0)
    expect(container.childElementCount).toBe(0)
    density.mockReturnValue(1)
    query.dispatchEvent(new Event('change'))
  }
  finally {
    surface.dispose()
    media.mockRestore()
    density.mockRestore()
    vi.unstubAllGlobals()
    document.body.replaceChildren()
  }
})
