import type { AssetType } from '@quajs/assets'
import type { NativeUiSurfaceIntentProjection as Intent, NativeQssResolvedStyle, NativeUiInteraction, NativeUiSurfaceNodeProjection as Node, NativeUiSurfaceRangeControlProjection as RangeControl, NativeUiSurfaceRect as Rect, SurfaceKeyModifiers, SurfaceNodeIntent, SurfacePointerHost, NativeUiSurfaceTextFieldControlProjection as TextControl, NativeUiSurfaceTextRunProjection as TextRun } from '@quajs/quaui/runtime'
import type { NativeUiColorMatrix, SceneText } from '@quajs/quaui/scene'
import type { UiFeatureSurfaceEntry, UiFeatureSurfaceOverlay } from '@quajs/render-core'
import type { SceneHostInputEvent, SceneHostNode } from '@quajs/scene-host'
import { nativeUiDeleteText, nativeUiInsertText, nativeUiInteractionState, nativeUiRangeKeyIntents, nativeUiScrolledView, nativeUiStepNumber, nativeUiStickyShift, nativeUiTakesPointer, nativeUiTextIntent, nativeUiToggleIntent, RangeDrag, SurfaceFocus, SurfaceMotion, SurfacePointer } from '@quajs/quaui/runtime'
import { paintSceneNode, renderSceneSurface, sceneColorFilter, sceneNodePlacement } from '@quajs/quaui/scene'
import { clientPointToStageLogical, createUiFeatureSurfaceOverlays, matchesQuiSurfaceKey, resolveUiOverlayStackPlacement, viewAllowsHudChrome } from '@quajs/render-core'
import { defineSceneRendererPlugin } from './plugins/core'
import { createSceneProjectionTask } from './plugins/projection-task'
import { createSceneSurfaceEmbed } from './qui-embed'
import { createSceneSurfaceMedia } from './qui-media'
import { createSceneSelectPopup } from './qui-select'
import { onSceneFontsChanged, sceneTextMeasure } from './text'
import { runtimePackageCandidatesFromMetadata } from './utils'

export interface QuiSceneRendererOptions {
  surfaceKeys?: readonly string[]
  surfaceKeyPrefixes?: readonly string[]
  /** Allow dynamic QPK runtime surfaces (`runtime/<packageId>/<surfaceId>`). Defaults to `true`. */
  allowRuntimeSurfaces?: boolean
  features?: readonly UiFeatureSurfaceEntry[]
}
interface ScrollAxis {
  requested: number
  offset: number
  max: number
}

function scrollAxis(requested: number, max: number, previous?: ScrollAxis): ScrollAxis {
  const offset = previous?.requested === requested ? previous.offset : requested
  return { requested, max, offset: Math.max(0, Math.min(max, offset)) }
}

interface QuiSceneEntry {
  node: Node
  hostNode: SceneHostNode
  elementId: string
  surfaceKey: string
  x: number
  y: number
  parentId: string
  z: number
  lifted: boolean
  logicalOrigin: { x: number, y: number }
  /** What its contents are painted with: its own color filter and those around it. */
  filter: readonly NativeUiColorMatrix[]
  /** Draws an image or video of this node with another filter. */
  sprites: ((filter: readonly NativeUiColorMatrix[]) => void)[]
  /** The pieces of a text with mixed styles. Its links have entries of their own, one for each line they are on. */
  text?: SceneText<SceneHostNode>
  /** A piece of a link, which the text around it paints. */
  link?: true
}

/** Names a surface node across the host nodes a new projection replaces. */
function nodeKey(elementId: string, nodeId: string): string {
  return `${elementId}/${nodeId}`
}

function entryKey(entry: QuiSceneEntry): string {
  return nodeKey(entry.elementId, entry.node.id)
}

/** The names of what an entry paints: its node and the links in its text. */
function paintedKeys({ elementId, node, text }: QuiSceneEntry): string[] {
  return [node.id, ...text ? node.runs!.flatMap(run => run.id === undefined ? [] : [run.id]) : []].map(id => nodeKey(elementId, id))
}

/** Whether a controller can activate or adjust this node. */
function isOperable({ control, intent, kind }: Node): boolean {
  return kind !== 'Backdrop' && (control ? control.kind !== 'progress' : !!intent)
}

/** Whether a click ends at this node. Others in a control pass it on. */
function takesClick({ control, intent, kind, sticky }: Node): boolean {
  return !!intent || !!control || !!sticky || ['Panel', 'Backdrop', 'Scroll'].includes(kind)
}

/**
 * Draw the arrow QuaUI generates for a select as a shape. Few game fonts have
 * its glyph, and the shape can point up while the list is open.
 */
function withSelectArrows(node: Node): Node {
  const arrow = node.control?.kind === 'select' ? node.control.parts?.chevron : undefined
  const children = node.children?.map((child): Node => {
    if (child.id !== arrow || child.text !== '▾')
      return withSelectArrows(child)
    const { color = '#ffffff', fontSize = 24 } = child.style ?? {}
    const [width, height] = [fontSize * 0.5, fontSize * 0.3]
    const { x, y, width: outerWidth, height: outerHeight } = child.bounds
    return {
      id: child.id,
      kind: 'Box',
      visible: child.visible,
      role: 'ui-select-chevron-down',
      bounds: { x: x + (outerWidth - width) / 2, y: y + (outerHeight - height) / 2, width, height },
      style: { backgroundColor: color },
    }
  })
  return children?.some((child, index) => child !== node.children![index]) ? { ...node, children } : node
}

/** Keys whose `code` is their DOM name. Hosts name them differently in `key`. */
const CODE_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Escape', 'ContextMenu', 'F10'])

function keyModifiers({ metadata }: SceneHostInputEvent): Required<SurfaceKeyModifiers> {
  return { shift: metadata?.shift === true, ctrl: metadata?.ctrl === true, alt: metadata?.alt === true, meta: metadata?.meta === true }
}

/** What a key or committed text sends from a text field, with the caret at its end. */
function fieldIntent(control: TextControl, key: string, text?: string): Intent | undefined {
  const { value } = control
  const end = Array.from(value).length
  if (!text && key === 'Enter' && !control.multiline)
    return nativeUiTextIntent(control, value, true)
  const typed = text || (key === 'Enter' ? '\n' : Array.from(key).length === 1 ? key : undefined)
  const next = typed
    ? nativeUiInsertText(control, value, end, end, typed)?.text
    : key === 'Backspace'
      ? nativeUiDeleteText(control, value, end - 1, end)?.text
      : key === 'ArrowUp' || key === 'ArrowDown'
        ? nativeUiStepNumber(control, value, key === 'ArrowUp')
        : undefined
  return next === undefined ? undefined : nativeUiTextIntent(control, next)
}

/** Transient nodes for the resolved QUI product UI shared with Web and native. */
export function createQuiSceneRendererPlugin(options: QuiSceneRendererOptions) {
  return defineSceneRendererPlugin({
    name: '@quajs/renderer-scene/qui',
    setup(context) {
      const entries = new Map<string, QuiSceneEntry>()
      const layers = new Set<string>()
      const backdropDisposers = new Set<() => void>()
      const scrollPositions = new Map<string, { x: ScrollAxis, y: ScrollAxis }>()
      let topSurface: { elementId: string, modal: boolean } | undefined
      /** The nodes that look hovered and pressed, by {@link nodeKey}. */
      const targets: { hovered?: string, pressed?: string } = {}
      /** The innermost node under the pointer, which can be inside of the hovered one. */
      let pointed: string | undefined
      /** The finger or mouse that is down. Others are ignored until it is up. */
      let finger: number | undefined
      /** Keyboard focus across every visible surface. Its ids are {@link nodeKey}s. */
      const focus = new SurfaceFocus()
      const surfaces = new Map<string, { elementId: string, surfaceKey: string }>()
      /** Double-clicks, context menus, the wheel and drags. Its ids are {@link nodeKey}s too. */
      const pointer = new SurfacePointer()
      let longPress: number | undefined
      /** Intents on their way to the pipeline, in order. */
      const outbox: { intent: Intent, elementId: string, surfaceKey: string }[] = []
      const entryAt = (key: string | undefined) => key === undefined ? undefined : [...entries.values()].find(entry => entryKey(entry) === key)
      const ringed = () => focus.focusVisible ? focus.current : undefined
      const motions = new Map<string, { surfaceKey: string, root: Node, motion: SurfaceMotion }>()
      /** Nodes painted in mid-transition. They need one more frame once they arrive. */
      let moving = new Set<string>()
      let frame: number | undefined
      const media = createSceneSurfaceMedia(context.scene)
      const embed = createSceneSurfaceEmbed(context.scene)
      const setMetadata = (entry: QuiSceneEntry, style: NativeQssResolvedStyle) => {
        context.scene.host.nodes.setNodeMetadata?.(entry.hostNode, {
          quiId: entry.node.id,
          ...((entry.node.kind === 'Backdrop' && !entry.node.pointerEventsNone) || nativeUiTakesPointer(entry.node) ? { elementId: entry.elementId } : {}),
          quiIntent: entry.node.intent,
          quiControl: entry.node.control,
          quiStyle: style,
          disabled: entry.node.accessibility?.disabled,
          quiKind: entry.node.kind,
        })
      }
      const interaction = (elementId: string, node: Node): NativeUiInteraction | undefined => {
        if (node.accessibility?.disabled)
          return undefined
        const key = nodeKey(elementId, node.id)
        const focusVisible = ringed() === key
        const states = node.stateStyles
        return {
          // Visible focus borrows the hover style of a node that has no focus style of its own.
          hovered: targets.hovered === key || (focusVisible && !states?.focus && !states?.['focus-visible']),
          pressed: targets.pressed === key,
          focused: focus.current === key,
          focusVisible,
        }
      }
      const linkState = (elementId: string, { accessibility, id, stateStyles }: TextRun) => {
        if (id === undefined || accessibility?.disabled)
          return undefined
        const key = nodeKey(elementId, id)
        const state = nativeUiInteractionState({ stateStyles }, {
          hovered: targets.hovered === key,
          pressed: targets.pressed === key,
          focused: focus.current === key,
          focusVisible: ringed() === key,
        })
        // A link without a focus style of its own gets a ring.
        return ringed() === key && (!state || state === 'hover') ? 'focus-visible' : state
      }
      const paint = (entry: QuiSceneEntry, now: number) => {
        const style = paintSceneNode(
          context.scene.host.nodes,
          entry.node,
          entry.hostNode,
          entry,
          ringed() === entryKey(entry) ? 'focus-visible' : undefined,
          entry.z,
          motions.get(entry.elementId)?.motion.frame(entry.node, now),
          entries.get(entry.parentId)?.filter,
        )
        entry.text?.repaint(style, run => linkState(entry.elementId, entry.node.runs![run]!), entry.filter)
        return style
      }
      /** Paint the nodes that changed. A node draws its colors filtered, so a new filter also repaints everything in it. */
      const repaint = (now: number, changed: (entry: QuiSceneEntry) => boolean, painted?: (entry: QuiSceneEntry, style: NativeQssResolvedStyle) => void) => {
        const filtered = new Set<string>()
        // Parents come before their children.
        for (const entry of entries.values()) {
          if (entry.link)
            continue
          const inherited = filtered.has(entry.parentId)
          if (!inherited && !changed(entry))
            continue
          const style = motions.get(entry.elementId)?.motion.frame(entry.node, now).style ?? entry.node.style
          const filter = sceneColorFilter(style, entries.get(entry.parentId)?.filter)
          if (inherited || JSON.stringify(filter) !== JSON.stringify(entry.filter)) {
            filtered.add(entry.hostNode.id)
            entry.filter = filter
            for (const draw of entry.sprites) draw(filter)
          }
          const result = paint(entry, now)
          if (changed(entry))
            painted?.(entry, result)
        }
      }
      const running = (now: number) => new Set([...motions].flatMap(([elementId, { motion }]) =>
        motion.running(now).map(nodeId => nodeKey(elementId, nodeId))))
      /** Repaint only the nodes in transition, until the last one arrives. */
      const animate = () => {
        for (const key of running(context.scene.host.runtime.now()))
          moving.add(key)
        if (!moving.size || frame !== undefined)
          return
        frame = context.scene.host.scheduler.requestFrame(() => {
          frame = undefined
          const now = context.scene.host.runtime.now()
          const previous = moving
          moving = running(now)
          repaint(now, (entry) => {
            const key = entryKey(entry)
            return previous.has(key) || moving.has(key)
          })
          animate()
        })
      }
      /** Move the pointer or focus, and repaint the nodes this changes. {@link sendQueued} then reports the focus. */
      const interact = (next: typeof targets, moveFocus?: () => SurfaceNodeIntent[]) => {
        const states = () => [targets.hovered, targets.pressed, focus.current, ringed()]
        const before = states()
        Object.assign(targets, next)
        if (moveFocus)
          queue(moveFocus())
        const after = states()
        const changed = new Set(before.flatMap((key, index) => key === after[index] ? [] : [key, after[index]]))
        if (!changed.size)
          return
        const now = context.scene.host.runtime.now()
        for (const [elementId, { motion, root }] of motions)
          motion.update(root, now, node => interaction(elementId, node))
        repaint(now, entry => paintedKeys(entry).some(key => changed.has(key)), setMetadata)
        animate()
      }
      const dispatch = async (
        intent: Intent | undefined,
        elementId: string,
        surfaceKey?: string,
        extraMetadata?: Record<string, boolean | null | number | string>,
      ) => {
        if (intent) {
          const mergedMetadata = extraMetadata
            ? { ...(intent.metadata || {}), ...extraMetadata }
            : intent.metadata
          await context.getPipeline().emit(intent.event, {
            ...(mergedMetadata || {}),
            metadata: mergedMetadata,
            elementId,
            ...(surfaceKey ? { surfaceKey } : {}),
            action: intent.action,
            choiceId: intent.choiceId,
          })
        }
      }
      const surfaceOf = (id: string) => {
        const [prefix = ''] = [...surfaces.keys()].filter(prefix => id.startsWith(prefix)).sort((a, b) => b.length - a.length)
        return surfaces.get(prefix)
      }
      const send = async ({ id, intent }: SurfaceNodeIntent, extraMetadata?: Record<string, boolean | string>) => {
        const surface = surfaceOf(id)
        if (surface)
          await dispatch(intent, surface.elementId, surface.surfaceKey, extraMetadata)
      }
      /** A handler can replace the surface, so what to send and where to is settled here. */
      function queue(intents: readonly SurfaceNodeIntent[]) {
        for (const { id, intent } of intents) {
          const surface = surfaceOf(id)
          if (surface)
            outbox.push({ ...surface, intent })
        }
      }
      const sendQueued = async () => {
        for (let next = outbox.shift(); next; next = outbox.shift())
          await dispatch(next.intent, next.elementId, next.surfaceKey)
      }
      /**
       * A node's size before CSS transforms and where it is on the stage as
       * painted now, or at rest: `[a, b, c, d, e, f]` as in CSS `matrix()`.
       */
      const placementOf = (entry: QuiSceneEntry, resting = false) => {
        const now = context.scene.host.runtime.now()
        let size = { width: 0, height: 0 }
        let matrix = [1, 0, 0, 1, 0, 0]
        for (let current: QuiSceneEntry | undefined = entry; current; current = entries.get(current.parentId)) {
          const { bounds, style } = (!resting && motions.get(current.elementId)?.motion.frame(current.node, now)) || current.node
          const { x, y, width, height, scaleX, scaleY, rotation } = sceneNodePlacement(bounds, style, current.logicalOrigin)
          if (current === entry)
            size = { width, height }
          const cos = Math.cos(rotation * Math.PI / 180)
          const sin = Math.sin(rotation * Math.PI / 180)
          const place = (px: number, py: number) => [cos * scaleX * px - sin * scaleY * py, sin * scaleX * px + cos * scaleY * py]
          const [a, b, c, d, e, f] = matrix as [number, number, number, number, number, number]
          const [left, top] = place(e, f) as [number, number]
          matrix = [...place(a, b), ...place(c, d), left + x, top + y]
        }
        return { ...size, matrix: matrix as [number, number, number, number, number, number] }
      }
      type Placement = ReturnType<typeof placementOf>
      const stagePoint = ({ matrix: [a, b, c, d, e, f] }: Placement, x: number, y: number) => ({ x: a * x + c * y + e, y: b * x + d * y + f })
      /** The upright box around a node on the stage. */
      const displayedBounds = (placement: Placement) => {
        const { width, height } = placement
        const corners = [[0, 0], [width, 0], [0, height], [width, height]].map(([x, y]) => stagePoint(placement, x!, y!))
        const [x, y] = [Math.min(...corners.map(p => p.x)), Math.min(...corners.map(p => p.y))]
        return { x, y, width: Math.max(...corners.map(p => p.x)) - x, height: Math.max(...corners.map(p => p.y)) - y }
      }
      /** Where a stage point falls in a node, in logical pixels before CSS transforms. */
      const localPoint = ({ matrix: [a, b, c, d, e, f] }: Placement, point: { x: number, y: number }) => {
        const [x, y, area] = [point.x - e, point.y - f, a * d - b * c]
        return { x: (d * x - c * y) / area, y: (a * y - b * x) / area }
      }
      const select = createSceneSelectPopup(context, {
        find(id) {
          const entry = entryAt(id)
          return entry && { node: { ...entry.node, bounds: displayedBounds(placementOf(entry, true)) }, elementId: entry.elementId }
        },
        onToggle(id, open) {
          const { elementId, node } = entryAt(id) ?? {}
          const chevron = node?.control?.kind === 'select' && elementId && entryAt(nodeKey(elementId, node.control.parts?.chevron ?? ''))
          // An arrow authored as text stays as it is.
          if (chevron && !chevron.node.text)
            context.scene.host.nodes.setNodeBoxStyle?.(chevron.hostNode, { ...chevron.node.style, shape: open ? 'chevron-up' : 'chevron-down' })
        },
        send: intent => send(intent),
      })
      /** The slider the pointer is dragging. A render replaces its entry, so it keeps the last place. */
      let drag: { key: string, range: RangeDrag, control: RangeControl, placement: Placement } | undefined
      const currentDrag = () => {
        const entry = drag && entryAt(drag.key)
        if (drag && entry?.node.control?.kind === 'range')
          Object.assign(drag, { control: entry.node.control, placement: placementOf(entry) })
        return drag
      }
      const moveDrag = (point: { x: number, y: number }) => {
        const dragged = currentDrag()
        if (!dragged)
          return
        const { control, key, placement, range } = dragged
        if (placement.width > 0)
          queue(range.move(control, localPoint(placement, point).x / placement.width).map(intent => ({ id: key, intent })))
      }
      const endDrag = () => {
        const dragged = currentDrag()
        drag = undefined
        if (dragged)
          queue(dragged.range.end(dragged.control).map(intent => ({ id: dragged.key, intent })))
      }
      const pointerHost: SurfacePointerHost = {
        hit(x, y, skip) {
          const { nodes } = context.scene.host
          const exclude: string[] = []
          for (;;) {
            const hit = nodes.hitTest?.(context.scene.getRootNode(), { x, y }, { metadataKeys: ['elementId', 'choiceId'], ...(exclude.length ? { exclude } : {}) })
            const entry = hit && entries.get(hit.node.id)
            const key = entry && entryKey(entry)
            if (key === undefined || !skip?.(key))
              return key
            // A host that does not know the option finds the same node again.
            if (exclude.includes(hit!.node.id))
              return undefined
            exclude.push(hit!.node.id)
          }
        },
        local(id, x, y) {
          const entry = entryAt(id)
          const point = entry && localPoint(placementOf(entry), { x, y })
          return point && [point.x, point.y]
        },
        canScroll(id, deltaX, deltaY) {
          const state = scrollPositions.get(id)
          const room = (delta: number, { max, offset }: ScrollAxis) => delta < 0 ? offset > 0 : delta > 0 && offset < max
          return !!state && (room(deltaX, state.x) || room(deltaY, state.y))
        },
      }
      const reportIntent = (error: unknown) => context.reportError(error, {
        message: 'A UI intent failed.',
        phase: 'renderer-scene:qui',
        pluginName: '@quajs/renderer-scene/qui',
      })
      /** Show the dragged node as pressed, and wait for a long press. */
      const followPointer = () => {
        const pressed = pointer.dragging ?? (finger !== undefined && pointer.claimed(finger) ? undefined : targets.pressed)
        if (pressed !== targets.pressed)
          interact({ pressed })
        const { runtime, scheduler } = context.scene.host
        if (longPress !== undefined)
          scheduler.clearTimeout(longPress)
        longPress = pointer.deadline === undefined
          ? undefined
          : scheduler.setTimeout(() => {
              longPress = undefined
              queue(pointer.tick(pointerHost, runtime.now()))
              followPointer()
              void sendQueued().catch(reportIntent)
            }, Math.max(0, pointer.deadline - runtime.now()))
      }
      /** A node and everything around it, from the inside out. */
      const chainOf = (entry: QuiSceneEntry | undefined) => {
        const chain: QuiSceneEntry[] = []
        for (let at = entry; at; at = entries.get(at.parentId))
          chain.push(at)
        return chain
      }
      type PointerEventName = 'pointerDown' | 'pointerUp' | 'pointerMove' | 'pointerEnter' | 'pointerLeave'
      const queuePointer = (entry: QuiSceneEntry | undefined, name: PointerEventName, point: { x: number, y: number }, button: number) => {
        const intent = entry?.node.events?.[name]
        if (entry && intent && !entry.node.accessibility?.disabled)
          queue([{ id: entryKey(entry), intent: { ...intent, metadata: { ...intent.metadata, ...localPoint(placementOf(entry), point), stageX: point.x, stageY: point.y, button } } }])
      }
      /** The innermost enabled node with this binding gets the event. */
      const queueInnermost = (entry: QuiSceneEntry | undefined, name: PointerEventName, point: { x: number, y: number }, button: number) =>
        queuePointer(chainOf(entry).find(({ node }) => node.events?.[name] && !node.accessibility?.disabled), name, point, button)
      /** Report which nodes the pointer left and entered. Returns the one that looks hovered. */
      const pointAt = (key: string | undefined, at: { x: number, y: number }, button: number) => {
        const entry = entryAt(key)
        const before = chainOf(entryAt(pointed))
        const after = chainOf(entry)
        pointed = key
        for (const left of before) {
          if (!after.includes(left))
            queuePointer(left, 'pointerLeave', at, button)
        }
        for (const entered of [...after].reverse()) {
          if (!before.includes(entered))
            queuePointer(entered, 'pointerEnter', at, button)
        }
        return after.find(({ node }) => takesClick(node) || node.stateStyles)
      }
      /** Whether the pointer session used an event. Several listeners ask, in any order. */
      const answers = new WeakMap<SceneHostInputEvent, boolean>()
      const answer = (event: SceneHostInputEvent, decide: () => boolean) => {
        const used = answers.get(event) ?? decide()
        answers.set(event, used)
        return used
      }
      const takesKey = (event: SceneHostInputEvent) => answer(event, () => {
        const { code, key = code ?? '' } = event
        const intents = pointer.key(pointerHost, focus.current, code && CODE_KEYS.has(code) ? code : key, keyModifiers(event))
        if (!intents)
          return false
        queue(intents)
        followPointer()
        return true
      })
      const render = createSceneProjectionTask(context, 'qui', async (scene) => {
        media.begin()
        embed.begin()
        topSurface = undefined
        entries.clear()
        for (const dispose of backdropDisposers)
          dispose()
        backdropDisposers.clear()
        for (const id of layers) {
          scene.clearLayer(id)
          scene.releaseLayerResources(id)
        }
        const view = scene.getViewState()
        if (view.ui.visible === false) {
          select.close()
          drag = undefined
          scrollPositions.clear()
          motions.clear()
          targets.hovered = targets.pressed = pointed = undefined
          pointer.commitAll([])
          followPointer()
          media.finish()
          await embed.finish()
          return
        }
        const visibleScrollKeys = new Set<string>()
        const visibleElements = new Set<string>()
        const overlays: UiFeatureSurfaceOverlay[] = [
          ...Object.entries(view.ui.overlays || {}).flatMap(([elementId, overlay]) =>
            overlay.surface && matchesQuiSurfaceKey(overlay.surface.key, {
              surfaceKeys: options.surfaceKeys,
              surfaceKeyPrefixes: options.surfaceKeyPrefixes,
              allowRuntimeSurfaces: options.allowRuntimeSurfaces,
              contentPackageId: typeof overlay.contentPackageId === 'string' ? overlay.contentPackageId : undefined,
            })
              ? [{ ...overlay, renderMode: 'render-only' as const, elementId, surface: overlay.surface }]
              : []),
          ...createUiFeatureSurfaceOverlays(view as unknown as Record<string, unknown>, options.features),
        ]
        const shown = overlays.flatMap((overlay) => {
          if (overlay.visible === false || !overlay.surface.root)
            return []
          const placement = resolveUiOverlayStackPlacement({ overlayStack: overlay.overlayStack, stackPriority: overlay.stackPriority, zIndex: overlay.zIndex })
          return [{ overlay, root: withSelectArrows(overlay.surface.root as Node), order: 100 + placement.stackPriority * 10000 + placement.zIndex }]
        }).sort((a, b) => a.order - b.order)
        const top = shown[shown.length - 1]
        topSurface = top && { elementId: top.overlay.elementId, modal: top.overlay.interactive === true || !viewAllowsHudChrome(view) }
        surfaces.clear()
        for (const { overlay } of shown)
          surfaces.set(nodeKey(overlay.elementId, ''), { elementId: overlay.elementId, surfaceKey: overlay.surface.key })
        // Before painting, so the first paint already shows where focus went.
        const roots = shown.map(({ overlay, root }) => ({ prefix: nodeKey(overlay.elementId, ''), root }))
        queue(focus.commitAll(roots))
        pointer.commitAll(roots)
        for (const { overlay, root, order } of shown) {
          const id = `qui:${overlay.elementId}`
          layers.add(id)
          const parent = scene.getLayerNode(id, 'qui-layer', order)
          const anchor = overlay.surface.safeAreaAnchor
          const { aspectSafeArea: authored, safeArea: safe } = scene.getStageLayout()
          const shift = (axis: 'x' | 'y', extent: 'width' | 'height', factor: number) =>
            safe[axis] - authored[axis] + (safe[extent] - authored[extent]) * Math.max(0, Math.min(1, factor))
          const anchored = anchor && anchor.length === 2 && anchor.every(Number.isFinite)
          const surfaceKey = overlay.surface.key
          const known = motions.get(overlay.elementId)
          const motion = known?.surfaceKey === surfaceKey ? known.motion : new SurfaceMotion()
          const now = scene.host.runtime.now()
          visibleElements.add(overlay.elementId)
          motions.set(overlay.elementId, { surfaceKey, root, motion })
          motion.update(root, now, node => interaction(overlay.elementId, node))
          await renderSceneSurface(root, parent, {
            nodes: scene.host.nodes,
            motion,
            now,
            stateFor: node => ringed() === nodeKey(overlay.elementId, node.id) ? 'focus-visible' : undefined,
            onNode(node, hostNode, parentNode, origin, style, placement) {
              const entry = { node, hostNode, elementId: overlay.elementId, surfaceKey, ...origin, ...placement, parentId: parentNode.id, sprites: [] }
              entries.set(hostNode.id, entry)
              setMetadata(entry, style)
            },
            onSprite: (_node, hostNode, draw) => {
              entries.get(hostNode.id)?.sprites.push(draw)
            },
            measureText: sceneTextMeasure(scene.host),
            runStateFor: (node, run) => linkState(overlay.elementId, node.runs![run]!),
            onText(node, hostNode, text) {
              const entry = entries.get(hostNode.id)!
              entry.text = text
              text.layout.fragments.forEach(({ run, x, top, width, height }, index) => {
                const { accessibility, id, intent } = node.runs![run]!
                if (id === undefined || !intent)
                  return
                const link: QuiSceneEntry = {
                  ...entry,
                  node: { id, kind: 'Text', visible: true, bounds: { x, y: top, width, height }, intent, accessibility },
                  hostNode: text.handles[index]!,
                  parentId: hostNode.id,
                  logicalOrigin: { x: 0, y: 0 },
                  sprites: [],
                  text: undefined,
                  link: true,
                }
                entries.set(link.hostNode.id, link)
                setMetadata(link, {})
              })
            },
            captureBackdrop: scene.host.capture?.captureBackdrop && (async () => {
              const layout = scene.getStageLayout()
              await scene.waitForAssets?.()
              const backdrop = await scene.host.capture!.captureBackdrop!({ x: layout.viewportX, y: layout.viewportY, width: layout.viewportWidth, height: layout.viewportHeight })
              backdropDisposers.add(backdrop.dispose)
              return backdrop.resource
            }),
            async presentMedia(kind, playback, node, handle, provenance, filter) {
              const draw = await media.present(scene, id, kind, playback, node, handle, { ...overlay, ...provenance }, filter)
              if (draw)
                entries.get(handle.id)?.sprites.push(draw)
            },
            presentEmbed: (embedProj, node, handle, provenance) => embed.present(scene, overlay.elementId, embedProj, node, handle, { ...overlay, ...provenance }),
            async resolveImage(image, node, provenance) {
              let resource
              for (const targetPackageId of runtimePackageCandidatesFromMetadata({ ...overlay, ...provenance }) || []) {
                resource = await scene.resolveAsset(image.assetType as AssetType, image.assetName, { targetPackageId })
                if (resource)
                  break
              }
              resource ||= await scene.resolveAsset(image.assetType as AssetType, image.assetName)
              if (resource)
                scene.setLayerResource(id, image === node.style?.backgroundImage && node.image ? `${node.id}:background` : node.id, resource)
              return resource
            },
            scrollOffset(node, extent) {
              const key = nodeKey(overlay.elementId, node.id)
              visibleScrollKeys.add(key)
              const previous = scrollPositions.get(key)
              const x = scrollAxis(node.scrollOffsetX ?? 0, extent.x, previous?.x)
              const y = scrollAxis(node.scrollOffsetY ?? 0, extent.y, previous?.y)
              scrollPositions.set(key, { x, y })
              return { x: x.offset, y: y.offset }
            },
          }, anchored ? { x: -shift('x', 'width', anchor[0]), y: -shift('y', 'height', anchor[1]) } : undefined)
        }
        media.finish()
        await embed.finish()
        select.follow()
        const dragged = drag && entryAt(drag.key)?.node
        if (dragged?.control?.kind !== 'range' || dragged.accessibility?.disabled)
          drag = undefined
        for (const role of ['hovered', 'pressed'] as const) {
          if (!entryAt(targets[role]))
            targets[role] = undefined
        }
        if (!entryAt(pointed))
          pointed = undefined
        for (const key of scrollPositions.keys()) {
          if (!visibleScrollKeys.has(key))
            scrollPositions.delete(key)
        }
        for (const elementId of motions.keys()) {
          if (!visibleElements.has(elementId))
            motions.delete(elementId)
        }
        animate()
        // Not awaited: a handler can wait for the next render.
        void sendQueued().catch(reportIntent)
      })
      context.addDisposer(onSceneFontsChanged(context.scene.host, () => void render()))
      /** Move the sticky boxes of a viewport from where they stuck `before` to where they stick now. */
      const restick = (parent: QuiSceneEntry, view: Rect, before: Rect, move: (entry: QuiSceneEntry, dx: number, dy: number) => void) => {
        for (const entry of entries.values()) {
          if (entry.parentId !== parent.hostNode.id || entry.link)
            continue
          const [x, y] = nativeUiStickyShift(entry.node, view)
          const [oldX, oldY] = nativeUiStickyShift(entry.node, before)
          if (x !== oldX || y !== oldY)
            move(entry, oldX - x, oldY - y)
          if (entry.node.kind !== 'Scroll')
            restick(entry, { ...view, x: view.x - x, y: view.y - y }, { ...before, x: before.x - oldX, y: before.y - oldY }, move)
        }
      }
      const scrollTo = (entry: QuiSceneEntry, x: number, y: number) => {
        const state = scrollPositions.get(nodeKey(entry.elementId, entry.node.id))
        if (!state)
          return
        const nextX = Math.max(0, Math.min(state.x.max, x))
        const nextY = Math.max(0, Math.min(state.y.max, y))
        const dx = nextX - state.x.offset
        const dy = nextY - state.y.offset
        state.x.offset = nextX
        state.y.offset = nextY
        if ([...entries.values()].some(child => child.elementId === entry.elementId && child.lifted)) {
          void render()
          return
        }
        const now = context.scene.host.runtime.now()
        const move = (child: QuiSceneEntry, dx: number, dy: number) => {
          child.x += dx
          child.y += dy
          child.logicalOrigin.x += dx
          child.logicalOrigin.y += dy
          paint(child, now)
        }
        for (const child of entries.values()) {
          if (child.parentId === entry.hostNode.id)
            move(child, dx, dy)
        }
        restick(entry, nativeUiScrolledView(entry.node, nextX, nextY), nativeUiScrolledView(entry.node, nextX - dx, nextY - dy), move)
      }
      /** Turn the wheel. Returns whether a node took it from the application, rather than a viewport. */
      const turnWheel = (event: SceneHostInputEvent) => answer(event, () => {
        const layout = context.scene.getStageLayout()
        const at = clientPointToStageLogical(layout, { clientX: event.x ?? 0, clientY: event.y ?? 0 })
        let [deltaX, deltaY] = [event.metadata?.deltaX, event.metadata?.deltaY].map(delta => Number(delta || 0) / layout.scale) as [number, number]
        if (!at.insideStage || !Number.isFinite(deltaX) || !Number.isFinite(deltaY))
          return false
        const modifiers = keyModifiers(event)
        // As in browsers, Shift turns a wheel sideways.
        if (modifiers.shift && deltaX === 0)
          [deltaX, deltaY] = [deltaY, 0]
        const { intents, scroll } = pointer.wheel(pointerHost, { x: at.x, y: at.y, deltaX, deltaY, ...modifiers })
        queue(intents)
        const entry = entryAt(scroll)
        const state = scroll === undefined ? undefined : scrollPositions.get(scroll)
        if (entry && state) {
          scrollTo(entry, state.x.offset + deltaX, state.y.offset + deltaY)
          const intent = entry.node.events?.scroll
          if (intent)
            queue([{ id: entryKey(entry), intent: { ...intent, metadata: { ...intent.metadata, scrollX: state.x.offset, scrollY: state.y.offset } } }])
        }
        return intents.length > 0
      })
      const scrollRequest = (event: { event: { payload: unknown } }) => {
        const payload = (event.event.payload ?? {}) as { elementId?: string, nodeId?: string, edge?: string }
        const entry = [...entries.values()].find(entry => entry.elementId === payload.elementId && entry.node.id === payload.nodeId && entry.node.kind === 'Scroll')
        if (entry && (payload.edge === 'start' || payload.edge === 'end')) {
          const state = scrollPositions.get(nodeKey(entry.elementId, entry.node.id))
          if (state)
            scrollTo(entry, state.x.offset, payload.edge === 'start' ? 0 : state.y.max)
        }
      }
      const focusRequest = async (event: { event: { payload: unknown } }) => {
        const { elementId, nodeId } = (event.event.payload ?? {}) as { elementId?: string, nodeId?: string }
        const prefix = elementId === undefined ? undefined : nodeKey(elementId, '')
        if (prefix === undefined || !surfaces.has(prefix) || (!nodeId && !focus.current?.startsWith(prefix)))
          return
        interact({}, () => focus.focus(nodeId ? prefix + nodeId : undefined))
        await sendQueued()
      }
      context.getPipeline().on('native-ui/scroll', scrollRequest)
      context.getPipeline().on('native-ui/focus', focusRequest)
      context.addDisposer(() => {
        context.getPipeline().off('native-ui/scroll', scrollRequest)
        context.getPipeline().off('native-ui/focus', focusRequest)
      })
      context.addDisposer(context.scene.registerKeyInterceptor(async (event) => {
        if (select.open || context.getViewState().ui.visible === false)
          return false
        const used = event.kind === 'keyboard' && event.phase === 'down' ? takesKey(event) : event.phase === 'wheel' && turnWheel(event)
        await sendQueued()
        return used
      }))
      context.addDisposer(context.scene.registerKeyInterceptor(async (event) => {
        const command = event.metadata?.command
        if (event.kind !== 'gamepad' || !topSurface || !context.getViewState().ui.visible || !['choice:previous', 'choice:next', 'choice:confirm'].includes(String(command)))
          return false
        // An open modal comes before a surface stacked over it, such as a notice.
        const { elementId } = topSurface
        const modal = focus.scope !== undefined || topSurface.modal
        if (!modal && context.getViewState().choices.some(choice => choice.enabled))
          return false
        const buttons = focus.focusable().flatMap((key) => {
          const entry = entryAt(key)
          if (!entry || !isOperable(entry.node) || (focus.scope === undefined && entry.elementId !== elementId))
            return []
          const placement = placementOf(entry)
          const { nodes } = context.scene.host
          if (!nodes.hitTest)
            return [entry]
          const hit = nodes.hitTest(context.scene.getRootNode(), stagePoint(placement, placement.width / 2, placement.height / 2), { metadataKeys: ['elementId', 'choiceId'] })
          let at = hit && entries.get(hit.node.id)
          while (at && at !== entry)
            at = entries.get(at.parentId)
          return at ? [entry] : []
        })
        const moveTo = async (entry: QuiSceneEntry) => {
          interact({}, () => {
            focus.setKeyboard(true)
            return focus.focus(entryKey(entry))
          })
          await sendQueued()
        }
        const index = buttons.findIndex(entry => entryKey(entry) === focus.current)
        const confirm = command === 'choice:confirm'
        if (!modal && confirm && index < 0)
          return false
        if (!buttons.length || event.phase === 'up' || event.repeat)
          return modal || index >= 0
        const delta = command === 'choice:previous' ? -1 : 1
        const entry = buttons[index]
        const control = entry?.node.control
        if (entry && control && (control.kind === 'range' || control.kind === 'select') && [14, 15].includes(Number(event.metadata?.button))) {
          const intents = control.kind === 'range'
            ? nativeUiRangeKeyIntents(control, delta < 0 ? 'ArrowLeft' : 'ArrowRight')
            : [control.options[control.selectedIndex + delta]?.intent]
          for (const intent of intents ?? [])
            await dispatch(intent, entry.elementId, entry.surfaceKey)
        }
        else if (confirm) {
          const target = entry || buttons[0]!
          await moveTo(target)
          const field = target.node.control
          if (field?.kind === 'select')
            select.toggle(entryKey(target))
          else
            await dispatch(field ? nativeUiToggleIntent(field) : target.node.intent, target.elementId, target.surfaceKey)
        }
        else {
          const next = index < 0 ? (delta > 0 ? 0 : buttons.length - 1) : (index + delta + buttons.length) % buttons.length
          await moveTo(buttons[next]!)
        }
        return true
      }))
      context.addDisposer(context.scene.host.input.onInput(async (event) => {
        if (await select.input(event))
          return
        if (event.kind === 'focus' && event.phase === 'blur') {
          endDrag()
          queue(pointer.cancel(pointerHost))
          finger = pointed = undefined
          interact({ hovered: undefined, pressed: undefined })
          followPointer()
          await sendQueued()
        }
        if (event.kind === 'keyboard' && event.phase === 'down' && context.getViewState().ui.visible !== false) {
          if (takesKey(event)) {
            await sendQueued()
            return
          }
          const key = typeof event.key === 'string' ? event.key : String(event.metadata?.key ?? '')
          const code = typeof event.code === 'string' ? event.code : String(event.metadata?.code ?? key)
          const focusedEntry = entryAt(focus.current)
          const binding = focus.keyBinding()
          if (binding) {
            const modifiers = Object.fromEntries(['shift', 'ctrl', 'alt', 'meta'].map(name => [name, event.metadata?.[name] === true]))
            await send(binding, { key, code, ...modifiers, repeat: event.repeat === true })
          }
          const control = focusedEntry?.node.control
          if (focusedEntry && control?.kind === 'textField') {
            const text = typeof event.metadata?.text === 'string' ? event.metadata.text : undefined
            await dispatch(fieldIntent(control, key, text), focusedEntry.elementId, focusedEntry.surfaceKey)
          }
          return
        }
        if (event.kind !== 'pointer' || event.x === undefined || event.y === undefined || context.getViewState().ui.visible === false)
          return
        if (event.phase === 'wheel') {
          turnWheel(event)
          await sendQueued()
          return
        }
        const [id, button] = [Number(event.metadata?.pointerId ?? 0), Number(event.metadata?.button ?? 0)]
        if (finger !== undefined && finger !== id)
          return
        const { insideStage, x, y } = clientPointToStageLogical(context.scene.getStageLayout(), { clientX: event.x, clientY: event.y })
        const at = { x, y }
        const [down, up] = [event.phase === 'down', event.phase === 'up']
        const primary = button === 0
        const input = { x, y, button, pointer: id, touch: event.metadata?.pointerType === 'touch', time: context.scene.host.runtime.now() }
        if (down)
          finger = id
        if (drag && !down && primary) {
          moveDrag(at)
          if (up)
            endDrag()
        }
        // What the pointer drags gets all of its events, wherever it is.
        const held = pointer.dragging ?? drag?.key
        const key = held ?? (insideStage ? pointerHost.hit(x, y) : undefined)
        const entry = entryAt(key)
        const target = held === undefined ? pointAt(key, at, button) : undefined
        const clicked = up && primary && held === undefined && !pointer.claimed(id) && !!target && targets.pressed === entryKey(target)
        if (down || up || event.phase === 'move')
          queueInnermost(entry, down ? 'pointerDown' : up ? 'pointerUp' : 'pointerMove', at, button)
        interact({
          ...(held === undefined ? { hovered: target && entryKey(target) } : {}),
          ...(primary && down ? { pressed: target && entryKey(target) } : {}),
          ...(primary && up ? { pressed: undefined } : {}),
        }, down && insideStage ? () => focus.press(key) : undefined)
        const control = entry?.node.control
        if (down && primary && !drag && entry && control?.kind === 'range' && !entry.node.accessibility?.disabled) {
          drag = { key: key!, range: new RangeDrag(control), control, placement: placementOf(entry) }
          moveDrag(at)
        }
        const active = clicked ? chainOf(target).find(({ node }) => takesClick(node)) : undefined
        const activated = active?.node.accessibility?.disabled ? undefined : active
        const opens = activated?.node.control?.kind === 'select'
        const intent = activated && !opens ? activated.node.control ? nativeUiToggleIntent(activated.node.control) : activated.node.intent : undefined
        if (activated && intent)
          queue([{ id: entryKey(activated), intent }])
        const known: SurfacePointerHost = { ...pointerHost, hit: (x, y, skip) => skip ? pointerHost.hit(x, y, skip) : key }
        queue(down ? pointer.press(known, input) : up ? pointer.release(known, input) : pointer.move(known, input))
        if (held === undefined && pointer.dragging !== undefined) {
          // The drag starts here. Whatever the pointer reached with it is no longer hovered.
          const within = chainOf(entryAt(pointed)).some(node => entryKey(node) === pointer.dragging)
          const next = pointAt(within ? pointed : pointer.dragging, at, button)
          interact({ hovered: next && entryKey(next) })
        }
        // Another button can still be down.
        if (up && (primary || pointer.pointer === undefined))
          finger = undefined
        followPointer()
        if (up && held !== undefined) {
          const next = pointAt(insideStage ? pointerHost.hit(x, y) : undefined, at, button)
          interact({ hovered: next && entryKey(next) })
        }
        await sendQueued()
        if (activated && opens)
          select.toggle(entryKey(activated))
      }))
      context.addDisposer(() => {
        if (frame !== undefined)
          context.scene.host.scheduler.cancelFrame(frame)
        if (longPress !== undefined)
          context.scene.host.scheduler.clearTimeout(longPress)
        motions.clear()
        moving.clear()
        select.close()
        media.dispose()
        void embed.dispose()
        entries.clear()
        scrollPositions.clear()
        for (const dispose of backdropDisposers)
          dispose()
        backdropDisposers.clear()
        for (const id of layers) {
          context.scene.clearLayer(id)
          context.scene.releaseLayerResources(id)
        }
      })
      void render()
    },
  })
}
