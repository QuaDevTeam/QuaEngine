import type { NativeUiSurfaceNodeProjection as Node, SurfaceNodeIntent } from '@quajs/quaui/runtime'
import type { SceneHostInputEvent } from '@quajs/scene-host'
import type { SceneRendererPluginContext } from './types'
import { SelectPopup } from '@quajs/quaui/runtime'
import { clientPointToStageLogical } from '@quajs/render-core'

/** A select on the stage. Its bounds are where it is painted at rest. */
export interface SceneSelect {
  node: Node
  elementId: string
}

export interface SceneSelectPopupOptions {
  /** The select with this ID in the projection painted last. */
  find: (id: string) => SceneSelect | undefined
  /** A select opened or closed. */
  onToggle: (id: string, open: boolean) => void
  send: (intent: SurfaceNodeIntent) => Promise<void>
}

const LAYER = 'qui:select-popup'
const GAMEPAD_KEYS: Record<string, string> = { 'choice:previous': 'ArrowUp', 'choice:next': 'ArrowDown', 'choice:confirm': 'Enter', 'ui:cancel': 'Escape' }
const KEY_NAMES: Record<string, string> = { Space: ' ', NumpadEnter: 'Enter' }

/** Paints the open list of a select. The rules are those of QuaUI's {@link SelectPopup}. */
export function createSceneSelectPopup(context: SceneRendererPluginContext, options: SceneSelectPopupOptions) {
  const { scene } = context
  const host = scene.host.nodes
  const popup = new SelectPopup()
  /** The open select as painted last: a new projection is not complete until {@link follow}. */
  let open: SceneSelect & { id: string } | undefined
  let pressed: number | undefined
  /** Keys the list used. The surface below hears the same events. */
  const used = new WeakSet<SceneHostInputEvent>()

  const draw = () => {
    scene.clearLayer(LAYER)
    if (!open || open.node.control?.kind !== 'select')
      return
    const { node, elementId } = open
    const { control } = open.node
    const style = node.children?.find(child => child.id === control.parts?.value)?.style || node.style || {}
    const field = node.style || {}
    const hover = node.stateStyles?.hover?.style || {}
    const stage = scene.getStageLayout()
    const list = popup.layout(node.bounds, stage.safeArea, Math.max(36, (style.lineHeight || style.fontSize || 24) + 20))
    if (!list)
      return
    const layer = scene.getLayerNode(LAYER, 'ui-select-popup', 100000000)
    const blocker = host.createNode('select-blocker', { parent: layer })
    host.setNodeTransform(blocker, { width: stage.logicalWidth, height: stage.logicalHeight })
    host.setNodeMetadata?.(blocker, { elementId, selectBlocker: true })
    const panel = host.createNode('select-list', { parent: layer })
    host.setNodeTransform(panel, list.bounds)
    host.setNodeBoxStyle?.(panel, { backgroundColor: field.backgroundColor || '#15171d', borderColor: field.borderColor, borderWidth: 1, borderRadius: field.borderRadius || 4, boxShadow: { color: '#00000030', offsetX: 0, offsetY: 8, blurRadius: 24, spreadRadius: 0, inset: false } })
    host.setNodeMetadata?.(panel, { elementId, selectBlocker: true })
    for (const { index, bounds } of list.rows) {
      const item = host.createNode('select-option', { parent: panel, name: `${node.id}:option:${index}` })
      host.setNodeTransform(item, { ...bounds, x: bounds.x - list.bounds.x, y: bounds.y - list.bounds.y })
      host.setNodeBoxStyle?.(item, { backgroundColor: index === popup.highlighted ? (hover.backgroundColor || '#ffffff20') : 'transparent', borderRadius: 3, borderWidth: index === control.selectedIndex ? 1 : 0, borderColor: hover.borderColor || field.borderColor })
      host.setNodeText(item, control.options[index]!.label, { fontSize: style.fontSize || 24, fontFamily: style.fontFamily?.join(',') || 'Noto Sans', color: style.color || '#ffffff', lineHeight: style.lineHeight, align: 'left', verticalAlign: 'center', padding: { top: 0, bottom: 0, left: 16, right: 16 } })
      host.setNodeMetadata?.(item, { elementId, selectOption: index })
    }
  }
  /** Change the popup, then show what is open now. */
  const update = (change: () => void) => {
    const highlighted = popup.highlighted
    change()
    if (popup.id !== open?.id) {
      const closed = open
      const target = popup.id === undefined ? undefined : options.find(popup.id)
      open = target && popup.id !== undefined ? { ...target, id: popup.id } : undefined
      pressed = undefined
      if (closed)
        options.onToggle(closed.id, false)
      if (open)
        options.onToggle(open.id, true)
      draw()
    }
    else if (open && popup.highlighted !== highlighted) {
      draw()
    }
  }
  const choose = async (index?: number) => {
    const id = open?.id
    let intent: SurfaceNodeIntent['intent'] | undefined
    update(() => intent = popup.choose(index))
    if (intent && id !== undefined)
      await options.send({ id, intent })
  }

  context.addDisposer(scene.registerKeyInterceptor(async (event) => {
    // Releases pass through, so a binding held since before the list opened ends.
    if (!open || event.phase !== 'down')
      return false
    used.add(event)
    const name = event.kind === 'gamepad'
      ? GAMEPAD_KEYS[String(event.metadata?.command)] ?? ''
      : event.key || event.code || ''
    const key = KEY_NAMES[name] ?? name
    if (key === 'Enter' || key === ' ') {
      await choose()
      return true
    }
    let handled = true
    update(() => handled = popup.key(key)?.handled ?? false)
    return handled
  }))

  return {
    get open() {
      return open !== undefined
    },
    toggle: (id: string) => update(() => popup.toggle(id, options.find(id)?.node.control)),
    close: () => update(() => popup.close()),
    /** Paint the open list over a new projection, or close it when its select is gone. */
    follow() {
      if (!open)
        return
      const { id } = open
      const next = options.find(id)
      update(() => popup.commit(next?.node.accessibility?.disabled ? undefined : next?.node.control))
      if (!open || !next)
        return
      open = { ...next, id }
      options.onToggle(id, true)
      draw()
    },
    /** Returns whether the open list took the event. */
    async input(event: SceneHostInputEvent): Promise<boolean> {
      if (event.kind === 'focus' && event.phase === 'blur') {
        update(() => popup.close())
        return false
      }
      if (event.kind === 'keyboard')
        return used.has(event) || (!!open && event.phase === 'down' && event.key !== 'Tab')
      if (!open || event.kind !== 'pointer')
        return false
      const point = clientPointToStageLogical(scene.getStageLayout(), { clientX: event.x ?? 0, clientY: event.y ?? 0 })
      const hit = host.hitTest?.(scene.getRootNode(), point, { metadataKeys: ['selectOption', 'selectBlocker'] })
      const index = typeof hit?.metadata?.selectOption === 'number' ? hit.metadata.selectOption : undefined
      if (event.phase === 'move' && index !== undefined)
        update(() => popup.highlight(index))
      else if (event.phase === 'wheel')
        update(() => popup.highlight(popup.highlighted + (Number(event.metadata?.deltaY || 0) > 0 ? 1 : -1)))
      else if (event.phase === 'down')
        pressed = index
      else if (event.phase === 'up' && index !== undefined && index === pressed)
        await choose(index)
      else if (event.phase === 'up')
        update(() => popup.close())
      return true
    },
  }
}
