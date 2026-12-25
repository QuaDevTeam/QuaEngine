import type { AudioSharedStep } from '@quajs/audio-effects'
import { spawnSync } from 'node:child_process'
import { createAudioLiveEffectState, normalizeAudioLiveEffect } from '@quajs/audio-effects'
import { createAudioEffectChain } from '@quajs/audio-effects/processor'
import { describe, expect, it } from 'vitest'
import { pcmFormat, runFfmpeg, toBytes, toSamples } from '../src/audio/pcm'

const RATE = 48_000
const FFT = 4096
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0

/** Noise with the slope and the syllables of speech, at about -20 LUFS. */
function speech(seconds: number): Float32Array {
  let state = 1
  let low = 0
  return Float32Array.from({ length: seconds * RATE }, (_, n) => {
    state = Math.imul(state, 48_271) >>> 0
    const white = state / 2 ** 31 - 1
    low += (white - low) * 0.12
    return 0.45 * (low + 0.05 * white) * Math.max(0, Math.sin(2 * Math.PI * 3 * n / RATE)) ** 0.5
  })
}

/** Power in the octaves from 125 Hz to 8 kHz, in dB. */
function octaves(samples: Float32Array): number[] {
  const power = new Float64Array(FFT / 2)
  for (let at = RATE / 2; at + FFT <= samples.length; at += FFT) {
    const re = Float64Array.from({ length: FFT }, (_, n) => samples[at + n] * (0.5 - 0.5 * Math.cos(2 * Math.PI * n / FFT)))
    const im = new Float64Array(FFT)
    transform(re, im)
    power.forEach((_, bin) => power[bin] += re[bin] ** 2 + im[bin] ** 2)
  }
  return [125, 250, 500, 1000, 2000, 4000, 8000].map((center) => {
    const [from, to] = [center / Math.SQRT2, center * Math.SQRT2].map(frequency => Math.round(frequency * FFT / RATE))
    return 10 * Math.log10(power.subarray(from, to).reduce((sum, value) => sum + value, 1e-12))
  })
}

function transform(re: Float64Array, im: Float64Array): void {
  const size = re.length
  for (let n = 1, reversed = 0; n < size; n++) {
    let bit = size >> 1
    for (; reversed & bit; bit >>= 1)
      reversed ^= bit
    reversed ^= bit
    if (n < reversed)
      [re[n], re[reversed]] = [re[reversed], re[n]]
  }
  for (let length = 2; length <= size; length *= 2) {
    for (let start = 0; start < size; start += length) {
      for (let k = 0; k < length / 2; k++) {
        const angle = -2 * Math.PI * k / length
        const [a, b] = [start + k, start + k + length / 2]
        const x = re[b] * Math.cos(angle) - im[b] * Math.sin(angle)
        const y = re[b] * Math.sin(angle) + im[b] * Math.cos(angle)
        re[b] = re[a] - x
        im[b] = im[a] - y
        re[a] += x
        im[a] += y
      }
    }
  }
}

function render(step: AudioSharedStep, input: Float32Array): Float32Array {
  const output = input.slice()
  const chain = createAudioEffectChain(createAudioLiveEffectState('test', normalizeAudioLiveEffect('test', { steps: [step] })), { sampleRate: RATE, channels: 1 })
  chain.process([output])
  chain.dispose()
  return output
}

async function renderWithFfmpeg(filter: string, input: Float32Array): Promise<Float32Array> {
  const pcm = pcmFormat(1)
  return toSamples(await runFfmpeg('ffmpeg', [...pcm, '-i', 'pipe:0', '-filter_complex', `[0:a]${filter}[out]`, '-map', '[out]', ...pcm, 'pipe:1'], toBytes(input), 'test'))
}

const noise = (color: string, amplitudeDb: number) => `anull[voice];anoisesrc=r=${RATE}:a=${10 ** (amplitudeDb / 20)}:c=${color}:s=1[noise];[voice][noise]amix=inputs=2:duration=first:normalize=0`

/**
 * The same step in ffmpeg. `drive` has no oversampling there, because that lowers quiet
 * sounds by 6 dB. Its crusher does not hold samples in this mode, so only the bits compare.
 */
const cases: [AudioSharedStep, string][] = [
  [{ type: 'highpass', frequency: 300, order: 4 }, 'highpass=f=300:t=q:w=0.5412,highpass=f=300:t=q:w=1.3066'],
  [{ type: 'lowpass', frequency: 3400 }, 'lowpass=f=3400:t=q:w=0.7071'],
  [{ type: 'bandpass', frequency: 1000, q: 0.7 }, 'bandpass=f=1000:t=q:w=0.7'],
  [{ type: 'notch', frequency: 1000, q: 0.7 }, 'bandreject=f=1000:t=q:w=0.7'],
  [{ type: 'peaking', frequency: 1700, gainDb: 9, q: 0.8 }, 'equalizer=f=1700:t=q:w=0.8:g=9'],
  [{ type: 'lowshelf', frequency: 300, gainDb: -12 }, 'lowshelf=f=300:t=q:w=0.7071:g=-12'],
  [{ type: 'highshelf', frequency: 1800, gainDb: 8 }, 'highshelf=f=1800:t=q:w=0.7071:g=8'],
  [{ type: 'compress', thresholdDb: -30, ratio: 6 }, 'acompressor=threshold=-30dB:ratio=6:attack=8:release=120'],
  [{ type: 'drive', gainDb: 14 }, 'volume=14dB,asoftclip=type=tanh,volume=-14dB'],
  [{ type: 'crush', bits: 4 }, 'acrusher=bits=4:samples=1:mix=0'],
  [{ type: 'wow', rateHz: 2, depth: 0.6 }, 'vibrato=f=2:d=0.6'],
  [{ type: 'echo', delayMs: 180, levelDb: -8, repeats: 2 }, `aecho=1:1:180|360:${10 ** (-8 / 20)}|${10 ** (-16 / 20)}`],
  [{ type: 'noise', levelDb: -10, color: 'white' }, noise('white', -30 + 4.8)],
  [{ type: 'noise', levelDb: -10, color: 'pink' }, noise('pink', -30 + 14.3)],
  [{ type: 'noise', levelDb: -10, color: 'brown' }, noise('brown', -30 + 14)],
]

describe.skipIf(!hasFfmpeg)('shared steps', () => {
  const input = speech(6)

  it.each(cases)('are within 2 dB of ffmpeg in every octave: %o', async (step, filter) => {
    const ours = octaves(render(step, input))
    const reference = octaves(await renderWithFfmpeg(filter, input))
    const differences = ours.map((level, band) => Math.round((level - reference[band]) * 100) / 100)
    expect(Math.max(...differences.map(Math.abs)), `${differences} dB`).toBeLessThanOrEqual(2)
  })
})
