---
title: "Contributing"
description: "Contributor guide for QuaEngine: workspace setup, architecture boundaries, verification, PR conventions, and licensing."
order: 2
---

Contributions to QuaEngine—across runtime behavior, platform targets, plugins, CLI tooling, editor workflows, tests, and documentation—are very welcome. Before opening a pull request, review the setup steps and architectural boundaries below.

## 1. Prerequisites and workspace setup

Use **pnpm 12.30.1** with Node.js `^22.22.2 || ^24.15.0 || >=26.0.0`. CI uses the latest 22.x release.

- For **Native, Godot, Unity VM, or QuaLix** work: install Rust/Cargo, Python 3, CMake, and a C++ compiler, and [build the Hermes SDK](/docs/en/platforms/native) once (also required by Quack tests). Editor Voice Studio audio-effect previews and processing require FFmpeg on `PATH`, while QuaLix video integration tests specifically require FFmpeg 9.
- For building **QuaEngine Editor** from source on macOS: install Xcode Command Line Tools and Node-API headers matching the repository's Electron version.

Clone with submodules and install the root workspace plus the three companion ecosystem submodules:

```bash
git clone --recurse-submodules https://github.com/QuaDevTeam/QuaEngine.git
cd QuaEngine
pnpm install --frozen-lockfile
pnpm --dir packages/quaui install --frozen-lockfile
pnpm --dir packages/quaaudio install --frozen-lockfile
pnpm --dir packages/qualix install --frozen-lockfile
```

> If you already cloned without submodules, run `git submodule update --init --recursive` before installing.

## 2. Repository layout and submodule ownership

| Directory                                                | Responsibility & where to contribute                                                                                                                                                                                                                            |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/core/`                                         | Platform-neutral core (`@quajs/engine`, `store`, `pipeline`, `assets`, `plugin-discovery`)                                                                                                                                                                      |
| `packages/game/`, `packages/plugins/`                    | Character APIs and composable feature plugins (background, audio, animation, sprites, Live2D, Spine, story graph, embedded sessions, etc.)                                                                                                                      |
| `packages/render/`, `packages/platform/`                 | Renderer contracts, Web/Vue/React/Svelte, shared scene projection, and Cocos / Godot / Unity adapters and hosts                                                                                                                                                 |
| `packages/native/`                                       | Rust + Hermes + wgpu native stack, mobile targets, C ABI 1, and native authoring tools                                                                                                                                                                         |
| `packages/services/`                                     | Generative Runtime QPK pipeline (`@quajs/generative` for ACP/MCP) and plugin Registry Worker                                                                                                                                                                   |
| `packages/utils/`                                        | Shared utility and audio-effect packages (logging, `@quajs/audio-effects` DSP and contracts, etc.)                                                                                                                                                             |
| `packages/build/`                                        | Quack bundler, QuaScript compiler, Vite plugin, `create-qua-game`, project inspector, and language server                                                                                                                                                      |
| `packages/editor/`                                       | Standalone Electron workbench, character/animation tools, Voice Studio, and Novel Writer (**MPL-2.0**)                                                                                                                                                         |
| `packages/quaui`, `packages/quaaudio`, `packages/qualix` | Independent Git submodules ([QuaUI](https://github.com/QuaDevTeam/QuaUI), [QuaAudio](https://github.com/QuaDevTeam/QuaAudio), [QuaLix](https://github.com/QuaDevTeam/QuaLix)); open PRs in their own repositories first, then update the submodule pointer here |
| `docs/`                                                  | Bilingual svedocs documentation site (independent pnpm workspace)                                                                                                                                                                                              |
| `demo/`                                                  | Shared multi-target visual novel demo (game-specific code and content have proprietary terms)                                                                                                                                                                  |
| `examples/`                                              | Focused runnable example projects (such as the Live2D Cubism 5 and Spine 4.2 WebGL showcase in `examples/live2d-spine`)                                                                                              |

## 3. Architecture guardrails

Before changing runtime or renderer code, review [Architecture and design](/docs/en/design) and [AGENTS.md](https://github.com/QuaDevTeam/QuaEngine/blob/main/AGENTS.md):

- **Engine owns state**: Narrative progression, choices, dialogue, characters, audio intent, and save state belong in `@quajs/engine` and `@quajs/store`. Renderers are stateless projections that hold only transient handles (DOM refs, textures, object URLs, timers).
- **Single event pipeline**: All logic-to-render projections and render-to-logic intents travel through `@quajs/pipeline`. Do not introduce a second event bus or renderer-side state mutation APIs.
- **Platform-neutral core**: `@quajs/engine`, `@quajs/assets`, `@quajs/store`, and `@quajs/render-core` must never import DOM APIs, `Blob`, WebCrypto, or host-specific APIs.
- **Logical stage coordinates**: Author positions, cameras, and animation tracks in logical stage space (`1920 × 1080` landscape or `1080 × 2340` portrait). DPR and container sizes stay at the projection boundary.
- **Target core isolation**: Web, Cocos, Godot, Unity, and Native are five mutually exclusive target core families. Each build activates exactly one target resolver; ordinary plugins and Runtime QPKs must not pull in target bootstrap code.
- **Package-based dynamic content**: Runtime and AI-generated content ships exclusively as Quack-built Runtime QPKs with production hash and signature verification.

## 4. Local development and verification

Use `--filter` during day-to-day work to build and test only affected packages, then run full checks before pushing:

```bash
# Workspace build, typecheck, test, and lint
pnpm run build
pnpm run typecheck
pnpm run test
pnpm run lint

# Focused package checks
pnpm --filter @quajs/engine test -- --run
pnpm --filter create-qua-game exec vitest run

# End-to-end verification of create-qua-game CLI and starter templates (pass --browser to add real browser smoke checks)
pnpm run verify:create-qua-game
pnpm run verify:create-qua-game -- --browser

# Documentation checks and build (edit docs/content/ or package READMEs; never edit docs/.generated/)
pnpm --dir docs install --frozen-lockfile
pnpm docs:check
pnpm --dir docs run test:markdown
pnpm docs:build
```

Keep verification claims honest: mocked unit tests, headless browser runs, offscreen GPU readbacks, and real desktop windows / Unity Editor / physical device runs validate different guarantees and do not substitute for one another.

When upgrading third-party dependencies, follow [Third-party dependencies](/docs/en/project/dependencies) and run `pnpm deps:report`. Update [Host versions and compatibility](/docs/en/platforms/compatibility) whenever platform SDK pins change.

## 5. Issues and pull requests

### Filing an issue

Use the GitHub Issue templates (Bug report, Feature request, or Documentation) and include:

- Affected area or target platform (Web / Cocos / Godot / Unity / Native / Editor / CLI / Docs)
- OS, Node.js / pnpm, and host engine versions
- Minimal reproduction steps, expected vs. actual behavior, and relevant logs
- Never attach secrets, personal data, or unlicensed private assets

### Opening a pull request

1. **Keep changes focused**: Branch off up-to-date `main` and scope each PR to one clear concern. Open an issue first for large design or public API changes.
2. **Use a Conventional Commits PR title (enforced by CI)** with no trailing period: e.g. `feat(unity): bind dynamic scene nodes`, `fix(create-qua-game): load production QPK manifest in bootstrap`, or `docs(design): add layered system architecture diagram`. Allowed types: `feat`, `fix`, `docs`, `chore`, `refactor`, `test`, `perf`, `ci`, `build`, `style`, `revert`.
3. **Sync docs and project skills**: User-facing changes must update matching bilingual documentation (`README.md` / `README.zh-CN.md`, `docs/content/`) and the relevant `.codex/skills/*/SKILL.md` in the same PR.
4. **Complete the PR template**: Document behavior changes (PR checks reject empty PR descriptions), exact verification commands run, and any untested targets or platforms.
5. **Pass automated PR checks**: CI validates Conventional Commits PR titles (including rejecting trailing periods) and non-empty PR bodies, zero-warning ESLint, TypeScript typechecks, workspace builds and portable test suites, end-to-end `create-qua-game` template builds, and documentation checks when docs files change.

## 6. Licensing and brand boundaries

- **Engine & core packages**: First-party source outside `packages/editor/` is licensed under **Apache-2.0** unless stated otherwise.
- **Standalone Editor**: First-party source under `packages/editor/` is licensed under **MPL-2.0**. Read the [Editor contributing guide](https://github.com/QuaDevTeam/QuaEngine/blob/main/packages/editor/CONTRIBUTING.md) before modifying IDE code.
- **Demo and branding**: Game-specific code, content and production files have [proprietary terms](https://github.com/QuaDevTeam/QuaEngine/blob/main/demo/LICENSE). Verify ownership and agree on use and distribution rights in writing before contributing. Keep Demo material and [reserved brand assets](https://github.com/QuaDevTeam/QuaEngine/blob/main/TRADEMARKS.md) out of plugins, templates and test fixtures.

## 7. Maintainer releases (npm Trusted Publishing)

Public npm releases for `@quajs/*` and `create-qua-game` run through `.github/workflows/npm-publish.yml` using **npm Trusted Publishing (GitHub Actions OIDC + Sigstore provenance)** with no long-lived `NPM_TOKEN` secrets:

- Inspect all packages published from this repository (automatically excluding independent submodules and VS Code extensions): `pnpm npm:packages:publishable`
- Bump versions and synchronize template dependency ranges: `pnpm npm:bump <patch|minor|major|version>`
- Trigger a release by pushing `create-qua-game-v<version>` (CLI only) or `v<version>` (all publishable engine packages), or via manual `workflow_dispatch` (defaults to `dry_run: true`).
- Bind each package to `npm-publish.yml` in its source repository. QuaUI, QuaAudio, and QuaLix publish from their own repositories using `npm-v<version>` tags.
- Run the workflow with `verify_oidc` enabled in QuaEngine or select `verify-oidc` in an independent repository to check that npm accepts the GitHub Actions identity. A new binding still needs its first OIDC publish within two days. See the [npm Trusted Publishing documentation](https://docs.npmjs.com/trusted-publishers/).

Manual npm dry runs build every selected package, running `npm pack --dry-run` for versions already published on npm and `npm publish --dry-run` for unpublished versions. Dry runs neither publish packages nor test OIDC publisher authentication (use `verify_oidc` for that). Editor and component release workflows likewise default to dry runs, and macOS archives enter the release manifest only after code signing and notarization.

## 8. VS Code Marketplace releases

The [Publish VS Code extensions](https://github.com/QuaDevTeam/QuaEngine/actions/workflows/vscode-publish.yml) workflow publishes `quajs.quascript` and `quajs.qua-native-authoring` from `main`. In the `quajs` publisher's [Trusted Publishing settings](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#publish-with-github-actions-and-trusted-publishing), bind owner `QuaDevTeam`, repository `QuaEngine` and workflow `vscode-publish.yml`. Leave Environment empty.

1. Package both extensions with `pnpm --filter quascript vscode:package` and `pnpm --filter qua-native-authoring vscode:package`. Install the VSIX files in a clean VS Code profile. Check language features and formatting on `.qs` and `.qss` files.
2. Attach the tested files and `quaengine-<version>-packages.json` to the GitHub release. Check the inventory's `vscode` entries against the local archives. Commit the release version and inventory SHA-256 in `vscode-publish.yml`.
3. Run the workflow with `dry_run` enabled. It checks the hashes, package identities and bundled files without requesting credentials. After it passes, turn off `dry_run` to upload the same archives via OIDC. Select one extension to retry a partial release.
4. Install both versions from the Marketplace in a clean profile and repeat the language checks.
