import type { HermesAotSdk } from '../production/hermes-bytecode'
import { cp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { compileHermesBytecode, hostRustTarget, verifyHermesAotSdk } from '../production/hermes-bytecode'
import { buildRunner } from '../production/process'

/**
 * JavaScript engine of a Godot or Unity project. `hermes` is the default on every system, so games
 * behave as they do on Native. `quickjs` needs no SDK, but sorts and formats some text differently.
 */
export type QuaSceneJsEngine = 'hermes' | 'quickjs'

export interface SceneVm {
  engine: QuaSceneJsEngine
  /** Name shown in generated documents. */
  label: string
  /** The game program inside the `qua` folder. */
  program: 'runtime.hbc' | 'runtime.js'
  /** Cargo settings for the native library of the host. */
  cargo: { features: string[], env: NodeJS.ProcessEnv }
  sdk?: HermesAotSdk
}

export function normalizeSceneJsEngine(value: unknown, field: string, issues: string[]): QuaSceneJsEngine {
  if (value === undefined || value === 'hermes' || value === 'quickjs')
    return value ?? 'hermes'
  issues.push(`${field} must be hermes or quickjs.`)
  return 'hermes'
}

/** Resolves the engine and checks the Hermes SDK before any slow build step. */
export async function resolveSceneVm(root: string, engine: QuaSceneJsEngine): Promise<SceneVm> {
  if (engine === 'quickjs')
    return { engine, label: 'QuickJS (rquickjs 0.15.0)', program: 'runtime.js', cargo: { features: ['quickjs'], env: {} } }
  const sdk = await verifyHermesAotSdk(root, [hostRustTarget()], process.env).catch((error) => {
    throw new Error(`${error.message}\nTo build without Hermes, set build.jsEngine to quickjs.`)
  })
  return {
    engine,
    label: 'Hermes bytecode',
    program: 'runtime.hbc',
    cargo: { features: ['hermes'], env: { QUA_HERMES_AOT_SDK_DIR: sdk.sdkDir } },
    sdk,
  }
}

/** Replaces `runtime.js`, and its source map if it has one, with bytecode when the project uses Hermes. */
export async function compileSceneProgram(vm: SceneVm, options: { root: string, directory: string, signal?: AbortSignal, onLog?: (text: string) => void }): Promise<void> {
  if (vm.engine !== 'hermes')
    return
  const source = join(options.directory, 'runtime.js')
  const sourceMap = `${source}.map`
  const mapped = await stat(sourceMap).then(() => true, () => false)
  await compileHermesBytecode({
    root: options.root,
    jsSourcePath: source,
    hbcOutputPath: join(options.directory, vm.program),
    // The hosts never interrupt JavaScript, so it can do without the checks for that.
    breakChecks: false,
    sourceMapPath: mapped ? sourceMap : undefined,
    env: { ...process.env, ...vm.cargo.env },
    run: buildRunner(options.directory, process.env, options.signal, options.onLog),
  })
  await rm(source)
  await rm(sourceMap, { force: true })
}

/**
 * Copies the VM crates next to a generated host crate, whose manifest is rewritten to use them,
 * and the Hermes library for this computer when the project uses Hermes.
 */
export async function vendorSceneVm(vm: SceneVm, hostPackage: string, hostCrate: string): Promise<void> {
  const sceneVm = resolve(hostPackage, '../scene-runtime/native')
  const hermes = resolve(hostPackage, '../../native/crates/quajs_hermes')
  const vendored = { sceneVm: join(hostCrate, 'vendor/quajs_scene_vm'), hermes: join(hostCrate, 'vendor/quajs_hermes') }
  for (const [from, to, files] of [
    [sceneVm, vendored.sceneVm, ['Cargo.toml', 'build.rs', 'src']],
    [hermes, vendored.hermes, ['Cargo.toml', 'build.rs', 'aot-hermes.json', 'include', 'src', 'THIRD-PARTY-NOTICES.md']],
  ] as const) {
    await mkdir(to, { recursive: true })
    for (const file of files)
      await cp(join(from, file), join(to, file), { recursive: true })
  }
  await replaceInFile(join(vendored.sceneVm, 'Cargo.toml'), '../../../native/crates/quajs_hermes', '../quajs_hermes')
  await replaceInFile(join(hostCrate, 'Cargo.toml'), '../../scene-runtime/native', 'vendor/quajs_scene_vm')
  if (!vm.sdk)
    return
  // Lets `cargo build` in the generated project run the shipped bytecode without this checkout.
  await replaceInFile(join(hostCrate, 'Cargo.toml'), 'default = [ "quickjs" ]', 'default = [ "hermes" ]')
  const { sdkDir, manifest } = vm.sdk
  const target = hostRustTarget()
  const sdk = join(vendored.hermes, 'sdk')
  await cp(join(sdkDir, 'include'), join(sdk, 'include'), { recursive: true })
  await cp(join(sdkDir, 'lib', target), join(sdk, 'lib', target), { recursive: true })
  await writeFile(join(sdk, 'sdk-manifest.json'), `${JSON.stringify({ ...manifest, targets: { [target]: manifest.targets[target] } }, null, 2)}\n`)
}

/** Licence texts that must accompany the native library. */
export async function writeSceneVmNotices(vm: SceneVm, hostPackage: string, destination: string): Promise<void> {
  const file = vm.engine === 'hermes' ? '../../native/crates/quajs_hermes/THIRD-PARTY-NOTICES.md' : '../scene-runtime/native/THIRD-PARTY-NOTICES.md'
  await cp(resolve(hostPackage, file), destination)
}

async function replaceInFile(path: string, original: string, replacement: string): Promise<void> {
  const text = await readFile(path, 'utf8')
  if (!text.includes(original))
    throw new Error(`${path} no longer contains ${original}`)
  await writeFile(path, text.replace(original, replacement))
}
