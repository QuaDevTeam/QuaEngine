import type { AudioLiveEffectName, AudioLiveEffectState } from '@quajs/audio-effects'
import type { Pipeline, PipelineContext } from '@quajs/pipeline'
import type { AnimationTimingFunction } from '@quajs/render-core'
import type { AudioRoomProjection, ResolvedAudioRoomState } from './room'
import { resolveAudioRoom } from './room'

export * from './room'
export { parseAudioLiveEffectPath } from '@quajs/audio-effects'
export type { AudioLiveEffect, AudioLiveEffectName, AudioLiveEffectState, AudioLiveStep } from '@quajs/audio-effects'

export const AUDIO_PLUGIN_ID = 'audio' as const
export const DEFAULT_VOICE_INTERRUPT_FADE_OUT_MS = 100 as const

export const AUDIO_WEB_RENDERER_ENTRY = '@quajs/renderer-web/plugins/audio' as const
export const AUDIO_VUE_RENDERER_ENTRY = '@quajs/renderer-vue/plugins/audio' as const
export const AUDIO_COCOS_RENDERER_ENTRY = '@quajs/renderer-cocos/plugins/audio' as const
export const AUDIO_RENDERER_ENTRY = AUDIO_WEB_RENDERER_ENTRY

export type AudioBusId = 'master' | 'bgm' | 'voice' | 'sfx' | 'ambient'
export type AudioTrackKind = 'bgm' | 'voice' | 'sfx' | 'ambient'
export type AudioTrackState = 'idle' | 'queued' | 'playing' | 'paused' | 'stopping' | 'stopped'
export type AudioEqBandType
  = | 'lowpass'
    | 'highpass'
    | 'bandpass'
    | 'lowshelf'
    | 'highshelf'
    | 'peaking'
    | 'notch'
    | 'allpass'

export interface AudioAutomationPoint {
  at: number
  value: number
  easing?: AnimationTimingFunction
}

export interface AudioAutomationCurve {
  points: readonly AudioAutomationPoint[]
  duration?: number
  loop?: boolean
}

export interface AudioEqBand {
  type?: AudioEqBandType
  frequency: number
  gainDb?: number
  q?: number
  detune?: number
}

export interface AudioBusProjection {
  gainDb?: number
  eq?: readonly AudioEqBand[]
  automation?: readonly AudioAutomationProjection[]
}

export interface AudioAutomationProjection {
  target: AudioBusId | string
  propertyPath: string
  curve: AudioAutomationCurve
  options?: Readonly<Record<string, unknown>>
}

export type AudioSpatialPanningModel = 'hrtf' | 'equalpower'
export type AudioSpatialDistanceModel = 'linear' | 'inverse' | 'exponential'
export type AudioSpatialOutputProfile = 'headphones' | 'speakers' | 'off'
export type AudioSpatialCoordinateMode = 'cartesian' | 'polar' | 'stage' | 'character'

export interface AudioVec3 {
  x: number
  y: number
  z: number
}

export interface AudioSpatialCone {
  innerAngle?: number
  outerAngle?: number
  outerGain?: number
}

export interface AudioSpatialListenerProjection {
  position?: AudioVec3
  forward?: AudioVec3
  up?: AudioVec3
}

export interface AudioSpatialProjection {
  enabled?: boolean
  mode?: AudioSpatialCoordinateMode
  panningModel?: AudioSpatialPanningModel
  distanceModel?: AudioSpatialDistanceModel
  /** Cartesian coordinates in meters (WebAudio right-handed: +X right, +Y up, -Z front). */
  x?: number
  y?: number
  z?: number
  /** Polar coordinates: azimuthDeg 0=front, -90=left, +90=right, ±180=back; elevationDeg -90..90; distance meters. */
  azimuthDeg?: number
  elevationDeg?: number
  distance?: number
  /** Logical stage coordinates (top-left origin) mapped onto the front horizontal arc. */
  stageX?: number
  stageY?: number
  stageDepth?: number
  stageSpreadDeg?: number
  /** Bind spatial source to a projected character's logical stage coordinates. */
  characterId?: string
  refDistance?: number
  maxDistance?: number
  rolloffFactor?: number
  orientation?: AudioVec3
  cone?: AudioSpatialCone
  /** Pre-baked binaural audio asset; live HRTF convolution is bypassed to prevent double processing. */
  bakedBinaural?: boolean
  /** Share of this source that reaches the scene's room, 0–1 (default 1). Use 0 for sound inside headphones. */
  roomSend?: number
}

export interface ResolvedAudioSpatialListener {
  positionX: number
  positionY: number
  positionZ: number
  forwardX: number
  forwardY: number
  forwardZ: number
  upX: number
  upY: number
  upZ: number
}

export interface ResolvedAudioSpatialState {
  enabled: boolean
  panningModel: AudioSpatialPanningModel
  distanceModel: AudioSpatialDistanceModel
  x: number
  y: number
  z: number
  azimuthDeg: number
  elevationDeg: number
  distance: number
  refDistance: number
  maxDistance: number
  rolloffFactor: number
  orientationX: number
  orientationY: number
  orientationZ: number
  coneInnerAngle: number
  coneOuterAngle: number
  coneOuterGain: number
  bakedBinaural: boolean
  /** The scene's room at this track's level; absent when the track stays dry. */
  room?: ResolvedAudioRoomState
}

export interface AudioSpatialCharacterAnchor {
  id?: string
  name?: string
  position?: { x?: number, y?: number }
  x?: number
  y?: number
}

export interface AudioSpatialResolveContext {
  stageWidth?: number
  stageHeight?: number
  characters?: readonly AudioSpatialCharacterAnchor[]
  fallbackCharacterId?: string
  outputProfile?: AudioSpatialOutputProfile
  room?: AudioRoomProjection
}

export type AudioSpatialPresetId
  = | 'whisper-left'
    | 'whisper-right'
    | 'stage-left'
    | 'stage-center'
    | 'stage-right'
    | 'behind'
    | 'overhead'
    | 'follow-speaker'

export const AUDIO_SPATIAL_PRESETS: Readonly<Record<AudioSpatialPresetId, Readonly<AudioSpatialProjection>>> = {
  'whisper-left': { mode: 'polar', azimuthDeg: -85, elevationDeg: -4, distance: 0.28, panningModel: 'hrtf', refDistance: 0.25, rolloffFactor: 1.2 },
  'whisper-right': { mode: 'polar', azimuthDeg: 85, elevationDeg: -4, distance: 0.28, panningModel: 'hrtf', refDistance: 0.25, rolloffFactor: 1.2 },
  'stage-left': { mode: 'polar', azimuthDeg: -42, elevationDeg: 0, distance: 1.5, panningModel: 'hrtf' },
  'stage-center': { mode: 'polar', azimuthDeg: 0, elevationDeg: 0, distance: 1.4, panningModel: 'hrtf' },
  'stage-right': { mode: 'polar', azimuthDeg: 42, elevationDeg: 0, distance: 1.5, panningModel: 'hrtf' },
  'behind': { mode: 'polar', azimuthDeg: 180, elevationDeg: 0, distance: 1.2, panningModel: 'hrtf' },
  'overhead': { mode: 'polar', azimuthDeg: 0, elevationDeg: 65, distance: 1.8, panningModel: 'hrtf' },
  'follow-speaker': { mode: 'character', stageDepth: 1.5, stageSpreadDeg: 100, panningModel: 'hrtf' },
} as const

export interface AudioTrackProjection {
  id: string
  kind: AudioTrackKind
  contentPackageId?: string
  assetKey: string
  chapterId?: string
  lineId?: string
  characterId?: string
  state: AudioTrackState
  loop?: boolean
  interruptible?: boolean
  durationMs?: number
  gainDb?: number
  /** Content-clock multiplier; positive, finite, between 0.25 and 4. */
  playbackRate?: number
  eq?: readonly AudioEqBand[]
  /** Live effects in order. Each one is complete, so a renderer or a save needs no definition. */
  effects?: readonly AudioLiveEffectState[]
  spatial?: AudioSpatialProjection
  automation?: readonly AudioAutomationProjection[]
  fadeInMs?: number
  fadeOutMs?: number
  crossfadeMs?: number
  playAt?: number
  delayMs?: number
  seekMs?: number
  offsetMs?: number
  metadata?: Readonly<Record<string, unknown>>
}

export interface AudioDefaultsProjection {
  master?: AudioBusProjection
  bgm?: Partial<AudioTrackProjection>
  voice?: Partial<AudioTrackProjection>
  sfx?: Partial<AudioTrackProjection>
  ambient?: Partial<AudioTrackProjection>
}

export interface AudioChapterProjection {
  chapterId: string
  voiceMap?: Readonly<Record<string, string>>
  bgm?: string
  defaults?: AudioDefaultsProjection
  metadata?: Readonly<Record<string, unknown>>
}

export interface AudioCurrentLineVoiceProjection {
  assetKey: string
  chapterId?: string
  lineId?: string
  characterId?: string
  contentPackageId?: string
  requiredRuntimePackages?: readonly string[]
}

export interface AudioViewProjection {
  revision: number
  unlocked: boolean
  requiredRuntimePackages?: readonly string[]
  chapter?: AudioChapterProjection
  currentLineId?: string
  currentLineVoice?: AudioCurrentLineVoiceProjection
  listener?: AudioSpatialListenerProjection
  /** Acoustics of the place the scene is in, heard on every spatial track. */
  room?: AudioRoomProjection
  spatialOutputProfile?: AudioSpatialOutputProfile
  buses: {
    master: AudioBusProjection
    bgm: AudioBusProjection
    voice: AudioBusProjection
    sfx: AudioBusProjection
    ambient: AudioBusProjection
  }
  bgm?: AudioTrackProjection
  bgmOutgoing: readonly AudioTrackProjection[]
  voices: readonly AudioTrackProjection[]
  sfx: readonly AudioTrackProjection[]
  ambients: readonly AudioTrackProjection[]
}

export interface AudioChapterDirectiveOptions {
  voiceMap?: Readonly<Record<string, string>>
  bgm?: string
  defaults?: AudioDefaultsProjection
  metadata?: Readonly<Record<string, unknown>>
}

export interface AudioTrackEffectOptions {
  name: AudioLiveEffectName
  /** Values of the effect's parameters, and `amount` from 0 (clean) to 1 (treated). */
  params?: Readonly<Record<string, number>>
}

export interface AudioPlayVoiceOptions {
  id?: string
  contentPackageId?: string
  chapterId?: string
  lineId?: string
  characterId?: string
  interruptible?: boolean
  loop?: boolean
  durationMs?: number
  gainDb?: number
  /** Content-clock multiplier; positive, finite, between 0.25 and 4. */
  playbackRate?: number
  fadeInMs?: number
  fadeOutMs?: number
  crossfadeMs?: number
  playAt?: number
  delayMs?: number
  seekMs?: number
  eq?: readonly AudioEqBand[]
  spatial?: AudioSpatialProjection
  /** A live effect of the game or a preset such as `phone`. */
  effect?: AudioLiveEffectName | AudioTrackEffectOptions
  automation?: readonly AudioAutomationProjection[]
  metadata?: Readonly<Record<string, unknown>>
  /** True when triggered explicitly from backlog voice replay UI. */
  fromBacklogReplay?: boolean
}

export interface AudioPlayBgmOptions {
  id?: string
  contentPackageId?: string
  chapterId?: string
  durationMs?: number
  gainDb?: number
  /** Content-clock multiplier; positive, finite, between 0.25 and 4. */
  playbackRate?: number
  loop?: boolean
  fadeInMs?: number
  fadeOutMs?: number
  crossfadeMs?: number
  playAt?: number
  delayMs?: number
  seekMs?: number
  eq?: readonly AudioEqBand[]
  spatial?: AudioSpatialProjection
  /** A live effect of the game or a preset such as `phone`. */
  effect?: AudioLiveEffectName | AudioTrackEffectOptions
  automation?: readonly AudioAutomationProjection[]
  metadata?: Readonly<Record<string, unknown>>
}

export interface AudioPlaySfxOptions {
  id?: string
  contentPackageId?: string
  chapterId?: string
  lineId?: string
  characterId?: string
  interruptible?: boolean
  loop?: boolean
  durationMs?: number
  gainDb?: number
  /** Content-clock multiplier; positive, finite, between 0.25 and 4. */
  playbackRate?: number
  fadeInMs?: number
  fadeOutMs?: number
  crossfadeMs?: number
  playAt?: number
  delayMs?: number
  seekMs?: number
  eq?: readonly AudioEqBand[]
  spatial?: AudioSpatialProjection
  /** A live effect of the game or a preset such as `phone`. */
  effect?: AudioLiveEffectName | AudioTrackEffectOptions
  automation?: readonly AudioAutomationProjection[]
  metadata?: Readonly<Record<string, unknown>>
}

export interface AudioPlayAmbientOptions {
  id?: string
  contentPackageId?: string
  chapterId?: string
  lineId?: string
  characterId?: string
  interruptible?: boolean
  loop?: boolean
  durationMs?: number
  gainDb?: number
  /** Content-clock multiplier; positive, finite, between 0.25 and 4. */
  playbackRate?: number
  fadeInMs?: number
  fadeOutMs?: number
  crossfadeMs?: number
  playAt?: number
  delayMs?: number
  seekMs?: number
  eq?: readonly AudioEqBand[]
  spatial?: AudioSpatialProjection
  /** A live effect of the game or a preset such as `phone`. */
  effect?: AudioLiveEffectName | AudioTrackEffectOptions
  automation?: readonly AudioAutomationProjection[]
  metadata?: Readonly<Record<string, unknown>>
}

export interface AudioSpatialOptions {
  automation?: readonly AudioAutomationProjection[]
  metadata?: Readonly<Record<string, unknown>>
}

export interface AudioListenerOptions {
  metadata?: Readonly<Record<string, unknown>>
}

export interface AudioGainOptions {
  fadeInMs?: number
  fadeOutMs?: number
  automation?: readonly AudioAutomationProjection[]
  metadata?: Readonly<Record<string, unknown>>
}

export interface AudioEqOptions {
  automation?: readonly AudioAutomationProjection[]
  metadata?: Readonly<Record<string, unknown>>
}

export interface AudioEffectOptions {
  /** Time in which a playing track reaches the values. A new effect fades in over it. */
  durationMs?: number
}

export interface AudioAutomationOptions {
  metadata?: Readonly<Record<string, unknown>>
}

export interface AudioStopOptions {
  fadeOutMs?: number
  reason?: string
  metadata?: Readonly<Record<string, unknown>>
}

export interface AudioPauseOptions {
  metadata?: Readonly<Record<string, unknown>>
}

export interface AudioResumeOptions {
  metadata?: Readonly<Record<string, unknown>>
}

export interface AudioSeekOptions {
  metadata?: Readonly<Record<string, unknown>>
}

export interface AudioTrackEventPayload {
  channel: AudioTrackKind
  id: string
  assetKey: string
  chapterId?: string
  lineId?: string
  reason?: string
  metadata?: Readonly<Record<string, unknown>>
}

export interface AudioUnlockedPayload {
  timestamp: number
}

export interface AudioErrorPayload {
  message: string
  error?: unknown
  trackId?: string
}

export const AudioRenderToLogicEvents = {
  ENDED: 'audio/ended',
  INTERRUPTED: 'audio/interrupted',
  UNLOCKED: 'audio/unlocked',
  ERROR: 'audio/error',
} as const

export type AudioRenderToLogicEvent = typeof AudioRenderToLogicEvents[keyof typeof AudioRenderToLogicEvents]

export interface AudioRenderToLogicEventPayloadMap {
  [AudioRenderToLogicEvents.ENDED]: AudioTrackEventPayload
  [AudioRenderToLogicEvents.INTERRUPTED]: AudioTrackEventPayload
  [AudioRenderToLogicEvents.UNLOCKED]: AudioUnlockedPayload
  [AudioRenderToLogicEvents.ERROR]: AudioErrorPayload
}

export function createInitialAudioProjection(): AudioViewProjection {
  return {
    revision: 0,
    unlocked: false,
    requiredRuntimePackages: [],
    buses: {
      master: { gainDb: 0 },
      bgm: { gainDb: 0 },
      voice: { gainDb: 0 },
      sfx: { gainDb: 0 },
      ambient: { gainDb: 0 },
    },
    bgmOutgoing: [],
    voices: [],
    sfx: [],
    ambients: [],
  }
}

export function cloneAudioProjection(projection: AudioViewProjection): AudioViewProjection {
  return {
    revision: projection.revision,
    unlocked: projection.unlocked,
    requiredRuntimePackages: projection.requiredRuntimePackages ? [...projection.requiredRuntimePackages] : undefined,
    chapter: projection.chapter
      ? {
          ...projection.chapter,
          voiceMap: projection.chapter.voiceMap ? { ...projection.chapter.voiceMap } : undefined,
          defaults: projection.chapter.defaults
            ? {
                master: projection.chapter.defaults.master ? cloneAudioBusProjection(projection.chapter.defaults.master) : undefined,
                bgm: projection.chapter.defaults.bgm ? cloneAudioBusProjection(projection.chapter.defaults.bgm) : undefined,
                voice: projection.chapter.defaults.voice ? cloneAudioBusProjection(projection.chapter.defaults.voice) : undefined,
                sfx: projection.chapter.defaults.sfx ? cloneAudioBusProjection(projection.chapter.defaults.sfx) : undefined,
                ambient: projection.chapter.defaults.ambient ? cloneAudioBusProjection(projection.chapter.defaults.ambient) : undefined,
              }
            : undefined,
          metadata: projection.chapter.metadata ? { ...projection.chapter.metadata } : undefined,
        }
      : undefined,
    currentLineId: projection.currentLineId,
    currentLineVoice: projection.currentLineVoice
      ? {
          ...projection.currentLineVoice,
          ...(projection.currentLineVoice.requiredRuntimePackages
            ? { requiredRuntimePackages: [...projection.currentLineVoice.requiredRuntimePackages] }
            : {}),
        }
      : undefined,
    listener: projection.listener ? cloneAudioListenerProjection(projection.listener) : undefined,
    room: projection.room ? { ...projection.room } : undefined,
    spatialOutputProfile: projection.spatialOutputProfile,
    buses: {
      master: cloneAudioBusProjection(projection.buses.master),
      bgm: cloneAudioBusProjection(projection.buses.bgm),
      voice: cloneAudioBusProjection(projection.buses.voice),
      sfx: cloneAudioBusProjection(projection.buses.sfx),
      ambient: cloneAudioBusProjection(projection.buses.ambient),
    },
    bgm: projection.bgm ? cloneAudioTrackProjection(projection.bgm) : undefined,
    bgmOutgoing: (projection.bgmOutgoing || []).map(track => cloneAudioTrackProjection(track)),
    voices: projection.voices.map(track => cloneAudioTrackProjection(track)),
    sfx: projection.sfx.map(track => cloneAudioTrackProjection(track)),
    ambients: projection.ambients.map(track => cloneAudioTrackProjection(track)),
  }
}

export function cloneAudioTrackProjection(track: AudioTrackProjection): AudioTrackProjection {
  return {
    ...track,
    eq: track.eq?.map(band => ({ ...band })),
    spatial: track.spatial ? cloneAudioSpatialProjection(track.spatial) : undefined,
    automation: track.automation?.map(automation => cloneAudioAutomationProjection(automation)),
    metadata: track.metadata ? { ...track.metadata } : undefined,
  }
}

export function cloneAudioSpatialProjection(spatial: AudioSpatialProjection): AudioSpatialProjection {
  return {
    ...spatial,
    orientation: spatial.orientation ? { ...spatial.orientation } : undefined,
    cone: spatial.cone ? { ...spatial.cone } : undefined,
  }
}

export function cloneAudioListenerProjection(listener: AudioSpatialListenerProjection): AudioSpatialListenerProjection {
  return {
    position: listener.position ? { ...listener.position } : undefined,
    forward: listener.forward ? { ...listener.forward } : undefined,
    up: listener.up ? { ...listener.up } : undefined,
  }
}

export function createDefaultAudioListener(): ResolvedAudioSpatialListener {
  return {
    positionX: 0,
    positionY: 0,
    positionZ: 0,
    forwardX: 0,
    forwardY: 0,
    forwardZ: -1,
    upX: 0,
    upY: 1,
    upZ: 0,
  }
}

export function resolveAudioListener(listener?: AudioSpatialListenerProjection): ResolvedAudioSpatialListener {
  const base = createDefaultAudioListener()
  if (!listener) {
    return base
  }
  return {
    positionX: finiteOr(listener.position?.x, base.positionX),
    positionY: finiteOr(listener.position?.y, base.positionY),
    positionZ: finiteOr(listener.position?.z, base.positionZ),
    forwardX: finiteOr(listener.forward?.x, base.forwardX),
    forwardY: finiteOr(listener.forward?.y, base.forwardY),
    forwardZ: finiteOr(listener.forward?.z, base.forwardZ),
    upX: finiteOr(listener.up?.x, base.upX),
    upY: finiteOr(listener.up?.y, base.upY),
    upZ: finiteOr(listener.up?.z, base.upZ),
  }
}

export function polarToCartesian(azimuthDeg: number, elevationDeg = 0, distance = 1): AudioVec3 {
  const az = (finiteOr(azimuthDeg, 0) * Math.PI) / 180
  const el = (clampNumber(finiteOr(elevationDeg, 0), -90, 90) * Math.PI) / 180
  const r = Math.max(0.01, finiteOr(distance, 1))
  const cosEl = Math.cos(el)
  return {
    x: r * cosEl * Math.sin(az),
    y: r * Math.sin(el),
    z: -r * cosEl * Math.cos(az),
  }
}

export function cartesianToPolar(x: number, y: number, z: number): { azimuthDeg: number, elevationDeg: number, distance: number } {
  const fx = finiteOr(x, 0)
  const fy = finiteOr(y, 0)
  const fz = finiteOr(z, -1)
  const distance = Math.hypot(fx, fy, fz)
  if (distance < 1e-6) {
    return { azimuthDeg: 0, elevationDeg: 0, distance: 0.01 }
  }
  const horizontal = Math.hypot(fx, fz)
  const azimuthDeg = (Math.atan2(fx, -fz) * 180) / Math.PI
  const elevationDeg = (Math.atan2(fy, horizontal) * 180) / Math.PI
  return { azimuthDeg, elevationDeg, distance }
}

export function stagePointToPolar(
  stageX: number,
  stageY: number,
  stageWidth = 1920,
  stageHeight = 1080,
  depth = 1.5,
  spreadDeg = 100,
): { azimuthDeg: number, elevationDeg: number, distance: number } {
  const width = Math.max(1, finiteOr(stageWidth, 1920))
  const height = Math.max(1, finiteOr(stageHeight, 1080))
  const nx = clampNumber((finiteOr(stageX, width / 2) / width) * 2 - 1, -1.5, 1.5)
  const ny = clampNumber(1 - (finiteOr(stageY, height / 2) / height) * 2, -1, 1)
  const spread = clampNumber(finiteOr(spreadDeg, 100), 10, 180)
  return {
    azimuthDeg: nx * (spread / 2),
    elevationDeg: ny * 20,
    distance: Math.max(0.1, finiteOr(depth, 1.5)),
  }
}

export function normalizeAudioSpatialProjection(spatial: AudioSpatialProjection): AudioSpatialProjection {
  const mode = inferSpatialMode(spatial)
  const panningModel: AudioSpatialPanningModel = spatial.panningModel === 'equalpower' ? 'equalpower' : 'hrtf'
  const distanceModel: AudioSpatialDistanceModel
    = spatial.distanceModel === 'linear' || spatial.distanceModel === 'exponential' ? spatial.distanceModel : 'inverse'

  assertOptionalFinite(spatial.x, 'spatial.x')
  assertOptionalFinite(spatial.y, 'spatial.y')
  assertOptionalFinite(spatial.z, 'spatial.z')
  assertOptionalFinite(spatial.azimuthDeg, 'spatial.azimuthDeg')
  assertOptionalFinite(spatial.elevationDeg, 'spatial.elevationDeg')
  assertOptionalFinite(spatial.distance, 'spatial.distance')
  assertOptionalFinite(spatial.stageX, 'spatial.stageX')
  assertOptionalFinite(spatial.stageY, 'spatial.stageY')
  assertOptionalFinite(spatial.stageDepth, 'spatial.stageDepth')
  assertOptionalFinite(spatial.stageSpreadDeg, 'spatial.stageSpreadDeg')
  assertOptionalFinite(spatial.refDistance, 'spatial.refDistance')
  assertOptionalFinite(spatial.maxDistance, 'spatial.maxDistance')
  assertOptionalFinite(spatial.rolloffFactor, 'spatial.rolloffFactor')
  assertOptionalFinite(spatial.roomSend, 'spatial.roomSend')

  if (spatial.roomSend !== undefined && (spatial.roomSend < 0 || spatial.roomSend > 1)) {
    throw new RangeError('Audio spatial.roomSend must be between 0 and 1.')
  }

  if (spatial.distance !== undefined && (spatial.distance <= 0 || spatial.distance > 1000)) {
    throw new RangeError('Audio spatial.distance must be between 0 and 1000 meters.')
  }
  if (spatial.elevationDeg !== undefined && (spatial.elevationDeg < -90 || spatial.elevationDeg > 90)) {
    throw new RangeError('Audio spatial.elevationDeg must be between -90 and 90 degrees.')
  }
  if (spatial.refDistance !== undefined && (spatial.refDistance <= 0 || spatial.refDistance > 10000)) {
    throw new RangeError('Audio spatial.refDistance must be positive and at most 10000.')
  }
  if (spatial.maxDistance !== undefined && (spatial.maxDistance <= 0 || spatial.maxDistance > 100000)) {
    throw new RangeError('Audio spatial.maxDistance must be positive and at most 100000.')
  }
  if (spatial.rolloffFactor !== undefined && (spatial.rolloffFactor < 0 || spatial.rolloffFactor > 100)) {
    throw new RangeError('Audio spatial.rolloffFactor must be between 0 and 100.')
  }
  if (spatial.cone) {
    assertOptionalFinite(spatial.cone.innerAngle, 'spatial.cone.innerAngle')
    assertOptionalFinite(spatial.cone.outerAngle, 'spatial.cone.outerAngle')
    assertOptionalFinite(spatial.cone.outerGain, 'spatial.cone.outerGain')
    if (spatial.cone.innerAngle !== undefined && (spatial.cone.innerAngle < 0 || spatial.cone.innerAngle > 360)) {
      throw new RangeError('Audio spatial.cone.innerAngle must be between 0 and 360.')
    }
    if (spatial.cone.outerAngle !== undefined && (spatial.cone.outerAngle < 0 || spatial.cone.outerAngle > 360)) {
      throw new RangeError('Audio spatial.cone.outerAngle must be between 0 and 360.')
    }
    if (spatial.cone.outerGain !== undefined && (spatial.cone.outerGain < 0 || spatial.cone.outerGain > 1)) {
      throw new RangeError('Audio spatial.cone.outerGain must be between 0 and 1.')
    }
  }
  if (spatial.orientation) {
    assertOptionalFinite(spatial.orientation.x, 'spatial.orientation.x')
    assertOptionalFinite(spatial.orientation.y, 'spatial.orientation.y')
    assertOptionalFinite(spatial.orientation.z, 'spatial.orientation.z')
  }

  return {
    ...cloneAudioSpatialProjection(spatial),
    enabled: spatial.enabled ?? true,
    mode,
    panningModel,
    distanceModel,
  }
}

export function normalizeAudioListenerProjection(listener: AudioSpatialListenerProjection): AudioSpatialListenerProjection {
  for (const [groupName, vec] of [['position', listener.position], ['forward', listener.forward], ['up', listener.up]] as const) {
    if (!vec) {
      continue
    }
    assertOptionalFinite(vec.x, `listener.${groupName}.x`)
    assertOptionalFinite(vec.y, `listener.${groupName}.y`)
    assertOptionalFinite(vec.z, `listener.${groupName}.z`)
  }
  return cloneAudioListenerProjection(listener)
}

export function resolveAudioSpatial(
  spatial: AudioSpatialProjection | undefined,
  context: AudioSpatialResolveContext = {},
): ResolvedAudioSpatialState | undefined {
  if (!spatial) {
    return undefined
  }
  const bakedBinaural = Boolean(spatial.bakedBinaural)
  const outputProfile = context.outputProfile ?? 'headphones'
  const enabled = spatial.enabled !== false && !bakedBinaural && outputProfile !== 'off'
  const requestedModel: AudioSpatialPanningModel = spatial.panningModel === 'equalpower' ? 'equalpower' : 'hrtf'
  const panningModel: AudioSpatialPanningModel = outputProfile === 'speakers' ? 'equalpower' : requestedModel
  const distanceModel: AudioSpatialDistanceModel
    = spatial.distanceModel === 'linear' || spatial.distanceModel === 'exponential' ? spatial.distanceModel : 'inverse'

  const mode = inferSpatialMode(spatial)
  let x = finiteOr(spatial.x, 0)
  let y = finiteOr(spatial.y, 0)
  let z = finiteOr(spatial.z, -1)
  let azimuthDeg = finiteOr(spatial.azimuthDeg, 0)
  let elevationDeg = clampNumber(finiteOr(spatial.elevationDeg, 0), -90, 90)
  let distance = Math.max(0.01, finiteOr(spatial.distance, 1))

  if (mode === 'polar') {
    const pos = polarToCartesian(azimuthDeg, elevationDeg, distance)
    x = pos.x
    y = pos.y
    z = pos.z
  }
  else if (mode === 'stage' || mode === 'character') {
    const projectedSpatial = spatial as AudioSpatialProjection & { stageWidth?: number, stageHeight?: number }
    const stageWidth = Math.max(1, finiteOr(context.stageWidth ?? projectedSpatial.stageWidth, 1920))
    const stageHeight = Math.max(1, finiteOr(context.stageHeight ?? projectedSpatial.stageHeight, 1080))
    let stageX = finiteOr(spatial.stageX, stageWidth / 2)
    let stageY = finiteOr(spatial.stageY, stageHeight / 2)
    if (mode === 'character') {
      const targetCharId = spatial.characterId || context.fallbackCharacterId
      const matched = targetCharId
        ? context.characters?.find(ch => ch.id === targetCharId || ch.name === targetCharId)
        : undefined
      if (matched) {
        stageX = finiteOr(matched.position?.x ?? matched.x, stageX)
        stageY = finiteOr(matched.position?.y ?? matched.y, stageY)
      }
    }
    const polar = stagePointToPolar(
      stageX,
      stageY,
      stageWidth,
      stageHeight,
      spatial.stageDepth ?? spatial.distance ?? 1.5,
      spatial.stageSpreadDeg ?? 100,
    )
    azimuthDeg = polar.azimuthDeg
    elevationDeg = polar.elevationDeg
    distance = polar.distance
    const pos = polarToCartesian(azimuthDeg, elevationDeg, distance)
    x = pos.x
    y = pos.y
    z = pos.z
  }
  else {
    const polar = cartesianToPolar(x, y, z)
    azimuthDeg = polar.azimuthDeg
    elevationDeg = polar.elevationDeg
    distance = polar.distance
  }

  const refDistance = Math.max(0.01, finiteOr(spatial.refDistance, 1))
  const maxDistance = Math.max(refDistance, finiteOr(spatial.maxDistance, 10000))
  const rolloffFactor = Math.max(0, finiteOr(spatial.rolloffFactor, 1))
  const room = enabled ? resolveAudioRoom(context.room, spatial.roomSend) : undefined

  return {
    enabled,
    panningModel,
    distanceModel,
    x,
    y,
    z,
    azimuthDeg,
    elevationDeg,
    distance,
    refDistance,
    maxDistance,
    rolloffFactor,
    orientationX: finiteOr(spatial.orientation?.x, 0),
    orientationY: finiteOr(spatial.orientation?.y, 0),
    orientationZ: finiteOr(spatial.orientation?.z, 1),
    coneInnerAngle: clampNumber(finiteOr(spatial.cone?.innerAngle, 360), 0, 360),
    coneOuterAngle: clampNumber(finiteOr(spatial.cone?.outerAngle, 360), 0, 360),
    coneOuterGain: clampNumber(finiteOr(spatial.cone?.outerGain, 0), 0, 1),
    bakedBinaural,
    ...(room ? { room } : {}),
  }
}

/** Loudness left at the listener after the distance model, as Web Audio computes it. */
export function audioDistanceGain(
  spatial: Readonly<ResolvedAudioSpatialState>,
  listener: Readonly<ResolvedAudioSpatialListener> = createDefaultAudioListener(),
): number {
  const { refDistance, maxDistance, rolloffFactor } = spatial
  const distance = Math.max(refDistance, audioListenerDistance(spatial, listener))
  if (spatial.distanceModel === 'linear') {
    const span = Math.max(1e-6, maxDistance - refDistance)
    return clampNumber(1 - rolloffFactor * (Math.min(distance, maxDistance) - refDistance) / span, 0, 1)
  }
  return spatial.distanceModel === 'exponential'
    ? (distance / refDistance) ** -rolloffFactor
    : refDistance / (refDistance + rolloffFactor * (distance - refDistance))
}

/**
 * Amplitude at which a track feeds its room, as `quajs_audio_hrtf` computes it. The
 * room fades more slowly with distance than the voice itself, and a short reference
 * distance marks a quiet source held close, which hardly reaches the walls.
 */
export function audioRoomGain(
  spatial: Readonly<ResolvedAudioSpatialState>,
  listener: Readonly<ResolvedAudioSpatialListener> = createDefaultAudioListener(),
): number {
  return (spatial.room?.level ?? 0)
    * clampNumber(spatial.refDistance, 0, 1)
    * Math.sqrt(Math.min(1, audioDistanceGain(spatial, listener)))
    * (0.5 + 0.5 * audioConeGain(spatial, listener))
}

/** Treble the air takes above 5 kHz on the way to the listener, in dB. */
export function audioAirAbsorptionDb(
  spatial: Readonly<ResolvedAudioSpatialState>,
  listener: Readonly<ResolvedAudioSpatialListener> = createDefaultAudioListener(),
): number {
  return -clampNumber(0.55 * (audioListenerDistance(spatial, listener) - 1), 0, 10)
}

function audioListenerDistance(
  spatial: Readonly<ResolvedAudioSpatialState>,
  listener: Readonly<ResolvedAudioSpatialListener>,
): number {
  return Math.hypot(spatial.x - listener.positionX, spatial.y - listener.positionY, spatial.z - listener.positionZ)
}

function audioConeGain(
  spatial: Readonly<ResolvedAudioSpatialState>,
  listener: Readonly<ResolvedAudioSpatialListener>,
): number {
  const { orientationX, orientationY, orientationZ, coneInnerAngle, coneOuterAngle, coneOuterGain } = spatial
  const distance = audioListenerDistance(spatial, listener)
  const facing = Math.hypot(orientationX, orientationY, orientationZ)
  if ((coneInnerAngle >= 360 && coneOuterAngle >= 360) || distance < 1e-6 || facing < 1e-6)
    return 1
  const cosine = (
    (listener.positionX - spatial.x) * orientationX
    + (listener.positionY - spatial.y) * orientationY
    + (listener.positionZ - spatial.z) * orientationZ
  ) / (distance * facing)
  const angle = Math.acos(clampNumber(cosine, -1, 1)) * 180 / Math.PI
  const inner = coneInnerAngle / 2
  const outer = Math.max(inner, coneOuterAngle / 2)
  if (angle <= inner)
    return 1
  return angle >= outer ? coneOuterGain : 1 + (coneOuterGain - 1) * (angle - inner) / (outer - inner)
}

function inferSpatialMode(spatial: AudioSpatialProjection): AudioSpatialCoordinateMode {
  if (spatial.mode) {
    return spatial.mode
  }
  if (spatial.characterId) {
    return 'character'
  }
  if (spatial.stageX !== undefined || spatial.stageY !== undefined) {
    return 'stage'
  }
  if (spatial.azimuthDeg !== undefined || spatial.elevationDeg !== undefined || spatial.distance !== undefined) {
    return 'polar'
  }
  return 'cartesian'
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function assertOptionalFinite(value: unknown, label: string): void {
  if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value))) {
    throw new RangeError(`Audio ${label} must be a finite number.`)
  }
}

export function cloneAudioBusProjection(bus: AudioBusProjection): AudioBusProjection {
  return {
    ...bus,
    eq: bus.eq?.map(band => ({ ...band })),
    automation: bus.automation?.map(automation => cloneAudioAutomationProjection(automation)),
  }
}

export function cloneAudioAutomationProjection(automation: AudioAutomationProjection): AudioAutomationProjection {
  return {
    ...automation,
    curve: {
      ...automation.curve,
      points: automation.curve.points.map(point => ({ ...point })),
    },
    options: automation.options ? { ...automation.options } : undefined,
  }
}

export function dbToGain(db: number): number {
  if (!Number.isFinite(db)) {
    return db < 0 ? 0 : 1
  }
  return 10 ** (db / 20)
}

export function isAudioTrackKind(value: string): value is AudioTrackKind {
  return value === 'bgm' || value === 'voice' || value === 'sfx' || value === 'ambient'
}

export function emitAudioRenderToLogic<T extends AudioRenderToLogicEvent>(
  pipeline: Pipeline,
  type: T,
  payload: AudioRenderToLogicEventPayloadMap[T],
): Promise<void> {
  return pipeline.emit(type, payload)
}

export function onAudioRenderToLogic<T extends AudioRenderToLogicEvent>(
  pipeline: Pipeline,
  type: T,
  handler: (payload: AudioRenderToLogicEventPayloadMap[T], context: PipelineContext<AudioRenderToLogicEventPayloadMap[T]>) => void | Promise<void>,
): () => void {
  const listener = async (context: PipelineContext<AudioRenderToLogicEventPayloadMap[T]>) => {
    await handler(context.event.payload, context)
  }
  pipeline.on(type, listener)
  return () => pipeline.off(type, listener)
}
