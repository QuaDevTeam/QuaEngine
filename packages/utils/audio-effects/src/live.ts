import type { AudioEffectPresetId } from './file-effects'
import type { AudioSharedStep } from './steps'
import { AUDIO_EFFECT_PRESETS } from './file-effects'
import { AUDIO_EFFECT_GAIN_RANGE, AUDIO_SHARED_STEP_RANGES, has, inRange, isRecord, readStepFields } from './steps'

/** A field that follows a parameter: `from` at its lowest value, `to` at its highest. */
export interface AudioLiveParamRef {
  param: string
  from: number
  to: number
}

export type AudioLiveValue = number | AudioLiveParamRef

/** These fields shape the memory of a step and stay fixed while it plays. */
type FixedField = 'type' | 'order' | 'color' | 'delayMs' | 'repeats'
const FIXED_FIELDS: readonly string[] = ['order', 'delayMs', 'repeats']

type LiveStep<Step> = Step extends AudioSharedStep
  ? { [Field in keyof Step]: Field extends FixedField ? Step[Field] : AudioLiveValue }
  : never

/** A shared step whose moving values can follow parameters of the effect. */
export type AudioLiveStep = LiveStep<AudioSharedStep>

export interface AudioLiveParam {
  /** Defaults to 0. */
  min?: number
  /** Defaults to 1. */
  max?: number
  /** Value of a track that does not set the parameter. Defaults to `min`. */
  default?: number
}

/** An effect that runs while the game plays. */
export interface AudioLiveEffect {
  /** Named values that a script can change while the effect is heard. */
  params?: Readonly<Record<string, AudioLiveParam>>
  steps: readonly AudioLiveStep[]
  /**
   * The steps expect a voice at -20 LUFS. This gain is added before them and taken off
   * after them, for recordings that are louder (negative) or quieter (positive).
   */
  inputDb?: number
  /** Gain after the steps. */
  levelDb?: number
}

export type AudioLiveEffectName = AudioEffectPresetId | (string & {})

/** An effect on a track, complete enough to be played and saved without its definition. */
export interface AudioLiveEffectState {
  name: string
  steps: readonly AudioLiveStep[]
  /** Lowest and highest value of each parameter of the definition. */
  ranges: Readonly<Record<string, readonly [min: number, max: number]>>
  /** Current value of each parameter, and of `amount`: 0 is clean, 1 is treated. */
  params: Readonly<Record<string, number>>
  inputDb: number
  levelDb: number
  /** How long a playing track takes to reach `params`. */
  durationMs?: number
}

/** Every effect has this parameter. */
export const AUDIO_LIVE_AMOUNT_PARAM = 'amount'
export const AUDIO_LIVE_MAX_STEPS = 16
export const AUDIO_LIVE_MAX_PARAMS = 8
export const AUDIO_LIVE_MAX_EFFECTS = 4
export const AUDIO_LIVE_MAX_DURATION_MS = 600_000

const EFFECT_NAME = /^[\w-]{1,64}$/
const PARAM_NAME = /^[a-z]\w{0,31}$/i
const PARAM_LIMIT = 1_000_000
const AUTOMATION_PATH = /^effects\.([\w-]+)\.(\w+)$/

/**
 * The presets of `quack audio process`. Quack measures each file and restores its loudness;
 * a live chain cannot, so `levelDb` holds the mean correction for spoken lines.
 */
export const AUDIO_LIVE_EFFECT_PRESETS: Readonly<Record<AudioEffectPresetId, AudioLiveEffect>> = {
  'phone': livePreset('phone', 10.5),
  'radio': livePreset('radio', 9),
  'walkie-talkie': livePreset('walkie-talkie', 16.5),
  'tape': livePreset('tape', 0.5),
  'behind-door': livePreset('behind-door', -6.5),
  'loudspeaker': livePreset('loudspeaker', 3.5),
}

function livePreset(id: AudioEffectPresetId, levelDb: number): AudioLiveEffect {
  return { steps: AUDIO_EFFECT_PRESETS[id].steps as readonly AudioLiveStep[], levelDb }
}

/** Check a definition and fill in every default. */
export function normalizeAudioLiveEffect(name: string, value: unknown): Required<AudioLiveEffect> {
  const fail = (message: string): never => {
    throw new Error(`Live audio effect "${name}": ${message}`)
  }
  if (!EFFECT_NAME.test(name))
    fail('a name has up to 64 letters, digits, "-" and "_".')
  if (!isRecord(value) || !Array.isArray(value.steps))
    return fail('expected a "steps" list.')
  const { steps, params = {}, inputDb = 0, levelDb = 0, ...rest } = value
  if (Object.keys(rest).length)
    fail(`unknown field "${Object.keys(rest)[0]}".`)
  for (const [field, gain] of [['inputDb', inputDb], ['levelDb', levelDb]] as const) {
    if (!inRange(gain, AUDIO_EFFECT_GAIN_RANGE))
      fail(`${field} must be between ${AUDIO_EFFECT_GAIN_RANGE[0]} and ${AUDIO_EFFECT_GAIN_RANGE[1]}.`)
  }
  if (!steps.length || steps.length > AUDIO_LIVE_MAX_STEPS)
    fail(`needs 1 to ${AUDIO_LIVE_MAX_STEPS} steps.`)
  if (!isRecord(params) || Object.keys(params).length > AUDIO_LIVE_MAX_PARAMS)
    return fail(`"params" must map up to ${AUDIO_LIVE_MAX_PARAMS} names to ranges.`)

  const normalizedParams: Record<string, Required<AudioLiveParam>> = {}
  for (const [key, param] of Object.entries(params)) {
    if (!PARAM_NAME.test(key) || key === AUDIO_LIVE_AMOUNT_PARAM)
      fail(key === AUDIO_LIVE_AMOUNT_PARAM ? '"amount" exists in every effect and cannot be declared.' : `"${key}" is not a parameter name.`)
    if (!isRecord(param))
      return fail(`parameter "${key}" must be a mapping.`)
    const { min = 0, max = 1, default: initial = min, ...unknown } = param
    if (Object.keys(unknown).length)
      fail(`parameter "${key}" has unknown field "${Object.keys(unknown)[0]}".`)
    if (!inRange(min, [-PARAM_LIMIT, PARAM_LIMIT]) || !inRange(max, [-PARAM_LIMIT, PARAM_LIMIT]) || min >= max || !inRange(initial, [min, max]))
      return fail(`parameter "${key}" needs min < max, and a default between them.`)
    normalizedParams[key] = { min, max, default: initial }
  }

  return {
    params: normalizedParams,
    inputDb: inputDb as number,
    levelDb: levelDb as number,
    steps: steps.map((step: unknown, index) => {
      const at = `step ${index + 1}`
      if (!isRecord(step) || typeof step.type !== 'string')
        return fail(`${at} needs a "type".`)
      const { type, ...fields } = step
      if (!has(AUDIO_SHARED_STEP_RANGES, type))
        fail(`${at}: "${type}" cannot run while the game plays. Use ${Object.keys(AUDIO_SHARED_STEP_RANGES).join(', ')}.`)
      return readStepFields(
        type as AudioSharedStep['type'],
        fields,
        message => fail(`${at} ${message}`),
        (key, field, range) => {
          if (!isRecord(field))
            return inRange(field, range) ? field : undefined
          if (FIXED_FIELDS.includes(key))
            fail(`${at} (${type}): ${key} cannot follow a parameter.`)
          if (typeof field.param !== 'string' || !has(normalizedParams, field.param))
            fail(`${at} (${type}): ${key} follows the unknown parameter "${String(field.param)}".`)
          const { param, from, to, ...unknown } = field
          if (Object.keys(unknown).length)
            fail(`${at} (${type}): ${key} has unknown field "${Object.keys(unknown)[0]}".`)
          return inRange(from, range) && inRange(to, range) ? { param, from, to } : undefined
        },
      ) as unknown as AudioLiveStep
    }),
  }
}

/** Check all effects of a game once, so that a typo fails at startup and not in the middle of a scene. */
export function normalizeAudioLiveEffects(effects: Readonly<Record<string, AudioLiveEffect>> = {}): Record<string, Required<AudioLiveEffect>> {
  return Object.fromEntries(Object.entries(effects).map(([name, effect]) => [name, normalizeAudioLiveEffect(name, effect)]))
}

export function resolveAudioLiveEffect(name: string, effects: Readonly<Record<string, AudioLiveEffect>> = {}): Required<AudioLiveEffect> {
  const effect = has(effects, name)
    ? effects[name]
    : has(AUDIO_LIVE_EFFECT_PRESETS, name) ? AUDIO_LIVE_EFFECT_PRESETS[name as AudioEffectPresetId] : undefined
  if (!effect)
    throw new Error(`Unknown live audio effect "${name}". Available: ${[...new Set([...Object.keys(effects), ...Object.keys(AUDIO_LIVE_EFFECT_PRESETS)])].join(', ')}.`)
  return normalizeAudioLiveEffect(name, effect)
}

/**
 * State of an effect on a track. Values outside the range of a parameter are limited to it,
 * because they often come from a value of the game. Parameters that are left out keep the
 * value of `previous`, or start at their default.
 */
export function createAudioLiveEffectState(
  name: string,
  effect: Required<AudioLiveEffect>,
  params: Readonly<Record<string, number>> = {},
  options: { durationMs?: number, previous?: AudioLiveEffectState } = {},
): AudioLiveEffectState {
  const ranges = Object.fromEntries(Object.entries(effect.params).map(([key, param]) => [key, [param.min!, param.max!] as const]))
  const unknown = Object.keys(params).find(key => key !== AUDIO_LIVE_AMOUNT_PARAM && !has(ranges, key))
  if (unknown)
    throw new Error(`Live audio effect "${name}" has no parameter "${unknown}". Available: ${[...Object.keys(ranges), AUDIO_LIVE_AMOUNT_PARAM].join(', ')}.`)
  const { durationMs, previous } = options
  if (durationMs !== undefined && !inRange(durationMs, [0, AUDIO_LIVE_MAX_DURATION_MS]))
    throw new Error(`Live audio effect "${name}": durationMs must be between 0 and ${AUDIO_LIVE_MAX_DURATION_MS}.`)
  const read = (key: string, [min, max]: readonly [number, number], fallback: number) => {
    const value = params[key] ?? previous?.params[key] ?? fallback
    if (typeof value !== 'number' || !Number.isFinite(value))
      throw new Error(`Live audio effect "${name}": ${key} must be a number.`)
    return Math.min(max, Math.max(min, value))
  }
  return {
    name,
    steps: effect.steps,
    ranges,
    params: {
      ...Object.fromEntries(Object.entries(ranges).map(([key, range]) => [key, read(key, range, effect.params[key].default!)])),
      [AUDIO_LIVE_AMOUNT_PARAM]: read(AUDIO_LIVE_AMOUNT_PARAM, [0, 1], 1),
    },
    inputDb: effect.inputDb,
    levelDb: effect.levelDb,
    ...(durationMs === undefined ? {} : { durationMs }),
  }
}

/** Effect and parameter behind an automation path such as `effects.weak-signal.signal`. */
export function parseAudioLiveEffectPath(path: string): { name: string, param: string } | undefined {
  const match = AUTOMATION_PATH.exec(path)
  return match ? { name: match[1], param: match[2] } : undefined
}
