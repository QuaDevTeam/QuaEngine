import type { AssetType } from '@quajs/assets'
import type { NativeUiSurfaceIntentProjection as Intent, NativeQssResolvedStyle, NativeUiInteraction, NativeUiSurfaceNodeProjection as Node, NativeUiSurfaceRangeControlProjection as RangeControl, NativeUiSurfaceRect as Rect, SurfaceNodeIntent, NativeUiSurfaceTextFieldControlProjection as TextControl, NativeUiSurfaceTextRunProjection as TextRun } from '@quajs/quaui/runtime'
import type { NativeUiColorMatrix, SceneText } from '@quajs/quaui/scene'
import type { UiFeatureSurfaceEntry, UiFeatureSurfaceOverlay } from '@quajs/render-core'
import type { SceneHostNode } from '@quajs/scene-host'
import { nativeUiDeleteText, nativeUiInsertText, nativeUiInteractionState, nativeUiRangeKeyIntents, nativeUiScrolledView, nativeUiStepNumber, nativeUiStickyShift, nativeUiTextIntent, nativeUiToggleIntent, RangeDrag, SurfaceFocus, SurfaceMotion } from '@quajs/quaui/runtime'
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
      /** The nodes under the pointer, by {@link nodeKey}. */
      const targets: { hovered?: string, pressed?: string } = {}
      /** Keyboard focus across every visible surface. Its ids are {@link nodeKey}s. */
      const focus = new SurfaceFocus()
      const surfaces = new Map<string, { elementId: string, surfaceKey: string }>()
      /** Focus and slider intents on their way to the pipeline, in order. */
      const outbox: SurfaceNodeIntent[] = []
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
          ...(entry.node.intent || entry.node.control || entry.node.sticky || ['Panel', 'Backdrop', 'Scroll'].includes(entry.node.kind) ? { elementId: entry.elementId } : {}),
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
          outbox.push(...moveFocus())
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
      const send = async ({ id, intent }: SurfaceNodeIntent, extraMetadata?: Record<string, boolean | string>) => {
        const [prefix = ''] = [...surfaces.keys()].filter(prefix => id.startsWith(prefix)).sort((a, b) => b.length - a.length)
        const surface = surfaces.get(prefix)
        if (surface)
          await dispatch(intent, surface.elementId, surface.surfaceKey, extraMetadata)
      }
      const sendQueued = async () => {
        for (let next = outbox.shift(); next; next = outbox.shift())
          await send(next)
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
          if (chevron)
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
          outbox.push(...range.move(control, localPoint(placement, point).x / placement.width).map(intent => ({ id: key, intent })))
      }
      const endDrag = () => {
        const dragged = currentDrag()
        drag = undefined
        if (dragged)
          outbox.push(...dragged.range.end(dragged.control).map(intent => ({ id: dragged.key, intent })))
      }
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
          targets.hovered = targets.pressed = undefined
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
          return [{ overlay, root: overlay.surface.root as Node, order: 100 + placement.stackPriority * 10000 + placement.zIndex }]
        }).sort((a, b) => a.order - b.order)
        const top = shown[shown.length - 1]
        topSurface = top && { elementId: top.overlay.elementId, modal: top.overlay.interactive === true || !viewAllowsHudChrome(view) }
        surfaces.clear()
        for (const { overlay } of shown)
          surfaces.set(nodeKey(overlay.elementId, ''), { elementId: overlay.elementId, surfaceKey: overlay.surface.key })
        // Before painting, so the first paint already shows where focus went.
        outbox.push(...focus.commitAll(shown.map(({ overlay, root }) => ({ prefix: nodeKey(overlay.elementId, ''), root }))))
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
        void sendQueued().catch(error => context.reportError(error, {
          message: 'A UI intent failed.',
          phase: 'renderer-scene:qui',
          pluginName: '@quajs/renderer-scene/qui',
        }))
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
          interact({ hovered: undefined, pressed: undefined })
          await sendQueued()
        }
        if (event.kind === 'keyboard' && event.phase === 'down' && context.getViewState().ui.visible !== false) {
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
        const point = clientPointToStageLogical(context.scene.getStageLayout(), { clientX: event.x, clientY: event.y })
        if (drag && event.phase === 'move') {
          moveDrag(point)
          const events = entryAt(drag.key)?.node.events
          if (events?.pointerMove)
            outbox.push({ id: drag.key, intent: { ...events.pointerMove, metadata: { ...events.pointerMove.metadata, ...localPoint(drag.placement, point), button: 0 } } })
          await sendQueued()
          return
        }
        if (event.phase === 'up') {
          moveDrag(point)
          endDrag()
        }
        const left = entryAt(targets.hovered)
        const leftPlacement = left && placementOf(left)
        if (!point.insideStage) {
          interact({ hovered: undefined, ...(event.phase === 'up' ? { pressed: undefined } : {}) })
          if (left && leftPlacement && left.node.events?.pointerLeave)
            await dispatch(left.node.events.pointerLeave, left.elementId, left.surfaceKey, localPoint(leftPlacement, point))
          await sendQueued()
          return
        }
        const hit = context.scene.host.nodes.hitTest?.(context.scene.getRootNode(), point, { metadataKeys: ['elementId', 'choiceId'] })
        const entry = hit && entries.get(hit.node.id)
        if (event.phase === 'wheel') {
          let scroll = entry
          while (scroll && scroll.node.kind !== 'Scroll')
            scroll = entries.get(scroll.parentId)
          if (!scroll)
            return
          const state = scrollPositions.get(nodeKey(scroll.elementId, scroll.node.id))
          if (!state)
            return
          const scale = context.scene.getStageLayout().scale
          const dx = Number(event.metadata?.deltaX || 0) / scale
          const dy = Number(event.metadata?.deltaY || 0) / scale
          if (Number.isFinite(dx) && Number.isFinite(dy)) {
            scrollTo(scroll, state.x.offset + dx, state.y.offset + dy)
            if (scroll.node.events?.scroll) {
              await dispatch(scroll.node.events.scroll, scroll.elementId, scroll.surfaceKey, {
                scrollX: state.x.offset,
                scrollY: state.y.offset,
              })
            }
          }
          return
        }
        // Paint and measure before an intent can replace the surface.
        const placement = entry && placementOf(entry)
        const clicked = event.phase === 'up' && !!entry && targets.pressed === entryKey(entry)
        const key = entry && entryKey(entry)
        interact({
          hovered: key,
          ...(event.phase === 'down' ? { pressed: key } : {}),
          ...(event.phase === 'up' ? { pressed: undefined } : {}),
        }, event.phase === 'down' ? () => focus.press(key) : undefined)
        const pressedControl = entry?.node.control
        if (event.phase === 'down' && !drag && key && placement && pressedControl?.kind === 'range' && !entry.node.accessibility?.disabled && !Number(event.metadata?.button)) {
          drag = { key, range: new RangeDrag(pressedControl), control: pressedControl, placement }
          moveDrag(point)
        }
        if (left && leftPlacement && left !== entry && left.node.events?.pointerLeave && !left.node.accessibility?.disabled)
          await dispatch(left.node.events.pointerLeave, left.elementId, left.surfaceKey, localPoint(leftPlacement, point))
        if (!entry || !placement || entry.node.accessibility?.disabled) {
          await sendQueued()
          return
        }
        if (left !== entry && entry.node.events?.pointerEnter)
          await dispatch(entry.node.events.pointerEnter, entry.elementId, entry.surfaceKey, localPoint(placement, point))
        const pointerMeta = { ...localPoint(placement, point), button: Number(event.metadata?.button ?? 0) }
        if (event.phase === 'move' && entry.node.events?.pointerMove) {
          await dispatch(entry.node.events.pointerMove, entry.elementId, entry.surfaceKey, pointerMeta)
        }
        if (event.phase === 'down' && entry.node.events?.pointerDown) {
          await dispatch(entry.node.events.pointerDown, entry.elementId, entry.surfaceKey, pointerMeta)
        }
        await sendQueued()
        if (event.phase === 'up' && entry.node.events?.pointerUp) {
          await dispatch(entry.node.events.pointerUp, entry.elementId, entry.surfaceKey, pointerMeta)
        }
        if (!clicked)
          return
        const control = entry.node.control
        if (control?.kind === 'select')
          select.toggle(entryKey(entry))
        else
          await dispatch(control ? nativeUiToggleIntent(control) : entry.node.intent, entry.elementId, entry.surfaceKey)
      }))
      context.addDisposer(() => {
        if (frame !== undefined)
          context.scene.host.scheduler.cancelFrame(frame)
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
