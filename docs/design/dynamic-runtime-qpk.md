# Dynamic Runtime QPK Architecture

This document defines the development standard for AI generated incremental content in QuaEngine. Runtime content is delivered as signed QPK packages produced by Quack, mounted by QuaAssets, and activated by the engine through `RuntimeContentManager`.

Activation requires the active target's injected runtime loader and trust policy. The [Godot](../content/docs/en/platforms/godot.md) and [Unity](../content/docs/en/platforms/unity.md) targets currently accept build-time static QPKs only and reject dynamic Runtime Packages and executable modules. Engine API availability alone does not enable dynamic loading on every host.

## Goals

- Treat every AI generated increment as a package, not as loose resource pushes.
- Keep the renderer stateless and transient.
- Preserve save/load, rewind, backlog, timeline, animation, audio, and store state correctness when packages are loaded, continued, unloaded, or restored later.
- Support multiple QPK packages continuing the same scene, timeline, lane, or visual composition.
- Make production runtime JS loading verifiable through hash/signature trust policy.

## Terms

- **Runtime Package**: A dynamic QPK with `manifest.runtimePackage`. It may contain assets, compiled QuaScript modules, scene modules, engine/renderer/compiler plugin modules, story graph deltas, and store migrations.
- **Bundle**: A QuaAssets mounted unit. Runtime packages mount as side-by-side bundles and do not patch an existing bundle unless an explicit force replacement is requested.
- **Content provenance**: `contentPackageId` records the primary package that created a story point or projection. `requiredRuntimePackages` records all packages that must be present to safely restore or keep that projection.
- **View projection**: Engine-owned render-relevant state such as characters, background, choices, effects, UI overlays, animations, and plugin projections.

## Package Flow

1. Quack builds a `.qpk` in dynamic mode.
2. QuaAssets loads it with `loadDynamicBundle(source, options)` and stores `runtimePackageId`, priority, version, and loaded time on the bundle and its assets.
3. Engine calls `loadRuntimePackage(source)` through `RuntimeContentManager`.
4. The trust policy verifies required hash/signature metadata before activation.
5. Engine activates runtime engine plugins, scene factories, story graph deltas, store migrations, script modules, and renderer plugin manifests.
6. Renderer receives only pipeline events and view snapshots. Web runtime code loads renderer plugin JS through a Web-side loader, not through engine core.

Runtime packages are additive side-by-side mounts. Use the old patch flow only to update an already existing bundle. Do not model AI generated scene continuations as individual resource pushes.

## Manifest Contract

`manifest.runtimePackage` is the source of truth for activation:

- `id`, `version`, optional `sequence`, `priority`, and `dependencies`
- `compatibility` (`minGameVersion`, `maxGameVersion`, and semver constraints), `contentMode` (`'additive'` or `'override'`), and `activationMode` (`'eager'` or `'on-demand'`)
- `localePack` metadata when the QPK is a locale overlay targeting a base package
- `scripts[]` for compiled QuaScript modules
- `scenes[]` for scene modules registered by `RuntimeContentManager`
- `plugins[]` for engine, renderer, or compiler plugin modules
- `uiSurfaces[]` for compiled QuaUI TSX/QSS surface definitions and slot contributions
- `storyGraphDeltas[]` for graph, node, edge, lane, route, and timeline increments
- `storeMigrations[]` for idempotent runtime state/schema defaults
- `disables[]` and `enables[]` for append-only reversible target disable/enable directives
- `contract` (public `.d.ts` interface exposed to downstream packages and generative context), `sourceSnapshotAssetName` (embedded `data/<pkg>/source-snapshot.json`), and `migrationLineage` (prior package version and digest lineage)
- `integrity` and `signature` for production trust policy

Dynamic QuaScript modules must use stable IDs. Do not generate random step UUIDs for runtime content. The compiler derives a step ID from the module ID and the step's own source, or its `@LineId`: `qs:<moduleId>:<hash>`. The package version and the position of the step are not part of it. A new version may therefore add, move or remove other steps, and saves, rewind and read progress still find the ones that stayed. An edited line gets a new ID unless it was released with a `@LineId`; adding one later changes the ID as well. Identical steps are numbered in order (`:2`, `:3`). Restoring a save fails clearly when the running version no longer has the saved step.

Runtime scene modules use `{ id, assetName, exportName?, version?, metadata? }`. Engine core loads them only through the injected `runtimeModuleLoader.loadSceneModule` and registers the returned `Scene` or scene factory with `registerScene`. Scene modules are unloaded with the owning package and must not depend on renderer-owned state.

## Asset Resolution

QuaAssets must rank non-explicit lookups by:

1. explicit `bundleName`, when provided
2. `bundlePriority`
3. asset or bundle `version`
4. `loadedAt`
5. locale match and default locale fallback

Provider records and stored bundle records must follow the same ranking. A dev provider should not accidentally override a higher-priority runtime package for the same asset name.

A lookup made for package content tries the packages the projection names first (latest required package, then the owner) and then an ordinary unscoped lookup. This is how package content reuses base game art:

- Packages never need their own copy of a base asset. Quack's additive check rejects re-bundled base files.
- Only a missing asset falls through. A package asset that exists but fails to load or verify is reported.
- Web, scene (Cocos, Godot, Unity) and native renderers and `resolveStoryAssetRef()` follow the same order. Native caches textures by name, so it uses the unscoped lookup only once at least one named package is mounted.

Mounting, unmounting, patching or switching a bundle emits one `asset:changed` that lists the assets it affects. `isAssetAffectedByChange()` from `@quajs/assets` tells whether one asset is among them. Renderers reload only what is affected, so an unrelated package never blanks or restarts what is on screen. After a restart, dynamic bundles stay cached but inactive until the engine asks for them again, and `getMountedBundles()` lists active bundles only. Renderer object URLs, WebAudio buffers, and DOM plugin resources are renderer implementation details and must refresh or dispose through existing asset revision paths.

Story tree presentation assets are stored as structural refs, not URLs. Engine may resolve `{ type, name, runtimePackageId? }` through `resolveStoryAssetRef()` to package-aware `AssetData`; Web/story-map UI creates any object URL transiently outside engine core.

## Engine Runtime Ownership

`RuntimeContentManager` owns runtime package lifecycle in `@quajs/engine`:

- `loadRuntimePackage(source, options)` and `loadRuntimePackageFromBytes(bytes, bundleName?, options?)`
- `activateRuntimePackage(packageId)` and `upgradeRuntimePackage(packageId, nextSource, options?)`
- `wakeRuntimePackage(packageId)` and `evictDormantPackages(options?)` across the four residency tiers (`indexed`, `dormant`, `loaded`, `active`), tracked separately from availability states (`disabled`, `incompatible-suspended`)
- `unloadRuntimePackage(packageId, options)` and `getRuntimePackages()`
- `ensureRuntimePackages(packageIds)` and `ensureLocalePacks(locale, options?)`
- `disableRuntimeTarget(directive, options?)` and `enableRuntimeTarget(directive, options?)`
- `quarantineRuntimePackage(packageId, phase, error, metadata?)` and `recoverFromFaultedPackage(packageId)`
- `registerScriptModule(record)`
- `runScriptModule(moduleId, scope?)`
- `runScriptModuleFrom(moduleId, { nodeId?, labelId?, entryId?, stepId?, packageId?, scope? })`
- runtime scene factory activation from `runtimePackage.scenes[]`

Engine core stays platform neutral. JS byte loading and `import()` are supplied through injected runtime module loaders. Engine core must not use `Blob`, object URLs, DOM APIs, or browser globals.

Packages stream in while the player keeps playing, so activation must never cost them progress:

- Store writes made on behalf of a package are journaled. A failed activation or upgrade undoes only those writes, and only where the value is still the one the package wrote. It never restores a whole-state snapshot.
- `disables[]` / `enables[]` apply last, once the package can no longer fail on its own.
- Migrations use the `engine` and `store` they are given. Writes through another store reference are not journaled.
- `disables[]` / `enables[]` run once per mount. Waking a package does not repeat them over a later choice of the player.

Package code runs with the identity and limits of its package:

- Steps of a package script receive a package-scoped engine as `ctx.engine` and a matching `ctx.pipeline`. Saves, disables, overlays, timers and event listeners count against the package's `sideEffectLimits`. Timers and listeners end when the package stops.
- A step without package metadata belongs to the base game, or to the package whose engine or scene runs it. It does not inherit the package of the previous step.
- An exception in a scope listener quarantines the package that registered the listener.

Running and leaving content:

- A jump or choice prepares its target before the current scene ends. If the target cannot be loaded, the choices stay on screen and the player can pick again.
- Story targets wake or load the packages they need, including through the registry.
- Running a script from an unknown entry, node, label or step throws. It never starts from the beginning instead.
- `render/ready` announces the renderer plugins of active packages and the current view again, so a renderer created after activation shows the same as one created before it.

## Save, Load, And Jump

Every save slot, checkpoint, story point, backlog entry, and rewind target that touches runtime content must carry dependencies.

- Story points use `contentPackageId`, `scriptModuleId`, and `scriptModuleVersion`.
- Checkpoint and save metadata use `requiredRuntimePackages`.
- View projections can carry `contentPackageId` and `requiredRuntimePackages`.
- Before jump/load/rewind, engine must ensure required packages are active.
- If the registry cannot resolve a missing package, restore must fail clearly instead of partially restoring broken state.
- Loading or rewinding replaces story state while the mounted packages stay as they are. The engine then aligns the restored state with the running packages: it keeps the runtime state of active packages and applies migrations the save has never seen. A saved player opt-out is honoured; a saved fault is not, because it described another session.

Activating, upgrading or unloading a package keeps the player's rewind history. Rewind offers only targets whose packages are mounted or can be requested again. Cutting history is an explicit choice: call `markRollbackBoundary()`.

Default unload must reject packages referenced by current story point, current checkpoint metadata, or current view projection. `{ force: true }` is reserved for teardown, rollback, tests, or deliberate state eviction after moving the player to safe content.

## Same Scene Continuation

Multiple QPKs may continue the same scene, timeline, lane, route, or visual composition. This is expected.

Rules:

- Do not key read progress by `sceneId + stepId` alone. Include `contentPackageId`, script module identity, lane, route, timeline, protagonist, node, and line where applicable.
- If package A creates a character/background and package B changes expression, sprite, position, layer, lighting, or animation, the projection must require both A and B.
- A package-scoped update must not steal ownership of existing base layers unless it replaces them deliberately.
- The engine records what a package changed on a character, background or layer it does not own in `metadata.runtimePackageEdits`. Removing the package restores the earlier values and keeps the content. If the base game changes the same field later, its value stays. Overlays, effects and plugin projections of the base game follow the same rule.
- A package may also replace or clear the whole background. The engine keeps the background it replaced, and removing the package brings that one back. With several packages in a row, the most recent background that still has its package returns. A background set by the base game in the meantime stays.
- Save/load must restore all required packages, not just the package of the current story point.

This allows a generated package to add "the next moment" in the same scene without forcing scene boundaries or duplicating base assets.

## Story Graph And Timeline

`@quajs/plugin-story-graph` owns route, lane, protagonist, timeline, node, and edge metadata. Engine core should not hardcode timeline semantics.

Runtime graph deltas must be package-scoped:

- nodes, edges, lanes, routes, and timeline records carry package provenance
- choice targets may point into dynamic nodes or dynamic script modules
- unloading one package must remove only that package's graph delta and leave other same-scene packages intact

Chapter select is part of the story graph model. A selectable chapter is a story node with `chapterSelect` metadata, and the public chapter select list is derived from graph nodes plus `unlockedNodes`. It must not create a second authoritative chapter progression store. Runtime package unload removes the package's nodes from the chapter select projection.

What the player unlocked or visited is their history. Loading a save, rewinding, jumping and removing a package all keep `unlockedNodes` and the chapters recorded by story steps. If the package returns, its chapters are unlocked as before. Only explicit calls such as `lockNode()` remove unlocks.

## Store Migration Policy

Runtime packages may migrate state only through declared, idempotent migrations.

- Each migration is keyed by package ID, migration ID, and version.
- Applied migrations are stored in engine-owned runtime state.
- Migrations may set defaults, register scopes, or upgrade projections.
- Migrations must not blindly overwrite player progress, choices, settings, or current scene state.
- Re-activation must not re-run already applied migrations.

## Plugin Development Rules

Feature plugins must treat runtime package activation/unload as part of their state model.

- Add `onRuntimePackageActivate`, `onRuntimePackageDeactivate`, `onRuntimePackageUnload`, or `onRuntimePackageMigrate` when the plugin owns package-scoped state.
- A package can stop without leaving the game. `onRuntimePackageDeactivate` runs whenever it is disabled or quarantined, goes dormant, gives way to an upgrade, unloads, or fails to activate; `ctx.runtimePackage.reason` says which. Release what the package drives there (audio, animations, fonts, settings scopes, callbacks) and keep player records. Its next activation registers everything again. `onRuntimePackageUnload` follows only when the package leaves the game.
- Key state that belongs to one engine by `engine.getStore()`, never by the engine object. Package steps receive a scoped engine, possibly a new one per step.
- An id has one owner. Packages must use unique surface, inventory, gallery and achievement ids, and cannot take over an id of the base game or of another package.
- Any engine-owned projection written by runtime content must carry package provenance.
- If a projection can depend on multiple packages, preserve `contentPackageId` and merge `requiredRuntimePackages`.
- On unload, remove only state that belongs to or requires that package. Undo a package's changes to content it does not own instead of deleting that content.
- Never save defaults over a player profile that could not be read. Report the failure, retry, and keep saving disabled until the profile loads or the player resets it.
- Unknown plugin projections are still engine-owned view state; force unload may clear plugin projections that declare runtime package dependencies.

Plugin-specific expectations:

- **backlog**: entries and voice replay carry required packages; replay/rewind ensures packages before use.
- **settings**: dynamic settings scopes carry package ID; unload unregisters scope but preserves player values.
- **animation**: definitions, active playback, and filled final projections carry package ID; unload removes package-owned definitions and active/final projections.
- **audio**: tracks and chapter voice defaults carry package ID; unload stops tracks and clears package-owned chapter/current-line references.
- **background**: background and layers carry package metadata; layer updates during runtime content merge package dependencies. The engine tags layers and undoes package changes; the plugin only cancels transitions first.
- **character/sprite**: character projection owns runtime provenance; sprite renderer remains a stateless asset projection.
- **inventory**: item/category definitions may be package-owned and are removed on unload when they belong to or depend on the package. Profile item records are long-lived `QuaStore` profile data and are preserved; projections mark records without active definitions as unavailable.
- **story graph**: graph deltas, chapter select thumbnails, and chapter select metadata preserve package dependencies; jump helpers ensure required packages before entering dynamic targets.
- **renderer plugins**: engine only emits renderer plugin manifests through the pipeline; Web renderer loads/destroys transient plugin resources, including the DOM or framework layers a plugin declares in `layers`. One asset that fails to load must not stop other characters, layers, tracks or models. Vue/React/Svelte adapters wrap Web renderer plugin factories rather than duplicating DOM runtime behavior.

## Sprite Deltas

Runtime sprite packages may contain expression-only deltas. For example, a package with `characters/alice/expressions/happy.png` may generate a sprite manifest that references `alice/base.png` from an earlier bundle and overlays the new expression layer.

Do not require every runtime package to duplicate base character art. Asset ranking and package dependency metadata are what make cross-package sprite composition safe.

## Trust Policy

Production runtime JS and plugin modules require integrity and signature verification. Development and tests may opt into unsigned packages explicitly.

Rules:

- `trustPolicy.requireSignature` rejects unsigned packages.
- `runtimePackage.integrity.hash` is the Quack manifest `merkleRoot`; it is stable because it is derived from package payload assets instead of the final QPK bytes that contain the manifest itself.
- `trustPolicy.verifyPackage` receives the full bundle hash plus manifest metadata, including the package integrity hash and manifest merkle root.
- Failed trust verification must unload the mounted bundle and leave runtime package state clean.
- Engine core verifies policy but does not perform Web module import details.
- Web and Native loaders both refuse a `sandboxed` package when the host supplies no sandbox evaluator. They never fall back to the evaluator for trusted code.
- A manifest entry may name a `module` URL on the page's origin instead of relying on Blob modules. The Web loader fetches that URL and every file it imports relatively, and refuses the module unless each one equals the file in the verified package. The entry needs its `assetName` for this. The browser requests the code again to run it, so serve these files unchanged, and give each package version its own URL: a page keeps the first code it ran from a URL.

## Package Versions And Imports

QuaAssets stores a bundle under its name, bundle version and build number, and never replaces a stored bundle with different bytes. `buildRuntimePackageBuffer` derives `buildNumber` from the package content, so a new version mounts next to the running one without extra options; never hardcode a shared `buildNumber` across distinct versions. Pass `bundleVersion` or `buildNumber` only when a release process assigns them. During an upgrade, removing a retired bundle version must preserve the active replacement, its status, and its asset routing; on rollback (`promotePrevious: true`), QuaAssets promotes only a cached version of the same logical bundle.

QPK compression covers the manifest only and uses the `.lzma` format, which Node and browsers both read. Cocos, Godot, Unity and Native have no decoder, so their builds leave it uncompressed.

Relative imports between package files may leave out the extension. Quack points them at the emitted files. Compiled `.qs` files import `@quajs/character`, so a host that runs them must share that module along with `@quajs/engine`. Entry modules of one mounted package share a single instance of each file they import. When targeting Native, Quack compiles Runtime QPK and locale-pack scripts to Hermes bytecode (`.hbc`) by default (`hermesAot`) so the embedded Hermes runtime executes precompiled bytecode directly.

QuaScript entries are identified by their path below `scripts/`, and default IDs include the folders. Locale packs keep the base package's step IDs. They can be requested repeatedly and stay in effect when the base package is upgraded.

## Required Test Coverage

Any runtime package feature should include targeted coverage for:

- dynamic QPK manifest creation with assets, scripts, plugins, graph deltas, migrations, and trust metadata
- runtime scene factory registration, duplicate rejection, registry loading, rollback cleanup, and unload cleanup
- dynamic bundle load/unload, same asset ranking, locale fallback, and `asset:changed`
- stable script step IDs and same-scene multi-package continuation
- save/load and jump with missing package failure and registry recovery
- story graph/timeline deltas from multiple packages in the same scene
- store migration idempotency
- unload protection for story point, checkpoint metadata, and view projection
- player progress, rewind history and unlocks surviving failed activation, upgrade and unload
- base asset fallback, and package assets winning over base assets
- plugin state after disable, quarantine, dormancy, upgrade and failed activation, including a later return
- a second package version mounting and upgrading with default build options
- limits, timers and listeners of package steps, during the step and after the package stops
- a choice or jump whose target fails to load, followed by another try
- an unrelated package mounting or unloading while content is on screen, and a renderer created after activation
- plugin state cleanup for backlog, settings, animation, audio, background, inventory, sprite/character, story graph/chapter select, and renderer plugins

## Generative Runtime QPK Extensions

QuaEngine extends Runtime QPK packages to serve as the full delivery container for generative, per-player gameplay experiences while keeping renderers stateless and `@quajs/pipeline` as the sole communication bus:

- **Global Cryptographic Standard (`ecdsa-p384-sha384`)**: All signed runtime QPKs use ECDSA over NIST P-384 (`secp384r1`) with SHA-384 and 96-byte raw IEEE P1363 base64url signatures (`QUA_RUNTIME_SIGNATURE_ALGORITHM = 'ecdsa-p384-sha384'`). Legacy P-256 and Ed25519 signatures are rejected uniformly across `@quajs/quack`, `@quajs/security-web`, `@quajs/engine-native`, and Rust `quajs_native_runtime`.
- **Trust-Based Execution Routing (No Default Hard Execution-Time Kill)**: Verified first-party / local-device P-384 packages execute directly in the resident JS realm (`executionMode: 'direct'`) with zero JSON serialization overhead and bounded capability facades (`allowSaveMutations`, `allowDisableTargets`, `maxActiveOverlays`, `maxActiveTimers`, `maxEventListeners`, `maxScopeBytes`). Only untrusted/UGC packages route to `executionMode: 'sandboxed'`. Native sets `maxExecutionTimeMs: 0` (unlimited) by default.
- **Full QuaUI TSX + QSS Surfaces (`@quajs/plugin-ui-surface`)**: Dynamic packages may ship `uiSurfaces[]` written in TSX (`onClick={() => ...}` lowered on the logic layer via `createQuiActions()` into pure JSON `{ event: 'ui/intent', action: 'cb.<scope>.<nodeId>.<slot>' }` and slash-formatted surface keys `runtime/<packageId>/<surfaceId>` with no colons). Cross-package UI composition uses `<UiSlot id/name="..." />` with automatic `requiredRuntimePackages` provenance merging and per-contribution Fault Boundaries.
- **First-Class Custom Save / Load / Rewind Lifecycle Hooks (Regular & Dynamic)**: Both regular base-game development and dynamic packages can customize rollback, save, and load via `EngineConfig.lifecycle`, `engine.registerLifecycleHooks(...)`, `Scene.rollbackPolicy` / `onRollback` / `onBeforeSave` / `onAfterSave` / `onBeforeLoad` / `onRestore`, `EnginePlugin` hooks, and per-scope `defineScope(..., { lifecycle })`. Player Sovereignty guarantees `loadFromSlot(..., { force: true })` always overrides dynamic package-owned `block` resolutions.
- **Append-Only Reversible Disable (`disable ≠ unload`) & 4-Layer Fault Boundary**: Packages may declare `disables[]` / `enables[]` (for packages, scripts, scenes, plugins, UI surfaces, slot contributions, or story nodes) without deleting history or breaking saves. Runtime exceptions in `ui-render`, `ui-intent`, `timer`, `scope-listener`, `api`, or lifecycle hooks automatically quarantine only the offending package (`quarantineRuntimePackage`, `RUNTIME_PACKAGE_FAULT`) and keep the base game alive.
- **Scale & Base-Game Upgrade Migration**: `QuaAssets` uses an O(1) `AssetRoutingIndex` and cache-first loading; `RuntimeContentManager` tracks four residency tiers (`indexed` / `dormant` / `loaded` / `active`) separately from availability states (`disabled` / `incompatible-suspended`), alongside `activationMode: 'on-demand'`, `wakeRuntimePackage`, `evictDormantPackages`, `compatibilityShims`, and atomic same-ID `upgradeRuntimePackage(packageId, nextBytes)` preserving player scopes.
- **Standardized ACP + MCP Generation & Migration Pipeline (`@quajs/generative`)**: Uses standard ACP JSON-RPC 2.0 + QuaEngine MCP Server (`qua_inspect_context`, `qua_validate_draft`, `qua_generate_asset`, `qua_finalize_package`), zero-source-disclosure `host-sdk.json` (`buildHostSdkArtifact`) + scoped `fs/*` workspace gatekeeper for player-side generation, 5-stage in-memory Dry-Run verification (including every script step, scene and wgpu projection), dual-mode P-384 signing, and topological DAG `migratePackageGraph` (`A@1->2` feeding updated `contract.d.ts` into `B@1->2`).

## Review Checklist

- Does every authoritative state mutation go through engine/store APIs?
- Does every runtime-created projection carry `contentPackageId` or merge `requiredRuntimePackages`?
- Does save/load capture view-level package dependencies, not only story point dependencies?
- Can package B continue package A's scene without corrupting read progress or unload cleanup?
- Does default unload reject active dependencies?
- Does force unload clear runtime projections before assets are removed?
- Are store migrations declared, idempotent, and non-destructive?
- Does anything the player unlocked, saved or can rewind to disappear without an explicit action?
- Are dynamic JS/plugin modules loaded through injected loaders and verified by trust policy?
- Is renderer state still transient and replaceable?
