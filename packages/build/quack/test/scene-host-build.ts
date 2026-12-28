import { execFile } from 'node:child_process'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { beforeAll } from 'vitest'

type SceneVm = 'hermes' | 'quickjs'
const run = promisify(execFile)
const repo = resolve(import.meta.dirname, '../../../..')

// Standalone and embedded fixtures link demo/node_modules. Share the plugin's
// Cargo target directory with the runner so QuickJS is only compiled once.
function cargoArgs(host: 'unity' | 'godot', engine: SceneVm) {
  const manifest = join(repo, 'packages/platform', `${host}-host`, 'runtime/Cargo.toml')
  const target = join(repo, 'demo/node_modules/.cache', `qua-${host}-runtime`)
  return ['--locked', '--manifest-path', manifest, '--target-dir', target, '--no-default-features', '--features', engine]
}

export function prepareSceneHost(host: 'unity' | 'godot', engine: SceneVm, hermesSdk?: string) {
  // Keep a cold toolchain build outside the deadlines for generation and playback.
  beforeAll(async () => {
    const args = ['build', ...cargoArgs(host, engine), '--lib']
    if (host === 'unity')
      args.push('--example', 'protocol-smoke')
    await run('cargo', args, {
      env: hermesSdk ? { ...process.env, QUA_HERMES_AOT_SDK_DIR: hermesSdk } : process.env,
      timeout: 300_000,
    })
  }, 310_000)
}

export function runUnityProtocol(engine: SceneVm, ...args: string[]) {
  return run('cargo', ['run', ...cargoArgs('unity', engine), '--example', 'protocol-smoke', '--', ...args], { timeout: 90_000, maxBuffer: 1024 * 1024 })
}
