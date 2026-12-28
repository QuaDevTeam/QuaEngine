import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { copyDemoFixture } from './demo-fixture.mjs'
import { closeTestEditor, editorTestApp, firstTestWindow, launchEditor } from './smoke-profile.mjs'
import { stopScenarioTree } from './stop-scenario.mjs'

const root = fileURLToPath(new URL('../../../../', import.meta.url))
const output = join(root, '.codex-tmp/editor-startup-preview')
const require = createRequire(join(root, 'packages/editor/electron/package.json'))
const temporary = await mkdtemp(join(tmpdir(), 'qua-editor-startup-'))
const native = process.argv.includes('--native')
const target = native ? 'native' : 'web'
let app
let child
let page
try {
  await mkdir(output, { recursive: true })
  const project = await copyDemoFixture(root, join(temporary, 'project'), { native })
  await writeFile(join(project, 'src/game/ui/after-opening.qs'), '@PushScene(scene(\'demo-main-menu\'))\n')
  if (!native) {
    // Hold the real loading task so the editor can inspect it before the game starts.
    const file = join(project, 'src/game/runtime.ts')
    const source = await readFile(file, 'utf8')
    const task = 'await loading.run(GAME_TITLE, async (report) => {'
    assert(source.includes(task), 'Demo startup must expose its loading task to the preview fixture')
    await writeFile(file, source.replace(task, `${task}\nif (import.meta.env.VITE_QUA_EDITOR_LAUNCH === 'startup') { report({ progress: 0.375 }); await new Promise(resolve => Object.assign(globalThis, { finishTestLoading: resolve })) }`))
  }
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  app = await launchEditor({ executablePath: require('electron'), args: [editorTestApp, '--project', project], env, timeout: 60000 })
  child = app.process()
  page = await firstTestWindow(app, { timeout: 60000 })
  await page.locator('#files[data-project-name^="Call Me Again Tomorrow"]').waitFor({ timeout: 60000 })
  await page.getByLabel('运行起点', { exact: true }).selectOption('startup')
  await page.locator('#target').selectOption(target)
  await page.locator('#tab-scene-debugger').click()
  await page.locator('#run').click()
  const state = page.locator('.scene-debug-runtime')
  if (!native) {
    await state.getByText('38%', { exact: false }).waitFor({ timeout: 180000 })
    await page.screenshot({ path: join(output, 'web-loading.png') })
    const contents = await app.evaluateHandle(({ webContents }) => webContents.getAllWebContents().find(view => view.getURL().startsWith('http://127.0.0.1:')))
    try {
      const loadingFrame = await contents.evaluate(async game => (await game.capturePage()).toPNG().toString('base64'))
      await writeFile(join(output, 'web-loading-game.png'), Buffer.from(loadingFrame, 'base64'))
      await contents.evaluate(game => game.executeJavaScript('globalThis.finishTestLoading()'))
    }
    finally { await contents.dispose() }
  }
  await state.getByText('demo-opening', { exact: true }).waitFor({ timeout: native ? 600000 : 45000 })
  await state.getByText('demo-main-menu', { exact: true }).waitFor({ timeout: 45000 })
  assert.match((await state.textContent()) ?? '', /返回栈（1）/)
  assert.match((await state.textContent()) ?? '', /demo-opening/)
  assert.match((await state.textContent()) ?? '', /title-motion\.mp4（循环，静音）/)
  const screenshot = join(output, `${target}-menu.png`)
  await page.screenshot({ path: screenshot })
  if (!native) {
    const contents = await app.evaluateHandle(({ webContents }) => webContents.getAllWebContents().find(view => view.getURL().startsWith('http://127.0.0.1:')))
    try {
      const frame = await contents.evaluate(async (game) => {
        const deadline = Date.now() + 10000
        while (Date.now() < deadline) {
          if (await game.executeJavaScript(`(() => {
            const video = document.querySelector('video')
            return video?.loop && video.videoWidth > 0 && video.currentTime > 0.1 && document.querySelector('main[data-screen="title"]')?.textContent.includes('设置')
          })()`)) {
            return (await game.capturePage()).toPNG().toString('base64')
          }
          await new Promise(resolve => setTimeout(resolve, 100))
        }
        throw new Error('The Web menu did not present its controls and a decoded, playing video together.')
      })
      await writeFile(join(output, 'web-menu-game.png'), Buffer.from(frame, 'base64'))
    }
    finally { await contents.dispose() }
  }
  await page.locator('#files').focus()
  await page.keyboard.press('ControlOrMeta+f')
  await page.locator('#file-search').fill('prologue-arrival.qs')
  await page.locator('#files .tree-label').getByText('prologue-arrival.qs', { exact: true }).click()
  await page.locator('#document-name').filter({ hasText: 'prologue-arrival.qs' }).waitFor()
  await page.locator('#preview-seek').click()
  await page.waitForFunction(async () => {
    const state = await window.quaEditor.previewState()
    if (state.phase !== 'running' || state.identity?.launch !== 'script')
      return false
    const result = await window.quaEditor.previewCommand(state.identity.sessionId, { action: 'status' }).catch(() => null)
    return result?.path?.endsWith('prologue-arrival.qs') && result.stepIndex >= 0 && result.scene.depth === 0
  }, null, { timeout: native ? 600000 : 60000, polling: 400 })
  await page.locator('#stop').click()
  await state.waitFor({ state: 'hidden' })
  if (!native) {
    const handle = await app.browserWindow(page)
    await handle.evaluate(window => window.setContentSize(930, 700))
    await page.waitForFunction(() => {
      const toolbar = document.querySelector('.preview-pane .panel-toolbar').getBoundingClientRect()
      const controls = [...document.querySelectorAll('.preview-actions button, #target, #preview-launch')]
      return toolbar.width < 400 && controls.every((control) => {
        const box = control.getBoundingClientRect()
        return box.width > 0 && box.left >= toolbar.left && box.right <= toolbar.right && box.bottom <= toolbar.bottom
      })
    }, null, { timeout: 10000 })
    await page.getByLabel('运行起点', { exact: true }).selectOption('project')
  }
  process.stdout.write(`${target} startup preview reached the looping menu and retained the opening on its engine scene stack\n`)
}
catch (error) {
  process.stderr.write(`${error.stack}\n`)
  throw error
}
finally {
  if (child && child.exitCode === null && child.signalCode === null) {
    const closing = (async () => {
      await page?.evaluate(() => window.quaEditor.stopPreview()).catch(() => {})
      await closeTestEditor(app, { destroyWindows: true })
      return true
    })()
    let timer
    try {
      if (!await Promise.race([closing, new Promise(resolve => timer = setTimeout(resolve, 8000, false))])) {
        process.stderr.write('Stopping the isolated Electron process tree after teardown timed out.\n')
        await stopScenarioTree(child)
      }
    }
    finally { clearTimeout(timer) }
  }
  await rm(temporary, { recursive: true, force: true })
}
