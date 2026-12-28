// Offline import of an approved, locally produced dub. Only the finished game
// sounds and credits go under assets/. No cast, master, script or receipt does.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
if (!process.argv[2])
  throw new Error('Supply the local voiced project directory.')
const source = resolve(process.argv[2])
const digest = data => createHash('sha256').update(data).digest('hex')
const text = async path => (await readFile(path, 'utf8')).replaceAll('\r\n', '\n')
const catalog = join(source, 'voice-takes.json')
const takes = existsSync(catalog) ? JSON.parse(await text(catalog)) : {}
const scenes = {}
const speakers = new Map()
const files = new Map()
const audio = join(root, 'assets/audio/story')
const cues = join(root, 'scripts/sound/cues.json')
const credits = join(root, 'assets/data/audio-credits.txt')

// Align structure, including branch keys, instead of using physical line numbers
// across translations. A difference aborts before modifying the imported files.
function identity(line) {
  const command = line.match(/^@(\w+)\(/)?.[1]
  if (command === 'Choice')
    return line.slice(line.indexOf(','))
  if (command === 'Node')
    return line.split(',')[0]
  if (command)
    return line
  return [line.includes(': ') ? 'speech' : 'text', ...Array.from(line.matchAll(/scope\.pick\('([^']+)'/g), m => m[1])].join('/')
}

function rows(script, translated) {
  const result = []
  let pending = []
  for (const [index, line] of script.split('\n').entries()) {
    if (!line.trim() || /^@(?:Chapter|Scene)\(/.test(line))
      continue
    if (translated && /^@(?:LineId|PlayVoice|StopVoice|PlayBGM|StopBGM|PlaySFX|SetAudioRoom)\(/.test(line)) {
      pending.push(line)
      continue
    }
    result.push({ index, line, pending })
    pending = []
  }
  result.push({ index: script.split('\n').length, line: '', pending })
  return result
}

function soundCues({ line, pending }) {
  const events = []
  let lineId
  for (const command of pending) {
    const [name, arg] = command.slice(1, -1).split('(')
    const id = arg.match(/^'([a-z0-9-]+)'/)?.[1]
    switch (name) {
      case 'LineId':
        lineId = id
        break
      case 'SetAudioRoom':
        if (!id && arg)
          throw new Error('Invalid room name')
        events.push({ room: id ?? null })
        break
      case 'StopVoice':
      case 'StopBGM':
        events.push({ stop: name === 'StopVoice' ? 'voice' : 'bgm' })
        break
      case 'PlayBGM':
      case 'PlaySFX': {
        const file = command.match(/'((?:score|sfx)\/[a-z0-9-]+)\.wav'/)?.[1]
        if (!file)
          throw new Error('Invalid music or sound effect')
        const asset = file + (name === 'PlayBGM' ? '.mp3' : '.wav')
        files.set(asset, { input: `${file}.wav` })
        events.push({ asset })
        break
      }
      case 'PlayVoice': {
        const ids = Array.from(command.matchAll(/'voice\/ja\/([a-z0-9-]+)\.mp3'/g), match => match[1])
        const choice = line.match(/scope\.pick\('([a-z0-9-]+)'/)?.[1]
        if (ids.length !== (choice ? 2 : 1) || (choice && !command.startsWith(`@PlayVoice(scope.pick('${choice}',`)))
          throw new Error('Mismatched voice alternatives')
        for (const [index, key] of ids.entries()) {
          // Two alternatives often share the same speaker. The ordered line
          // identifiers must match even when one recording is unavailable.
          if (!lineId || key !== (choice ? `${lineId}-opt${index}` : lineId))
            throw new Error(`Mismatched voice line ${key}`)
          // A directory named 'ja' is a Quack locale variant, inaccessible
          // under that literal path in the Chinese/default asset namespace.
          files.set(`voice/japanese/${key}.mp3`, {
            input: `voice/ja/${key}.mp3`,
            key,
            chapter: lineId.replace(/-\d+$/, ''),
            speaker: line.split(': ')[0],
          })
        }
        const remote = command.match(/spatial: scope\.pick\('[^']+', '(phone|room)', '(phone|room)'\)/)
        const dry = remote ? remote.slice(1).map(value => value === 'phone') : [command.includes('enabled: false')]
        events.push({ ids, choice, dry })
        break
      }
    }
  }
  return events
}

const scripts = 'src/game/scenes'
for (const file of (await readdir(join(root, scripts))).filter(file => file.endsWith('.qs')).sort()) {
  const script = await text(join(root, scripts, file))
  const original = rows(script, false)
  const dubbed = rows(await text(join(source, scripts, file)), true)
  const lines = {}
  if (original.length !== dubbed.length)
    throw new Error(`Scene length mismatch in ${file}`)
  for (const [i, { index, line }] of original.entries()) {
    const dub = dubbed[i]
    if (identity(line) !== identity(dub.line))
      throw new Error(`Different stage or branch at ${file}:${index + 1}`)
    if (identity(line).startsWith('speech')) {
      const actor = line.split(': ')[0]
      const cast = dub.line.split(': ')[0]
      if (speakers.has(actor) && speakers.get(actor) !== cast)
        throw new Error(`Different speaker at ${file}:${index + 1}`)
      speakers.set(actor, cast)
    }
    if (dub.pending.length)
      lines[index] = soundCues(dub)
  }
  scenes[file] = { hash: digest(script), lines }
}

// Refuse to overwrite local work. A complete import can be moved aside as a unit.
if ([audio, cues, credits].some(existsSync))
  throw new Error('An imported soundtrack already exists. Move it aside before importing another.')
const scratch = join(root, '.generated')
await mkdir(scratch, { recursive: true })
const staging = await mkdtemp(join(scratch, 'audio-import-'))
const staged = join(staging, 'story')
let imported = 0
try {
  for (const [asset, { input, key, chapter, speaker }] of files) {
    const path = join(source, 'assets/audio', input)
    const dest = join(staged, asset)
    if (!existsSync(path))
      continue
    imported++
    await mkdir(dirname(dest), { recursive: true })
    if (key) {
      const take = takes[key]
      if (take?.asset !== input || take.chapter_id !== chapter || take.speaker !== speaker)
        throw new Error(`Mismatched take ${key}`)
      if (digest(await readFile(path)) !== take.sha256)
        throw new Error(`Take checksum mismatch for ${input}`)
    }
    if (asset.startsWith('score/')) {
      // Keep one cross-target format and leave headroom under the Native QPK limit.
      execFileSync('ffmpeg', ['-loglevel', 'error', '-nostdin', '-i', path, '-map_metadata', '-1', '-c:a', 'libmp3lame', '-q:a', '0', dest])
    }
    else {
      await copyFile(path, dest)
    }
  }
  if (imported === 0)
    throw new Error('No sound files to import. Ordinary Demo builds do not require this import.')
  await copyFile(join(source, 'scripts/sound/CREDITS.txt'), join(staging, 'credits.txt'))
  await writeFile(join(staging, 'cues.json'), JSON.stringify(scenes))
  await mkdir(dirname(credits), { recursive: true })
  await mkdir(dirname(cues), { recursive: true })
  await mkdir(dirname(audio), { recursive: true })
  await rename(staged, audio)
  await rename(join(staging, 'credits.txt'), credits)
  await rename(join(staging, 'cues.json'), cues)
}
finally {
  await rm(staging, { recursive: true, force: true })
}
console.warn(`Matched ${Object.keys(scenes).length} scripts, ${speakers.size} speaker labels and imported ${imported} of ${files.size} sound assets.`)
