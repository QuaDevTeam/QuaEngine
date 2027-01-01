---
title: "Project status"
description: "Repository status as of January 1, 2027, covering all five render targets, unified Hermes runtime, binaural HRTF spatial audio, QuaUI/QuaAudio/QuaLix ecosystem, and test limits."
order: 1
---

## Upgrading to QuaEngine 0.4.0

Upgrade the engine, Quack, target renderers and feature plugins together to `0.4.0`. This release uses `@quajs/quaui` `0.3.0`, and `@quajs/quaaudio` and `@quajs/qualix` stay at `0.2.0`. For new projects, run `pnpm create qua-game@0.4.0 my-game`.

- **QuaUI controls**: `Select`, `Switch` and stepped `Slider` also accept plain string options with one `onChange`. Existing options keep working, but the prop types are now unions, so wrappers that extend them need a small change. See the [QuaUI migration guide](https://github.com/QuaDevTeam/QuaUI/blob/main/docs/content/docs/en/migration.md). `List`, `VirtualList`, `Dialog`, `Drawer`, `Popup` and `FilePicker` are new. `FilePicker` works only in browsers and reports the chosen file's name, not its contents.
- **Plugin surfaces**: `UiSurfacePlugin` surfaces now appear, and they lay out again when the stage changes between landscape and portrait. Projects that Quack generates for Cocos, Godot and Unity draw them without extra setup, so rebuild those projects. A Web overlay host that sets `surfaceKeys` also needs `surfaceKeyPrefixes: ['surface/']`. Code that read `surface.projection` should read `surface.root`.
- **Canvas sharpness**: QuaUI `Canvas`, Live2D and Spine now match the screen's pixels at every window size. The `devicePixelRatio` passed to custom Live2D and Spine drivers includes the stage scale, while `width` and `height` stay in logical pixels.
- **Native Cocos and iOS apps**: Cocos macOS, iOS and Android apps built with `0.3.0` could fail at startup, and Native iOS builds stopped compiling. Rebuild both with `0.4.0`.

## Upgrading from 0.2.x to 0.3.0

These steps also apply if you move from `0.2.x` straight to `0.4.0`.

Upgrade the engine, Quack, target renderers, and feature plugins together to `0.3.0`, paired with npm `0.2.0` of `@quajs/quaui`, `@quajs/quaaudio`, and `@quajs/qualix` (QuaUI `0.2.0` fixes slider precision for very small steps and fractional minimums across both TypeScript and Rust controls; see [QuaUI #1](https://github.com/QuaDevTeam/QuaUI/issues/1)).

- **Native bytecode migration**: Native now runs Hermes bytecode exclusively. When upgrading from JavaScriptCore, rebuild your application and any executable Runtime QPKs with the matching Hermes SDK.
- **Godot and Unity JS engine**: Both targets default to Hermes. Set `build.jsEngine: 'quickjs'` to run JS source directly without installing the Hermes SDK. Each npm host package ships the Rust sources and `Cargo.lock` needed for generated projects.
- **Web spatial audio and live effects**: Configure room acoustics and live effects through `@quajs/plugin-audio`. Web DSP requires a secure context (HTTPS or `localhost`) and `webSecurity.csp.allowWebAssembly`.
- **QuaLix video format**: Re-encode older `.qlx` videos from their original sources for the QLX v9 decoder.

### Rust crates (crates.io)

Companion Rust crates are published on crates.io. QuaUI crates are at `0.2.0` (`quaui-display` at `0.1.1`) and the others are in the `0.1.0` series. Use [quaui](https://crates.io/crates/quaui) for UI alongside [quaui-desktop](https://crates.io/crates/quaui-desktop), [quaui-display](https://crates.io/crates/quaui-display), and [quaui-vector](https://crates.io/crates/quaui-vector) as needed; media and spatial-audio crates include [quaaudio](https://crates.io/crates/quaaudio), [qualix](https://crates.io/crates/qualix), [quajs_audio_effects](https://crates.io/crates/quajs_audio_effects), and [quajs_audio_hrtf](https://crates.io/crates/quajs_audio_hrtf). Install the standalone CLI encoders with `cargo install quaaudio --locked` and `cargo install qualix-cli --locked` ([qualix-cli](https://crates.io/crates/qualix-cli)).

## Implemented capabilities

| Area                        | Current status                                                                                                                                                                                                                                                           |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Narrative & state           | Scenes, resumable scene stack (`@PushScene` / `@PopScene` / `@GotoScene`), dialogue, choices, characters, checkpoints, save/load, story graph, and chapter selection                                                                                                     |
| Web                         | Shared DOM/WebAudio runtime, logical stage scaling, binaural HRTF spatial audio and live effects, QuaUI DOM projection, plus Vue, React, and Svelte thin adapters                                                                                                        |
| Cocos                       | Standalone Creator 3.8.8 workspace generation, shared QuaUI (QUI/TSX), dynamic character projection and QuaLix decoding, Web/macOS builds, persistence, and media projection; generic host falls back or warns and ignores unsupported capabilities                      |
| Godot                       | Standalone and embedded Godot 4.7.x projects, GDExtension (Hermes default, optional QuickJS), shared scene projection, QuaUI, dynamic scene nodes, QuaLix playback, HRTF/effects, and persistence; build-time static QPK only                                            |
| Unity (initial integration) | Unity 6.3 LTS (`6000.3.28f1`) standalone project and local UPM package, default Hermes VM (optional QuickJS), shared scene projection, dynamic node binding, and QuaLix frame decoding; pending real Unity Editor and Player verification                                |
| Native                      | Rust + Hermes + wgpu + QuaUI, with configurable cold-start presentation, binaural HRTF and audio effects, per-app desktop output routing, MP4/QuaLix video, shader compositing, HDR/240 Hz, and iOS/Android builds                                                       |
| Shared ecosystem            | **QuaUI** (TSX/QUI and QSS UI, interruptible page transitions, shared focus/form controls, inline rich text, sticky containers, and tables), **QuaAudio v2** (Constant-Quality VBR and lossless `.qaa`/`.qaab` solid banks), and **QuaLix v9** (`.qlx` lossless RGBA / VBR / CBR / HDR10 video) |
| Embedded module export      | `--embedded` exports story submodules and session protocols for Web, Godot, Creator, Unity, and macOS Native C ABI 1                                                                                                                                                     |
| Feature plugins             | Background, audio (including HRTF room acoustics and `@quajs/audio-effects`), animation (scoped shader and dynamic model timelines), QuaUI surfaces (`@quajs/plugin-ui-surface`), sprite/UI skin, Live2D, Spine, fonts, backlog, gallery, achievement, inventory, settings, startup asset loading (`@quajs/plugin-asset-loading`), and embedded sessions |
| Dynamic content             | Side-by-side Runtime QPK mounting, signature and hash checks, script and plugin activation, story graph deltas, idempotent migrations, guarded unload (subject to target support), and the `@quajs/generative` ACP/MCP Runtime QPK pipeline                              |
| Authoring toolchain         | QuaScript compiler and HMR, Quack multi-target bundler, Vite plugin, `create-qua-game` scaffolder (including `--browser` end-to-end verification), project diagnostics, language server, and Native UI VS Code extension                                                 |
| Standalone Editor           | Electron + Lit/SCSS workbench, Monaco, command palette and recent projects, Voice Studio (dialogue takes, recording effects, and spatial room preview), Runtime QPK debugger, Character/Animation/Live2D/Spine inspection & editing, startup rehearsal, plugin marketplace, Web/Native preview, and Inspector |
| AI writing assistant        | Built-in Novel Writer with project context, staged review, and guarded script draft writeback                                                                                                                                                                            |
| Docs site                   | Built on **svedocs 0.5.0** and SvelteKit 3 with page transitions, full Chinese/English handbook coverage, architecture diagrams, API Reference, package references, locale-scoped search, machine-readable Markdown, and generated social cards                          |

## Milestones (2027-01-01 · v0.4.0)

- **QuaEngine `0.4.0` with QuaUI `0.3.0`**: Released the engine, tools and starters on npm with QuaUI's lists, dialogs, drawers, popups and typed form controls. The QuaUI Rust crates moved to `0.2.0`.
- **Sharp canvases at every stage size**: QuaUI `Canvas`, Live2D and Spine follow window size, display density and stage scale on the Web, checked with official Live2D and Spine sample models.
- **Plugin surfaces on every scene target**: `UiSurfacePlugin` surfaces draw and take input in generated Godot and Cocos projects, covered by new engine tests. Unity uses the same code and still needs verification in the Unity Editor.
- **Native Cocos and iOS repairs**: The demo starts in the Cocos macOS app and in the Native iOS simulator app again, and CI now compiles the iOS target.

## Milestones (2026-12-30 · v0.3.0)

- **QuaEngine `0.3.0`, companion `0.2.0`, and crates.io `0.1.0` releases**: Aligned QuaEngine and CLI packages at `0.3.0` alongside npm `0.2.0` for `@quajs/quaui`, `@quajs/quaaudio`, and `@quajs/qualix`, bundled standalone host Rust sources and lockfiles, and published QuaUI, QuaAudio, QuaLix, `quajs_audio_effects`, and `quajs_audio_hrtf` to crates.io.
- **Hermes runtime unification and tri-OS CI**: Unified Native, Godot, and Unity on a pinned Hermes bytecode runtime by default and removed the legacy JavaScriptCore backend (keeping optional `build.jsEngine: 'quickjs'` for Godot and Unity), backed by CI Hermes host builds and automated tests on `macos-15`, `ubuntu-latest`, and `windows-latest`.
- **Binaural HRTF spatial audio, effects chain, and output routing**: Added multi-target binaural HRTF spatial audio and room acoustics (`quajs_audio_hrtf`), live and offline file audio effects (`@quajs/audio-effects`, `quajs_audio_effects`), and per-app desktop output device routing with automatic disconnect fallback and reconnect recovery on Native.
- **QuaUI surface plugin and UI primitives**: Added `@quajs/plugin-ui-surface` for TSX/QSS game panels alongside interruptible QuaUI page transitions, shared focus and form controls, inline rich text, sticky containers and tables, and extended pointer events.
- **Generative Runtime QPK pipeline (`@quajs/generative`)**: Added `@quajs/generative` to orchestrate, validate, and package mountable Runtime QPK bundles over ACP and MCP workflows via Quack.
- **QuaAudio v2, QuaLix v9, and Native cold-start controls**: Upgraded to QuaAudio v2 Constant-Quality VBR and QuaLix v9, and added configurable Native cold-start loader delay, minimum display duration, and instant-skip strategies in `@quajs/plugin-asset-loading`.
- **Editor Voice Studio, Runtime QPK debugger, and Registry discovery**: Added Voice Studio (dialogue take checks, `audio.effects.yaml` recording effects, and spatial room preview), the Runtime QPK debugger, Live2D/Spine model file previews, a command palette, and recent projects in the Editor, plus official package presets and keyword search in the Registry Worker.

## Milestones (2026-12-07)

- **QuaUI / QuaAudio / QuaLix ecosystem integration**: Alongside `packages/quaui` (`@quajs/quaui`), integrated the standalone audio codec and solid audio bank submodule **[QuaAudio](https://github.com/QuaDevTeam/QuaAudio)** (`packages/quaaudio`) and the game video codec and multi-engine runtime **[QuaLix](https://qualix.quaengine.com/en/)** (`packages/qualix`), wired through Quack across Web, Cocos, Godot, Unity, and Native.
- **Live2D / Spine dynamic models across targets and Editor**: Added `@quajs/plugin-live2d` and `@quajs/plugin-spine`, routed character and overlay embed events through `@quajs/renderer-scene`, enabled dynamic scene node binding and QuaLix frame decoding in Cocos, Godot, and Unity, and added Live2D/Spine asset inspection and dynamic model tracks in the Editor.
- **Public npm release**: Published 61 initial package versions across QuaEngine, QuaUI, QuaAudio, and QuaLix (with `@quajs/store` at `0.2.0`), verifying both starter templates and production Vue QPK playback against the public registry ([create-qua-game](https://www.npmjs.com/package/create-qua-game) · [QuaJS on npm](https://www.npmjs.com/org/quajs)).
- **Docs upgraded to svedocs 0.5.0**: Enabled client-side page transitions (`pageTransition`), aligned `SearchPopup`, single-wrapper scrollable tables, and the sidebar scroll fade mask, verified across all four browser smoke suites.

## Milestones (2026-11-30)

- **Standalone QuaUI submodule**: `packages/quaui` (`@quajs/quaui`) now lives in its own Git submodule and ships inside Editor SDK archives, owning TSX/QUI and QSS layout and drawing. QuaEngine keeps pipeline wiring, overlay registration, QPK asset lookup, and narrative state.
- **Native mobile, media, and display upgrades**: Added standalone iOS (15.4+) and Android (API 28+ / Vulkan 1.1) build paths, app-private save persistence, and wgpu surface recovery. Also added MP4 background video, full-frame crossfades, shader layer compositing, animation-timeline scoped shaders, the `startupAssets` on-demand loading verification bundle, HDR/EDR and Follow Display (up to 240 Hz), gamepad navigation, and a mobile blur/atlas performance review (see [2026-11-21 performance review](/docs/en/reviews/native-renderer-mobile-performance-2026-11-21)).
- **Startup orchestration and Editor rehearsal**: `@quajs/plugin-asset-loading` (`defineBootstrap`) and resumable QuaScript scene navigation (`@PushScene` / `@PopScene` / `@GotoScene`) now power the Demo's optional opening movie (`VITE_QUA_OPENING=1`) and looping video title screen. The Editor adds startup flow rehearsal, a Startup & Scenes outline index, and visual editors for scene transitions and video backgrounds in Statement Properties.
- **Docs and API Reference**: Upgraded the docs site to **svedocs 0.4.0** and SvelteKit 3, added the [API Reference](/docs/en/reference/api) covering repository packages, and completed Chinese/English bilingual coverage across handbook, reference, and design pages.

## Embedded modules and Unity verification limits

Run `quack project build --target <target> --embedded --all` to export a story submodule for an existing host app. Paired with `@quajs/plugin-embedded`, it accepts host inputs, waits for saves to flush, and returns a completed, cancelled, or error terminal state:

- Web (`qua-embedded` v1 + iframe SDK), Godot (`module.tscn` + `open_story()`), and Creator (`start()` + scoped inputs) have each run the embedded session flow in their respective hosts.
- Native exports C ABI 1 dynamic and static libraries on macOS; the parent application supplies a `CAMetalLayer` and drives `tick`/`poll`.
- Unity ships an initial 6.3 LTS desktop integration and local UPM package (`com.quajs.unity-host`) built on `@quajs/renderer-scene` and `@quajs/scene-runtime`. Because the build environment does not yet have a real Unity Editor installed, C# compilation, Play Mode, Player builds, and IL2CPP are still unverified. See [Host versions and compatibility](/docs/en/platforms/compatibility) and [Exported module guide](/docs/en/guides/exported-module) for exact support limits.

## Godot verification limits

Quack generates standalone Godot 4.7 projects directly from the same Demo source. Story JS runs as Hermes bytecode within a Rust GDExtension, while Godot nodes draw QuaUI (QUI/TSX, QSS), characters, dialogue, choices, and media via the shared scene renderer—with no Node server, WebView, or source checkout at runtime. Setup instructions live in [Godot standalone projects](/docs/en/platforms/godot).

macOS is the first platform verified end to end; Windows and Linux native build paths are wired up but still need execution on those operating systems. Repository media fixtures and standalone bundle tests verify basic decoding and tamper rejection, but they do not replace full-story playthroughs or listening checks. Godot currently supports build-time static QPKs only, and still differs from Web on parametric audio EQ, non-`normal` blend modes, and image shadows—see [Godot host reference](/docs/en/reference/godot-host).

## Native verification limits

Native development, packaged apps, the embeddable library, signed runtime packages, Godot and Unity all run on one pinned Hermes version. macOS runs cover the demo's development window and packaged app, the embeddable library, Godot, and loading, upgrading and removing signed packages. See [Native bytecode runtime](/docs/en/design/native-aot-runtime).

Bridge benchmarks in that report only measure call overhead under fixed workloads and cannot predict full-game frame rates. CI now builds and runs headless Hermes host and bridge tests on `macos-15`, `ubuntu-latest`, and `windows-latest`, but headless CI checks do not replace interactive Windows and Linux desktop window playtests, and iOS/Android mobile packages still require testing on physical devices.

## Cocos verification limits

Quack builds standalone Creator 3.8.8 workspaces from the published package outputs, verified locally in Creator Web preview and macOS desktop builds. Media fixtures cover audio gain, 8-band EQ, playback rate, fullscreen muted SDR H.264 video, and numeric image animations, with real-restart persistence checks for saves and settings. See [Cocos and Creator workspaces](/docs/en/platforms/cocos), [Cocos media parity](/docs/en/platforms/cocos-media), and the [Cocos integration audit](/docs/en/design/cocos-integration-audit).

Three-way comparisons currently cover production Web, Creator Web, and Cocos macOS. The Demo's gallery and achievement catalogs are currently empty, so those unlock flows are not yet exercised there. Physical phones, unmuted audio/video sync, HDR, skeletal/particle systems, and OS-level input automation also remain to be tested.

## What is next

Current priorities are narrowing rendering and text-layout differences across targets, adding React and Svelte starter templates, finishing verification on Unity, Windows/Linux, and physical mobile devices, refining third-party plugin publishing and review, and expanding the Demo script and staging.

Public APIs may change during the `0.x` series. Pin all dependency versions in production projects and run full reading, branching, and save/load regressions on your target hardware.
