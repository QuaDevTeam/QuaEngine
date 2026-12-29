---
title: "Get QuaEngine Editor"
description: "Download Stable or Beta QuaEngine Editor desktop builds, run from source, and understand auto-updates and signing."
order: 2
---

QuaEngine Editor ships on its own release cycle, separate from the engine npm packages. The download panel above queries `editor-stable-latest` and `editor-beta-latest` on [GitHub Releases](https://github.com/QuaDevTeam/QuaEngine/releases) for direct archive links, file sizes, and SHA-256 digests; when no public release is published yet on a channel, use the source setup below.

<span id="source-setup"></span>

## Run from source

You need Node.js ≥22.22.2 (`^22.22.2 || ^24.15.0 || >=26.0.0`; CI uses 22.x) and pnpm 12.30.1. On macOS, building the editor from source also requires Xcode Command Line Tools and matching Node-API headers. Launching the editor and Web previews does not require Rust; running Native game previews or Native builds additionally requires Rust/Cargo, Python 3, CMake, and a staged Hermes SDK (`python3 packages/native/sdk/prepare-hermes-aot.py .local/hermes-aot`).

```bash
git clone --recurse-submodules https://github.com/QuaDevTeam/QuaEngine.git
cd QuaEngine
pnpm install --frozen-lockfile
pnpm --dir packages/quaui install --frozen-lockfile
pnpm --dir packages/quaaudio install --frozen-lockfile
pnpm --dir packages/qualix install --frozen-lockfile
pnpm dev:editor
```

If you cloned without `--recurse-submodules`, run `git submodule update --init --recursive` first (see [Getting started](/docs/en/getting-started) for project onboarding). `pnpm dev:editor` builds the editor, Native preview layer, project templates, and local SDK before launching. Once open, choose File → New Project (**文件 → 新建项目**) to create a project using the bundled SDK archives. Continue with [projects and files](/docs/en/editor/projects) or the [workbench reference](/docs/en/editor/workbench).

## Channels and updates

The editor checks for updates at launch and every six hours, or whenever you select Help → Check for Editor Updates… (**帮助 → 检查编辑器更新…**). After a new build is downloaded and verified, click the update button in the status bar to save your open files and restart to install.

Bundled templates and runtime components update within compatible version ranges for newly created projects, while existing projects keep their pinned dependencies. Network requests honor your system proxy, PAC scripts, and bypass rules. During an update, your user-data directory and a backup of the previous app are preserved; if the new version fails to finish startup, the updater restores the previous version and shows the error reason.

The release workflows define `editor-stable-latest` and `editor-beta-latest` channels. Beta builds keep separate app data and update caches from stable builds. These CI workflows are configured in the repository, but artifacts are downloadable only after a release is published.

| Platform | Configured artifact name |
| --- | --- |
| macOS Apple silicon | `QuaEngine-Editor-<channel>-macos-arm64.tar.gz` |
| Windows x64 | `QuaEngine-Editor-<channel>-windows-x64.tar.gz` |
| Linux x64 | `QuaEngine-Editor-<channel>-linux-x64.tar.gz` |

## After packages are published

Extract the downloaded `.tar.gz` archive: on macOS, move the `.app` bundle to Applications and open it; on Windows, run the extracted `.exe`; on Linux, run `quaengine-editor` (`quaengine-editor-beta` on the Beta channel). Make sure the installation folder is writable if you plan to use automatic updates.

When downloading a release, check the version, checksums, signing status, and platform notes on the Release page. The macOS release workflow requires Developer ID signing and Apple notarization, whereas Windows builds are currently unsigned and automated Windows and Linux platform tests are deferred.

Editor distributions include source-availability notices for MPL-2.0-covered code. Keep `LICENSE` and `NOTICE` intact when redistributing. For packaging your own games, see [production builds](/docs/en/editor/builds).
