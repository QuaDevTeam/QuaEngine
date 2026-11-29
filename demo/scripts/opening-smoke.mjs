import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const browser = await chromium.launch()
try {
  for (const skip of [false, true]) {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(process.env.QUA_OPENING_TEST_URL ?? 'http://127.0.0.1:5173', { waitUntil: 'domcontentloaded' })
    await page.locator('main[data-screen="opening"]').waitFor()
    await page.waitForFunction(() => document.querySelector('video')?.currentTime > 0.1)
    if (skip)
      await page.getByText('跳过片头', { exact: true }).click()
    await page.locator('main[data-screen="title"]').waitFor()
    await page.waitForFunction(() => {
      const video = document.querySelector('video')
      return video?.loop && video.videoWidth > 0 && video.currentTime > 0.1
    })
    await page.getByText('设置', { exact: true }).click()
    await page.locator('main[data-screen="system"]').waitFor()
    assert.deepEqual(errors, [])
    console.log(skip ? 'Skipped opening and opened menu settings' : 'Finished opening and opened menu settings')
    await page.close()
  }
}
finally {
  await browser.close()
}
