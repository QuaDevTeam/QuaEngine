---
title: "API reference overview"
description: "Index of public QuaEngine TypeScript packages, subpath exports, and architectural boundaries."
order: 0
---

This section documents the public TypeScript APIs of QuaEngine across the core runtime, render contracts and target renderers, all 16 official feature plugins and QuaScript decorators, platform adapters and the Native stack, and the compiler, generative, and bundler toolchain.

> Public packages are currently on the `0.x` track (`0.4.0` on public npm for engine, renderers, plugins, and tooling; `0.3.0` for QuaUI; `0.2.0` for QuaAudio and QuaLix) and still evolving. Symbol names, subpath exports, and parameter types are verified against each package's `package.json` and TypeScript source. For installation and build limits, read [Host versions and compatibility](/docs/en/platforms/compatibility) and [Project status](/docs/en/project/status).

## Sections

| Section | Coverage | Audience |
| --- | --- | --- |
| [Core runtime API](/docs/en/reference/api/core) | `@quajs/engine`, `@quajs/store`, `@quajs/pipeline`, `@quajs/assets`, `@quajs/plugin-discovery` | Gameplay logic authors, engine integrators, custom plugin developers |
| [Render contracts and renderer API](/docs/en/reference/api/render) | `@quajs/render-core` events and logical stage, `@quajs/renderer-web`, Vue/React/Svelte adapters, shared scene renderer, and Cocos/Godot/Unity adapters | UI customization, custom renderers, cross-target integration |
| [Feature plugins and QuaScript decorators API](/docs/en/reference/api/plugins) | All 16 official feature plugins, `@quajs/character`, and QuaScript decorators | Script writers, staging systems, and feature extensions |
| [Platform adapters and Native API](/docs/en/reference/api/platforms-native) | Web/Node/Memory/Cocos/Native asset and storage adapters, trust policies, shared `SceneHost` / `scene-runtime`, Cocos/Godot/Unity/Native hosts, and C ABI 1 | Multi-target builds, host bridges, native embedding |
| [Compiler, bundler, and tooling API](/docs/en/reference/api/tooling) | `@quajs/script-compiler`, `@quajs/quack`, `@quajs/audio-effects`, `@quajs/generative`, `@quajs/vite-plugin`, `@quajs/project-inspector`, `@quajs/language-server`, `create-qua-game`, `@quajs/utils`, `@quajs/logger` | Custom build pipelines, generative QPK pipelines, editor integration, CI automation |

## Architectural boundaries

Keep four boundaries intact when calling QuaEngine APIs:

1. **The engine owns game state.** Scenes, current step, background, characters, dialogue, choices, audio intent, flow control, and plugin projections belong to `@quajs/engine` and `@quajs/store`. Renderers read readonly projections (`QuaViewProjection`) and emit user intents; they do not persist authoritative game state.
2. **One event pipeline.** Logic-to-render updates (`LogicToRenderEvents`) and render-to-logic intents (`RenderToLogicEvents`) all travel through `@quajs/pipeline`. Do not introduce a second event bus.
3. **Logical stage coordinates first.** Positions, scale, camera offsets, clip regions, and animation tracks default to logical stage coordinates (`1920×1080` landscape preset or `1080×2340` portrait preset, origin at the top-left corner). Physical pixels, safe areas, and DPR are applied only at the final projection boundary.
4. **Target cores are mutually exclusive.** Web, Cocos, Godot, Unity, and Native are five isolated target families. Packaging injects one active target core through its target resolver; cross-target code belongs only in target-neutral packages (`@quajs/render-core`, `@quajs/scene-host`, `@quajs/renderer-scene`, `@quajs/scene-runtime`).

## Public package index

### Core runtime (`packages/core/*`)

| Package | Subpath exports | Responsibilities | Documentation |
| --- | --- | --- | --- |
| `@quajs/engine` | `.`, `./script-compiler` | Engine instance and lifecycle, scenes/dialogue/saves/rollback/flow control/Runtime QPK, global helpers, and plugin system | [Core API](/docs/en/reference/api/core#quajsengine) · [Global API](/docs/en/reference/engine) · [Plugin system](/docs/en/reference/plugin-system) |
| `@quajs/store` | `.` | Reactive state container, snapshots, save slots and preview metadata, storage backend contract | [Core API](/docs/en/reference/api/core#quajsstore) · [Package README](/docs/en/reference/store) |
| `@quajs/pipeline` | `.` | Event pipeline, middleware, pluggable transports, and wildcard listeners | [Core API](/docs/en/reference/api/core#quajspipeline) · [Package README](/docs/en/reference/pipeline) |
| `@quajs/assets` | `.` | Byte-first asset reads, static/workspace/dynamic QPK loading, patches, and localization catalogs | [Core API](/docs/en/reference/api/core#quajsassets) · [Package README](/docs/en/reference/assets) |
| `@quajs/plugin-discovery` | `.` | Scans project plugin manifests to collect decorator mappings and language-server contributions | [Core API](/docs/en/reference/api/core#quajsplugin-discovery) |

### Render contracts and renderers (`packages/render/*`)

| Package | Subpath exports | Responsibilities | Documentation |
| --- | --- | --- | --- |
| `@quajs/render-core` | `.` | Logic/render event enums, payload maps, `QuaViewProjection`, logical stage layout, and animation/overlay projections | [Render API](/docs/en/reference/api/render#quajsrender-core) |
| `@quajs/renderer-web` | `.`, `./audio`, `./devtools`, `./dom`, `./framework-host`, `./input`, `./qui`, `./react`, `./save-preview`, `./save-preview-capture`, `./skin`, `./plugins/*` (24 entries) | Framework-neutral browser DOM and WebAudio runtime plus official plugin subentries | [Render API](/docs/en/reference/api/render#quajsrenderer-web) · [Package README](/docs/en/reference/renderer-web) |
| `@quajs/renderer-vue` | `.`, `./save-preview`, `./styles/*`, `./plugins/*` (22 entries) | Vue 3 components and 18 readonly composables over `@quajs/renderer-web` | [Render API](/docs/en/reference/api/render#framework-adapters-vue-react-svelte) · [Package README](/docs/en/reference/renderer-vue) |
| `@quajs/renderer-react` | `.`, `./save-preview`, `./plugins/*` (22 entries) | React `QuaRenderer`, context provider, and readonly hooks | [Render API](/docs/en/reference/api/render#framework-adapters-vue-react-svelte) · [Package README](/docs/en/reference/renderer-react) |
| `@quajs/renderer-svelte` | `.`, `./save-preview`, `./plugins/*` (22 entries) | Svelte `quaRenderer` action and readonly stores | [Render API](/docs/en/reference/api/render#framework-adapters-vue-react-svelte) · [Package README](/docs/en/reference/renderer-svelte) |
| `@quajs/renderer-scene` | `.`, `./controller`, `./projection`, `./qui`, `./plugins/*` (23 entries), etc. | Shared scene projection runtime for Cocos, Godot, and Unity | [Render API](/docs/en/reference/api/render#shared-scene-renderer) · [Package README](/docs/en/reference/renderer-scene) |
| `@quajs/renderer-cocos` | `.`, `./qui`, `./plugins/*` (21 entries) | Cocos Creator renderer adapter | [Render API](/docs/en/reference/api/render#shared-scene-renderer) · [Package README](/docs/en/reference/renderer-cocos) |
| `@quajs/renderer-godot` | `.`, `./qui`, `./plugins/*` (21 entries) | Godot 4 renderer adapter | [Render API](/docs/en/reference/api/render#shared-scene-renderer) · [Package README](/docs/en/reference/renderer-godot) |
| `@quajs/renderer-unity` | `.`, `./qui`, `./plugins/*` (21 entries) | Unity 6.3 LTS renderer adapter | [Render API](/docs/en/reference/api/render#shared-scene-renderer) · [Package README](/docs/en/reference/renderer-unity) |

### Official feature plugins and characters (`packages/plugins/*` & `packages/game/*`)

| Package | Plugin ID / kind | QuaScript decorators | Documentation |
| --- | --- | --- | --- |
| `@quajs/character` | Character runtime | 12 (`@ShowCharacter`, `@SetExpression`, `@CharacterEnter`, etc.) | [Plugins API](/docs/en/reference/api/plugins#quajscharacter) · [Package README](/docs/en/reference/character) |
| `@quajs/plugin-achievement` | `achievement` | 2 (`@UnlockAchievement`, `@OpenAchievementBoard`) | [Plugins API](/docs/en/reference/api/plugins#quajsplugin-achievement) · [Plugin guide](/docs/en/plugins/achievement) |
| `@quajs/plugin-animation` | `animation` | 4 (`@DefineAnimation`, `@AnimationTimeline`, `@Key`, `@PlayAnimation`) | [Plugins API](/docs/en/reference/api/plugins#quajsplugin-animation) · [Plugin guide](/docs/en/plugins/animation) |
| `@quajs/plugin-asset-loading` | `asset-loading` | None (driven by `defineBootstrap` or instance methods) | [Plugins API](/docs/en/reference/api/plugins#quajsplugin-asset-loading) · [Plugin guide](/docs/en/plugins/asset-loading) |
| `@quajs/plugin-audio` | `audio` | 23 (`@AudioChapter`, `@PlayVoice`, `@SetAudioRoom`, `@SetAudioEffect`, etc.) | [Plugins API](/docs/en/reference/api/plugins#quajsplugin-audio) · [Plugin guide](/docs/en/plugins/audio) |
| `@quajs/plugin-background` | `background` | 11 (`@SetBackground`, `@VideoBackground`, `@ShowCgOverlay`, etc.) | [Plugins API](/docs/en/reference/api/plugins#quajsplugin-background) · [Plugin guide](/docs/en/plugins/background) |
| `@quajs/plugin-backlog` | `backlog` | 2 (`@Backlog`, `@NoBacklog`) | [Plugins API](/docs/en/reference/api/plugins#quajsplugin-backlog) · [Plugin guide](/docs/en/plugins/backlog) |
| `@quajs/plugin-embedded` | `@quajs/plugin-embedded` | None (host embedded-session protocol) | [Plugins API](/docs/en/reference/api/plugins#quajsplugin-embedded) · [Package README](/docs/en/reference/embedded) |
| `@quajs/plugin-fonts` | `fonts` | None (runtime font-face registration) | [Plugins API](/docs/en/reference/api/plugins#quajsplugin-fonts) · [Plugin guide](/docs/en/plugins/fonts) |
| `@quajs/plugin-gallery` | `gallery` | 2 (`@UnlockGallery`, `@OpenGalleryScene`) | [Plugins API](/docs/en/reference/api/plugins#quajsplugin-gallery) · [Plugin guide](/docs/en/plugins/gallery) |
| `@quajs/plugin-inventory` | `inventory` | 3 (`@GrantInventoryItem`, `@ConsumeInventoryItem`, `@SetInventoryItemQuantity`) | [Plugins API](/docs/en/reference/api/plugins#quajsplugin-inventory) · [Plugin guide](/docs/en/plugins/inventory) |
| `@quajs/plugin-live2d` | `live2d` | 11 (`@ShowLive2D`, `@BindCharacterLive2D`, `@PlayLive2DMotion`, etc.) | [Plugins API](/docs/en/reference/api/plugins#quajsplugin-live2d) · [Plugin guide](/docs/en/plugins/live2d) |
| `@quajs/plugin-settings` | `settings` | None (schema-based settings scope registration) | [Plugins API](/docs/en/reference/api/plugins#quajsplugin-settings) · [Plugin guide](/docs/en/plugins/settings) |
| `@quajs/plugin-spine` | `spine` | 11 (`@ShowSpine`, `@BindCharacterSpine`, `@PlaySpineAnimation`, etc.) | [Plugins API](/docs/en/reference/api/plugins#quajsplugin-spine) · [Plugin guide](/docs/en/plugins/spine) |
| `@quajs/plugin-sprite` | `sprite` (build and contract package) | None (PSD and nine-slice skin manifests plus Vite/Quack plugins) | [Plugins API](/docs/en/reference/api/plugins#quajsplugin-sprite) · [Plugin guide](/docs/en/plugins/sprite) |
| `@quajs/plugin-story-graph` | `storyGraph` | 12 (`@Chapter`, `@Scene`, `@Node`, `@ChapterSelect`, etc.) | [Plugins API](/docs/en/reference/api/plugins#quajsplugin-story-graph) · [Package README](/docs/en/reference/story-graph) |
| `@quajs/plugin-ui-surface` | `ui-surface` | 3 (`@OpenUiSurface`, `@UpdateUiSurface`, `@CloseUiSurface`) | [Plugins API](/docs/en/reference/api/plugins#quajsplugin-ui-surface) · [Plugin guide](/docs/en/plugins/ui-surface) |

### Platform adapters, Native, and tooling (`packages/platform/*`, `packages/native/*`, `packages/build/*`, `packages/utils/*`)

- **Asset, storage, and security adapters**: `@quajs/assets-web`, `@quajs/assets-node`, `@quajs/assets-memory`, `@quajs/assets-cocos`, `@quajs/assets-native`; `@quajs/store-web`, `@quajs/store-node`, `@quajs/store-cocos`, `@quajs/store-native`; `@quajs/security-web`, `@quajs/security-cocos` — see [Platform adapters and Native API](/docs/en/reference/api/platforms-native).
- **Target hosts and Native stack**: `@quajs/scene-host`, `@quajs/scene-runtime`, `@quajs/cocos-host`, `@quajs/godot-host`, `@quajs/unity-host`, `@quajs/native-contracts`, `@quajs/engine-native`, `@quajs/vite-plugin-native-ui`, and Native C ABI 1 (`qua_native.h`) — see [Platform adapters and Native API](/docs/en/reference/api/platforms-native).
- **Compiler, bundler, generative pipeline, and utilities**: `@quajs/script-compiler`, `@quajs/quack`, `@quajs/audio-effects` ([Package README](/docs/en/reference/audio-effects)), `@quajs/generative`, `@quajs/vite-plugin`, `@quajs/project-inspector`, `@quajs/language-server`, `create-qua-game`, `@quajs/utils`, and `@quajs/logger` — see [Compiler, bundler, and tooling API](/docs/en/reference/api/tooling).
