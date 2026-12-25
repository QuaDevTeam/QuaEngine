import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron } from 'playwright'
import { closeTestEditor, editorTestApp, firstTestWindow } from './smoke-profile.mjs'

// Raw recording → effect → game asset, and the game's own rooms, in the real editor. Needs ffmpeg.
const root = fileURLToPath(new URL('../../../../', import.meta.url))
const require = createRequire(join(root, 'packages/editor/electron/package.json'))
const temporary = await mkdtemp(join(tmpdir(), 'qua-voice-effects-'))
const fixture = join(temporary, 'project')
const artifacts = resolve(root, '.codex-tmp/editor-voice-effects')
await mkdir(artifacts, { recursive: true })
await mkdir(join(fixture, 'sound/raw'), { recursive: true })
await mkdir(join(fixture, 'assets/audio'), { recursive: true })

function wav(seconds) {
  const samples = Math.round(seconds * 48000)
  const bytes = Buffer.alloc(44 + samples * 2)
  bytes.write('RIFF')
  bytes.writeUInt32LE(36 + samples * 2, 4)
  bytes.write('WAVEfmt ', 8)
  for (const [at, value] of [[16, 16], [24, 48000], [28, 96000], [40, samples * 2]])
    bytes.writeUInt32LE(value, at)
  for (const [at, value] of [[20, 1], [22, 1], [32, 2], [34, 16]])
    bytes.writeUInt16LE(value, at)
  bytes.write('data', 36)
  for (let i = 0; i < samples; i++)
    bytes.writeInt16LE(Math.round(6000 * Math.sin(i / 20) * (1 + Math.sin(i / 4000))), 44 + i * 2)
  return bytes
}
const recording = wav(6)
await writeFile(join(fixture, 'sound/raw/line-001.wav'), recording)
await writeFile(join(fixture, 'qua.project.json'), JSON.stringify({ schemaVersion: 1, name: 'Voice effects', bundleId: 'dev.qua.voiceeffects', icons: { favicon: 'icon.png' }, targets: { web: { enabled: true } } }))
await writeFile(join(fixture, 'package.json'), JSON.stringify({ name: 'voice-effects-fixture' }))
await writeFile(join(fixture, 'engine.ts'), 'import { AudioPlugin } from \'@quajs/plugin-audio\'\nexport const audio = new AudioPlugin({ rooms: { attic: { sizeMeters: 6, decayMs: 500, damping: 0.7, level: 0.18 } }, effects: { \'weak-signal\': { params: { signal: {} }, steps: [{ type: \'dropout\', amount: { param: \'signal\', from: 1, to: 0 } }] } } })\n')
const audioPlugin = JSON.parse(await readFile(join(root, 'packages/plugins/audio/package.json'), 'utf8'))
await writeFile(join(fixture, 'qua.plugins.json'), JSON.stringify({ plugins: [{ name: audioPlugin.name, decorators: audioPlugin.quajs.decorators, language: audioPlugin.quajs.language }] }))
await writeFile(join(fixture, 'scene.qs'), '@SetAudioRoom(\'attic\')\n凛: 你好。\n')

const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
const app = await _electron.launch({ executablePath: require('electron'), args: [editorTestApp, '--project', fixture, `--user-data-dir=${join(temporary, 'profile')}`], env, timeout: 60000 })
const page = await firstTestWindow(app)
page.setDefaultTimeout(10000)
const errors = []
page.on('pageerror', error => errors.push(error.message))
const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
const config = () => readFile(join(fixture, 'audio.effects.yaml'), 'utf8')
const unsaved = () => page.locator('.document-tab[data-path="audio.effects.yaml"][data-dirty="true"]').waitFor()
async function saved(check) {
  await page.keyboard.press(`${mod}+s`)
  for (let attempt = 0; attempt < 100; attempt++) {
    if (existsSync(join(fixture, 'audio.effects.yaml')) && check(await config()))
      return
    await page.waitForTimeout(100)
  }
  assert.fail('audio.effects.yaml was not saved')
}
try {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 1000))
  await page.locator('#files[data-project-name="Voice effects"]').waitFor({ state: 'attached' })
  await page.getByRole('tab', { name: '配音导演台', exact: true }).click()
  const panel = page.locator('.voice-studio')
  await panel.getByRole('tab', { name: '录音音效', exact: true }).click()

  await panel.getByRole('button', { name: '创建 audio.effects.yaml', exact: true }).click()
  await panel.getByText('audio.effects.yaml 还是空文件。保存草稿后即可添加规则。', { exact: true }).waitFor()
  assert.equal(await panel.getByRole('alert').count(), 0)
  await unsaved()
  await saved(text => text.includes('source: sound/raw'))
  await panel.getByText('规则（先匹配的优先）', { exact: true }).waitFor()
  assert.equal(await panel.getByLabel('选择录音', { exact: true }).inputValue(), 'sound/raw/line-001.wav')
  assert.equal(await panel.locator('.vs-effect-card').count(), 6)

  await panel.getByRole('radio', { name: /磁带/u }).click()
  await panel.getByRole('button', { name: '试听音效', exact: true }).click()
  await panel.getByRole('button', { name: '停止', exact: true }).waitFor()
  assert.equal(existsSync(join(fixture, 'assets/audio/line-001.wav')), false, 'A preview writes nothing into the project')
  await panel.getByRole('button', { name: '试听原声', exact: true }).click()
  await panel.getByRole('button', { name: '试听音效', exact: true }).waitFor()
  await panel.getByRole('button', { name: '停止', exact: true }).click()

  await panel.getByRole('button', { name: '将音效用于所选录音', exact: true }).click()
  await unsaved()
  await saved(text => text.includes('files:\n  line-001.wav: tape\n'))
  await panel.locator('.vs-effects-rules dt').filter({ hasText: 'line-001.wav' }).waitFor()
  await panel.getByRole('button', { name: '处理全部录音', exact: true }).click()
  await panel.locator('[data-effects-result]').filter({ hasText: '1 个已更新，0 个无变化' }).waitFor()
  assert.ok(existsSync(join(fixture, 'assets/audio/line-001.wav')))
  assert.deepEqual(await readFile(join(fixture, 'sound/raw/line-001.wav')), recording, 'The recording stays as it was')
  await page.screenshot({ path: join(artifacts, 'effects.png') })

  // A mistake in the configuration shows the message of Quack.
  await writeFile(join(fixture, 'audio.effects.yaml'), (await config()).replace('tape', 'tapee'))
  await panel.locator('.vs-effects-rules dd').filter({ hasText: 'tapee' }).waitFor()
  await panel.getByRole('button', { name: '处理全部录音', exact: true }).click()
  await panel.getByRole('alert').filter({ hasText: 'Unknown audio effect "tapee"' }).waitFor()

  await panel.getByRole('tab', { name: '空间声场 / HRTF', exact: true }).click()
  const room = panel.getByLabel('房间', { exact: true })
  await room.selectOption('attic')
  await panel.getByText('@SetAudioRoom(\'attic\')', { exact: true }).waitFor()
  await panel.getByRole('button', { name: '实时空间试听', exact: true }).click()
  await panel.getByRole('button', { name: '停止试听', exact: true }).waitFor()
  await room.selectOption('hall')
  await room.selectOption('')
  await panel.getByText('@SetAudioRoom()', { exact: true }).waitFor()
  await room.selectOption('attic')
  await room.scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(artifacts, 'room.png') })
  await panel.getByRole('button', { name: '停止试听', exact: true }).click()

  // The scene uses a room that only the source of the game defines.
  const rooms = ['small-room', 'studio', 'corridor', 'hall', 'tunnel', 'outdoors', 'attic', '']
  const visual = page.locator('#visual-editor')
  const values = locator => locator.locator('option').evaluateAll(options => options.map(option => option.value).sort())
  await page.locator('#files button[data-path="scene.qs"]').click()
  await page.locator('#tab-properties').click()
  await visual.locator('select[aria-label="当前语句"] option[value="0"]').waitFor({ state: 'attached' })
  await visual.getByLabel('当前语句', { exact: true }).selectOption('0')
  const existing = visual.locator('[data-decorator="SetAudioRoom"]')
  assert.equal(await existing.getByLabel('房间', { exact: true }).inputValue(), 'attic')
  assert.deepEqual(await values(existing.locator('datalist')), rooms.filter(Boolean).toSorted())
  await visual.getByLabel('添加指令', { exact: true }).selectOption('SetAudioRoom')
  assert.deepEqual(await values(visual.getByLabel('新增房间', { exact: true })), rooms.toSorted())

  // The same goes for its live effects.
  await visual.getByLabel('添加指令', { exact: true }).selectOption('SetAudioEffect')
  const effect = visual.getByLabel('新增音效', { exact: true })
  assert.deepEqual(await values(effect), ['behind-door', 'loudspeaker', 'phone', 'radio', 'tape', 'walkie-talkie', 'weak-signal'])
  await effect.selectOption('weak-signal')
  await visual.getByLabel('新增过渡时长 (ms)', { exact: true }).fill('1200')
  await visual.getByRole('button', { name: '添加到当前语句', exact: true }).click()
  const added = visual.locator('[data-decorator="SetAudioEffect"]')
  assert.equal(await added.getByLabel('实时音效', { exact: true }).inputValue(), 'weak-signal')
  assert.ok((await values(added.locator('datalist').nth(1))).includes('weak-signal'))
  await page.screenshot({ path: join(artifacts, 'properties.png') })
  await page.keyboard.press(`${mod}+s`)
  // It follows the calls of the statement, which may start the voice that it changes.
  const expected = '@SetAudioRoom(\'attic\')\n@SetAudioEffect("voice", "weak-signal", { amount: 1 }, { durationMs: 1200 })\n凛: 你好。\n'
  const scene = () => readFile(join(fixture, 'scene.qs'), 'utf8')
  for (let attempt = 0; attempt < 50 && await scene() !== expected; attempt++)
    await page.waitForTimeout(100)
  assert.equal(await scene(), expected)
  assert.deepEqual(errors, [])
  process.stdout.write(`voice effects smoke passed; screenshots in ${artifacts}\n`)
}
catch (error) {
  await page.screenshot({ path: join(artifacts, 'failure.png') }).catch(() => {})
  throw error
}
finally {
  await closeTestEditor(app, { destroyWindows: true })
  await rm(temporary, { recursive: true, force: true })
}
