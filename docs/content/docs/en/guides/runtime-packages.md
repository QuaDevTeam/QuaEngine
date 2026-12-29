---
title: "Runtime QPK packages"
description: "Deliver new chapters, generative gameplay, QuaUI surfaces, reversible disables, hot upgrades, and ACP/MCP pipelines in P-384 signed QPK packages."
order: 3
---

## When to use runtime packages

Deliver extra chapters, replacement story modules, or AI-generated storylines, mechanics, QuaUI surfaces, and assets as Quack-built QPK Runtime Packages. Runtime packages mount side by side with base bundles without rebuilding a monolithic base bundle or introducing loose single-resource push paths.

## Lifecycle and residency

1. Build the package with Quack (`QuackBundler` or in-memory `buildRuntimePackageBuffer`) to emit its `runtimePackage` manifest and contract declarations. A package that declares Native support also gets Hermes bytecode for each script, in every language, signed with the package. That needs the [Hermes SDK](/docs/en/platforms/native) on the build computer. Pass `hermesAot: false` to leave it out, or `true` to add it to any package.
2. QuaAssets loads the bundle bytes, indexes assets through an O(1) routing index, and verifies package identity, hashes, and `ecdsa-p384-sha384` signatures.
3. `RuntimeContentManager` routes execution mode by trust level, evaluates dependencies and version compatibility, and activates script modules, scenes, engine plugins, QuaUI surfaces (`@quajs/plugin-ui-surface`), and story graph deltas.
4. Only idempotent store or plugin migrations declared in the manifest run; player progress is never overwritten arbitrarily.
5. Active view projections, story points, and save slots record their required runtime packages.
6. To scale cleanly as packages accumulate, packages move through four residency tiers (`indexed` → `dormant` → `loaded` / `active`). Packages can stay indexed until first accessed or woken via `wakeRuntimePackage`, and `evictDormantPackages` reclaims inactive module memory while keeping indexes and scope state intact.

A script changes language with the player only if its manifest entry lists that language under `variants`. Quack adds this for `.qs` scripts. For a plain `.js` script, list each translated file under `variants` yourself.

The engine exposes `loadRuntimePackage`, `activateRuntimePackage`, `upgradeRuntimePackage`, `wakeRuntimePackage`, `evictDormantPackages`, `unloadRuntimePackage`, `getRuntimePackages`, `registerScriptModule`, and `runScriptModule`. See [Dynamic Runtime QPK architecture](/docs/en/design/dynamic-runtime-qpk) for arguments and the full manifest schema.

## Extensible actions, UI surfaces, and scoped state

- **Event-driven architecture stays intact**: All authoritative state stays in `@quajs/engine` and `@quajs/store`, and logic-render communication flows only through `@quajs/pipeline`.
- **Custom QuaUI surfaces**: Runtime packages author TSX and QSS surfaces through `@quajs/plugin-ui-surface`. The plugin compiles projections in the logic layer into `view.ui.overlays` for Web, Native (wgpu), Cocos, Godot, and Unity renderers, and supports cross-package UI composition with `<UiSlot id="..." />` and `slotTarget`.
- **Cross-package data and actions**:
  - Declare versioned state scopes with `engine.defineScope` and `externalAccess` (`private`, `read-only`, or `read-write`) so downstream packages can inspect or extend upstream package data safely.
  - Hosts expose controlled domain actions with `registerHostAction`, invoked via `requestHostAction`.
  - Upstream packages register typed APIs with `registerPackageApi` (declared in `contract.d.ts`), invoked via `callPackageApi`.

## Reversible disables (`disable ≠ unload`) and Fault Boundary

When retiring an earlier mechanic, UI panel, or branch in a live or generative game, prefer **reversible disable** over unloading so incremental history and save dependencies stay intact:

- Declare `disables` / `enables` in a newer package manifest or call `engine.disableRuntimeTarget` / `engine.enableRuntimeTarget` for `package`, `story-node`, `script`, `scene`, `plugin`, `ui-surface`, or `slot-contribution` targets.
- Disabled records persist in engine state and saves without deleting bundle bytes or scope history, and can be re-enabled later.
- **Four-layer Fault Boundary**: Step execution, plugin hooks, QuaUI rendering/intent callbacks, timers, and package APIs are isolated per package. An uncaught error calls `quarantineRuntimePackage`, closing the faulting package's surfaces, stopping its audio and animations, clearing its timers, and recording the fault while keeping the host game and other packages running. Call `recoverFromFaultedPackage` to lift quarantine when appropriate.

## Trust routing, signing, and target boundaries

- Signature payload v2 authenticates resource names, their content hashes, and the runtime manifest before mounting. Re-sign packages created with payload v1. Supply an isolated `sandboxEvaluator` for sandboxed executable modules (`sandboxModuleEvaluator` in the Native bootstrap). Web and Native both reject sandboxed packages without one.
- Production verification uses **ECDSA P-384 + SHA-384** (`ecdsa-p384-sha384`, 96-byte raw R‖S signatures) across all targets.
- `RuntimeTrustPolicy` routes execution mode from the verifying key's `trustLevel`:
  - `trusted` → `executionMode: 'direct'` (runs in the resident JS realm with configured `sharedModules`);
  - `sandboxed` → `executionMode: 'sandboxed'` (isolated through `sandboxEvaluator`) paired with `contentPolicy: 'additive'` and `sideEffectLimits` (without a hard default execution-time kill switch that would interrupt interactive gameplay).
- Browser `Blob`, object URL, dynamic `import()`, and WebCrypto handling stays in `@quajs/security-web` and Web adapters; engine core receives `runtimeModuleLoader` and `trustPolicy` by injection.
- With a strict CSP, a manifest entry can name a same-origin `module` URL instead of using Blob modules. The loader runs it only when that file, and every file it imports relatively, equals the one in the verified package. Use a separate URL for each package version.
- A manifest may declare compatibility for multiple platforms, but activation evaluates only the block for the active build target. Runtime packages cannot install another target's core or override Native host capability declarations.
- A packaged Native app uses `resolveNativeResidentHost`, `createNativeResidentAssetsAdapter`, and `createNativeResidentRuntimeAdapters` to load signed packages either by filename from its `qua-packages` data directory or by URL from an HTTPS origin listed in `targets.native.distribution.downloadOrigins`. See [Native bytecode runtime](/docs/en/design/native-aot-runtime).
- The [Godot](/docs/en/platforms/godot) and [Unity](/docs/en/platforms/unity) targets currently support build-time static QPKs only and reject dynamic Runtime Packages and executable modules; regenerate the project after content updates.

## Base-game upgrades and in-place hot migration

When a base-game or engine contract update breaks older personalized packages:

- Pass `{ suspendIfIncompatible: true }` to `loadRuntimePackage` so incompatible packages enter `incompatible-suspended` instead of failing startup.
- Configure lightweight `EngineConfig.compatibilityShims` (`assetAliases`, `scopeAdapters`, `apiShims`, `slotAliases`) for backward-compatible remapping.
- When code or schema migration is needed, pass the package's embedded `sourceSnapshot` (`data/<pkg>/source-snapshot.json`) to [`@quajs/generative`](/docs/en/reference/generative) (`migrateRuntimePackage` or topological `migratePackageGraph`), then apply the migrated buffer in place with `engine.upgradeRuntimePackage(packageId, nextBuffer)`. QuaAssets identifies bundles by name, `bundleVersion`, and `buildNumber` (`buildRuntimePackageBuffer` derives `buildNumber` from content automatically—never hardcode one shared across versions); retiring the superseded version preserves the active replacement, its mounted status, and its asset routing, while rollbacks promote only a cached version of the same logical bundle and keep scope state and package identity intact.

## Standardized ACP + MCP pipeline and zero-source disclosure

[`@quajs/generative`](/docs/en/reference/generative) provides an **ACP + MCP** generation and migration pipeline (without shipping a custom agent harness) with hooks for project context contributors, asset generators, and domain validation:

- Emit a public `host-sdk.json` artifact at build time via `buildHostSdkArtifact` in `@quajs/quack`, containing only public `.d.ts` declarations, Host Actions, public scope schemas, UI slots, and non-spoiler asset catalogs.
- For player-side generation, set `disclosurePolicy: 'player-safe'` so external agents see only `host-sdk.json` and the player's already-unlocked frontier without exposing game source files or unreached story content. Pair with either a local device P-384 signer or a remote attestation signer.

## What the player sees when a package changes

- Mounting, upgrading or unloading a package reloads only the assets it affects. An unrelated background, track or line of text stays as it is.
- A choice prepares its target before the current scene ends. If the package behind it cannot be loaded, the choices stay on screen and the player can pick again.
- Package scripts run under the limits of their package. Their timers and listeners end when the package stops.
- Rewind history and unlocks survive activation, upgrade and unload.
- A save made in one version of a package continues in the next. Steps are recognized by their own text, so other lines may be added or moved. Editing a line makes it a new step, and a save made on the old one can no longer be opened. Lines released with a `@LineId` can be edited freely; adding one later counts as an edit.
- Unloading a package that replaced the background brings the earlier background back.

## Saving and unloading

Saves record required runtime package dependencies, scope snapshots, and disabled target records automatically. To customize save, load, or rollback behavior for custom systems, see [Custom save, load, and rollback](/docs/en/guides/custom-lifecycle).

By default, `unloadRuntimePackage` rejects packages still referenced by the current story point, checkpoints, active projections, or dependent packages. Reserve `{ force: true }` for teardown, rollback, or deliberate state eviction rather than bypassing dependency checks during normal chapter switches.
