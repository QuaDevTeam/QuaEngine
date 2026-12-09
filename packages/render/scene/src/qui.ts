import type { AssetType } from '@quajs/assets'
import type { NativeUiSurfaceIntentProjection as Intent, NativeQssResolvedStyle, NativeUiSurfaceNodeProjection as Node } from '@quajs/quaui/runtime'
import type { ScenePaintState } from '@quajs/quaui/scene'
import type { UiFeatureSurfaceEntry, UiFeatureSurfaceOverlay } from '@quajs/render-core'
import type { SceneHostNode } from '@quajs/scene-host'
import { paintSceneNode, renderSceneSurface } from '@quajs/quaui/scene'
import { clientPointToStageLogical, createUiFeatureSurfaceOverlays, matchesQuiSurfaceKey, resolveUiOverlayStackPlacement, viewAllowsHudChrome } from '@quajs/render-core'
import { defineSceneRendererPlugin } from './plugins/core'
import { createSceneProjectionTask } from './plugins/projection-task'
import { createSceneSurfaceEmbed } from './qui-embed'
import { createSceneSurfaceMedia } from './qui-media'
import { createSceneSelectPopup } from './qui-select'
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
      let topSurface: { elementId: string, order: number, modal: boolean } | undefined
      let focus: { elementId: string, nodeId: string } | undefined
      let hovered: string | undefined
      let pressed: string | undefined
      const isFocused = (entry: QuiSceneEntry) => focus?.elementId === entry.elementId && focus.nodeId === entry.node.id
      const states = new WeakMap<QuiSceneEntry, string | undefined>()
      const select = createSceneSelectPopup(context)
      const media = createSceneSurfaceMedia(context.scene)
      const embed = createSceneSurfaceEmbed(context.scene)
      const setMetadata = (entry: QuiSceneEntry, style: NativeQssResolvedStyle) => {
        context.scene.host.nodes.setNodeMetadata?.(entry.hostNode, {
          quiId: entry.node.id,
          ...(entry.node.intent || entry.node.control || ['Panel', 'Backdrop', 'Scroll'].includes(entry.node.kind) ? { elementId: entry.elementId } : {}),
          quiIntent: entry.node.intent,
          quiControl: entry.node.control,
          quiStyle: style,
          disabled: entry.node.accessibility?.disabled,
          quiKind: entry.node.kind,
        })
      }
      const paint = (entry: QuiSceneEntry, state?: ScenePaintState) => {
        if (!state && isFocused(entry))
          state = 'focus-visible'
        if (states.has(entry) && states.get(entry) === state)
          return
        states.set(entry, state)
        const style = paintSceneNode(context.scene.host.nodes, entry.node, entry.hostNode, entry, state, entry.z)
        setMetadata(entry, style)
      }
      const render = createSceneProjectionTask(context, 'qui', async (scene) => {
        select.close()
        media.begin()
        embed.begin()
        topSurface = undefined
        entries.clear()
        for (const dispose of backdropDisposers)
          dispose()
        backdropDisposers.clear()
        hovered = undefined
        for (const id of layers) {
          scene.clearLayer(id)
          scene.releaseLayerResources(id)
        }
        const view = scene.getViewState()
        if (view.ui.visible === false) {
          scrollPositions.clear()
          media.finish()
          await embed.finish()
          return
        }
        const visibleScrollKeys = new Set<string>()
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
        for (const overlay of overlays) {
          if (overlay.visible === false || !overlay.surface.root)
            continue
          const id = `qui:${overlay.elementId}`
          layers.add(id)
          const placement = resolveUiOverlayStackPlacement({ overlayStack: overlay.overlayStack, stackPriority: overlay.stackPriority, zIndex: overlay.zIndex })
          const order = 100 + placement.stackPriority * 10000 + placement.zIndex
          if (!topSurface || order >= topSurface.order)
            topSurface = { elementId: overlay.elementId, order, modal: overlay.interactive === true || !viewAllowsHudChrome(view) }
          const parent = scene.getLayerNode(id, 'qui-layer', order)
          const anchor = overlay.surface.safeAreaAnchor
          const { aspectSafeArea: authored, safeArea: safe } = scene.getStageLayout()
          const shift = (axis: 'x' | 'y', extent: 'width' | 'height', factor: number) =>
            safe[axis] - authored[axis] + (safe[extent] - authored[extent]) * Math.max(0, Math.min(1, factor))
          const anchored = anchor && anchor.length === 2 && anchor.every(Number.isFinite)
          await renderSceneSurface(overlay.surface.root as Node, parent, {
            nodes: scene.host.nodes,
            stateFor: node => focus?.elementId === overlay.elementId && focus.nodeId === node.id ? 'focus-visible' : undefined,
            onNode(node, hostNode, parentNode, origin, style, placement) {
              const entry = { node, hostNode, elementId: overlay.elementId, surfaceKey: overlay.surface.key, ...origin, ...placement, parentId: parentNode.id }
              entries.set(hostNode.id, entry)
              states.set(entry, isFocused(entry) ? 'focus-visible' : undefined)
              setMetadata(entry, style)
            },
            captureBackdrop: scene.host.capture?.captureBackdrop && (async () => {
              const layout = scene.getStageLayout()
              await scene.waitForAssets?.()
              const backdrop = await scene.host.capture!.captureBackdrop!({ x: layout.viewportX, y: layout.viewportY, width: layout.viewportWidth, height: layout.viewportHeight })
              backdropDisposers.add(backdrop.dispose)
              return backdrop.resource
            }),
            presentMedia: (kind, playback, node, handle, provenance) => media.present(scene, id, kind, playback, node, handle, { ...overlay, ...provenance }),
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
              const key = `${overlay.elementId}/${node.id}`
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
        if (focus && ![...entries.values()].some(isFocused))
          focus = undefined
        for (const key of scrollPositions.keys()) {
          if (!visibleScrollKeys.has(key))
            scrollPositions.delete(key)
        }
      })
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
      const displayedBounds = (entry: QuiSceneEntry) => {
        const bounds = { ...entry.node.bounds, x: 0, y: 0 }
        for (let current: QuiSceneEntry | undefined = entry; current; current = entries.get(current.parentId)) {
          bounds.x += current.node.bounds.x - current.logicalOrigin.x
          bounds.y += current.node.bounds.y - current.logicalOrigin.y
        }
        return bounds
      }
      const scrollTo = (entry: QuiSceneEntry, x: number, y: number) => {
        const state = scrollPositions.get(`${entry.elementId}/${entry.node.id}`)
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
        for (const child of entries.values()) {
          if (child.parentId === entry.hostNode.id) {
            child.x += dx
            child.y += dy
            child.logicalOrigin.x += dx
            child.logicalOrigin.y += dy
            states.delete(child)
            paint(child)
          }
        }
      }
      const scrollRequest = (event: { event: { payload: unknown } }) => {
        const payload = (event.event.payload ?? {}) as { elementId?: string, nodeId?: string, edge?: string }
        const entry = [...entries.values()].find(entry => entry.elementId === payload.elementId && entry.node.id === payload.nodeId && entry.node.kind === 'Scroll')
        if (entry && (payload.edge === 'start' || payload.edge === 'end')) {
          const state = scrollPositions.get(`${entry.elementId}/${entry.node.id}`)
          if (state)
            scrollTo(entry, state.x.offset, payload.edge === 'start' ? 0 : state.y.max)
        }
      }
      context.getPipeline().on('native-ui/scroll', scrollRequest)
      context.addDisposer(() => context.getPipeline().off('native-ui/scroll', scrollRequest))
      const setFocus = (next?: QuiSceneEntry) => {
        const previous = focus && [...entries.values()].find(isFocused)
        focus = next && { elementId: next.elementId, nodeId: next.node.id }
        if (previous)
          paint(previous)
        if (next)
          paint(next)
      }
      context.addDisposer(context.scene.registerKeyInterceptor(async (event) => {
        const command = event.metadata?.command
        if (event.kind !== 'gamepad' || !topSurface || !context.getViewState().ui.visible || !['choice:previous', 'choice:next', 'choice:confirm'].includes(String(command)))
          return false
        if (!topSurface.modal && context.getViewState().choices.some(choice => choice.enabled))
          return false
        const buttons = [...entries.values()].filter((entry) => {
          const { node } = entry
          const interactiveControl = node.control && node.control.kind !== 'progress'
          if (topSurface?.elementId !== entry.elementId || node.accessibility?.disabled || node.kind === 'Backdrop' || (!node.intent && !interactiveControl))
            return false
          const bounds = displayedBounds(entry)
          const point = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
          const scene = context.scene
          if (!scene.host.nodes.hitTest)
            return true
          return scene.host.nodes.hitTest(scene.getRootNode(), point, { metadataKeys: ['elementId', 'choiceId'] })?.node.id === entry.hostNode.id
        })
        const index = buttons.findIndex(isFocused)
        const confirm = command === 'choice:confirm'
        if (!topSurface.modal && confirm && index < 0)
          return false
        if (!buttons.length || event.phase === 'up' || event.repeat)
          return topSurface.modal || index >= 0
        const delta = command === 'choice:previous' ? -1 : 1
        const entry = buttons[index]
        const control = entry?.node.control
        if (entry && control && (control.kind === 'range' || control.kind === 'select') && [14, 15].includes(Number(event.metadata?.button))) {
          const next = Math.min(control.options.length - 1, Math.max(0, control.selectedIndex + delta))
          if (next !== control.selectedIndex)
            await dispatch(control.options[next]?.intent, entry.elementId)
        }
        else if (confirm) {
          const target = entry || buttons[0]!
          setFocus(target)
          const field = target.node.control
          if (!field)
            await dispatch(target.node.intent, target.elementId)
          else if (field.kind === 'switch')
            await dispatch(field.options[field.selectedIndex === 1 ? 0 : 1]?.intent, target.elementId)
          else if (field.kind === 'checkbox' && field.change)
            await dispatch({ ...field.change, metadata: { ...field.change.metadata, checked: !field.checked } }, target.elementId)
          else if (field.kind === 'radio' && !field.checked && field.change)
            await dispatch({ ...field.change, metadata: { ...field.change.metadata, checked: true } }, target.elementId)
        }
        else {
          const next = index < 0 ? (delta > 0 ? 0 : buttons.length - 1) : (index + delta + buttons.length) % buttons.length
          setFocus(buttons[next])
        }
        return true
      }))
      context.addDisposer(context.scene.host.input.onInput(async (event) => {
        if (await select.input(event))
          return
        const clearHover = () => {
          const previous = hovered && entries.get(hovered)
          if (previous)
            paint(previous)
          hovered = undefined
        }
        if (event.kind === 'focus' && event.phase === 'blur') {
          setFocus()
          clearHover()
          pressed = undefined
        }
        if (event.kind === 'keyboard' && event.phase === 'down' && context.getViewState().ui.visible !== false) {
          const focusedEntry = focus && [...entries.values()].find(isFocused)
          if (focusedEntry && !focusedEntry.node.accessibility?.disabled) {
            const key = typeof event.key === 'string' ? event.key : String(event.metadata?.key ?? '')
            const code = typeof event.code === 'string' ? event.code : String(event.metadata?.code ?? key)
            if (focusedEntry.node.events?.keyDown) {
              await dispatch(focusedEntry.node.events.keyDown, focusedEntry.elementId, focusedEntry.surfaceKey, { key, code })
            }
            const control = focusedEntry.node.control
            if (control?.kind === 'textField') {
              const chars = Array.from(control.value)
              const imeText = typeof event.metadata?.text === 'string' ? event.metadata.text : undefined
              if (imeText && control.change) {
                const combined = Array.from(`${control.value}${imeText}`)
                const truncated = control.maxLength !== undefined ? combined.slice(0, control.maxLength).join('') : combined.join('')
                await dispatch(control.change, focusedEntry.elementId, focusedEntry.surfaceKey, { value: truncated })
              }
              else if (key === 'Enter' && !control.multiline) {
                if (control.submit)
                  await dispatch(control.submit, focusedEntry.elementId, focusedEntry.surfaceKey, { value: control.value })
              }
              else if (key === 'Backspace') {
                if (control.change) {
                  chars.pop()
                  await dispatch(control.change, focusedEntry.elementId, focusedEntry.surfaceKey, { value: chars.join('') })
                }
              }
              else if (key === 'Enter' && control.multiline && control.change) {
                const next = control.maxLength === undefined || chars.length < control.maxLength
                  ? `${control.value}\n`
                  : control.value
                await dispatch(control.change, focusedEntry.elementId, focusedEntry.surfaceKey, { value: next })
              }
              else if (key.length === 1 && control.change) {
                const next = control.maxLength === undefined || chars.length < control.maxLength
                  ? `${control.value}${key}`
                  : control.value
                await dispatch(control.change, focusedEntry.elementId, focusedEntry.surfaceKey, { value: next })
              }
            }
          }
          return
        }
        if (event.kind !== 'pointer' || event.x === undefined || event.y === undefined || context.getViewState().ui.visible === false)
          return
        const point = clientPointToStageLogical(context.scene.getStageLayout(), { clientX: event.x, clientY: event.y })
        if (!point.insideStage) {
          const prevEntry = hovered ? entries.get(hovered) : undefined
          if (prevEntry?.node.events?.pointerLeave) {
            const prevBounds = displayedBounds(prevEntry)
            await dispatch(prevEntry.node.events.pointerLeave, prevEntry.elementId, prevEntry.surfaceKey, {
              x: point.x - prevBounds.x,
              y: point.y - prevBounds.y,
            })
          }
          clearHover()
          if (event.phase === 'up')
            pressed = undefined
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
          const state = scrollPositions.get(`${scroll.elementId}/${scroll.node.id}`)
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
        if (hovered && hovered !== hit?.node.id) {
          const previous = entries.get(hovered)
          if (previous) {
            paint(previous)
            if (previous.node.events?.pointerLeave && !previous.node.accessibility?.disabled) {
              const prevBounds = displayedBounds(previous)
              await dispatch(previous.node.events.pointerLeave, previous.elementId, previous.surfaceKey, {
                x: point.x - prevBounds.x,
                y: point.y - prevBounds.y,
              })
            }
          }
        }
        const enteredNew = entry && hovered !== hit?.node.id
        hovered = hit?.node.id
        if (enteredNew && entry.node.events?.pointerEnter && !entry.node.accessibility?.disabled) {
          const entryBounds = displayedBounds(entry)
          await dispatch(entry.node.events.pointerEnter, entry.elementId, entry.surfaceKey, {
            x: point.x - entryBounds.x,
            y: point.y - entryBounds.y,
          })
        }
        if (event.phase === 'down') {
          setFocus(entry?.node.control?.kind === 'textField' ? entry : undefined)
          pressed = entry?.hostNode.id
        }
        if (!entry || entry.node.accessibility?.disabled) {
          if (event.phase === 'up')
            pressed = undefined
          return
        }
        const entryBounds = displayedBounds(entry)
        const pointerMeta = {
          x: point.x - entryBounds.x,
          y: point.y - entryBounds.y,
          button: Number(event.metadata?.button ?? 0),
        }
        if (event.phase === 'move' && entry.node.events?.pointerMove) {
          await dispatch(entry.node.events.pointerMove, entry.elementId, entry.surfaceKey, pointerMeta)
        }
        if (event.phase === 'down' && entry.node.events?.pointerDown) {
          await dispatch(entry.node.events.pointerDown, entry.elementId, entry.surfaceKey, pointerMeta)
        }
        if (event.phase === 'up' && entry.node.events?.pointerUp) {
          await dispatch(entry.node.events.pointerUp, entry.elementId, entry.surfaceKey, pointerMeta)
        }
        paint(entry, event.phase === 'down' ? 'active' : 'hover')
        if (event.phase !== 'up')
          return
        const clicked = pressed === entry.hostNode.id
        pressed = undefined
        if (!clicked)
          return
        const bounds = entryBounds
        const control = entry.node.control
        if (!control) {
          await dispatch(entry.node.intent, entry.elementId, entry.surfaceKey)
        }
        else if (control.kind === 'textField') {
          setFocus(entry)
        }
        else if (control.kind === 'select') {
          const chevron = [...entries.values()].find(child => child.node.id === control.parts?.chevron && child.elementId === entry.elementId)
          const setChevron = (shape: 'chevron-down' | 'chevron-up') => {
            if (chevron)
              context.scene.host.nodes.setNodeBoxStyle?.(chevron.hostNode, { ...chevron.node.style, shape })
          }
          select.open({ ...entry.node, bounds }, entry.elementId, () => setChevron('chevron-down'))
          setChevron('chevron-up')
        }
        else if (control.kind === 'switch') {
          await dispatch(control.options[control.selectedIndex === 1 ? 0 : 1]?.intent, entry.elementId, entry.surfaceKey)
        }
        else if (control.kind === 'range') {
          const index = Math.round(Math.max(0, Math.min(1, (point.x - bounds.x) / bounds.width)) * (control.options.length - 1))
          await dispatch(control.options[index]?.intent, entry.elementId, entry.surfaceKey)
        }
        else if (control.kind === 'checkbox' && control.change) {
          await dispatch(control.change, entry.elementId, entry.surfaceKey, { checked: !control.checked })
        }
        else if (control.kind === 'radio' && !control.checked && control.change) {
          await dispatch(control.change, entry.elementId, entry.surfaceKey, { checked: true })
        }
      }))
      context.addDisposer(() => {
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
