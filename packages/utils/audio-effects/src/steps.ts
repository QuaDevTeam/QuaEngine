/** Code of a game that changes a recording before the build. `quack audio process` runs it. */
export type AudioProcessor<Options = Record<string, unknown>>
  = (context: AudioProcessorContext<Options>) => Float32Array[] | void | Promise<Float32Array[] | void>

export interface AudioProcessorContext<Options = Record<string, unknown>> {
  /** One array of samples per channel. The processor may change them in place. */
  channels: Float32Array[]
  sampleRate: number
  /** The `options` of the step. */
  options: Options
  /** The raw file, for messages. */
  file: string
  /** Like `Math.random`, but with the same numbers for a file on every run. */
  random: () => number
  /**
   * Read another sound at the same sample rate, such as an impulse response. The path
   * is relative to the configuration. When that sound changes, the result is rendered again.
   */
  loadSound: (path: string) => Promise<Float32Array[]>
}

export type AudioNoiseColor = 'white' | 'pink' | 'brown'

/** Steps that the engine can also run while a game plays. */
export type AudioSharedStep
  = | { type: 'highpass' | 'lowpass', frequency: number, order?: 2 | 4 }
    | { type: 'bandpass' | 'notch', frequency: number, q?: number }
    | { type: 'peaking' | 'lowshelf' | 'highshelf', frequency: number, gainDb: number, q?: number }
    | { type: 'compress', thresholdDb: number, ratio: number, attackMs?: number, releaseMs?: number }
    /** Soft saturation; quiet passages keep their level. */
    | { type: 'drive', gainDb: number }
    | { type: 'crush', bits: number, sampleRate?: number }
    /** Slow pitch drift of a worn tape or record. */
    | { type: 'wow', rateHz: number, depth: number }
    | { type: 'echo', delayMs: number, levelDb: number, repeats?: number }
    /** Background noise, in dB relative to the voice. */
    | { type: 'noise', levelDb: number, color?: AudioNoiseColor }
    /** Short gaps, as on a weak connection. `amount` is the share of the time that is lost. */
    | { type: 'dropout', amount: number, lengthMs?: number }

/** Steps of an effect that is rendered into a file before the build. */
export type AudioEffectStep
  = | AudioSharedStep
    | { type: 'pitch', semitones: number }
    /** Any other ffmpeg audio filter with one input and one output. */
    | { type: 'ffmpeg', filter: string }
    /** Code of the game: a module path relative to the configuration, or a function when called from Node. */
    | { type: 'custom', processor: string | AudioProcessor<any>, options?: Record<string, unknown> }
    /** Any program that reads the WAV file `{input}` and writes the WAV file `{output}`. */
    | { type: 'command', binary: string, args: readonly string[], timeoutMs?: number }

export type AudioEffectRange = readonly [min: number, max: number, fallback?: number]

const FREQUENCY: AudioEffectRange = [10, 20_000]
const Q: AudioEffectRange = [0.1, 20, Math.SQRT1_2]
export const AUDIO_EFFECT_GAIN_RANGE: AudioEffectRange = [-40, 40]
export const AUDIO_NOISE_COLORS: readonly AudioNoiseColor[] = ['white', 'pink', 'brown']

/** Limits and defaults of the numeric fields. A field without a default is required. */
export const AUDIO_SHARED_STEP_RANGES: Readonly<Record<AudioSharedStep['type'], Readonly<Record<string, AudioEffectRange>>>> = {
  highpass: { frequency: FREQUENCY, order: [2, 4, 2] },
  lowpass: { frequency: FREQUENCY, order: [2, 4, 2] },
  bandpass: { frequency: FREQUENCY, q: Q },
  notch: { frequency: FREQUENCY, q: Q },
  peaking: { frequency: FREQUENCY, gainDb: AUDIO_EFFECT_GAIN_RANGE, q: Q },
  lowshelf: { frequency: FREQUENCY, gainDb: AUDIO_EFFECT_GAIN_RANGE, q: Q },
  highshelf: { frequency: FREQUENCY, gainDb: AUDIO_EFFECT_GAIN_RANGE, q: Q },
  compress: { thresholdDb: [-60, 0], ratio: [1, 20], attackMs: [0.01, 2000, 8], releaseMs: [0.01, 9000, 120] },
  drive: { gainDb: [0, 40] },
  crush: { bits: [1, 24], sampleRate: [500, 48_000, 48_000] },
  wow: { rateHz: [0.1, 20], depth: [0, 1] },
  echo: { delayMs: [1, 5000], levelDb: [-60, 0], repeats: [1, 8, 1] },
  noise: { levelDb: [-80, 0] },
  dropout: { amount: [0, 1], lengthMs: [5, 2000, 60] },
}

export const AUDIO_EFFECT_STEP_RANGES: Readonly<Record<AudioSharedStep['type'] | 'pitch', Readonly<Record<string, AudioEffectRange>>>> = {
  ...AUDIO_SHARED_STEP_RANGES,
  pitch: { semitones: [-12, 12] },
}

/** Every chain is tuned for a voice of this loudness. */
export const AUDIO_EFFECT_REFERENCE_LUFS = -20

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function has(record: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key)
}

export function inRange(value: unknown, [min, max]: AudioEffectRange): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

/** Read the numeric fields and the noise color of a step, fill in defaults and refuse everything else. */
export function readStepFields(
  type: keyof typeof AUDIO_EFFECT_STEP_RANGES,
  fields: Record<string, unknown>,
  fail: (message: string) => never,
  readValue: (key: string, value: unknown, range: AudioEffectRange) => unknown = (_key, value, range) => inRange(value, range) ? value : undefined,
): Record<string, unknown> {
  const ranges = AUDIO_EFFECT_STEP_RANGES[type]
  const result: Record<string, unknown> = { type }
  const { color = 'white', ...numbers } = fields
  if (type === 'noise') {
    if (!AUDIO_NOISE_COLORS.includes(color as AudioNoiseColor))
      fail(`(noise) color must be ${AUDIO_NOISE_COLORS.join(', ')}.`)
    result.color = color
  }
  const extra = Object.keys(type === 'noise' ? numbers : fields).find(key => !has(ranges, key))
  if (extra)
    fail(`(${type}) has unknown field "${extra}".`)
  for (const [key, range] of Object.entries(ranges)) {
    const value = readValue(key, numbers[key] ?? range[2], range)
    if (value === undefined || (key === 'order' && value !== 2 && value !== 4))
      fail(`(${type}) needs ${key} ${key === 'order' ? '2 or 4' : `between ${range[0]} and ${range[1]}`}.`)
    result[key] = value
  }
  return result
}
