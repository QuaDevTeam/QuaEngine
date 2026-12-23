import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron } from 'playwright'
import { closeTestEditor, editorTestApp, firstTestWindow } from './smoke-profile.mjs'

const root = fileURLToPath(new URL('../../../../', import.meta.url))
const require = createRequire(resolve(root, 'packages/editor/electron/package.json'))
const temporary = await realpath(await mkdtemp(join(tmpdir(), 'qua-commands-')))
const project = join(temporary, 'story')
const artifacts = join(root, '.codex-tmp/editor-command-palette')
await mkdir(artifacts, { recursive: true })
await mkdir(project)
await writeFile(join(project, 'qua.project.json'), JSON.stringify({ schemaVersion: 1, name: 'Command fixture', bundleId: 'dev.qua.commands', icons: { favicon: 'icon.png' }, targets: { web: { enabled: true } } }))
await writeFile(join(project, 'package.json'), '{"name":"commands","scripts":{"dev:web":"vite"}}')
await writeFile(join(project, 'one.qs'), Array.from({ length: 60 }, (_, index) => `Mara: line ${index + 1}`).join('\n'))
for (const name of ['two', 'three']) await writeFile(join(project, `${name}.qs`), `Yumi: ${name}\n`)
const env = { ...process.env, SHELL: '/bin/sh' }
delete env.ELECTRON_RUN_AS_NODE
const profile = `--user-data-dir=${join(temporary, 'profile')}`
const launch = args => _electron.launch({ executablePath: require('electron'), args: [editorTestApp, profile, ...args], env })
let app = await launch(['--project', project])
let page = await firstTestWindow(app)
page.setDefaultTimeout(12000)
const errors = []
page.on('pageerror', error => errors.push(error.message))
const file = name => page.locator(`#files [data-path="${name}.qs"]`)
const tab = name => page.locator(`.document-tab[data-path="${name}.qs"]`)
const active = name => page.locator(`.document-tab.active[data-path="${name}.qs"]`).waitFor()
const input = page.locator('#quick-open-input')
async function command(query, id) {
  await page.keyboard.press('ControlOrMeta+Shift+p')
  assert.equal(await input.inputValue(), '>')
  await input.fill(`>${query}`)
  await page.locator(`#quick-open-results .selected[data-command="${id}"]`).waitFor()
  await page.keyboard.press('Enter')
  await page.locator('#quick-open').waitFor({ state: 'hidden' })
}
async function chooseFromMenu(label, open) {
  await app.evaluate(({ Menu }, label) => {
    Menu.prototype.popup = function (options) {
      this.items.find(item => item.label === label).click()
      options.callback()
    }
  }, label)
  await open()
}
try {
  await page.locator('#files[data-project-name="Command fixture"]').waitFor()
  assert.equal(await page.locator('#command-center').textContent().then(text => text.trim()), 'Command fixture')
  assert.equal(await page.locator('#status').textContent().then(text => text.includes(project)), false)

  // Browsing reuses one preview tab. Double click, editing or the menu keeps it.
  await file('one').click()
  await active('one')
  assert.equal(await tab('one').getAttribute('data-preview'), 'true')
  await file('two').click()
  await active('two')
  assert.equal(await tab('one').count(), 0)
  await file('two').dblclick()
  await page.locator('.document-tab[data-path="two.qs"][data-preview="false"]').waitFor()
  await file('three').click()
  await active('three')
  assert.equal(await page.locator('.document-tab').count(), 2)
  await page.keyboard.insertText('Mara: kept\n')
  await page.locator('.document-tab[data-path="three.qs"][data-preview="false"][data-dirty="true"]').waitFor()
  await page.keyboard.press('ControlOrMeta+s')
  await page.locator('.document-tab[data-path="three.qs"][data-dirty="false"]').waitFor()

  // History restores files and positions.
  await file('one').dblclick()
  await active('one')
  await page.locator('#cursor-position').click()
  assert.equal(await input.inputValue(), ':')
  await input.fill(':48:3')
  await page.keyboard.press('Enter')
  await page.locator('#cursor-position').filter({ hasText: '行 48，列 3' }).waitFor()
  await page.locator('#history-back').click()
  await page.locator('#cursor-position').filter({ hasText: '行 1，' }).waitFor()
  await page.locator('#history-back').click()
  await active('three')
  await page.locator('#history-forward').click()
  await active('one')
  await page.locator('#history-forward').click()
  await page.locator('#cursor-position').filter({ hasText: '行 48，列 3' }).waitFor()
  assert.equal(await page.locator('#history-forward').isDisabled(), true)
  assert.equal(await page.locator('#document-language').textContent(), 'QuaScript')

  // Closing and reopening.
  await page.keyboard.press('ControlOrMeta+w')
  await tab('one').waitFor({ state: 'detached' })
  await page.keyboard.press('ControlOrMeta+Shift+t')
  await active('one')
  await page.locator('#cursor-position').filter({ hasText: '行 48，列 3' }).waitFor()
  await chooseFromMenu('关闭其他', () => tab('one').click({ button: 'right' }))
  await page.waitForFunction(() => document.querySelectorAll('.document-tab').length === 1)
  await active('one')

  // Layout commands restore the exact group, not just one tab.
  const toolTabs = await page.locator('.dock-group[data-dock-group="tools"] [role="tab"]').evaluateAll(tabs => tabs.map(tab => tab.id))
  await page.keyboard.press('ControlOrMeta+j')
  await page.locator('.dock-group[data-dock-group="tools"]').waitFor({ state: 'detached' })
  assert.equal(await page.locator('#toggle-panel').getAttribute('aria-pressed'), 'false')
  await page.screenshot({ path: join(artifacts, 'panel-hidden.png') })
  await page.keyboard.press('ControlOrMeta+j')
  assert.deepEqual(await page.locator('.dock-group[data-dock-group="tools"] [role="tab"]').evaluateAll(tabs => tabs.map(tab => tab.id)), toolTabs)
  const previewBox = await page.locator('.preview-pane').boundingBox()
  await page.locator('#toggle-preview').click()
  await page.locator('.preview-pane').waitFor({ state: 'hidden' })
  await page.locator('#toggle-preview').click()
  assert.deepEqual(await page.locator('.preview-pane').boundingBox(), previewBox)
  await page.keyboard.press('ControlOrMeta+b')
  await page.locator('.sidebar').waitFor({ state: 'hidden' })
  await page.keyboard.press('ControlOrMeta+Shift+e')
  await page.locator('.sidebar').waitFor()
  await page.locator('.dock-group[data-dock-group="tools"] [aria-label="最大化分组"]').click()
  assert.equal(await page.locator('.source-pane').isVisible(), false)
  await page.screenshot({ path: join(artifacts, 'maximized.png') })
  await page.locator('.dock-group[data-dock-group="tools"] [aria-label="还原分组"]').click()
  assert.ok(await page.locator('.source-pane').isVisible())

  // Commands run from the palette, including editor actions on the active document.
  await page.locator('#editor .view-lines').click()
  await command('切换行注释', 'editor.action.commentLine')
  await page.locator('.document-tab.active[data-dirty="true"]').waitFor()
  await page.keyboard.press('ControlOrMeta+z')
  await page.locator('.document-tab.active[data-dirty="false"]').waitFor()
  await command('问题', 'problems')
  assert.ok(await page.locator('#panel-problems').isVisible())
  await page.keyboard.press('F1')
  await page.locator('#quick-open-results .selected[data-command="problems"]').waitFor()
  await page.screenshot({ path: join(artifacts, 'palette.png') })
  await input.fill('>没有这个命令')
  await page.locator('#quick-open-empty').filter({ hasText: '没有匹配的命令' }).waitFor()
  await page.keyboard.press('Escape')

  // A project without Git offers the next step in place.
  await page.locator('#activity-git').click()
  await page.getByRole('heading', { name: '尚未使用 Git' }).waitFor()
  await page.screenshot({ path: join(artifacts, 'git-empty.png') })
  await page.getByRole('button', { name: '初始化仓库', exact: true }).click()
  await page.locator('#activity-git[data-badge]').waitFor()
  assert.ok(await page.locator('#git-files').isVisible())
  assert.deepEqual(errors, [])
  await closeTestEditor(app)

  // The next start offers the project without a file dialog. The palette works too.
  app = await launch([])
  page = await firstTestWindow(app)
  page.setDefaultTimeout(12000)
  page.on('pageerror', error => errors.push(error.message))
  await page.locator('.welcome-recent-project').filter({ hasText: 'Command fixture' }).waitFor()
  await page.screenshot({ path: join(artifacts, 'recent.png') })
  await assert.rejects(page.evaluate(path => window.quaEditor.openRecentProject(path), temporary), /已移动或删除/)
  await page.keyboard.press('ControlOrMeta+Shift+p')
  await page.locator('#quick-open-input').fill('>Command fixture')
  await page.locator(`#quick-open-results .selected[data-command="recent:${project}"]`).waitFor()
  await page.keyboard.press('Enter')
  // The sidebar reopens on the last used view.
  await page.locator('#activity-git[data-badge]').waitFor()
  assert.equal(await page.locator('#command-center-label').textContent(), 'Command fixture')
  assert.deepEqual(errors, [])
  process.stdout.write('Command palette: preview tabs, history, go to line, reopen, tab menu, panel/preview/sidebar restore, maximize, editor actions, Git setup and recent projects passed\n')
}
catch (error) {
  await page.screenshot({ path: join(artifacts, 'failure.png') }).catch(() => {})
  throw error
}
finally {
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false })
  }).catch(() => {})
  await closeTestEditor(app).catch(() => {})
  await rm(temporary, { recursive: true, force: true })
}
