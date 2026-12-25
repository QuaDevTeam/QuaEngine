import type { AudioLiveEffect, AudioLiveEffectName, AudioLiveEffectState } from '@quajs/audio-effects'
import type { AudioAutomationProjection, AudioTrackProjection } from './contracts'
import { AUDIO_LIVE_MAX_EFFECTS, createAudioLiveEffectState, normalizeAudioLiveEffects, parseAudioLiveEffectPath, resolveAudioLiveEffect } from '@quajs/audio-effects'

export type AudioEffectDefinitions = Readonly<Record<string, AudioLiveEffect>>

/** Live effects of the game, and of runtime packages while they are loaded. */
export class AudioEffectRegistry {
  private readonly game: AudioEffectDefinitions
  private readonly packages = new Map<string, AudioEffectDefinitions>()

  constructor(effects?: AudioEffectDefinitions) {
    this.game = normalizeAudioLiveEffects(effects)
  }

  /** Effects of a package are for its own content and never replace those of the game. */
  define(packageId: string, effects: AudioEffectDefinitions): void {
    this.packages.set(packageId, { ...this.packages.get(packageId), ...normalizeAudioLiveEffects(effects) })
  }

  removePackage(packageId: string): void {
    this.packages.delete(packageId)
  }

  resolve(
    name: AudioLiveEffectName,
    params: Readonly<Record<string, number>> | undefined,
    options: { packageId?: string, durationMs?: number, previous?: AudioLiveEffectState } = {},
  ): AudioLiveEffectState {
    const { packageId, ...stateOptions } = options
    const own = packageId ? this.packages.get(packageId) : undefined
    return createAudioLiveEffectState(name, resolveAudioLiveEffect(name, { ...this.game, ...own }), params, stateOptions)
  }
}

/** Add the effect, or replace it where it is. Its new values end their automation. */
export function setTrackEffect(track: AudioTrackProjection, effect: AudioLiveEffectState, changed: readonly string[]): AudioTrackProjection {
  const effects = track.effects ?? []
  const known = effects.some(item => item.name === effect.name)
  if (!known && effects.length >= AUDIO_LIVE_MAX_EFFECTS)
    throw new Error(`Audio track "${track.id}" already has ${AUDIO_LIVE_MAX_EFFECTS} live effects. Clear one first.`)
  return {
    ...track,
    effects: known ? effects.map(item => item.name === effect.name ? effect : item) : [...effects, effect],
    automation: withoutEffectAutomation(track, (name, param) => name === effect.name && changed.includes(param)),
  }
}

/** Remove one effect, or all of them. */
export function clearTrackEffect(track: AudioTrackProjection, effectName?: string): AudioTrackProjection {
  const effects = track.effects?.filter(item => effectName !== undefined && item.name !== effectName)
  return {
    ...track,
    effects: effects?.length ? effects : undefined,
    automation: withoutEffectAutomation(track, name => effectName === undefined || name === effectName),
  }
}

/** Let a value of a running effect follow a curve. Tracks without the effect stay as they are. */
export function automateTrackEffect(track: AudioTrackProjection, automation: AudioAutomationProjection): AudioTrackProjection {
  const path = parseAudioLiveEffectPath(automation.propertyPath)
  const effect = path && track.effects?.find(item => item.name === path.name)
  if (!path || !effect)
    return track
  if (effect.params[path.param] === undefined)
    throw new Error(`Live audio effect "${path.name}" has no parameter "${path.param}". Available: ${Object.keys(effect.params).join(', ')}.`)
  return {
    ...track,
    automation: [...withoutEffectAutomation(track, (name, param) => name === path.name && param === path.param) ?? [], automation],
  }
}

function withoutEffectAutomation(track: AudioTrackProjection, matches: (name: string, param: string) => boolean) {
  return track.automation?.filter((item) => {
    const path = parseAudioLiveEffectPath(item.propertyPath)
    return !path || !matches(path.name, path.param)
  })
}
