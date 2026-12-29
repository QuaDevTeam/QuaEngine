---
title: "Welcome to QuaEngine"
description: "QuaEngine documentation index: launch the editor, write QuaScript scenes, compose plugins, and ship across platforms."
order: 0
---

QuaEngine is a TypeScript visual novel engine with a standalone Electron editor. Write dialogue and branches in QuaScript, compose backgrounds, audio, and sprites with plugins, and ship to Web, Cocos, Godot, or Native (with an initial Unity 6.3 LTS integration).

## Start here

| Task | Guide |
| --- | --- |
| Run your first project | [Quick start](/docs/en/getting-started) |
| Write dialogue, narration, and choices | [Your first scene](/docs/en/getting-started/first-story) · [QuaScript](/docs/en/authoring/quascript) |
| Work in visual authoring tools | [Editor](/docs/en/editor) · [Character editor](/docs/en/editor/character) · [Animation editor](/docs/en/editor/animation) |
| Add backgrounds, music, and sprites | [Feature plugins](/docs/en/plugins) |
| Choose or target a platform | [Platform comparison](/docs/en/platforms) · [Web](/docs/en/platforms/web) · [Cocos](/docs/en/platforms/cocos) · [Godot](/docs/en/platforms/godot) · [Unity](/docs/en/platforms/unity) · [Native](/docs/en/platforms/native) |
| Embed in an existing app or check host versions | [Embedding guide](/docs/en/guides/embedding) · [Exported modules](/docs/en/guides/exported-module) · [Compatibility](/docs/en/platforms/compatibility) |
| Look up functions, options, and packages | [API Reference](/docs/en/reference/api) · [Reference index](/docs/en/reference) |
| Ship a game or incremental chapters | [Building and releasing](/docs/en/guides/releasing) · [Runtime QPK](/docs/en/guides/runtime-packages) |

## Three contracts

**The engine owns story state.** Scenes, dialogue, character positions, choices, settings, and audio intent belong to the engine and store. Renderers project that state onto the screen and send player clicks and choices back through `@quajs/pipeline`.

**Features are opt-in plugins.** Backgrounds, audio, animation, gallery, inventory, and achievements are separate plugins rather than hardwired core modules. Projects enable only the capabilities they need.

**Content ships in packages.** During development, Vite's virtual asset filesystem reads local files directly. For release, Quack builds assets into QPK bundles. Runtime additions mount as Runtime QPK packages under engine-owned trust checks, dependency resolution, migrations, and guarded unload.

## Language coverage

The creator handbook, API Reference, package docs, and design guides are maintained in both English and Chinese—use the locale selector in the header to switch languages on any page. Package references and design docs sync from repository READMEs and source documents at build time, with a direct GitHub source link at the bottom of each page. Dated [historical reviews](/docs/en/reviews) preserve their original record language; check the latest platform docs for current support.

See [Project status](/docs/en/project/status) for current capabilities and platform verification limits. APIs are still evolving—pin your dependencies and verify reading, branching, and save/load on your target devices before release.
