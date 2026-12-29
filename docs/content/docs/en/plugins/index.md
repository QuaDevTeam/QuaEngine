---
title: "Feature plugins"
description: "Attach optional plugins for audiovisual staging, backlog, galleries, settings, and loading flows while keeping narrative state in the engine."
collapsed: true
order: 3
---

## Pair logic plugins with renderer plugins

Logic plugins own feature state, runtime APIs, and view projections. Renderer plugins draw those projections and send user intents back through `@quajs/pipeline`. Shared Web implementations live under `@quajs/renderer-web/plugins/*`, and the Vue, React, and Svelte adapters wrap that layer directly.

```ts
import { BackgroundPlugin } from '@quajs/plugin-background'
import { AudioPlugin } from '@quajs/plugin-audio'

// `engine` is the QuaEngine instance created by your project.
engine.use(new BackgroundPlugin()).use(new AudioPlugin())
```

Follow your target platform template for registration order, renderer presets, and stylesheet imports. Official Web renderers never auto-import visual CSS.

## Plugin catalog

| Capability | Package / docs |
| --- | --- |
| Backgrounds, video, layers, and CG overlays | [Background](/docs/en/plugins/background) |
| BGM, voice, SFX, ambient, spatial rooms, and live effects | [Audio](/docs/en/plugins/audio) |
| Timelines and keyframes | [Animation](/docs/en/plugins/animation) |
| Character sprites, expressions, and UI skins | [Sprite](/docs/en/plugins/sprite) |
| Live2D Cubism models, motions, expressions, and lip sync | [Live2D](/docs/en/plugins/live2d) |
| Spine 2D skeletons, multi-track mixing, and skins | [Spine](/docs/en/plugins/spine) |
| Font registration and typography | [Fonts](/docs/en/plugins/fonts) |
| Dialogue history, rollback, and voice replay | [Backlog](/docs/en/plugins/backlog) |
| Galleries and CG unlocks | [Gallery](/docs/en/plugins/gallery) |
| Achievements, rewards, and notifications | [Achievement](/docs/en/plugins/achievement) |
| Items, categories, and quantities | [Inventory](/docs/en/plugins/inventory) |
| Player and developer settings | [Settings](/docs/en/plugins/settings) |
| Loading progress and retries | [Asset loading](/docs/en/plugins/asset-loading) |
| QuaUI TSX/QSS surfaces and cross-package slots | [UI surface](/docs/en/plugins/ui-surface) |
| Story routes and chapter selection | [Story graph](/docs/en/reference/story-graph) |
| Embedded story sessions and terminal result protocol | [Embedded session](/docs/en/reference/embedded) |

## Build your own plugin

Start with the [engine plugin system](/docs/en/reference/plugin-system) to define engine-owned state, lifecycle hooks, and pipeline events. If your plugin supports Runtime QPK packages, also handle package provenance, dependency collection, idempotent migrations, and unload cleanup.

For plugins that add Editor panels, see [Editor plugin contributions](/docs/en/design/editor-plugins) and the [Registry service reference](/docs/en/editor/registry). Note that the five target cores (Web, Cocos, Godot, Unity, and Native) are injected by their target resolvers at build time and cannot be registered as ordinary plugins.
