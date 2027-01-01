/* eslint-disable no-console */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import fsPromises from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const exampleDir = path.resolve(__dirname, '..')
const outputDir = path.join(exampleDir, 'output')
const PORT = 4187
const BASE_URL = `http://127.0.0.1:${PORT}/`

const CANVAS_KEYS = [
  'instance:rice-familiar',
  'character:haru',
  'character:mina',
  'instance:spineboy-guard',
]

function resolveBrowserExecutable() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH
  }
  const macChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  if (fs.existsSync(macChrome)) {
    return macChrome
  }
  return undefined
}

async function waitForServer(url, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url)
      if (response.ok) {
        return
      }
    }
    catch {
      // retry until timeout
    }
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  throw new Error(`Preview server at ${url} did not become ready within ${timeoutMs}ms`)
}

function assertCanvasStats(statsList, label) {
  const byKey = new Map(statsList.map(item => [item.key, item]))
  for (const key of CANVAS_KEYS) {
    const entry = byKey.get(key)
    if (!entry) {
      throw new Error(`[${label}] Missing canvas stats for "${key}"`)
    }
    if (entry.status !== 'ready') {
      throw new Error(`[${label}] Canvas "${key}" expected status=ready, got "${entry.status}"`)
    }
    if (!entry.domVisible) {
      throw new Error(`[${label}] Canvas "${key}" expected domVisible=true, got false`)
    }
    if (entry.nonTransparentPixels <= 2000) {
      throw new Error(`[${label}] Canvas "${key}" rendered too few non-transparent pixels: ${entry.nonTransparentPixels}`)
    }
    if (!entry.boundingBox) {
      throw new Error(`[${label}] Canvas "${key}" missing visible bounding box`)
    }
  }
}

async function waitUntilAllCanvasesReady(page, minPixels = 2000, timeoutMs = 20_000) {
  await page.waitForFunction(
    ({ keys, threshold }) => {
      const api = window.__quaDemo
      if (!api) {
        return false
      }
      const stats = api.inspectCanvasStats()
      return keys.every((key) => {
        const match = stats.find(entry => entry.key === key)
        return Boolean(match && match.status === 'ready' && match.domVisible && match.nonTransparentPixels >= threshold)
      })
    },
    { keys: CANVAS_KEYS, threshold: minPixels },
    { timeout: timeoutMs },
  )
}

/** Window sizes and pixel ratios whose stage scale differs, including a 4K window and a portrait phone. */
const SCREENS = [
  { width: 3840, height: 2160, deviceScaleFactor: 1 },
  { width: 1280, height: 720, deviceScaleFactor: 1.5 },
  { width: 960, height: 540, deviceScaleFactor: 2 },
  { width: 390, height: 844, deviceScaleFactor: 3 },
]

/** Every model canvas has one pixel for each physical pixel it covers. */
async function checkCanvasDensity(page) {
  const stageScale = ({ width, height }) => Math.min(width / 1920, height / 1080)
  const measure = () => page.evaluate(() => [...document.querySelectorAll('canvas')].map((canvas) => {
    const { width, height } = canvas.getBoundingClientRect()
    return { shown: [width * devicePixelRatio, height * devicePixelRatio], pixels: [canvas.width, canvas.height] }
  }))
  const initialScale = stageScale(page.viewportSize())
  const logicalSizes = (await measure()).map(({ shown }) => shown.map(size => size / initialScale))
  const session = await page.context().newCDPSession(page)
  const results = []
  for (const screen of SCREENS) {
    const { width, height, deviceScaleFactor } = screen
    const label = `${width}x${height}@${deviceScaleFactor}`
    await page.setViewportSize({ width, height })
    await session.send('Emulation.setDeviceMetricsOverride', { ...screen, mobile: false })
    // Not taken from the page, which may still show the previous layout.
    const expected = logicalSizes.map(sizes => sizes.map(size => size * stageScale(screen) * deviceScaleFactor))
    const near = (sizes, index) => sizes.every((size, axis) => Math.abs(size - expected[index][axis]) <= 1)
    const settled = canvases => canvases.length === CANVAS_KEYS.length
      && canvases.every(({ shown, pixels }, index) => near(shown, index) && near(pixels, index))
    const deadline = Date.now() + 5000
    let canvases = await measure()
    while (!settled(canvases) && Date.now() < deadline) {
      await page.waitForTimeout(50)
      canvases = await measure()
    }
    if (!settled(canvases))
      throw new Error(`[${label}] Model canvases do not match the screen: ${JSON.stringify({ expected, canvases })}`)
    await waitUntilAllCanvasesReady(page, 200)
    // `page.screenshot` would go back to the pixel ratio of the context.
    const screenshot = path.join(outputDir, `scene-${label}.png`)
    const { data } = await session.send('Page.captureScreenshot', { format: 'png' })
    await fsPromises.writeFile(screenshot, data, 'base64')
    results.push({ screen: label, canvasPixels: canvases.map(({ pixels }) => pixels.join('x')), screenshot })
  }
  await session.send('Emulation.clearDeviceMetricsOverride')
  await session.detach()
  return results
}

async function main() {
  await fsPromises.mkdir(outputDir, { recursive: true })

  const viteBin = path.resolve(exampleDir, 'node_modules/.bin/vite')
  const preview = spawn(viteBin, ['preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], {
    cwd: exampleDir,
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  const previewLogs = []
  preview.stdout.on('data', chunk => previewLogs.push(chunk.toString()))
  preview.stderr.on('data', chunk => previewLogs.push(chunk.toString()))

  const executablePath = resolveBrowserExecutable()
  let browser

  try {
    await waitForServer(BASE_URL)

    browser = await chromium.launch({
      ...(executablePath ? { executablePath } : {}),
      headless: true,
      args: [
        '--enable-webgl',
        '--ignore-gpu-blocklist',
      ],
    })

    const context = await browser.newContext({
      viewport: { width: 1600, height: 960 },
      deviceScaleFactor: 1,
    })
    const page = await context.newPage()

    const pageErrors = []
    const consoleMessages = []
    const consoleErrors = []
    page.on('pageerror', err => pageErrors.push(err.message))
    page.on('console', (msg) => {
      consoleMessages.push(`[${msg.type()}] ${msg.text()}`)
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text())
      }
    })
    page.on('requestfailed', (req) => {
      consoleErrors.push(`requestfailed ${req.url()}: ${req.failure()?.errorText || 'unknown'}`)
    })
    page.on('response', (res) => {
      if (res.status() >= 400) {
        consoleErrors.push(`HTTP ${res.status()} ${res.url()}`)
      }
    })

    await page.goto(BASE_URL, { waitUntil: 'networkidle' })
    try {
      await waitUntilAllCanvasesReady(page, 2000, 12_000)
    }
    catch (err) {
      const diag = await page.evaluate(() => ({
        status: document.getElementById('status')?.textContent ?? null,
        hasDemo: Boolean(window.__quaDemo),
        canvases: window.__quaDemo?.inspectCanvasStats?.() ?? [...document.querySelectorAll('canvas')].map(c => ({
          attrs: Object.fromEntries([...c.attributes].map(a => [a.name, a.value])),
          width: c.width,
          height: c.height,
        })),
      })).catch(e => ({ evalError: String(e) }))
      throw new Error(`${err.message}\nDiagnostics: ${JSON.stringify(diag, null, 2)}\nConsole:\n${consoleMessages.join('\n')}\nPageErrors:\n${pageErrors.join('\n')}`)
    }
    await page.waitForTimeout(450)

    const initialStats = await page.evaluate(() => window.__quaDemo.inspectCanvasStats())
    assertCanvasStats(initialStats, 'initial')
    const initialShot = path.join(outputDir, 'scene-initial.png')
    await page.screenshot({ path: initialShot })

    // Test interactive expression + composite Spine outfit + lip-sync dialogue switch
    await page.evaluate(async () => {
      await window.__quaDemo.haruExpression('surprised')
      await window.__quaDemo.minaOutfit('dress')
      await window.__quaDemo.speakMina('Testing Mina dress outfit, multi-track blend, and live Spine lip-sync!')
    })
    await page.waitForTimeout(450)

    const afterOutfit = await page.evaluate(() => window.__quaDemo.inspectState())
    assertCanvasStats(afterOutfit.canvases, 'after-outfit')
    const haruChar = afterOutfit.characters.find(c => c.id === 'haru')
    const minaChar = afterOutfit.characters.find(c => c.id === 'mina')
    if (haruChar?.expression !== 'surprised') {
      throw new Error(`Expected haru.expression="surprised", got "${haruChar?.expression}"`)
    }
    if (minaChar?.expression !== 'dress') {
      throw new Error(`Expected mina.expression="dress", got "${minaChar?.expression}"`)
    }

    // Test real WebGL non-looping completion events (`wait: true`)
    const spineJumpResult = await page.evaluate(() => window.__quaDemo.spineboyJump())
    const haruTapResult = await page.evaluate(() => window.__quaDemo.haruTapMotion())
    if (!spineJumpResult?.playbackId || !haruTapResult?.playbackId) {
      throw new Error('Expected wait=true motion/animation playback results with playbackId')
    }
    await page.waitForTimeout(300)

    const actionStats = await page.evaluate(() => window.__quaDemo.inspectCanvasStats())
    assertCanvasStats(actionStats, 'action')
    const actionShot = path.join(outputDir, 'scene-action.png')
    await page.screenshot({ path: actionShot })

    // Test Save -> Clear -> Load restoration across both Live2D and Spine plugins
    const saveReload = await page.evaluate(() => window.__quaDemo.saveAndReloadTest())
    if (saveReload.beforeCount !== 4 || saveReload.clearedCount !== 0) {
      throw new Error(`Unexpected save/clear counts: ${JSON.stringify(saveReload)}`)
    }
    await waitUntilAllCanvasesReady(page)
    await page.waitForTimeout(450)
    const reloadedState = await page.evaluate(() => window.__quaDemo.inspectState())
    const reloadedStats = reloadedState.canvases
    assertCanvasStats(reloadedStats, 'reloaded')
    if (reloadedState.characters.find(c => c.id === 'haru')?.expression !== 'surprised') {
      throw new Error('Expected haru.expression="surprised" after save/load restore')
    }
    if (reloadedState.characters.find(c => c.id === 'mina')?.expression !== 'dress') {
      throw new Error('Expected mina.expression="dress" after save/load restore')
    }
    const reloadedShot = path.join(outputDir, 'scene-reloaded.png')
    await page.screenshot({ path: reloadedShot })

    const density = await checkCanvasDensity(page)

    if (pageErrors.length > 0 || consoleErrors.length > 0) {
      throw new Error(`Browser errors detected:\npageErrors=${JSON.stringify(pageErrors)}\nconsoleErrors=${JSON.stringify(consoleErrors)}`)
    }

    console.log(JSON.stringify({
      ok: true,
      executablePath: executablePath || 'playwright-bundled',
      initialCanvases: initialStats,
      actionCanvases: actionStats,
      reloadedCanvases: reloadedStats,
      spineJumpResult,
      haruTapResult,
      saveReload,
      density,
      screenshots: [initialShot, actionShot, reloadedShot],
    }, null, 2))
  }
  catch (error) {
    console.error('Preview server output:\n', previewLogs.join(''))
    throw error
  }
  finally {
    if (browser) {
      await browser.close().catch(() => {})
    }
    preview.kill('SIGTERM')
  }
}

await main()
