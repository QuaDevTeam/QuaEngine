import type { AudioEffectStep } from './steps'
import { AUDIO_EFFECT_GAIN_RANGE, AUDIO_EFFECT_STEP_RANGES, has, inRange, isRecord, readStepFields } from './steps'

/** Formats that results can be written in. */
export const AUDIO_EFFECT_FORMATS = ['wav', 'flac', 'mp3', 'ogg', 'opus', 'm4a', 'aac'] as const

/** An effect that `quack audio process` renders into a sound file before it becomes a game asset. */
export interface AudioEffect {
  steps: readonly AudioEffectStep[]
  /** Loudness of the result relative to the raw file. Defaults to 0: equally loud. */
  levelDb?: number
}

export type AudioEffectPresetId = 'phone' | 'radio' | 'walkie-talkie' | 'tape' | 'behind-door' | 'loudspeaker'

export const AUDIO_EFFECT_PRESETS: Readonly<Record<AudioEffectPresetId, AudioEffect>> = {
  'phone': {
    steps: [
      { type: 'noise', levelDb: -46 },
      { type: 'highpass', frequency: 300, order: 4 },
      { type: 'lowpass', frequency: 3400, order: 4 },
      { type: 'peaking', frequency: 1700, gainDb: 3, q: 0.8 },
      { type: 'compress', thresholdDb: -26, ratio: 3 },
      { type: 'drive', gainDb: 4 },
    ],
  },
  'radio': {
    steps: [
      { type: 'noise', levelDb: -44, color: 'pink' },
      { type: 'highpass', frequency: 180 },
      { type: 'lowpass', frequency: 4800, order: 4 },
      { type: 'compress', thresholdDb: -26, ratio: 3 },
      { type: 'drive', gainDb: 4 },
    ],
  },
  'walkie-talkie': {
    steps: [
      { type: 'noise', levelDb: -32 },
      { type: 'highpass', frequency: 450, order: 4 },
      { type: 'lowpass', frequency: 2800, order: 4 },
      { type: 'compress', thresholdDb: -30, ratio: 6 },
      { type: 'drive', gainDb: 12 },
    ],
  },
  'tape': {
    steps: [
      { type: 'wow', rateHz: 0.7, depth: 0.3 },
      { type: 'drive', gainDb: 5 },
      { type: 'noise', levelDb: -40, color: 'pink' },
      { type: 'highpass', frequency: 80 },
      { type: 'lowpass', frequency: 7500 },
    ],
  },
  'behind-door': {
    levelDb: -5,
    steps: [
      { type: 'lowpass', frequency: 1100 },
      { type: 'highshelf', frequency: 1800, gainDb: -6 },
      { type: 'peaking', frequency: 240, gainDb: 3 },
    ],
  },
  'loudspeaker': {
    steps: [
      { type: 'highpass', frequency: 350 },
      { type: 'lowpass', frequency: 5000, order: 4 },
      { type: 'peaking', frequency: 1200, gainDb: 4 },
      { type: 'drive', gainDb: 8 },
      { type: 'echo', delayMs: 180, levelDb: -16, repeats: 2 },
    ],
  },
}

export function normalizeAudioEffect(name: string, value: unknown): AudioEffect {
  const fail = (message: string): never => {
    throw new Error(`Audio effect "${name}": ${message}`)
  }
  if (!isRecord(value) || !Array.isArray(value.steps))
    return fail('expected a "steps" list.')
  const unknown = Object.keys(value).find(key => key !== 'steps' && key !== 'levelDb')
  if (unknown)
    fail(`unknown field "${unknown}".`)
  const levelDb = value.levelDb ?? 0
  if (!inRange(levelDb, AUDIO_EFFECT_GAIN_RANGE))
    return fail(`levelDb must be between ${AUDIO_EFFECT_GAIN_RANGE[0]} and ${AUDIO_EFFECT_GAIN_RANGE[1]}.`)
  return {
    levelDb,
    steps: value.steps.map((step: unknown, index) => {
      const at = `step ${index + 1}`
      if (!isRecord(step) || typeof step.type !== 'string')
        return fail(`${at} needs a "type".`)
      const { type, ...params } = step
      if (type === 'ffmpeg') {
        if (typeof params.filter !== 'string' || !params.filter.trim() || Object.keys(params).length > 1)
          fail(`${at} (ffmpeg) needs only a "filter".`)
        return { type, filter: params.filter } as AudioEffectStep
      }
      if (type === 'custom') {
        const { processor, options = {}, ...rest } = params
        if (!(typeof processor === 'string' && processor.trim()) && typeof processor !== 'function')
          fail(`${at} (custom) needs a "processor": the path of a module that exports a function.`)
        if (!isRecord(options))
          fail(`${at} (custom) options must be a mapping.`)
        if (Object.keys(rest).length)
          fail(`${at} (custom) has unknown field "${Object.keys(rest)[0]}". Put the values for the processor in "options".`)
        return { type, processor, options } as AudioEffectStep
      }
      if (type === 'command') {
        const { binary, args, timeoutMs, ...rest } = params
        if (typeof binary !== 'string' || !binary.trim())
          fail(`${at} (command) needs a "binary".`)
        if (!Array.isArray(args) || !['{input}', '{output}'].every(file => args.some(argument => String(argument).includes(file))))
          fail(`${at} (command) needs "args" with {input} and {output}.`)
        if (timeoutMs !== undefined && !inRange(timeoutMs, [1, 86_400_000]))
          fail(`${at} (command) timeoutMs must be between 1 and 86400000.`)
        if (Object.keys(rest).length)
          fail(`${at} (command) has unknown field "${Object.keys(rest)[0]}".`)
        return { type, binary, args: (args as unknown[]).map(String), ...(timeoutMs === undefined ? {} : { timeoutMs }) } as AudioEffectStep
      }
      if (!has(AUDIO_EFFECT_STEP_RANGES, type))
        fail(`${at} has unknown type "${type}". Use ${Object.keys(AUDIO_EFFECT_STEP_RANGES).join(', ')}, ffmpeg, custom or command.`)
      return readStepFields(type as keyof typeof AUDIO_EFFECT_STEP_RANGES, params, message => fail(`${at} ${message}`)) as unknown as AudioEffectStep
    }),
  }
}
