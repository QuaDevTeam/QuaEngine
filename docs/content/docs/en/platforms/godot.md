---
title: "Godot standalone projects"
description: "Generate Godot 4.7 API projects from QuaEngine with shared stories, static QPK bundles, embedded Control hosting, and verification limits."
order: 4
---

## Runtime architecture

Godot is a standalone `godot-core` target: a Rust GDExtension runs the engine and story JavaScript in [Hermes](#choose-the-javascript-engine), while Godot nodes draw the shared scene projection. The runtime needs no Node server, browser, or WebView, and is built separately from the Hermes + wgpu [Native target](/docs/en/platforms/native).

`@quajs/renderer-scene` and `@quajs/scene-host` define the projection layer and host contracts shared across Cocos, Godot, and Unity. `@quajs/renderer-godot` is a thin adapter, and `@quajs/godot-host` implements Godot asset loading, input, media, and persistence. Story state stays in the engine and store; player intents return to the engine through `@quajs/pipeline`.

## Run the repository demo first

Install Godot **4.7**, Rust/Cargo, and a C compiler before starting. Also [build the Hermes SDK](#choose-the-javascript-engine) once (unless you set `build.jsEngine: quickjs`). The GDExtension compiles against the 4.7 API and declares 4.7 as its minimum version; newer 4.x minor releases require regression testing, and Godot 5 is not supported—see [Host versions and compatibility](/docs/en/platforms/compatibility). If your project transcodes video, also install FFmpeg with **libtheora/libvorbis** (on macOS, Homebrew `ffmpeg-full` is picked up automatically by the demo build script).

From the repository root:

```sh
pnpm install
pnpm exec turbo run build --filter=demo^...
pnpm --dir demo build:godot
pnpm --dir demo run:godot
```

Output lands in `demo/dist/godot/workspace` with `project.godot`, the main scene, the host-compiled GDExtension dynamic library, the compiled game program, QPK asset bundles, Rust sources, and `target-bundle-manifest.json`. You can copy that directory outside the repository and run it standalone (the compiled dynamic library matches the build host's OS and CPU architecture).

To open the generated project in the Godot editor:

```sh
pnpm --dir demo edit:godot
```

Double-clicking `project.godot` opens the Godot editor, where you press Run Project to launch the game; `run:godot` launches the game window directly. Override the Godot executable path with `GODOT_BIN` (defaults to `/Applications/Godot.app/Contents/MacOS/Godot` on macOS, or `godot` on `PATH` for Windows and Linux).

## Configure your own project

Merge the target block below into your existing `qua.project.yaml`, keeping your project identity, icons, and other targets intact. Make sure the referenced entry module, Vite config, and Quack asset workspace exist—the default Vue scaffolder does not generate Godot entries automatically.

```yaml
targets:
  godot:
    enabled: true
    projectDir: dist/godot/workspace
    layout: landscape
    build:
      entry: src/targets/godot/main.ts
      viteConfig: vite.godot.config.ts
      profile: debug
    assetTarget:
      name: godot
      platform: godot
      staticOnly: true
      pipeline:
        video: {format: ogv, rewriteExtension: false}
```

`build.entry` must export an async `bootstrap(services)` function. `services` provides `host`, `assets`, `adapter`, persistent `store`, normalized `project`, `layout`, static-bundle trust policy, and a module loader that rejects dynamic modules. Return the initialized `engine` and `destroy()`, plus optional `surfaceKeys`, `surfaceKeyPrefixes`, `features`, `renderDialogue`, `renderChoices`, and `characterBoxSize` for shared QUI or custom projection.

The generated project draws `UiSurfacePlugin` surfaces and Runtime QPK surfaces for you. Return `surfaceKeys` only when your game draws its own UI with QuaUI: it lists the other overlay keys to draw and turns off the built-in UI panels. `surfaceKeyPrefixes` defaults to `['surface/']`.

See the [demo Godot entry](https://github.com/QuaDevTeam/QuaEngine/blob/main/demo/src/targets/godot/main.ts), [shared scene bootstrap](https://github.com/QuaDevTeam/QuaEngine/blob/main/demo/src/targets/scene/main.ts), and [Godot Vite config](https://github.com/QuaDevTeam/QuaEngine/blob/main/demo/vite.godot.config.ts) for reference. When Vite compiles QuaScript and QUI/QSS, resolve public packages from their `dist` entry points.

From your game project directory:

```sh
pnpm exec quack project build --target godot --all
godot --path dist/godot/workspace
```

Only `godot-core-resolver` injects Godot startup code, and the generated startup shell reads `target-bundle-manifest.json`. Ordinary plugins, shared presets, and QPKs must never include Web, Cocos, Unity, or Native core code. The shared `scene` packages are target-neutral projection layers and are reused directly under the active target.

The generator stages QPKs, JavaScript, the dynamic library, and manifests in a temporary directory before swapping the marked output folder. Failed builds keep the previous output, and the generator refuses to overwrite an authored source directory. Published `@quajs/godot-host` packages bundle self-contained Rust sources and `Cargo.lock` under `dist/runtime` (copied into `addons/quaengine/runtime`), so projects outside the monorepo need no QuaEngine source checkout. Because every successful rebuild replaces the output folder, keep story, UI, and asset edits in your QuaEngine source project and regenerate.

## Choose the JavaScript engine

`build.jsEngine` selects what runs your game's JavaScript:

| Value | The project ships | Use it for |
| --- | --- | --- |
| `hermes` (default) | Bytecode in `qua/runtime.hbc` | Every project. Same engine and results as the Native target |
| `quickjs` | JavaScript in `qua/runtime.js` | Projects whose addon is rebuilt on other systems without the Hermes SDK |

Keep one engine for all targets of a game. The two sort and format some text differently: in QuickJS `'a'.localeCompare('B')` is `1`, in Hermes it is `-1`, and dates look different too. Hermes itself gives the same text results on every system and in every system language.

Hermes requires a prebuilt Hermes AOT SDK once per machine (and again when QuaEngine updates its pinned Hermes revision; building takes about ten minutes from a QuaEngine checkout, or point `QUA_HERMES_AOT_SDK_DIR` at an existing SDK directory):

```sh
python3 packages/native/sdk/prepare-hermes-aot.py .local/hermes-aot
```

Without the SDK, the build stops and prompts you either to supply `QUA_HERMES_AOT_SDK_DIR` / `.local/hermes-aot` or to set `build.jsEngine: quickjs` (which compiles directly from the bundled Rust sources with no SDK).

In release builds of the demo on an M5 Max that was busy with other work, playing 12 story steps gave:

| | Hermes | QuickJS |
| --- | --- | --- |
| Script time in the last 600 frames | 326–372 ms | 550–658 ms |
| Frames that used the whole 4 ms script budget | 34–39 | 75–93 |
| Launch to title screen | 1.9–2.3 s | 2.1–2.2 s |
| Memory | 1.6 GB | 1.4 GB |

- **Errors.** With `profile: debug`, errors name your original file and line. Release errors point into `runtime.js`, which is not shipped.
- **Systems.** `quajs_scene_vm` Hermes tests run in CI on macOS, Linux, and Windows; running inside Godot itself is tested on macOS arm64.
- **Rebuilding the addon.** A Hermes project contains the Hermes library for the system that generated it, about 12 MB. To support another system, generate the project there or use `quickjs`.
- **Trust.** Hermes does not validate bytecode. Treat `runtime.hbc` like the native library next to it.

## Embedding in an existing Godot project

To host a story inside an existing Godot game, copy the generated addon, the `qua/` folder, and target manifest into a dedicated subdirectory of your parent project while keeping your own source files and `ProjectSettings` (never point `projectDir` at your parent project). Attach `host.gd` to a parent `Control` region and configure it before adding it to the scene tree:

```gdscript
var module = preload("res://addons/quaengine/host.gd").new()
module.auto_start = false
module.standalone = false
module.content_root = "res://story-module/"
module.storage_namespace = "my-game/account-42"
module.size = Vector2(640, 360)
module.module_ready.connect(on_story_ready)
module.module_closed.connect(on_story_closed)
module.module_failed.connect(on_story_error)
add_child(module)
module.start_module()
# Wait for module_closed before freeing the node on exit or unload:
module.stop_module()
```

Keep the addon at `res://addons/quaengine` and place the `qua/` directory and target manifest under `content_root`. `storage_namespace` is required in embedded mode, and each mounted Control runs in its own JavaScript VM. The host fits its parent `Control` size, scopes focus to that region, and routes audio through a module-local bus. Closing the module never quits the parent project or changes the parent frame rate or Master bus volume. Whether to pause background execution when the Control is hidden is up to the parent project. Because main-thread teardown uses deferred cleanup, wait for `module_closed` after calling `stop_module()` before removing the parent node.

Running `pnpm --dir demo test:godot:embedding` launches a real window with two independent VMs and checks parent container sizing, storage isolation, close and restart, sibling isolation, preservation of authored nodes, and unchanged parent audio and frame rate. Results are written to `demo/.generated/godot-embedding-smoke`.

## Capabilities and limits

| Area | Current support |
| --- | --- |
| Stage and input | Fixed-aspect logical stage, letterbox bars, logical hit testing, keyboard, mouse (all three buttons and the wheel) and touch input |
| Images and text | PNG/WebP/JPEG, QuaLix (`.qlx`) static and animated textures, TTF/OTF fonts, CJK line-box adjustment, mixed-style `<Span>` text measurement, and typewriter dialogue |
| Shared UI | QUI/TSX, QSS, `<Embed>` custom slots, main menu, settings, backlog, chapter select, save/load, and save previews |
| Custom content and dynamic 2D | `QuaEngineHost` (`host.gd`) registers `<Embed>` content via `register_embed(key, target)` / `unregister_embed(key)` (matching `Callable` factories or existing `Node`s by `src -> nodeId -> type`, supporting in-place remounting and returning events via `emit_embed_event` / `RenderToLogicEvents.EMBED_EVENT`); includes `GDCubismUserModel` and `SpineSprite` detection with QPK byte resolution, or custom factories for external Live2D / Spine extensions |
| Audio | WAV/MP3/Ogg Vorbis, multiple buses, gain, fades, looping, playback rate, pause, seek, 3D placement with rooms, and live effects |
| Video | Theora/Ogg decoded from QPK; temporary decoded files are cleaned up on release and exit |
| Visual effects | Blur, backdrop blur, QSS `filter` on UI nodes and their children, alpha/luma masks, nine-slice textures, and frame capture |
| Persistence and trust | Project-scoped user-directory files, typed saves, transaction rollback, and exact static QPK byte-hash checks |

Existing QuaScript decorators work without Godot-specific script syntax. UI and animations use logical stage coordinates before the host maps them to window pixels, and the renderer keeps only nodes, media handles, and transient interaction state.

The Godot target currently supports **build-time static QPKs only** and explicitly rejects dynamic Runtime Packages and executable script modules. Parametric audio EQ, non-`normal` blend modes, and image `drop-shadow` are not yet aligned with Web, and blur sampling or font rasterization can differ slightly from browsers. A QSS colour filter written after a `blur()` can also differ slightly where it clips bright or dark colours, because the host blurs last. Edges of rotated boxes and images fade over one pixel in every Godot renderer, so they look smooth without MSAA.

macOS is the first platform verified end-to-end on real hardware. Windows and Linux have host build paths, but compiling, windowing, input, fonts, media, and save recovery must be tested directly on those operating systems. Exporting standalone desktop installers also requires matching Godot export templates, export presets, and your own signing and distribution pipeline.

## Verification

After generating the Godot project, run these repository checks sequentially:

```sh
pnpm --dir demo test:godot:native
pnpm --dir demo test:godot:audio
pnpm --dir demo test:godot:package
pnpm --dir demo test:godot:dynamic2d
```

`test:godot:native` launches the real Godot renderer against deterministic QPK media fixtures to verify audio PCM output, video advance/pause/seek, font metrics, frame capture, and cleanup, writing reports to `demo/.generated/godot-native-smoke`. `test:godot:audio` checks rooms and live effects in the headless engine: placement of an MP3, echoes after the end of a track, looping, speed, and pause. `test:godot:package` copies the generated workspace outside the repository without editor cache to test target isolation, cold startup, and tampered-QPK rejection using a temporary save directory, logging results to `demo/.generated/godot-package-smoke`. `test:godot:dynamic2d` opens a real Godot 4.7 window to test QPK-bundled Live2D/Spine asset resolution, QUI/stage/character `<Embed>` mounting and live `src` rebinding, `wait: true` motion completion, and custom `embed/event` callbacks, writing reports to `demo/.generated/godot-dynamic2d-smoke`.

Before shipping a game, walk through a full session in a real game window: start or resume reading, pick branches, save, quit and relaunch to load, change settings, open the backlog, and toggle UI visibility. When comparing visuals against Web, run the same story, assets, and window dimensions on both sides.

In `profile: debug`, passing `-- --qua-review-dir=<absolute-dir>` enables bounded snapshot, capture, and input debug hooks; `release` builds disable them completely. See [Godot host and standalone runtime](/docs/en/reference/godot-host) and [Godot renderer adapter](/docs/en/reference/renderer-godot) for host services, metrics, and debug interfaces.
