# QuaEngine

Follow local `AGENTS.md` files in subtrees and submodules. Keep this file for shared rules. Put package details, examples and validation steps in the relevant README or skill.

## Working in the monorepo

- See [CONTRIBUTING.md](CONTRIBUTING.md) for setup. Build dependencies before checking consumers. Run relevant tests, typechecks, lint and builds for affected packages. Report which targets and runtimes you verified.
- Until a formal release guarantees compatibility, replace obsolete contracts directly. Update callers, tests, examples and docs together. Remove legacy aliases, adapters, switches and duplicate implementations.
- Organize implementation under `src/` by responsibility. Keep package roots for metadata, config, docs and entry points. Export only intended APIs through `src/index.ts` and explicit subentries.
- Update the relevant `.codex/skills/*/SKILL.md` alongside every user-facing feature change. Add a skill for each new plugin or feature package covering ownership, setup, APIs, applicable decorators and QPK behavior, renderer boundaries, validation and review.
- Every commit requires `<type>(<component>): <description>`. Use a lowercase conventional type, the primary package or subsystem, and a concise imperative description in lowercase except for proper nouns.
- First-party code under `packages/editor/**` is MPL-2.0 only. Follow the [Editor contribution guide](packages/editor/CONTRIBUTING.md). Preserve license metadata, full licenses, scope and third-party notices, including when copying or moving code. Distributions must offer covered source with acquisition instructions. Do not impose noncommercial or mandatory contribution terms.

## Engine and plugins

- `@quajs/engine` and the store own game state, progression, saves, view projections and audio intent. `SceneManager` owns scene lifecycle. Keep `GameManager` a facade. Use `@quajs/pipeline` as the sole bus for notifications and user intents.
- Keep engine/core platform-neutral and `@quajs/assets` bytes-first. Inject platform services. Put browser APIs, storage drivers, crypto, object URLs and dynamic imports in adapters. Reuse `@quajs/assets-web/vite` for the dev VFS.
- Keep optional features and product UI flows in plugins. The owning package supplies runtime helpers, decorators, compiler mappings and Vite integration. Keep discovery and compiler orchestration generic. For example, background decorators belong to `@quajs/plugin-background`.
- Install `@quajs/plugin-story-graph` explicitly when needed. Derive chapter selection from marked nodes and unlocks. Preserve profile settings, unlocks and inventory across story restores and package removal.
- Consult the relevant sections of the [development guardrails](.codex/skills/quaengine-development-guardrails/SKILL.md) and the affected feature or target skill.

## Runtime QPKs

Before changing runtime packages or their tests, read the [runtime skill](.codex/skills/quaengine-runtime-packages/SKILL.md) and [QPK design](docs/design/dynamic-runtime-qpk.md).

- Deliver generated content only as Quack-built QPKs mounted side by side by QuaAssets. Reserve patches for existing bundles. Never push loose resources.
- `RuntimeContentManager` owns activation, scripts, plugins, renderer manifests, graph deltas, migrations, dependency checks and unload. Inject `runtimeModuleLoader` and `trustPolicy`. Verify hashes and signatures before production executable loading. Only explicit development/test policies may allow unsigned content.
- Apply only declared idempotent migrations that preserve player data. Carry `contentPackageId` and merge `requiredRuntimePackages` across story points, projections, saves, checkpoints, backlog, voice and jumps. Ensure dependencies before restore, replay or navigation.
- Block unload while story, checkpoints, active projections, plugins or dependent packages reference content. Reserve `force` for teardown, rollback or deliberate eviction.
- Test the full path from manifest and packaging through activation, projection, save/load and unload. Cover multiple QPKs continuing the same scene, including route, lane, timeline, protagonist, read progress, sprite/background diffs, audio and animation cleanup.

## Rendering

- Limit `@quajs/render-core` to universal contracts and stateless helpers. Renderers and their plugins expose readonly projections and pipeline intents. Never decide progression in a renderer. Keep only transient resources and interaction state locally. Use renderer lifecycle hooks to load plugins and release resources on replacement, unload and teardown.
- `@quajs/renderer-web` owns shared lifecycle, actions, DOM, asset URLs, animation, layout and snapshot/subscribe APIs compatible with `useSyncExternalStore`. Keep Vue, React and Svelte as thin adapters with framework peer dependencies. Use explicit `plugins/*` and `audio` subentries for optional features. Keep visual CSS opt-in.
- On Web autoplay blocks, keep playback pending until activation without reporting an engine error. Emit `audio/unlocked` only when the context runs. Return `audio/ended` through the pipeline.
- [QuaUI](packages/quaui/AGENTS.md) owns TSX/QSS, logical layout, drawing and Rust surface types. Consume its exports and Cargo path dependency. Keep pipeline integration, overlays, QPK lookup, native command translation and game state in QuaEngine.

### Logical stage

- Use engine-owned `QuaViewProjection.layout`. Fit and center the fixed landscape (1920x1080) or portrait (1080x2340) stage inside its measured parent with black bars. Never crop or change authored dimensions. Keep important UI and subjects inside the safe area.
- Use logical stage pixels (origin top left, +x right, +y down). Document units and convert other units at the projection boundary. Interpolate before scaling. Convert pointer hits before pipeline dispatch unless explicitly raw.
- Keep viewport measurements, device insets and DPR local to the renderer. Intersect converted insets with the logical safe area. DPR must never change CSS layout.
- Reuse Web layout, viewport and coordinate helpers. Follow the [layout guide](docs/design/mobile-rendering-adaptation.md). Test both orientations, both bar directions, parent-only resizing and a portrait phone (360x780). Cover pointer mapping and mobile visual viewport changes where relevant.

## Target isolation

- Select exactly one of Web, Cocos, native, Godot or Unity first. Only its `<target>-core-resolver` may inject core adapters. Never import all families and filter later. Keep cores out of ordinary plugins, presets, shared entries and runtime QPK executable dependencies or renderer entries.
- Generators, shells, installers, updaters and smoke runners consume `target-bundle-manifest.json` without redeclaring cores. Evaluate only the active QPK target block. Packages cannot override native capabilities.
- Only `post-bundle` entries in `projectGraphs` may include the active core. Check retained modules after bundling, normalizing both `specifier` and `packageName` to package roots. Use shared isolation tests to reject inactive adapters, renderers, bridges, metadata and shells for all five targets.
- Keep `scene-host` contracts neutral, projection in `renderer-scene`, and shared byte handling, VM scheduling and persistence in `scene-runtime`.
- Follow the [Unity skill](.codex/skills/qua-unity-renderer/SKILL.md). Rust bridge tests alone cannot establish C# compilation, Editor/Player, IL2CPP or device support.
- Make new Cocos host capabilities optional. Warn once, fall back or no-op when unavailable. Preserve package-aware asset lookup and logical coordinates. Keep browser behavior out. Dynamic renderer plugin loading requires an explicit request.
- For `CocosHost` contract changes, update fake and Creator hosts and tests together. For Cocos renderer or host code changes, run `test -- --run`, `typecheck` and `build` via `pnpm --filter` for both `@quajs/cocos-host` and `@quajs/renderer-cocos`.
