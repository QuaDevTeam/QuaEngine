---
title: "Third-party dependencies"
description: "Audit outdated packages, deprecations, and advisories across workspaces, then validate upgrades by target capability."
order: 4
---

## Pinning versions and regular audits

QuaEngine owns three pnpm lockfiles in the root, `docs`, and `packages/editor/release`. The QuaUI, QuaAudio and QuaLix submodules maintain their own lockfiles and pnpm versions. Install each with `--frozen-lockfile` before running parallel checks. Shared package versions live in the root `pnpm-workspace.yaml` catalog. Check peer dependencies, starter templates and Demo when upgrading. The root catalog currently aligns first-party `@quajs/*` engine packages and starter templates on `^0.3.0`, while the three companion submodules (`@quajs/quaui`, `@quajs/quaaudio`, and `@quajs/qualix`) follow their own `^0.2.0` release line.

From the repository root, run:

```sh
pnpm deps:test
pnpm deps:report
```

The report writes gitignored `.local/dependencies/report.json` and `report.md` files listing installed versions, latest versions, deprecation flags, and `npm audit` advisories with dependency paths for the three repo-owned pnpm workspaces (`.`, `docs`, and `packages/editor/release`; submodule audits run in their owning repositories). The command exits `1` only on `high`/`critical` advisories or failed registry queries—newer versions alone do not fail the check. Reports include dev tooling dependencies, so advisory counts are not directly equal to exploitable product vulnerabilities and must be assessed against real runtime call paths. `npm audit` also does not cover Rust crates, system SDKs, FFmpeg, or native binaries.

The **Dependency health** workflow runs on relevant pushes to `main` and `develop`, matching pull requests, manual dispatches and Mondays at 09:00 SGT. It reports pnpm findings without installing packages and runs a pinned `cargo-audit` on five Rust lockfiles covering Native, the custom effects benchmark, the shared scene VM, Godot and Unity. Each job uploads its report even on failure. The Hermes SDK has a separate pin in `packages/native/crates/quajs_hermes/aot-hermes.json`.

`renovate.json` defines update rules for npm/pnpm catalogs, Cargo, and GitHub Actions, grouping related packages for Vitest, React, Tailwind, and svedocs without automerge (the config file alone does not open PRs unless the Renovate app is enabled on the repository; see [Renovate configuration options](https://docs.renovatebot.com/configuration-options/)). Starter template directories are excluded from automated updates and synced manually when their target versions bump. Tightly coupled or `0.x` APIs such as Godot, `rquickjs`, and Electron always require manual review.

## Upgrade order

1. Read upstream release notes and migration guides first. Check Node, Rust, or host SDK requirements, deprecated APIs, behavior changes, and license changes, then list affected packages and entry points. Prioritize security fixes and deprecations; review major bumps, `0.x` minors, and host SDK updates separately.
2. Update catalogs, manifests, and lockfiles in the affected workspace while keeping `trustPolicy: no-downgrade`, integrity checks, signatures, and build-script allowlists intact. Never disable global security policies to force an install; if a temporary exception is unavoidable, document the exact version, rationale, and removal condition (Renovate's release age only gates PR timing and does not replace package-manager controls—see [Renovate security presets](https://docs.renovatebot.com/presets-security/)).
3. Update `peerDependencies` ranges, starter templates, Demo, build workflows, matching skills, and [Host versions and compatibility](/docs/en/platforms/compatibility). Audit existing `overrides` and patches: drop overrides once upstream fixes land, and do not force cross-major API compatibility with overrides.
4. Run unit tests, typechecks, and builds for affected packages (in topological order across packages), then verify on real host environments. If something breaks, roll back or fix the caller—never silently drop functionality or weaken trust policies.
5. Re-run audits, inspect lockfile diffs, and do a clean `--frozen-lockfile` install to confirm reproducibility. Record resolved items, remaining low-risk advisories, upstream blockers, tested scope, and rollback notes; never list an untested major version as supported.

## Validation matrix by dependency type

| Changed area | What to verify |
| --- | --- |
| `fflate` / QPK / compression & crypto | Packing and reading, corrupt bundle rejection, signature and hash checks, caching, and Runtime Package lifecycle |
| `Dexie` / storage adapters | Schema upgrades, transaction rollbacks, cache identity, save/load round-trips, and account isolation; verify in real IndexedDB after mocks |
| Vue / React / Svelte / Vite | Framework thin adapters, SSR client mount boundaries, production builds, asset base paths, mount/unmount, and host style/input isolation |
| Electron / `node-pty` / `lzma-native` / `@parcel/watcher` | Node-API native rebuilds for the target Electron version, Editor startup and embedded preview, installers, and target OS |
| Creator / Godot / Unity / `godot-rust` / `rquickjs` / Hermes | Bridge compilation, standalone project generation, target core isolation, real SDK import/build, window input, and media/save flows; test embedded mode separately |
| `wgpu` / fonts / media codecs | Locked Rust builds, GPU/font/media fixtures, and real window rendering; numeric assertions do not replace visual and audio checks |
| Docs site dependencies | `docs check`, Markdown tests, static build, smoke, and SEO checks; after upgrading svedocs, also check sidebar scrolling and browser history navigation |

Handle Rust updates separately in each of the five Cargo workspaces: inspect the dependency graph with `cargo metadata --locked` or `cargo tree`, bump specific crates with `cargo update -p <crate>`, run the matching Cargo tests and target gates, and audit all five lockfiles with `cargo audit` (the npm report excludes Rust advisories). Record versions, sources, and licenses for system tools and SDKs separately in release notes.

## 2026-12-28 maintenance batch

This update aligned workspace runtime baselines, framework/test stacks, and Editor credential storage:

- **Package manager and runtime baseline**: Standardized workspaces on **pnpm `12.30.1`** and aligned root Node.js engine support to `^22.22.2 || ^24.15.0 || >=26.0.0` (with latest Node 22.x LTS in CI).
- **Frameworks, test runner, and docs**: Upgraded the workspace test runner to **Vitest `4.1.12`**; moved Novel Writer to **SvelteKit `^3.7.0`**, **`@sveltejs/adapter-node` `^6.0.8`**, and **Svelte `5.59.2`**; upgraded `docs/` to **`svedocs` / `svedocs-cli` `0.5.0`** and **Vite `^8.4.0`**.
- **Removal of native `keytar`**: Replaced `keytar` in the Editor with Electron's built-in `safeStorage` API, leaving `node-pty`, `lzma-native`, and `@parcel/watcher` as the Node-API native modules rebuilt for Electron.
- **5-lockfile RustSec CI gate**: Expanded `cargo-audit` in the Dependency health workflow to audit **5 Cargo lockfiles** (Native, custom effects benchmark, shared scene VM, Godot, and Unity).

## 2026-11-14 maintenance batch

That batch updated core asset and build dependencies: bumped Dexie to 4.4.7, `fake-indexeddb` to 6.2.8, and `fflate` to 0.8.3, and constrained affected Tinypool v2 resolutions to 2.1.2 to address worker-option prototype pollution advisories such as [GHSA-85c8-ppgw-ccpr](https://github.com/advisories/GHSA-85c8-ppgw-ccpr). Breaking majors—TypeScript 7, Vitest 5, Electron 45, and SvelteKit 3—were deferred from that batch.

That audit also flagged `lucide-svelte` as deprecated along with transitive advisories under Vite, DOMPurify, Undici, `sharp`, SvelteKit, and Vitest, which were patched on their active branches at the time. Replacing `lucide-svelte` requires checking Novel Writer UI and all remaining imports across the repository together. On **2026-11-30**, the docs site was upgraded separately to `svedocs` / `svedocs-cli` **0.4.0** and `@sveltejs/kit` **3.4.1** (removing `svelte.config.js` and moving configuration into the `sveltekit(...)` plugin in `vite.config.ts`), passing strict build checks and all four browser smoke suites. Keep in mind that total `npm audit` counts include development tooling and must be evaluated against real execution paths.

Key version updates in that batch: Electron was pinned to 44.9.1 to patch certificate advisories within the same major; Vite 8.3.8, Vue 3.5.45, `markdown-it` 15.0.3, and Zod 4.6.7 were updated in step. `sharp` moved to 0.35.5 after checking the [upstream 0.35 changelog](https://sharp.pixelplumbing.com/changelog/v0.35.0/) for Node 20.9+, input channel limits, and JP2 naming, with Quack updated for the new default export typing. The PSD importer moved to `ag-psd` 31.0.3, keeping its new [decode memory limit](https://github.com/Agamnentzar/ag-psd/blob/master/CHANGELOG.md) safeguard. Happy DOM moved to 21.0.4, matching the Node baseline at that time.

Transitive security overrides in the root and `docs` pnpm workspaces were scoped per API major (such as separate Undici 6/7 patch lines and major-scoped `brace-expansion` ranges; `packages/editor/release` did not define pnpm overrides). For the VS Code extension, Azure Identity 4.x kept its upstream-matched MSAL dependency rather than forcing a cross-major internal override. The `sharp` 0.35 override in `docs` was evaluated as a `0.x` API bump and re-verified with OG card generation and static builds.

On the Rust side, the three Cargo workspaces present at that time underwent RustSec audits. Native updated Wayland scanner, `quick-xml`, `rustls`/`webpki`, `rustix`, and `yoke` within compatible branches, clearing known vulnerabilities and unsound/yanked warnings so those three Cargo lockfiles reported zero known vulnerabilities when the batch closed. Native still carried unmaintained warnings for `rustybuzz` 0.20.1 and `ttf-parser` 0.25.1, tracked alongside upstream font-stack migration and text-layout retesting. Passing Cargo audits for Godot and Unity did not imply their host SDK builds or target-device runs had been verified.
