---
title: "Quick start"
description: "Scaffold a Vue and QuaScript visual novel with create-qua-game or the standalone Editor, preview your story, and verify the build."
order: 1
---

## Prerequisites

Install **Node.js `^22.22.2 || ^24.15.0 || >=26.0.0`** (22.x LTS recommended) and **pnpm 12.30.1**. That is all you need to scaffold and run a Web visual novel:

```bash
node --version
pnpm --version
```

Additional toolchains are only needed for source Editor builds or native targets:

- **Building the Editor from source on macOS**: Xcode Command Line Tools and Node-API headers matching the repository's Electron version (if missing, the build error prints the exact install command).
- **Native, Godot, or Unity targets**: Rust/Cargo, Python 3, CMake, a C++ compiler, and a one-time Hermes SDK build (`python3 packages/native/sdk/prepare-hermes-aot.py .local/hermes-aot`). See the [workbench development reference](/docs/en/editor/workbench) for details.

## Create a new project

### Option 1: Scaffold from the terminal (fastest)

Use `create-qua-game@0.4.0` from npm to start a QuaEngine `0.4.0` project. Pinning the CLI version keeps pnpm from selecting an older starter immediately after a release.

```bash
pnpm create qua-game@0.4.0 my-game
cd my-game
```

Accept the default `visual-novel-vue` template and dependency installation prompt. See the [project scaffolding CLI reference](/docs/en/reference/create-qua-game) for all CLI flags.

### Option 2: Create from the standalone Editor

To work inside the visual authoring workspace (or scaffold offline-portable SDK projects from source), either [download QuaEngine Editor](/docs/en/editor/downloads) or launch it from a repository checkout:

```bash
git clone --recurse-submodules https://github.com/QuaDevTeam/QuaEngine.git
cd QuaEngine
pnpm install --frozen-lockfile
pnpm --dir packages/quaui install --frozen-lockfile
pnpm --dir packages/quaaudio install --frozen-lockfile
pnpm --dir packages/qualix install --frozen-lockfile
pnpm dev:editor
```

`packages/quaui`, `packages/quaaudio`, and `packages/qualix` are standalone Git submodules—installing their dependencies after cloning keeps the Editor, SDK packaging, and media codecs working. `dev:editor` builds the Editor dependencies, templates, and portable SDK archives, then opens the workbench. Choose **File → New Project**, pick a folder and name, and select `visual-novel-vue`. The Editor copies local SDK archives into `vendor/quajs` so the project can move outside the monorepo (installing third-party packages still requires npm access).

## Preview your project

In the Editor, open your project and start the Web preview. From a terminal inside the project directory, run:

```bash
pnpm install
pnpm run project:validate
pnpm run project:doctor
pnpm dev
```

Open the URL printed in the terminal to see Alice's sample greeting. Click the stage (or press Space / Enter) to advance the dialogue and pick a choice to confirm story progression works.

## Find the source files

| File                         | Purpose                                              |
| ---------------------------- | ---------------------------------------------------- |
| `src/game/scenes/opening.qs` | Your first scene                                     |
| `src/game/bootstrap.ts`      | Engine, plugins, initial scene, and renderer wiring  |
| `qua.project.yaml`           | Game identity, icons, and release targets            |
| `assets/`                    | Backgrounds, sprites, audio, and other source assets |
| `src/game/styles.css`        | Your game's visual styles                            |
| `vite.config.ts`             | QuaScript, asset, and Web build integration          |

## Verify the build

```bash
pnpm typecheck
pnpm run assets:build
pnpm build
```

The template icons are QuaEngine development placeholders. Replace them with artwork you have permission to distribute and check the icon paths in `qua.project.yaml` before releasing your game.

Continue with [Write your first scene](/docs/en/getting-started/first-story), or try [Run the sample story](/docs/en/getting-started/demo) if you want to explore the repository demo first.
