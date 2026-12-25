import type { NativeUiSurfaceNodeProjection as Node } from '@quajs/quaui/runtime'
import { Pipeline } from '@quajs/pipeline'
import { afterEach, describe, expect, it } from 'vitest'
import { createQuiWebOverlayHost } from '../src/qui'

const bounds = { x: 0, y: 0, width: 100, height: 40 }
const node = (id: string, extra: Partial<Node> = {}): Node => ({ id, kind: 'Box', visible: true, bounds, ...extra })
const intent = (action: string) => ({ event: 'ui/intent', action })

const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach(cleanup => cleanup()))

describe('dragging on Web', () => {
  it('drops a node of one overlay on a node of another', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    const pipeline = new Pipeline()
    const host = createQuiWebOverlayHost({ container, pipeline, surfaceKeyPrefixes: ['key/'] })
    let under: Element[] = []
    document.elementsFromPoint = () => under
    cleanups.push(() => {
      host.dispose()
      container.remove()
      delete (document as Partial<Document>).elementsFromPoint
    })
    const sent: unknown[] = []
    pipeline.on('ui/intent', ({ event }) => {
      const { action, elementId, source, data } = event.payload as Record<string, unknown>
      sent.push([elementId, action, source, data])
    })
    const card = node('card', { drag: { data: 'potion' }, events: { dragEnd: intent('end') } })
    const slot = node('slot', { events: { dragEnter: intent('over'), drop: intent('equip') } })
    host.update({
      layout: { preset: 'landscape', height: 1080, aspectRatio: 16 / 9, minAspectRatio: 4 / 3, maxAspectRatio: 21 / 9 },
      plugins: {},
      ui: { visible: true, overlays: { bag: { zIndex: 1, surface: { key: 'key/bag', root: card } }, hero: { zIndex: 2, surface: { key: 'key/hero', root: slot } } } },
    } as any)
    const element = (id: string) => container.querySelector(`[data-qui-id="${id}"]`)!
    const fire = (type: string, x: number, buttons: number) =>
      element('card').dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, isPrimary: true, pointerType: 'mouse', button: type === 'pointermove' ? -1 : 0, buttons, clientX: x, clientY: 5 }))
    under = [element('card')]
    fire('pointerdown', 5, 1)
    under = [element('slot'), element('card')]
    fire('pointermove', 60, 1)
    expect(fire('pointerup', 60, 0)).toBe(false)
    await new Promise(resolve => setTimeout(resolve))
    expect(sent).toEqual([
      ['hero', 'over', 'card', 'potion'],
      ['hero', 'equip', 'card', 'potion'],
      ['bag', 'end', undefined, undefined],
    ])
  })
})
