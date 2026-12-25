import type {
  NativeUiSurfaceEventsProjection,
  NativeUiSurfaceIntentProjection,
  NativeUiSurfaceNodeProjection,
} from '@quajs/quaui/runtime'
import { nativeUiRangeAt } from '@quajs/quaui/runtime'

type EventName = keyof NativeUiSurfaceEventsProjection
type EventData = Readonly<Record<string, boolean | number | string>>

const POINTER = { x: 1, y: 1, stageX: 1, stageY: 1, button: 0 }

/** Input data a host adds to the intent of each event. */
const EVENT_DATA: Record<EventName, EventData> = {
  keyDown: { key: 'Enter', code: 'Enter', shift: false, ctrl: false, alt: false, meta: false, repeat: false },
  pointerDown: POINTER,
  pointerUp: POINTER,
  pointerMove: POINTER,
  pointerEnter: POINTER,
  pointerLeave: { ...POINTER, x: 0, y: 0 },
  wheel: { ...POINTER, deltaX: 0, deltaY: 40, shift: false, ctrl: false, alt: false, meta: false },
  contextMenu: { ...POINTER, button: 2 },
  doubleClick: POINTER,
  dragStart: { ...POINTER, dx: 5, dy: 0 },
  drag: { ...POINTER, dx: 5, dy: 0 },
  dragEnd: { ...POINTER, dx: 5, dy: 0, cancelled: false },
  dragEnter: { ...POINTER, source: 'item', data: 'item' },
  dragLeave: { ...POINTER, source: 'item', data: 'item' },
  drop: { ...POINTER, source: 'item', data: 'item' },
  scroll: { scrollX: 0, scrollY: 1 },
  focus: { focusVisible: true },
  blur: {},
}

function eventData(node: NativeUiSurfaceNodeProjection, name: EventName): EventData {
  const base = EVENT_DATA[name]
  const size = node.drag?.size
  if (!size || (name !== 'dragStart' && name !== 'drag' && name !== 'dragEnd'))
    return base
  const vertical = node.drag?.axis === 'y'
  const next = Math.max(size.min ?? 0, Math.min(size.max ?? Infinity, size.value + 5))
  return { ...base, dx: vertical ? 0 : 5, dy: vertical ? 5 : 0, size: next }
}

/**
 * The `ui/intent` payloads a player could cause on a surface: one per callback,
 * with the data renderers send. Disabled nodes send none.
 */
export function createCallbackProbes(root: NativeUiSurfaceNodeProjection | undefined, surfaceKey: string): Array<Record<string, unknown>> {
  const probes = new Map<string, Record<string, unknown>>()

  const visit = (node: NativeUiSurfaceNodeProjection) => {
    const add = (intent: NativeUiSurfaceIntentProjection | undefined, data?: EventData) => {
      const action = intent?.action
      if (!action?.startsWith('cb.') || probes.has(action))
        return
      const metadata = { ...intent!.metadata, ...data }
      probes.set(action, {
        ...metadata,
        metadata,
        action,
        elementId: node.id,
        surfaceKey,
      })
    }

    if (!node.accessibility?.disabled) {
      const { control, events } = node
      if (control?.kind === 'textField') {
        const value = [...(control.value || (control.type === 'number' ? '1' : 'a'))].slice(0, control.maxLength).join('')
        if (!control.readOnly)
          add(control.change, { value })
        add(control.submit, { value })
      }
      else if (control?.kind === 'checkbox') {
        add(control.change, { checked: !control.checked })
      }
      else if (control?.kind === 'radio') {
        if (!control.checked)
          add(control.change, { checked: true })
      }
      else if (control?.kind === 'range' && control.scale) {
        const value = nativeUiRangeAt(control, 1)
        add(control.change, { value })
        add(control.commit, { value })
      }
      else if (control && 'options' in control) {
        for (const option of control.options)
          add(option.intent)
      }
      add(node.intent)
      for (const name of Object.keys(events ?? {}) as EventName[])
        add(events![name], eventData(node, name))
    }
    for (const { accessibility, intent } of node.runs ?? []) {
      if (!accessibility?.disabled)
        add(intent)
    }
    node.children?.forEach(visit)
  }

  if (root)
    visit(root)
  return [...probes.values()]
}
