import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AudioEffects } from '../src/runtime/audio-effects.js'

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0
let root: string

function wav(): Buffer {
  const samples = 24000
  const bytes = Buffer.alloc(44 + samples * 2)
  bytes.write('RIFF')
  bytes.writeUInt32LE(36 + samples * 2, 4)
  bytes.write('WAVEfmt ', 8)
  for (const [at, value] of [[16, 16], [24, 48000], [28, 96000]])
    bytes.writeUInt32LE(value, at)
  for (const [at, value] of [[20, 1], [22, 1], [32, 2], [34, 16]])
    bytes.writeUInt16LE(value, at)
  bytes.write('data', 36)
  bytes.writeUInt32LE(samples * 2, 40)
  for (let i = 0; i < samples; i++)
    bytes.writeInt16LE(Math.round(8000 * Math.sin(i / 8)), 44 + i * 2)
  return bytes
}

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'qua-audio-effects-test-')))
  await mkdir(join(root, 'raw'))
  await writeFile(join(root, 'raw/one.wav'), wav())
})
afterEach(() => rm(root, { recursive: true, force: true }))

describe('audio effects of a project', () => {
  it('lists built-in effects without a configuration, then the game\'s own', { timeout: 15_000 }, async () => {
    const effects = new AudioEffects()
    const empty = await effects.list(root, process.env)
    expect(empty.config).toBeUndefined()
    expect(empty.effects.every(effect => effect.builtIn)).toBe(true)
    await writeFile(join(root, 'audio.effects.yaml'), '')
    expect(await effects.list(root, process.env)).toEqual(empty)
    await writeFile(join(root, 'audio.effects.yaml'), 'source: raw\noutput: assets\neffects:\n  phone:\n    steps:\n      - { type: drive, gainDb: 3 }\nfiles:\n  one.wav: phone\n')
    const own = await effects.list(root, process.env)
    expect(own.effects.find(effect => effect.name === 'phone')).toEqual({ name: 'phone', builtIn: false, steps: ['drive'] })
    expect(own.config).toMatchObject({ source: 'raw', output: 'assets', files: { 'one.wav': 'phone' } })
    await writeFile(join(root, 'audio.effects.yaml'), 'source: raw\noutput: assets\nfile: {}\n')
    await expect(effects.list(root, process.env)).rejects.toThrow(/^[^❌]*unknown field "file"\.$/u)
  })

  it.skipIf(!hasFfmpeg)('previews without touching the project and processes the rules', { timeout: 15_000 }, async () => {
    await writeFile(join(root, 'audio.effects.yaml'), 'source: raw\noutput: assets\nfiles:\n  one.wav: phone\n')
    const effects = new AudioEffects()
    const bytes = Buffer.from(await effects.preview(root, 'raw/one.wav', 'tape', process.env))
    expect(bytes.subarray(0, 4).toString()).toBe('RIFF')
    expect(existsSync(join(root, 'assets'))).toBe(false)
    expect(await effects.process(root, process.env)).toEqual({ written: ['one.wav'], unchanged: [], stale: [] })
    expect(await readFile(join(root, 'raw/one.wav'))).toEqual(wav())
    await expect(effects.preview(root, 'raw/one.wav', 'nope', process.env)).rejects.toThrow('Unknown audio effect "nope"')
  })

  it('refuses files outside the project and values that look like options', async () => {
    const effects = new AudioEffects(async () => '')
    await expect(effects.preview(root, '../one.wav', 'tape', {})).rejects.toThrow()
    await expect(effects.preview(root, 'raw/one.wav', '--config=x', {})).rejects.toThrow('无效的音效名称')
  })

  it('replaces an older preview and stops everything on cancel', async () => {
    const effects = new AudioEffects(async (_command, _args, _root, { signal }) => {
      await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
      signal.throwIfAborted()
      return ''
    })
    const first = effects.preview(root, 'raw/one.wav', 'tape', {})
    const failed = expect(first).rejects.toThrow()
    await new Promise(resolve => setTimeout(resolve, 50))
    const second = effects.preview(root, 'raw/one.wav', 'phone', {})
    const cancelled = expect(second).rejects.toThrow()
    await failed
    await new Promise(resolve => setTimeout(resolve, 50))
    await effects.cancel()
    await cancelled
  })
})
