import type { SceneHostBoxStyle, SceneHostNode } from '@quajs/scene-host'
import type { SceneRendererHostContext, SceneRendererPluginContext } from '../types'
import { clientPointToStageLogical, projectChoices, RenderToLogicEvents, viewAllowsDialogueChrome } from '@quajs/render-core'
import { renderSceneChoices, syncSceneChoicesMotion } from '../projection'
import { defineSceneRendererPlugin } from './core'
import { projectMovingLayer } from './moving-projection'
import { INTERACTIVE_CONTROL_METADATA_KEYS, isPrimaryPress } from './projection-utils'

export function createChoicesSceneRendererPlugin(options: { render?: typeof renderSceneChoices } = {}) {
  return defineSceneRendererPlugin({
    name: '@quajs/renderer-scene/choices',
    setup(context) {
      let hovered: SceneHostNode | undefined
      const paint = (node: SceneHostNode, active: boolean) => {
        const metadata = context.scene.host.nodes.getNodeMetadata?.(node)
        const styles = metadata?.choiceStyles as { normal?: SceneHostBoxStyle, hover?: SceneHostBoxStyle } | undefined
        if (styles?.normal)
          context.scene.host.nodes.setNodeBoxStyle?.(node, { ...styles.normal, ...(active ? styles.hover : {}) })
      }
      const clearHover = () => {
        if (hovered)
          paint(hovered, false)
        hovered = undefined
      }
      let drawn: string | undefined
      const { render } = options
      projectMovingLayer(context, 'choices', {
        async render(scene) {
          hovered = undefined
          drawn = render && describeChoices(scene)
          await (render || renderSceneChoices)(scene)
        },
        // What a custom renderer does with the motion is unknown, so it draws every change itself.
        move: scene => render ? drawn === describeChoices(scene) : syncSceneChoicesMotion(scene),
      })
      context.addDisposer(context.scene.host.input.onInput(async (event) => {
        if (event.kind === 'focus' && event.phase === 'blur')
          clearHover()
        if (event.kind !== 'pointer')
          return
        if (!viewAllowsDialogueChrome(context.getViewState())) {
          clearHover()
          return
        }
        const point = clientPointToStageLogical(context.scene.getStageLayout(), { clientX: event.x ?? 0, clientY: event.y ?? 0 })
        const hit = point.insideStage ? context.scene.host.nodes.hitTest?.(context.scene.getRootNode(), point, { metadataKeys: INTERACTIVE_CONTROL_METADATA_KEYS }) : undefined
        const next = hit?.metadata?.choiceId && hit.metadata.enabled !== false ? hit.node : undefined
        if (hovered?.id !== next?.id) {
          clearHover()
          hovered = next
          if (next)
            paint(next, true)
        }
        if (!isPrimaryPress(event))
          return
        const choiceId = typeof event.metadata?.choiceId === 'string'
          ? event.metadata.choiceId
          : resolveChoiceIdFromHitTest(context, event)
        if (choiceId) {
          await context.emitRenderToLogic(RenderToLogicEvents.USER_CHOICE_SELECT, { choiceId })
        }
      }))
    },
  })
}

export const choicesSceneRendererPlugin = createChoicesSceneRendererPlugin()

function describeChoices(scene: SceneRendererHostContext): string {
  const { animations, choices, plugins } = scene.getViewState()
  return JSON.stringify([
    viewAllowsDialogueChrome(scene.getViewState()),
    projectChoices(choices, animations, scene.host.runtime.now(), plugins.choices as Record<string, unknown> | undefined),
  ])
}

function resolveChoiceIdFromHitTest(
  context: SceneRendererPluginContext,
  event: { x?: number, y?: number, targetNode?: unknown },
): string | undefined {
  const targetNode = event.targetNode
  if (targetNode) {
    const metadata = context.scene.host.nodes.getNodeMetadata?.(targetNode as Parameters<typeof context.scene.host.nodes.getNodeMetadata>[0])
    const choiceId = metadata?.choiceId
    const enabled = metadata?.enabled
    return typeof choiceId === 'string' && enabled !== false ? choiceId : undefined
  }
  const point = clientPointToStageLogical(context.scene.getStageLayout(), {
    clientX: event.x ?? 0,
    clientY: event.y ?? 0,
  })
  if (!point.insideStage)
    return undefined
  const hit = context.scene.host.nodes.hitTest?.(context.scene.getRootNode(), point, { metadataKeys: INTERACTIVE_CONTROL_METADATA_KEYS })
  const choiceId = hit?.metadata?.choiceId
  const enabled = hit?.metadata?.enabled
  return typeof choiceId === 'string' && enabled !== false ? choiceId : undefined
}
