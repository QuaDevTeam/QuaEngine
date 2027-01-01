<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/quaengine-readme-dark.png" />
    <img src="assets/brand/quaengine-readme-light.png" alt="QuaEngine, a visual novel engine. A ribbon-haired girl holds a scriptbook on a seaside platform at cherry-blossom dusk." width="960" />
  </picture>
</h1>

<p align="center">
  <strong>A TypeScript visual novel engine with an Electron authoring workspace and a cross-engine media ecosystem.</strong><br />
  QuaScript stories · Plugin-based staging · Web / Cocos / Godot / Unity / Native
</p>

<p align="center"><strong>English</strong> · <a href="README.zh-CN.md">简体中文</a></p>

<p align="center">
  <a href="#current-progress"><img src="https://img.shields.io/badge/version-0.4.0-b45172?style=flat&amp;labelColor=40363c" alt="Version 0.4.0" /></a>
  <a href="https://github.com/QuaDevTeam/QuaEngine/actions/workflows/ci.yml"><img src="https://github.com/QuaDevTeam/QuaEngine/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://quaengine.com/docs/en/"><img src="https://img.shields.io/badge/docs-quaengine.com-7d9ec0?style=flat&amp;labelColor=40363c" alt="Documentation" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/engine-Apache--2.0-92b8a3?style=flat&amp;labelColor=40363c" alt="Engine license: Apache 2.0" /></a>
  <a href="packages/editor/LICENSE"><img src="https://img.shields.io/badge/editor-MPL--2.0-b6a2ce?style=flat&amp;labelColor=40363c" alt="Editor license: MPL 2.0" /></a>
</p>

<p align="center">
  <a href="#quick-start">Quick Start</a> &nbsp;·&nbsp;
  <a href="#ecosystem">Ecosystem</a> &nbsp;·&nbsp;
  <a href="#render-targets">Targets</a> &nbsp;·&nbsp;
  <a href="https://quaengine.com/docs/en/">Documentation</a> &nbsp;·&nbsp;
  <a href="#current-progress">Progress</a> &nbsp;·&nbsp;
  <a href="#contributing">Contributing</a>
</p>

QuaEngine separates **engine-owned narrative state** from **stateless multi-target renderers**. Write stories in **QuaScript** and **TypeScript**, compose features through plugins, and deploy the same project to **Web, Cocos Creator, Godot, Unity, or Native**—backed by an integrated Electron Editor and a dedicated UI, audio, and video ecosystem.

<table>
  <tr>
    <td width="25%" valign="top">
      <h3>Write</h3>
      <p>QuaScript dialogue, branching, embedded TypeScript, and plugin decorators.</p>
      <a href="https://quaengine.com/docs/en/authoring/quascript/">QuaScript →</a>
    </td>
    <td width="25%" valign="top">
      <h3>Stage</h3>
      <p>One fixed logical stage for art, sprites, Live2D, Spine, audio, video, and shaders.</p>
      <a href="https://quaengine.com/docs/en/platforms/">Platforms →</a>
    </td>
    <td width="25%" valign="top">
      <h3>Author</h3>
      <p>Standalone Editor with Monaco, Character/Animation tools, Voice Studio, preview, and Novel Writer.</p>
      <a href="https://quaengine.com/docs/en/editor/">Editor →</a>
    </td>
    <td width="25%" valign="top">
      <h3>Extend</h3>
      <p>Composable plugins, <code>--embedded</code> modules, and verified Runtime QPKs.</p>
      <a href="https://quaengine.com/docs/en/guides/runtime-packages/">Runtime QPK →</a>
    </td>
  </tr>
</table>

```qs
@SetBackground('bg/station-night.png', { transition: { type: 'fade', duration: 400 } })
@PlayBGM('bgm/night-grid.ogg', { loop: true, fadeInMs: 600 })
The station lights come back one row at a time.
```

<sub>Feature packages contribute decorators via <code>./script-compiler</code>; the compiler wires imports and async steps automatically. See the <a href="https://quaengine.com/docs/en/authoring/quascript/">QuaScript guide</a>.</sub>

## Ecosystem

QuaEngine pairs its narrative core with three standalone, cross-engine companion modules (linked as Git submodules and integrated into Quack and all render targets):

| Project       | Package / Runtime                                                    | Role                                                                                                   | Links                                                                                                  |
| ------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| **QuaEngine** | `@quajs/engine`, `@quajs/quack`, `create-qua-game`, Editor           | Platform-neutral visual novel runtime, plugin system, bundler, CLI, and Electron IDE                   | [Docs](https://quaengine.com/docs/en/) · [API Reference](https://quaengine.com/docs/en/reference/api/) |
| **QuaUI**     | [`packages/quaui`](packages/quaui) (`@quajs/quaui` / Rust)           | Cross-platform UI authored in TSX/QUI or Rust with QSS, rendered to DOM, scene graphs, and `wgpu`      | [Website](https://ui.quaengine.com/en/) · [Repo](https://github.com/QuaDevTeam/QuaUI)                  |
| **QuaAudio**  | [`packages/quaaudio`](packages/quaaudio) (`@quajs/quaaudio` / Rust)  | Cleanroom spectral lossless & perceptual spatial VBR audio codec with `.qaa`/`.qaab` solid audio banks | [Repo](https://github.com/QuaDevTeam/QuaAudio) · [README](packages/quaaudio/README.md)                 |
| **QuaLix**    | [`packages/qualix`](packages/qualix) (`@quajs/qualix` / Rust & WASM) | Game video codec (`.qlx`) with bit-exact lossless RGBA, perceptual VBR, strict CBR, and 10-bit HDR     | [Website](https://qualix.quaengine.com/en/) · [Repo](https://github.com/QuaDevTeam/QuaLix)             |

## Render Targets

Each build activates exactly one mutually exclusive target core family via `target-bundle-manifest.json`, with no cross-target core leakage:

| Target     | Stack                                                      | Output & Status                                                                                                                                         | Guide                                                           |
| ---------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| **Web**    | `@quajs/renderer-web` + Vue / React / Svelte thin adapters | Shared DOM & WebAudio runtime, logical stage scaling, hash CSP/SRI, Runtime QPKs                                                                        | [Web guide](https://quaengine.com/docs/en/platforms/web/)       |
| **Cocos**  | `@quajs/renderer-cocos` + `@quajs/cocos-host`              | Standalone Creator 3.8.8 workspaces, shared QuaUI, QuaLix decoding, Web & macOS verified                                                                | [Cocos guide](https://quaengine.com/docs/en/platforms/cocos/)   |
| **Godot**  | `@quajs/renderer-godot` + `@quajs/godot-host`              | Standalone & embedded Godot 4.7.x projects, Rust GDExtension + Hermes (optional QuickJS), shared QuaUI & QuaLix; macOS verified, static QPK | [Godot guide](https://quaengine.com/docs/en/platforms/godot/)   |
| **Unity**  | `@quajs/renderer-unity` + `@quajs/unity-host`              | Unity 6.3 LTS (`6000.3.28f1`) standalone & UPM embedded package, C# uGUI + Hermes (optional QuickJS) + QuaLix; initial integration, Editor/Player validation pending | [Unity guide](https://quaengine.com/docs/en/platforms/unity/)   |
| **Native** | Rust + Hermes + `wgpu` + QuaUI                             | Desktop, iOS/Android mobile builds, HDR/240 Hz, shaders, Runtime QPKs, and macOS C ABI 1 embedded library                                               | [Native guide](https://quaengine.com/docs/en/platforms/native/) |

Need to embed a visual novel inside an existing app or game? See the [embedding guide](https://quaengine.com/docs/en/guides/embedding/), [exported module guide](https://quaengine.com/docs/en/guides/exported-module/), and [host compatibility matrix](https://quaengine.com/docs/en/platforms/compatibility/).

## Quick Start

### Option 1: Project Scaffolding CLI (`create-qua-game`)

```bash
pnpm create qua-game@0.4.0 my-game
# Scaffold a QuaEngine plugin
pnpm create qua-game@0.4.0 my-plugin --template plugin
```

`create-qua-game` and the QuaEngine SDK are available on public npm. The CLI includes verified `visual-novel-vue` and `plugin` templates. The source-built Editor also scaffolds projects with its portable SDK archives in `vendor/quajs`. See [create-qua-game on npm](https://www.npmjs.com/package/create-qua-game) and the [CLI reference](packages/build/create-qua-game/README.md).

### Option 2: Run the Editor or Demo from Source

Requires **Node.js `^22.22.2 || ^24.15.0 || >=26.0.0`** (22.x LTS recommended) and **pnpm 12.30.1**. Native, Godot, and Unity VM targets also require Python 3, CMake, a C++ compiler, Rust/Cargo, and a one-time Hermes SDK build (`python3 packages/native/sdk/prepare-hermes-aot.py .local/hermes-aot`); Editor source builds on macOS require Xcode CLT and Node-API headers.

```bash
git clone --recurse-submodules https://github.com/QuaDevTeam/QuaEngine.git
cd QuaEngine
pnpm install --frozen-lockfile
pnpm --dir packages/quaui install --frozen-lockfile
pnpm --dir packages/quaaudio install --frozen-lockfile
pnpm --dir packages/qualix install --frozen-lockfile

# Launch the standalone Editor (use File → New Project to create a runnable game):
pnpm dev:editor

# Or build demo dependencies and run the sample story in your browser:
pnpm exec turbo run build --filter=demo^...
pnpm --filter demo dev

# Optional — run once per machine before Native, Godot, Unity, or Quack VM builds:
# python3 packages/native/sdk/prepare-hermes-aot.py .local/hermes-aot
```

For step-by-step setup, first-scene walkthrough, and multi-target demo commands (Cocos, Godot, Unity, Native), see the **[Quick Start](https://quaengine.com/docs/en/getting-started/)** and **[Sample Story Guide](https://quaengine.com/docs/en/getting-started/demo/)**.

## Documentation & Architecture

Full tutorials, the **layered system architecture diagram**, platform guides, design specs, and searchable package/API references live in the bilingual **svedocs** handbook (English & Simplified Chinese, with Markdown twins and `llms.txt`).

**[Visit quaengine.com](https://quaengine.com)** · **[Read the Handbook](https://quaengine.com/docs/en/)** · **[Architecture Diagram](https://quaengine.com/docs/en/design/)** · **[API Reference](https://quaengine.com/docs/en/reference/api/)**

<a href="https://quaengine.com/docs/en/getting-started/first-story/">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/quaengine-docs-en-dark.png" />
    <img src="assets/brand/quaengine-docs-en-light.png" alt="The QuaEngine handbook: English navigation, the first-scene tutorial, highlighted QuaScript code, and a page outline." width="960" />
  </picture>
</a>

- **Engine owns state.** Story progress, choices, audio intent, and saves belong to `@quajs/engine` and `@quajs/store`; renderers are stateless projections.
- **Single communication bus.** All projections and user intents flow through `@quajs/pipeline` over fixed logical stage coordinates (`1920×1080` / `1080×2340`).
- **One target core per build.** Web, Cocos, Godot, Unity, and Native bootstrap families stay strictly isolated.

## Current Progress

**January 1, 2027 · Version `0.4.0`.** Public APIs and package boundaries may still evolve; validate target platforms before shipping. For detailed milestone notes and verification boundaries, see **[Project Status](https://quaengine.com/docs/en/project/status/)**.

| Area                    | Status Today                                                                                                                                                                                                                                                                         |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Narrative & plugins** | Resumable scene stack, dialogue, choices, characters, saves/checkpoints, story graph, backgrounds, audio (binaural HRTF room acoustics & live/file effects), animation (shaders & model tracks), QuaUI panels, sprites, Live2D, Spine, backlog, gallery, achievements, inventory, settings, startup loading, and `--embedded` sessions |
| **5 render targets**    | Web (Vue/React/Svelte), Cocos Creator 3.8.8, Godot 4.7.x (Hermes default, macOS verified), Unity 6.3 LTS (Hermes default, initial UPM integration; Editor/Player validation pending), and Native (Rust/Hermes/wgpu desktop, iOS/Android builds, C ABI 1)                             |
| **Shared ecosystem**    | QuaUI (`@quajs/quaui`, npm `0.3.0` and crates.io `0.2.0`), QuaAudio (`@quajs/quaaudio`) and QuaLix (`@quajs/qualix`, both npm `0.2.0` and crates.io `0.1.0`, alongside `quajs_audio_hrtf` and `quajs_audio_effects`), integrated across Quack and target hosts |
| **Dynamic Runtime QPK** | Side-by-side mounting, hash/signature trust verification, dynamic scripts/plugins, graph deltas, migrations, guarded unload (subject to target capability), and ACP/MCP Runtime QPK generation (`@quajs/generative`)                                                                 |
| **Editor & tooling**    | Electron + Lit/SCSS IDE, Monaco, Character/Animation/Live2D/Spine tools, Voice Studio (takes, audio effects & spatial rooms), Web/Native preview, Inspector, Runtime QPK debugger, plugin marketplace, Novel Writer, QuaScript compiler/LSP, Quack, and `create-qua-game` |
| **Documentation**       | Bilingual Chinese/English svedocs 0.5.0 handbook, architecture diagrams, API Reference, and `llms.txt`                                                                                                                                                                               |

## Contributing

Contributions across core runtime, target parity, plugins, tooling, and documentation are welcome!

- Read the **[Contributing Guide](https://quaengine.com/docs/en/project/contributing/)** (or [`CONTRIBUTING.md`](CONTRIBUTING.md)) for workspace setup, PR conventions (Conventional Commits), and verification commands.
- Follow **[AGENTS.md](AGENTS.md)** for architecture guardrails, and **[packages/editor/CONTRIBUTING.md](packages/editor/CONTRIBUTING.md)** for IDE contributions.
- Submit changes for **QuaUI**, **QuaAudio**, or **QuaLix** in their own repositories first.

## Brand & License

- **Engine & core packages:** **[Apache-2.0](LICENSE)** unless stated otherwise.
- **Standalone Editor (`packages/editor/`):** **[MPL-2.0](packages/editor/LICENSE)** (directory-specific license; covers the IDE, Character and Animation Editors, Voice Studio, and Novel Writer).
- The [Demo license](demo/LICENSE) permits local evaluation and demonstration of *Call Me Again Tomorrow*. The game-specific code, story, characters, audiovisual material, UI, icons, production files and their use in exports have separate proprietary terms. [Bundled fonts](demo/assets/fonts/OFL.txt) and [brand assets](TRADEMARKS.md) have their own terms. See [NOTICE](NOTICE) and [LEGAL.md](LEGAL.md).

<hr />

<p align="center">
  <img src="assets/brand/quaengine-favicon.png" alt="" width="40" height="40" /><br />
  <strong>A home for your next visual novel.</strong><br />
  <a href="https://github.com/QuaDevTeam">Made with care by QuaDevTeam</a>
</p>
