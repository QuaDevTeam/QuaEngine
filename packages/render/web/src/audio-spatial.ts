import type { ResolvedAudioRoomState, ResolvedAudioSpatialListener, ResolvedAudioSpatialState } from '@quajs/plugin-audio/contracts'
import { audioAirAbsorptionDb, audioRoomGain, renderAudioRoomImpulse } from '@quajs/plugin-audio/contracts'

/**
 * Browsers share one set of measured head responses, which boost the bass by 4 dB
 * and take 12 dB off a frontal voice at 8 kHz. These bands undo most of that. Full
 * correction would make a voice at the side harsh, where the treble is not lost.
 */
const HEAD_TONE = [
  { frequency: 180, q: 1, gainDb: -4 },
  { frequency: 1200, q: 2, gainDb: 4 },
  { frequency: 8300, q: 1.3, gainDb: 7.5 },
] as const

/** Nodes around one track's panner. */
export interface SpatialNodes {
  /** Head tone, then air absorption; they run before the panner. */
  tone: BiquadFilterNode[]
  /** Mono feed of the bus's room. */
  roomSend: GainNode
}

export interface RoomReturn {
  space: string
  convolver: ConvolverNode
}

export function createSpatialNodes(context: BaseAudioContext): SpatialNodes {
  const tone = HEAD_TONE.map(({ frequency, q }) => {
    const filter = context.createBiquadFilter()
    filter.type = 'peaking'
    filter.frequency.value = frequency
    filter.Q.value = q
    return filter
  })
  const air = context.createBiquadFilter()
  air.type = 'highshelf'
  air.frequency.value = 5000
  const roomSend = context.createGain()
  roomSend.channelCount = 1
  roomSend.channelCountMode = 'explicit'
  return { tone: [...tone, air], roomSend }
}

export function updateSpatialNodes(
  { tone, roomSend }: SpatialNodes,
  spatial: ResolvedAudioSpatialState,
  listener: ResolvedAudioSpatialListener,
  now: number,
): void {
  const gains = [
    ...HEAD_TONE.map(({ gainDb }) => spatial.panningModel === 'hrtf' ? gainDb : 0),
    audioAirAbsorptionDb(spatial, listener),
  ]
  gains.forEach((gainDb, index) => tone[index].gain.setValueAtTime(gainDb, now))
  roomSend.gain.setValueAtTime(audioRoomGain(spatial, listener), now)
}

/** Identifies the space itself; how loud a track is in it belongs to the send. */
export function roomSpace(room: ResolvedAudioRoomState): string {
  return [room.sizeMeters, room.decayMs, room.damping].join(':')
}

export function createRoomImpulse(context: BaseAudioContext, room: ResolvedAudioRoomState): AudioBuffer {
  const channels = renderAudioRoomImpulse(room, context.sampleRate)
  const buffer = context.createBuffer(2, channels[0].length, context.sampleRate)
  channels.forEach((samples, channel) => buffer.copyToChannel(samples, channel))
  return buffer
}
