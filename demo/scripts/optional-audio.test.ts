import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { compileDemoAudio, optionalDemoAudio } from './optional-audio'

const source = [
  '@Choice(\'A\', undefined, { id: \'first\' })',
  '@Choice(\'B\', undefined, { id: \'second\' })',
  `演员: \${scope.pick('first', '甲', '乙')}`,
].join('\n')
const sheet = {
  hash: createHash('sha256').update(source).digest('hex'),
  lines: {
    2: [
      { asset: 'score/rain.mp3' },
      { asset: 'sfx/rain.wav' },
      { ids: ['take-a', 'take-b'], choice: 'first', dry: [false, true] },
    ],
  },
}

it('leaves a checkout without the optional soundtrack untouched', async () => {
  const root = mkdtempSync(join(tmpdir(), 'qua-no-audio-'))
  try {
    const id = join(root, 'src/game/scenes/sample.qs')
    const transform = (root: string) => {
      const plugin = optionalDemoAudio(root)
      const transform = plugin.transform as (code: string, id: string) => { code: string } | undefined
      return transform.call({ addWatchFile() {} }, source, id)
    }
    expect(transform(root)).toBeUndefined()
    mkdirSync(join(root, 'scripts/sound'), { recursive: true })
    writeFileSync(join(root, 'scripts/sound/cues.json'), JSON.stringify({ 'sample.qs': sheet }))
    expect(transform(root)).toBeUndefined()
    mkdirSync(join(root, 'assets/audio/story/sfx'), { recursive: true })
    expect(transform(root)).toBeUndefined()
    writeFileSync(join(root, 'assets/audio/story/sfx/rain.wav'), new Uint8Array([1]))
    const code = transform(root)?.code
    expect(code).toContain('@PlaySFX(\'story/sfx/rain.wav\'')
    expect(code).not.toMatch(/\.mp3|@PlayBGM/)
    expect(code).toContain('@StopBGM')
    expect(code).toContain('@PlayVoice(null)')
  }
  finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('retains the Chinese text and selects silence only on the missing branch', () => {
  const partial = compileDemoAudio(source.replaceAll('\n', '\r\n'), sheet, file => file.endsWith('take-a.mp3'))
  expect(partial).toContain('scope.pick(\'first\', \'story/voice/japanese/take-a.mp3\', null)')
  expect(partial).not.toContain('take-b.mp3')
  expect(partial).not.toContain('@PlaySFX')
  expect(partial).toContain(source.split('\n')[2])
  expect(partial).toContain('id: \'second\' })\n\n@')
  expect(compileDemoAudio(source, sheet, () => true)).toContain('@PlayBGM(\'story/score/rain.mp3\'')
  expect(() => compileDemoAudio(`${source}changed`, sheet, () => true)).toThrow(/stale/)
})

it('checks the ordered line ids and recording before installing a partial dub', () => {
  const root = mkdtempSync(join(tmpdir(), 'qua-dub-'))
  const dub = join(root, 'dub')
  const importer = join(root, 'scripts/import-audio.mjs')
  const run = () => spawnSync(process.execPath, [importer, dub], { encoding: 'utf8' })
  const key = 'chapter-001-opt0'
  const asset = `voice/ja/${key}.mp3`
  const alternate = 'voice/ja/chapter-001-opt1.mp3'
  const translated = (first: string, second: string) => [
    '@LineId(\'chapter-001\')',
    `@PlayVoice(scope.pick('first', '${first}', '${second}'))`,
    `声: \${scope.pick('first', 'あ', 'い')}`,
  ].join('\n')
  try {
    for (const path of ['scripts', 'src/game/scenes', 'dub/scripts/sound', 'dub/src/game/scenes', 'dub/assets/audio/voice/ja'])
      mkdirSync(join(root, path), { recursive: true })
    copyFileSync(new URL('./import-audio.mjs', import.meta.url), importer)
    writeFileSync(join(root, 'src/game/scenes/sample.qs'), source.split('\n')[2]!)
    const script = join(dub, 'src/game/scenes/sample.qs')
    writeFileSync(join(dub, 'scripts/sound/CREDITS.txt'), 'test')
    writeFileSync(join(dub, 'voice-takes.json'), JSON.stringify({
      [key]: { chapter_id: 'chapter', speaker: '声', asset, sha256: createHash('sha256').update('matched').digest('hex') },
    }))
    writeFileSync(join(dub, 'assets/audio', asset), 'wrong')
    writeFileSync(script, translated(alternate, asset))
    expect(run().stderr).toContain('Mismatched voice line')
    writeFileSync(script, translated(asset, alternate))
    expect(run().stderr).toContain('Take checksum mismatch')
    expect(readdirSync(join(root, '.generated'))).toEqual([])
    expect(existsSync(join(root, 'assets/audio/story'))).toBe(false)
    writeFileSync(join(dub, 'assets/audio', asset), 'matched')
    expect(run().status).toBe(0)
    expect(readFileSync(join(root, `assets/audio/story/voice/japanese/${key}.mp3`), 'utf8')).toBe('matched')
    const installed = JSON.parse(readFileSync(join(root, 'scripts/sound/cues.json'), 'utf8'))
    expect(installed['sample.qs'].lines[0][0].ids).toEqual([key, 'chapter-001-opt1'])
    expect(run().stderr).toContain('already exists')
  }
  finally {
    rmSync(root, { recursive: true, force: true })
  }
})
