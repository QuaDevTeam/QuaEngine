---
title: "Quick start"
description: "Run the editor from source, create a Vue and QuaScript project with its bundled SDK, and preview your story."
order: 1
---

## Prerequisites

Use **Node.js 22.x (≥22.22.2)** and **pnpm 12.30.1**. On macOS, building the editor from source also requires Xcode Command Line Tools and Node-API headers for the editor embedding layer (if headers are missing, the build error prints the install command for the matching Electron version). Native and Godot targets additionally require Rust and Cargo. See the [workbench development reference](/docs/en/editor/workbench) for environment and build details.

```bash
node --version
pnpm --version
```

## Run the editor from source

To start a project from the terminal, run `pnpm create qua-game my-game`. The CLI and its SDK dependencies are available on public npm. See the [project scaffolding CLI reference](/docs/en/reference/create-qua-game). The source-built Editor includes templates and portable local SDK archives for creating projects from the workbench.

```bash
git clone --recurse-submodules https://github.com/QuaDevTeam/QuaEngine.git
cd QuaEngine
pnpm install --frozen-lockfile
pnpm --dir packages/quaui install --frozen-lockfile
pnpm --dir packages/quaaudio install --frozen-lockfile
pnpm --dir packages/qualix install --frozen-lockfile
pnpm dev:editor
```

`packages/quaui`, `packages/quaaudio`, and `packages/qualix` are standalone Git submodules—installing their dependencies after cloning keeps the editor, SDK packaging, media codecs, and multi-target builds working. `dev:editor` builds the editor dependencies, templates, and SDK, then opens the workspace. Choose **File → New Project** (the current editor UI uses Chinese labels: **文件 → 新建项目**), pick a parent directory and project name, and select the Vue / QuaScript game template.

The default `visual-novel-vue` template includes the engine, Vue renderer, QuaScript compiler, development asset loading, and build scripts. The editor copies local SDK archives into `vendor/quajs` and references them as local dependencies, so the project can move outside this repository. Installing third-party dependencies still needs npm registry access.

## Preview your project

Open the new project in the editor and start its Web preview, following the dependency installation prompts. You can also run these commands directly in the new project's directory:

```bash
pnpm install
pnpm run project:validate
pnpm run project:doctor
pnpm dev
```

Open the URL printed in the terminal. Advance through the sample dialogue by clicking or using the input plugin controls to confirm the story progresses.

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
