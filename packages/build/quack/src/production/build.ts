import type { TargetBundleNativeRendererInfo, TargetBundleNativeRuntimeInfo } from '@quajs/native-contracts'
import type { NormalizedQuaProjectConfig } from '../project'
import type { QuaNativeDistributionPlatform } from '../project-native-distribution'
import type { NativeHermesAotBuildArtifact } from './aot'
import type { QuaProductionProgressListener } from './progress'
import { createHash, randomUUID } from 'node:crypto'
import { chmod, copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { platform as hostPlatform } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { createTargetCoreSelection } from '@quajs/native-contracts'
import { isQuaAudioPointer, parseQuaAudioPointer } from '@quajs/quaaudio/header'
import { QuackBundler } from '../core/bundler'
import { loadQuaProjectConfig } from '../project'
import { iconPng, writeLinuxLauncher, writeWindowsIcon } from '../project-icons'
import { createQuaProjectNativeArtifactPlans, emitQuaProjectNativeTargetBundleManifest } from '../project-native'
import { QUA_NATIVE_HERMES_AOT_CARGO_FEATURE, QUA_NATIVE_JSC_CARGO_FEATURE } from '../project-native-build'
import { resolveNativeDistributionJsExecution } from '../project-native-distribution'
import { emitQuaTargetBundleManifest } from '../project-target-bundle'
import { readQpkEntries, readQpkSummary } from '../qpk-reader'
import { WorkspaceManager } from '../workspace/workspace'
import { buildNativeHermesAotArchive, resolveNativeRustTarget } from './aot'
import { exportIosDeviceIpa } from './ios-export'
import { macosIcon, macosInfoPlist, signMacos } from './macos'
import { androidTools, buildAndroidApk, buildIosApp, IOS_DEPLOYMENT_TARGET } from './mobile'
import { buildRunner, productionEnvironment } from './process'
import { productionProgress } from './progress'
import { buildProductionVite } from './vite'

export interface QuaProductionBuildOptions {
  cwd: string
  target: 'web' | 'native'
  platform?: 'macos' | 'windows' | 'linux' | 'ios' | 'ios-simulator' | 'android'
  configPath?: string
  signal?: AbortSignal
  onLog?: (text: string) => void
  onProgress?: QuaProductionProgressListener
  env?: NodeJS.ProcessEnv
}
export interface QuaProductionBuildResult {
  target: 'web' | 'native'
  artifact: string
  manifest: string
  jsExecution?: 'aot' | 'jit'
  signing?: 'adhoc' | 'developer-id' | 'mac-app-store'
  notarized?: boolean
}
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

/** Build saved project sources. Staging/rename prevents failed builds replacing a release. */
export async function buildQuaProjectProduction(options: QuaProductionBuildOptions): Promise<QuaProductionBuildResult> {
  const progress = productionProgress(options.onProgress)
  progress('prepare', 'running')
  const root = resolve(options.cwd)
  const project = await loadQuaProjectConfig({ cwd: root, configPath: options.configPath })
  const env = productionEnvironment(options.env ?? process.env)
  const log = options.onLog ?? (() => {})
  const run = buildRunner(root, env, options.signal, log)
  options.signal?.throwIfAborted()
  if (options.target === 'web') {
    if (!project.targets.web.enabled)
      throw new Error('Web target is disabled.')
    const output = resolve(root, 'dist/web-production')
    await mkdir(output, { recursive: true })
    const stage = join(output, `.build-${randomUUID()}`)
    await mkdir(stage)
    try {
      const graph = join(stage, 'graph.json')
      const artifact = join(output, `${safeName(project.version)}-${Date.now()}`)
      const files = join(stage, 'site')
      progress('prepare', 'completed')
      progress('compile', 'running')
      log('Building Web (production)…\n')
      await buildProductionVite(root, undefined, files, graph, run)
      progress('compile', 'completed')
      progress('manifest', 'running')
      const dependencies: string[] = JSON.parse(await readFile(graph, 'utf8'))
      await emitQuaTargetBundleManifest({ artifactDir: files, expectedTarget: 'web', manifest: {
        schemaVersion: 1,
        profile: 'release',
        platform: 'web',
        app: { bundleId: project.bundleId, version: project.version, buildNumber: String(Date.now()) },
        ...createTargetCoreSelection('web'),
        dependencies,
        projectGraphs: [{ id: 'web.release.post-bundle', kind: 'post-bundle', references: dependencies }],
      } })
      progress('manifest', 'completed')
      progress('publish', 'running')
      options.signal?.throwIfAborted()
      await rename(files, artifact)
      progress('publish', 'completed')
      return { target: 'web', artifact, manifest: join(artifact, 'target-bundle-manifest.json') }
    }
    finally { await rm(stage, { recursive: true, force: true }) }
  }
  if (options.target !== 'native')
    throw new Error('Expected web or native production target.')
  const os = hostPlatform()
  const hostDesktop = os === 'darwin' ? 'macos' : os === 'win32' ? 'windows' : os
  const rawPlatform = options.platform ?? hostDesktop
  if (!isNativeDistributionPlatform(rawPlatform))
    throw new Error(`Unsupported native distribution platform: ${rawPlatform}`)
  const platform = rawPlatform
  const ios = platform === 'ios' || platform === 'ios-simulator'
  const android = platform === 'android'
  const portable = platform === 'windows' || platform === 'linux'
  if (portable && platform !== hostDesktop)
    throw new Error(`Build the ${platform} desktop application on a ${platform} host.`)
  if ((ios || platform === 'macos') && hostDesktop !== 'macos')
    throw new Error('Apple application distribution requires macOS with Xcode.')
  const native = project.targets.native
  const plan = createQuaProjectNativeArtifactPlans(project).find(plan => plan.platform === (ios ? 'ios' : platform) && plan.profile === 'release')
  if (!native || !plan)
    throw new Error(`Enable targets.native with platform ${ios ? 'ios' : platform} and profile release.`)
  if (ios || platform === 'macos')
    validateAppleMetadata(project)
  const jsExecution = resolveNativeDistributionJsExecution(platform, native.distribution)
  const sdk = android ? await androidTools(env, native.app, jsExecution) : undefined
  const build = native.build
  if (!build.cargoManifest || !build.viteConfig || !build.appAsset)
    throw new Error('Native production requires build.cargoManifest, build.viteConfig and build.appAsset in qua.project.yaml.')
  const hasRuntimeFeature = Boolean(
    build.cargoFeatures?.includes(QUA_NATIVE_JSC_CARGO_FEATURE)
    || build.cargoFeatures?.includes(QUA_NATIVE_HERMES_AOT_CARGO_FEATURE),
  )
  if (!build.cargoFeatures?.includes('native-window') || !hasRuntimeFeature)
    throw new Error('Native production requires cargoFeatures: [native-window, javascriptcore] (or hermes-aot).')
  const icon = plan.app.icon
  if (!icon || !await stat(resolve(root, icon)).then(file => file.isFile()).catch(() => false))
    throw new Error('Native production requires a local app.icon or icons.source file.')
  const artifact = resolve(root, platform === 'ios-simulator' ? `${plan.artifactDir}-simulator` : plan.artifactDir)
  if (await stat(artifact).catch(() => undefined))
    throw new Error(`Release already exists: ${artifact}. Increase app.version/buildNumber or remove that release deliberately.`)
  await mkdir(dirname(artifact), { recursive: true })
  const lock = `${artifact}.lock`
  await mkdir(lock) // Exclusive lock also protects concurrent editor/CLI builds.
  const stage = join(dirname(artifact), `.build-${randomUUID()}`)
  try {
    await mkdir(stage)
    const appName = portable ? 'Game' : `${safeName(project.name)}.app`
    const app = join(stage, appName)
    const resources = android ? join(stage, 'apk-assets/resources') : join(app, portable ? 'resources' : ios ? 'QuaContent' : 'Contents/Resources')
    const executable = join(app, portable ? (platform === 'windows' ? 'game.exe' : 'game') : ios ? 'game' : 'Contents/MacOS/game')
    await mkdir(resources, { recursive: true })
    if (!android)
      await mkdir(dirname(executable), { recursive: true })
    const graphPath = join(stage, 'graph.json')
    progress('prepare', 'completed')
    progress('compile', 'running')
    let aotArtifact: NativeHermesAotBuildArtifact | undefined
    let dependencies: string[]
    if (jsExecution === 'aot') {
      const rustTarget = resolveNativeRustTarget(platform)
      log(`Building native Static Hermes AOT application (${platform} / ${rustTarget})…\n`)
      aotArtifact = await buildNativeHermesAotArchive({
        root,
        viteConfig: resolve(root, build.viteConfig),
        stageDir: stage,
        platform,
        rustTarget,
        macosMinimumSystemVersion: native.distribution.macos?.minimumSystemVersion,
        iosDeploymentTarget: IOS_DEPLOYMENT_TARGET,
        androidCompileEnv: sdk?.compileEnv,
        env,
        run,
        signal: options.signal,
        log,
        onProgress: (completed, total) => {
          progress('compile', 'running', `AOT unit ${completed}/${total}`, { completed, total })
        },
      })
      dependencies = aotArtifact.dependencies
    }
    else {
      log('Building native JavaScriptCore application (production)…\n')
      await buildProductionVite(root, resolve(root, build.viteConfig), undefined, graphPath, run)
      dependencies = JSON.parse(await readFile(graphPath, 'utf8'))
    }
    progress('compile', 'completed')
    progress('bundle', 'running')
    const workspace = new WorkspaceManager(root)
    await workspace.loadConfig(build.workspaceConfig ? resolve(root, build.workspaceConfig) : undefined, { projectConfig: options.configPath })
    const deferredStartup = build.startupAssets !== undefined
    const startAssets = deferredStartup
      ? new Set(jsExecution === 'aot' ? build.startupAssets!.filter(path => path !== build.appAsset) : [build.appAsset, ...build.startupAssets!])
      : undefined
    const appAssetRelative = build.appAsset.replace(/^assets\//u, '')
    const startSource = join(stage, 'startup-source')
    const startupHashes = new Map<string, string>()
    const bundles: { file: string, sha256: string, deferred?: { name: string, paths: string[], texture?: string, version?: number, hash?: string, packageId?: string } }[] = []
    let hasApp = false
    const buildOrder = workspace.getBundlesBuildOrder()
    if (buildOrder.length + Number(Boolean(startAssets && startAssets.size > 0)) > 128)
      throw new Error('Native applications support up to 128 mounted QPKs including the startup QPK.')
    for (const [index, bundle] of buildOrder.entries()) {
      options.signal?.throwIfAborted()
      progress('bundle', 'running', bundle.displayName || bundle.name, { completed: index, total: buildOrder.length })
      log(`Bundling ${bundle.name}…\n`)
      const directory = join(stage, `bundle-${index}`)
      await mkdir(directory)
      const config = workspace.createBundleConfig(bundle.name)
      const bundleIgnore = jsExecution === 'aot'
        ? [...(config.ignore ?? []), build.appAsset, appAssetRelative, `**/${appAssetRelative}`]
        : config.ignore
      await new QuackBundler({
        ...config,
        ...(bundleIgnore ? { ignore: bundleIgnore } : {}),
        output: join(directory, 'content.qpk'),
        format: 'qpk',
        assetTargets: [],
        assetTarget: { ...plan.assetTarget, name: `native-${plan.platform}`, platform: 'native' },
        compression: { algorithm: 'none' },
        encryption: { enabled: false },
        versioning: { bundleVersion: 1, buildNumber: native.app.buildNumber, incrementVersion: false, versionFile: join(directory, 'version.json') },
      }).bundle(bundle.name, { allowEmpty: jsExecution === 'aot' })
      const files = (await readdir(directory)).filter(file => file.endsWith('.qpk'))
      if (files.length !== 1)
        throw new Error(`Expected one native QPK for ${bundle.name}.`)
      const source = join(directory, files[0])
      const summary = await readQpkSummary(source)
      if (summary.errors.length || summary.header.flags !== 0)
        throw new Error(`Native QPK is invalid: ${summary.errors.join('; ')}`)
      const containsAppAsset = summary.assets.some(asset => asset.path === build.appAsset)
      if (jsExecution === 'aot' && containsAppAsset)
        throw new Error(`Static Hermes AOT bundle ${bundle.name} must not retain plain-text ${build.appAsset}.`)
      hasApp ||= containsAppAsset
      const file = `content-${index}.qpk`
      await copyFile(source, join(resources, file))
      const deferred = deferredStartup
        ? {
            name: bundle.name,
            paths: summary.assets.map(asset => asset.path),
            texture: summary.manifest?.assetTarget?.nativeTextureFormat,
            version: summary.manifest?.bundleVersion,
            hash: summary.manifest?.merkleRoot,
            packageId: summary.manifest?.runtimePackage?.id,
          }
        : undefined
      if (startAssets && startAssets.size > 0) {
        const entries = summary.assets.filter(asset => startAssets.has(asset.path))
        const bankPaths = new Set<string>()
        for (const [path, bytes] of await readQpkEntries(source, entries)) {
          const destination = join(startSource, path.slice('assets/'.length))
          await mkdir(dirname(destination), { recursive: true })
          await writeFile(destination, bytes)
          startupHashes.set(path, sha256(bytes))
          if (isQuaAudioPointer(bytes)) {
            const ptr = parseQuaAudioPointer(bytes)
            const bankEntryPath = ptr.bankPath.startsWith('assets/') ? ptr.bankPath : `assets/${ptr.bankPath}`
            if (!startAssets.has(bankEntryPath)) {
              bankPaths.add(bankEntryPath)
            }
          }
        }
        if (bankPaths.size > 0) {
          const bankEntries = summary.assets.filter(asset => bankPaths.has(asset.path) && !startupHashes.has(asset.path))
          for (const [path, bytes] of await readQpkEntries(source, bankEntries)) {
            const destination = join(startSource, path.slice('assets/'.length))
            await mkdir(dirname(destination), { recursive: true })
            await writeFile(destination, bytes)
            startupHashes.set(path, sha256(bytes))
          }
        }
      }
      bundles.push({ file, sha256: sha256(await readFile(join(resources, file))), ...(deferred ? { deferred } : {}) })
      await rm(directory, { recursive: true })
      progress('bundle', 'running', bundle.displayName || bundle.name, { completed: index + 1, total: buildOrder.length })
    }
    if (jsExecution === 'jit' && !hasApp)
      throw new Error(`Native appAsset ${build.appAsset} was not emitted into any QPK.`)
    if (startAssets && startAssets.size > 0) {
      for (const path of startAssets) {
        if (!startupHashes.has(path))
          throw new Error(`Missing startup QPK member: ${path}`)
      }
      let startupName = 'qua-startup'
      while (buildOrder.some(bundle => bundle.name === startupName))
        startupName += '-startup'
      const directory = join(stage, 'startup-bundle')
      await new QuackBundler({ source: startSource, projectConfig: false, output: join(directory, 'startup.qpk'), format: 'qpk', solidAudio: false, qualixVideo: false, compression: { algorithm: 'none' }, versioning: { bundleVersion: 1, incrementVersion: false, versionFile: join(stage, 'startup-version.json') } }).bundle(startupName)
      const files = (await readdir(directory)).filter(path => path.endsWith('.qpk'))
      if (files.length !== 1)
        throw new Error('Expected one startup QPK.')
      const archive = join(directory, files[0])
      const actual = await readQpkSummary(archive)
      if (actual.errors.length || actual.assets.length !== startupHashes.size)
        throw new Error('Invalid startup QPK members.')
      for (const [path, bytes] of await readQpkEntries(archive, actual.assets)) {
        if (sha256(bytes) !== startupHashes.get(path))
          throw new Error(`Startup QPK member differs from its source: ${path}`)
      }
      await copyFile(archive, join(resources, 'startup.qpk'))
      bundles.push({ file: 'startup.qpk', sha256: sha256(await readFile(archive)) })
      await rm(startSource, { recursive: true })
      await rm(directory, { recursive: true })
    }
    progress('bundle', 'completed')
    const activeCargoFeatures = jsExecution === 'aot'
      ? [...new Set([...build.cargoFeatures!.filter(feature => feature !== QUA_NATIVE_JSC_CARGO_FEATURE), QUA_NATIVE_HERMES_AOT_CARGO_FEATURE])]
      : [...new Set([...build.cargoFeatures!.filter(feature => feature !== QUA_NATIVE_HERMES_AOT_CARGO_FEATURE), QUA_NATIVE_JSC_CARGO_FEATURE])]
    const compileEnv = {
      ...env,
      QUA_NATIVE_APP_NAME: project.name,
      QUA_NATIVE_BUNDLE_ID: native.app.bundleId,
      QUA_NATIVE_APP_VERSION: native.app.version,
      QUA_NATIVE_BUILD_NUMBER: native.app.buildNumber,
      ...(aotArtifact && { QUA_HERMES_AOT_SDK_DIR: aotArtifact.sdkDir }),
      ...(hostDesktop === 'macos' && { MACOSX_DEPLOYMENT_TARGET: native.distribution.macos?.minimumSystemVersion ?? '11.0' }),
    }
    const cargoArgs = ['build', '--release', '--manifest-path', resolve(root, build.cargoManifest), '-p', build.cargoPackage ?? 'quajs_native_app', '--features', [...new Set([...activeCargoFeatures, 'native-log-strip-release'])].join(','), '--message-format=json-render-diagnostics']
    const compile = async (environment: NodeJS.ProcessEnv, target?: string): Promise<string> => {
      const output = await run('cargo', [...cargoArgs, ...hostOrTargetArgs(target)], environment)
      const records = output.split('\n').flatMap((line) => {
        try {
          return [JSON.parse(line)]
        }
        catch { return [] }
      })
      const record = records.reverse().find(record => record.reason === 'compiler-artifact' && (target === 'aarch64-linux-android' ? record.target.name === 'quajs_native' && record.target.kind.includes('cdylib') : record.executable))
      const path = target === 'aarch64-linux-android' ? record?.filenames.find((name: string) => name.endsWith('.so')) : record?.executable
      if (typeof path !== 'string')
        throw new Error('Cargo did not emit a native executable.')
      return path
    }
    log(`Compiling native release runtime (${jsExecution})…\n`)
    progress('runtime', 'running')
    const probe = await compile(compileEnv)
    const hostOutput = await run(probe, (ios || android) && jsExecution === 'jit' ? ['--describe-mobile-distributions'] : [], compileEnv)
    const descriptorRecords = hostOutput.split('\n').flatMap((line) => {
      try {
        return [JSON.parse(line)]
      }
      catch { return [] }
    })
    const host = descriptorRecords.find(record => record.renderer && record.runtime)
    if (!host)
      throw new Error('Native executable did not report renderer/runtime metadata.')
    const mobileJsc = descriptorRecords.find(record => record.mobileJsc)?.mobileJsc
    const targetRuntime = { ...host.runtime, executionMode: jsExecution }
    if ((ios || android) && jsExecution === 'jit') {
      const distribution = mobileJsc?.[ios ? 'ios' : 'android']
      if (!distribution?.runtimeVersion || (sdk?.jscLibrary && sha256(await readFile(sdk.jscLibrary)) !== distribution.librarySha256))
        throw new Error('Mobile JavaScriptCore distribution does not match the native runtime descriptor.')
      targetRuntime.jscVersion = distribution.runtimeVersion
    }
    progress('runtime', 'completed')
    progress('manifest', 'running')
    const renderer: TargetBundleNativeRendererInfo = { ...host.renderer, capabilityIds: host.renderer.capabilities.map((item: { id: string }) => item.id) }
    // Project file paths do not belong in a relocatable manifest.
    const packagedIcon = portable ? (platform === 'windows' ? 'icons/icon.ico' : 'icons/icon.png') : android ? 'res/mipmap-anydpi-v26/icon.xml' : ios ? 'AppIcon' : 'AppIcon.icns'
    const emitted = await emitQuaProjectNativeTargetBundleManifest(
      {
        ...plan,
        build: { ...plan.build, cargoFeatures: activeCargoFeatures },
        app: { ...plan.app, icon: packagedIcon },
        artifactDir: resources,
      },
      {
        nativeRenderer: renderer,
        nativeRuntime: targetRuntime as TargetBundleNativeRuntimeInfo,
        dependencies,
        rendererEntries: [{ specifier: '@quajs/native-renderer/builtin', target: 'native' }],
      },
    )
    progress('manifest', 'completed')
    progress('executable', 'running')
    const launchPayload = jsExecution === 'aot'
      ? {
          appDelivery: {
            mode: 'aot-linked',
            manifestSha256: aotArtifact!.manifestSha256,
            unitCount: aotArtifact!.unitCount,
          },
          bundles,
          targetManifestSha256: sha256(await readFile(emitted.manifestPath)),
        }
      : {
          appAsset: build.appAsset,
          bundles,
          targetManifestSha256: sha256(await readFile(emitted.manifestPath)),
        }
    const launch = Buffer.from(`${JSON.stringify(launchPayload, null, 2)}\n`)
    await writeFile(join(resources, 'native-app.json'), launch)
    log('Pinning packaged resources into the executable…\n')
    const pinned = {
      ...compileEnv,
      QUA_NATIVE_DISTRIBUTION_SHA256: sha256(launch),
      ...(aotArtifact && { QUA_NATIVE_AOT_LIB_DIR: aotArtifact.archiveDir }),
    }
    let result: QuaProductionBuildResult
    if (sdk) {
      const library = await compile({ ...pinned, ...sdk.compileEnv }, 'aarch64-linux-android')
      progress('executable', 'completed')
      const apk = await buildAndroidApk(project, stage, resolve(root, icon), library, sdk, run, env)
      await copyFile(emitted.manifestPath, join(stage, 'target-bundle-manifest.json'))
      await rm(dirname(resources), { recursive: true })
      result = { target: 'native', jsExecution, artifact: join(artifact, apk), manifest: join(artifact, 'target-bundle-manifest.json') }
    }
    else if (ios) {
      const simulator = platform === 'ios-simulator'
      const triple = simulator ? (process.arch === 'arm64' ? 'aarch64-apple-ios-sim' : 'x86_64-apple-ios') : 'aarch64-apple-ios'
      await copyFile(await compile({ ...pinned, IPHONEOS_DEPLOYMENT_TARGET: IOS_DEPLOYMENT_TARGET }, triple), executable)
      await chmod(executable, 0o755)
      progress('executable', 'completed')
      const relativeApp = await buildIosApp(project, stage, appName, resolve(root, icon), simulator, run)
      const ipa = !simulator && await exportIosDeviceIpa(stage, relativeApp, native.app.bundleId, env, run)
      result = { target: 'native', jsExecution, artifact: join(artifact, ipa ? 'Game.ipa' : simulator ? appName : 'Game.xcarchive'), manifest: join(artifact, relativeApp, 'QuaContent/target-bundle-manifest.json') }
    }
    else if (portable) {
      progress('icon', 'running')
      const destination = join(resources, packagedIcon)
      await mkdir(dirname(destination))
      if (platform === 'windows') {
        if (/\.ico$/i.test(icon))
          await copyFile(resolve(root, icon), destination)
        else
          await writeWindowsIcon(resolve(root, icon), destination)
      }
      else {
        await iconPng(resolve(root, icon), 512).toFile(destination)
        await writeLinuxLauncher(app, plan.app.bundleId, project.name, destination)
      }
      progress('icon', 'completed')
      const compileOptions = platform === 'windows' ? { ...pinned, QUA_NATIVE_WINDOWS_ICON: destination } : pinned
      await copyFile(await compile(compileOptions), executable)
      await chmod(executable, 0o755)
      progress('executable', 'completed')
      result = { target: 'native', jsExecution, artifact: join(artifact, appName), manifest: join(artifact, appName, 'resources/target-bundle-manifest.json') }
    }
    else {
      await copyFile(await compile(pinned), executable)
      await chmod(executable, 0o755)
      progress('executable', 'completed')
      progress('icon', 'running')
      await writeFile(join(app, 'Contents/Info.plist'), macosInfoPlist(project))
      await macosIcon(resolve(root, icon), resources, run)
      progress('icon', 'completed')
      log('Signing macOS application…\n')
      const signed = await signMacos(project, root, app, run, options.onProgress, jsExecution)
      await rm(join(stage, 'entitlements.plist'), { force: true })
      result = { target: 'native', jsExecution, artifact: join(artifact, appName), manifest: join(artifact, appName, 'Contents/Resources/target-bundle-manifest.json'), ...signed }
    }
    progress('publish', 'running')
    await rm(graphPath, { force: true })
    await writeFile(join(stage, 'build-result.json'), `${JSON.stringify(result, null, 2)}\n`)
    options.signal?.throwIfAborted()
    await rename(stage, artifact)
    progress('publish', 'completed')
    log(`Application ready: ${result.artifact}\n`)
    return result
  }
  finally {
    await rm(stage, { recursive: true, force: true })
    await rm(lock, { recursive: true, force: true })
  }
}

function isNativeDistributionPlatform(value: string): value is QuaNativeDistributionPlatform {
  return ['macos', 'windows', 'linux', 'ios', 'ios-simulator', 'android'].includes(value)
}

function safeName(name: string): string {
  return basename([...name].map(character => character.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(character) ? '-' : character).join('')).replace(/^\.+|\.+$/gu, '') || 'Game'
}

function validateAppleMetadata(project: NormalizedQuaProjectConfig): void {
  const app = project.targets.native!.app
  if (!/^[A-Z0-9-]+(?:\.[A-Z0-9-]+)+$/iu.test(app.bundleId) || !/^\d+(?:\.\d+){0,2}$/u.test(app.version) || !/^\d+(?:\.\d+){0,2}$/u.test(app.buildNumber))
    throw new Error('Apple distribution needs a reverse-DNS bundleId and numeric app.version/buildNumber (up to three components).')
}

function hostOrTargetArgs(target?: string): string[] {
  const entry = target === 'aarch64-linux-android' ? ['--lib'] : ['--bin', 'quajs_native_app']
  return target ? [...entry, '--target', target] : []
}
