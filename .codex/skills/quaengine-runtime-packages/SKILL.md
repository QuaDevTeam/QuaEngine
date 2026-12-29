---
name: quaengine-runtime-packages
description: QuaEngine dynamic QPK Runtime Package development and review rules. Use when implementing, reviewing, or documenting AI-generated incremental content, `runtimePackage` manifests, QuaAssets dynamic bundles, RuntimeContentManager, dynamic QuaScript modules, story graph/timeline deltas, store migrations, runtime plugins, save/load dependency tracking, animation/audio/sprite/background diffs, or same-scene multi-QPK continuation.
---

# QuaEngine Runtime Packages

## Core Model

Treat AI generated content as Runtime Packages:

- Quack emits signed `.qpk` packages with `manifest.runtimePackage`.
- QuaAssets mounts packages as side-by-side dynamic bundles.
- Engine activates packages through `RuntimeContentManager`.
- Renderer receives pipeline events and engine-owned view state only.
- Runtime script factories may return `GameStep[]` synchronously or through a Promise. `RuntimeContentManager` must await package script factories so Native hosts, Web loaders, and other injected module loaders can bridge evaluated script modules without faking synchronous host execution.

Never implement generated content as loose resource pushes. Assets, scripts, store changes, story graph deltas, audio, sprites, animations, and plugins should all arrive through a QPK package.

## First Files To Read

Read only what is needed:

- Architecture: `docs/design/dynamic-runtime-qpk.md`
- Engine lifecycle: `packages/core/engine/src/runtime-content/manager.ts`
- Engine state/provenance: `packages/core/engine/src/core/engine.ts`
- Asset mounting/ranking: `packages/core/assets/src/qua-assets.ts`, `packages/core/assets/src/asset-manager.ts`, `packages/core/assets/src/providers.ts`
- Manifest types: `packages/core/assets/src/types.ts`, `packages/build/quack/src/core/types.ts`
- Story graph deltas: `packages/plugins/story-graph/src/index.ts`
- Feature plugin examples: `packages/plugins/animation/src/index.ts`, `packages/plugins/audio/src/index.ts`, `packages/plugins/background/src/index.ts`

## Implementation Workflow

1. Identify the owner of every state mutation. Engine/store owns authoritative state. Renderer owns only transient implementation resources.
2. Add or update manifest fields first, then update Quack output, QuaAssets parsing, engine activation, plugins, and tests together.
3. Preserve platform boundaries. Engine core accepts injected loaders and trust policy; Web runtime performs object URL and dynamic import work.
4. Put feature behavior in the feature package. Compiler decorators and runtime helpers for a feature belong to that feature package or sub-entry.
5. Update tests for save/load, unload, same-scene continuation, and package-scoped cleanup before considering the change done.

## Provenance Rules

Runtime-created projections must declare package provenance:

- Use `contentPackageId` for the primary owner package.
- Use `requiredRuntimePackages` when a projection depends on more than one package.
- Preserve existing `contentPackageId` when package B applies a diff to package A's character, background, sprite, animation fill, or audio continuation.
- Merge required packages instead of replacing metadata.
- Save slots, checkpoints, backlog entries, voice replay references, jump targets, and view projections must all be dependency-aware.

If a restore can fail without a package, that package must be recorded before saving.

When a package changes a character, background or layer it does not own, the engine records the earlier value in `metadata.runtimePackageEdits` (`core/runtime-provenance.ts`). Removing the package restores it and keeps the content. Do not tag ownership by hand in plugins.

A package may replace or clear the whole background. The engine keeps what it replaced (`replacedBackgrounds` in runtime state) and `clearRuntimePackageBackground()` brings it back. Host changes in between win.

Step IDs are `qs:<moduleId>:<hash of the step's source or @LineId>` (`script-compiler/src/core/step-identity.ts`). Never add the package version, an index or a seed: saves must open in the next version. Repeated steps are numbered. An edited line is a new step unless it was released with a `@LineId`.

## Player History

Packages stream in and out while the player reads. None of this may cost them progress:

- Failed activation or upgrade undoes only journaled package writes (`runtime-content/state-journal.ts`), never a whole-state snapshot.
- Rewind history survives activation, upgrade and unload. Only `markRollbackBoundary()` cuts it.
- Load and rewind align restored state with the packages that are running, and apply migrations the save has never seen.
- Unlocks and recorded chapters survive load, rewind, jump and package removal. Only explicit calls remove them.
- A profile that cannot be read is reported and never overwritten with defaults.

## Same-Scene Continuation

Assume different QPKs can continue the same scene, lane, route, protagonist, or timeline.

Review these cases explicitly:

- read-only skip keys include package/script/lane/route/timeline/protagonist/node context
- package B can change expression/sprite/position for a character created by package A
- package B can add a background layer or lighting diff over package A's background
- package B can add voice, ambient, animation, or choices in the same scene
- unloading package A while package B still depends on it is rejected by default
- force unload clears dependent projections before assets unload

## Package Scripts And Navigation

- Steps receive a package-scoped `ctx.engine` and `ctx.pipeline`: `sideEffectLimits` apply, and timers and listeners end with the package. Never hand package code the raw engine.
- A step without package metadata belongs to the base game, or to the package whose engine or scene runs it. Set metadata in tests instead of relying on the previous step.
- Prepare a jump or choice target before leaving the current scene. A failed target keeps the choices on screen.
- Unknown script entries throw. Story targets wake or load their packages. `disables[]` / `enables[]` run once per mount.
- Locale packs may be requested repeatedly and survive a base package upgrade.

## What Is On Screen

- Mounting an unrelated package must not reload or blank what is on screen. `asset:changed` lists the affected assets; check it with `isAssetAffectedByChange()`.
- A renderer started after activation gets renderer plugins and the view on `render/ready`. A scene renderer needs only the current view and the same `QuaAssets`.
- Packages must use unique surface, inventory, gallery and achievement ids.
- Removing a package also undoes its changes to overlays, effects and plugin projections of the base game.

## Store And Plugin Rules

Runtime store changes must be declared migrations:

- migration key is package ID plus migration ID plus version
- migration is idempotent
- migration may set defaults or register scopes
- migration must not blindly overwrite player state
- migration writes through the `engine` and `store` it is given, so a failure can be undone

Plugin rules:

- Use `onRuntimePackageActivate`, `onRuntimePackageDeactivate`, `onRuntimePackageUnload`, and `onRuntimePackageMigrate` when the plugin owns package-scoped state.
- `onRuntimePackageDeactivate` runs whenever a package stops: `disable` (also quarantine), `dormant`, `upgrade`, `unload` or `activation-failed` in `ctx.runtimePackage.reason`. Release what the package drives and keep player records. `onRuntimePackageUnload` runs only when it leaves the game. Test a stop followed by a return.
- Do not write projections when nothing changed. A failed upgrade restores the previous version's state only while that state is still what the upgrade left.
- On unload, remove only state that belongs to or requires the package.
- Keep package-owned renderer resources transient and destroy them through renderer plugin lifecycle.
- Feature plugins must not rely on renderer caches for save/load, rewind, replay, branching, or progression.

## Asset And Sprite Rules

QuaAssets lookup without explicit `bundleName` must rank by priority, version, loaded time, then locale fallback. Provider records and stored assets must use the same ranking.

Runtime sprite packages may be expression-only deltas. Renderers look in the packages a projection names, then do an unscoped lookup, so do not duplicate base art in a generated package. Only `ASSET_NOT_FOUND` falls through. Use dependency metadata to keep base art packages loaded while diff packages are active.

## Version And Import Rules

During an upgrade, removing a retired bundle version must preserve the active replacement, its status and asset routing. For a rollback, promote only a cached version of the same logical bundle. Verify by reading an asset after `upgradeRuntimePackage()`, then run `pnpm --dir demo test:runtime-packages` against a production Web build.

- QuaAssets identifies a bundle by name, bundle version and build number, and rejects different bytes under the same identity. `buildRuntimePackageBuffer` derives `buildNumber` from the content; do not hard-code one shared by several versions.
- Relative imports may omit extensions and are rewritten to emitted file names. Missing files and modules the host does not declare fail generative verification.
- Hosts that run compiled `.qs` files must share `@quajs/character` and `@quajs/engine`.

## Trust Rules

Production runtime JS requires trust verification:

- global signature algorithm is `ecdsa-p384-sha384` (96-byte raw IEEE P1363 base64url); reject legacy `ecdsa-p256-sha256` and `ed25519`
- reject missing signature when required
- Verify before publishing a bundle to asset routing. Signature payload v2 covers the complete asset catalog, name-to-hash mapping and runtime metadata. Re-sign v1 packages before use. Resolve executable assets against the verified bundle version.
- Supply an isolated `sandboxEvaluator` for sandboxed executables (`sandboxModuleEvaluator` in the Native bootstrap). Without one, Web and Native reject the package. Never fall back to the trusted evaluator. Both adapters reject sandboxed renderer entrypoints.
- A manifest `module` URL runs only after `verifyHostedModule` (`@quajs/security-web`) found the served file and all its relative imports equal to the verified package. Keep that check for every new way to import by URL. Each version needs its own URL.
- Test streaming in a real browser with `pnpm --dir demo test:runtime-packages`: a production build, signed packages, refusal, save, newer version, upgrade, removal and hosted modules.
- route trusted P-384 packages to `executionMode: 'direct'` (zero JSON serialization, side-effect capability limits, no default hard execution-time kill) and untrusted/UGC packages to `executionMode: 'sandboxed'`
- unload and clean state after verification failure
- keep actual Web/Native module loading in injected/platform loaders
- packages that declare Native support (`metadata.nativeRenderer` or `metadata.renderers.native`, on the package or a plugin) get a signed `variants["hermes-hbc-100"]` bytecode file per module, and one per locale that translates the module or anything it imports. They keep `nativeCode: false`. `buildRuntimePackageBuffer`, `QuackBundler` and locale packs share this rule through `runtime-package/bytecode.ts`; never add another compile path. A missing SDK fails the build. `hermesAot: false` leaves bytecode out and warns with `missing-hermes-bytecode`; `true` forces it. Hermes hosts reject modules without it. In `@quajs/generative`, only the host sets `hermesAot`, and SDK errors go to the host, not to the agent
- load packages in a packaged Native app with `resolveNativeResidentHost({ trustedKeys })`, `createNativeResidentAssetsAdapter` and `createNativeResidentRuntimeAdapters`. They work only in a packaged app. `.qpk` files come from the `qua-packages` data folder by name, or from a server in `targets.native.distribution.downloadOrigins` by URL. Bundle what the game needs to start
- keep the download allow-list, HTTPS rule and size limit in the Rust host (`resident_host/downloads.rs`), never only in JavaScript. Store a download only after `commitBundle` succeeded, since that follows signature verification. Test a refused server, a missing file, a changed package that must not be stored, and an offline restart
- keep `NativeResidentAssetStorage` mounting the new version before it unmounts the old one, and never mount a bundle that failed `verifyPackage`. Test accepted, unsigned, unknown-key and changed packages, an upgrade and an unload
- a script switches language only if its entry declares `variants[<locale>]`. The `.qs` compiler adds it; plain `.js` entries must list it. Test a translated line, an untranslated locale and a locale pack
- never write a build computer's path into a manifest. Native refuses packages with absolute paths, and they reveal the author's folders. Test packages from `QuackBundler` as well as `buildRuntimePackageBuffer`
- treat `.hbc` as trusted code: Hermes does not validate it, and a separate heap does not contain a crafted file. Load it only from verified signatures with `executionMode: 'direct'`, never through a `sandboxModuleEvaluator`

Development and tests may allow unsigned packages only through an explicit policy.

## Generative Extensions, Custom Lifecycle & Migration

- **Dynamic UI surfaces**: Register `uiSurfaces[]` through `@quajs/plugin-ui-surface` (`runtime/<packageId>/<surfaceId>`, no colons); callbacks lower on the logic layer via `createQuiActions()`.
- **Custom Save/Load/Rewind**: Both regular and dynamic code can customize rollback/save/load via `EngineConfig.lifecycle`, `registerLifecycleHooks`, `Scene`, `EnginePlugin`, and `defineScope(..., { lifecycle })`. `loadFromSlot(..., { force: true })` always overrides dynamic package `block` resolutions.
- **Reversible Disable & Fault Boundary**: Use `disables[]` / `enables[]` (`disable ≠ unload`) to retire features without breaking saves; isolate runtime faults via `quarantineRuntimePackage` / `RUNTIME_PACKAGE_FAULT`.
- **Scale & Upgrade**: Use `activationMode: 'on-demand'`, `wakeRuntimePackage`, `evictDormantPackages`, `sourceSnapshotAssetName`, `compatibilityShims`, and atomic `upgradeRuntimePackage(packageId, nextBytes)`.
- **ACP/MCP Pipeline**: Use `@quajs/generative` and Quack `buildHostSdkArtifact` for zero-source-disclosure generation and topological DAG migration (`migratePackageGraph`).

## Required Tests

Add focused tests for changed surfaces:

- Quack runtime manifest output
- QuaAssets dynamic load/unload, ranking, locale fallback, and asset change events
- RuntimeContentManager activation, rollback, duplicate module IDs, dependency cycles, and wrong registry resolution
- step IDs that survive a new package version with added or moved lines
- save/load, jump, rewind, and missing package recovery
- progress, rewind history and unlocks surviving failed activation, upgrade and unload
- base asset fallback and package-first lookup
- story graph/timeline deltas in same-scene multi-QPK packages
- store migration idempotency
- animation/audio/background/sprite/settings/backlog package cleanup
- renderer plugin late-load failure and unload cleanup
- step limits, timers and listeners after the package stops; retry after a failed choice; unrelated mounts while content is on screen

Run at least the affected package `typecheck` and `test -- --run`. Run the affected package `build` when public exports or dist-dependent packages change.
