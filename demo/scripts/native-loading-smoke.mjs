/** Cold startup may present a loader or go straight to the first complete menu. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const output = resolve(root, '.generated/qa/native-loading')
await mkdir(output, { recursive: true })
process.env.QUA_NATIVE_RENDERER_CONTROL = '127.0.0.1:4792'
const { NativeCdpClient, clickCommandCenter } = await import('./native-control.mjs')
const child = spawn(process.execPath, ['--experimental-strip-types', 'scripts/native-dev.mjs'], {
  cwd: root,
  detached: true,
  stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, QUA_NATIVE_EDITOR_FAST_REBUILD: '1', QUA_NATIVE_EDITOR_MANAGED_RELOAD: '1', QUA_NATIVE_LOG: 'debug' },
})
let log = ''
function appendLog(chunk) {
  log += chunk
}
child.stdout.on('data', appendLog)
child.stderr.on('data', appendLog)
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
function completedPreparation() {
  for (const match of log.matchAll(/dispatch asset-loading\/renderer-progress payload=(\{[^\n]*\})/g)) {
    const update = JSON.parse(match[1])
    if (!update.error && !update.handoffPending && update.total > 0 && update.completed === update.total)
      return update
  }
}
let client
try {
  // Packaging video and waiting for Cargo's build lock do not measure startup.
  // Start the shorter deadline when the actual application starts logging.
  const buildDeadline = Date.now() + 30 * 60_000
  let startupDeadline
  while (Date.now() < (startupDeadline ?? buildDeadline)) {
    if (!startupDeadline && log.includes('native logging initialized'))
      startupDeadline = Date.now() + 60_000
    assert(child.exitCode === null, `Native exited during startup:\n${log}`)
    if (!startupDeadline) {
      await pause(100)
      continue
    }
    client = new NativeCdpClient()
    try {
      await client.connect()
      break
    }
    catch {
      client.close()
      client = undefined
    }
    await pause(50)
  }
  assert(client, `${startupDeadline ? 'Native control' : 'Native build'} timed out:\n${log.slice(-1200)}`)
  const frames = []
  let menuFrames = 0
  while (Date.now() < startupDeadline && frames.length < 100 && menuFrames < 3) {
    const { commands } = await client.call('Qua.listCommands')
    if (!commands.length) {
      await pause(10)
      continue
    }
    const has = id => commands.some(command => command.id === id)
    const harbor = has('ui:asset-loading:loading-harbor')
    const destination = has('ui:demo-app-shell:native-main-menu-start')
    const loader = harbor && !destination
    const reveal = harbor && destination
    const menu = !harbor && destination
    assert(harbor || destination, `Startup exposed an empty/intermediate scene: ${commands.map(c => c.id)}`)
    if (loader)
      assert(has('ui:asset-loading:asset-loading-status') && has('ui:asset-loading:asset-loading-progress'))
    if (destination) {
      assert(completedPreparation(), 'Title drawn before GPU readiness')
      assert(has('ui:demo-title-art:native-title-background'), 'Menu is missing its painting')
    }
    const { data } = await client.call('Page.captureScreenshot', { format: 'png' })
    const name = `${String(frames.length).padStart(2, '0')}-${loader ? 'loading' : reveal ? 'reveal' : 'menu'}.png`
    await writeFile(resolve(output, name), Buffer.from(data, 'base64'))
    frames.push({ name, loader, reveal, menu, ids: commands.map(command => command.id) })
    if (menu)
      menuFrames++
  }
  const completed = completedPreparation()
  assert(completed, 'The renderer did not acknowledge GPU readiness')
  const checks = Array.from(log.matchAll(/dispatch asset-loading\/startup-check payload=(\{[^\n]*\})/g), match => JSON.parse(match[1]))
  assert.equal(new Set(checks.map(check => check.checkId)).size, checks.length, 'Duplicate Native startup strategy check')
  const { presented } = completed
  assert.equal(frames.some(frame => frame.reveal), presented, 'Only a presented loader should dissolve over the ready menu')
  assert.equal(log.includes('startup revealed loading scene'), presented, 'The GPU reply should reflect actual presentation')
  const titlePresented = log.includes('startup revealed Content')
  if (presented)
    assert(titlePresented, 'A visible loader must lead to a presented title')
  if (!titlePresented)
    console.warn('Captured offscreen commands only. Run native:e2e on a visible desktop to verify presentation.')
  assert.equal(menuFrames, 3, 'Loading must finish without user input')
  if (titlePresented) {
    // Exit through the game's own pipeline. A queued redraw after teardown
    // used to recreate the title music and font atlases just before exit.
    for (const button of ['main-menu-quit', 'quit-confirm-confirm']) {
      const id = `ui:demo-app-shell:native-${button}`
      await client.call('Qua.waitForCommand', { id, timeoutMs: 5000 })
      await clickCommandCenter(client, id)
    }
    const deadline = Date.now() + 10_000
    while (child.exitCode === null && Date.now() < deadline)
      await pause(50)
    assert.equal(child.exitCode, 0, `Native did not quit cleanly:\n${log.slice(-1000)}`)
    const record = log.match(/Qua native window smoke json: (\{[^\n]*\})/)
    assert(record, 'Missing the final window report')
    const report = JSON.parse(record[1])
    assert.equal(report.textureShutdownCount, 1)
    assert.equal(report.textureShutdownCleanupErrorCount, 0)
    assert.equal(report.textureShutdownFontAtlasErrorCount, 0)
    assert.equal(report.audioBackendActiveTrackCount, 0)
    assert.equal(report.videoBackendActiveStreamCount, 0)
  }
  assert(!log.includes('exited with an error'), log)
  await writeFile(resolve(output, 'frames.json'), JSON.stringify(frames, null, 2))
  console.warn(JSON.stringify({ presented, titlePresented, checks, loadingFrames: frames.filter(frame => frame.loader).length, revealFrames: frames.filter(frame => frame.reveal).length, menuFrames, output }))
}
finally {
  client?.close()
  if (child.exitCode === null && child.signalCode === null) {
    try {
      process.kill(-child.pid, 'SIGTERM')
    }
    catch {}
  }
  await writeFile(resolve(output, 'native.log'), log)
}
