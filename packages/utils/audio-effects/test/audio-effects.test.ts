import type { AudioLiveEffect } from '../src'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { crateRoot, hashCrate } from '../scripts/crate-hash.mjs'
import {
  AUDIO_EFFECT_PRESETS,
  AUDIO_LIVE_EFFECT_PRESETS,
  AUDIO_NOISE_COLORS,
  AUDIO_SHARED_STEP_RANGES,
  createAudioEffectsSchema,
  createAudioLiveEffectState,
  normalizeAudioEffect,
  normalizeAudioLiveEffect,
  packAudioLiveEffects,
  parseAudioLiveEffectPath,
  resolveAudioLiveEffect,
} from '../src'
import { createAudioEffectChain } from '../src/processor'
import { AUDIO_EFFECTS_CRATE_HASH } from '../src/wasm-binary.generated'

const weakSignal: AudioLiveEffect = {
  params: { signal: { default: 1, min: 0, max: 1 } },
  steps: [
    { type: 'highpass', frequency: { param: 'signal', from: 900, to: 260 } },
    { type: 'lowpass', frequency: { param: 'signal', from: 1500, to: 3400 } },
    { type: 'drive', gainDb: { param: 'signal', from: 14, to: 3 } },
    { type: 'noise', levelDb: { param: 'signal', from: -12, to: -38 }, color: 'pink' },
    { type: 'dropout', amount: { param: 'signal', from: 0.6, to: 0 }, lengthMs: 60 },
  ],
}

function state(effect: AudioLiveEffect, params?: Record<string, number>) {
  return createAudioLiveEffectState('test', normalizeAudioLiveEffect('test', effect), params)
}

describe('effect definitions', () => {
  it('fills in defaults and refuses mistakes', () => {
    expect(normalizeAudioLiveEffect('door', { steps: [{ type: 'lowpass', frequency: 800 }, { type: 'noise', levelDb: -30 }] })).toEqual({
      params: {},
      inputDb: 0,
      levelDb: 0,
      steps: [{ type: 'lowpass', frequency: 800, order: 2 }, { type: 'noise', levelDb: -30, color: 'white' }],
    })
    const refuse = (effect: unknown, message: string | RegExp) => expect(() => normalizeAudioLiveEffect('test', effect)).toThrow(message)
    refuse({ steps: [] }, '1 to 16 steps')
    refuse({ steps: [{ type: 'pitch', semitones: 2 }] }, '"pitch" cannot run while the game plays')
    refuse({ steps: [{ type: 'lowpass', frequency: 5 }] }, 'step 1 (lowpass) needs frequency between 10 and 20000')
    refuse({ steps: [{ type: 'lowpass', frequency: 500, order: 3 }] }, '2 or 4')
    refuse({ steps: [{ type: 'lowpass', frequency: { param: 'signal', from: 100, to: 200 } }] }, 'unknown parameter "signal"')
    refuse({ params: { d: {} }, steps: [{ type: 'echo', delayMs: { param: 'd', from: 1, to: 2 }, levelDb: -6 }] }, 'delayMs cannot follow a parameter')
    refuse({ params: { s: {} }, steps: [{ type: 'drive', gainDb: { param: 's', from: 0, to: 99 } }] }, 'between 0 and 40')
    refuse({ params: { amount: {} }, steps: [{ type: 'drive', gainDb: 1 }] }, 'exists in every effect')
    refuse({ params: { s: { min: 1, max: 1 } }, steps: [{ type: 'drive', gainDb: 1 }] }, 'min < max')
    refuse({ steps: [{ type: 'drive', gainDb: 1, tone: 2 }] }, 'unknown field "tone"')
    expect(() => normalizeAudioLiveEffect('a.b', weakSignal)).toThrow('a name has')
  })

  it('finds effects of the game before the presets', () => {
    const phone: AudioLiveEffect = { steps: [{ type: 'drive', gainDb: 3 }] }
    expect(resolveAudioLiveEffect('phone', { phone }).steps).toHaveLength(1)
    expect(resolveAudioLiveEffect('phone').steps).toHaveLength(AUDIO_EFFECT_PRESETS.phone.steps.length)
    expect(() => resolveAudioLiveEffect('fone')).toThrow('Unknown live audio effect "fone". Available: phone, radio')
    expect(() => resolveAudioLiveEffect('constructor')).toThrow('Unknown')
  })

  it('keeps, limits and checks parameter values', () => {
    const effect = normalizeAudioLiveEffect('test', weakSignal)
    const first = createAudioLiveEffectState('test', effect, { signal: 7 })
    expect(first).toMatchObject({ params: { signal: 1, amount: 1 }, ranges: { signal: [0, 1] } })
    const second = createAudioLiveEffectState('test', effect, { signal: 0.2 }, { previous: first, durationMs: 500 })
    const third = createAudioLiveEffectState('test', effect, { amount: 0.5 }, { previous: second })
    expect(third.params).toEqual({ signal: 0.2, amount: 0.5 })
    expect(second.durationMs).toBe(500)
    expect(third).not.toHaveProperty('durationMs')
    expect(() => createAudioLiveEffectState('test', effect, { strength: 1 })).toThrow('has no parameter "strength". Available: signal, amount.')
    expect(() => createAudioLiveEffectState('test', effect, { signal: Number.NaN })).toThrow('must be a number')
    expect(parseAudioLiveEffectPath('effects.weak-signal.signal')).toEqual({ name: 'weak-signal', param: 'signal' })
    expect(parseAudioLiveEffectPath('eq[0].gainDb')).toBeUndefined()
  })

  it('offers dropout in files as well', () => {
    expect(normalizeAudioEffect('test', { steps: [{ type: 'dropout', amount: 0.3 }] }).steps).toEqual([{ type: 'dropout', amount: 0.3, lengthMs: 60 }])
    expect(JSON.stringify(createAudioEffectsSchema())).toContain('"title":"dropout"')
  })
})

describe('processor', () => {
  it('is built from the current crate, with the same step table', () => {
    expect(AUDIO_EFFECTS_CRATE_HASH, 'Run `pnpm --filter @quajs/audio-effects build:wasm`.').toBe(hashCrate())
    const table = Object.entries(AUDIO_SHARED_STEP_RANGES).map(([step, ranges]) => {
      const fields = Object.entries(ranges).map(([field, [min, max]]) => `${field} ${min} ${max}${['order', 'delayMs', 'repeats'].includes(field) ? ' fixed' : ''}`)
      return `${step}: ${[...fields, ...(step === 'noise' ? [`color 0 ${AUDIO_NOISE_COLORS.length - 1} fixed`] : [])].join(', ')}\n`
    }).join('')
    expect(table).toBe(readFileSync(join(crateRoot, 'tests/fixtures/steps.txt'), 'utf8'))
  })

  it('renders the reference samples of the crate', () => {
    const effect: AudioLiveEffect = {
      ...weakSignal,
      inputDb: 3,
      levelDb: -2,
      steps: [
        ...weakSignal.steps,
        { type: 'bandpass', frequency: 1200, q: 0.3 },
        { type: 'notch', frequency: 2000, q: 4 },
        { type: 'peaking', frequency: 900, gainDb: 4, q: 1 },
        { type: 'lowshelf', frequency: 200, gainDb: 3, q: 0.7 },
        { type: 'highshelf', frequency: 3000, gainDb: -4, q: 0.7 },
        { type: 'compress', thresholdDb: -24, ratio: 3, attackMs: 8, releaseMs: 120 },
        { type: 'crush', bits: 10, sampleRate: 16_000 },
        { type: 'wow', rateHz: 3, depth: 0.4 },
        { type: 'echo', delayMs: 20, levelDb: -9, repeats: 2 },
      ],
    }
    const chain = createAudioEffectChain(state(effect, { signal: 0.8 }), { sampleRate: 48_000, channels: 1, seed: 7, join: true })
    const samples = Float32Array.from({ length: 3840 }, (_, n) => ((n % 110) / 110 - 0.5) * 0.5)
    chain.process([samples.subarray(0, 1920)])
    chain.setParam('signal', 0.1, 0.03)
    chain.setParam('amount', 0.9)
    chain.process([samples.subarray(1920)])
    const bytes = readFileSync(join(crateRoot, 'tests/fixtures/reference.f32'))
    const expected = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
    expect(expected).toHaveLength(samples.length)
    expect(Math.max(...samples.map((sample, n) => Math.abs(sample - expected[n])))).toBeLessThan(1e-4)
  })

  it('runs several chains, also after its memory has grown', () => {
    const echo = (delayMs: number) => createAudioEffectChain(state({ steps: [{ type: 'echo', delayMs, levelDb: -6, repeats: 8 }] }), { sampleRate: 48_000, channels: 2 })
    const first = echo(1)
    const one = [new Float32Array(300), new Float32Array(300)]
    one[1][0] = 1
    first.process(one)
    const second = echo(5000)
    const two = [new Float32Array(300), new Float32Array(300)]
    two[1][0] = 1
    first.reset()
    first.process(two)
    expect(two).toEqual(one)
    expect(two[0].every(sample => sample === 0)).toBe(true)
    expect(two[1][48]).toBeCloseTo(0.501, 2)
    second.dispose()
    second.process(two)
    expect(second.hasLeft).toBe(true)
  })

  it('accepts every preset and refuses a broken state', () => {
    for (const name of Object.keys(AUDIO_LIVE_EFFECT_PRESETS)) {
      const effect = createAudioLiveEffectState(name, resolveAudioLiveEffect(name))
      createAudioEffectChain(effect, { sampleRate: 44_100, channels: 1 }).dispose()
      expect(() => createAudioEffectChain({ ...effect, params: { amount: 2 } }, { sampleRate: 44_100, channels: 1 })).toThrow('is invalid')
    }
  })
})

describe('effects for a host that links the crate', () => {
  it('are packed into the numbers that `TrackEffect::from_packed` reads', () => {
    const muffled = createAudioLiveEffectState('muffled', normalizeAudioLiveEffect('muffled', {
      levelDb: 3,
      params: { distance: { default: 2, min: 0, max: 8 } },
      steps: [
        { type: 'lowpass', frequency: { param: 'distance', from: 8000, to: 500 }, order: 4 },
        { type: 'noise', levelDb: -40, color: 'brown' },
      ],
    }), { amount: 0.5 })
    // The test of the crate reads the same numbers.
    expect(packAudioLiveEffects('voice-1', [{ ...muffled, durationMs: 250 }])).toEqual([
      ...[1908180471, 1, 2367110464, 0.25],
      ...[0, 3, 0.5, 1, 0, 8, 2],
      ...[2, 1, 0, 8000, 500, -1, 4, 4, 12, -1, -40, -40, -1, 2, 2],
    ])
    expect(packAudioLiveEffects('voice-1', [])).toEqual([1908180471, 0])
  })
})
