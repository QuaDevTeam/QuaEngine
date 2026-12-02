import type { Pipeline } from '@quajs/pipeline'
import type { QuaViewProjection } from '@quajs/render-core'
import { richTextToPlainText } from '@quajs/render-core'
import { getWebAudioPlaybackEntries } from '../audio-playback'

export type DynamicLipSyncMode = 'auto' | 'audio' | 'dialogue' | 'off'

export interface SampleWebDialogueLipSyncOptions {
  view: Readonly<QuaViewProjection>
  pipeline: Pipeline
  targetCharacterId?: string
  targetCharacterName?: string
  enabled?: boolean
  mode?: DynamicLipSyncMode
  gain?: number
  min?: number
  max?: number
  smoothing?: number
  previousValue?: number
  now: number
}

export function sampleWebDialogueLipSync(options: SampleWebDialogueLipSyncOptions): number {
  const min = finiteNumber(options.min, 0)
  const max = Math.max(min, finiteNumber(options.max, 1))
  const smoothing = clamp(finiteNumber(options.smoothing, 0.35), 0, 0.99)
  const previous = clamp(finiteNumber(options.previousValue, min), min, max)

  if (options.enabled === false || options.mode === 'off') {
    return min
  }

  const mode = options.mode ?? 'auto'
  const speaking = isTargetCharacterSpeaking(options.view, options.targetCharacterId, options.targetCharacterName)
  if (!speaking) {
    return smoothValue(previous, min, smoothing, min, max)
  }

  let rawLevel: number | undefined
  if (mode === 'auto' || mode === 'audio') {
    rawLevel = sampleActiveVoicePcm(options.pipeline, options.view, finiteNumber(options.gain, 4))
  }

  if (rawLevel === undefined && (mode === 'auto' || mode === 'dialogue')) {
    rawLevel = sampleDialogueEnvelope(options.now)
  }

  const target = rawLevel === undefined
    ? min
    : min + clamp(rawLevel, 0, 1) * (max - min)

  return smoothValue(previous, target, smoothing, min, max)
}

function isTargetCharacterSpeaking(
  view: Readonly<QuaViewProjection>,
  targetCharacterId?: string,
  targetCharacterName?: string,
): boolean {
  const dialogue = view.dialogue
  if (!dialogue?.visible) {
    return false
  }
  if (!targetCharacterId && !targetCharacterName) {
    return true
  }
  if (targetCharacterId && dialogue.characterId === targetCharacterId) {
    return true
  }
  if (targetCharacterName && dialogue.characterName === targetCharacterName) {
    return true
  }
  if (dialogue.speaker !== undefined) {
    const speakerText = richTextToPlainText(dialogue.speaker).trim()
    if (speakerText && (speakerText === targetCharacterName || speakerText === targetCharacterId)) {
      return true
    }
  }
  return false
}

function sampleActiveVoicePcm(
  pipeline: Pipeline,
  view: Readonly<QuaViewProjection>,
  gain: number,
): number | undefined {
  const entries = getWebAudioPlaybackEntries(pipeline)
    .filter(entry => entry.state === 'playing' && entry.pcm)
  if (entries.length === 0) {
    return undefined
  }
  const audioProjection = view.plugins?.audio as { voices?: ReadonlyArray<{ id?: unknown }> } | undefined
  const voiceIds = new Set(
    (audioProjection?.voices || [])
      .map(voice => voice?.id)
      .filter((id): id is string => typeof id === 'string' && id.length > 0),
  )
  const preferred = voiceIds.size > 0
    ? entries.filter(entry => voiceIds.has(entry.id))
    : entries
  const candidates = preferred.length > 0 ? preferred : entries
  let peakRms = 0
  for (const entry of candidates) {
    const rms = entry.pcm?.rms ?? 0
    if (rms > peakRms) {
      peakRms = rms
    }
  }
  return clamp(peakRms * gain, 0, 1)
}

function sampleDialogueEnvelope(now: number): number {
  const seconds = now / 1000
  const primary = 0.5 - 0.5 * Math.cos(seconds * 15)
  const secondary = 0.5 + 0.5 * Math.sin(seconds * 23 + 0.7)
  return clamp(primary * 0.7 + secondary * 0.3, 0, 1)
}

function smoothValue(previous: number, target: number, smoothing: number, min: number, max: number): number {
  const next = previous * smoothing + target * (1 - smoothing)
  if (Math.abs(next - target) < 0.002) {
    return clamp(target, min, max)
  }
  return clamp(next, min, max)
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
