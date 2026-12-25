import { execFileSync, spawn } from 'node:child_process'
import { cp, mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const demo = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const project = join(demo, 'dist/godot/workspace')
const godot = process.env.GODOT_BIN || (process.platform === 'darwin' ? '/Applications/Godot.app/Contents/MacOS/Godot' : 'godot')

function run(name) {
  return new Promise((resolve, reject) => {
    const child = spawn(godot, ['--headless', '--path', project, `res://.audio-smoke/${name}.tscn`], { stdio: 'inherit' })
    const timeout = setTimeout(() => {
      child.kill()
      reject(new Error(`Godot ${name} smoke timed out`))
    }, 60000)
    child.once('error', (error) => {
      clearTimeout(timeout)
      reject(error)
    })
    child.once('exit', (code) => {
      clearTimeout(timeout)
      code === 0 ? resolve() : reject(new Error(`Godot ${name} smoke exited ${code}`))
    })
  })
}

const fixture = join(project, '.audio-smoke')
await mkdir(fixture, { recursive: true })
try {
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', join(fixture, 'tone.mp3')], { stdio: 'inherit' })
  const names = ['audio-room', 'audio-effects']
  for (const name of names) {
    await cp(join(demo, `../packages/platform/godot-host/test/${name}-smoke.gd`), join(fixture, `${name}.gd`))
    await writeFile(join(fixture, `${name}.tscn`), `[gd_scene load_steps=2 format=3]\n[ext_resource type="Script" path="res://.audio-smoke/${name}.gd" id="1"]\n[node name="AudioSmoke" type="Control"]\nscript=ExtResource("1")\n`)
  }
  await Promise.all(names.map(run))
}
finally { await rm(fixture, { recursive: true, force: true }) }
