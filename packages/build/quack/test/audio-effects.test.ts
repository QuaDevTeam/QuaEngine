import type { AudioEffect, AudioProcessor } from '@quajs/audio-effects'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AUDIO_EFFECT_PRESETS, createAudioEffectsSchema, normalizeAudioEffect } from '@quajs/audio-effects'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defineAudioProcessor, processAudioEffects, processAudioFile } from '../src'
import { measureLoudness } from '../src/audio/loudness'
import { resolveAudioEffect } from '../src/audio/process'

const RATE = 48_000
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0

/** Tones across the voice range with pauses, so that compression and gating have work to do. */
function voice(seconds: number, gain = 0.1): Float32Array {
  return Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => {
    const t = i / RATE
    const syllable = Math.max(0, Math.sin(2 * Math.PI * 3 * t)) ** 0.5
    return gain * syllable * [120, 400, 1000, 2500, 7000].reduce((sum, f) => sum + Math.sin(2 * Math.PI * f * t) / 5, 0)
  })
}

function wav(samples: Float32Array): Buffer {
  const bytes = Buffer.alloc(44 + samples.length * 2)
  bytes.write('RIFF', 0)
  bytes.writeUInt32LE(36 + samples.length * 2, 4)
  bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(RATE, 24)
  bytes.writeUInt32LE(RATE * 2, 28)
  bytes.writeUInt16LE(2, 32)
  bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36)
  bytes.writeUInt32LE(samples.length * 2, 40)
  samples.forEach((sample, i) => bytes.writeInt16LE(Math.round(sample * 32767), 44 + i * 2))
  return bytes
}

function decode(path: string): Float32Array {
  const bytes = execFileSync('ffmpeg', ['-v', 'error', '-i', path, '-f', 'f32le', '-ar', String(RATE), '-ac', '1', 'pipe:1'], { maxBuffer: 1 << 28 })
  return new Float32Array(Uint8Array.from(bytes).buffer)
}

function toneDb(samples: Float32Array, frequency: number): number {
  let re = 0
  let im = 0
  samples.forEach((sample, i) => {
    re += sample * Math.cos(2 * Math.PI * frequency * i / RATE)
    im += sample * Math.sin(2 * Math.PI * frequency * i / RATE)
  })
  return 20 * Math.log10(Math.hypot(re, im) / samples.length + 1e-12)
}

describe('audio effect definitions', () => {
  it('accepts every preset and lets a game replace one', () => {
    for (const [name, effect] of Object.entries(AUDIO_EFFECT_PRESETS))
      expect(normalizeAudioEffect(name, effect).steps).toHaveLength(effect.steps.length)
    const phone: AudioEffect = { steps: [{ type: 'lowpass', frequency: 2000 }] }
    expect(resolveAudioEffect('phone', { phone }).steps).toEqual([{ type: 'lowpass', frequency: 2000, order: 2 }])
    expect(() => resolveAudioEffect('toString')).toThrow('Unknown audio effect "toString"')
  })

  it('rejects mistakes with the position of the step', () => {
    const check = (step: unknown) => () => normalizeAudioEffect('line', { steps: [{ type: 'drive', gainDb: 3 }, step] })
    expect(check({ type: 'reverb' })).toThrow('step 2 has unknown type "reverb"')
    expect(check({ type: 'lowpass', freqency: 900 })).toThrow('step 2 (lowpass) has unknown field "freqency"')
    expect(check({ type: 'lowpass' })).toThrow('needs frequency between')
    expect(check({ type: 'lowpass', frequency: 900, order: 3 })).toThrow('needs order 2 or 4')
    expect(check({ type: 'noise', levelDb: -40, color: 'blue' })).toThrow('color must be')
    expect(check({ type: 'ffmpeg' })).toThrow('needs only a "filter"')
    expect(check({ type: 'custom' })).toThrow('needs a "processor"')
    expect(check({ type: 'custom', processor: './a.mjs', rate: 2 })).toThrow('unknown field "rate". Put the values for the processor in "options"')
    expect(check({ type: 'command', binary: 'sox', args: ['{input}'] })).toThrow('needs "args" with {input} and {output}')
    expect(() => normalizeAudioEffect('line', { steps: [], level: 2 })).toThrow('unknown field "level"')
  })

  it('describes the same limits in the schema for editors', () => {
    const schema = createAudioEffectsSchema() as any
    const steps = schema.properties.effects.additionalProperties.properties.steps.items.anyOf as any[]
    for (const step of steps) {
      const { type, ...fields } = step.properties
      const valid: Record<string, unknown> = { type: type.const }
      for (const name of step.required.slice(1))
        valid[name] = name === 'args' ? ['{input}', '{output}'] : fields[name].minimum ?? 'x'
      expect(normalizeAudioEffect('line', { steps: [valid] }).steps[0].type).toBe(type.const)
      for (const name of step.required.slice(1))
        expect(() => normalizeAudioEffect('line', { steps: [{ ...valid, [name]: undefined }] }), `${type.const}.${name}`).toThrow()
      for (const [name, field] of Object.entries<any>(fields)) {
        if (field.maximum !== undefined)
          expect(() => normalizeAudioEffect('line', { steps: [{ ...valid, [name]: field.maximum + 1 }] }), `${type.const}.${name}`).toThrow()
      }
    }
    expect(steps).toHaveLength(18)
  })

  it('measures loudness like BS.1770, also for clips below one block', () => {
    const sine = (seconds: number) => Float32Array.from({ length: seconds * RATE }, (_, i) => Math.sin(2 * Math.PI * 997 * i / RATE))
    expect(measureLoudness(sine(2), 1)).toBeCloseTo(-3.01, 1)
    expect(measureLoudness(sine(0.2), 1)).toBeCloseTo(-3.01, 1)
    expect(measureLoudness(new Float32Array(RATE), 1)).toBe(Number.NEGATIVE_INFINITY)
  })
})

describe.skipIf(!hasFfmpeg)('audio effect rendering', () => {
  let root: string
  const config = (text: string) => writeFile(join(root, 'audio.effects.yaml'), text)
  const run = (force = false) => processAudioEffects({ config: join(root, 'audio.effects.yaml'), force })

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'quack-audio-effects-'))
    await mkdir(join(root, 'raw/voice'), { recursive: true })
    await writeFile(join(root, 'raw/voice/one.wav'), wav(voice(2)))
    await writeFile(join(root, 'raw/voice/two.wav'), wav(voice(1, 0.4)))
  })
  afterEach(() => rm(root, { recursive: true, force: true }))

  it('renders every preset at the loudness of the raw file', async () => {
    const raw = decode(join(root, 'raw/voice/one.wav'))
    await Promise.all(Object.entries(AUDIO_EFFECT_PRESETS).map(async ([name, effect]) => {
      const output = join(root, `${name}.wav`)
      await processAudioFile(join(root, 'raw/voice/one.wav'), output, effect)
      expect(measureLoudness(decode(output), 1) - measureLoudness(raw, 1), name).toBeCloseTo(effect.levelDb ?? 0, 0)
    }))
    const phone = decode(join(root, 'phone.wav'))
    const relative = (samples: Float32Array, frequency: number) => toneDb(samples, frequency) - toneDb(samples, 1000)
    expect(relative(phone, 120)).toBeLessThan(relative(raw, 120) - 20)
    expect(relative(phone, 7000)).toBeLessThan(relative(raw, 7000) - 20)
    expect(phone.length).toBe(raw.length)
    expect(decode(join(root, 'loudspeaker.wav')).length).toBeGreaterThan(raw.length)
  })

  it('runs steps in order, keeps the voice in place and lets an echo end', async () => {
    const input = join(root, 'raw/voice/one.wav')
    const render = async (steps: AudioEffect['steps']) => {
      await processAudioFile(input, join(root, 'out.wav'), { steps })
      return decode(join(root, 'out.wav'))
    }
    const raw = decode(input)
    // Noise before a filter is filtered with the voice; noise after it is not.
    const noise = { type: 'noise', levelDb: -10 } as const
    const cut = { type: 'lowpass', frequency: 1000, order: 4 } as const
    expect(toneDb(await render([noise, cut]), 15_000)).toBeLessThan(toneDb(await render([cut, noise]), 15_000) - 20)

    const difference = (samples: Float32Array) => Math.max(...raw.map((sample, i) => Math.abs(sample - samples[i])))
    expect(difference(await render([{ type: 'drive', gainDb: 0 }]))).toBeLessThan(0.01)
    const steps = Array.from({ length: 20 }, () => ({ type: 'peaking', frequency: 1000, gainDb: 0 }) as const)
    expect(difference(await render(steps)), 'more steps than one chain holds').toBeLessThan(0.001)

    const echo = await render([{ type: 'ffmpeg', filter: 'anull' }, { type: 'echo', delayMs: 250, levelDb: -6, repeats: 2 }])
    expect(echo.length).toBe(raw.length + RATE / 2)
    expect(measureLoudness(echo.subarray(raw.length), 1)).toBeGreaterThan(-50)
  })

  it('processes the matching files once and again only when something changed', async () => {
    await config('source: raw\noutput: assets/audio\nformat: mp3\neffects:\n  line:\n    steps:\n      - { type: lowpass, frequency: 3000 }\nfiles:\n  voice/one.wav: line\n  voice/*.wav: phone\n')
    const raw = await readFile(join(root, 'raw/voice/one.wav'))
    expect(await run()).toEqual({ written: ['voice/one.mp3', 'voice/two.mp3'], unchanged: [], stale: [] })
    expect(await readFile(join(root, 'raw/voice/one.wav'))).toEqual(raw)
    const first = await readFile(join(root, 'assets/audio/voice/two.mp3'))
    expect(await run()).toMatchObject({ written: [], unchanged: ['voice/one.mp3', 'voice/two.mp3'] })

    await rm(join(root, 'assets/audio/voice/two.mp3'))
    expect((await run()).written).toEqual(['voice/two.mp3'])
    expect(await readFile(join(root, 'assets/audio/voice/two.mp3'))).toEqual(first)

    await writeFile(join(root, 'raw/voice/two.wav'), wav(voice(1.5)))
    expect((await run()).written).toEqual(['voice/two.mp3'])

    await config('source: raw\noutput: assets/audio\nformat: mp3\nfiles:\n  voice/one.wav: tape\n')
    expect(await run()).toEqual({ written: ['voice/one.mp3'], unchanged: [], stale: ['voice/two.mp3'] })
  })

  it('never replaces a raw file or a file of someone else', async () => {
    await config('source: raw\noutput: raw\nfiles:\n  voice/one.wav: phone\n')
    await expect(run()).rejects.toThrow('must be different folders')
    await expect(processAudioFile(join(root, 'raw/voice/one.wav'), join(root, 'raw/voice/../voice/one.wav'), AUDIO_EFFECT_PRESETS.phone)).rejects.toThrow('would replace the raw file')

    await config('source: raw\noutput: assets\nfiles:\n  voice/one.wav: phone\n')
    await mkdir(join(root, 'assets/voice'), { recursive: true })
    await writeFile(join(root, 'assets/voice/one.wav'), 'recorded elsewhere')
    await expect(run()).rejects.toThrow('not written by this command: voice/one.wav')
    expect(await readFile(join(root, 'assets/voice/one.wav'), 'utf8')).toBe('recorded elsewhere')
    expect((await run(true)).written).toEqual(['voice/one.wav'])
  })

  it('reports broken rules and filters and leaves no partial file', async () => {
    await config('source: raw\noutput: assets\nfiles:\n  voice/three.wav: phone\n')
    await expect(run()).rejects.toThrow('matches no file')
    await config('source: raw\noutput: assets\neffects:\n  odd:\n    steps:\n      - { type: ffmpeg, filter: nosuchfilter }\nfiles:\n  voice/one.wav: odd\n')
    await expect(run()).rejects.toThrow('ffmpeg failed on one.wav')
    await expect(stat(join(root, 'assets/voice/one.wav'))).rejects.toThrow('ENOENT')
    await expect(processAudioFile(join(root, 'raw/voice/one.wav'), join(root, 'one.wav'), { steps: [] }, { ffmpegBinary: 'no-such-ffmpeg' })).rejects.toThrow('need ffmpeg')
  })

  it('runs code of the game between built-in steps and renders again when it changes', async () => {
    await mkdir(join(root, 'fx'))
    await writeFile(join(root, 'fx/shape.mjs'), 'export const shape = (v, f, i, rate) => v * Math.sin(2 * Math.PI * f * i / rate)\n')
    await writeFile(join(root, 'fx/ring.ts'), `import { shape } from './shape.mjs'
interface Options { frequency: number }
export default async ({ channels, sampleRate, options, random, loadSound }: { channels: Float32Array[], sampleRate: number, options: Options, random: () => number, loadSound: (path: string) => Promise<Float32Array[]> }) => {
  const [bed] = await loadSound('fx/bed.wav')
  return channels.map(channel => channel.map((v, i) => shape(v, options.frequency, i, sampleRate) + bed[i % bed.length] * 0.01 * random()))
}
`)
    await writeFile(join(root, 'fx/bed.wav'), wav(voice(0.5)))
    const effect = (frequency: number) => config(`source: raw\noutput: assets\neffects:\n  robot:\n    steps:\n      - { type: highpass, frequency: 80 }\n      - { type: custom, processor: ./fx/ring.ts, options: { frequency: ${frequency} } }\n      - { type: lowpass, frequency: 5000 }\nfiles:\n  voice/one.wav: robot\n`)
    const output = join(root, 'assets/voice/one.wav')
    await effect(50)
    expect((await run()).written).toEqual(['voice/one.wav'])
    const first = await readFile(output)
    // Ring modulation moves the 1000 Hz tone to 950 and 1050 Hz.
    const samples = decode(output)
    expect(toneDb(samples, 950)).toBeGreaterThan(toneDb(samples, 1000) + 10)
    expect((await run()).unchanged).toEqual(['voice/one.wav'])

    await rm(output)
    await run()
    expect(await readFile(output)).toEqual(first)

    const changes = [
      () => effect(70),
      () => writeFile(join(root, 'fx/bed.wav'), wav(voice(0.7))),
      () => writeFile(join(root, 'fx/shape.mjs'), 'export const shape = v => v\n'),
    ]
    for (const change of changes) {
      await change()
      expect((await run()).written).toEqual(['voice/one.wav'])
      expect((await run()).unchanged).toEqual(['voice/one.wav'])
    }
    expect((await readdir(join(root, 'fx'))).sort()).toEqual(['bed.wav', 'ring.ts', 'shape.mjs'])
  })

  it('runs another program on the sound, in the folder of the configuration', async () => {
    await writeFile(join(root, 'reverse.mjs'), `import { readFileSync, writeFileSync } from 'node:fs'
const [input, output] = process.argv.slice(2)
const bytes = readFileSync(input)
const start = bytes.indexOf('data') + 8
const samples = Array.from({ length: (bytes.length - start) >> 2 }, (_, i) => bytes.readFloatLE(start + i * 4)).reverse()
samples.forEach((value, i) => bytes.writeFloatLE(value, start + i * 4))
writeFileSync(output, bytes)
`)
    await config(`source: raw\noutput: assets\neffects:\n  backwards:\n    steps:\n      - { type: command, binary: ${process.execPath}, args: [reverse.mjs, '{input}', '{output}'] }\nfiles:\n  voice/one.wav: backwards\n`)
    await run()
    const raw = decode(join(root, 'raw/voice/one.wav'))
    const reversed = decode(join(root, 'assets/voice/one.wav')).reverse()
    expect(reversed.length).toBe(raw.length)
    expect(Math.max(...raw.map((sample, i) => Math.abs(sample - reversed[i])))).toBeLessThan(0.01)

    await writeFile(join(root, 'reverse.mjs'), `${await readFile(join(root, 'reverse.mjs'), 'utf8')}// changed\n`)
    expect((await run()).written).toEqual(['voice/one.wav'])
  })

  it('accepts a function and may change the length and the channels', async () => {
    const wide = defineAudioProcessor<{ gapMs: number }>(({ channels: [mono], sampleRate, options }) => {
      const gap = new Float32Array(options.gapMs * sampleRate / 1000)
      return [Float32Array.of(...mono, ...gap), Float32Array.of(...gap, ...mono)]
    })
    const output = join(root, 'wide.wav')
    await processAudioFile(join(root, 'raw/voice/two.wav'), output, { steps: [{ type: 'custom', processor: wide, options: { gapMs: 250 } }] })
    const bytes = await readFile(output)
    expect(bytes.readUInt16LE(22)).toBe(2)
    expect(decode(output).length).toBe(1.25 * RATE)
  })

  it('names the processor and the file when code of the game fails', async () => {
    const process = (processor: AudioProcessor) => processAudioFile(join(root, 'raw/voice/one.wav'), join(root, 'out.wav'), { steps: [{ type: 'custom', processor }] })
    const broken = () => {
      throw new Error('no plate')
    }
    const invalid: AudioProcessor = ({ channels }) => {
      channels[0][10] = Number.NaN
    }
    await expect(process(broken)).rejects.toThrow('Audio processor broken failed on one.wav: no plate')
    await expect(process(invalid)).rejects.toThrow('not finite numbers')
    await expect(process(({ channels }) => [channels[0], new Float32Array(3)])).rejects.toThrow('the same length')
    await expect(process((() => [1, 2]) as never)).rejects.toThrow('list of Float32Array')

    const check = async (step: string, message: string) => {
      await config(`source: raw\noutput: assets\neffects:\n  odd:\n    steps:\n      - ${step}\nfiles:\n  voice/one.wav: odd\n`)
      await expect(run()).rejects.toThrow(message)
    }
    await check('{ type: custom, processor: ./missing.mjs }', 'missing.mjs was not found')
    await writeFile(join(root, 'empty.mjs'), 'export const process = 1\n')
    await check('{ type: custom, processor: ./empty.mjs }', 'must export a function as default')
    await check(`{ type: command, binary: no-such-program, args: ['{input}', '{output}'] }`, 'Audio command "no-such-program" failed on one.wav: program not found')
    await check(`{ type: command, binary: ${globalThis.process.execPath}, args: ['--version', '{input}', '{output}'] }`, 'wrote no {output} file')
    await expect(stat(join(root, 'assets/voice/one.wav'))).rejects.toThrow('ENOENT')
  })

  it('cleanly resamples non-48kHz raw recordings and handles pitch boundary semitones (-12, 0, +12)', async () => {
    // Write a 22,050 Hz WAV recording with a 1000 Hz tone
    const sr = 22_050
    const len = sr // 1.0s
    const raw22k = Buffer.alloc(44 + len * 2)
    raw22k.write('RIFF', 0)
    raw22k.writeUInt32LE(36 + len * 2, 4)
    raw22k.write('WAVEfmt ', 8)
    raw22k.writeUInt32LE(16, 16)
    raw22k.writeUInt16LE(1, 20)
    raw22k.writeUInt16LE(1, 22)
    raw22k.writeUInt32LE(sr, 24)
    raw22k.writeUInt32LE(sr * 2, 28)
    raw22k.writeUInt16LE(2, 32)
    raw22k.writeUInt16LE(16, 34)
    raw22k.write('data', 36)
    raw22k.writeUInt32LE(len * 2, 40)
    for (let i = 0; i < len; i++) {
      raw22k.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 1000 * i) / sr) * 12_000), 44 + i * 2)
    }
    const rawPath = join(root, 'raw/voice/rate22k.wav')
    await writeFile(rawPath, raw22k)

    // 0 semitones preserves exact sample length (no WSOLA truncation), +12 shifts 1000 Hz -> 2000 Hz, -12 shifts 1000 Hz -> 500 Hz
    const outZero = join(root, 'pitch0.wav')
    const outUp = join(root, 'pitch12.wav')
    const outDown = join(root, 'pitch-12.wav')
    await processAudioFile(rawPath, outZero, { steps: [{ type: 'pitch', semitones: 0 }] })
    await processAudioFile(rawPath, outUp, { steps: [{ type: 'pitch', semitones: 12 }] })
    await processAudioFile(rawPath, outDown, { steps: [{ type: 'pitch', semitones: -12 }] })

    const decZero = decode(outZero)
    const decUp = decode(outUp)
    const decDown = decode(outDown)

    expect(decZero.length).toBe(RATE)
    expect(toneDb(decZero, 1000) - toneDb(decZero, 6000)).toBeGreaterThan(75)
    expect(toneDb(decUp, 2000)).toBeGreaterThan(toneDb(decUp, 1000) + 25)
    expect(toneDb(decDown, 500)).toBeGreaterThan(toneDb(decDown, 1000) + 25)
  })
})
