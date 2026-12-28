import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import sharp from 'sharp'

// Run against a production build: vite preview --host 127.0.0.1 --port 4178.
const base = process.env.QUA_LOADING_TEST_URL || 'http://127.0.0.1:4178'
const output = new URL('../.generated/review/asset-loading/', import.meta.url)
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--no-proxy-server'] })
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'no-preference' })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  let downloads = 0
  let covers = 0
  let fail = true
  const archive = /\.(?:qpk|zip)(?:\?|$)/
  await context.route(archive, async (route) => {
    if (/\/loading\.[\w.-]+\.qpk$/.test(route.request().url())) {
      covers++
      return route.continue()
    }
    downloads++
    if (fail) {
      fail = false
      // Let the independent artwork request complete before interrupting the main pack.
      await page.waitForFunction(() => document.querySelector('[data-qui-id="loading-harbor"]')?.naturalWidth > 0)
      await route.abort('failed')
    }
    else {
      await route.continue()
    }
  })
  await page.addInitScript(() => {
    window.handoff = { blended: false, flashedBack: false, exposedMenu: false, lostArtwork: false, titleMoved: false }
    let started = false
    let coverUrl
    function frame() {
      const loader = document.querySelector('.qua-asset-loading')
      const title = document.querySelector('[data-qui-id="native-title-background"]')
      const cover = document.querySelector('[data-qui-id="loading-harbor"]')
      if (cover?.naturalWidth)
        coverUrl ??= cover.src
      if (loader && coverUrl && (cover?.src !== coverUrl || !cover.naturalWidth))
        window.handoff.lostArtwork = true
      if (loader)
        started = true
      if (started && !loader && document.querySelector('.qua-startup'))
        window.handoff.flashedBack = true
      if (loader && title) {
        const opacity = Number(getComputedStyle(loader).opacity)
        if (!document.getElementById('app').inert)
          window.handoff.exposedMenu = true
        if (title.naturalWidth && opacity > 0.1 && opacity < 0.9) {
          window.handoff.blended = true
          window.coverFade ??= loader.getAnimations()[0]
          const a = loader.querySelector('[data-qui-id="asset-loading-title"]').getBoundingClientRect()
          const b = document.querySelector('[data-qui-id="native-main-menu-title"]').getBoundingClientRect()
          if (Math.abs(a.left - b.left) > 1 || Math.abs(a.top - b.top) > 1)
            window.handoff.titleMoved = true
        }
      }
      if (!started || loader || !title)
        requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  })
  await page.goto(base)
  const scene = page.locator('.qua-asset-loading')
  const retry = scene.getByRole('button', { name: '重试' })
  const harbor = scene.locator('[data-qui-id="loading-harbor"]')
  const stage = scene.locator('[data-qui-id="asset-loading-root"]')
  await retry.waitFor({ state: 'visible' })
  await harbor.evaluate(image => image.decode())
  assert.equal(await scene.getAttribute('data-state'), 'error')
  assert.equal(await page.locator('#app').evaluate(element => element.inert), true)
  await page.keyboard.press('Tab')
  assert(await retry.evaluate(button => button === document.activeElement))
  assert.equal(await scene.getByRole('progressbar').count(), 0)
  await page.screenshot({ path: new URL('retry.png', output).pathname })
  for (const [width, height] of [[360, 780], [1600, 720], [1280, 800]]) {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const rect = await stage.boundingBox()
    assert(rect && Math.abs(rect.width / rect.height - 16 / 9) < 0.001)
    assert(Math.abs(rect.x * 2 + rect.width - width) < 1 && Math.abs(rect.y * 2 + rect.height - height) < 1)
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (width === 360)
      await page.screenshot({ path: new URL('retry-phone.png', output).pathname })
  }
  const cdp = await context.newCDPSession(page)
  await cdp.send('Network.enable')
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 100, downloadThroughput: 16 * 1024 * 1024, uploadThroughput: -1 })
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => {
    const progress = document.querySelector('[data-qui-id="asset-loading-progress"]')
    const detail = document.querySelector('[data-qui-id="asset-loading-detail"]')
    const scene = document.querySelector('.qua-asset-loading')
    const value = Number(progress?.getAttribute('aria-valuenow'))
    // Vite preview sends gzip/chunked responses without Content-Length.
    return scene?.dataset.phase === 'downloading' && (
      (value > 0 && value < 0.8 && detail?.textContent.endsWith('%'))
      || (progress && !progress.hasAttribute('aria-valuenow') && /[1-9][\d.]* MB/.test(detail?.textContent))
    )
  })
  assert.equal(await scene.getByRole('progressbar', { name: '正在下载资源' }).count(), 1)
  assert.equal(await retry.count(), 0)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  assert.equal(await scene.evaluate(el => el.getAnimations({ subtree: true }).length), 0)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.waitForFunction(() => document.getAnimations().some(animation => animation.animationName === 'signal-level'))
  await harbor.evaluate(image => Promise.all(image.getAnimations().map(animation => animation.finished)))
  const capture = await page.screenshot({ path: new URL('downloading.png', output).pathname })
  const harborPixels = await sharp(capture).extract({ left: 760, top: 355, width: 480, height: 220 }).png().toBuffer()
  assert((await sharp(harborPixels).stats()).channels[0].stdev > 22, 'Port details must be painted, not just the fallback gradient')
  await scene.waitFor({ state: 'detached', timeout: 90_000 })
  await page.locator('.qua-renderer').waitFor({ timeout: 30_000 })
  assert.deepEqual(await page.evaluate(() => window.handoff), { blended: true, flashedBack: false, exposedMenu: false, lostArtwork: false, titleMoved: false })
  assert.equal(await page.evaluate(() => window.coverFade?.playState), 'idle', 'The reusable loading host must release its transparent end pose')
  assert.equal(await page.locator('#app').evaluate(element => element.inert), false)
  assert.equal(downloads, 2)
  assert.equal(covers, 1)
  await page.screenshot({ path: new URL('ready.png', output).pathname })
  // A new document and runtime retain IndexedDB; abort any archive fetch to prove
  // the second launch doesn't just happen to use the browser HTTP cache.
  await context.unroute(archive)
  await context.route(archive, async (route) => {
    downloads++
    await route.abort('failed')
  })
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.reload()
  await page.locator('.qua-renderer').waitFor({ timeout: 30_000 })
  await scene.waitFor({ state: 'detached' })
  assert.equal(await page.evaluate(() => window.handoff.blended), false)
  assert.equal(downloads, 2, 'Warm launch must not request any archive')
  assert.equal(await scene.count(), 0)
  await page.getByRole('button', { name: '从头开始', exact: true }).click()
  await page.waitForFunction(() => [...document.images].some(image => image.src.startsWith('blob:') && image.complete && image.naturalWidth > 0), undefined, { timeout: 30_000 })
  await page.screenshot({ path: new URL('cached-story.png', output).pathname })

  // Simulate an update where the main pack is still cached but the new cover is unavailable.
  await page.route('**/asset-manifest.json', async (route) => {
    const response = await route.fetch()
    const manifest = await response.json()
    manifest.loading.bundleIdentity.hash = '0'.repeat(64)
    await route.fulfill({ response, json: manifest })
  })
  const missingCover = page.waitForRequest(/\/loading\.[\w.-]+\.qpk$/)
  await page.reload()
  await missingCover
  await page.getByRole('button', { name: '从头开始', exact: true }).waitFor()
  assert.equal(await scene.count(), 0)
  assert.equal(downloads, 3, 'An optional cover failure must not trigger another main archive request')
  assert.deepEqual(errors, [])
  console.warn(JSON.stringify({ coldDownload: true, covers, retry: true, titleReveal: true, warmArchiveRequests: 0, missingCover: true, pageErrors: errors, output: output.pathname }))
  await context.close()
}
finally {
  await browser.close()
}
