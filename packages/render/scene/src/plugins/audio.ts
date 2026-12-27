import { RenderToLogicEvents } from '@quajs/render-core'
import { renderSceneAudio } from '../projection'
import { defineSceneRendererPlugin } from './core'
import { createSceneProjectionTask } from './projection-task'

export function createAudioSceneRendererPlugin() {
  function hasDynamicBusProjection(
    value: unknown,
    starts: Map<string, { signature?: string, startedAt: number }>,
    now: number,
  ): boolean {
    if (!isRecord(value) || !isRecord(value.buses))
      return false
    return Object.entries(value.buses).some(([busId, bus]) => {
      if (!isRecord(bus) || !Array.isArray(bus.automation))
        return false
      const startedAt = starts.get(busId)?.startedAt
      return bus.automation.some(item => isActiveBusAutomationItem(item, now, startedAt))
    })
  }

  return defineSceneRendererPlugin({
    name: '@quajs/renderer-scene/audio',
    setup(context) {
      let frame: number | undefined
      let disposed = false
      const busAutomationStarts = new Map<string, { signature?: string, startedAt: number }>()

      const project = createSceneProjectionTask(context, 'audio', async (scene) => {
        try {
          await renderSceneAudio(scene, { busAutomationStarts })
        }
        finally {
          schedule()
        }
      })
      function sync() {
        void project()
      }

      function cancelFrame() {
        if (frame !== undefined) {
          context.scene.host.scheduler.cancelFrame(frame)
          frame = undefined
        }
      }

      function schedule() {
        cancelFrame()
        if (
          disposed
          || !hasDynamicBusProjection(
            context.getViewState().plugins.audio,
            busAutomationStarts,
            context.scene.host.runtime.now(),
          )
        ) {
          return
        }
        frame = context.scene.host.scheduler.requestFrame(() => {
          frame = undefined
          sync()
        })
      }
      if (!context.scene.host.audio.setBusEq) {
        context.scene.reportWarning('Scene host does not expose audio bus EQ capability; bus EQ projection will skip EQ controls.', {
          pluginName: '@quajs/renderer-scene/audio',
        })
      }
      context.addDisposer(context.scene.registerAnimationSync(sync))
      context.addDisposer(context.onRenderToLogic(RenderToLogicEvents.USER_ADVANCE, (payload) => {
        void context.scene.interruptAudioTracks('voice', payload.source).catch(error => context.reportError(error, {
          message: 'Scene voice interrupt failed.',
          phase: 'renderer-scene:audio-interrupt',
          pluginName: '@quajs/renderer-scene/audio',
        }))
      }))
      context.addDisposer(() => {
        disposed = true
        cancelFrame()
        busAutomationStarts.clear()
      })
      sync()
    },
  })
}

export const audioSceneRendererPlugin = createAudioSceneRendererPlugin()

function isActiveBusAutomationItem(item: unknown, now: number, startedAt: number | undefined): boolean {
  if (!isRecord(item) || typeof item.propertyPath !== 'string')
    return false
  const supported = item.propertyPath === 'gainDb'
    || /^eq\[\d+\]\.(?:gainDb|frequency|q|detune)$/.test(item.propertyPath)
    || /^spatial\.(?:[xyz]|azimuthDeg|elevationDeg|distance)$/.test(item.propertyPath)
  if (!supported)
    return false
  const curve = item.curve
  if (!isRecord(curve) || !Array.isArray(curve.points) || curve.points.length === 0)
    return false
  if (curve.loop === true || startedAt === undefined)
    return true
  let maxAt = 0
  for (const point of curve.points) {
    if (isRecord(point) && typeof point.at === 'number' && Number.isFinite(point.at) && point.at > maxAt) {
      maxAt = point.at
    }
  }
  const duration = typeof curve.duration === 'number' && Number.isFinite(curve.duration)
    ? curve.duration
    : maxAt
  return now - startedAt <= duration
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
