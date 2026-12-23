/** Real Godot projection and Chromium CSS use identical synthetic pixels. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import sharp from 'sharp'

const demo = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const root = resolve(demo, '..')
const output = resolve(demo, '.generated/blur-smoke')
await mkdir(resolve(output, 'addons'), { recursive: true })
await cp(resolve(root, 'packages/platform/godot-host/addon'), resolve(output, 'addons/quaengine'), { recursive: true })
for (const name of ['blur', 'group', 'edge'])
  await cp(resolve(root, `packages/platform/godot-host/test/${name}-smoke.gd`), resolve(output, `${name}.gd`))
await writeFile(resolve(output, 'project.godot'), `config_version=5
[application]
config/name="QuaEngine blur regression"
run/main_scene="res://blur.tscn"
[display]
window/size/viewport_width=640
window/size/viewport_height=360
window/vsync/vsync_mode=0
[rendering]
renderer/rendering_method="gl_compatibility"
`)
for (const name of ['blur', 'group', 'edge'])
  await writeFile(resolve(output, `${name}.tscn`), `[gd_scene load_steps=2 format=3]\n[ext_resource type="Script" path="res://${name}.gd" id="1"]\n[node name="Smoke" type="Control"]\nscript=ExtResource("1")\n`)
let log = ''
function run(name) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(process.env.GODOT_BIN || (process.platform === 'darwin' ? '/Applications/Godot.app/Contents/MacOS/Godot' : 'godot'), ['--path', output, `res://${name}.tscn`])
    const timeout = setTimeout(() => {
      child.kill()
      reject(new Error(`Godot ${name} smoke timed out`))
    }, 60000)
    child.stdout.on('data', bytes => log += bytes)
    child.stderr.on('data', bytes => log += bytes)
    child.once('error', (error) => {
      clearTimeout(timeout)
      reject(error)
    })
    child.once('exit', (code) => {
      clearTimeout(timeout)
      code === 0 && !/ERROR:/.test(log) ? resolveRun() : reject(new Error(log))
    })
  })
}
try {
  await run('blur')
  await run('group')
  await run('edge')
}
finally {
  await writeFile(resolve(output, 'godot.log'), log)
}
const input = `data:image/png;base64,${(await readFile(resolve(output, 'input.png'))).toString('base64')}`
const browser = await chromium.launch({ channel: 'chrome' })
const cases = []
let edges
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 })
  for (const radius of [4, 12, 32, 64]) {
    for (const scale of [0.5, 1]) {
      const id = `${radius}-${scale.toFixed(1)}`
      await page.setContent(`<style>body{margin:0;background:black}img{position:absolute;inset:0;width:640px;height:360px}div{position:absolute;inset:0;backdrop-filter:blur(${radius * scale}px)}</style><img src="${input}"><div></div>`)
      await page.evaluate(async () => {
        await document.querySelector('img').decode()
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      })
      const reference = await page.screenshot({ path: resolve(output, `web-${id}.png`) })
      const godot = await sharp(resolve(output, `godot-${id}.png`)).removeAlpha().raw().toBuffer()
      const web = await sharp(reference).removeAlpha().raw().toBuffer()
      const errors = Array.from(godot, (value, index) => Math.abs(value - web[index])).sort((a, b) => a - b)
      const result = { radius, scale, mean: errors.reduce((sum, value) => sum + value, 0) / errors.length, p95: errors[Math.floor(errors.length * 0.95)], max: errors.at(-1) }
      cases.push(result)
      assert(result.mean < 1 && result.p95 <= 3 && result.max <= 6, `Blur differs from CSS: ${JSON.stringify(result)}`)
    }
  }
  const box = (x, y, width, height, degrees, css, inner = '') => `<div style="left:${x}px;top:${y}px;width:${width}px;height:${height}px;transform-origin:0 0;rotate:${degrees}deg;${css}">${inner}</div>`
  await page.setContent(`<style>body{margin:0;background:black}div{position:absolute;box-sizing:border-box}</style>${[
    box(60, 20, 160, 100, 10, 'background:#3366cc;border:6px solid white', box(34, 24, 60, 30, 0, 'background:#ffcc00')),
    box(280, 90, 140, 70, -20, 'background:linear-gradient(90deg,#ff3300,#ffffff)'),
    box(500, 40, 100, 80, 33, 'background:white'),
    box(60, 220, 120, 60, 0, 'background:#22aa66'),
    box(220, 220, 100, 60, 0, 'background:white'),
    box(400, 220, 100, 60, 0, 'background:#cc3344', box(10, 10, 30, 20, 0, 'background:white')),
  ].join('')}`)
  const web = await sharp(await page.screenshot({ path: resolve(output, 'web-edges.png') })).removeAlpha().raw().toBuffer()
  const godot = await sharp(resolve(output, 'godot-edges.png')).removeAlpha().raw().toBuffer()
  const differences = Array.from(godot, (value, index) => Math.abs(value - web[index]))
  const most = values => values.reduce((a, b) => Math.max(a, b), 0)
  // Rows below 200 hold the upright nodes, whose edges must stay sharp.
  edges = { max: most(differences), above64: differences.filter(value => value > 64).length, upright: most(differences.slice(200 * 640 * 3)) }
  assert(edges.above64 <= 60 && edges.upright <= 1, `Turned edges differ from CSS: ${JSON.stringify(edges)}`)
}
finally {
  await browser.close()
  await writeFile(resolve(output, 'report.json'), `${JSON.stringify({ method: 'Actual Godot scene_node projection versus Chromium backdrop-filter; includes stage scaling and teardown.', cases, edges }, null, 2)}\n`)
}
process.stdout.write(`${JSON.stringify({ output, cases, edges }, null, 2)}\n`)
