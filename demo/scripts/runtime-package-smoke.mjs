/**
 * Streams generated packages into a running production build in Chrome: signature check, script,
 * choice, save, reload into a newer version, rewind, live upgrade, hosted modules and removal.
 */
import assert from 'node:assert/strict'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { dirname, extname, resolve, sep } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { backgroundDecoratorMappings } from '@quajs/plugin-background/script-compiler'
import { buildRuntimePackageBuffer, generateP384KeyPair, QuackBundler } from '@quajs/quack'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { build } from 'vite'

const fixture = resolve(dirname(fileURLToPath(import.meta.url)), 'runtime-package-smoke')
const output = resolve(fixture, '../../.generated/qa/runtime-package')
const site = resolve(output, 'site')
const stream = resolve(site, 'stream')

/** Plain pictures, as `picture` reads them. */
const ROOM = '100'
const TIDE = '001'
function plain(color) {
  return sharp({
    create: { width: 64, height: 36, channels: 3, background: { r: 255 * color[0], g: 255 * color[1], b: 255 * color[2] } },
  }).png().toBuffer()
}

await rm(output, { recursive: true, force: true })
await buildSite()
await buildPackages()
const { origin, close } = await serve(site)
const browser = await chromium.launch({ channel: process.env.QUA_PROLOGUE_BROWSER || 'chrome', args: ['--no-proxy-server'] })
const report = { status: 'running', checks: [], log: [] }
try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage()
  page.setDefaultTimeout(8_000)
  const errors = []
  page.on('pageerror', (error) => {
    errors.push(error.message)
    report.log.push(error.stack)
  })
  page.on('console', message => ['error', 'warning'].includes(message.type()) && report.log.push(message.text()))
  const open = async () => {
    await page.goto(origin)
    await page.waitForFunction(() => globalThis.smoke)
  }
  /** Color in the middle of the picture on screen, which tells the plain test pictures apart. */
  const picture = () => page.evaluate(async () => {
    const image = [...document.querySelectorAll('.qua-background')].at(-1)
    if (!(image instanceof HTMLImageElement) || !image.src)
      return undefined
    await image.decode().catch(() => {})
    const canvas = Object.assign(document.createElement('canvas'), { width: 1, height: 1 })
    const context = canvas.getContext('2d')
    context.drawImage(image, 0, 0, 1, 1)
    return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)].map(value => value > 127 ? 1 : 0).join('')
  })
  const shows = async (color, text) => {
    await page.waitForFunction(text => document.querySelector('.qua-dialogue-text')?.textContent?.includes(text), text)
    for (let attempt = 0; attempt < 100 && await picture() !== color; attempt++)
      await page.waitForTimeout(50)
    assert.equal(await picture(), color)
  }
  const check = async (name, run) => {
    await run()
    report.checks.push(name)
    console.log(`ok ${name}`)
  }

  await open()
  await check('the game starts without packages', () => shows(ROOM, 'A quiet evening'))

  await check('packages that are unsigned or were changed are refused', async () => {
    for (const [file, reason] of [['unsigned.qpk', /signature/i], ['changed.qpk', /hash|integrity/i]])
      assert.match(await page.evaluate(file => globalThis.smoke.load(file).then(() => 'accepted', error => error.message), file), reason)
    assert.deepEqual(await page.evaluate(() => globalThis.smoke.engine.getRuntimePackages().filter(item => item.state === 'active')), [])
    await shows(ROOM, 'A quiet evening')
  })

  await check('a package tells its story with its own art, layer and choice', async () => {
    await page.evaluate(async () => {
      await globalThis.smoke.load('tides-1.0.0.qpk')
      void globalThis.smoke.engine.runScriptModule('tides.tide')
    })
    await shows(TIDE, 'The tide comes in.')
    await page.keyboard.press('Enter')
    await shows(TIDE, 'It brings a bottle.')
    await page.getByText('version 1.0.0').waitFor()
    await page.keyboard.press('Enter')
    await page.getByText('Open it').waitFor()
    await page.screenshot({ path: resolve(output, 'package.png') })
    await page.getByText('Open it').click()
    await shows(TIDE, 'There is a map inside.')
    await page.evaluate(() => globalThis.smoke.engine.saveToSlot('slot'))
  })

  await check('after a reload the save continues in a newer version, and rewinds', async () => {
    await open()
    await page.evaluate(async () => {
      globalThis.smoke.catalog.tides = 'tides-1.1.0.qpk'
      await globalThis.smoke.engine.loadFromSlot('slot', { force: true })
    })
    await shows(TIDE, 'There is a map inside.')
    await page.getByText('version 1.1.0').waitFor()
    await page.evaluate(async () => {
      const { engine } = globalThis.smoke
      const [, second] = engine.getRollbackTargets().filter(target => target.stepId.startsWith('qs:tides.tide:'))
      await engine.rollback(second.stepId)
    })
    await shows(TIDE, 'It brings a bottle.')
  })

  await check('an upgrade replaces the running version', async () => {
    await page.evaluate(() => globalThis.smoke.upgrade('tides', 'tides-1.2.0.qpk'))
    await page.getByText('version 1.2.0').waitFor()
    assert.equal(await page.getByText('version 1.1.0').count(), 0)
    await page.evaluate(() => void globalThis.smoke.engine.runScriptModule('tides.tide'))
    await page.waitForFunction(() => document.querySelector('.qua-dialogue-text')?.textContent?.includes('Clouds gather.'))
    await page.keyboard.press('Enter')
    await shows(TIDE, 'The tide comes in.')
  })

  await check('removing the package brings the game back', async () => {
    await page.evaluate(async () => {
      const { engine } = globalThis.smoke
      await engine.unloadRuntimePackage('tides', { force: true })
      await globalThis.smoke.say('back', 'Back at home.')
    })
    await shows(ROOM, 'Back at home.')
    assert.equal(await page.getByText('version 1.2.0').count(), 0)
    assert.equal(await page.getByText('Open it').count(), 0)
    await page.screenshot({ path: resolve(output, 'removed.png') })
  })

  await check('modules by URL run when the site serves the package files, and only then', async () => {
    await page.evaluate(() => globalThis.smoke.load('hosted.qpk'))
    await page.getByText('version hosted').waitFor()
    assert.deepEqual(await page.evaluate(() => globalThis.smoke.errors), [])

    await page.evaluate(() => globalThis.smoke.load('forged.qpk'))
    await page.waitForFunction(() => globalThis.smoke.errors.length > 0)
    assert.match((await page.evaluate(() => globalThis.smoke.errors)).join(), /differs from/)
    assert.equal(await page.getByText('version forged').count(), 0)
    assert.equal(await page.evaluate(() => globalThis.forgedCodeRan), undefined)
  })
  assert.deepEqual(errors, [])
  report.status = 'passed'
}
catch (error) {
  report.status = 'failed'
  report.error = error.stack
  await browser.contexts()[0]?.pages()[0]?.screenshot({ path: resolve(output, 'failed.png') })
  console.error(report.log.join('\n'))
  throw error
}
finally {
  await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2))
  await browser.close()
  await close()
}

async function buildSite() {
  await build({
    root: fixture,
    configFile: false,
    logLevel: 'warn',
    build: { outDir: site, emptyOutDir: true, target: 'esnext' },
  })
  await mkdir(stream, { recursive: true })
}

async function buildPackages() {
  const base = resolve(output, 'base')
  await mkdir(resolve(base, 'images'), { recursive: true })
  await writeFile(resolve(base, 'images/room.png'), await plain(ROOM))
  await writeFile(resolve(stream, 'base.qpk'), await readFile(await bundleBase(base)))

  const keys = generateP384KeyPair()
  await writeFile(resolve(stream, 'trust.json'), JSON.stringify({ publicKey: keys.publicKeyPem }))
  const signing = { keyId: 'smoke', privateKey: keys.privateKeyPem }
  const badge = label => `
export default {
  name: ${JSON.stringify(`badge-${label}`)},
  setup() {},
  layers: [{
    id: ${JSON.stringify(`badge-${label}`)},
    order: 900,
    render: () => Object.assign(document.createElement('p'), { textContent: ${JSON.stringify(`version ${label}`)}, style: 'position:absolute;top:0;color:white' }),
  }],
}
`
  const generate = async (packageId, version, files, extra = {}) => {
    const built = await buildRuntimePackageBuffer({
      packageId,
      version,
      compatibility: { minGameVersion: '0.0.0' },
      baseDecorators: backgroundDecoratorMappings,
      files,
      signing,
      ...extra,
    })
    assert.deepEqual(built.validation.diagnostics.filter(item => item.severity === 'error'), [])
    return built
  }

  const tides = async (version, extra) => await generate('tides', version, {
    'images/tide.png': await plain(TIDE),
    'renderer/badge.js': badge(version),
    // Later versions add a line in front. The other lines keep their ids.
    'scripts/tide.qs': [
      ...(version === '1.0.0' ? [] : ['Narrator: Clouds gather.', '']),
      '@SetBackground(\'tide.png\')',
      'Narrator: The tide comes in.',
      '',
      'Narrator: It brings a bottle.',
      '',
      '- Open it -> script:tides.bottle',
      '- Leave it',
      '',
    ].join('\n'),
    'scripts/bottle.qs': 'Narrator: There is a map inside.\n',
  }, {
    scripts: [{ id: 'tides.tide', assetName: 'tide.js' }, { id: 'tides.bottle', assetName: 'bottle.js' }],
    plugins: [{ id: 'tides.badge', kind: 'renderer', assetName: 'renderer/badge.js' }],
    ...extra,
  })
  for (const version of ['1.0.0', '1.1.0', '1.2.0'])
    await writeFile(resolve(stream, `tides-${version}.qpk`), (await tides(version)).buffer)
  await writeFile(resolve(stream, 'unsigned.qpk'), (await tides('1.0.0', { signing: undefined })).buffer)
  const changed = Buffer.from((await tides('1.0.0')).buffer)
  const line = changed.indexOf('It brings a bottle.')
  assert.notEqual(line, -1)
  changed.write('It brings a battle.', line)
  await writeFile(resolve(stream, 'changed.qpk'), changed)

  for (const id of ['hosted', 'forged']) {
    const code = badge(id)
    const { buffer } = await generate(id, '1.0.0', { 'renderer/badge.js': code }, {
      plugins: [{ id: `${id}.badge`, kind: 'renderer', assetName: 'renderer/badge.js', module: `stream/${id}/badge.js` }],
    })
    await writeFile(resolve(stream, `${id}.qpk`), buffer)
    await mkdir(resolve(stream, id))
    await writeFile(resolve(stream, id, 'badge.js'), id === 'forged' ? `globalThis.forgedCodeRan = true\n${code}` : code)
  }
}

async function bundleBase(source) {
  const target = resolve(output, 'base-bundle')
  await mkdir(target, { recursive: true })
  await new QuackBundler({ source, output: resolve(target, 'base.qpk'), format: 'qpk' }).bundle()
  const file = (await readdir(target)).find(name => name.endsWith('.qpk'))
  return resolve(target, file)
}

async function serve(root) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css' }
  const server = createServer(async (request, response) => {
    try {
      const { pathname } = new URL(request.url, 'http://localhost')
      const file = resolve(root, `.${pathname === '/' ? '/index.html' : decodeURIComponent(pathname)}`)
      if (!file.startsWith(root + sep))
        throw new Error('Outside of the site')
      const body = await readFile(file)
      response.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream')
      response.end(body)
    }
    catch {
      response.writeHead(404).end()
    }
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  return { origin: `http://127.0.0.1:${server.address().port}/`, close: () => new Promise(done => server.close(done)) }
}
