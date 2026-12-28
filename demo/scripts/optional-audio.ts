import type { Plugin } from 'vite'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

type Cue = { asset: string } | { stop: 'voice' | 'bgm' } | { room: string | null } | { ids: string[], choice?: string, dry: boolean[] }
interface Sheet { hash: string, lines: Record<number, Cue[]> }
const titleMusic = 'score/memory.mp3'
const gameRoot = fileURLToPath(new URL('../', import.meta.url))

function slug(value: string) {
  if (!/^[a-z0-9-]+$/.test(value))
    throw new Error('Invalid sound cue name')
  return value
}

// Only emit normal QuaScript decorators. No script text from the private
// project, file access, or missing-resource recovery reaches the renderer.
function decorators(cue: Cue, has: (asset: string) => boolean): string[] {
  if ('stop' in cue)
    return [cue.stop === 'voice' ? '@StopVoice()' : '@StopBGM({ fadeOutMs: 1250 })']
  if ('room' in cue)
    return [cue.room === null ? '@SetAudioRoom()' : `@SetAudioRoom('${slug(cue.room)}')`]
  if ('asset' in cue) {
    const { asset } = cue
    if (!/^(?:score\/[a-z0-9-]+\.mp3|sfx\/[a-z0-9-]+\.wav)$/.test(asset))
      throw new Error('Invalid sound asset')
    if (asset.startsWith('score/')) {
      // Do not let the previous scene's score spill into a missing cue.
      return [has(asset)
        ? `@PlayBGM('story/${asset}', { loop: true, fadeInMs: 1800, crossfadeMs: 1800 })`
        : '@StopBGM({ fadeOutMs: 1250 })']
    }
    return has(asset) ? [`@PlaySFX('story/${asset}', { id: 'cue-${basename(asset, '.wav')}' })`] : []
  }
  const { choice, ids, dry } = cue
  if (ids.length !== (choice ? 2 : 1))
    throw new Error('Invalid voice alternatives')
  const assets = ids.map((id) => {
    const path = `voice/japanese/${slug(id)}.mp3`
    return has(path) ? `'story/${path}'` : 'null'
  })
  if (assets.every(value => value === 'null'))
    return ['@PlayVoice(null)']
  const pick = (values: string[]) => choice ? `scope.pick('${slug(choice)}', ${values.join(', ')})` : values[0]
  const line = pick(ids.map(id => `'${id}'`))
  const spatial = dry.some(Boolean)
    ? `, spatial: ${choice ? `${pick(ids.map((_, i) => dry[i] ? '\'phone\'' : '\'room\''))} === 'phone' ? { enabled: false } : undefined` : '{ enabled: false }'}`
    : ''
  return [`@PlayVoice(${pick(assets)}, { id: 'demo-voice', lineId: ${line}${spatial} })`]
}

export function compileDemoAudio(script: string, sheet: Sheet, has: (asset: string) => boolean): string {
  const source = script.replaceAll('\r\n', '\n')
  if (createHash('sha256').update(source).digest('hex') !== sheet.hash)
    throw new Error('The private cue sheet is stale. Recheck the dialogue before importing the dub again.')
  const lines = [...source.split('\n'), '']
  return lines.flatMap((line, index) => {
    const before = (sheet.lines[index] ?? []).flatMap(cue => decorators(cue, has))
    // Choice groups are standalone action blocks. Close one before attaching
    // a playback decorator to the following (often conditional) dialogue.
    if (before.length && lines[index - 1]?.startsWith('@Choice('))
      before.unshift('')
    return [...before, line]
  }).join('\n')
}

/**
 * Quack enumerates the assets directory. Compile the same available subset
 * into each target's game code before the standard QuaScript compiler runs.
 */
export function optionalDemoAudio(root = gameRoot): Plugin {
  const folder = resolve(root, 'src/game/scenes')
  const cues = join(root, 'scripts/sound/cues.json')
  const audio = join(root, 'assets/audio/story')
  const files = new Set<string>()
  for (const directory of ['score', 'sfx', 'voice/japanese']) {
    const path = join(audio, directory)
    if (!existsSync(path))
      continue
    for (const file of readdirSync(path, { withFileTypes: true })) {
      if (file.isFile() && /^[a-z0-9-]+\.(?:mp3|wav)$/.test(file.name))
        files.add(`${directory}/${file.name}`)
    }
  }
  const sheets: Record<string, Sheet> = files.size && existsSync(cues) ? JSON.parse(readFileSync(cues, 'utf8')) : {}
  const has = (asset: string) => files.has(asset)
  const voiced = Object.keys(sheets).length > 0 && [...files].some(path => path.startsWith('voice/japanese/') && path.endsWith('.mp3'))
  return {
    name: 'demo-optional-audio',
    enforce: 'pre',
    config() {
      const title = has(titleMusic) ? `story/${titleMusic}` : ''
      return {
        define: {
          'import.meta.env.QUA_DEMO_TITLE_MUSIC': JSON.stringify(title),
          'import.meta.env.QUA_DEMO_VOICED': JSON.stringify(voiced),
        },
      }
    },
    transform(code, id) {
      const path = id.split('?')[0]
      if (resolve(dirname(path)) !== folder || !path.endsWith('.qs'))
        return
      const sheet = sheets[basename(path)]
      if (!sheet)
        return
      this.addWatchFile(cues)
      return { code: compileDemoAudio(code, sheet, has), map: null }
    },
  }
}
