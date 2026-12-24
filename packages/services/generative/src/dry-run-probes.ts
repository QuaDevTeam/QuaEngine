import type {
  NativeUiSurfaceEventsProjection,
  NativeUiSurfaceIntentProjection,
  NativeUiSurfaceNodeProjection,
} from '@quajs/quaui/runtime'
import { nativeUiRangeAt } from '@quajs/quaui/runtime'

type EventName = keyof NativeUiSurfaceEventsProjection
type EventData = Readonly<Record<string, boolean | number | string>>

/** Input data a host adds to the intent of each event. */
const EVENT_DATA: Record<EventName, EventData> = {
  keyDown: { key: 'Enter', code: 'Enter', shift: false, ctrl: false, alt: false, meta: false, repeat: false },
  pointerDown: { x: 1, y: 1, button: 0 },
  pointerUp: { x: 1, y: 1, button: 0 },
  pointerMove: { x: 1, y: 1, button: 0 },
  pointerEnter: { x: 1, y: 1, button: 0 },
  pointerLeave: { x: 0, y: 0, button: 0 },
  scroll: { scrollX: 0, scrollY: 1 },
  focus: { focusVisible: true },
  blur: {},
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
        add(events![name], EVENT_DATA[name])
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
