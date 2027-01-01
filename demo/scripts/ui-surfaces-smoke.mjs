/**
 * Build a game whose UI comes from `UiSurfacePlugin` and use it in a real engine:
 * `node scripts/ui-surfaces-smoke.mjs godot` or `... cocos`. It runs once with the
 * default UI and once with a game that draws its own UI through `surfaceKeys`.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { cp, mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readCocosSnapshot } from './cocos-observations.mjs'
import { createCocosArtifactServer } from './cocos-static-server.mjs'
import { requestGodot } from './godot-review.mjs'

const target = process.argv[2]
assert(['godot', 'cocos'].includes(target), 'Choose an engine: godot or cocos')
const demo = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const cli = resolve(dirname(fileURLToPath(import.meta.resolve('@quajs/quack'))), '../bin/quack.cjs')
const root = join(demo, `.generated/${target}-ui-surfaces-smoke`)
const wait = ms => new Promise(done => setTimeout(done, ms))

function entry(surfaceKeys) {
  return `import { QuaEngine, UiOverlayPlugin } from '@quajs/engine'
import { defineUiSurface, UiSurfacePlugin } from '@quajs/plugin-ui-surface'
import { Backdrop, Button, Column, Dialog, List, ListItem, Select, Slider, Text } from '@quajs/quaui'

const SIZES = ['Small', 'Medium', 'Large']

export async function bootstrap(services) {
  const engine = QuaEngine.getInstance({
    project: services.project,
    layout: services.layout || 'landscape',
    assets: { adapter: services.adapter, provider: services.assets.getProvider(), locale: 'default', enableCache: false },
    store: { storage: services.store },
    runtimeModuleLoader: services.runtimeModuleLoader,
    trustPolicy: services.trustPolicy,
  })
  const surfaces = new UiSurfacePlugin()
  engine.use(new UiOverlayPlugin()).use(surfaces)
  await engine.init()
  await engine.setUiVisible(true)

  const state = { clicks: 0, size: 0, volume: 0.3 }
  const update = patch => surfaces.updateSurface('controls', Object.assign(state, patch))
  surfaces.registerSurface(defineUiSurface({
    id: 'controls',
    hostMode: 'none',
    render: () => Column({
      id: 'controls-root', x: 200, y: 150, width: 600, height: 700, style: { backgroundColor: '#1c1f26', gap: 20 },
      children: [
        Text({ id: 'clicks', width: 500, height: 48, style: { color: '#ffffff', fontSize: 32 }, children: 'Clicks: ' + state.clicks }),
        Text({ id: 'size-label', width: 500, height: 48, style: { color: '#ffffff', fontSize: 32 }, children: 'Size: ' + SIZES[state.size] }),
        Button({ id: 'more', width: 300, height: 64, style: { backgroundColor: '#42796e', color: '#ffffff' }, onClick: () => update({ clicks: state.clicks + 1 }), children: 'More' }),
        Select({ id: 'size', width: 300, height: 64, style: { backgroundColor: '#29453f', color: '#ffffff', fontSize: 28 }, selectedIndex: state.size, options: SIZES, onChange: ({ metadata }) => update({ size: metadata.selectedIndex }) }),
        Text({ id: 'volume-label', width: 500, height: 48, style: { color: '#ffffff', fontSize: 32 }, children: 'Volume: ' + state.volume }),
        Slider({ id: 'volume', width: 400, height: 40, style: { backgroundColor: '#29453f' }, value: state.volume, min: 0, max: 2, step: 0.1, onChange: ({ metadata }) => update({ volume: metadata.value }) }),
        List({ id: 'items', width: 500, height: 120, children: ['One', 'Two'].map(name => ListItem({ id: 'item-' + name, height: 48, style: { color: '#ffffff' }, children: name })) }),
        Button({ id: 'ask', width: 300, height: 64, style: { backgroundColor: '#a34161', color: '#ffffff' }, onClick: () => surfaces.openSurface('confirm'), children: 'Ask' }),
      ],
    }),
  }))
  // A tint over the whole stage. Clicks must reach the controls below it.
  surfaces.registerSurface(defineUiSurface({
    id: 'tint',
    hostMode: 'none',
    render: ctx => Backdrop({ id: 'tint-root', width: ctx.viewport.width, height: ctx.viewport.height, style: { backgroundColor: '#3060ff22', pointerEvents: 'none' } }),
  }))
  surfaces.registerSurface(defineUiSurface({
    id: 'confirm',
    modal: true,
    render: ctx => Dialog({
      id: 'confirm-dialog', stage: ctx.viewport, width: 640, height: 320, style: { backgroundColor: '#f5f3eb' }, onDismiss: () => ctx.close(),
      children: Button({ id: 'confirm-close', width: 300, height: 64, style: { backgroundColor: '#42796e', color: '#ffffff' }, onClick: () => ctx.close(), children: 'Close' }),
    }),
  }))
  await surfaces.openSurface('controls')
  await surfaces.openSurface('tint')

  return {
    engine,
    ${surfaceKeys ? `surfaceKeys: ${JSON.stringify(surfaceKeys)},` : ''}
    getDiagnostics: () => ({}),
    async destroy() {
      await engine.destroy()
      QuaEngine.resetInstance()
    },
  }
}
`
}

function run(command, args, options) {
  return new Promise((done, reject) => {
    const child = spawn(command, args, { stdio: 'inherit', ...options })
    child.once('error', reject)
    child.once('exit', code => code === 0 ? done() : reject(new Error(`${command} ${args[0]} exited ${code}`)))
  })
}

async function build(directory, surfaceKeys) {
  const source = join(directory, 'source')
  const scope = join(source, 'node_modules/@quajs')
  await mkdir(scope, { recursive: true })
  await mkdir(join(source, 'public'), { recursive: true })
  await mkdir(join(source, 'assets/data'), { recursive: true })
  const modules = join(demo, 'node_modules')
  for (const name of (await readdir(modules)).filter(name => name !== '@quajs' && !name.startsWith('.')))
    await symlink(join(modules, name), join(source, 'node_modules', name), 'dir')
  for (const name of await readdir(join(modules, '@quajs')))
    await symlink(join(modules, '@quajs', name), join(scope, name), 'dir')
  if (!existsSync(join(scope, 'plugin-ui-surface')))
    await symlink(join(demo, '../packages/plugins/ui-surface'), join(scope, 'plugin-ui-surface'), 'dir')
  await cp(join(demo, 'public/icon.png'), join(source, 'public/icon.png'))
  const write = (name, value) => writeFile(join(source, name), typeof value === 'string' ? value : JSON.stringify(value, null, 2))
  await write('assets/data/note.txt', 'The bundler needs one asset.\n')
  await write('package.json', { name: 'ui-surfaces-smoke', type: 'module', private: true })
  await write('quack.workspace.json', { name: 'ui-surfaces-smoke', version: '0.1.0', bundles: [{ name: 'main', source: './assets', format: 'qpk' }], output: './dist/assets' })
  await write('qua.project.json', {
    schemaVersion: 1,
    name: 'UI Surfaces Smoke',
    bundleId: 'dev.qua.smoke.surfaces',
    version: '0.1.0',
    icons: { source: 'public/icon.png' },
    targets: {
      web: { enabled: false },
      [target]: target === 'godot'
        ? { enabled: true, projectDir: '../workspace', layout: 'landscape', build: { entry: 'entry.js', profile: 'debug' } }
        : {
            enabled: true,
            creatorVersion: '3.8.8',
            projectDir: '../workspace',
            layout: 'landscape',
            platforms: ['web-desktop'],
            build: { entry: 'entry.js' },
            buildOptions: { debug: true },
            assetTarget: { name: 'cocos-surfaces', platform: 'cocos', staticOnly: true, cocos: { staticOnly: true, hybrid: { enabled: false } } },
          },
    },
  })
  await write('entry.js', entry(surfaceKeys))
  await run(process.execPath, [cli, 'project', 'build', '--target', target, '--all'], { cwd: source })
  return join(directory, 'workspace')
}

/** Both engines answer with `nodes()` in stage order, `click(name)` and `capture(name)`. */
async function openGodot(workspace, directory) {
  const review = join(directory, 'review')
  const request = action => requestGodot(action, 15000, review)
  const user = `qua-godot-ui-surfaces-${process.pid}-${basename(directory)}`
  const config = join(workspace, 'project.godot')
  await writeFile(config, (await readFile(config, 'utf8')).replace(/config\/custom_user_dir_name\s*=.*\n/, `config/custom_user_dir_name="${user}"\n`))
  const godot = process.env.GODOT_BIN || (process.platform === 'darwin' ? '/Applications/Godot.app/Contents/MacOS/Godot' : 'godot')
  const env = { ...process.env, SDL_JOYSTICK_HIDAPI: '0', SDL_JOYSTICK_IOKIT: '0', SDL_HIDAPI_LIBUSB: '0' }
  const child = spawn(godot, ['--path', workspace, '--', `--qua-review-dir=${review}`], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', bytes => log += bytes)
  const nodes = async () => (await request({ action: 'snapshot' })).nodes.filter(node => node.visible)
  return {
    nodes,
    async click(name) {
      // Godot replaces the colons in node names.
      const { bounds } = (await nodes()).findLast(node => node.name === name.replaceAll(':', '_'))
      const point = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
      await request({ action: 'pointer', ...point, pressed: true })
      await request({ action: 'pointer', ...point, pressed: false })
    },
    capture: name => request({ action: 'capture', name }),
    errors: () => log.split('\n').filter(line => /^(?:SCRIPT )?ERROR/.test(line)),
    async close() {
      child.kill()
      const data = process.platform === 'darwin' ? join(homedir(), 'Library/Application Support') : process.platform === 'win32' ? process.env.APPDATA : process.env.XDG_DATA_HOME || join(homedir(), '.local/share')
      await rm(join(data, user), { recursive: true, force: true })
    },
  }
}

/** Creator builds one project at a time. */
let creator = Promise.resolve()

async function openCocos(workspace, directory) {
  const built = creator.then(() => run(process.execPath, [join(demo, 'scripts/cocos-build.mjs'), 'web-desktop', '--no-generate'], { cwd: demo, env: { ...process.env, QUA_COCOS_WORKSPACE: workspace, QUA_COCOS_BUILD_LOGS: join(directory, 'logs') } }))
  creator = built.catch(() => {})
  await built
  const { chromium } = await import('playwright')
  const server = createCocosArtifactServer(join(workspace, 'build/web-desktop'))
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  const browser = await chromium.launch({ channel: 'chrome' })
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(`http://127.0.0.1:${server.address().port}/`)
  await page.waitForFunction(() => globalThis.__QUA_COCOS__, null, { timeout: 60000 })
  const snapshot = () => page.evaluate(readCocosSnapshot)
  const nodes = async () => (await snapshot()).nodes.filter(node => node.active)
  return {
    nodes,
    async click(name) {
      const { nodes, layout } = await snapshot()
      const bounds = nodes.findLast(node => node.active && node.name === name).actual
      const container = nodes.find(node => node.kind === 'root').actual
      const canvas = await page.locator('#GameCanvas').boundingBox()
      await page.mouse.click(
        canvas.x + (bounds.x + bounds.width / 2 - container.x) / layout.containerWidth * canvas.width,
        canvas.y + (container.y + container.height - bounds.y - bounds.height / 2) / layout.containerHeight * canvas.height,
      )
    },
    capture: name => page.screenshot({ path: join(directory, name) }),
    errors: () => errors,
    async close() {
      await browser.close()
      server.closeAllConnections()
      await new Promise(done => server.close(done))
    },
  }
}

/** Retry `check` until it stops throwing, because the engine draws on its own clock. */
async function settle(check) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await check()
    }
    catch (error) {
      if (attempt === 50)
        throw error
      await wait(200)
    }
  }
}

async function runMode(mode, surfaceKeys) {
  const directory = join(root, mode)
  const workspace = await build(directory, surfaceKeys)
  const app = await (target === 'godot' ? openGodot : openCocos)(workspace, directory)
  const shows = text => settle(async () => assert((await app.nodes()).some(node => node.text === text), `${mode}: "${text}" is not on screen`))
  try {
    await shows('Clicks: 0')
    const first = await app.nodes()
    assert.deepEqual(first.filter(node => node.kind === 'ui-overlay').map(node => node.name), [], `${mode}: the default UI also drew a surface`)
    assert(['One', 'Two'].every(text => first.some(node => node.text === text)), `${mode}: the list is incomplete`)
    assert(!first.some(node => node.text === '▾'), `${mode}: the select arrow is a glyph`)

    await app.click('more')
    await shows('Clicks: 1')
    await app.click('size')
    await settle(async () => assert((await app.nodes()).filter(node => node.text === 'Medium').length, `${mode}: the select did not open`))
    await app.capture(`${mode}-select.png`)
    await app.click('size:option:1')
    await shows('Size: Medium')
    await app.click('volume')
    await shows('Volume: 1')

    await app.click('ask')
    await settle(async () => assert((await app.nodes()).some(node => node.name === 'confirm-close'), `${mode}: the dialog did not open`))
    await app.capture(`${mode}-dialog.png`)
    await app.click('confirm-close')
    await settle(async () => assert(!(await app.nodes()).some(node => node.name === 'confirm-close'), `${mode}: the dialog did not close`))
    await app.click('more')
    await shows('Clicks: 2')
    assert.deepEqual(app.errors(), [])
    process.stdout.write(`${target} ${mode}: surfaces draw and react\n`)
  }
  catch (error) {
    await writeFile(join(directory, 'failed-nodes.json'), JSON.stringify(await app.nodes().catch(() => []), null, 2))
    await app.capture(`${mode}-failed.png`).catch(() => {})
    process.stderr.write(`${app.errors().join('\n')}\n`)
    throw error
  }
  finally {
    await app.close()
  }
}

await rm(root, { recursive: true, force: true })
const results = await Promise.allSettled([runMode('default-ui'), runMode('own-ui', ['game/app'])])
process.stdout.write(`UI surface evidence: ${root}\n`)
for (const { reason } of results.filter(result => result.status === 'rejected')) {
  console.error(reason)
  process.exitCode = 1
}
