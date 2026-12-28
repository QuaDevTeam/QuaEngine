import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import electron from 'electron'
import sharp from 'sharp'
import { closeTestEditor, editorTestApp, firstTestWindow, launchEditor } from './smoke-profile.mjs'

const project = await mkdtemp(join(tmpdir(), 'qua-model-assets-'))
let app
async function fixture(path, data) {
  const file = join(project, path)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, data)
}

try {
  await fixture('qua.project.json', JSON.stringify({ schemaVersion: 1, name: 'Model assets', bundleId: 'dev.qua.models', icons: { favicon: 'assets/tile.png' }, targets: { web: { enabled: true } } }))
  await fixture('package.json', JSON.stringify({ name: 'model-assets', scripts: { 'dev:web': 'vite' } }))
  // Only metadata, header bytes and a solid texture are needed for the asset browser.
  const texture = await sharp({ create: { width: 96, height: 64, channels: 4, background: '#284762' } }).png().toBuffer()
  await fixture('assets/tile.png', texture)
  await fixture('assets/live/alternate.model3.json', JSON.stringify({ Version: 2 }))
  await fixture('assets/live/face.model3.json', JSON.stringify({
    Version: 3,
    FileReferences: { Moc: 'face.moc3', Textures: ['../tile.png', 'missing.png'], Expressions: [{ Name: 'smile' }], Motions: { Idle: [], Wave: [] } },
  }))
  const header = Buffer.from([0x4D, 0x4F, 0x43, 0x33, 5])
  await fixture('assets/live/face.moc3', header)
  await fixture('assets/solo/valid.moc3', header)
  await fixture('assets/solo/broken.moc3', Buffer.alloc(8))
  await fixture('assets/solo/solo.skel', Buffer.alloc(256))
  await fixture('assets/spine/config.json', '{}')
  await fixture('assets/spine/alternate.atlas', '../tile.png\nsize: 96,64')
  await fixture('assets/spine/rig.json', JSON.stringify({ skeleton: { spine: '4.2' }, animations: { blink: {} } }))
  await fixture('assets/spine/rig.skel', Buffer.alloc(256))
  await fixture('assets/spine/rig.atlas', [
    '../tile.png',
    'size: 96,64',
    'pma: true',
    'left',
    '  bounds: 4,4,32,40',
    'right',
    '  xy: 48,4',
    '  size: 40,32',
    '  rotate: true',
    '',
    '../tile.png',
    'size: 96,64',
    'shade',
    '  bounds: 0,0,12,12',
  ].join('\n'))

  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  app = await launchEditor({ executablePath: electron, args: [editorTestApp, '--project', project], env, timeout: 60000 })
  const page = await firstTestWindow(app)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.locator('#files[data-project-name="Model assets"]').waitFor({ timeout: 60000 })
  await page.locator('#tab-assets').click()
  await page.locator('#asset-type').selectOption('model')
  await page.locator('#asset-count').filter({ hasText: /^10 个资源$/ }).waitFor()
  const preview = page.locator('#asset-details .asset-model-preview')
  async function select(path, expected) {
    await page.locator('#asset-search').fill(path.split('/').at(-1))
    const card = page.locator(`.asset-card[data-path="assets/${path}"]`)
    await card.click()
    await preview.getByText(expected, { exact: true }).waitFor({ timeout: 10000 })
    return card
  }
  async function popout(card, expected) {
    const opened = app.waitForEvent('window', { timeout: 15000 })
    await card.dblclick()
    const popup = await opened
    await popup.locator('.asset-model-popout').getByText(expected, { exact: true }).waitFor({ timeout: 10000 })
    const source = new URL(popup.url()).searchParams.get('src')
    assert.equal(await app.evaluate(async ({ net }, url) => (await net.fetch(url)).status, source), 403, 'Model bytes must require a local editor frame even with a valid session URL')
    const closed = popup.waitForEvent('close', { timeout: 10000 })
    await popup.keyboard.press('Escape').catch((error) => {
      if (!popup.isClosed())
        throw error
    })
    await closed
  }

  await select('live/face.model3.json', 'Cubism v3')
  await page.waitForFunction(() => document.querySelector('.asset-model-preview img')?.naturalWidth === 96)
  assert.deepEqual(await preview.locator('.asset-model-tags span').allTextContents(), ['Cubism v3', '1 贴图', '1 表情', '2 动作组'])
  assert.deepEqual(await preview.locator('.asset-model-chips span').allTextContents(), ['Idle', 'Wave'])
  await select('live/face.moc3', 'Cubism v3')
  await select('solo/broken.moc3', '无效 MOC3')
  await popout(await select('solo/valid.moc3', 'MOC3 v5'), 'MOC3 校验通过')
  await popout(await select('solo/solo.skel', 'Spine .skel'), '256 bytes')
  await select('spine/rig.skel', '2 图集页')
  await popout(await select('spine/rig.atlas', '3 区域'), '2 个图集页')
  await select('spine/rig.json', 'Spine 4.2')
  await preview.getByText('1 动画', { exact: true }).waitFor()
  const canvas = preview.locator('canvas[width="96"][height="64"]')
  const before = await canvas.screenshot()
  const region = preview.getByRole('button', { name: 'right', exact: true })
  await region.click()
  await preview.locator('button.is-selected').filter({ hasText: 'right' }).waitFor()
  assert.ok(!before.equals(await canvas.screenshot()), 'Selecting a rotated atlas region must change the preview pixels')
  await region.click()
  assert.ok(before.equals(await canvas.screenshot()), 'Clearing the region must restore the original preview')
  assert.deepEqual(errors, [])
  process.stdout.write('Model assets: Live2D metadata, texture, MOC3 headers, Spine atlas pixels, skeletons and popouts passed\n')
}
finally {
  await closeTestEditor(app)
  await rm(project, { recursive: true, force: true })
}
