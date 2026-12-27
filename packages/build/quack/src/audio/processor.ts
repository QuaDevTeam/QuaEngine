import type { AudioEffectStep, AudioProcessor, AudioSharedStep } from '@quajs/audio-effects'
import type { Sound } from './pcm'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { isBuiltin } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { AUDIO_LIVE_MAX_STEPS, AUDIO_SHARED_STEP_RANGES, createAudioLiveEffectState, normalizeAudioLiveEffect } from '@quajs/audio-effects'
import { createAudioEffectChain } from '@quajs/audio-effects/processor'
import ts from 'typescript'
import { runCommand } from '../utils/command'
import { getErrorMessage } from '../utils/error'
import { importProjectModule } from '../utils/module'
import { AUDIO_EFFECT_SAMPLE_RATE, decodeSound, joinChannels, pcmFormat, runFfmpeg, splitChannels, toBytes, toSamples } from './pcm'

/** Type helper for the default export of a processor module. */
export function defineAudioProcessor<Options = Record<string, unknown>>(processor: AudioProcessor<Options>): AudioProcessor<Options> {
  return processor
}

export interface AudioStepEnvironment {
  /** Folder for the relative paths of a step. */
  baseDir: string
  ffmpegBinary: string
  file: string
  seed: number
  /** Report another file that the result depends on. */
  track: (path: string, bytes: Uint8Array) => void
}

const COMMAND_TIMEOUT_MS = 120_000

/** Run the steps in order. Neighbors that share a tool run together. */
export async function runAudioSteps(steps: readonly AudioEffectStep[], sound: Sound, environment: AudioStepEnvironment): Promise<Sound> {
  let result = sound
  for (let at = 0; at < steps.length;) {
    const step = steps[at]
    const seed = environment.seed + at
    if (step.type === 'custom' || step.type === 'command') {
      result = await runGameStep(step, result, { ...environment, seed })
      at++
      continue
    }
    const shared = isSharedStep(step)
    let end = at + 1
    while (end < steps.length && (shared ? isSharedStep(steps[end]) : isFfmpegStep(steps[end])) && end - at < AUDIO_LIVE_MAX_STEPS)
      end++
    result = shared
      ? runSharedSteps(steps.slice(at, end) as AudioSharedStep[], result, seed)
      : await runFfmpegSteps(steps.slice(at, end) as FfmpegStep[], result, environment)
    at = end
  }
  return result
}

type GameStep = Extract<AudioEffectStep, { type: 'custom' | 'command' }>
type FfmpegStep = Extract<AudioEffectStep, { type: 'pitch' | 'ffmpeg' }>

function isSharedStep(step: AudioEffectStep): step is AudioSharedStep {
  return Object.hasOwn(AUDIO_SHARED_STEP_RANGES, step.type)
}

function isFfmpegStep(step: AudioEffectStep): step is FfmpegStep {
  return step.type === 'pitch' || step.type === 'ffmpeg'
}

/** The processor that the engine uses while a game plays, so a file sounds like the live effect. */
function runSharedSteps(steps: readonly AudioSharedStep[], sound: Sound, seed: number): Sound {
  const channels = splitChannels(sound)
  const state = createAudioLiveEffectState('file', normalizeAudioLiveEffect('file', { steps }))
  const chain = createAudioEffectChain(state, { sampleRate: AUDIO_EFFECT_SAMPLE_RATE, channels: channels.length, seed })
  const echo = steps.reduce((sum, step) => sum + (step.type === 'echo' ? step.delayMs * step.repeats! : 0), 0)
  const rest = Array.from(channels, () => new Float32Array(chain.latency + Math.round(echo * AUDIO_EFFECT_SAMPLE_RATE / 1000)))
  chain.process(channels)
  chain.process(rest, false)
  chain.dispose()
  // Without the delay of the chain, the voice stays where it was.
  return joinChannels(channels.map((channel, index) => {
    const result = new Float32Array(channel.length + rest[index].length - chain.latency)
    result.set(channel.subarray(chain.latency))
    result.set(rest[index].subarray(Math.max(0, chain.latency - channel.length)), Math.max(0, channel.length - chain.latency))
    return result
  }))
}

export function buildAtempoFilters(tempo: number): string[] {
  if (!Number.isFinite(tempo) || tempo <= 0)
    throw new RangeError(`Invalid tempo factor: ${tempo}`)
  const stages: number[] = []
  let remaining = tempo
  while (remaining < 0.52) {
    const stage = Math.max(0.55, Math.sqrt(remaining))
    stages.push(stage)
    remaining /= stage
  }
  while (remaining > 1.95) {
    const stage = Math.min(1.85, Math.sqrt(remaining))
    stages.push(stage)
    remaining /= stage
  }
  stages.push(Math.min(2.0, Math.max(0.5, remaining)))
  return stages.map(value => `atempo=${value.toFixed(8)}`)
}

async function runFfmpegSteps(steps: readonly FfmpegStep[], sound: Sound, { ffmpegBinary, file }: AudioStepEnvironment): Promise<Sound> {
  const pcm = pcmFormat(sound.channels)
  const filters = steps.flatMap((step) => {
    if (step.type === 'ffmpeg')
      return [step.filter]
    if (Math.abs(step.semitones) < 1e-9)
      return ['anull']
    const ratio = 2 ** (step.semitones / 12)
    const shiftedRate = Math.max(1, Math.round(AUDIO_EFFECT_SAMPLE_RATE * ratio))
    const tempo = AUDIO_EFFECT_SAMPLE_RATE / shiftedRate
    return [
      `asetrate=${shiftedRate}`,
      `aresample=${AUDIO_EFFECT_SAMPLE_RATE}:resampler=swr:filter_size=64:phase_shift=10:cutoff=0.96`,
      ...buildAtempoFilters(tempo),
    ]
  })
  return {
    ...sound,
    samples: toSamples(await runFfmpeg(ffmpegBinary, [...pcm, '-i', 'pipe:0', '-filter_complex', `[0:a]${filters.join(',')}[out]`, '-map', '[out]', ...pcm, 'pipe:1'], toBytes(sound.samples), file)),
  }
}

async function runGameStep(step: GameStep, sound: Sound, environment: AudioStepEnvironment): Promise<Sound> {
  const name = step.type === 'command'
    ? `Audio command "${step.binary}"`
    : `Audio processor ${typeof step.processor === 'string' ? step.processor : step.processor.name || '(inline)'}`
  try {
    return step.type === 'command'
      ? await runCommandStep(step, sound, environment)
      : await runCustomStep(step, sound, environment)
  }
  catch (error) {
    const missing = step.type === 'command' && (error as NodeJS.ErrnoException).code === 'ENOENT' && (error as NodeJS.ErrnoException).syscall?.startsWith('spawn')
    throw new Error(`${name} failed on ${environment.file}: ${missing ? 'program not found.' : getErrorMessage(error)}`, { cause: error })
  }
}

async function runCustomStep(step: Extract<GameStep, { type: 'custom' }>, sound: Sound, environment: AudioStepEnvironment): Promise<Sound> {
  const { baseDir, ffmpegBinary, file, seed, track } = environment
  const process = typeof step.processor === 'string' ? await loadProcessor(resolve(baseDir, step.processor)) : step.processor
  const channels = splitChannels(sound)
  const result = await process({
    channels,
    sampleRate: AUDIO_EFFECT_SAMPLE_RATE,
    options: structuredClone(step.options ?? {}),
    file,
    random: seededRandom(seed),
    loadSound: async (path) => {
      const bytes = await readFile(resolve(baseDir, path))
      track(path, bytes)
      return splitChannels(await decodeSound(bytes, path, ffmpegBinary))
    },
  }) ?? channels
  if (!Array.isArray(result) || !result.length || !result.every(channel => channel instanceof Float32Array))
    throw new Error('it must return a list of Float32Array channels, or nothing.')
  if (!result[0].length || result.some(channel => channel.length !== result[0].length))
    throw new Error('all channels need the same length, and at least one sample.')
  if (result.some(channel => !channel.every(Number.isFinite)))
    throw new Error('the result contains samples that are not finite numbers.')
  return joinChannels(result)
}

async function runCommandStep(step: Extract<GameStep, { type: 'command' }>, sound: Sound, environment: AudioStepEnvironment): Promise<Sound> {
  const { baseDir, ffmpegBinary, file, track } = environment
  // A script that the command names is part of the effect.
  for (const argument of [step.binary, ...step.args]) {
    const bytes = await readFile(resolve(baseDir, argument)).catch(() => undefined)
    if (bytes)
      track(argument, bytes)
  }
  const directory = await mkdtemp(join(tmpdir(), 'quack-audio-command-'))
  const input = join(directory, 'input.wav')
  const output = join(directory, 'output.wav')
  try {
    await runFfmpeg(ffmpegBinary, [...pcmFormat(sound.channels), '-i', 'pipe:0', '-c:a', 'pcm_f32le', input], toBytes(sound.samples), file)
    await runCommand(
      /[/\\]/.test(step.binary) ? resolve(baseDir, step.binary) : step.binary,
      step.args.map(argument => argument.replaceAll('{input}', input).replaceAll('{output}', output)),
      step.timeoutMs ?? COMMAND_TIMEOUT_MS,
      baseDir,
    )
    const bytes = await readFile(output).catch(() => {
      throw new Error('it wrote no {output} file.')
    })
    return await decodeSound(bytes, output, ffmpegBinary)
  }
  finally {
    await rm(directory, { recursive: true, force: true })
  }
}

async function loadProcessor(path: string): Promise<AudioProcessor> {
  const module = await importProjectModule(path, await fingerprintProcessor(path))
  if (typeof module.default !== 'function')
    throw new TypeError('the module must export a function as default.')
  return module.default as AudioProcessor
}

/** Changes with the module, the local files it imports and the versions of its packages. */
export async function fingerprintProcessor(path: string): Promise<string> {
  const hash = createHash('sha256')
  const files = [path]
  for (const file of files) {
    const source = await readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
      // Type imports may leave out the extension; a missing module fails when it is imported.
      if (file === path)
        throw new Error(error.code === 'ENOENT' ? `Audio processor ${path} was not found.` : `Cannot read audio processor ${path}: ${error.message}`)
      return ''
    })
    hash.update(`${relative(dirname(path), file).split(sep).join('/')}\0${source}\0`)
    if (file.endsWith('.json'))
      continue
    for (const { fileName } of ts.preProcessFile(source, true, true).importedFiles) {
      if (isBuiltin(fileName))
        continue
      const target = fileName.startsWith('.') ? resolve(dirname(file), fileName) : await findPackageManifest(fileName, dirname(file))
      if (target && !files.includes(target))
        files.push(target)
    }
  }
  return hash.digest('hex').slice(0, 16)
}

async function findPackageManifest(specifier: string, from: string): Promise<string | undefined> {
  const name = specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/')
  for (let directory = from; ; directory = dirname(directory)) {
    const manifest = join(directory, 'node_modules', name, 'package.json')
    if (await readFile(manifest).then(() => true, () => false))
      return manifest
    if (directory === dirname(directory))
      return undefined
  }
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6D2B79F5) >>> 0
    let mixed = Math.imul(state ^ (state >>> 15), state | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32
  }
}
