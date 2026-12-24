import type { TargetBundleManifest } from '@quajs/native-contracts'
import type { NormalizedQuaProjectConfig } from './project'
import type { SceneVm } from './project-scene-vm'
import { createHash, randomUUID } from 'node:crypto'
import { cp, lstat, mkdir, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { arch, platform } from 'node:process'
import { assertTargetBundleManifest, createTargetCoreSelection } from '@quajs/native-contracts'
import { QuackBundler } from './core/bundler'
import { buildHostLibrary } from './host-library'
import { AssetPipelinePlugin } from './plugins/asset-pipeline'
import { createQuaProjectAssetTargets, loadQuaProjectConfig } from './project'
import { createQuaHostCompatibility } from './project-host-compatibility'
import { desktopIconPath, iconPng, writeWindowsIcon } from './project-icons'
import { buildSceneScriptBundle } from './project-scene-bundle'
import { createSceneTargetEntry } from './project-scene-entry'
import { compileSceneProgram, resolveSceneVm, vendorSceneVm, writeSceneVmNotices } from './project-scene-vm'
import { emitQuaTargetBundleManifest } from './project-target-bundle'
import { readQpkSummary } from './qpk-reader'
import { vendorStandaloneQualixCrate } from './vendor-qualix'
import { WorkspaceManager } from './workspace/workspace'

export interface QuaGodotWorkspaceBuildOptions {
  cwd: string
  outputDir?: string
  embedded?: boolean
  configPath?: string
  workspaceConfig?: string
  signal?: AbortSignal
  onLog?: (text: string) => void
}

export interface QuaGodotWorkspaceBuildResult {
  target: 'godot'
  artifact: string
  manifest: string
  hostPlatform: string
}

interface GodotBundle {
  path: string
  identity: { name: string, version: number, buildNumber?: string, target?: string, hash: string }
}

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`

/** Builds an atomic, relocatable Godot project from the active resolver and QPK graph. */
export async function buildQuaProjectGodotWorkspace(options: QuaGodotWorkspaceBuildOptions): Promise<QuaGodotWorkspaceBuildResult> {
  const root = await realpath(resolve(options.cwd))
  const project = await loadQuaProjectConfig({ cwd: root, configPath: options.configPath })
  const target = project.targets.godot
  if (!target?.enabled)
    throw new Error('Godot project generation requires targets.godot.build.entry.')
  const destination = resolve(root, options.outputDir || target.projectDir)
  await assertGodotOutputPath(root, destination)
  if (destination === root || root.startsWith(destination + sep))
    throw new Error('Godot output must not replace source directories or their parents.')
  const marker = '.qua-generated.json'
  try {
    const files = await readdir(destination)
    if (files.length) {
      const previous = JSON.parse(await readFile(join(destination, marker), 'utf8'))
      if (previous.target !== 'godot' || previous.bundleId !== project.bundleId || previous.schemaVersion !== 1)
        throw new Error('Godot output contains an authored project or belongs to another project.')
    }
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
      throw error
    // A directory without the marker must never be replaced, including a missing-marker ENOENT.
    const existing = await readdir(destination).catch(() => [])
    if (existing.length)
      throw new Error('Godot output contains an authored project. Choose a separate projectDir.')
  }
  const stage = `${destination}.build-${randomUUID()}`
  const backup = `${destination}.previous-${randomUUID()}`
  await mkdir(join(stage, 'qua'), { recursive: true })
  const require = createRequire(join(root, 'package.json'))
  const buildNumber = `godot-${randomUUID()}`
  try {
    options.signal?.throwIfAborted()
    const workspace = new WorkspaceManager(root)
    await workspace.loadConfig(options.workspaceConfig, { projectConfig: options.configPath })
    const vm = await resolveSceneVm(root, target.build.jsEngine)
    const hostPackage = dirname(require.resolve('@quajs/godot-host/package.json'))
    const assetTarget = createQuaProjectAssetTargets(project).find(value => value.platform === 'godot')!
    const bundles: GodotBundle[] = []
    for (const definition of workspace.getBundlesBuildOrder()) {
      options.signal?.throwIfAborted()
      const bundler = new QuackBundler(workspace.createBundleConfig(definition.name, {
        output: join(stage, 'qua', `${definition.name}.qpk`),
        format: 'qpk',
        assetTargets: [],
        assetTarget,
        plugins: [new AssetPipelinePlugin()],
        ignore: ['**/native-app.mjs'],
        compression: { algorithm: 'none' },
        encryption: { enabled: false, algorithm: 'none' },
        versioning: { bundleVersion: 1, buildNumber, incrementVersion: false },
      }))
      await bundler.bundle(definition.name)
      const file = (await readdir(join(stage, 'qua'))).find(name => name.startsWith(`${definition.name}.`) && name.endsWith('.qpk'))
      if (!file)
        throw new Error(`Missing Godot QPK: ${definition.name}`)
      const path = join(stage, 'qua', file)
      const summary = await readQpkSummary(path)
      if (!summary.manifest || summary.errors.length)
        throw new Error(`Invalid Godot QPK: ${definition.name}`)
      bundles.push({ path: `qua/${file}`, identity: { name: summary.manifest.name, version: summary.manifest.bundleVersion, buildNumber: summary.manifest.buildNumber, target: summary.manifest.assetTarget?.name, hash: createHash('sha256').update(await readFile(path)).digest('hex') } })
    }
    const dependencies = await compileGodotRuntime(root, stage, project, bundles, vm, options.embedded)
    await compileSceneProgram(vm, { root, directory: join(stage, 'qua'), signal: options.signal, onLog: options.onLog })
    const manifest: TargetBundleManifest = {
      schemaVersion: 1,
      profile: target.build.profile,
      platform: 'godot',
      app: { bundleId: project.bundleId, version: project.version, buildNumber },
      ...createTargetCoreSelection('godot'),
      dependencies,
      projectGraphs: [{ id: 'godot.workspace.post-bundle', kind: 'post-bundle', references: dependencies }],
    }
    await emitQuaTargetBundleManifest({ artifactDir: stage, expectedTarget: 'godot', manifest })
    await generateGodotShell(stage, hostPackage, project, manifest, vm, options, options.embedded ? undefined : desktopIconPath(root, project))
    await writeFile(join(stage, 'qua-host-compatibility.json'), json(createQuaHostCompatibility('godot', undefined, vm.label)))
    await writeFile(join(stage, marker), json({ schemaVersion: 1, target: 'godot', bundleId: project.bundleId }))
    options.signal?.throwIfAborted()
    let replaced = false
    try {
      await rename(destination, backup)
      replaced = true
    }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        throw error
    }
    try {
      await rename(stage, destination)
    }
    catch (error) {
      if (replaced)
        await rename(backup, destination)
      throw error
    }
    if (replaced)
      await rm(backup, { recursive: true, force: true })
    return { target: 'godot', artifact: destination, manifest: join(destination, 'target-bundle-manifest.json'), hostPlatform: `${platform}-${arch}` }
  }
  finally {
    await rm(stage, { recursive: true, force: true })
  }
}

async function compileGodotRuntime(root: string, stage: string, project: NormalizedQuaProjectConfig, bundles: GodotBundle[], vm: SceneVm, embedded = false): Promise<string[]> {
  const target = project.targets.godot!
  const entry = createSceneTargetEntry('godot', resolve(root, target.build.entry), bundles, { name: project.name, bundleId: project.bundleId, version: project.version }, target.layout, target.build.profile === 'debug', embedded)
  return buildSceneScriptBundle({ root, artifactDir: stage, outputDir: join(stage, 'qua'), target: 'godot', entry, viteConfig: target.build.viteConfig ? resolve(root, target.build.viteConfig) : undefined, sourceMap: vm.engine === 'hermes' && target.build.profile === 'debug' })
}

async function generateGodotShell(stage: string, hostPackage: string, project: NormalizedQuaProjectConfig, manifest: TargetBundleManifest, vm: SceneVm, options: QuaGodotWorkspaceBuildOptions, icon?: string): Promise<void> {
  assertTargetBundleManifest(manifest, { expectedTarget: 'godot' })
  const target = project.targets.godot!
  const addon = join(stage, 'addons/quaengine')
  await cp(join(hostPackage, 'addon'), addon, { recursive: true })
  await mkdir(join(addon, 'runtime/vendor/quaaudio'), { recursive: true })
  for (const file of ['Cargo.toml', 'src'])
    await cp(resolve(hostPackage, '../../quaaudio/native', file), join(addon, 'runtime/vendor/quaaudio', file), { recursive: true })
  await mkdir(join(addon, 'runtime/vendor/quajs_audio_hrtf'), { recursive: true })
  for (const file of ['Cargo.toml', 'src'])
    await cp(resolve(hostPackage, '../../native/crates/quajs_audio_hrtf', file), join(addon, 'runtime/vendor/quajs_audio_hrtf', file), { recursive: true })
  await vendorStandaloneQualixCrate(resolve(hostPackage, '../../qualix/crates/qualix'), join(addon, 'runtime/vendor/qualix'))
  for (const file of ['Cargo.toml', 'Cargo.lock', 'src'])
    await cp(join(hostPackage, 'runtime', file), join(addon, 'runtime', file), { recursive: true })
  const cargoToml = await readFile(join(addon, 'runtime/Cargo.toml'), 'utf8')
  await writeFile(
    join(addon, 'runtime/Cargo.toml'),
    cargoToml
      .replace('../../../native/crates/quajs_audio_hrtf', 'vendor/quajs_audio_hrtf')
      .replace('../../../quaaudio/native', 'vendor/quaaudio')
      .replace('../../../qualix/crates/qualix', 'vendor/qualix'),
  )
  await vendorSceneVm(vm, hostPackage, join(addon, 'runtime'))
  await writeSceneVmNotices(vm, hostPackage, join(addon, 'THIRD-PARTY-NOTICES.md'))
  await writeFile(join(addon, 'runtime/.gdignore'), '')
  const library = platform === 'darwin' ? 'libquajs_godot_runtime.dylib' : platform === 'win32' ? 'quajs_godot_runtime.dll' : 'libquajs_godot_runtime.so'
  const godotPlatform = platform === 'darwin' ? 'macos' : platform === 'win32' ? 'windows' : 'linux'
  const godotArch = arch === 'arm64' ? 'arm64' : arch === 'x64' ? 'x86_64' : arch
  await mkdir(join(addon, 'bin'), { recursive: true })
  const built = await buildHostLibrary({ manifestPath: join(hostPackage, 'runtime/Cargo.toml'), library, targetDirectory: join(resolve(options.cwd), 'node_modules/.cache/qua-godot-runtime'), release: target.build.profile === 'release', ...vm.cargo, signal: options.signal, onLog: options.onLog })
  await cp(built, join(addon, 'bin', library))
  await writeFile(join(addon, 'quaengine.gdextension'), `[configuration]\nentry_symbol = "gdext_rust_init"\ncompatibility_minimum = "4.7"\nreloadable = false\n\n[libraries]\n${godotPlatform}.${godotArch} = "res://addons/quaengine/bin/${library}"\n`)
  let projectIcon = ''
  let exportIcon = ''
  if (icon) {
    await iconPng(icon, 1024).toFile(join(stage, 'icon.png'))
    projectIcon = 'config/icon="res://icon.png"\n'
    if (godotPlatform === 'windows') {
      await writeWindowsIcon(icon, join(stage, 'icon.ico'))
      projectIcon += 'config/windows_native_icon="res://icon.ico"\n'
      exportIcon = 'application/icon="res://icon.ico"\n'
    }
    else if (godotPlatform === 'macos') {
      exportIcon = 'application/icon="res://icon.png"\n'
    }
  }
  // The stock macOS template includes arm64, which requires ETC2/ASTC on export.
  const textures = godotPlatform === 'macos' ? 'textures/vram_compression/import_etc2_astc=true\n' : ''
  await mkdir(join(stage, 'build'), { recursive: true })
  const portrait = target.layout === 'portrait'
  await writeFile(join(stage, 'project.godot'), `config_version=5\n\n[application]\n${projectIcon}config/name=${JSON.stringify(project.home.title || project.name)}\nrun/main_scene="res://main.tscn"\nconfig/features=PackedStringArray("4.7", "GL Compatibility")\nconfig/use_custom_user_dir=true\nconfig/custom_user_dir_name=${JSON.stringify(project.bundleId)}\n\n[display]\nwindow/size/viewport_width=${portrait ? 540 : 1280}\nwindow/size/viewport_height=${portrait ? 1170 : 720}\n\n[rendering]\n${textures}renderer/rendering_method="gl_compatibility"\nrenderer/rendering_method.mobile="gl_compatibility"\nenvironment/defaults/default_clear_color=Color(0, 0, 0, 1)\n`)
  await writeFile(join(stage, 'main.tscn'), `[gd_scene load_steps=2 format=3]\n\n[ext_resource type="Script" path="res://addons/quaengine/host.gd" id="1"]\n\n[node name="QuaEngine" type="Control"]\nlayout_mode=3\nanchors_preset=15\nanchor_right=1.0\nanchor_bottom=1.0\ngrow_horizontal=2\ngrow_vertical=2\nscript=ExtResource("1")\n`)
  await writeFile(join(stage, 'export_presets.cfg'), `[preset.0]\nname="${godotPlatform}"\nplatform="${godotPlatform === 'macos' ? 'macOS' : godotPlatform === 'windows' ? 'Windows Desktop' : 'Linux'}"\nrunnable=true\nexport_filter="all_resources"\ninclude_filter="qua/${vm.program},qua/*.qpk,target-bundle-manifest.json"\nexclude_filter="addons/quaengine/runtime/*,retained-module-graph.json"\nexport_path="build/${project.bundleId}.${godotPlatform === 'macos' ? 'zip' : godotPlatform === 'windows' ? 'exe' : 'x86_64'}"\n\n[preset.0.options]\n${exportIcon}application/bundle_identifier=${JSON.stringify(project.bundleId)}\napplication/short_version=${JSON.stringify(project.version)}\napplication/version=${JSON.stringify(project.version)}\n`)
  await writeFile(join(stage, 'README.md'), `# ${project.name}: Godot\n\nOpen project.godot with Godot 4.7. The extension targets the Godot 4.7 API (godot-rust 0.5.5) and declares a 4.7 loader minimum. Only the 4.7.x series is declared; 4.8 and later require regression testing; Godot 5 is not declared compatible. This project contains the current host (${godotPlatform}/${godotArch}) GDExtension, the game as ${vm.engine === 'hermes' ? 'Hermes bytecode' : 'bundled JavaScript'} (qua/${vm.program}), QPK assets, and source for rebuilding the extension. No Node server or repository checkout is required at runtime.\n\nThis is a standalone project, not an installer for an existing Godot project. Do not generate into an authoring project or copy its project settings over a host application. For embedding, attach addons/quaengine/host.gd to a Control under the parent container, set standalone=false, auto_start=false, content_root to the copied module content and a distinct storage_namespace. Call start_module()/stop_module() and observe module_ready/module_closed/module_failed. The parent owns focus, scene navigation and shutdown; embedded quit does not quit the SceneTree. See qua-host-compatibility.json for the SDK boundary.\n\nThe generated directory is disposable. Edit QuaEngine source and regenerate with quack project build --target godot --all. To rebuild the native extension, run cargo build --locked --manifest-path addons/quaengine/runtime/Cargo.toml and copy its library into addons/quaengine/bin. ${vm.engine === 'hermes' ? 'The project holds the Hermes library for this platform only. For another desktop OS, generate the project again on that OS' : 'For another desktop OS, build on that OS'} and update quaengine.gdextension with its platform and architecture.\n\nThe current host export preset includes the raw QPK files and qua/${vm.program}. Install the matching Godot export templates before exporting. User state lives under the Godot user directory named ${project.bundleId}.\n`)
}

/** Resolve existing ancestors too, so a source alias cannot bypass output protection. */
export async function assertGodotOutputPath(root: string, destination: string): Promise<void> {
  root = await realpath(root)
  let ancestor = destination
  while (true) {
    try {
      const stat = await lstat(ancestor)
      if (ancestor === destination && stat.isSymbolicLink())
        throw new Error('Godot output must not be a symbolic link.')
      const canonical = resolve(await realpath(ancestor), relative(ancestor, destination))
      if (canonical === root || root.startsWith(canonical + sep))
        throw new Error('Godot output must not replace source directories or their parents.')
      return
    }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        throw error
      const parent = dirname(ancestor)
      if (parent === ancestor)
        throw error
      ancestor = parent
    }
  }
}
