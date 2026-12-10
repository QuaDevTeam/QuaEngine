import type { QuaEngineInterface } from '@quajs/engine'
import type {
  AnimationTimeline,
  PlayAnimationOptions,
} from '@quajs/plugin-animation'
import type {
  AnimationFillMode,
  AnimationInterpolation,
  AnimationTime,
  AnimationTimingFunction,
} from '@quajs/render-core'
import { playTimelineWithEngine } from '@quajs/plugin-animation'

export type AudioAnimationTarget
  = | `audioBus:${string}`
    | `audioTrack:${string}`

export interface AudioGainKeyframe {
  at: AnimationTime
  gainDb: number
  easing?: AnimationTimingFunction
}

export interface AudioGainTimelineOptions {
  id?: string
  duration: number
  target?: AudioAnimationTarget
  playbackRate?: number
  delay?: number
  loop?: boolean | number
  fill?: AnimationFillMode
  commit?: AnimationTimeline['commit']
  interpolation?: AnimationInterpolation
  metadata?: Readonly<Record<string, unknown>>
}

export interface AudioFadeOptions extends Omit<AudioGainTimelineOptions, 'duration'> {
  duration?: number
  fromGainDb?: number
  toGainDb?: number
}

export function audioBusTarget(busId: string): AudioAnimationTarget {
  return `audioBus:${busId}`
}

export function audioTrackTarget(trackId: string): AudioAnimationTarget {
  return `audioTrack:${trackId}`
}

export function bgmAudioTrackTarget(trackId = 'bgm'): AudioAnimationTarget {
  return audioTrackTarget(trackId)
}

export function createAudioGainTimeline(
  keyframes: readonly AudioGainKeyframe[],
  options: AudioGainTimelineOptions,
): AnimationTimeline {
  return {
    id: options.id,
    duration: options.duration,
    playbackRate: options.playbackRate,
    delay: options.delay,
    loop: options.loop,
    fill: options.fill,
    commit: options.commit,
    metadata: options.metadata,
    tracks: [{
      target: options.target || audioBusTarget('bgm'),
      property: 'gainDb',
      interpolation: options.interpolation,
      keyframes: keyframes.map(keyframe => ({
        at: keyframe.at,
        value: keyframe.gainDb,
        easing: keyframe.easing,
      })),
    }],
  }
}

export async function playAudioGainTimelineWithEngine(
  engine: QuaEngineInterface,
  timeline: AnimationTimeline,
  options: PlayAnimationOptions = {},
) {
  return playTimelineWithEngine(engine, timeline, options)
}

export function fadeAudioGain(options: AudioFadeOptions = {}): AnimationTimeline {
  const duration = options.duration ?? 1000
  return createAudioGainTimeline([
    { at: 0, gainDb: options.fromGainDb ?? -48 },
    { at: duration, gainDb: options.toGainDb ?? 0 },
  ], {
    ...normalizeFadeOptions(options, duration),
  })
}

export function fadeBgmIn(options: AudioFadeOptions = {}): AnimationTimeline {
  return fadeAudioGain({
    target: options.target || bgmAudioTrackTarget(),
    fromGainDb: options.fromGainDb ?? -48,
    toGainDb: options.toGainDb ?? 0,
    ...options,
  })
}

export function fadeBgmOut(options: AudioFadeOptions = {}): AnimationTimeline {
  return fadeAudioGain({
    target: options.target || bgmAudioTrackTarget(),
    fromGainDb: options.fromGainDb ?? 0,
    toGainDb: options.toGainDb ?? -48,
    ...options,
  })
}

export interface AudioSpatialKeyframe {
  at: AnimationTime
  azimuthDeg?: number
  elevationDeg?: number
  distance?: number
  x?: number
  y?: number
  z?: number
  easing?: AnimationTimingFunction
}

export interface AudioSpatialTimelineOptions extends Omit<AudioGainTimelineOptions, 'target'> {
  target: AudioAnimationTarget
}

export function createAudioSpatialTimeline(
  keyframes: readonly AudioSpatialKeyframe[],
  options: AudioSpatialTimelineOptions,
): AnimationTimeline {
  const properties: Array<keyof Omit<AudioSpatialKeyframe, 'at' | 'easing'>> = [
    'azimuthDeg',
    'elevationDeg',
    'distance',
    'x',
    'y',
    'z',
  ]
  const tracks = properties.flatMap((key) => {
    const filtered = keyframes.filter(frame => typeof frame[key] === 'number' && Number.isFinite(frame[key]))
    if (filtered.length === 0) {
      return []
    }
    return [{
      target: options.target,
      property: `spatial.${key}`,
      interpolation: options.interpolation,
      keyframes: filtered.map(frame => ({
        at: frame.at,
        value: frame[key] as number,
        easing: frame.easing,
      })),
    }]
  })

  return {
    id: options.id,
    duration: options.duration,
    playbackRate: options.playbackRate,
    delay: options.delay,
    loop: options.loop,
    fill: options.fill,
    commit: options.commit,
    metadata: options.metadata,
    tracks,
  }
}

export function createAudioOrbitTimeline(options: AudioSpatialTimelineOptions & {
  fromAzimuthDeg?: number
  toAzimuthDeg?: number
  elevationDeg?: number
  distance?: number
  easing?: AnimationTimingFunction
}): AnimationTimeline {
  const fromAz = options.fromAzimuthDeg ?? -90
  const toAz = options.toAzimuthDeg ?? 90
  const elevationDeg = options.elevationDeg ?? 0
  const distance = options.distance ?? 1.2
  return createAudioSpatialTimeline([
    { at: 0, azimuthDeg: fromAz, elevationDeg, distance },
    { at: options.duration, azimuthDeg: toAz, elevationDeg, distance, easing: options.easing },
  ], options)
}

function normalizeFadeOptions(options: AudioFadeOptions, duration: number): AudioGainTimelineOptions {
  return {
    id: options.id,
    target: options.target,
    duration,
    playbackRate: options.playbackRate,
    delay: options.delay,
    loop: options.loop,
    fill: options.fill,
    commit: options.commit,
    interpolation: options.interpolation,
    metadata: options.metadata,
  }
}
