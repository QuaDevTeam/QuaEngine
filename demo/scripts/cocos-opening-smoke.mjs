import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { chromium } from 'playwright'
import { readCocosSnapshot } from './cocos-observations.mjs'
import { createCocosArtifactServer } from './cocos-static-server.mjs'

const workspace = resolve(process.env.QUA_COCOS_WORKSPACE || 'dist/cocos/workspace')
const server = createCocosArtifactServer(resolve(workspace, 'build/web-desktop'))
await new Promise(ready => server.listen(0, '127.0.0.1', ready))
let browser
try {
  browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--enable-unsafe-swiftshader'] })
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(`http://127.0.0.1:${server.address().port}`, { waitUntil: 'domcontentloaded' })
  for (const [screen, loop] of [['opening', false], ['title', true]]) {
    await page.waitForFunction(({ screen, loop }) => globalThis.__QUA_COCOS__?.diagnostics().screen === screen
      && Array.from(document.querySelectorAll('video')).some(video => video.loop === loop && video.videoWidth > 0 && video.currentTime > 0.05), { screen, loop })
  }
  const snapshot = await page.evaluate(readCocosSnapshot)
  const button = snapshot.nodes.find(node => node.name === 'native-main-menu-config')?.actual
  assert(button, 'Settings button must be visible above the menu video')
  const container = snapshot.nodes.find(node => node.kind === 'root').actual
  const canvas = await page.locator('#GameCanvas').boundingBox()
  await page.mouse.click(
    canvas.x + (button.x + button.width / 2 - container.x) * canvas.width / snapshot.layout.containerWidth,
    canvas.y + (container.y + container.height - button.y - button.height / 2) * canvas.height / snapshot.layout.containerHeight,
  )
  await page.waitForFunction(() => globalThis.__QUA_COCOS__.diagnostics().screen === 'system')
  assert.deepEqual(errors, [])
  console.log('Cocos Creator played the opening, looped the menu video and opened settings')
}
finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
}
