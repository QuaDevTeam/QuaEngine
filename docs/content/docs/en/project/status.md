---
title: "Project status"
description: "Repository status as of December 30, 2026, covering all five render targets, QuaUI/QuaAudio/QuaLix ecosystem, Live2D/Spine, CLI publishing, and test limits."
order: 1
---

## Upgrading to QuaEngine 0.3.0

Upgrade the engine, Quack, renderers and plugins together to `0.3.0`. QuaUI, QuaAudio and QuaLix use `0.2.0` on npm. [QuaUI #1](https://github.com/QuaDevTeam/QuaUI/issues/1) covers sliders with very small steps or fractional minimum values. Both the TypeScript and Rust controls preserve these values.

- Native runs Hermes bytecode. Rebuild the application and its executable runtime QPKs with the matching SDK after migrating from JavaScriptCore.
- Godot and Unity use Hermes by default. Set `build.jsEngine` to `quickjs` for source execution without the Hermes SDK. Each npm host supplies its own Rust sources and locked dependencies for the generated project.
- Use `@quajs/plugin-audio` for rooms and live effects. Web processing requires a secure context and `webSecurity.csp.allowWebAssembly`.
- Re-encode older QuaLix videos from their original sources for the current QLX v9 decoder.

### Rust packages

Use [quaui](https://crates.io/crates/quaui) for UI, with [quaui-desktop](https://crates.io/crates/quaui-desktop), [quaui-display](https://crates.io/crates/quaui-display) and [quaui-vector](https://crates.io/crates/quaui-vector) as needed. Media libraries include [quaaudio](https://crates.io/crates/quaaudio), [qualix](https://crates.io/crates/qualix), [quajs_audio_effects](https://crates.io/crates/quajs_audio_effects) and [quajs_audio_hrtf](https://crates.io/crates/quajs_audio_hrtf). Install the audio tool with `cargo install quaaudio --locked` and the [video tool](https://crates.io/crates/qualix-cli) with `cargo install qualix-cli --locked`.

## Implemented capabilities

| Area                        | Current status                                                                                                                                                                                                                                                           |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Narrative & state           | Scenes, resumable scene stack (`@PushScene` / `@PopScene` / `@GotoScene`), dialogue, choices, characters, checkpoints, save/load, story graph, and chapter selection                                                                                                     |
| Web                         | Shared DOM/WebAudio runtime, logical stage scaling, plus Vue, React, and Svelte thin adapters                                                                                                                                                                            |
| Cocos                       | Standalone Creator 3.8.8 workspace generation, shared QuaUI (QUI/TSX), dynamic character projection and QuaLix decoding, Web/macOS builds, persistence, and media projection; generic host falls back or warns and ignores unsupported capabilities                      |
| Godot                       | Standalone Godot 4.7.x project, GDExtension with Hermes, shared scene projection, QuaUI, dynamic scene nodes and QuaLix playback, persistence; build-time static QPK only                                                                                                    |
| Unity (initial integration) | Unity 6.3 LTS (6000.3.28f1) project and local UPM embedded package, Hermes VM, shared scene projection, dynamic node binding, and QuaLix frame decoding; pending real Editor and Player verification                                                                    |
| Native                      | Rust + Hermes + wgpu + standalone QuaUI submodule, with MP4/QuaLix video backgrounds, shader layer compositing, on-demand loading verification bundle, HDR/240 Hz display output, and iOS/Android mobile builds                                                  |
| Shared ecosystem            | **QuaUI** (TSX/QUI and QSS cross-platform UI), **QuaAudio** (`.qaa`/`.qaab` lossless and spatial VBR audio codec + solid banks), and **QuaLix** (`.qlx` lossless RGBA / VBR / CBR / HDR10 game video)                                                                    |
| Embedded module export      | `--embedded` exports story submodules and session protocols for Web, Godot, Creator, Unity, and macOS Native C ABI 1                                                                                                                                                     |
| Feature plugins             | Background, audio, animation (including scoped shader and dynamic model timelines), sprite/UI skin, Live2D, Spine, fonts, backlog, gallery, achievement, inventory, settings, startup asset loading, and embedded sessions                                               |
| Dynamic content             | Side-by-side Runtime QPK mounting, signature and hash checks, script and plugin activation, story graph deltas, idempotent migrations, and guarded unload (subject to target support)                                                                                    |
| Authoring toolchain         | QuaScript compiler and HMR, Quack multi-target bundler, Vite plugin, `create-qua-game` scaffolder (end-to-end verified), project diagnostics, language server, and Native UI VS Code extension                                                                           |
| Standalone Editor           | Electron + Lit/SCSS workbench, Monaco, dockable panels, startup rehearsal, visual scene navigation, character/animation and Live2D/Spine inspection & preview, Git, production builds, plugin marketplace, Web/Native preview, Inspector, and performance/storage panels |
| AI writing assistant        | Built-in Novel Writer with project context, staged review, and guarded script draft writeback                                                                                                                                                                            |
| Docs site                   | Built on **svedocs 0.5.0** and SvelteKit 3 with page transitions, full Chinese/English handbook coverage, architecture diagrams, API Reference, package references, locale-scoped search, machine-readable Markdown, and generated social cards                                            |

## Recent milestones (2026-12-07)

- **QuaUI / QuaAudio / QuaLix ecosystem integration**: Alongside `packages/quaui` (`@quajs/quaui`), integrated the standalone audio codec and solid audio bank submodule **[QuaAudio](https://github.com/QuaDevTeam/QuaAudio)** (`packages/quaaudio`) and the game video codec and multi-engine runtime **[QuaLix](https://qualix.quaengine.com/en/)** (`packages/qualix`), wired through Quack across Web, Cocos, Godot, Unity, and Native.
- **Live2D / Spine dynamic models across targets and Editor**: Added `@quajs/plugin-live2d` and `@quajs/plugin-spine`, routed character and overlay embed events through `@quajs/renderer-scene`, enabled dynamic scene node binding and QuaLix frame decoding in Cocos, Godot, and Unity, and added Live2D/Spine asset inspection and dynamic model tracks in the Editor.
- **Public npm release**. QuaEngine, QuaUI, QuaAudio, and QuaLix released 61 package versions, including the update to `@quajs/store@0.2.0`. Both templates install and build with the public CLI and SDK. The Vue production preview loads the QPK, advances dialogue, and opens settings. [create-qua-game](https://www.npmjs.com/package/create-qua-game) · [QuaJS npm organization](https://www.npmjs.com/org/quajs)
- **Docs upgraded to svedocs 0.5.0**: Enabled client-side page transitions (`pageTransition`), aligned `SearchPopup`, single-wrapper scrollable tables, and the sidebar scroll fade mask, verified across all four browser smoke suites.

## Milestones (2026-11-30)

- **Standalone QuaUI submodule**: `packages/quaui` (`@quajs/quaui`) now lives in its own Git submodule and ships inside Editor SDK archives, owning TSX/QUI and QSS layout and drawing. QuaEngine keeps pipeline wiring, overlay registration, QPK asset lookup, and narrative state.
- **Native mobile, media, and display upgrades**: Added standalone iOS (15.4+) and Android (API 28+ / Vulkan 1.1) build paths, app-private save persistence, and wgpu surface recovery. Also added MP4 background video, full-frame crossfades, shader layer compositing, animation-timeline scoped shaders, the `startupAssets` on-demand loading verification bundle, HDR/EDR and Follow Display (up to 240 Hz), gamepad navigation, and a mobile blur/atlas performance review (see [2026-11-21 performance review](/docs/en/reviews/native-renderer-mobile-performance-2026-11-21)).
- **Startup orchestration and Editor rehearsal**: `@quajs/plugin-asset-loading` (`defineBootstrap`) and resumable QuaScript scene navigation (`@PushScene` / `@PopScene` / `@GotoScene`) now power the Demo's optional opening movie (`VITE_QUA_OPENING=1`) and looping video title screen. The Editor adds startup flow rehearsal, a Startup & Scenes outline index, and visual editors for scene transitions and video backgrounds in Statement Properties.
- **Docs and API Reference**: Upgraded the docs site to **svedocs 0.4.0** and SvelteKit 3, added the [API Reference](/docs/en/reference/api) covering repository packages, and completed Chinese/English bilingual coverage across handbook, reference, and design pages.

## Embedded modules and initial Unity integration (2026-11-14)

Run `quack project build --target <target> --embedded --all` to export a story submodule for an existing host app. Paired with `@quajs/plugin-embedded`, it accepts host inputs, waits for saves to flush, and returns a completed, cancelled, or error terminal state:

- Web (`qua-embedded` v1 + iframe SDK), Godot (`module.tscn` + `open_story()`), and Creator (`start()` + scoped inputs) have each run the embedded session flow in their respective hosts.
- Native exports C ABI 1 dynamic and static libraries on macOS; the parent application supplies a `CAMetalLayer` and drives `tick`/`poll`.
- Unity ships an initial 6.3 LTS desktop integration and local UPM package (`com.quajs.unity-host`) built on `@quajs/renderer-scene` and `@quajs/scene-runtime`. Because the build environment does not yet have a real Unity Editor installed, C# compilation, Play Mode, Player builds, and IL2CPP are still unverified. See [Host versions and compatibility](/docs/en/platforms/compatibility) and [Exported module guide](/docs/en/guides/exported-module) for exact support limits.

## Godot integration

Quack generates standalone Godot 4.7 projects directly from the same Demo source. Story JS runs as Hermes bytecode within a Rust GDExtension, while Godot nodes draw QuaUI (QUI/TSX, QSS), characters, dialogue, choices, and media via the shared scene renderer—with no Node server, WebView, or source checkout at runtime. Setup instructions live in [Godot standalone projects](/docs/en/platforms/godot).

macOS is the first platform verified end to end; Windows and Linux native build paths are wired up but still need execution on those operating systems. Repository media fixtures and standalone bundle tests verify basic decoding and tamper rejection, but they do not replace full-story playthroughs or listening checks. Godot currently supports build-time static QPKs only, and still differs from Web on parametric audio EQ, non-`normal` blend modes, and image shadows—see [Godot host reference](/docs/en/reference/godot-host).

## Native runtime changes

Native development, packaged apps, the embeddable library, signed runtime packages, Godot and Unity all run on one pinned Hermes version. macOS runs cover the demo's development window and packaged app, the embeddable library, Godot, and loading, upgrading and removing signed packages. See [Native bytecode runtime](/docs/en/design/native-aot-runtime).

Bridge benchmarks in that report only measure call overhead under fixed workloads and cannot predict full-game frame rates. Windows cross-compilation checks do not replace running real Windows binaries, and iOS/Android mobile packages still require testing on physical devices.

## Cocos update (2026-10-12)

Quack builds standalone Creator 3.8.8 workspaces from the published package outputs, verified locally in Creator Web preview and macOS desktop builds. Media fixtures cover audio gain, 8-band EQ, playback rate, fullscreen muted SDR H.264 video, and numeric image animations, with real-restart persistence checks for saves and settings. See [Cocos and Creator workspaces](/docs/en/platforms/cocos), [Cocos media parity](/docs/en/platforms/cocos-media), and the [Cocos integration audit](/docs/en/design/cocos-integration-audit).

Three-way comparisons currently cover production Web, Creator Web, and Cocos macOS. The Demo's gallery and achievement catalogs are currently empty, so those unlock flows are not yet exercised there. Physical phones, unmuted audio/video sync, HDR, skeletal/particle systems, and OS-level input automation also remain to be tested.

## What is next

Current priorities are narrowing rendering and text-layout differences across targets, adding React and Svelte starter templates, finishing verification on Unity, Windows/Linux, and physical mobile devices, refining third-party plugin publishing and review, and expanding the Demo script and staging.

Public APIs may change during the `0.x` series. Pin all dependency versions in production projects and run full reading, branching, and save/load regressions on your target hardware.
