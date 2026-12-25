/**
 * Room acoustics around the listener. `quajs_audio_hrtf` (`src/room.rs`) runs the
 * same algorithm live on Native, Godot and Unity; Web convolves with the response
 * built here. Change both together; their tests share one table of energies.
 */

export type AudioRoomPresetId = 'small-room' | 'studio' | 'corridor' | 'hall' | 'tunnel' | 'outdoors'

/** A preset, or a room that the game names in the `rooms` option of `AudioPlugin`. */
export type AudioRoomName = AudioRoomPresetId | (string & {})

export interface AudioRoomProjection {
  /** Longest side in meters, 1–60. */
  sizeMeters?: number
  /** Time for the tail to fall by 60 dB, 50–8000 ms. */
  decayMs?: number
  /** High-frequency absorption: 0 for tiles, 1 for heavy curtains. */
  damping?: number
  /** Wet amplitude, 0–1. */
  level?: number
}

export type ResolvedAudioRoomState = Required<AudioRoomProjection>

/**
 * Beside a voice 1.5 m away the rooms stay 13 dB (tunnel) to 24 dB (outdoors)
 * quieter than the voice, so they place a line without blurring it.
 */
export const AUDIO_ROOM_PRESETS: Readonly<Record<AudioRoomPresetId, Readonly<ResolvedAudioRoomState>>> = {
  'small-room': { sizeMeters: 5, decayMs: 380, damping: 0.55, level: 0.16 },
  'studio': { sizeMeters: 3.5, decayMs: 180, damping: 0.85, level: 0.12 },
  'corridor': { sizeMeters: 14, decayMs: 950, damping: 0.25, level: 0.24 },
  'hall': { sizeMeters: 26, decayMs: 1900, damping: 0.35, level: 0.29 },
  'tunnel': { sizeMeters: 18, decayMs: 2800, damping: 0.4, level: 0.38 },
  'outdoors': { sizeMeters: 45, decayMs: 600, damping: 0.95, level: 0.12 },
}

const DEFAULT_ROOM: Readonly<ResolvedAudioRoomState> = { sizeMeters: 5, decayMs: 400, damping: 0.5, level: 0.16 }

const LIMITS = {
  sizeMeters: [1, 60],
  decayMs: [50, 8000],
  damping: [0, 1],
  level: [0, 1],
} as const satisfies Record<keyof ResolvedAudioRoomState, readonly [number, number]>

/** `rooms` are the rooms of the game; one with the name of a preset replaces it. */
export function normalizeAudioRoom(
  room: AudioRoomProjection | AudioRoomName,
  rooms: Readonly<Record<string, AudioRoomProjection>> = {},
): ResolvedAudioRoomState {
  if (typeof room === 'string') {
    const known = new Map<string, AudioRoomProjection>(Object.entries({ ...AUDIO_ROOM_PRESETS, ...rooms }))
    const named = known.get(room)
    if (!named)
      throw new RangeError(`Unknown audio room "${room}". Available: ${[...known.keys()].join(', ')}.`)
    return normalizeAudioRoom(named)
  }
  const next = { ...DEFAULT_ROOM }
  for (const key of Object.keys(LIMITS) as (keyof typeof LIMITS)[]) {
    const value = room[key]
    if (value === undefined)
      continue
    const [min, max] = LIMITS[key]
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max)
      throw new RangeError(`Audio room.${key} must be between ${min} and ${max}.`)
    next[key] = value
  }
  return next
}

/** Clamp a stored projection for rendering; `send` scales one track's share of the room. */
export function resolveAudioRoom(room: AudioRoomProjection | undefined, send = 1): ResolvedAudioRoomState | undefined {
  if (!room || typeof room !== 'object')
    return undefined
  const read = (key: keyof ResolvedAudioRoomState) => {
    const value = room[key]
    const [min, max] = LIMITS[key]
    return clamp(typeof value === 'number' && Number.isFinite(value) ? value : DEFAULT_ROOM[key], min, max)
  }
  const level = read('level') * clamp(Number.isFinite(send) ? send : 1, 0, 1)
  return level > 0
    ? { sizeMeters: read('sizeMeters'), decayMs: read('decayMs'), damping: read('damping'), level }
    : undefined
}

const SPEED_OF_SOUND = 343
const LINE_MS = [19.1, 23.3, 29.7, 34.1, 37.9, 41.3, 47.7, 53.9]
const LEFT_SIGNS = [1, -1, 1, -1, 1, -1, 1, -1]
const RIGHT_SIGNS = [1, 1, -1, -1, 1, 1, -1, -1]

/** Stereo impulse response of a room at full level. */
export function renderAudioRoomImpulse(
  room: Readonly<ResolvedAudioRoomState>,
  sampleRate: number,
): [left: Float32Array<ArrayBuffer>, right: Float32Array<ArrayBuffer>] {
  const { sizeMeters: size, damping } = room
  const decay = room.decayMs / 1000
  const height = clamp(0.45 * size, 2.4, 12)
  const samples = (meters: number) => meters / SPEED_OF_SOUND * sampleRate
  const reflectivity = 1 - 0.5 * damping
  // Path there and back, far-ear lag in milliseconds, and gain per ear. The
  // listener stands off-center so that no two walls answer together.
  const walls: readonly [number, readonly [number, number], readonly [number, number]][] = [
    [1.16 * size, [0, 0.65], [1, 0.35]],
    [0.84 * size, [0.65, 0], [0.35, 1]],
    [0.63 * size, [0, 0.11], [0.75, 0.75]],
    [0.87 * size, [0.17, 0], [0.6, 0.6]],
    [1.1 * height, [0, 0.07], [0.7, 0.7]],
    [0.9 * height, [0.05, 0], [0.7, 0.7]],
  ]
  const frames = Math.ceil((decay + 1.16 * size / SPEED_OF_SOUND) * sampleRate)
  const output: [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] = [new Float32Array(frames), new Float32Array(frames)]
  const add = (channel: Float32Array, frame: number, value: number) => {
    if (frame < channel.length)
      channel[frame] += value
  }
  for (const [path, lag, gain] of walls) {
    output.forEach((channel, ear) =>
      add(channel, Math.round(samples(path) + lag[ear] / 1000 * sampleRate), reflectivity * gain[ear] / Math.max(1, path)))
  }

  const absorb = 0.75 * damping
  for (const channel of output) {
    let low = 0
    for (let frame = 0; frame < frames; frame++) {
      low += (channel[frame] - low) * (1 - 0.6 * absorb)
      channel[frame] = low
    }
  }

  const scale = clamp(Math.sqrt(size / 8), 0.45, 1.9)
  const lines = LINE_MS.map((ms) => {
    const seconds = ms * scale / 1000
    return {
      buffer: new Float32Array(Math.max(1, Math.round(seconds * sampleRate))),
      gain: 10 ** (-3 * seconds / decay),
      low: 0,
    }
  })
  const energy = lines.reduce((sum, line) => sum + line.gain ** 2 / lines.length, 0)
  const lateGain = 0.6 * Math.sqrt(Math.max(0, 1 - energy))
  const lateStart = Math.round(samples(0.9 * size))
  for (let frame = lateStart; frame < frames; frame++) {
    let sum = 0
    for (const line of lines) {
      line.low += (line.buffer[(frame - lateStart) % line.buffer.length] - line.low) * (1 - absorb)
      sum += line.low
    }
    const mix = sum * 2 / lines.length
    const feed = frame === lateStart ? 1 / Math.sqrt(lines.length) : 0
    lines.forEach((line, index) => {
      output[0][frame] += LEFT_SIGNS[index] * line.low * lateGain
      output[1][frame] += RIGHT_SIGNS[index] * line.low * lateGain
      line.buffer[(frame - lateStart) % line.buffer.length] = feed + (line.low - mix) * line.gain
    })
  }
  return output
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
