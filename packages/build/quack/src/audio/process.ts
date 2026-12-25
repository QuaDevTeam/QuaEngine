import type { AudioEffect } from '@quajs/audio-effects'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import { basename, dirname, extname, relative, resolve } from 'node:path'
import { AUDIO_EFFECT_FORMATS, AUDIO_EFFECT_PRESETS, AUDIO_EFFECT_REFERENCE_LUFS, normalizeAudioEffect } from '@quajs/audio-effects'
import { glob } from 'glob'
import { parse as parseYaml } from 'yaml'
import { measureLoudness } from './loudness'
import { decodeSound, pcmFormat, runFfmpeg, toBytes } from './pcm'
import { fingerprintProcessor, runAudioSteps } from './processor'

export const AUDIO_EFFECTS_CONFIG_FILE = 'audio.effects.yaml'

/** Change this when the same raw file and effect no longer render the same sound. */
const RENDER_VERSION = 2
const PEAK_LIMIT = 10 ** (-1 / 20)

const ENCODERS: Record<`.${typeof AUDIO_EFFECT_FORMATS[number]}`, readonly string[]> = {
  '.wav': ['-c:a', 'pcm_s16le', '-f', 'wav'],
  '.flac': ['-c:a', 'flac', '-f', 'flac'],
  '.mp3': ['-c:a', 'libmp3lame', '-q:a', '2', '-f', 'mp3'],
  '.ogg': ['-c:a', 'libvorbis', '-q:a', '6', '-f', 'ogg'],
  '.opus': ['-c:a', 'libopus', '-b:a', '112k', '-f', 'opus'],
  '.m4a': ['-c:a', 'aac', '-b:a', '192k', '-f', 'ipod'],
  '.aac': ['-c:a', 'aac', '-b:a', '192k', '-f', 'adts'],
}

export interface AudioEffectsConfig {
  /** Folder of the raw files, relative to the configuration. They are only read. */
  source: string
  /** Asset folder that receives the results under the same relative paths. */
  output: string
  /** Output format, such as `mp3`. Defaults to the format of the raw file. */
  format?: string
  /** Effects of this game; a preset name here replaces that preset. */
  effects?: Record<string, AudioEffect>
  /** Effect per glob inside `source`. The first match wins. */
  files: Record<string, string>
}

export interface ProcessAudioFileOptions {
  ffmpegBinary?: string
  /** Folder for relative paths in `custom` and `command` steps. Defaults to the working directory. */
  baseDir?: string
}

export interface ProcessAudioEffectsOptions {
  ffmpegBinary?: string
  /** Defaults to `audio.effects.yaml` in the working directory. */
  config?: string
  /** Replace files in the asset folder that an earlier run did not write. */
  force?: boolean
}

export interface ProcessAudioEffectsResult {
  /** Paths inside the asset folder. */
  written: string[]
  unchanged: string[]
  /** Earlier results that no rule produces any more. They stay in place. */
  stale: string[]
}

interface EffectsState {
  /** `inputs` are the other files that the steps read, relative to the configuration. */
  files: Record<string, { key: string, sha256: string, inputs?: Record<string, string> }>
}

/** Render one raw file with an effect. The raw file is never changed. */
export async function processAudioFile(input: string, output: string, effect: AudioEffect, options: ProcessAudioFileOptions = {}): Promise<void> {
  const source = resolve(input)
  const target = resolve(output)
  if (source === target)
    throw new Error(`The result would replace the raw file ${input}. Choose another output.`)
  await render(await readFile(source), source, target, normalizeAudioEffect('inline', effect), basename(target), {
    baseDir: resolve(options.baseDir ?? '.'),
    ffmpegBinary: options.ffmpegBinary,
  })
}

/** Look up an effect of the game or a preset. */
export function resolveAudioEffect(name: string, custom: Record<string, AudioEffect> = {}): AudioEffect {
  const effect = Object.hasOwn(custom, name)
    ? custom[name]
    : Object.hasOwn(AUDIO_EFFECT_PRESETS, name) ? AUDIO_EFFECT_PRESETS[name as keyof typeof AUDIO_EFFECT_PRESETS] : undefined
  if (!effect)
    throw new Error(`Unknown audio effect "${name}". Available: ${[...new Set([...Object.keys(custom), ...Object.keys(AUDIO_EFFECT_PRESETS)])].join(', ')}.`)
  return normalizeAudioEffect(name, effect)
}

export async function loadAudioEffectsConfig(path: string): Promise<AudioEffectsConfig> {
  const value: unknown = parseYaml(await readFile(path, 'utf8'))
  const fail = (message: string): never => {
    throw new Error(`${path}: ${message}`)
  }
  if (!isRecord(value))
    return fail('expected a mapping.')
  const { source, output, format, effects = {}, files, ...rest } = value
  if (Object.keys(rest).length)
    fail(`unknown field "${Object.keys(rest)[0]}".`)
  if (typeof source !== 'string' || typeof output !== 'string')
    return fail('"source" and "output" must be folders.')
  if (format !== undefined && !AUDIO_EFFECT_FORMATS.includes(format as never))
    fail(`"format" must be one of ${AUDIO_EFFECT_FORMATS.join(', ')}.`)
  if (!isRecord(effects))
    return fail('"effects" must map names to effects.')
  if (!isRecord(files) || Object.values(files).some(name => typeof name !== 'string'))
    return fail('"files" must map file patterns to effect names.')
  return {
    source,
    output,
    format: format as string | undefined,
    effects: Object.fromEntries(Object.entries(effects).map(([name, effect]) => [name, normalizeAudioEffect(name, effect)])),
    files: files as Record<string, string>,
  }
}

/** Render every raw file that a rule selects and whose result is out of date. */
export async function processAudioEffects(options: ProcessAudioEffectsOptions = {}): Promise<ProcessAudioEffectsResult> {
  const configPath = resolve(options.config ?? AUDIO_EFFECTS_CONFIG_FILE)
  const config = await loadAudioEffectsConfig(configPath)
  const baseDir = dirname(configPath)
  const sourceRoot = resolve(baseDir, config.source)
  const outputRoot = resolve(baseDir, config.output)
  const statePath = `${configPath.slice(0, -extname(configPath).length)}.state.json`
  const state: EffectsState = JSON.parse(await readOptional(statePath).then(bytes => bytes?.toString('utf8') ?? '{"files":{}}'))

  const selected = new Map<string, AudioEffect>()
  for (const [pattern, name] of Object.entries(config.files)) {
    const effect = resolveAudioEffect(name, config.effects)
    const matches = await glob(pattern, { cwd: sourceRoot, nodir: true, posix: true })
    if (!matches.length)
      throw new Error(`${configPath}: "${pattern}" matches no file in ${sourceRoot}.`)
    for (const file of matches.sort()) {
      if (relative(sourceRoot, resolve(sourceRoot, file)).startsWith('..'))
        throw new Error(`${configPath}: "${pattern}" leaves the source folder.`)
      if (!selected.has(file))
        selected.set(file, effect)
    }
  }

  const fingerprints = new Map<string, string>()
  for (const effect of selected.values()) {
    for (const step of effect.steps) {
      if (step.type === 'custom' && typeof step.processor === 'string' && !fingerprints.has(step.processor))
        fingerprints.set(step.processor, await fingerprintProcessor(resolve(baseDir, step.processor)))
    }
  }
  const inputsUnchanged = async (inputs: Record<string, string> = {}) => {
    for (const [path, hash] of Object.entries(inputs)) {
      const bytes = await readOptional(resolve(baseDir, path))
      if (!bytes || sha256(bytes) !== hash)
        return false
    }
    return true
  }

  const jobs = new Map<string, { file: string, effect: AudioEffect, key: string }>()
  const unchanged: string[] = []
  const foreign: string[] = []
  for (const [file, effect] of selected) {
    const name = config.format ? `${file.slice(0, -extname(file).length)}.${config.format}` : file
    const target = resolve(outputRoot, name)
    if (target === resolve(sourceRoot, file))
      throw new Error(`${configPath}: "source" and "output" must be different folders; the result would replace ${file}.`)
    if (jobs.has(name) || unchanged.includes(name))
      throw new Error(`${configPath}: two raw files produce ${name}.`)
    const key = sha256(Buffer.concat([
      Buffer.from(JSON.stringify([RENDER_VERSION, effect, ...effect.steps.flatMap(step => step.type === 'custom' ? fingerprints.get(step.processor as string)! : [])])),
      await readFile(resolve(sourceRoot, file)),
    ]))
    const existing = await readOptional(target)
    const previous = state.files[name]
    const own = existing && previous?.sha256 === sha256(existing)
    if (own && previous.key === key && await inputsUnchanged(previous.inputs)) {
      unchanged.push(name)
      continue
    }
    if (existing && !own)
      foreign.push(name)
    jobs.set(name, { file, effect, key })
  }
  if (foreign.length && !options.force)
    throw new Error(`These files were not written by this command: ${foreign.slice(0, 5).join(', ')}${foreign.length > 5 ? ` and ${foreign.length - 5} more` : ''}. Move the raw recordings to ${config.source}, or pass --force to replace them.`)

  const written: string[] = []
  const queue = [...jobs]
  const worker = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const [name, { file, effect, key }] = job
      const source = resolve(sourceRoot, file)
      const target = resolve(outputRoot, name)
      const inputs = await render(await readFile(source), source, target, effect, name, { baseDir, ffmpegBinary: options.ffmpegBinary })
      state.files[name] = { key, sha256: sha256(await readFile(target)), ...(Object.keys(inputs).length ? { inputs } : {}) }
      written.push(name)
    }
  }
  const results = await Promise.allSettled(Array.from({ length: Math.min(queue.length, 8, availableParallelism()) }, worker))
  if (written.length) {
    state.files = Object.fromEntries(Object.entries(state.files).sort(([a], [b]) => a < b ? -1 : 1))
    await writeFile(statePath, `${JSON.stringify(state, null, 2)}\n`)
  }
  const failed = results.find(result => result.status === 'rejected')
  if (failed)
    throw failed.reason
  return {
    written: written.sort(),
    unchanged,
    stale: Object.keys(state.files).filter(name => !jobs.has(name) && !unchanged.includes(name)),
  }
}

interface RenderEnvironment {
  baseDir: string
  ffmpegBinary?: string
}

/** Render one file and return the hashes of the other files that its steps read. */
async function render(raw: Buffer, source: string, target: string, effect: AudioEffect, seedName: string, options: RenderEnvironment): Promise<Record<string, string>> {
  const { baseDir, ffmpegBinary = 'ffmpeg' } = options
  const extension = extname(target).toLowerCase()
  const encoder = Object.hasOwn(ENCODERS, extension) ? ENCODERS[extension as keyof typeof ENCODERS] : undefined
  if (!encoder)
    throw new Error(`Cannot write ${basename(target)}. Use ${Object.keys(ENCODERS).join(', ')}.`)

  const file = basename(source)
  const inputs: Record<string, string> = {}
  const dry = await decodeSound(raw, file, ffmpegBinary)
  const loudness = measureLoudness(dry.samples, dry.channels)

  let wet = dry
  if (effect.steps.length) {
    // Compression, saturation and noise depend on the level, so every raw file enters equally loud.
    if (Number.isFinite(loudness))
      wet = { ...dry, samples: scale(dry.samples, 10 ** ((AUDIO_EFFECT_REFERENCE_LUFS - loudness) / 20)) }
    wet = await runAudioSteps(effect.steps, wet, {
      baseDir,
      ffmpegBinary,
      file,
      seed: Number.parseInt(sha256(Buffer.from(seedName)).slice(0, 7), 16),
      track: (path, bytes) => {
        inputs[path] = sha256(bytes)
      },
    })
  }
  const processed = measureLoudness(wet.samples, wet.channels)
  let gain = Number.isFinite(loudness) && Number.isFinite(processed) ? 10 ** ((loudness + (effect.levelDb ?? 0) - processed) / 20) : 1
  const peak = wet.samples.reduce((max, sample) => Math.max(max, Math.abs(sample)), 0) * gain
  if (peak > PEAK_LIMIT)
    gain *= PEAK_LIMIT / peak

  await mkdir(dirname(target), { recursive: true })
  const part = `${target}.part`
  try {
    await runFfmpeg(ffmpegBinary, [
      ...pcmFormat(wet.channels),
      '-i',
      'pipe:0',
      '-map_metadata',
      '-1',
      '-fflags',
      '+bitexact',
      '-flags:a',
      '+bitexact',
      ...encoder,
      '-y',
      part,
    ], toBytes(scale(wet.samples, gain)), file)
    await rename(part, target)
    return inputs
  }
  finally {
    await rm(part, { force: true })
  }
}

function scale(samples: Float32Array, gain: number): Float32Array {
  return samples.map(sample => sample * gain)
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

async function readOptional(path: string): Promise<Buffer | undefined> {
  return await readFile(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT')
      return undefined
    throw error
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
