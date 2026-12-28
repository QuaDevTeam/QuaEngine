import { spawn } from 'node:child_process'
import { existsSync, readFileSync, realpathSync, watch } from 'node:fs'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { NATIVE_TARGET_BOOTSTRAP } from '@quajs/native-contracts'
import { ACHIEVEMENT_UI_SURFACE_ENTRY } from '@quajs/plugin-achievement/surface'
import { ASSET_LOADING_UI_SURFACE_ENTRY } from '@quajs/plugin-asset-loading/surface'
import { BACKLOG_UI_SURFACE_ENTRY } from '@quajs/plugin-backlog/surface'
import { GALLERY_UI_SURFACE_ENTRY } from '@quajs/plugin-gallery/surface'
import { SETTINGS_UI_SURFACE_ENTRY } from '@quajs/plugin-settings/surface'
import { QuackBundler, WorkspaceManager } from '@quajs/quack'
import {
  buildQuaProjectNativeDevelopmentBytecode,
  createQuaProjectNativeArtifactPlans,
  emitQuaProjectNativeTargetBundleManifest,
  loadQuaProjectConfig,
} from '@quajs/quack/project'

const DEMO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REPO_ROOT = resolve(DEMO_ROOT, '..')
const CAPTURE_PATH = resolve(DEMO_ROOT, 'dist/native/dev/e2e-final.png')
const CHECKPOINT_DIR = resolve(DEMO_ROOT, 'dist/native/dev/e2e-checkpoints')
const APP_BYTECODE_PATH = resolve(DEMO_ROOT, 'dist/native/dev/app.hbc')
const ASSET_DIR = resolve(DEMO_ROOT, 'dist/native/dev/assets')
const NATIVE_FEATURES = 'native-window,native-audio-rodio,hermes-aot'
const e2e = process.argv.includes('--e2e')
const fullscreen = process.argv.includes('--fullscreen')
const unsupportedArguments = process.argv.slice(2).filter(argument => argument !== '--e2e' && argument !== '--fullscreen')

if (unsupportedArguments.length > 0) {
  throw new Error(`Unsupported native demo argument(s): ${unsupportedArguments.join(', ')}`)
}

process.chdir(DEMO_ROOT)

let nativeWindow
let nativeOutput = ''
let rebuilding = false
let rebuildQueued = false
let stopped = false
let debounceTimer
const watchers = []
const nativeStopped = new Promise(resolveDone => process.once('native-dev-stop', resolveDone))

try {
  await rebuildAndLaunch()
  if (e2e) {
    const code = await waitForExit(nativeWindow)
    if (code === 0) {
      await validateNativeE2eOutput(nativeOutput)
    }
    process.exitCode = code
  }
  else {
    if (process.env.QUA_NATIVE_EDITOR_MANAGED_RELOAD !== '1') {
      installWatchers()
      console.warn('Native demo is running and watching demo/src, demo/assets, and native renderer sources.')
    }
    else {
      console.warn('Native demo is running; source reload is managed by the editor.')
    }
    await nativeStopped
  }
}
catch (error) {
  console.error(error)
  process.exitCode = 1
}
finally {
  stopped = true
  clearTimeout(debounceTimer)
  for (const watcher of watchers) {
    watcher.close()
  }
  await stopNativeWindow()
}

async function rebuildAndLaunch() {
  if (rebuilding) {
    rebuildQueued = true
    return
  }
  rebuilding = true
  try {
    await stopNativeWindow()
    if (process.env.QUA_NATIVE_EDITOR_FAST_REBUILD !== '1') {
      console.warn('Building native TypeScript renderer contracts...')
      await buildNativeTypeScriptPackages()
    }
    console.warn('Compiling the complete native demo to Hermes bytecode...')
    const { sdkDir } = await buildQuaProjectNativeDevelopmentBytecode({
      cwd: DEMO_ROOT,
      viteConfig: 'vite.native.config.ts',
      outputPath: APP_BYTECODE_PATH,
      onLog: text => process.stderr.write(text),
    })
    const project = await loadQuaProjectConfig({ cwd: DEMO_ROOT })
    const plan = selectNativePlan(project)
    console.warn('Building native demo assets QPK...')
    const qpkPath = await buildNativeQpk(plan)
    const compileEnv = { ...nativeCompileEnv(project, plan), QUA_HERMES_AOT_SDK_DIR: sdkDir }
    const hostInfo = await readNativeHostInfo(compileEnv)
    const emitted = await emitQuaProjectNativeTargetBundleManifest(plan, {
      manifestPath: resolve(DEMO_ROOT, plan.artifactDir, 'target-bundle-manifest.json'),
      nativeRenderer: {
        packageName: hostInfo.renderer.packageName,
        version: hostInfo.renderer.version,
        backend: hostInfo.renderer.backend,
        ...(hostInfo.renderer.backendVersion ? { backendVersion: hostInfo.renderer.backendVersion } : {}),
        capabilityIds: hostInfo.renderer.capabilities.map(capability => capability.id),
        capabilityManifestHash: hostInfo.renderer.capabilityManifestHash,
      },
      nativeRuntime: { ...hostInfo.runtime },
      dependencies: [
        '@quajs/engine',
        '@quajs/pipeline',
        '@quajs/character',
        '@quajs/plugin-animation',
        '@quajs/plugin-achievement',
        '@quajs/plugin-audio',
        '@quajs/plugin-background',
        '@quajs/plugin-backlog',
        '@quajs/plugin-fonts',
        '@quajs/plugin-gallery',
        '@quajs/plugin-settings',
        '@quajs/plugin-story-graph',
        ...NATIVE_TARGET_BOOTSTRAP.coreAdapters,
      ],
      rendererEntries: [{
        specifier: '@quajs/native-renderer/builtin',
        target: 'native',
      }, ...[
        ACHIEVEMENT_UI_SURFACE_ENTRY,
        ASSET_LOADING_UI_SURFACE_ENTRY,
        BACKLOG_UI_SURFACE_ENTRY,
        GALLERY_UI_SURFACE_ENTRY,
        SETTINGS_UI_SURFACE_ENTRY,
      ].map(specifier => ({ specifier, target: 'native' }))],
    })
    console.warn(`Launching complete native demo from ${qpkPath}`)
    nativeOutput = ''
    if (e2e) {
      await rm(CAPTURE_PATH, { force: true })
      await rm(CHECKPOINT_DIR, { recursive: true, force: true })
    }
    nativeWindow = spawn('cargo', fullscreen ? [...cargoArgs(), '--', '--fullscreen'] : cargoArgs(), {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        ...compileEnv,
        // Native logs go to stderr, so they never interfere with the host-info
        // JSON this script parses from stdout. Override with QUA_NATIVE_LOG,
        // e.g. `QUA_NATIVE_LOG=trace` or `QUA_NATIVE_LOG=info,quajs_native_app::frame=trace`.
        QUA_NATIVE_LOG: process.env.QUA_NATIVE_LOG ?? 'debug',
        QUA_NATIVE_TARGET_BUNDLE_MANIFEST: emitted.manifestPath,
        QUA_NATIVE_DEV_ICON: resolve(DEMO_ROOT, plan.app.icon),
        QUA_NATIVE_RENDERER_WINDOW_SMOKE: '1',
        QUA_NATIVE_RENDERER_WINDOW_DEV_QPK: qpkPath,
        QUA_NATIVE_RENDERER_WINDOW_DEV_APP_BYTECODE: APP_BYTECODE_PATH,
        ...(e2e
          ? {
              QUA_NATIVE_RENDERER_WINDOW_CAPTURE_PATH: CAPTURE_PATH,
              QUA_NATIVE_RENDERER_WINDOW_DEMO_E2E: '1',
              QUA_NATIVE_RENDERER_WINDOW_DEMO_E2E_CAPTURE_DIR: CHECKPOINT_DIR,
            }
          : {
              QUA_NATIVE_RENDERER_WINDOW_DEV: '1',
              // CDP debug endpoint for external tooling (see scripts/native-control.mjs).
              QUA_NATIVE_RENDERER_CONTROL:
                process.env.QUA_NATIVE_RENDERER_CONTROL ?? '127.0.0.1:4789',
            }),
      },
      stdio: e2e ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    })
    if (e2e) {
      nativeWindow.stdout.setEncoding('utf8')
      nativeWindow.stderr.setEncoding('utf8')
      nativeWindow.stdout.on('data', (chunk) => {
        nativeOutput += chunk
        process.stdout.write(chunk)
      })
      nativeWindow.stderr.on('data', chunk => process.stderr.write(chunk))
    }
    nativeWindow.on('error', error => console.error(`Native demo failed to start: ${error.message}`))
    if (!e2e) {
      console.warn(`Native CDP endpoint: http://${process.env.QUA_NATIVE_RENDERER_CONTROL ?? '127.0.0.1:4789'}/json/version`)
      nativeWindow.on('exit', (code, signal) => {
        if (!stopped && !rebuilding) {
          if (code === 0) {
            stopped = true
            console.warn('Native demo closed normally.')
            process.emit('native-dev-stop')
            return
          }
          console.warn(`Native demo window closed (code=${code ?? 'none'}, signal=${signal ?? 'none'}). Waiting for a source change.`)
        }
      })
    }
  }
  finally {
    rebuilding = false
    if (rebuildQueued && !stopped) {
      rebuildQueued = false
      await rebuildAndLaunch()
    }
  }
}

function installWatchers() {
  for (const directory of [
    resolve(DEMO_ROOT, 'src'),
    resolve(DEMO_ROOT, 'assets'),
    resolve(REPO_ROOT, 'packages/native/engine-native/src'),
    resolve(REPO_ROOT, 'packages/quaui/src'),
    resolve(REPO_ROOT, 'packages/quaui/native/src'),
    resolve(REPO_ROOT, 'packages/native/crates/quajs_wgpu_renderer/src'),
    resolve(REPO_ROOT, 'packages/native/crates/quajs_native_app/src'),
    resolve(REPO_ROOT, 'packages/plugins/achievement/src'),
    resolve(REPO_ROOT, 'packages/plugins/asset-loading/src'),
    resolve(REPO_ROOT, 'packages/plugins/backlog/src'),
    resolve(REPO_ROOT, 'packages/plugins/gallery/src'),
    resolve(REPO_ROOT, 'packages/plugins/settings/src'),
  ]) {
    watchers.push(watch(directory, { recursive: true }, (_event, filename) => {
      if (rebuilding || shouldIgnoreNativeDevWatchEvent(filename)) {
        return
      }
      clearTimeout(debounceTimer)
      debounceTimer = setTimeout(() => {
        console.warn(`Native demo reload: ${filename}`)
        void rebuildAndLaunch().catch(error => console.error(error))
      }, 180)
    }))
  }
  for (const file of ['qua.project.yaml', 'quack.workspace.ts']) {
    let contents = readFileSync(resolve(DEMO_ROOT, file), 'utf8')
    watchers.push(watch(resolve(DEMO_ROOT, file), () => {
      const next = readFileSync(resolve(DEMO_ROOT, file), 'utf8')
      if (next === contents)
        return
      contents = next
      if (rebuilding || stopped) {
        return
      }
      clearTimeout(debounceTimer)
      debounceTimer = setTimeout(() => void rebuildAndLaunch().catch(error => console.error(error)), 180)
    }))
  }
}

function shouldIgnoreNativeDevWatchEvent(filename) {
  if (!filename) {
    return true
  }
  const normalized = filename.replaceAll('\\', '/')
  return normalized.includes('/dist/')
    || normalized.endsWith('.tmp')
    || normalized.endsWith('.qpk')
}

async function stopNativeWindow() {
  const child = nativeWindow
  nativeWindow = undefined
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    return
  }
  child.kill('SIGTERM')
  await Promise.race([
    waitForExit(child),
    new Promise(resolveDelay => setTimeout(resolveDelay, 1500)),
  ])
  if (child.exitCode === null && child.signalCode === null) {
    child.kill('SIGKILL')
  }
}

async function readNativeHostInfo(compileEnv) {
  const output = await run('cargo', cargoArgs(), {
    cwd: REPO_ROOT,
    env: { ...process.env, ...compileEnv },
    capture: true,
  })
  const hostInfoLine = output.stdout
    .split(/\r?\n/)
    .find(line => line.trim().startsWith('{') && line.includes('"renderer"'))
  if (!hostInfoLine) {
    throw new Error(`Native app did not report host info. stdout=${output.stdout.trim()} stderr=${output.stderr.trim()}`)
  }
  return JSON.parse(hostInfoLine)
}

function selectNativePlan(project) {
  const platform = process.platform === 'darwin'
    ? 'macos'
    : process.platform === 'win32' ? 'windows' : 'linux'
  const plan = createQuaProjectNativeArtifactPlans(project)
    .find(candidate => candidate.profile === 'debug' && candidate.platform === platform)
  if (!plan) {
    throw new Error(`qua.project.yaml does not define a native debug plan for ${platform}.`)
  }
  return plan
}

function nativeCompileEnv(project, plan) {
  return {
    QUA_NATIVE_APP_NAME: project.name,
    QUA_NATIVE_BUNDLE_ID: plan.app.bundleId,
    QUA_NATIVE_APP_VERSION: plan.app.version,
    QUA_NATIVE_BUILD_NUMBER: plan.app.buildNumber,
  }
}

async function buildNativeQpk(plan) {
  // Use the selected plan without merging unrelated targets into this startup build.
  const targetName = `native-${plan.platform}`
  const workspace = await new WorkspaceManager(DEMO_ROOT).loadConfig(plan.build.workspaceConfig, { projectConfig: false })
  workspace.output = ASSET_DIR
  for (const bundle of workspace.bundles)
    bundle.assetTargets = [{ ...plan.assetTarget, name: targetName, platform: 'native' }]
  await new QuackBundler({ source: DEMO_ROOT, output: ASSET_DIR, workspace, projectConfig: false }).bundleWorkspace()

  const indexPath = resolve(ASSET_DIR, 'index.json')
  const index = JSON.parse(await readFile(indexPath, 'utf8'))
  const filename = index.targets?.[targetName]?.filename
  if (typeof filename !== 'string' || !filename.endsWith('.qpk')) {
    throw new Error(`Quack did not emit targets.${targetName}.filename in ${indexPath}.`)
  }
  return resolve(ASSET_DIR, filename)
}

function cargoArgs() {
  return [
    'run',
    '--quiet',
    '--manifest-path',
    // Smoke projects link packages/ into a fresh directory for each scenario.
    // Keep Cargo's package IDs identical to the prebuilt host's IDs.
    realpathSync(resolve(REPO_ROOT, 'packages/native/Cargo.toml')),
    '-p',
    'quajs_native_app',
    '--features',
    NATIVE_FEATURES,
  ]
}

async function buildNativeTypeScriptPackages() {
  for (const packageName of [
    '@quajs/quaui',
    '@quajs/plugin-achievement',
    '@quajs/plugin-asset-loading',
    '@quajs/plugin-backlog',
    '@quajs/plugin-gallery',
    '@quajs/plugin-settings',
    '@quajs/engine-native',
  ]) {
    // npm_execpath can point to pnpm's standalone native executable as well
    // as its JS entry. Feeding a Mach-O/PE executable to Node is invalid.
    const manager = process.env.npm_execpath
    const nodeEntry = manager && /\.(?:c|m)?js$/i.test(manager)
    const command = nodeEntry ? process.execPath : manager || 'pnpm'
    const args = nodeEntry
      ? [manager, '--filter', packageName, 'build']
      : ['--filter', packageName, 'build']
    await run(command, args, { cwd: REPO_ROOT })
  }
}

function run(command, args, options = {}) {
  return new Promise((resolveRun, rejectRun) => {
    const capture = options.capture === true
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env || process.env,
      stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    })
    let stdout = ''
    let stderr = ''
    if (capture) {
      child.stdout.setEncoding('utf8')
      child.stderr.setEncoding('utf8')
      child.stdout.on('data', chunk => stdout += chunk)
      child.stderr.on('data', chunk => stderr += chunk)
    }
    child.on('error', rejectRun)
    child.on('exit', (code, signal) => {
      if (code === 0) {
        resolveRun({ stdout, stderr })
      }
      else {
        rejectRun(new Error(`${command} exited with code=${code ?? 'none'} signal=${signal ?? 'none'}${stderr ? `\n${stderr}` : ''}`))
      }
    })
  })
}

function waitForExit(child) {
  if (!child) {
    return Promise.resolve(0)
  }
  if (child.exitCode !== null) {
    return Promise.resolve(child.exitCode)
  }
  return new Promise(resolveExit => child.once('exit', code => resolveExit(code ?? 1)))
}

async function validateNativeE2eOutput(output) {
  const e2ePrefix = 'Qua native demo e2e json: '
  const e2eLine = output.split(/\r?\n/).find(candidate => candidate.startsWith(e2ePrefix))
  if (!e2eLine) {
    throw new Error('Native demo E2E did not emit its complete-flow JSON report.')
  }
  const e2eReport = JSON.parse(e2eLine.slice(e2ePrefix.length))
  const windowPrefix = 'Qua native window smoke json: '
  const windowLine = output.split(/\r?\n/).find(candidate => candidate.startsWith(windowPrefix))
  if (!windowLine) {
    throw new Error('Native demo E2E did not emit its native window JSON report.')
  }
  const report = JSON.parse(windowLine.slice(windowPrefix.length))
  const failures = []
  if (fullscreen && report.borderlessFullscreen !== true) {
    failures.push('the requested fullscreen game did not enter borderless fullscreen')
  }
  if (report.variableRefreshEnabled !== true && report.presentMode !== 'Fifo') {
    failures.push(`unconfirmed VRR output used ${report.presentMode} presentation`)
  }
  const expectedSteps = [
    'title-menu',
    'story-main',
    'story-choice',
    'story-branch',
    'game-menu',
    'title-confirmation',
    'title-return',
    'settings',
    'settings-return',
    'chapters',
    'chapters-return',
  ]
  if (e2eReport.completed !== true) {
    failures.push('the complete demo flow did not finish')
  }
  if (JSON.stringify(e2eReport.steps) !== JSON.stringify(expectedSteps)) {
    failures.push(`unexpected E2E step order: ${JSON.stringify(e2eReport.steps)}`)
  }
  if (e2eReport.dialogueLineCount < 2 || e2eReport.dialogueAdvanceCount < 1) {
    failures.push('the story did not advance through real dialogue lines')
  }
  if (e2eReport.skipUsed !== true) {
    failures.push('the real HUD skip control was not exercised')
  }
  if (e2eReport.skipStopped !== true || !['toggle', 'unread'].includes(e2eReport.skipStopReason)) {
    failures.push('the HUD skip toggle did not return to normal reading')
  }
  const expectedCheckpoints = [
    'title-menu',
    'story-main',
    'story-mara',
    'story-street',
    'story-studio',
    'story-team',
    'story-choice',
    'story-branch',
    'game-menu',
    'title-confirmation',
    'title-return',
    'settings',
    'settings-return',
    'chapters',
    'chapters-return',
  ]
  const checkpoints = e2eReport.visualCheckpoints ?? []
  const expectedScenes = {
    'story-main': ['backgrounds/town-bus-rain.webp', []],
    'story-mara': ['backgrounds/town-bus-rain.webp', ['mara']],
    'story-street': ['backgrounds/town-street-rain-anime-v3.webp', ['mara']],
    'story-studio': ['backgrounds/radio-studio-day-anime-v3.webp', ['mara', 'haruka']],
    'story-team': ['backgrounds/radio-studio-day-anime-v3.webp', ['mara', 'haruka', 'yumi']],
    'story-choice': ['backgrounds/radio-archive-day-anime-v3.webp', ['mara', 'haruka', 'yumi']],
    'story-branch': ['backgrounds/radio-archive-day-anime-v3.webp', ['mara', 'haruka', 'yumi']],
  }
  if (JSON.stringify(checkpoints.map(checkpoint => checkpoint.name)) !== JSON.stringify(expectedCheckpoints)) {
    failures.push('the real GPU visual checkpoints are incomplete or out of order')
  }
  for (const checkpoint of checkpoints) {
    if (!expectedCheckpoints.includes(checkpoint.name) || checkpoint.file !== `${checkpoint.name}.png`) {
      failures.push('invalid visual checkpoint identity')
      continue
    }
    if (!(checkpoint.brightFraction >= 0.25 && checkpoint.meanLuma >= 20 && checkpoint.lumaStddev >= 8)) {
      failures.push(`${checkpoint.name}: black or blank scene pixels`)
    }
    if (checkpoint.presented !== true || !['Presented', 'Suboptimal'].includes(checkpoint.presentStatus)) {
      failures.push(`${checkpoint.name}: the checkpoint did not reach the window surface (${checkpoint.presentStatus || 'unknown'})`)
    }
    if (checkpoint.name.startsWith('story-') && (!checkpoint.sceneRegion || !checkpoint.background || !checkpoint.dialogue)) {
      failures.push(`${checkpoint.name}: scene acceptance did not inspect the background above the dialogue box`)
    }
    const expectedScene = expectedScenes[checkpoint.name]
    if (expectedScene && (checkpoint.background !== expectedScene[0]
      || JSON.stringify([...checkpoint.characters].sort()) !== JSON.stringify([...expectedScene[1]].sort()))) {
      failures.push(`${checkpoint.name}: the authored background or cast did not reach the checkpoint`)
    }
    const bytes = await readFile(resolve(CHECKPOINT_DIR, checkpoint.file)).catch(() => undefined)
    if (!bytes || bytes.length <= 24 || !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      || bytes.readUInt32BE(16) !== report.physicalWidth || bytes.readUInt32BE(20) !== report.physicalHeight) {
      failures.push(`${checkpoint.name}: missing or invalid GPU capture artifact`)
    }
  }
  if (e2eReport.selectedChoiceId !== 'catalog-first') {
    failures.push(`the story choice was not selected through native input (${e2eReport.selectedChoiceId || 'none'})`)
  }
  if (e2eReport.settingsVisited !== true || e2eReport.chaptersVisited !== true) {
    failures.push('settings and chapters were not both visited through the title menu')
  }
  // A panel that merely exists in the render graph can still be fully covered by
  // the app shell. Assert it actually reached the top of the UI overlay stack.
  if (e2eReport.settingsTopmost !== true) {
    failures.push('the settings panel was occluded instead of being the topmost UI overlay')
  }
  if (e2eReport.chaptersTopmost !== true) {
    failures.push('the chapters panel was occluded instead of being the topmost UI overlay')
  }
  if (report.pointerProbeCount < expectedSteps.length || report.pointerIntentEmitCount < expectedSteps.length) {
    failures.push('the native render-command clicks did not all emit through the renderer intent bridge')
  }
  if (report.presented !== true || !['Presented', 'Suboptimal'].includes(report.presentStatus)) {
    failures.push(`surface was not presented (${report.presentStatus || 'unknown'})`)
  }
  if (report.textureUploadErrorCount !== 0) {
    failures.push(`${report.textureUploadErrorCount} texture upload error(s)`)
  }
  if (report.textureUploadUploadedCount < 1 && report.textureUploadAlreadyResidentCount < 1) {
    failures.push('no QPK texture reached the WGPU resident set')
  }
  if (report.textureShutdownReleasedCount < 1) {
    failures.push('no resident WGPU texture was released during shutdown')
  }
  if (report.fontAtlasUploadedCount < 1 || report.fontAtlasTextDrawCount < 1) {
    failures.push('the demo did not render through the high-resolution font atlas')
  }
  if (report.fontAtlasErrorCount !== 0 || report.textureShutdownFontAtlasErrorCount !== 0) {
    failures.push('the native font atlas lifecycle reported an error')
  }
  if (report.shapedTextDrawCount < 1 || report.bitmapTextDrawCount !== 0) {
    failures.push('the final title frame did not use native OpenType shaping exclusively')
  }
  if (!report.fontAtlasResourceIds?.some(id => id === 'fonts:Noto Serif' || id.startsWith('fonts:Noto Serif@'))) {
    failures.push('the final title frame did not bind fonts:Noto Serif')
  }
  if (report.linearSampledTextureBindGroupCount < 1 || report.nearestSampledTextureBindGroupCount !== 0) {
    failures.push('the final title texture sampling was not exclusively linear')
  }
  if (report.audioBackendAppliedPlanCount < 1) {
    failures.push('the native audio backend did not process the demo projection')
  }
  const hasAudio = name => existsSync(resolve(DEMO_ROOT, 'assets/audio/story', name))
  const scored = existsSync(resolve(DEMO_ROOT, 'scripts/sound/cues.json'))
  const expectedTracks = Math.max(Number(hasAudio('score/memory.mp3')), scored
    ? Number(hasAudio('score/rain.mp3')) + Number(hasAudio('sfx/drizzle.wav') || hasAudio('voice/japanese/prologue-arrival-001.mp3'))
    : 0)
  if (expectedTracks && (report.audioBackendPeakActiveTrackCount < expectedTracks || report.audioBackendAppliedCommandCount < expectedTracks)) {
    failures.push(`the native mixer did not start the available Demo tracks (expected at least ${expectedTracks})`)
  }
  if (report.audioBackendActiveTrackCount !== 0) {
    failures.push('the native audio backend retained an active track after shutdown')
  }
  if (report.passCount < 1 || report.commandCount < 1 || report.submittedCommandBufferCount < 1) {
    failures.push('the final WGPU frame did not submit a non-empty render graph')
  }
  if (report.frameCaptureMimeType !== 'image/png'
    || report.frameCaptureByteCount <= 8
    || report.frameCapturePngSignatureValid !== true
    || report.frameCaptureVisiblePixelCount < 1
    || report.frameCaptureColoredPixelCount < 1) {
    failures.push('the final title frame capture is not a valid visible PNG')
  }
  if (report.frameCaptureWidth !== report.physicalWidth
    || report.frameCaptureHeight !== report.physicalHeight) {
    failures.push('frame capture dimensions do not match the native WGPU target')
  }
  if (report.physicalWidth !== report.logicalWidth * report.devicePixelRatio
    || report.physicalHeight !== report.logicalHeight * report.devicePixelRatio) {
    failures.push('native logical/window/device-pixel coordinate projection is inconsistent')
  }
  const captureBytes = await readFile(CAPTURE_PATH).catch(() => undefined)
  if (!captureBytes || captureBytes.length !== report.frameCaptureByteCount) {
    failures.push('the final native frame capture artifact is missing or has an unexpected byte count')
  }
  else if (!captureBytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    failures.push('the final native frame capture artifact does not have a valid PNG signature')
  }
  if (failures.length > 0) {
    throw new Error(`Native demo E2E failed: ${failures.join('; ')}.`)
  }
  await writeFile(resolve(CHECKPOINT_DIR, 'report.json'), JSON.stringify({ flow: e2eReport, window: report }, null, 2))
  const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' })[character])
  await writeFile(resolve(CHECKPOINT_DIR, 'review.html'), `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>Native smoke 场景验收</title><style>body{margin:32px;background:#162021;color:#e8efed;font:16px system-ui}main{max-width:1200px;margin:auto}figure{margin:24px 0 48px}img{width:100%;display:block;border-radius:8px}figcaption{line-height:1.7;margin:12px 0;color:#b8ccca}h2{font-size:20px}code{font-size:14px}</style><main><h1>Native smoke 场景验收</h1><p>${e2eReport.dialogueLineCount} 条完整对白身份 · ${checkpoints.length} 个真实 WGPU 截图检查点。场景像素检查避开底部对白框，拒绝黑屏与纯色空白画面。</p>${checkpoints.map(checkpoint => `<figure><h2>${escape(checkpoint.name)}</h2><img loading="lazy" src="${escape(checkpoint.file)}"><figcaption>${escape(checkpoint.dialogue || checkpoint.name)}<br><code>${escape(checkpoint.background || 'UI')} · ${escape(checkpoint.characters.join(', '))}</code><br>亮像素比例 ${(checkpoint.brightFraction * 100).toFixed(1)}% · 平均亮度 ${checkpoint.meanLuma.toFixed(1)} · 亮度标准差 ${checkpoint.lumaStddev.toFixed(1)}</figcaption></figure>`).join('')}</main></html>`)
  console.warn(`Native demo E2E validated ${e2eReport.dialogueLineCount} complete dialogue identities, ${checkpoints.length} visual checkpoints, choice ${e2eReport.selectedChoiceId}, settings, chapters, ${report.passCount} WGPU pass(es), and a ${report.frameCaptureWidth}x${report.frameCaptureHeight} PNG readback.`)
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    if (stopped) {
      return
    }
    stopped = true
    process.emit('native-dev-stop')
  })
}
