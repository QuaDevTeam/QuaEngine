---
title: "Architecture and design"
description: "QuaEngine layered system architecture diagram, ecosystem components, and design documents for runtime QPKs, rendering, and targets."
collapsed: true
order: 8
---

## System architecture overview

QuaEngine strictly separates **narrative logic and authoritative state**, **event transport**, **shared ecosystem runtimes**, and **target renderers**. Authoring tools and compilers turn scripts and media into platform-neutral bundles; the engine advances story state and publishes readonly projections over a single pipeline; and five mutually exclusive target core families project visuals, audio, and input on their respective hosts.

<figure class="qua-diagram">
  <img class="qua-diagram-light" src="/diagrams/architecture-en-light.svg" alt="QuaEngine system architecture diagram (light theme) showing authoring toolchain, platform-neutral logic and state layer, @quajs/pipeline event bus, QuaUI/QuaAudio/QuaLix shared ecosystem submodules, and five isolated target families: Web, Cocos, Godot, Unity, and Native." width="1080" height="768" />
  <img class="qua-diagram-dark" src="/diagrams/architecture-en-dark.svg" alt="QuaEngine system architecture diagram (dark theme) showing authoring toolchain, platform-neutral logic and state layer, @quajs/pipeline event bus, QuaUI/QuaAudio/QuaLix shared ecosystem submodules, and five isolated target families: Web, Cocos, Godot, Unity, and Native." width="1080" height="768" />
  <figcaption>Current QuaEngine layered architecture: engine-owned state flows through @quajs/pipeline across shared ecosystem runtimes to five isolated render targets.</figcaption>
</figure>

### Layers at a glance

1. **Authoring & toolchain**: Creators write narrative scenes in QuaScript (`.qs`) and TypeScript, use **QuaEngine Editor** (Electron + Lit/SCSS, Monaco, Character & Animation tools, Live2D/Spine inspection, and Novel Writer), and build with **Quack**, the **Vite plugin**, and **`create-qua-game`**.
2. **Logic & authoritative state (platform-neutral)**: `@quajs/engine` (`SceneManager`, `RuntimeContentManager`) and `@quajs/store` own all progression, choices, saves, checkpoints, audio intent, and view projections. Non-core capabilities—background, audio, animation, sprites, Live2D, Spine, backlog, gallery, achievements, story graph, and embedded sessions—compose as independent plugins.
3. **Asset & package delivery**: `@quajs/assets` (QuaAssets) provides byte-first reading for build-time static QPKs and dynamic Runtime QPKs. Incremental runtime content ships strictly as Quack-built QPK packages with production hash/signature verification, provenance tracking, and guarded unload.
4. **Single event pipeline**: `@quajs/pipeline` and `@quajs/render-core` form the sole communication boundary between logic and rendering. Readonly projections authored in fixed logical stage coordinates (`1920 × 1080` landscape or `1080 × 2340` portrait) flow downward; player and host intents flow upward.
5. **Shared ecosystem submodules & scene layer**:
   - **[QuaUI](https://ui.quaengine.com/en/)** (`packages/quaui`, `@quajs/quaui` / Rust): Cross-platform TSX/QUI and QSS layout and surface renderer targeting DOM, scene graphs, and wgpu.
   - **[QuaAudio](https://github.com/QuaDevTeam/QuaAudio)** (`packages/quaaudio`, `@quajs/quaaudio` / Rust): Cleanroom spectral lossless and perceptual spatial VBR audio codec with `.qaa`/`.qaab` solid audio banks integrated into Quack.
   - **[QuaLix](https://qualix.quaengine.com/en/)** (`packages/qualix`, `@quajs/qualix` / Rust & WASM): Game video codec (`.qlx`) supporting bit-exact lossless RGBA, perceptual VBR, strict CBR, and 10-bit HDR across all targets.
   - **Shared scene layer** (`@quajs/renderer-scene`, `@quajs/scene-host`, `@quajs/scene-runtime`): Shared scene projection, resource leases, and VM scheduling contracts reused by Cocos, Godot, and Unity.
6. **Five mutually exclusive target core families**: **Web** (Vue / React / Svelte), **Cocos** (Creator 3.8.8), **Godot** (4.7.x GDExtension + QuickJS), **Unity** (6.3 LTS UPM + QuickJS), and **Native** (Rust + JavaScriptCore + wgpu for desktop, iOS/Android, and C ABI 1). Every build activates exactly one target core family and emits a single `target-bundle-manifest.json` consumed by project generators and startup shells.

## Runtime and assets

- [Dynamic Runtime QPK architecture](/docs/en/design/dynamic-runtime-qpk)
- [Web resource loading pipeline](/docs/en/design/web-asset-loading)
- [Native JavaScriptCore runtime](/docs/en/design/native-jsc-runtime)
- [Native AOT compilation and runtime](/docs/en/design/native-aot-runtime)

## Rendering and coordinates

- [Logical stage and screen adaptation](/docs/en/design/mobile-rendering-adaptation)
- [Background composition and animation](/docs/en/design/background-composition-animation)
- [Background transitions](/docs/en/design/background-transitions)
- [Native text layout and Web parity](/docs/en/design/native-text-layout)
- [Cocos integration audit](/docs/en/design/cocos-integration-audit)

## Editor extensions

- [Editor plugin contributions](/docs/en/design/editor-plugins)

The topic documents above preserve the original technical design specs. Check each document's date, current source code, and [Project status](/docs/en/project/status) when assessing target-by-target implementation coverage.
