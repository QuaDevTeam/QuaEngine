<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/quaengine-readme-dark.png" />
    <img src="assets/brand/quaengine-readme-light.png" alt="QuaEngine, a visual novel engine. A ribbon-haired girl holds a scriptbook on a seaside platform at cherry-blossom dusk." width="960" />
  </picture>
</h1>

<p align="center">
  <strong>A TypeScript visual novel engine with an Electron authoring workspace.</strong><br />
  QuaScript stories · Plugin-based staging · Web / Cocos / Godot / Native
</p>

<p align="center"><strong>English</strong> · <a href="README.zh-CN.md">简体中文</a></p>

<p align="center">
  <a href="#current-progress"><img src="https://img.shields.io/badge/version-0.1.0-b45172?style=flat&amp;labelColor=40363c" alt="Version 0.1.0" /></a>
  <a href="https://github.com/QuaDevTeam/QuaEngine/actions/workflows/ci.yml"><img src="https://github.com/QuaDevTeam/QuaEngine/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/engine-Apache--2.0-92b8a3?style=flat&amp;labelColor=40363c" alt="Engine license: Apache 2.0" /></a>
  <a href="packages/editor/LICENSE"><img src="https://img.shields.io/badge/editor-MPL--2.0-b6a2ce?style=flat&amp;labelColor=40363c" alt="Editor license: MPL 2.0" /></a>
</p>

<p align="center">
  <a href="#start-creating">Quick start</a> &nbsp;·&nbsp;
  <a href="https://quaengine.com/docs/en/">Documentation</a> &nbsp;·&nbsp;
  <a href="#your-creative-workspace">Editor</a> &nbsp;·&nbsp;
  <a href="#try-the-demo">Demo</a> &nbsp;·&nbsp;
  <a href="#current-progress">Progress</a>
</p>

QuaEngine brings dialogue, branching stories, characters, and audiovisual staging into one project. Write in **QuaScript**, add behavior in **TypeScript**, and choose a **Web, Cocos, Godot, or Native** renderer. The engine owns the story; plugins and renderers bring it to life.

<table>
  <tr>
    <td width="33%" valign="top">
      <h3>Write</h3>
      <p>Dialogue and choices. Powered by TypeScript.</p>
      <a href="docs/content/docs/authoring/quascript.md">QuaScript →</a>
    </td>
    <td width="33%" valign="top">
      <h3>Stage</h3>
      <p>Art, music, and motion. One logical stage.</p>
      <a href="docs/content/docs/authoring/staging.md">Scenes →</a>
    </td>
    <td width="33%" valign="top">
      <h3>Extend</h3>
      <p>Plugins and QPK. Room for new chapters.</p>
      <a href="docs/content/docs/guides/runtime-packages.md">Packages →</a>
    </td>
  </tr>
</table>

## Start creating

Use **Node.js 22.12+** and **pnpm 12.3.4**, then start the editor from source:

The workspace uses the QuaUI submodule at `packages/quaui` for TSX and QSS rendering. In an existing clone, run `git submodule update --init` before installing dependencies.

```bash
git clone --recurse-submodules https://github.com/QuaDevTeam/QuaEngine.git
cd QuaEngine
pnpm install --frozen-lockfile
pnpm dev:editor
```

Choose **File → New Project** (文件 → 新建项目 in the current Chinese editor UI) to create a Vue + QuaScript game. The editor supplies portable SDK archives in the project, including the engine, renderer, script compiler, asset loading, and configuration. As of October 27, 2026, `create-qua-game` is not published on npm and public Editor releases are not available. See the [quick start](docs/content/docs/en/getting-started/index.md), then [write your first scene](docs/content/docs/en/getting-started/first-story.md). macOS editor builds require Xcode Command Line Tools and Node-API headers; Native/Godot game targets also require Rust.

## Write with QuaScript

QuaScript combines dialogue, choices, story metadata, and package-local decorators. For example, with the background and audio plugins enabled:

```qs
@SetBackground('images/bg/station-night.png', { transition: { type: 'fade', duration: 400 } })
@PlayBGM('audio/bgm/night-grid.ogg', { loop: true, fadeInMs: 600 })
The station lights come back one row at a time.
```

Asset paths above are illustrative. Feature packages publish decorators through their own `./script-compiler` entries; the compiler handles import wiring and async narrative steps. See the [compiler guide](packages/build/script-compiler/README.md) and [Vue starter](packages/build/create-qua-game/README.md).

## Your creative workspace

The standalone **QuaEngine Editor** brings project files, authoring tools, and previews together:

- **Write and navigate:** Monaco completion, diagnostics, definitions, story outlines, and visual QuaScript editing.
- **Arrange the scene:** character profiles, sprite resources, and animation timelines.
- **Preview and inspect:** embedded Web/Native previews, source navigation, Inspector, performance, and storage/resource inspection.
- **Manage the project:** movable docked panels, asset browsing, integrated terminals, Git changes, and target packaging.
- **Develop the idea:** built-in Novel Writer with project context and reviewed script drafts.

```bash
# From a checkout, after installing workspace dependencies:
pnpm dev:editor
```

[Editor setup and capabilities](packages/editor/README.en.md) · [Character editor](packages/editor/character/README.md) · [Animation editor](packages/editor/animation/README.md)

The plugin marketplace connects to the Cloudflare Workers + D1 registry at `registry.quaengine.com`. It includes npm ownership verification, automatic system / optional Jev review, scheduled sync, and editor publication. See the [publisher guide](packages/services/plugin-registry/README.md) and [editor plugin contracts](docs/design/editor-plugins.md).

## Documentation

A creator handbook with tutorials, searchable package references, architecture guides, and machine-readable pages, built with **svedocs 0.2.4**. The quick start, first-scene tutorial, and Editor handbook are available in English and Chinese; other creator guides are currently Chinese, and references retain their source language.

**[Visit quaengine.com](https://quaengine.com)** · **[Read the handbook](https://quaengine.com/docs/en/)**

<a href="https://quaengine.com/docs/en/getting-started/first-story/">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/quaengine-docs-en-dark.png" />
    <img src="assets/brand/quaengine-docs-en-light.png" alt="The QuaEngine handbook: English navigation, the first-scene tutorial, highlighted QuaScript code, and a page outline. Actual documentation site screenshot." width="960" />
  </picture>
</a>

<p align="center"><sub>English handbook, captured from the current production build in light and dark themes.</sub></p>

[Quick start](docs/content/docs/en/getting-started/index.md) · [First scene](docs/content/docs/en/getting-started/first-story.md) · [Authoring (Chinese)](docs/content/docs/authoring/index.md) · [Editor](docs/content/docs/en/editor/index.md) · [Platforms](docs/content/docs/platforms/index.md) · [Reference](docs/content/docs/reference/index.md)

```bash
pnpm --dir docs install --frozen-lockfile
pnpm docs:dev
# Check and produce the static site:
pnpm docs:check
pnpm docs:build
```

The site has its own pnpm workspace and builds without Rust or Electron. It supports local search, code copying, responsive layouts, dark mode, Markdown twins, and `llms.txt`. Tutorials live in `docs/content`; package references are generated from their original sources.

Static output is written to `docs/build/` and published to `quaengine.com` with Wrangler. See [site maintenance and deployment](docs/README.md) for local preview, production deployment, and live verification commands.

<details>
<summary><strong>Looking for a specific API or design document?</strong></summary>

| Topic                 | Start here                                                                                                                                                                                                                        |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Narrative and plugins | [Engine API](packages/core/engine/docs/global-api.md) · [Plugin system](packages/core/engine/docs/plugin-system.md) · [Story graph](packages/plugins/story-graph/README.md)                                                          |
| Rendering             | [Web](packages/render/web/README.md) · [Vue](packages/render/vue/README.md) · [React](packages/render/react/README.md) · [Svelte](packages/render/svelte/README.md)                                                               |
| Cocos and Godot       | [Cocos workspace](docs/content/docs/platforms/cocos.md) · [Godot project](docs/content/docs/platforms/godot.md) · [Shared scene renderer](packages/render/scene/README.md) · [Godot host](packages/platform/godot-host/README.md) |
| Assets and authoring  | [Quack](packages/build/quack/README.md) · [QuaScript](packages/build/script-compiler/README.md) · [PSD workflow](docs/guides/psd-sprite-ui-skin.md)                                                                               |
| Dynamic content       | [Runtime QPKs](docs/design/dynamic-runtime-qpk.md) · [Web security](docs/security/web-security.md)                                                                                                                                |
| Native                | [JavaScriptCore runtime](docs/design/native-jsc-runtime.md) · [UI authoring](docs/reviews/native-ui-authoring.md) · [Migration verification](docs/reviews/native-jsc-migration-2026-09-21.md)                                     |

</details>

## Try the demo

[**明天，请再一次呼唤我 — Call Me Again Tomorrow**](demo/README.md) is the in-development demo: a near-future coastal mystery about a sound archive, a radio station, and a broadcast arriving before it has been recorded.

The story and its staging are actively being revised. It has Web/Vue, Cocos, Godot, and Native entry points; the targets share a TSX/QUI + QSS product UI for the title menu, dialogue tools, chapter navigation, save/load, settings, and backlog. Artwork and full audiovisual staging remain in progress, and the gallery is not yet open. Targeted regression checks do not establish acceptance of every story branch.

```bash
pnpm install --frozen-lockfile
pnpm --filter demo dev
```

For the native development window, use `pnpm dev:native` after setting up the Rust/native prerequisites. See the [demo development guide](demo/README.md#开发) for build and validation commands.

To generate and run the standalone **Godot 4.7.x** demo, install Rust/Cargo, a C compiler, and FFmpeg with libtheora/libvorbis for video conversion, then run from the checkout:

```bash
pnpm exec turbo run build --filter=demo^...
pnpm --dir demo build:godot
pnpm --dir demo run:godot
# Open the generated project in the Godot editor:
pnpm --dir demo edit:godot
```

The relocatable project is written to `demo/dist/godot/workspace`. Its Rust GDExtension runs JavaScript in QuickJS and projects through Godot, without Node or a WebView at runtime. The current-host library is built locally; Windows/Linux still need runtime acceptance on those systems. Godot currently supports **static QPKs only**. See the [Godot guide](docs/content/docs/platforms/godot.md) for configuration, media/effect limits, validation and export prerequisites.

The demo's story, characters, artwork, and other creative content are proprietary evaluation material; see [demo/LICENSE](demo/LICENSE).

## Current progress

**October 27, 2026 · Version 0.1.0.** These capabilities are implemented in the repository. APIs and package boundaries may still change; validate your game's target platforms before release.

| Area            | Available today                                                                                                                                                             |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Story runtime   | Scenes, dialogue, choices, characters, checkpoints, save/load, story graphs, and chapter selection                                                                          |
| Web             | Shared DOM/WebAudio runtime, logical stage scaling, Vue reference adapter, and thin React/Svelte adapters                                                                   |
| Cocos           | Portable Creator 3.8.8 workspaces, shared QUI, Web/macOS builds, persistent saves, and media projection; optional host capabilities degrade gracefully                      |
| Godot           | Standalone Godot 4.7.x projects, Rust GDExtension + QuickJS, shared Cocos/Godot scene projection, QUI, media and durable saves; first runtime validation on macOS            |
| Native          | Rust + JavaScriptCore + wgpu, QUI/TSX and QSS, sprite/atlas rendering, nine-slice borders, rich text, and layer animation                                                   |
| Feature plugins | Backgrounds, audio, animation, sprite/UI skins, fonts, backlog, gallery, achievements, inventory, settings, and asset loading                                               |
| Runtime QPKs    | Side-by-side packages, trust verification, dynamic scripts/plugins, graph deltas, migrations, and save dependencies where supported by the target; Godot is static-QPK-only |
| Creator tools   | Electron + Lit/SCSS workbench, Monaco, docked panels, character/animation tools, Web/Native preview, Inspector, Git, packaging, marketplace, and Svelte-based Novel Writer  |
| Build and docs  | QuaScript compiler, HMR, Quack, Vite, project inspection, language tools, Vue starter, and searchable svedocs handbook                                                      |

The Rust/wgpu Native target uses **JavaScriptCore** for both the resident engine and dynamic QPK modules; its old QuickJS paths have been removed. Godot uses a separate QuickJS host. The [Native migration report](docs/reviews/native-jsc-migration-2026-09-21.md) records macOS runtime/product checks and Windows cross-target checks. It distinguishes those results from Windows linking/JIT, Linux execution, visible-window acceptance, and Web/native visual parity. GPU readback alone does not prove complete parity.

[Current capability overview](docs/content/docs/project/status.md) · [Platform support](docs/content/docs/platforms/index.md)

## Architecture

```mermaid
flowchart LR
  Author["QuaScript / TypeScript"] --> Engine["QuaEngine + feature plugins"]
  Engine <--> Store[("Engine-owned state")]
  Engine <--> Pipeline["@quajs/pipeline"]
  Pipeline <--> Renderer["Active renderer: Web / Cocos / Godot / Native"]
  QPK["Quack-built QPK"] --> Assets["QuaAssets"]
  Assets --> Engine
```

- **Logic owns state.** Scenes, progress, choices, audio intent, and feature projections belong to the engine/store. Renderers draw those projections and return user intents through `@quajs/pipeline`.
- **Web behavior is shared.** DOM projection, object URLs, WebAudio, stage math, and Web plugin factories live in `@quajs/renderer-web`; Vue, React, and Svelte adapt that runtime. Visual styles are explicitly imported.
- **Product UI can be shared.** The demo defines menus and panels once in TSX/QUI and QSS; Web, Cocos, Godot, and Native project the same UI. Web-only games can still use their own framework UI.
- **Scene projection is shared.** Cocos and Godot adapt `@quajs/renderer-scene` and `@quajs/scene-host`; each host owns its transient native nodes, media handles and input transport.
- **Packages extend the story.** Dynamic and AI-generated content travels through QPK Runtime Packages. Production executable content requires verification; activation, migrations, save dependencies, and unload are engine-owned.
- **Each build selects one target.** Web, Cocos, Godot, and Native have isolated bootstrap families. A target's bundle manifest drives its generated project and startup shell.

See the [Runtime QPK design](docs/design/dynamic-runtime-qpk.md) and [stage layout contract](docs/design/mobile-rendering-adaptation.md).

See the [Unity integration guide](docs/content/docs/platforms/unity.md) (Chinese) for the exact Editor pin, static-QPK boundary, parent Canvas lifecycle and unqualified scopes.

## Development

Use **Node.js 22.12+** and **pnpm `12.3.4`** for repository development. Individual runtime packages may declare a lower Node minimum; that is not the workspace toolchain baseline. Native work also requires Rust and the relevant platform build tools.

For integration into an existing application, read the [embedding guide](docs/content/docs/guides/embedding.md) and [host compatibility matrix](docs/content/docs/platforms/compatibility.md) (Chinese). Generated Creator/Godot projects are standalone outputs. Unity 6.3 LTS now has an experimental desktop adapter and generated UPM embedding package; Unity Editor/Player validation remains pending.

Run `pnpm deps:report` for updates, deprecations and npm advisories across the three independent workspaces. The [maintenance guide](docs/content/docs/project/dependencies.md) (Chinese) covers grouped upgrades, native dependencies and validation. Weekly reporting and Renovate configuration are included; bot activation and remote execution are separate from local configuration.

```bash
pnpm install --frozen-lockfile
pnpm run build
pnpm run test
pnpm run lint
pnpm run typecheck
```

For focused work:

```bash
pnpm --filter demo build
pnpm --filter create-qua-game test -- --run
pnpm --filter @quajs/renderer-vue test -- --run
pnpm native:verify
```

Contributions to runtime behavior, platform parity, plugins, examples, and documentation are welcome. Read [AGENTS.md](AGENTS.md) for architecture and validation rules. Feature changes should keep the matching package documentation and project skill current.

<details>
<summary><strong>Workspace map</strong></summary>

| Directory                               | Responsibility                                                                              |
| --------------------------------------- | ------------------------------------------------------------------------------------------- |
| [packages/core](packages/core/)         | Engine, store, pipeline, platform-neutral assets, and plugin discovery                      |
| [packages/game](packages/game/)         | Character APIs and story graph                                                              |
| [packages/plugins](packages/plugins/)   | Independent game feature plugins                                                            |
| [packages/render](packages/render/)     | Universal render contracts; Web/framework renderers and shared Cocos/Godot scene projection |
| [packages/platform](packages/platform/) | Web, Node, memory, Cocos and Godot adapters and host contracts                              |
| [packages/native](packages/native/)     | Native contracts/adapters, JavaScriptCore runtime, wgpu renderer, UI compiler, and tooling  |
| [packages/build](packages/build/)       | Quack, QuaScript compiler, Vite plugin, project inspector, starter, and language tooling    |
| [docs](docs/)                           | svedocs site, tutorials, generated package references, and theme                            |
| [demo](demo/)                           | Shared Web/Cocos/Godot/Native visual novel demo                                             |
| [packages/editor](packages/editor/)     | Electron authoring workspace, creative plugins, and built-in Novel Writer                   |

</details>

## Brand and license

QuaEngine’s emblem is a pink scriptbook with a Q inside a cherry blossom. A cream pencil rests across the Editor edition. The pink-haired portrait belongs to QuaDevTeam. See the [brand kit](assets/brand/README.md) for artwork and export instructions.

The standalone IDE's first-party source under `packages/editor/`, including its built-in Character Editor and Novel Writer, uses **[MPL-2.0](packages/editor/LICENSE)**. Other source packages use **Apache-2.0** unless stated otherwise. These are directory-specific licenses, not a choice of either license for IDE code.

We welcome [community contributions to the IDE](packages/editor/CONTRIBUTING.md). MPL permits commercial use and forks, while requiring distributed covered files and their modifications to remain available in source form under MPL. Contributing changes upstream is encouraged, not a license requirement. See the [IDE licensing guide](packages/editor/README.md#开源许可与社区共建) for scope and distribution obligations.

Names and brand artwork are reserved; the software licenses do not grant rights to reuse the mascot or logos. Demo creative content has its own proprietary terms. See [LICENSE](LICENSE), [NOTICE](NOTICE), [TRADEMARKS.md](TRADEMARKS.md), and [LEGAL.md](LEGAL.md).

<hr />

<p align="center">
  <img src="assets/brand/quaengine-favicon.png" alt="" width="40" height="40" /><br />
  <strong>A home for your next visual novel.</strong><br />
  <a href="https://github.com/QuaDevTeam">Made with care by QuaDevTeam</a>
</p>
