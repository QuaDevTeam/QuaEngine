---
title: "Third-party dependencies"
description: "Audit outdated packages, deprecations, and advisories across workspaces, then validate upgrades by target capability."
order: 4
---

## Pinning versions and regular audits

QuaEngine has four separate pnpm workspaces—the repository root, `packages/quaui` (a separate Git submodule), `docs`, and `packages/editor/release`—plus four Rust lockfiles: `packages/native/Cargo.lock`, `packages/platform/godot-host/runtime/Cargo.lock`, `packages/platform/unity-host/runtime/Cargo.lock`, and `packages/platform/scene-runtime/native/Cargo.lock`. Hermes is pinned separately in `packages/native/crates/quajs_hermes/aot-hermes.json`. Updating only the root lockfile leaves the other workspaces and native crates behind. Shared versions live in the root `pnpm-workspace.yaml` catalog; upgrades also require checking package `peerDependencies`, starter templates, Demo, CI workflows, and docs. After a fresh clone, run `pnpm --dir packages/quaui install --frozen-lockfile` before parallel checks or Native/Editor builds.

From the repository root, run:

```sh
pnpm deps:test
pnpm deps:report
```

The report writes gitignored `.local/dependencies/report.json` and `report.md` files listing installed versions, latest versions, deprecation flags, and `npm audit` advisories with dependency paths for the three repo-owned pnpm workspaces (`.`, `docs`, and `packages/editor/release`; `packages/quaui` is checked in its submodule). The command exits `1` only on `high`/`critical` advisories or failed registry queries—newer versions alone do not fail the check. Reports include dev tooling dependencies, so advisory counts are not directly equal to exploitable product vulnerabilities and must be assessed against real runtime call paths. `npm audit` also does not cover Rust crates, system SDKs, FFmpeg, or native binaries.

`.github/workflows/dependencies.yml` runs the same checks every Monday at 09:00 SGT (and on manual dispatch), audits all four Cargo lockfiles with a pinned `cargo-audit`, and uploads the report. The npm audit stage is read-only: it runs no install scripts and makes no automated edits (scheduled triggers activate once the workflow is merged into the default branch).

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
| Electron / `node-pty` / `keytar` | Node-API native rebuilds for the target Electron version, Editor startup and embedded preview, installers, and target OS |
| Creator / Godot / Unity / `godot-rust` / `rquickjs` / Hermes | Bridge compilation, standalone project generation, target core isolation, real SDK import/build, window input, and media/save flows; test embedded mode separately |
| `wgpu` / fonts / media codecs | Locked Rust builds, GPU/font/media fixtures, and real window rendering; numeric assertions do not replace visual and audio checks |
| Docs site dependencies | `docs check`, Markdown tests, static build, smoke, and SEO checks; after upgrading svedocs, also check sidebar scrolling and browser history navigation |

Handle Rust updates separately in each of the four Cargo workspaces: inspect the dependency graph with `cargo metadata --locked` or `cargo tree`, bump specific crates with `cargo update -p <crate>`, run the matching Cargo tests and target gates, and audit all four lockfiles with `cargo audit` (the npm report excludes Rust advisories). Record versions, sources, and licenses for system tools and SDKs separately in release notes.

## 2026-11-14 maintenance batch

This batch updated core asset and build dependencies: bumped Dexie to 4.4.7, `fake-indexeddb` to 6.2.8, and `fflate` to 0.8.3, and constrained affected Tinypool v2 resolutions to 2.1.2 to address worker-option prototype pollution advisories such as [GHSA-85c8-ppgw-ccpr](https://github.com/advisories/GHSA-85c8-ppgw-ccpr). Breaking majors—TypeScript 7, Vitest 5, Electron 45, and SvelteKit 3—were deferred from this batch.

The audit also flagged `lucide-svelte` as deprecated along with transitive advisories under Vite, DOMPurify, Undici, `sharp`, SvelteKit, and Vitest, patched on their active branches during review. Replacing `lucide-svelte` requires checking Novel Writer UI and all remaining imports across the repository together. On **2026-11-30**, the docs site was upgraded separately to `svedocs` / `svedocs-cli` **0.4.0** and `@sveltejs/kit` **3.4.1** (removing `svelte.config.js` and moving configuration into the `sveltekit(...)` plugin in `vite.config.ts`), passing strict build checks and all four browser smoke suites. Keep in mind that total `npm audit` counts include development tooling and must be evaluated against real execution paths.

Key version updates: Electron was pinned to 44.9.1 to patch certificate advisories within the same major; Vite 8.3.8, Vue 3.5.45, `markdown-it` 15.0.3, and Zod 4.6.7 were updated in step. `sharp` moved to 0.35.5 after checking the [upstream 0.35 changelog](https://sharp.pixelplumbing.com/changelog/v0.35.0/) for Node 20.9+, input channel limits, and JP2 naming, with Quack updated for the new default export typing. The PSD importer moved to `ag-psd` 31.0.3, keeping its new [decode memory limit](https://github.com/Agamnentzar/ag-psd/blob/master/CHANGELOG.md) safeguard. Happy DOM moved to 21.0.4, matching the current Node baseline.

Transitive security overrides across the three pnpm workspaces are scoped per API major (for example separate Undici 6/7 lines and separate `brace-expansion` 1/2/5 ranges). For the VS Code extension, Azure Identity 4.x keeps its upstream-matched MSAL dependency rather than forcing a cross-major internal override. The `sharp` 0.35 override in `docs` was evaluated as a `0.x` API bump and re-verified with OG card generation and static builds.

On the Rust side, all three Cargo workspaces underwent RustSec audits. Native updated Wayland scanner, `quick-xml`, `rustls`/`webpki`, `rustix`, and `yoke` within compatible branches, clearing known vulnerabilities and unsound/yanked warnings; all three Cargo lockfiles currently report zero known vulnerabilities. Native still carries unmaintained warnings for `rustybuzz` 0.20.1 and `ttf-parser` 0.25.1, which will be tracked alongside upstream font-stack migration and text-layout retesting. Passing Cargo audits for Godot and Unity does not mean their host SDK builds or target-device runs have been verified.
