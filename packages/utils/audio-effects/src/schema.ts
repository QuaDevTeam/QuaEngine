import type { AudioEffectRange } from './steps'
import { AUDIO_EFFECT_FORMATS, AUDIO_EFFECT_PRESETS } from './file-effects'
import { AUDIO_EFFECT_GAIN_RANGE, AUDIO_EFFECT_STEP_RANGES, AUDIO_NOISE_COLORS } from './steps'

const STEP_HINTS: Record<string, string> = {
  highpass: 'Remove everything below a frequency.',
  lowpass: 'Remove everything above a frequency.',
  bandpass: 'Keep the band around a frequency.',
  notch: 'Remove the band around a frequency.',
  peaking: 'Raise or lower the band around a frequency.',
  lowshelf: 'Raise or lower everything below a frequency.',
  highshelf: 'Raise or lower everything above a frequency.',
  compress: 'Reduce the difference between loud and quiet passages.',
  drive: 'Soft saturation; quiet passages keep their level.',
  crush: 'Fewer bits and samples, like an old digital device.',
  wow: 'Slow pitch drift of a worn tape or record.',
  echo: 'Repeat the sound. The file gets longer.',
  noise: 'Background noise, in dB relative to the voice.',
  dropout: 'Short gaps, as on a weak connection.',
  pitch: 'Change the pitch and keep the length.',
}

/** JSON Schema of `audio.effects.yaml` for editors. The limits are the ones that Quack checks. */
export function createAudioEffectsSchema(): Record<string, unknown> {
  const number = ([minimum, maximum, fallback]: AudioEffectRange) => ({ type: 'number', minimum, maximum, ...(fallback === undefined ? {} : { default: fallback }) })
  const step = (type: string, description: string, properties: Record<string, unknown>, required: string[]) => ({
    type: 'object',
    title: type,
    description,
    properties: { type: { const: type, description }, ...properties },
    required: ['type', ...required],
    additionalProperties: false,
  })
  const steps = [
    ...Object.entries(AUDIO_EFFECT_STEP_RANGES).map(([type, ranges]) => step(
      type,
      STEP_HINTS[type],
      {
        ...Object.fromEntries(Object.entries(ranges).map(([field, range]) => [field, field === 'order' ? { enum: [2, 4], default: 2 } : number(range)])),
        ...(type === 'noise' ? { color: { enum: AUDIO_NOISE_COLORS, default: 'white' } } : {}),
      },
      Object.entries(ranges).filter(([, range]) => range[2] === undefined).map(([field]) => field),
    )),
    step('ffmpeg', 'Any ffmpeg audio filter with one input and one output.', { filter: { type: 'string', minLength: 1 } }, ['filter']),
    step('custom', 'Your own JavaScript or TypeScript module, which exports a function as default.', {
      processor: { type: 'string', minLength: 1, description: 'Module path relative to this file.' },
      options: { type: 'object', description: 'Values for the function.' },
    }, ['processor']),
    step('command', 'Any program that reads the WAV file {input} and writes the WAV file {output}.', {
      binary: { type: 'string', minLength: 1 },
      args: { type: 'array', items: { type: ['string', 'number'] } },
      timeoutMs: { type: 'number', minimum: 1, maximum: 86_400_000, default: 120_000 },
    }, ['binary', 'args']),
  ]
  return {
    $schema: 'http://json-schema.org/draft-07/schema#',
    title: 'Audio effects',
    type: 'object',
    additionalProperties: false,
    required: ['source', 'output', 'files'],
    properties: {
      source: { type: 'string', description: 'Folder of the raw recordings. They are only read.' },
      output: { type: 'string', description: 'Asset folder for the results.' },
      format: { enum: AUDIO_EFFECT_FORMATS, description: 'Format of the results. Defaults to the format of the recording.' },
      effects: {
        type: 'object',
        description: 'Effects of this game. One with a built-in name replaces that effect.',
        additionalProperties: {
          type: 'object',
          additionalProperties: false,
          required: ['steps'],
          properties: {
            steps: { type: 'array', items: { anyOf: steps }, description: 'Steps in order.' },
            levelDb: { ...number(AUDIO_EFFECT_GAIN_RANGE), default: 0, description: 'Loudness relative to the recording.' },
          },
        },
      },
      files: {
        type: 'object',
        description: 'Effect for each file pattern inside "source". The first match wins.',
        additionalProperties: { type: 'string', examples: Object.keys(AUDIO_EFFECT_PRESETS) },
      },
    },
  }
}
