import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { cp, mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const demo = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repoRoot = resolve(demo, '..')
const cli = resolve(dirname(fileURLToPath(import.meta.resolve('@quajs/quack'))), '../bin/quack.cjs')
const godot = process.env.GODOT_BIN || (process.platform === 'darwin' ? '/Applications/Godot.app/Contents/MacOS/Godot' : 'godot')
const output = join(demo, '.generated/godot-dynamic2d-smoke')
const sourceDir = join(output, 'source')
const workspaceDir = join(output, 'workspace')
const userDirIdentity = `qua-godot-dynamic2d-smoke-${process.pid}`
const userRoot = process.platform === 'darwin'
  ? join(homedir(), 'Library/Application Support')
  : process.platform === 'win32'
    ? process.env.APPDATA
    : process.env.XDG_DATA_HOME || join(homedir(), '.local/share')

async function linkFixtureNodeModules(targetDir) {
  const nm = join(targetDir, 'node_modules')
  const scope = join(nm, '@quajs')
  await mkdir(scope, { recursive: true })
  const demoNm = join(demo, 'node_modules')
  for (const name of await readdir(demoNm)) {
    if (name === '@quajs' || name.startsWith('.'))
      continue
    await symlink(join(demoNm, name), join(nm, name), 'dir')
  }
  const demoScope = join(demoNm, '@quajs')
  for (const name of await readdir(demoScope)) {
    await symlink(join(demoScope, name), join(scope, name), 'dir')
  }
  await symlink(join(repoRoot, 'packages/plugins/live2d'), join(scope, 'plugin-live2d'), 'dir')
  await symlink(join(repoRoot, 'packages/plugins/spine'), join(scope, 'plugin-spine'), 'dir')
}

async function copyDynamic2DSamples(assetsDir) {
  const sampleRoot = join(repoRoot, 'examples/live2d-spine/.cache/assets')
  const l2dDest = join(assetsDir, 'characters/live2d/Haru')
  const spineDest = join(assetsDir, 'characters/spine/mix-and-match')
  await mkdir(l2dDest, { recursive: true })
  await mkdir(spineDest, { recursive: true })
  await cp(join(sampleRoot, 'live2d/Haru'), l2dDest, { recursive: true })
  await cp(join(sampleRoot, 'spine/mix-and-match'), spineDest, { recursive: true })
}

function createRuntimeEntrySource() {
  return `import { MemoryAssetStorage } from '@quajs/assets'
import { onRenderToLogic, QuaEngine, RenderToLogicEvents } from '@quajs/engine'
import { Live2DPlugin, playLive2DMotionWithEngine, showLive2DWithEngine } from '@quajs/plugin-live2d'
import { playSpineAnimationWithEngine, showSpineWithEngine, SpinePlugin } from '@quajs/plugin-spine'
import { Box, Embed } from '@quajs/quaui'
import { analyzeQssSource, compileQuiTsxProjection } from '@quajs/quaui/runtime'
import { createLive2DGodotRendererPlugin } from '@quajs/renderer-godot/plugins/live2d'
import { createSpineGodotRendererPlugin } from '@quajs/renderer-godot/plugins/spine'

const qss = analyzeQssSource(\`
  #hud-root {
    width: 1920px;
    height: 1080px;
  }
  #qui-slot {
    width: 280px;
    height: 180px;
  }
\`)

const surface = compileQuiTsxProjection(
  Box({
    id: 'hud-root',
    children: [
      Embed({
        id: 'qui-slot',
        src: 'embeds/qui-cam',
        x: 80,
        y: 340,
        width: 280,
        height: 180,
      }),
    ],
  }),
  { qss },
)

export async function bootstrap(services) {
  const engine = QuaEngine.getInstance({
    project: services.project,
    layout: services.layout || 'landscape',
    assets: {
      adapter: services.adapter,
      provider: services.assets.getProvider(),
      locale: 'default',
      enableCache: false,
    },
    store: { storage: services.store || new MemoryAssetStorage() },
    runtimeModuleLoader: services.runtimeModuleLoader,
    trustPolicy: services.trustPolicy,
  })
  engine.use(new Live2DPlugin())
  engine.use(new SpinePlugin())
  await engine.init()
  await engine.setUiVisible(true)

  const status = {
    motionResolved: false,
    spineResolved: false,
    embedEvents: [],
    rebound: false,
  }
  const syncStatus = async () => {
    await engine.setPluginProjection('smokeStatus', {
      motionResolved: status.motionResolved,
      spineResolved: status.spineResolved,
      embedEvents: [...status.embedEvents],
      rebound: status.rebound,
    })
  }

  await engine.showUI('hud', {
    visible: true,
    renderMode: 'render-only',
    surface: { key: 'hud', root: surface.root },
  })
  await engine.showCharacter({
    id: 'char-embed',
    name: 'CharEmbed',
    visible: true,
    sprite: '',
    position: { x: 1460, y: 540 },
    metadata: {
      embed: { src: 'embeds/char-cam', width: 240, height: 180 },
    },
  })
  await engine.setPluginProjection('embedLayers', {
    items: [
      { id: 'stage-slot', src: 'embeds/hero-cam', plane: 'stage', x: 80, y: 90, width: 280, height: 180 },
    ],
  })
  await showLive2DWithEngine(engine, 'haru', 'live2d/Haru/Haru.model3.json', {
    x: 420,
    y: 540,
    width: 380,
    height: 520,
  })
  await showSpineWithEngine(engine, 'mix', 'spine/mix-and-match/mix-and-match-pro.json', {
    atlas: 'spine/mix-and-match/mix-and-match-pma.atlas',
    x: 960,
    y: 540,
    width: 380,
    height: 520,
    skin: 'default',
  })

  onRenderToLogic(engine.getPipeline(), RenderToLogicEvents.EMBED_EVENT, (payload) => {
    status.embedEvents.push(payload)
    if (payload?.event === 'rebind-request') {
      void engine.setPluginProjection('embedLayers', {
        items: [
          { id: 'stage-slot', src: 'embeds/alt-cam', plane: 'stage', x: 80, y: 90, width: 280, height: 180 },
        ],
      }).then(() => {
        status.rebound = true
        return syncStatus()
      })
      return
    }
    void syncStatus()
  })

  await syncStatus()

  return {
    engine,
    features: [],
    surfaceKeys: ['hud'],
    rendererPlugins: [
      createLive2DGodotRendererPlugin(),
      createSpineGodotRendererPlugin(),
    ],
    renderDialogue: async () => {},
    renderChoices: async () => {},
    async onRendererReady() {
      void playLive2DMotionWithEngine(engine, 'haru', 'Idle', { loop: false, wait: true }).then(() => {
        status.motionResolved = true
        return syncStatus()
      })
      void playSpineAnimationWithEngine(engine, 'mix', 'walk', { loop: false, wait: true }).then(() => {
        status.spineResolved = true
        return syncStatus()
      })
    },
    async destroy() {
      await engine.destroy()
      QuaEngine.resetInstance()
    },
  }
}
`
}

function createGodotSmokeScript() {
  return `extends Control

const Host = preload("res://addons/quaengine/host.gd")
var host: Control
var parent_owned := ColorRect.new()
var factory_nodes: Array = []
var is_ready := false

func _make_rect(color: Color, label_text: String):
\treturn func(_parent: Node, args: Dictionary, _resolve: Callable):
\t\tvar rect := ColorRect.new()
\t\trect.color = color
\t\trect.custom_minimum_size = Vector2(float(args.get("width", 160)), float(args.get("height", 120)))
\t\trect.size = rect.custom_minimum_size
\t\tvar lbl := Label.new()
\t\tlbl.text = label_text
\t\trect.add_child(lbl)
\t\tfactory_nodes.append(rect)
\t\treturn rect

func _ready() -> void:
\tanchor_right = 1.0
\tanchor_bottom = 1.0
\thost = Host.new()
\thost.auto_start = false
\thost.standalone = true
\thost.anchor_right = 1.0
\thost.anchor_bottom = 1.0
\tparent_owned.color = Color(0.85, 0.25, 0.9, 1.0)
\tparent_owned.size = Vector2(240, 180)
\thost.register_embed("live2d", _make_rect(Color(0.2, 0.45, 0.85, 0.9), "LIVE2D-HARU"))
\thost.register_embed("spine", _make_rect(Color(0.75, 0.4, 0.2, 0.9), "SPINE-MIX"))
\thost.register_embed("embeds/hero-cam", _make_rect(Color(0.15, 0.72, 0.95, 1.0), "HERO-CAM"))
\thost.register_embed("embeds/qui-cam", _make_rect(Color(0.95, 0.68, 0.15, 1.0), "QUI-CAM"))
\thost.register_embed("embeds/alt-cam", _make_rect(Color(0.15, 0.85, 0.45, 1.0), "ALT-CAM"))
\thost.register_embed("embeds/char-cam", parent_owned)
\tadd_child(host)
\tis_ready = false
\thost.module_ready.connect(func(): is_ready = true)
\thost.module_failed.connect(_fail)
\thost.start_module()
\tfor frame in range(1200):
\t\tawait get_tree().process_frame
\t\tif is_ready: break
\tif not is_ready: return _fail("Godot dynamic2d module did not become ready")

\tvar l2d_ok := false
\tvar spine_ok := false
\tvar stage_mount_id := ""
\tvar qui_mounted := false
\tvar char_mounted := false
\tfor frame in range(300):
\t\tawait get_tree().process_frame
\t\tfor k in host.mounted_embeds.keys():
\t\t\tvar entry: Dictionary = host.mounted_embeds[k]
\t\t\tvar m: String = str(entry.get("method", ""))
\t\t\tvar args: Dictionary = entry.get("args", {})
\t\t\tif m == "live2d_mount":
\t\t\t\tvar moc_id: String = str(args.get("mocResource", ""))
\t\t\t\tvar moc_data: Variant = host._resolve_embed_resource(moc_id)
\t\t\t\tvar tex_arr: Array = args.get("textures", [])
\t\t\t\tif moc_data is PackedByteArray and moc_data.size() > 0 and tex_arr.size() > 0:
\t\t\t\t\tl2d_ok = host._resolve_embed_resource(str(tex_arr[0].get("resource", ""))) is ImageTexture
\t\t\telif m == "spine_mount":
\t\t\t\tvar skel_id: String = str(args.get("skeletonResource", ""))
\t\t\t\tvar skel_data: Variant = host._resolve_embed_resource(skel_id)
\t\t\t\tvar pages: Array = args.get("pages", [])
\t\t\t\tif skel_data is PackedByteArray and skel_data.size() > 0 and str(args.get("atlasText", "")).length() > 0 and pages.size() > 0:
\t\t\t\t\tspine_ok = host._resolve_embed_resource(str(pages[0].get("resource", ""))) is ImageTexture
\t\t\telif str(entry.get("src", "")) == "embeds/hero-cam":
\t\t\t\tstage_mount_id = str(k)
\t\t\telif str(entry.get("src", "")) == "embeds/qui-cam":
\t\t\t\tqui_mounted = is_instance_valid(entry.get("instance"))
\t\t\telif str(entry.get("src", "")) == "embeds/char-cam":
\t\t\t\tchar_mounted = entry.get("instance") == parent_owned and not bool(entry.get("owned", true))
\t\tif l2d_ok and spine_ok and not stage_mount_id.is_empty() and qui_mounted and char_mounted:
\t\t\tbreak

\tif not (l2d_ok and spine_ok and not stage_mount_id.is_empty() and qui_mounted and char_mounted):
\t\treturn _fail("Dynamic mounts incomplete: " + JSON.stringify({"l2d": l2d_ok, "spine": spine_ok, "stage": stage_mount_id, "qui": qui_mounted, "char": char_mounted, "keys": host.mounted_embeds.keys()}))

\tvar motion_playback_id := ""
\tvar spine_playback_id := ""
\tfor frame in range(180):
\t\tawait get_tree().process_frame
\t\tvar inspected: Variant = JSON.parse_string(host.vm.inspect())
\t\tif inspected is Dictionary:
\t\t\tvar plugins: Dictionary = inspected.get("view", {}).get("plugins", {})
\t\t\tmotion_playback_id = str(plugins.get("live2d", {}).get("instances", {}).get("haru", {}).get("motion", {}).get("playbackId", ""))
\t\t\tvar tracks: Array = plugins.get("spine", {}).get("instances", {}).get("mix", {}).get("tracks", [])
\t\t\tif tracks.size() > 0:
\t\t\t\tspine_playback_id = str(tracks[0].get("playbackId", ""))
\t\tif not motion_playback_id.is_empty() and not spine_playback_id.is_empty():
\t\t\tbreak
\tif motion_playback_id.is_empty() or spine_playback_id.is_empty():
\t\treturn _fail("Missing playbackId from Live2D/Spine inspection")

\thost.emit_live2d_motion_ended("instance:haru", motion_playback_id, "Idle", 0, "")
\thost.emit_spine_animation_ended("instance:mix", spine_playback_id, 0, "walk")
\thost.emit_embed_event(stage_mount_id, "custom-ping", {"frame": host.frame_number})
\thost.emit_embed_event(stage_mount_id, "rebind-request", {"next": "embeds/alt-cam"})

\tvar settled := {}
\tvar rebound_src := ""
\tfor frame in range(240):
\t\tawait get_tree().process_frame
\t\tvar inspected: Variant = JSON.parse_string(host.vm.inspect())
\t\tif inspected is Dictionary:
\t\t\tsettled = inspected.get("view", {}).get("plugins", {}).get("smokeStatus", {})
\t\tvar stage_entry: Variant = host.mounted_embeds.get(stage_mount_id)
\t\tif stage_entry is Dictionary:
\t\t\trebound_src = str(stage_entry.get("src", ""))
\t\tif bool(settled.get("motionResolved", false)) and bool(settled.get("spineResolved", false)) and bool(settled.get("rebound", false)) and rebound_src == "embeds/alt-cam":
\t\t\tbreak
\tif not (bool(settled.get("motionResolved", false)) and bool(settled.get("spineResolved", false)) and bool(settled.get("rebound", false)) and rebound_src == "embeds/alt-cam"):
\t\treturn _fail("Events/rebind did not settle: " + JSON.stringify({"settled": settled, "reboundSrc": rebound_src}))

\tawait RenderingServer.frame_post_draw
\tvar img := get_viewport().get_texture().get_image()
\tif img.is_invisible(): return _fail("Rendered Godot dynamic2d viewport capture is empty")
\timg.save_png("res://../capture.png")

\thost.unregister_embed("embeds/char-cam")
\tif not is_instance_valid(parent_owned) or parent_owned.get_parent() != null:
\t\treturn _fail("unregister_embed failed to detach parent-owned node safely")

\tvar factory_count_before := factory_nodes.size()
\thost._call("destroy", {})
\tawait get_tree().process_frame
\tif not is_instance_valid(parent_owned):
\t\treturn _fail("destroy freed a parent-owned Embed node")

\tvar report := {
\t\t"success": true,
\t\t"godot": Engine.get_version_info().string,
\t\t"live2dQpkLoaded": l2d_ok,
\t\t"spineQpkLoaded": spine_ok,
\t\t"quiEmbedMounted": qui_mounted,
\t\t"stageEmbedMounted": not stage_mount_id.is_empty(),
\t\t"characterEmbedMounted": char_mounted,
\t\t"liveSrcRebound": rebound_src == "embeds/alt-cam",
\t\t"motionWaitResolved": bool(settled.get("motionResolved", false)),
\t\t"spineWaitResolved": bool(settled.get("spineResolved", false)),
\t\t"embedEventsCount": settled.get("embedEvents", []).size(),
\t\t"parentOwnedSurvived": is_instance_valid(parent_owned),
\t\t"factoryNodesCreated": factory_count_before,
\t\t"captureSize": {"width": img.get_width(), "height": img.get_height()},
\t}
\tvar out := FileAccess.open("res://../report.json", FileAccess.WRITE)
\tout.store_string(JSON.stringify(report, "  "))
\tout.close()
\tprint("QUA_GODOT_DYNAMIC2D_OK " + JSON.stringify(report))
\tparent_owned.queue_free()
\tget_tree().quit()

func _fail(message: String) -> void:
\tpush_error(message)
\tif is_instance_valid(parent_owned): parent_owned.queue_free()
\tget_tree().quit(1)
`
}

await rm(output, { recursive: true, force: true })
await mkdir(sourceDir, { recursive: true })
await linkFixtureNodeModules(sourceDir)
await copyDynamic2DSamples(join(sourceDir, 'assets'))
await mkdir(join(sourceDir, 'public'), { recursive: true })
await cp(join(demo, 'public/icon.png'), join(sourceDir, 'public/icon.png'))

await writeFile(join(sourceDir, 'package.json'), JSON.stringify({
  name: 'godot-dynamic2d-smoke',
  type: 'module',
  private: true,
}, null, 2))
await writeFile(join(sourceDir, 'quack.workspace.json'), JSON.stringify({
  name: 'godot-dynamic2d-smoke',
  version: '0.1.0',
  bundles: [{ name: 'main', source: './assets', format: 'qpk' }],
  output: './dist/assets',
}, null, 2))
await writeFile(join(sourceDir, 'qua.project.json'), JSON.stringify({
  schemaVersion: 1,
  name: 'Godot Dynamic2D Smoke',
  bundleId: 'dev.qua.godot.dynamic2d',
  version: '0.1.0',
  icons: { source: 'public/icon.png' },
  targets: {
    web: { enabled: false },
    godot: {
      enabled: true,
      projectDir: '../workspace',
      layout: 'landscape',
      build: { entry: 'entry.js', profile: 'debug' },
    },
  },
}, null, 2))
await writeFile(join(sourceDir, 'entry.js'), createRuntimeEntrySource())

await new Promise((resolvePromise, reject) => {
  const child = spawn(process.execPath, [cli, 'project', 'build', '--target', 'godot', '--all'], {
    cwd: sourceDir,
    stdio: 'inherit',
  })
  child.once('error', reject)
  child.once('exit', code => code === 0 ? resolvePromise() : reject(new Error(`quack godot dynamic2d build failed (${code})`)))
})

const configPath = join(workspaceDir, 'project.godot')
const projectGodot = await readFile(configPath, 'utf8')
await writeFile(configPath, projectGodot.replace(/config\/custom_user_dir_name\s*=.*\n/, `config/custom_user_dir_name="${userDirIdentity}"\n`))
await writeFile(join(workspaceDir, 'smoke.gd'), createGodotSmokeScript())
await writeFile(
  join(workspaceDir, 'smoke.tscn'),
  '[gd_scene load_steps=2 format=3]\n[ext_resource type="Script" path="res://smoke.gd" id="1"]\n[node name="Dynamic2DSmoke" type="Control"]\nlayout_mode=3\nanchors_preset=15\nanchor_right=1.0\nanchor_bottom=1.0\nscript=ExtResource("1")\n',
)

try {
  await new Promise((resolvePromise, reject) => {
    const env = process.platform === 'darwin'
      ? { ...process.env, SDL_JOYSTICK_HIDAPI: '0', SDL_JOYSTICK_IOKIT: '0', SDL_HIDAPI_LIBUSB: '0' }
      : process.env
    const child = spawn(godot, ['--path', workspaceDir, 'res://smoke.tscn'], { cwd: workspaceDir, env, stdio: 'inherit' })
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error('Godot dynamic2d smoke timed out'))
    }, 60000)
    child.once('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.once('exit', (code) => {
      clearTimeout(timer)
      code === 0 ? resolvePromise() : reject(new Error(`Godot dynamic2d smoke exited ${code}`))
    })
  })
  const report = JSON.parse(await readFile(join(output, 'report.json'), 'utf8'))
  assert.equal(report.success, true)
  assert.equal(report.live2dQpkLoaded, true)
  assert.equal(report.spineQpkLoaded, true)
  assert.equal(report.quiEmbedMounted, true)
  assert.equal(report.stageEmbedMounted, true)
  assert.equal(report.characterEmbedMounted, true)
  assert.equal(report.liveSrcRebound, true)
  assert.equal(report.motionWaitResolved, true)
  assert.equal(report.spineWaitResolved, true)
  assert.equal(report.parentOwnedSurvived, true)
  assert.ok(report.embedEventsCount >= 2)
  process.stdout.write(`Godot 4.7.2 dynamic2d + Embed evidence: ${output}\n`)
}
finally {
  if (userRoot)
    await rm(join(userRoot, userDirIdentity), { recursive: true, force: true })
}
