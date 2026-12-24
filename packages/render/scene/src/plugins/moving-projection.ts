import type { SceneRendererHostContext, SceneRendererPluginContext } from '../types'
import { createSceneProjectionTask } from './projection-task'

export interface MovingSceneProjection {
  render: (scene: SceneRendererHostContext) => Promise<void>
  /** Moves what `render` put on screen. Returns false when it has to be rendered again. */
  move: (scene: SceneRendererHostContext) => boolean
}

/** Renders a layer when the view or its assets change. Animation frames keep its nodes and only move them. */
export function projectMovingLayer(context: SceneRendererPluginContext, phase: string, layer: MovingSceneProjection): void {
  const { scheduler } = context.scene.host
  let frame: number | undefined
  let rendering = false
  let disposed = false

  const project = createSceneProjectionTask(context, phase, async (scene) => {
    rendering = true
    try {
      await layer.render(scene)
    }
    finally {
      rendering = false
      // Loading took time, and the animation may have ended meanwhile.
      if (!disposed && frame === undefined && !layer.move(context.scene)) {
        frame = scheduler.requestFrame(() => {
          frame = undefined
          animate()
        })
      }
    }
  })

  function animate() {
    // A render in progress looks again when it is done. Starting over would only delay it.
    if (!disposed && !rendering && !layer.move(context.scene))
      void project()
  }

  context.addDisposer(context.scene.registerAnimationSync(animate))
  context.addDisposer(() => {
    disposed = true
    if (frame !== undefined)
      scheduler.cancelFrame(frame)
  })
  void project()
}
