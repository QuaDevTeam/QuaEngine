import type { AnimationTargetAdapter } from '@quajs/plugin-animation'
import type { ActiveAnimationProjection } from '@quajs/render-core'
import type { Live2DInstanceProjection } from './contracts'
import { applyTrackValues, collectTrackValues } from '@quajs/render-core'
import { cloneLive2DInstanceProjection, cloneLive2DProjection, LIVE2D_PLUGIN_ID } from './contracts'

export const LIVE2D_ANIMATION_TARGET_KIND = 'live2dInstance' as const

export function live2dInstanceTarget(instanceId: string): `live2dInstance:${string}` {
  return `${LIVE2D_ANIMATION_TARGET_KIND}:${instanceId}`
}

export function registerLive2DAnimationAdapter(
  registerAdapter: (kind: string, adapter: AnimationTargetAdapter) => void,
): void {
  registerAdapter(LIVE2D_ANIMATION_TARGET_KIND, {
    kind: LIVE2D_ANIMATION_TARGET_KIND,
    exists: (engine, selector) => {
      const id = targetId(selector)
      const projection = engine.getPluginProjection<{ instances?: Record<string, unknown> }>(LIVE2D_PLUGIN_ID)
      return Boolean(projection?.instances && id in projection.instances)
    },
    commit: async (engine, selector, property, value) => {
      const id = targetId(selector)
      const current = engine.getPluginProjection<any>(LIVE2D_PLUGIN_ID)
      const projection = cloneLive2DProjection(current)
      const existing = projection.instances[id]
      if (!existing) {
        return false
      }
      const nextInstance = cloneLive2DInstanceProjection(existing)
      applyTrackValues(nextInstance as unknown as Record<string, unknown>, [{ property, value }])
      const next = {
        ...projection,
        revision: projection.revision + 1,
        instances: {
          ...projection.instances,
          [id]: nextInstance,
        },
      }
      await engine.setPluginProjection(LIVE2D_PLUGIN_ID, next)
      return true
    },
  })
}

export function projectLive2DInstance(
  instance: Readonly<Live2DInstanceProjection>,
  animations: readonly Readonly<ActiveAnimationProjection>[],
  now: number,
): Live2DInstanceProjection {
  const tracks = collectTrackValues(animations, live2dInstanceTarget(instance.id), now)
  if (tracks.length === 0) {
    return instance as Live2DInstanceProjection
  }
  const next = cloneLive2DInstanceProjection(instance)
  applyTrackValues(next as unknown as Record<string, unknown>, tracks)
  return next
}

function targetId(selector: string): string {
  const index = selector.indexOf(':')
  return index === -1 ? selector : selector.slice(index + 1)
}
