import type { AnimationTargetAdapter } from '@quajs/plugin-animation'
import type { ActiveAnimationProjection } from '@quajs/render-core'
import type { SpineInstanceProjection } from './contracts'
import { applyTrackValues, collectTrackValues } from '@quajs/render-core'
import { cloneSpineInstanceProjection, cloneSpineProjection, SPINE_PLUGIN_ID } from './contracts'

export const SPINE_ANIMATION_TARGET_KIND = 'spineInstance' as const

export function spineInstanceTarget(instanceId: string): `spineInstance:${string}` {
  return `${SPINE_ANIMATION_TARGET_KIND}:${instanceId}`
}

export function registerSpineAnimationAdapter(
  registerAdapter: (kind: string, adapter: AnimationTargetAdapter) => void,
): void {
  registerAdapter(SPINE_ANIMATION_TARGET_KIND, {
    kind: SPINE_ANIMATION_TARGET_KIND,
    exists: (engine, selector) => {
      const id = targetId(selector)
      const projection = engine.getPluginProjection<{ instances?: Record<string, unknown> }>(SPINE_PLUGIN_ID)
      return Boolean(projection?.instances && id in projection.instances)
    },
    commit: async (engine, selector, property, value) => {
      const id = targetId(selector)
      const current = engine.getPluginProjection<any>(SPINE_PLUGIN_ID)
      const projection = cloneSpineProjection(current)
      const existing = projection.instances[id]
      if (!existing) {
        return false
      }
      const nextInstance = cloneSpineInstanceProjection(existing)
      applyTrackValues(nextInstance as unknown as Record<string, unknown>, [{ property, value }])
      const next = {
        ...projection,
        revision: projection.revision + 1,
        instances: {
          ...projection.instances,
          [id]: nextInstance,
        },
      }
      await engine.setPluginProjection(SPINE_PLUGIN_ID, next)
      return true
    },
  })
}

export function projectSpineInstance(
  instance: Readonly<SpineInstanceProjection>,
  animations: readonly Readonly<ActiveAnimationProjection>[],
  now: number,
): SpineInstanceProjection {
  const tracks = collectTrackValues(animations, spineInstanceTarget(instance.id), now)
  if (tracks.length === 0) {
    return instance as SpineInstanceProjection
  }
  const next = cloneSpineInstanceProjection(instance)
  applyTrackValues(next as unknown as Record<string, unknown>, tracks)
  return next
}

function targetId(selector: string): string {
  const index = selector.indexOf(':')
  return index === -1 ? selector : selector.slice(index + 1)
}
