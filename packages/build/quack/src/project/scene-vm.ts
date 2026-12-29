import type { HermesAotSdk } from '../production/hermes-bytecode'
import { cp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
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
 * Copy the complete source shipped by the selected npm host. Compile at the stable
 * package path so Cargo reuses its cache between atomic project generations.
 */
export async function copySceneRuntime(vm: SceneVm, hostPackage: string, hostCrate: string): Promise<string> {
  const source = join(hostPackage, 'dist/runtime')
  await cp(source, hostCrate, {
    recursive: true,
    filter: path => !['target', 'sdk'].includes(basename(path)),
  })
  const crate = vm.engine === 'hermes' ? 'quajs_hermes' : 'quajs_scene_vm'
  await cp(join(hostCrate, 'vendor', crate, 'THIRD-PARTY-NOTICES.md'), join(dirname(hostCrate), 'THIRD-PARTY-NOTICES.md'))
  if (vm.sdk)
    await copyHermesSdk(vm.sdk, hostCrate)
  return join(source, 'Cargo.toml')
}

async function copyHermesSdk({ sdkDir, manifest }: HermesAotSdk, hostCrate: string): Promise<void> {
  // Lets `cargo build` in the generated project run the shipped bytecode without this checkout.
  await replaceInFile(join(hostCrate, 'Cargo.toml'), 'default = [ "quickjs" ]', 'default = [ "hermes" ]')
  const target = hostRustTarget()
  const sdk = join(hostCrate, 'vendor/quajs_hermes/sdk')
  await cp(join(sdkDir, 'include'), join(sdk, 'include'), { recursive: true })
  await cp(join(sdkDir, 'lib', target), join(sdk, 'lib', target), { recursive: true })
  await writeFile(join(sdk, 'sdk-manifest.json'), `${JSON.stringify({ ...manifest, targets: { [target]: manifest.targets[target] } }, null, 2)}\n`)
}

async function replaceInFile(path: string, original: string, replacement: string): Promise<void> {
  const text = await readFile(path, 'utf8')
  if (!text.includes(original))
    throw new Error(`${path} no longer contains ${original}`)
  await writeFile(path, text.replace(original, replacement))
}
