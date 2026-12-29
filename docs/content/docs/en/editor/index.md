---
title: "QuaEngine Editor"
seoTitle: "QuaEngine Editor handbook"
description: "Create projects, author scripts, inspect previews, and build games in the standalone QuaEngine workspace."
collapsed: true
order: 4
---

QuaEngine Editor is a standalone Electron authoring workspace. You can write QuaScript and TypeScript in Monaco, stage scenes and audio with Statement Properties, Character Browser, Animation Editor, and Voice Studio (**配音导演台**), and run your project's Web or Native development preview side by side.

This section is available in both English and Chinese. Use the language switcher at the top right to switch languages. The Editor application UI currently uses Chinese labels, so switching documentation language does not translate the app itself; English guides include matching Chinese UI labels where helpful.

## Start the editor

With Node.js ≥22.22.2 (`^22.22.2 || ^24.15.0 || >=26.0.0`; CI uses 22.x) and pnpm 12.30.1 installed, run from a checkout initialized with submodules:

```bash
pnpm install --frozen-lockfile
pnpm --dir packages/quaui install --frozen-lockfile
pnpm --dir packages/quaaudio install --frozen-lockfile
pnpm --dir packages/qualix install --frozen-lockfile
pnpm dev:editor
```

See [Get the editor](/docs/en/editor/downloads) for cloning (`--recurse-submodules`), prerequisites, and release status. Building the editor from source on macOS requires Xcode Command Line Tools and the matching Electron Node-API headers; running Native game previews or Native builds additionally requires Rust/Cargo, Python 3, CMake, and a staged Hermes SDK (`python3 packages/native/sdk/prepare-hermes-aot.py .local/hermes-aot`, plus `QUA_HERMES_AOT_SDK_DIR` for standalone projects outside the repository).

## Complete an authoring loop

1. [Create or open a project](/docs/en/editor/projects), then check its configuration and dependencies.
2. Edit dialogue and staging in Monaco, using [Statement Properties](/docs/en/editor/authoring) for dialogue, character, audio, and spatial room adjustments.
3. Prepare character variants, keyframe timelines, voice takes, recording effects, and spatial rooms with the [character browser](/docs/en/editor/character), [animation editor](/docs/en/editor/animation), and [Voice Studio](/docs/en/editor/authoring#update-the-voice-track-after-a-script-edit), then review and save the resulting drafts.
4. [Run and inspect a preview](/docs/en/editor/preview), jump to the cursor's step, and click through the affected choices.
5. Resolve any disk conflicts, save, and generate [production builds](/docs/en/editor/builds). Always verify the final target artifact directly on its platform.

## Find a workflow

| Task | Guide |
| --- | --- |
| Create games or plugins and manage source assets | [Projects and files](/docs/en/editor/projects) |
| Arrange panels, switch themes, and use terminals or Git | [Workspace and tools](/docs/en/editor/workspace) |
| Edit dialogue, decorators, voice takes, and audio effects | [QuaScript authoring](/docs/en/editor/authoring) |
| Inspect elements, storage, resources, and performance | [Preview and debugging](/docs/en/editor/preview) |
| Plan and rewrite scenes with AI | [Novel Writer](/docs/en/editor/novel-writer) |
| Install, toggle, or publish plugins | [Plugin marketplace](/docs/en/editor/marketplace) |
| Build Web or host desktop Native output | [Production builds](/docs/en/editor/builds) |
| Resolve setup, saving, and preview issues | [Troubleshooting](/docs/en/editor/troubleshooting) |
| Integrate the editor runtime or extension services | [Workbench reference](/docs/en/editor/workbench) · [Registry reference](/docs/en/editor/registry) |

## Current boundaries

Embedded preview targets Web and Native. Native layer embedding is currently implemented on macOS only, while Windows and Linux report unsupported rather than falling back to screenshot streaming. Cocos, Godot, and Unity generate standalone workspaces or embeddable packages through the project toolchain instead of appearing in the embedded preview menu.

Engine/store remains the single source of truth for game state. Editor forms and AI writeback only produce source drafts, and preview debugging communicates through the project's development protocol. Preview session storage, source files on disk, and production player saves are separate layers; see [storage and resources](/docs/en/editor/preview#storage-and-resources).
