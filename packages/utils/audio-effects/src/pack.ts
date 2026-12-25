import type { AudioLiveEffectState, AudioLiveStep } from './live'
import { AUDIO_LIVE_AMOUNT_PARAM } from './live'
import { AUDIO_NOISE_COLORS, AUDIO_SHARED_STEP_RANGES } from './steps'

const STEP_NAMES = Object.keys(AUDIO_SHARED_STEP_RANGES)

/** Number of a track or an effect. The one of a track starts its noise and its gaps. */
export function hashAudioName(name: string): number {
  let hash = 0x811C9DC5
  for (let index = 0; index < name.length; index++)
    hash = Math.imul(hash ^ name.charCodeAt(index), 0x01000193)
  return hash >>> 0
}

/**
 * The numbers from which the crate `quajs_audio_effects` builds an effect:
 * `inputDb, levelDb, amount, count, (min, max, value)*, count, (step, (param, from, to)*)*`
 */
export function packAudioLiveEffect(state: AudioLiveEffectState): number[] {
  const params = Object.keys(state.ranges)
  return [
    state.inputDb,
    state.levelDb,
    state.params[AUDIO_LIVE_AMOUNT_PARAM],
    params.length,
    ...params.flatMap(param => [...state.ranges[param], state.params[param]]),
    state.steps.length,
    ...state.steps.flatMap(step => [STEP_NAMES.indexOf(step.type), ...stepFields(step).flatMap((value) => {
      return typeof value === 'object' ? [params.indexOf(value.param), value.from, value.to] : [-1, value, value]
    })]),
  ]
}

/** All effects of a track for a host that links the crate: `trackSeed, count, (name, seconds, effect)*` */
export function packAudioLiveEffects(trackId: string, effects: readonly AudioLiveEffectState[]): number[] {
  return [
    hashAudioName(trackId),
    effects.length,
    ...effects.flatMap(effect => [hashAudioName(effect.name), (effect.durationMs ?? 0) / 1000, ...packAudioLiveEffect(effect)]),
  ]
}

function stepFields(step: AudioLiveStep) {
  const values = step as unknown as Record<string, number | { param: string, from: number, to: number }>
  return [
    ...Object.keys(AUDIO_SHARED_STEP_RANGES[step.type]).map(field => values[field]),
    ...(step.type === 'noise' ? [AUDIO_NOISE_COLORS.indexOf(step.color ?? 'white')] : []),
  ]
}
