import type { QuaNativeDistributionPlatform } from '../project-native-distribution'
import type { BuildRunner } from './process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { arch as hostArch, platform as hostPlatform, tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import process from 'node:process'
import { buildRunner } from './process'
import { buildProductionVite } from './vite'

/** Must match `packages/native/crates/quajs_hermes/aot-hermes.json`. */
export const HERMES_AOT_PIN = {
  commit: 'd660d29e6a5cf6b861ccdae196684a9a4dea98af',
  hbcVersion: 100,
  runtimeVersion: 'hermes-static-d660d29e;hermes-aot-c-api-4;hbc-100',
  sourceArchiveSha256: 'ba26ab2c6ed61fcc5513b7fe34786bb39ad03a62373621ae18143c8239b05244',
}

export interface HermesAotSdk {
  sdkDir: string
  hermescPath: string
  /** Contents of `sdk-manifest.json`. */
  manifest: Record<string, any>
}

export interface BuildNativeHermesBytecodeOptions {
  root: string
  viteConfig: string
  stageDir: string
  /** Rust targets that will link the Hermes runtime. Their SDK slices are checked before compiling. */
  rustTargets: string[]
  /** Makes errors name the original files and lines, and lets an editor preview the app. */
  development?: boolean
  env: NodeJS.ProcessEnv
  run: BuildRunner
}

export interface NativeHermesBytecode {
  bytecodePath: string
  sha256: string
  dependencies: string[]
  sdkDir: string
}

/** The Hermes SDK is missing, outdated or damaged on this computer. */
export class HermesSdkError extends Error {}

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

async function isFile(path: string): Promise<boolean> {
  return await stat(path).then(info => info.isFile()).catch(() => false)
}

async function matchesSha256(path: string, expected: unknown): Promise<boolean> {
  return await isFile(path) && sha256(await readFile(path)) === expected
}

/** The Rust target of the computer that runs this build. */
export function hostRustTarget(): string {
  return resolveNativeRustTarget(hostPlatform() === 'darwin' ? 'macos' : hostPlatform() === 'win32' ? 'windows' : 'linux')
}

export function resolveNativeRustTarget(platform: QuaNativeDistributionPlatform): string {
  const cpu = hostArch() === 'arm64' ? 'aarch64' : 'x86_64'
  switch (platform) {
    case 'macos':
      return `${cpu}-apple-darwin`
    case 'ios':
      return 'aarch64-apple-ios'
    case 'ios-simulator':
      return cpu === 'aarch64' ? 'aarch64-apple-ios-sim' : 'x86_64-apple-ios'
    case 'android':
      return 'aarch64-linux-android'
    case 'windows':
      return 'x86_64-pc-windows-msvc'
    case 'linux':
      return `${cpu}-unknown-linux-gnu`
  }
}

async function resolveHermesAotSdkDir(root: string, env: NodeJS.ProcessEnv): Promise<string> {
  const explicit = env.QUA_HERMES_AOT_SDK_DIR?.trim()
  if (explicit)
    return resolve(root, explicit)
  let current = resolve(root)
  while (true) {
    const candidate = join(current, '.local/hermes-aot')
    if (await isFile(join(candidate, 'sdk-manifest.json')))
      return candidate
    const parent = dirname(current)
    if (parent === current)
      break
    current = parent
  }
  throw new HermesSdkError(
    'Missing Hermes AOT SDK. Run `python3 packages/native/sdk/prepare-hermes-aot.py .local/hermes-aot` and set QUA_HERMES_AOT_SDK_DIR (or place it at .local/hermes-aot).',
  )
}

/** Locates the pinned SDK and verifies its compiler and the runtime slices for `rustTargets`. */
export async function verifyHermesAotSdk(
  root: string,
  rustTargets: string[],
  env: NodeJS.ProcessEnv,
): Promise<HermesAotSdk> {
  const sdkDir = await resolveHermesAotSdkDir(root, env)
  const manifestPath = join(sdkDir, 'sdk-manifest.json')
  if (!await isFile(manifestPath))
    throw new HermesSdkError(`Hermes AOT SDK manifest was not found at ${manifestPath}.`)
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as Record<string, any>
  if (
    manifest.commit !== HERMES_AOT_PIN.commit
    || manifest.sourceArchiveSha256 !== HERMES_AOT_PIN.sourceArchiveSha256
    || manifest.runtimeVersion !== HERMES_AOT_PIN.runtimeVersion
    || Number(manifest.hbcVersion) !== HERMES_AOT_PIN.hbcVersion
  ) {
    throw new HermesSdkError(
      `Hermes AOT SDK at ${sdkDir} is "${manifest.runtimeVersion}", but this version of Quack needs "${HERMES_AOT_PIN.runtimeVersion}". Re-run prepare-hermes-aot.py.`,
    )
  }

  const hermescPath = join(sdkDir, 'bin', `hermesc${hostPlatform() === 'win32' ? '.exe' : ''}`)
  if (!await matchesSha256(hermescPath, manifest.hermescSha256))
    throw new HermesSdkError(`Hermes hermesc binary failed SHA-256 verification at ${hermescPath}.`)

  const missing = rustTargets.filter(target => !manifest.targets?.[target])
  if (missing.length > 0) {
    throw new HermesSdkError(
      `Hermes AOT SDK at ${sdkDir} has no staged slice for ${missing.join(', ')}. Run \`python3 packages/native/sdk/prepare-hermes-aot.py ${sdkDir} --targets ${missing.join(' ')}\`.`,
    )
  }
  for (const target of rustTargets) {
    const slice = manifest.targets[target]
    for (const file of ['vmArchive', 'jsiArchive', 'configHeader']) {
      if (typeof slice[file] !== 'string' || !await matchesSha256(join(sdkDir, slice[file]), slice[`${file}Sha256`]))
        throw new HermesSdkError(`Hermes target artifact ${file} (${target}) failed SHA-256 verification.`)
    }
  }
  return { sdkDir, hermescPath, manifest }
}

async function runHermesc(sdk: HermesAotSdk, source: string, output: string, env: NodeJS.ProcessEnv, run: BuildRunner, { breakChecks = true, sourceMapPath }: { breakChecks?: boolean, sourceMapPath?: string } = {}): Promise<void> {
  // Bytecode records the source path as given, so a relative one keeps local paths out and
  // builds reproducible.
  await run(
    sdk.hermescPath,
    ['-O', '-w', '-Xes6-block-scoping', '-Xasync-generators', ...(breakChecks ? ['-emit-async-break-check'] : []), ...(sourceMapPath ? [`-source-map=${sourceMapPath}`] : []), '-emit-binary', '-out', output, basename(source)],
    env,
    dirname(source),
  )
}

/** Compiles the resident app into one bytecode file, which is the same for every target. */
export async function buildNativeHermesBytecode(options: BuildNativeHermesBytecodeOptions): Promise<NativeHermesBytecode> {
  const { root, env, run } = options
  const sdk = await verifyHermesAotSdk(root, [...new Set(options.rustTargets)], env)
  const workDir = join(options.stageDir, 'app-bytecode')
  await mkdir(workDir)
  const graphFile = join(workDir, 'graph.json')
  const entry = 'app.cjs'
  await buildProductionVite(root, options.viteConfig, join(workDir, 'js'), graphFile, run, entry, options.development)

  // The module object is the script's completion value, which the host registers as the app.
  const source = join(workDir, 'app.js')
  await writeFile(source, `(function (exports, require, module) {
"use strict";
${await readFile(join(workDir, 'js', entry), 'utf8')}
return module.exports;
}).apply(undefined, ((module) => [module.exports, (id) => { throw new Error('Unbundled native app import: ' + id); }, module])({ exports: {} }));
`)
  let sourceMapPath: string | undefined
  if (options.development) {
    const map = JSON.parse(await readFile(join(workDir, 'js', `${entry}.map`), 'utf8'))
    sourceMapPath = `${source}.map`
    await writeFile(sourceMapPath, JSON.stringify({
      ...map,
      sources: map.sources.map((file: string) => relative(root, resolve(workDir, 'js', file))),
      // Each semicolon skips a line that the wrapper above adds before the app.
      mappings: `;;${map.mappings}`,
    }))
  }
  const bytecodePath = join(workDir, 'app.hbc')
  await runHermesc(sdk, source, bytecodePath, env, run, { sourceMapPath })
  return {
    bytecodePath,
    sha256: sha256(await readFile(bytecodePath)),
    dependencies: JSON.parse(await readFile(graphFile, 'utf8')),
    sdkDir: sdk.sdkDir,
  }
}

/** Compiles the Native app for a development window, which runs it on the engine that releases use. */
export async function buildQuaProjectNativeDevelopmentBytecode(options: {
  cwd: string
  viteConfig: string
  outputPath: string
  onLog?: (text: string) => void
  signal?: AbortSignal
}): Promise<{ bytecodePath: string, sdkDir: string }> {
  const root = resolve(options.cwd)
  const bytecodePath = resolve(root, options.outputPath)
  const stageDir = await mkdtemp(join(tmpdir(), 'qua-native-dev-'))
  try {
    const built = await buildNativeHermesBytecode({
      root,
      viteConfig: resolve(root, options.viteConfig),
      stageDir,
      rustTargets: [hostRustTarget()],
      development: true,
      env: process.env,
      run: buildRunner(root, process.env, options.signal, options.onLog),
    })
    await mkdir(dirname(bytecodePath), { recursive: true })
    await copyFile(built.bytecodePath, bytecodePath)
    return { bytecodePath, sdkDir: built.sdkDir }
  }
  finally {
    await rm(stageDir, { recursive: true, force: true })
  }
}

/** Compiles one self-contained script, such as a runtime package module or a scene runtime. */
export async function compileHermesBytecode(options: {
  root: string
  jsSourcePath: string
  hbcOutputPath: string
  /** Lets the host stop code that exceeds its time limit. On unless disabled. */
  breakChecks?: boolean
  /** Makes stack traces name the original files and lines instead of the bundled script. */
  sourceMapPath?: string
  env: NodeJS.ProcessEnv
  run: BuildRunner
}): Promise<{ hbcVersion: number, sha256: string }> {
  const sdk = await verifyHermesAotSdk(options.root, [], options.env)
  await runHermesc(sdk, options.jsSourcePath, options.hbcOutputPath, options.env, options.run, options)
  return {
    hbcVersion: HERMES_AOT_PIN.hbcVersion,
    sha256: sha256(await readFile(options.hbcOutputPath)),
  }
}
