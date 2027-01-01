---
title: "Reference"
description: "TypeScript API references for QuaEngine packages alongside synced README documentation for runtimes, tooling, and platform hosts."
collapsed: true
order: 7
---

## API reference

Look up public TypeScript exports, subpath entries, event enums, plugin options, and QuaScript decorator signatures:

- [API reference overview](/docs/en/reference/api): Public package index, subpath exports, and architectural boundaries.
- [Core runtime API](/docs/en/reference/api/core): `@quajs/engine`, `@quajs/store`, `@quajs/pipeline`, `@quajs/assets`, and `@quajs/plugin-discovery`.
- [Render contracts and renderer API](/docs/en/reference/api/render): `@quajs/render-core` events and logical stage layout, `@quajs/renderer-web`, Vue/React/Svelte adapters, and the shared scene renderer.
- [Feature plugins and QuaScript decorators API](/docs/en/reference/api/plugins): All 16 official feature plugins, `@quajs/character`, and QuaScript decorators.
- [Platform adapters and Native API](/docs/en/reference/api/platforms-native): Asset, storage, and security adapters, `SceneHost` / `scene-runtime`, Cocos/Godot/Unity hosts, and Native C ABI 1.
- [Compiler, bundler, and tooling API](/docs/en/reference/api/tooling): `@quajs/script-compiler`, `@quajs/quack`, `@quajs/audio-effects`, `@quajs/generative`, `@quajs/vite-plugin`, `@quajs/project-inspector`, `@quajs/language-server`, and utilities.

## Engine core

The package pages below are synced from repository READMEs. Examples work in projects using the published `@quajs/*` npm packages (`0.4.0`, with QuaUI `0.3.0` and QuaAudio and QuaLix `0.2.0`), editor-scaffolded SDK projects, or a source workspace. For onboarding, start with [Quick start](/docs/en/getting-started).

- [Engine global API](/docs/en/reference/engine): Engine runtime and global shortcut helpers.
- [Engine plugin system](/docs/en/reference/plugin-system): Extension points, lifecycle hooks, and plugin discovery.
- [Pipeline event bus](/docs/en/reference/pipeline): The single event bus between logic and renderers.
- [Store state and persistence](/docs/en/reference/store): State containers, snapshots, and storage backends.
- [QuaAssets resource runtime](/docs/en/reference/assets): Byte-first asset reads, bundle loading, and platform adapter contracts.
- [Character and dialogue runtime](/docs/en/reference/character): `@quajs/character` profiles, sprites, expressions, dialogue, and animation helpers.
- [Story graph and chapters](/docs/en/reference/story-graph): Nodes, routes, and chapter-select projections.
- [Embedded session plugin](/docs/en/reference/embedded): Exported-module inputs, persistence hooks, and result callbacks.

## Build and language tools

- [QuaScript syntax and compiler](/docs/en/reference/quascript): Script syntax, compiler options, and configuration.
- [Quack bundler reference](/docs/en/reference/quack): Asset bundling, manifests, platform targets, Host SDK artifacts, and incremental patches.
- [Audio effects and presets](/docs/en/reference/audio-effects): `@quajs/audio-effects` offline and live effect chains, built-in presets, and JSON Schema for `audio.effects.yaml`.
- [Generative ACP/MCP pipeline](/docs/en/reference/generative): Standardized ACP + MCP generative Runtime QPK orchestration, five-stage verification, and version migration.
- [Vite integration](/docs/en/reference/vite): Development server and build wiring for Vite projects.
- [Project scaffolding CLI](/docs/en/reference/create-qua-game): Starter project initialization tool.
- [QuaScript language server](/docs/en/reference/language-server) and [VS Code QuaScript extension](/docs/en/reference/vscode).

## Renderers and platform hosts

- **Web family**: [Web renderer](/docs/en/reference/renderer-web), [Vue renderer adapter](/docs/en/reference/renderer-vue), [React renderer adapter](/docs/en/reference/renderer-react), [Svelte renderer adapter](/docs/en/reference/renderer-svelte), and [Web asset adapter](/docs/en/reference/assets-web).
- **Cocos family**: [Cocos renderer and shared QUI](/docs/en/reference/renderer-cocos), [Cocos Creator host and media](/docs/en/reference/cocos-host), and [Cocos save persistence](/docs/en/reference/store-cocos). See the [Cocos workspace guide](/docs/en/platforms/cocos) for setup order and [Cocos media parity](/docs/en/platforms/cocos-media) for media comparisons.
- **Godot family**: [Godot renderer adapter](/docs/en/reference/renderer-godot) and [Godot host and standalone runtime](/docs/en/reference/godot-host). Start with the [Godot standalone project guide](/docs/en/platforms/godot).
- **Unity family**: [Unity renderer adapter](/docs/en/reference/renderer-unity) and [Unity host and UPM package](/docs/en/reference/unity-host). See [Unity adaptation and embedding](/docs/en/platforms/unity) for scope and limits.
- **Shared scene layer**: [Shared scene renderer](/docs/en/reference/renderer-scene), [Shared scene host contract](/docs/en/reference/scene-host), and [Shared scene script runtime](/docs/en/reference/scene-runtime) (shared by Cocos, Godot, and Unity).
- **Native stack and QuaUI**: [Native runtime and mobile stack](/docs/en/reference/native-stack), [Native C ABI 1 SDK](/docs/en/reference/native-sdk), [Native UI VS Code extension](/docs/en/reference/native-vscode), and the standalone [QuaUI documentation](https://ui.quaengine.com/).

## Plugins and design docs

Browse features in the [plugin directory](/docs/en/plugins) (including the [Live2D plugin](/docs/en/plugins/live2d) and [Spine plugin](/docs/en/plugins/spine)) and internal specifications in [Architecture and design](/docs/en/design). For current per-platform support and verification limits, check [Project status](/docs/en/project/status) and the repository source.

Synced package reference pages are regenerated from each package's README during docs builds. To fix an error, follow the source link at the bottom of the page and edit the source file rather than `.generated`.
