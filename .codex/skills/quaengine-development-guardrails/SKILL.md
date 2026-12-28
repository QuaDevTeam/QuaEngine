---
name: quaengine-development-guardrails
description: QuaEngine architecture guardrails for renderer statelessness, dynamic QPK Runtime Packages, package-local decorators, Vite/build tooling, and engine/core Web API separation. Use when modifying QuaEngine engine, runtime content, renderer, plugins, decorators, script compilation, assets, QPK manifests, or Vite integration.
---

# QuaEngine Guardrails

Godot is a mutually exclusive target family: `godot-core-resolver` selects `@quajs/godot-host` and `@quajs/renderer-godot`. Web/Cocos/native artifacts reject Godot roots and vice versa. `@quajs/scene-host` and `@quajs/renderer-scene` are neutral shared contracts/projection implementations; Cocos/Godot/Unity adapters must not duplicate their runtime or import one another. Shared plugin contexts use `context.scene`. See [Godot target rules](../qua-godot-renderer/SKILL.md), including static QPK-only activation and native evidence requirements.

Unity is the fifth disjoint family: unity-core-resolver selects @quajs/unity-host and @quajs/renderer-unity. Reject inactive roots symmetrically across all five families. scene-runtime shares neutral byte/VM/file infrastructure; scene-host stays contracts-only. Read [Unity rules](../qua-unity-renderer/SKILL.md) and [scene runtime rules](../qua-scene-runtime/SKILL.md). Native/C ABI tests do not prove Unity C# Editor/Player acceptance.

## Core Rules

### Active development

- Dependency maintenance spans the root, docs and editor/release pnpm lockfiles and five Cargo lockfiles (Native, custom effects benchmark, scene VM, Godot and Unity). CI reads pnpm from packageManager and installs the root and all three pinned submodules with frozen lockfiles before parallel tasks. Run `pnpm deps:test` / `pnpm deps:report`; high/critical npm findings and incomplete registry checks fail the report. Keep supply-chain policy and exact-version exceptions, review upstream API/engine requirements, group related providers, validate affected consumers and update compatibility docs. Renovate configuration does not prove a bot is installed. Do not silently migrate major or pre-1.0 API changes.
- Check the release CLI with `node --test scripts/npm-packages.test.mjs`. A publish dry run builds and packs all selected packages, including versions that already exist on npm. Verify OIDC only through the explicit workflow input. A dry run cannot establish release credentials or publication.
- Embedded integrations follow `docs/content/docs/guides/embedding.md`. `QuaEngine.getInstance()` is a singleton per loaded module/JS realm; independent concurrent sessions need isolated runtimes. `resetInstance()` does not destroy resources. Await renderer/session cleanup before replacing a session; constrain input/focus and namespace storage. Generated Cocos/Godot directories are owned outputs, never existing authoring projects. Unity 6.3 LTS has an initial per-VM UPM embedding entry; Native C ABI 1 now exports macOS current-architecture libraries with parent-driven CAMetalLayer/tick/poll and independent Hermes VMs. Keep Windows/Linux/mobile/universal and IME/wheel/gamepad limits explicit; read qua-native-renderer. Successful singleton engine.destroy releases its cached instance only after complete teardown.
- Vite tooling consumes Quack's public package exports and built declarations. Do not map `@quajs/quack/project` directly to its source from a consumer tsconfig; that bypasses package-local ambient type declarations. Build dependencies before consumer typechecks.
- Treat all QuaEngine packages, APIs, schemas, examples, and docs as active pre-release work.
- Do not preserve deprecated APIs, legacy aliases, migration adapters, compatibility branches, fallback paths, or old/new dual implementations.
- When changing a contract, update in-repo callers, tests, examples, docs, and relevant `.codex/skills/*/SKILL.md` files directly to the new shape.
- Remove obsolete code in the same change that makes it obsolete.
- Keep code simple and explicit; add abstraction only when it serves the current architecture, not compatibility with old behavior.

### Skill documentation
- Every user-facing feature change must update the relevant project skill in the same change. This includes new APIs, removed APIs, decorator changes, QuaScript syntax/tooling behavior, Quack config fields, renderer plugin entries, runtime package manifest fields, settings scopes, examples, and validation commands.
- Package-owned features must keep package-owned skills current. For example, audio changes update `quajs-plugin-audio`, background changes update `quajs-plugin-background`, Quack config changes update `quack-configuration`, and QuaScript language changes update `quascript-authoring`.
- Adding a new plugin/feature package should add a matching `.codex/skills/<package-or-domain>/SKILL.md` with package responsibility, setup, runtime API, QuaScript decorators if any, renderer/state boundary, runtime package notes if any, validation, and a review checklist.
- Skills should stay concise and operational. Do not duplicate entire READMEs; summarize stable usage and point Codex toward the exact package behavior it needs to modify or review.

### Dynamic runtime QPK packages
- Treat AI generated incremental content as Quack-built Runtime Packages. Do not add a loose single-resource push path for generated assets, scripts, story graph, store, audio, sprite, animation, or plugin updates.
- Runtime QPKs mount as side-by-side QuaAssets bundles. Existing patch flows are only for updating an already existing bundle.
- `RuntimeContentManager` in `@quajs/engine` owns package lifecycle, script module registration, runtime engine plugin lifecycle, renderer plugin manifest publication, story graph deltas, store migrations, dependency checks, and guarded unload.
- Engine core must stay platform neutral. Runtime JS bytes, object URLs, dynamic `import()`, DOM APIs, and WebCrypto details belong in injected loaders or platform/Web packages.
- Production dynamic JS/plugin loading must pass integrity/signature trust policy. Tests and development may explicitly allow unsigned packages.
- Runtime-created story points and view projections must carry `contentPackageId`. If a projection depends on more than one package, preserve the primary `contentPackageId` and merge `requiredRuntimePackages`.
- Save slots, checkpoints, backlog entries, voice replay references, jump targets, and current view projection must record enough required packages to restore safely.
- Same-scene continuation is a first-class case. Read keys and story graph/timeline identity must include package/script/lane/route/timeline/protagonist/node context as appropriate, not only scene and step IDs.
- Default runtime package unload must reject packages referenced by current story point, current checkpoint metadata, active view projection, or active package dependencies. Use `{ force: true }` only for teardown, rollback, or deliberate state eviction.
- Never remove rewind history, unlocks or other player history as a side effect of package activation, upgrade, unload, load or rewind. Removal needs an explicit call. Undo a package's changes to content it does not own instead of deleting that content.
- Runtime store changes must be declared as idempotent migrations. Do not blindly overwrite player state, choices, settings, or current progress.
- Steps of a runtime package receive a package-scoped engine facade as `ctx.engine`, possibly a new one per step. Key plugin state by `engine.getStore()`, never by the engine object.
- For full details, read `docs/design/dynamic-runtime-qpk.md` when working on Runtime Package behavior.

### Renderer

QUI node bounds are already absolute logical stage coordinates. Web DOM projection must compensate for the containing element's CSS border, including border changes during hover/focus paint, so shared children do not move relative to Cocos/native. Verify a real bordered panel across targets; DOM style assertions alone do not prove browser geometry.

- Remote resource preparation uses the optional `@quajs/plugin-asset-loading` logic plugin and `@quajs/renderer-web/plugins/asset-loading` UI scene (also re-exported by framework adapters). Mount before remote manifest/QPK loading, keep progress in engine projection, and await preparation before narrative continuation. Read `../quajs-plugin-asset-loading/SKILL.md` for retry, versioned cache identity, dependency planning and browser verification.

- For Web image/byte lifecycle changes, read `../quaassets-web-memory.md`. Keep shared IndexedDB byte storage and bounded URL/read resources in Web adapters, never in core/store. Resource statistics describe implementation allocations, not narrative state or a browser/GPU hard memory cap. Validate queued cancellation, active-reference pinning and actual production QPK decoding.
- Treat the renderer as a projection canvas.
- Scene visuals keep their nodes between renders. Motion frames load nothing, and a picture stays until its replacement is loaded. Read assets through the task's `scene`, or compare `trackAsset`, so unrelated asset changes are skipped. Work that outlives its renderer is cancelled, not reported as an error.
- Consume pipeline events and engine view state.
- Draw UI, animations, audio, and other effects from those inputs only.
- Keep renderer state non-authoritative and transient only.
- Do not add renderer-side APIs that mutate game or progression state.
- UI scenes may declare `overlay.defaultChrome: false` to suppress the default visual-novel UI shell/chrome such as dialogue, choices, HUD buttons, or quick menus. In this API, "chrome" means UI furniture, not Chromium, a browser, or a WebView. Renderer implementations must consume this projection metadata consistently instead of mounting the shell and hiding it with app CSS.

### Cocos renderer and host
- Treat `@quajs/renderer-cocos` as a native projection runtime only. It may keep Cocos nodes, resources, audio handles, frame handles, timers, page cursors, presence phases, and preview handles as transient implementation details, but it must not own scene progress, save/load, branching, backlog, settings, gallery unlocks, achievement unlocks, or audio intent authority.
- Extend `@quajs/cocos-host` through optional projection fields and optional host APIs. Existing hosts must keep working through best-effort no-op, fallback, or one-time warnings when a capability such as seek, playbackRate, EQ, fonts, mask, filter, blend, clip, or capture is not available.
- Keep Web-only behavior out of Cocos. Do not port DOM APIs, framework component APIs, object URLs, Blob URL lifecycle, WebAudio autoplay unlock policy, browser event normalization, React/Vue/Svelte host behavior, or browser-only asset mechanisms into Cocos.
- Do not implement dynamic QPK renderer plugin loading or dynamic JS import for Cocos unless that work is explicitly requested. Cocos can consume package-aware projections and assets; runtime package activation and plugin manifest lifecycle remain engine-owned.
- In shared scene projections, render lists through `renderEach` so one missing asset does not stop other characters, layers, tracks or models. Finish cleanup, then call `throwProjectionFailures`.
- Resolve Cocos assets with runtime package provenance, then fall back to an unscoped lookup (`assetLookupScopes`). Preserve `contentPackageId` and reversed `requiredRuntimePackages` candidates from projection metadata, sprite manifests, UI skin metadata, audio tracks, backlog voice refs, gallery refs, and achievement refs. Do not introduce loose renderer-side resource push paths.
- Keep all Cocos transform, hit-test, scene transition clip, camera/stage motion, and animation projection values in logical stage coordinates until the host maps them to native pixels.
- Project audio intent only. Cocos can run transient playback, seek, fade, crossfade release, gain/EQ automation, and voice interruption from engine-owned projection, but unsupported host features should warn or no-op and Cocos must not mutate engine audio state.
- Product UI browsing state in Cocos must stay renderer-local. Gallery/backlog/achievement/settings/save-preview panels may keep local page cursors, search input metadata, timers, selected preview handles, and cleanup disposers only; user actions must emit pipeline/plugin intents.
- When changing `CocosHost` contracts, update fake host, Creator host best-effort bridge, and tests together. Prefer recordable projection metadata over hard dependencies on concrete Creator components.
- Shared sprite filter blur is Gaussian sigma in logical sprite pixels, including QUI backdrops. Hosts own the conversion to texture pixels, adjacent separable Gaussian passes and gradual half-size prefiltering; do not use radius-spaced 5x5/9x9 samples or reduce captures to sigma/1.5 resolution. Creator blur work is serialized on a separate offscreen Canvas, retains source leases through completion/cancellation, releases scratch after drawing and retains only its final texture until replacement/teardown. Preserve render-texture orientation, premultiplied intermediates, product camera visibility and cancellation on resize/close. Validate real Creator captures and node/resource cleanup as well as the shared scale and host cancellation tests.
- `@quajs/cocos-host/creator-runtime` is the concrete Creator 3.8 bridge: imported hybrid assets, AudioSource, native writable-directory storage or an injected preview byte-file database, fonts, shader projection and GPU capture. Install the bytes-only cancellation fallback only when JSB lacks AbortController. Native input coordinates must compensate Canvas camera center before node conversion; capture flips Web readback but keeps Metal readback orientation. Imported projection materials must remain valid during render-texture frame replacement.
- `@quajs/renderer-cocos/qui` projects existing engine-owned shared UI surfaces. Paging/scroll offsets, hover and capture resources are transient; control intents use pipeline. Capture interactive hits before asynchronous USER_CLICK dispatch so hiding/replacing a control cannot turn the same click into story advance. GPU captures and native input binding tests are real runtime evidence, but do not establish OS pointer automation, physical resizing or audible output.
- For Cocos code changes, validate with `pnpm --filter @quajs/cocos-host test -- --run`, `pnpm --filter @quajs/cocos-host typecheck`, `pnpm --filter @quajs/cocos-host build`, `pnpm --filter @quajs/renderer-cocos test -- --run`, `pnpm --filter @quajs/renderer-cocos typecheck`, and `pnpm --filter @quajs/renderer-cocos build` unless the change is documentation-only.

- Creator transforms convert the host's top-left/+Y-down logical coordinates and anchor pivots to Creator parent-local/+Y-up positions and inverted rotation. Keep logical hit testing independent of native coordinates. Resolve `layout.aspectRatio` as a fixed ratio in the platform-neutral layout helper as well as Web; min/max ratios describe the safe area, not a resizable narrative stage.
- Creator input must normalize numeric key codes and convert UI positions into root-container coordinates exactly once. Subscribe to one touch source. A feature must resolve the frontmost interactive target across all feature metadata keys before dispatching, so overlays occlude underlying choices.
- `CocosNodeHost.onLayoutChange` is optional; Creator and fake hosts implement it. Snapshot subscribers must refresh on parent resize, `setView`, `setAssets`, and asset changes. Projection tasks coalesce asynchronous work and cancel obsolete/teardown work before touching nodes; late resources must be released and shared creation must have one native owner.
- Creator media and storage bridges must report real capabilities. Image/audio/font/video byte decoding requires `resources.createResource`; audio playback requires `audio.createAudioHandle`. The built-in Creator bridge does not render video, filters, masks, custom blend/composition, frame crops, or UI skin state transitions; warn once for unsupported projections. Preserve native handles without JSON cloning. Keep Label/RichText and Sprite on separate transient presentation children, and never mutate shared SpriteFrame slice insets.
- `CocosFileStoreBackend` rejects overlapping/nested transactions explicitly; callers must await the active transaction. Failed rollback snapshot capture must not disable subsequent rollback. `clearGameSlots` also removes orphaned payload/preview records. Cocos cache indexes serialize writes and store asset bytes in their own directory.
- `createCocosStaticOnlyTrustPolicy({ allowStaticRuntimePackages: true })` requires an injected `verifyIntegrity` callback unless integrity checking is explicitly disabled for development. `verifyCocosBundleIntegrity` only compares metadata; matching package-declared hashes are not proof that bytes or signatures were verified.
- Read `docs/design/cocos-integration-audit.md` for the static audit scope and remaining Creator integration validation. Fake-host tests are not Creator, device, visual, audio, or durable-storage validation.
- All Cocos panels must refresh from snapshot subscriptions (including public view/asset setters and safe-area changes). Async settings skins use the cancellable projection task; settings hit tests resolve the frontmost control across features. Font registration identity includes asset revision and package candidates so replacement assets cannot leave stale native fonts.
- Each successful host resource create/load acquires one lease. Creator and fake hosts coalesce pending creation, validate returned IDs/kinds, and release native assets only after all owners release. Native audio handles keep their own resource lease through asynchronous stop/dispose, including replacement and renderer teardown. Solid color effects/fades require Creator `cc.Graphics` (optional module capability); node metadata alone does not draw a rectangle.
- Creator projection nodes and their presentation children inherit the parent native render layer so a Canvas camera using `UI_2D` can see them. In-flight native audio creation retains its asset through cancellation even when renderer teardown finishes before the bridge returns.

### Stage layout and coordinates
- Treat `QuaViewProjection.layout` as the engine-owned source of truth for orientation, base logical dimensions, fixed scene aspect ratio, content safe-area bounds, and scale mode.
- QuaEngine renders into a logical stage first, then renderers scale that stage into their actual container. Renderer measurements, resolved stage layouts, CSS transforms, CSS env safe-area insets, DPR, physical pixel dimensions, and `ResizeObserver` handles are transient projection details only.
- The logical stage coordinate system starts at the top-left of `.qua-stage`; positive `x` goes right and positive `y` goes down. The base logical height is `layout.height`, and logical width comes from the fixed `layout.aspectRatio`.
- Landscape authoring uses a fixed `1920x1080` / `16:9` logical scene. Portrait authoring uses a fixed mobile-first `1080x2340` / `9:19.5` logical scene. Important UI, choices, dialogue, and default subject staging should stay inside the safe area; full-stage backgrounds/effects may use the full logical scene.
- Renderer layout resolution must contain the fixed `layout.aspectRatio` inside the measured QuaEngine parent container, center the viewport, and use horizontal or vertical black bars for unmatched space. The renderer root must fill its parent, observe parent-driven size changes, and must not crop the scene or rewrite its logical width to match the container.
- Device safe-area insets must be read as renderer-local CSS pixels, converted through the resolved viewport/scale into logical stage pixels, and intersected with the aspect safe area. DPR must not change DOM CSS layout; expose it only as projection metadata for physical-pixel renderers such as Canvas/WebGL/screenshot paths.
- All new or refactored coordinate APIs should default to logical stage pixels. If an API uses percent, normalized ratios, anchors, asset-local pixels, UV coordinates, or CSS units, the unit must be explicit in its name/type/docs and converted at the projection boundary.
- Animation tracks for position, camera/background offsets, size, and drawing transforms must interpolate in logical stage coordinates before renderer scaling. Do not animate measured CSS pixels when the value represents game projection state.
- Hit-test payloads sent through `@quajs/pipeline` should use logical stage coordinates unless explicitly named as raw client/screen coordinates. Web renderer code should use `clientPointToStageLogical` and `stageLogicalToClientPoint` from `@quajs/renderer-web` instead of hand-rolled formulas.
- Web renderers and framework adapters should use `observeStageViewportEnvironment` for mobile browser chrome, keyboard, rotation, visual viewport, and viewport scroll changes that need layout re-resolution.
- Shared layout resolving, stage scaling, safe-area math, coordinate conversion, and native DOM projection helpers belong in `@quajs/renderer-web`; framework renderers should reuse those helpers instead of duplicating layout math.

### Renderer package layering
- Keep `@quajs/render-core` universal and framework-free. It defines event contracts, projection types, typed pipeline helpers, and renderer plugin contracts only.
- Put browser/Web implementation details in `@quajs/renderer-web`, not in Vue, React, or engine packages. This includes Web renderer lifecycle control, object URL handles, animation projection helpers, native DOM projection utilities, WebAudio runtime primitives, and framework-neutral renderer actions.
- Build MVVM/framework renderers such as `@quajs/renderer-vue` as adapters over `@quajs/renderer-web`. Framework packages may own component/composable ergonomics, slots, context injection, framework plugin layer declarations, and framework-specific cleanup, but should not duplicate Web runtime behavior.
- Vue library builds externalize every `@quajs/*` root/subentry and Vue. An incomplete explicit subentry list can inline Web asset runtime and Dexie into a component chunk, causing two Dexie versions when a freshly installed project loads its own assets adapter. Verify a scaffolded project's actual stage/dialogue and runtime errors, not just Vite HTTP readiness.
- Preserve React compatibility by exposing framework-neutral snapshot/subscribe APIs from `@quajs/renderer-web` that can back `useSyncExternalStore`. Do not add a React dependency to `@quajs/renderer-web`.
- Split reusable Web renderer features into explicit `@quajs/renderer-web` sub-entries. DOM projection features belong under `@quajs/renderer-web/plugins/*`; presets belong under `@quajs/renderer-web/plugins/preset`; WebAudio primitives belong under `@quajs/renderer-web/audio`; and audio renderer plugin wiring belongs under `@quajs/renderer-web/plugins/audio`.
- Keep Web framework adapter helper entries aligned when they are framework-neutral re-exports. Vue, React, and Svelte renderer packages should expose matching visual-novel feature plugin entries plus `plugins/shared` and `save-preview` helper entries when the underlying implementation is shared Web runtime behavior. Web-only platform entries such as `platform-guard` and `pwa` stay in `@quajs/renderer-web`; native-only entries such as Cocos `plugins/save-preview` stay on the native renderer.
- Keep optional feature runtimes in explicit sub-entries when they add feature dependencies. For example, WebAudio lives under `@quajs/renderer-web/audio` and `@quajs/renderer-web/plugins/audio` so the root Web renderer entry does not force audio plugin contracts.
- WebAudio autoplay handling belongs only in `@quajs/renderer-web/audio`. It may make a non-blocking automatic unlock attempt when engine-owned audio projection requests playback. If the browser blocks autoplay, keep playback sources pending until user activation and do not emit an engine audio error for that policy block. Emit `audio/unlocked` only after the `AudioContext` is actually running.
- Renderer plugins may add projection layers and manage transient implementation resources, but they must not own authoritative game state, create a second eventbus, or decide narrative progression.
- Render-only UI overlays and UI scenes use engine-owned `view.ui.overlays` projection. Overlay-level render-only surfaces set `renderMode: 'render-only'` plus serializable `surface.key`/`surface.props` on the overlay config; non-overlay UI scenes set the same fields on `overlay.scene` with `presentation: 'scene'`. Host renderers register `surface.key` to transient Web/Vue/React/Svelte/Cocos factories; missing registrations must warn and render an empty surface instead of falling back to default panel chrome. Runtime packages may select keys and props, but must not push loose renderer resources outside the QPK/runtime plugin flow.
- Official renderers must not auto-import visual CSS. Provide semantic DOM, stable class names/data attributes, resource wiring, and explicit optional style entrypoints instead.

### Target core isolation
- Treat Web, Cocos, and Native core bootstrap plugins as mutually exclusive target roots, not ordinary game plugins.
- Select the packaging target first, materialize exactly one target-core resolver, then resolve ordinary game/plugins and Runtime QPK metadata.
- Do not create a shared all-target core preset, umbrella plugin array, generated resolver, or barrel export that imports Web, Cocos, and Native core adapters and filters them later.
- Web artifacts may include only Web core adapters and renderer entries; Cocos artifacts may include only Cocos host/renderer adapters; Native artifacts may include only `@quajs/engine-native`, `@quajs/assets-native`, `@quajs/store-native`, native contracts metadata, and Rust native app/runtime/renderer metadata.
- Ordinary plugin lists, shared presets, third-party shared entries, renderer entries, Runtime QPK executable dependencies, debug shells, installers, and updater manifests must not declare Web/Cocos/Native target core adapters outside the active target resolver.
- Third-party plugins may declare multiple target entries, but the shared entry must remain platform-neutral, the active target entry must import only its own target adapters, and inactive target entries must not be eager imports.
- Validate isolation before packaging and after bundling/tree-shaking. `target-bundle-manifest.json` must record one matching `targetCoreResolver`, selected core plugin family, selected adapters, renderer entries, and Runtime QPK dependency set.
- Web and Cocos builds must reject native core leakage with the same severity that native builds reject Web/Cocos leakage.

### Package-local features
- Story graph is the optional `@quajs/plugin-story-graph` engine plugin in `packages/plugins/story-graph`. Install it explicitly; engine core owns navigation and Runtime QPK lifecycle while the plugin owns graph metadata, unlocks, and chapter-select projections.
- Keep feature implementations inside the owning package.
- Put decorators, runtime helpers, and compiler lowering in that package's own public sub-entry, such as `./script-compiler`.
- Keep `@quajs/script-compiler` focused on orchestration, discovery, and import wiring.
- Keep `@quajs/engine` focused on state ownership and contracts, not concrete feature behavior.

### Plugin settings
- Use `@quajs/plugin-settings` as the shared configuration bridge for feature plugins.
- If a plugin has frontend/user-facing preferences, register a `player` settings scope. Player settings are profile-level persistent preferences, are projected to renderer settings UI, and must not be restored by story save/load.
- If a plugin has developer-tunable behavior, defaults, or policy, register a `developer` settings scope. Developer settings seed runtime behavior and are available to code through the settings bridge, but must not be exposed as player UI unless the same value is also intentionally modeled as a player preference.
- Constructor options may seed developer/player defaults, but they must not be the only configurable surface for behavior that should be changed through the project settings system.
- Do not force content/catalog/asset/decorator definitions into settings. Backgrounds, fonts, sprites, gallery catalogs, achievement definitions, script decorators, build-time import options, and runtime package manifests should stay API-, manifest-, or build-config-driven unless they are true persistent preferences or runtime policy values.
- Optional settings integration must be additive. A feature plugin may dynamically register its scope when `@quajs/plugin-settings` is present, but it must continue to work without settings installed.
- Player settings apply hooks must update engine-owned projection/state only. Renderers consume the projection and emit settings intents through the pipeline; they must not own settings authority.

### QuaScript boundary
- Treat QuaScript as a narrative DSL, not a general-purpose scripting language.
- Keep QuaScript focused on dialogue, choices, action decorators, story-point metadata decorators, and imported TypeScript helpers used from `<script lang="ts">`, `<script setup lang="ts">`, or `${...}` expressions.
- Do not add first-class control-flow syntax, custom block syntax, plugin-defined statements, or plugin-defined parser/compiler branches to QuaScript without an explicit language design change.
- When behavior becomes imperative, stateful, reusable, or algorithmic, move it into imported TypeScript helpers instead of growing QuaScript syntax.
- Plugins may provide runtime functions and decorators only. They must not inject custom compiler modules, alter QuaScript grammar, or redefine the meaning of core syntax.
- Decorator availability must stay explicit and deterministic: built-ins, explicit decorator mappings, current-file value imports, and optional auto-collection are allowed; hidden plugin syntax hooks are not.
- Prefer naming that avoids cross-domain collisions up front. Use domain-qualified decorator names such as `AnimationTimeline` and `StoryTimeline` instead of reusing overloaded generic names.

### QuaScript tooling
- Keep compiler, CLI, language server, and editor integration on the same decorator-resolution semantics. Do not let completions, hover, or diagnostics advertise decorators that the real compiler would reject.
- Compiler-semantic validation for decorators belongs to QuaScript tooling, not to ad hoc editor-only heuristics.

### Package structure
- Every package should have an intentional `src/` directory layout that matches its responsibility boundaries.
- Split growing packages by domain or layer, such as `core/`, `runtime/`, `contracts/`, `adapters/`, `plugins/`, `integrations/`, `components/`, `composables/`, `styles/`, or `utils/` when those boundaries exist.
- Keep runtime implementation out of package roots; package roots should focus on metadata, build config, README/docs, and public entry files.
- Keep public exports deliberate through `src/index.ts` and explicit sub-entry files.
- Do not create `legacy`, `old`, `new`, `temp`, or generic catch-all folders for code that should be moved or removed.

### Engine and Web APIs
- Storage adapters may expose readonly `storageInfo` metadata (stable driver, persistence lifetime, namespace) for developer diagnostics. Missing metadata means unknown persistence. Memory is session-only, IndexedDB is persistent within its browser partition, and native persistence is defined by the injected Host. Editor queries read actual backend records; they must not restore checkpoints, mutate narrative state, or turn debug projections into a second storage authority.
- Do not use Web APIs directly in engine/core packages.
- If a feature needs browser behavior, add an adapter, abstraction, or pipeline metadata path.
- Let the renderer perform the real Web-side implementation.

### Git commits
- Every git commit message must use the exact scoped format `<type>(<component>): <description>`.
- Do not create unscoped conventional commits such as `feat: desc`, and do not create free-form messages such as `update files`.
- Use a lowercase conventional `type`, a required `component` naming the primary package or subsystem, and a concise imperative description.
- Examples: `feat(sprite): add expression diff manifest`, `chore(deps): enforce peer dependency coupling`, `docs(agents): require scoped commit messages`.

## Review Checklist

- Ask who owns the state.
- Ask whether coordinate-bearing APIs use logical stage coordinates or explicitly document another unit.
- Ask whether coordinate-sensitive changes preserve the fixed landscape/portrait scene ratios, parent-container resizing, both letterbox directions, and safe-area expectations.
- Ask whether pointer/hit-test code converts client/screen coordinates into logical stage coordinates with shared renderer-web helpers.
- Ask whether the change belongs in the package that defines the feature.
- Ask whether Web runtime behavior belongs in `@quajs/renderer-web` before adding it to a framework renderer.
- Ask whether Cocos work is projection-only and whether any local node/resource/audio/page/timer state is transient.
- Ask whether new CocosHost capabilities are optional and covered by fake and Creator hosts.
- Ask whether Cocos asset lookup preserves runtime package candidates instead of requiring renderer-owned resource state.
- Ask whether the change can flow through pipeline metadata instead of a direct engine dependency.
- Ask whether Runtime Package changes are package-based QPK flow, not loose resource push flow.
- Ask whether runtime-created state has provenance and whether multi-package projections merge `requiredRuntimePackages`.
- Ask whether save/load, backlog, rewind, voice replay, story graph/timeline, and view projection dependencies are all restored before use.
- Ask whether default unload is guarded and force unload clears projections before bundle assets are removed.
- Ask whether same-scene continuation across multiple QPKs preserves read progress, sprite/background diffs, animation fill state, and audio state.
- Ask whether store migrations are declared, idempotent, and non-destructive.
- Ask whether dynamic JS/plugin loading is verified through trust policy and implemented through injected/platform loaders.
- Ask whether user-facing feature, decorator, config, or manifest changes update the relevant project skill in `.codex/skills`.
- Ask whether a target-specific capability has separate Web, Cocos, and Native entry declarations without mixing their core bootstrap plugins.
- Reject any renderer logic that becomes authoritative.
- Reject WebAudio autoplay handling that treats browser policy blocking as a game-state error or blocks renderer synchronization while waiting for permission.
- Reject framework renderer changes that duplicate object URL, lifecycle, animation projection, or WebAudio runtime code already owned by `@quajs/renderer-web`.
- Reject Cocos changes that import DOM/Web APIs, implement WebAudio autoplay policy, or add dynamic renderer plugin loading without an explicit dynamic QPK task.
- Reject Runtime Package implementations that require a renderer cache or transient Web resource for save/load, replay, branching, or progression correctness.
- Reject Web/Cocos/Native target core adapters in ordinary plugins, shared presets, Runtime QPK executable dependencies, inactive target entries, or post-bundle artifacts.
- Reject any commit message that does not match `<type>(<component>): <description>`.

## Cross-target UI presentation

`@quajs/render-core` may expose stateless platform-neutral menu action and save-slot presentation helpers. These format existing readonly projections; they must not access resources, route events, own browsing/game state or import target runtimes. Product-specific UI geometry/theme/action labels belong in the app's shared presentation module. Web/native adapters consume that module and retain platform-local rendering and pipeline intent bindings. Test slot identity/provenance preservation and deterministic formatting when modifying shared helpers.

## Native renderer resource bounds

Renderer diagnostics must not retain unbounded per-frame command, mesh, buffer, or runtime plans. Keep only a small recent window needed for inspection and maintain cumulative counters separately. Resource and texture caches remain renderer-local and must release package-owned entries on unload/teardown. Pointer hit testing must use stable projected geometry even while hover paint transitions change visual bounds.


## Production Web build integrity

The Web security plugin hashes final JS/CSS in an ordered post `generateBundle` hook after Vite dynamic-import rewrites and HTML emission. Generate HTML SRI and CSP/security manifests from the same final bytes. Keep a real Vite build regression with dynamic imports and multiple HTML entries; do not disable SRI to hide drift.

Quack-created static bundles must be emitted through Vite/Rollup, not only written to outDir during buildStart (emptyOutDir can remove them). `asset-manifest.json.bundleFile` is the emitted versioned bundle filename. Production applications load that QPK with a Web asset runtime; development alone uses the VFS endpoint. The Vite plugin's ES2022 library typing matches its supported Node 20 runtime and imported Error.cause APIs.

## Web panel keyboard dismissal

The shared Web input runtime permits `ui:cancel` and `ui:menu` keyboard bindings from focused non-editable controls and history lists. Other narrative bindings remain filtered inside interactive panels so Enter, Space and PageDown do not advance the story. Editable fields keep their existing keyboard handling. Keep this in the pipeline-backed input runtime; products must not add a second global keyboard bus just to make Escape close a panel.

## Screenshot mode

`ScreenshotModePlugin` is an optional engine plugin exported by `@quajs/engine`. Install with `engine.use(new ScreenshotModePlugin())` before init. Its `setEnabled(boolean)` and `toggle()` call the low-level engine-owned `setUiVisible(boolean)` projection API. `view.ui.visible === false` hides all safe/overlay/screen UI planes, including dialogue, choices, panels and toasts; scene/subject/stage artwork and audio remain. Put custom HUDs on UI planes. Shared `viewAllows*Chrome` helpers must respect visibility. React/Svelte reuse Web; Vue consumes the same projection; Cocos uses capture-role nodes; Native drops UI/choice draws at the frame boundary.

Renderer input emits `ui:screenshot` through `USER_INPUT_COMMAND` (default H). The plugin consumes toggle/exit commands in removable pipeline middleware, stops auto/skip/fast-forward when entering, blocks hidden choice/UI/save/load intents, and exits on H, Escape/menu or manual advance. A click used to exit must not also advance or reveal dialogue: input runtimes remember whether UI was hidden before dispatch. Repeated/released toggle keys do nothing. Enter/exit preserves dialogue, choices, overlays, assets and package metadata; it does not capture a PNG or freeze authored animation/audio. Do not delete UI projections or introduce renderer-owned screenshot state. Late overlay updates must not reset visibility. Destroy removes middleware and restores visibility.

Validate engine projection/flow tests, Web/Vue/Cocos rendering and exit input tests, Native frame serialization and H-key mapping. Actual Demo browser smoke should check toolbar entry, H, Escape, click restore without progression and restoration of an already-open panel. Unit tests do not prove Native GPU screenshot parity.

### Advisory script asset lookahead

`GameStep.metadata.assetHints` contains static, package-owned resource hints. `collectUpcomingAssetHints` bounds the next-step window to 64 steps / 12 unique hints and carries runtime-package provenance. `QuaEngine.dialogue` emits changed windows through the existing `assets/preload` pipeline event without awaiting resource preparation. Hints are optional, may be wrong, must not run future steps/expressions, select branches, mount packages, or affect saves/progression. Renderers own only the replaceable resource cache; the real projection remains authoritative.

## Production packaging graph boundaries

Post-bundle dependency graphs must describe modules retained in emitted chunks, excluding tree-shaken input modules. Do not hide retained inactive target adapters. Shared Web/native UI uses `@quajs/quaui/runtime`; build-time Sass and QuaEngine native compatibility tooling must stay outside Web runtime output. Platform-neutral package resource-path and forbidden-code-asset predicates live in `@quajs/utils`, with native contract aliases preserving one shared implementation.

## Optional shared product UI

Shared Web/native product pages may use pure TSX/QSS compiled with `@quajs/quaui/runtime` into logical-stage QUI projections. Contracts and pure feature registration belong to `@quajs/render-core` (`UiFeatureSurfaceEntry`); official feature factories use plugin `/surface` subentries. Shared code must not import target bootstrap/host adapters. Web consumes these roots with optional `@quajs/renderer-web/qui`; native consumes the same roots through frame serialization. The default Web preset remains independent, so Web-only framework surfaces remain supported.

The demo is the mandatory shared implementation: `demo/src/game/ui/{screens,app.scss,session.ts}` is the single source for custom product UI and navigation. Do not recreate a Vue page beside a native TSX page. Renderer-owned DOM identity, focus, hover, scrolling and asset URLs are transient; all actions use pipeline intents and engine/plugin state. Build SCSS only at build time, preserving the browser-safe compiler runtime subentry and target isolation.

An overlay surface may declare `safeAreaAnchor: [x, y]` in normalized aspect-safe coordinates. The renderer translates its authored bounds, hit regions and clips by the difference between that point in the authored and device-safe rectangles. Keep dimensions and engine state in logical units. A HUD positioned inside dialogue should follow the same edge on devices with home indicators.

Shared QUI scroll viewports consume authored logical offsets per axis. Resize and content updates clamp retained scroll positions. A changed authored offset takes precedence for its axis. Edge controls move vertically and preserve horizontal browsing. Hit testing nested viewports uses the displayed ancestor offsets and clips. Disabled controls retain their visuals and suppress all activation. Web controls expose authored accessibility labels and slider option labels, and only the targeted custom button handles keyboard activation. The Web and shared scene input plugins route a controller's D-pad and confirm edges to visible, enabled controls in the top QUI surface of their renderer. Scene hosts supply normalized button events; controller focus and popup selection are transient. Every renderer uses QuaUI's focus rules (`SurfaceFocus`, `quaui::focus::Focus`), so an open `modal` holds focus across overlays and returns it on close. Fix focus behavior in QuaUI, not in one renderer. The Web gamepad finds controls by `[data-qui-control]` and the open modal by `[data-qui-modal]`, never by ARIA role. Left and right adjust focused ranges and selects. An exclusive panel consumes navigation, while dialogue and choices retain confirm in gameplay. On the Web, losing the window or controller releases held fast-forward/skip and keeps confirmation suppressed until a resumed press is released. Validate a held press, unplug, occluded options, settings changes and return to play in the real Demo with a virtual controller. Test these through Web DOM, native render graphs and the shared scene host.

Demo save/load panels are entered through their respective menu actions. Clicking a filled card in load mode restores it immediately; empty load slots are inactive. Do not add a separate load/confirmation button or redundant save/load mode tabs inside the panel. Save mode keeps its overwrite confirmation.

Starting a story executes and projects the first authored step automatically; user advance is only for subsequent progression/reveal. Do not require or synthesize a second click to initialize background/dialogue. Demo text-only save cards use `saves.preview.defaults.mode: 'disabled'` in `createDemoEngineRuntime`, covering chapter, continue, manual and quick saves on both targets. Unused renderer capture requests must not block opening playback or return-to-title navigation. Test real compiled QS and the shared UI session without a preview capture responder (`demo/scripts/navigation.test.ts`); run `node demo/scripts/navigation-smoke.mjs` against Web and `--native` against a native dev window initially at title. Both must render the first line without extra input, return promptly, resume the saved line and restart from the first line.

Scene hosts report `button` (numbered as in the DOM), `deltaX`/`deltaY`, `pointerType`, `pointerId` and modifier keys in input metadata, and skip `exclude`d nodes in `hitTest`. Only button 0 may activate a control or advance the story. Creator simulates a touch for every mouse button before it reports the button itself, so its adapter fills the button in afterwards.

Cocos Creator 3.8.8 validation must include lifecycle and coordinate adaptation: desktop shells set screen.exactFitScreen before subsystem startup; native macOS Game.close must complete the platform exit loop because SDK SDL_QUIT is ignored by Engine. Normalize Creator Web wheel sensitivity and convert wheel deltas to container units before logical stage unscaling. Verify actual process exit, then restart and use the continue action; a manual slot load alone does not prove continuation. Preserve image transparent canvases instead of stretching trimmed SpriteFrames.

Shared Cocos QUI must consume native-ui/scroll and native-ui/focus through pipeline listeners, maintain only transient scroll offsets, and remove listeners at teardown. Slider, select, toggle and text rules come from `@quajs/quaui/runtime` (`RangeDrag`, `SelectPopup`, `nativeUiToggleIntent`, `nativeUiInsertText`), and wheel, context menu, double-click and drag rules from its `SurfacePointer`; the scene host adds only painting, hit tests and input routing. Verify earliest/latest backlog controls and row rewind when enabled by the demo policy in Creator; rendering a panel or a unit wheel event alone does not prove navigation. demo/scripts/cocos-lifecycle.mjs validates owned macOS process quit/restart, continue, backlog and chapter input. Clip the entire logical stage at the host boundary so authored artwork cannot bleed into letterboxes. Validate actual captured black-bar pixels as well as rejection of black-bar input.

Cocos file-store transactions must back up only touched records, with byte before-images kept on disk and only paths retained in memory. Do not enumerate and retain the entire save directory for each overwrite: a long demo run with multiple large slots exhausted JSB V8's heap. Validate overwrite/delete/new-file rollback, backup I/O failure, unrelated saves not read, and cleanup; run store-cocos test/typecheck/build and a full real native story with heap samples. Debugger evaluations must release their object groups after copying results.

Cocos asynchronous projections must invalidate pending work when the resolved stage layout changes, even if the engine view object is unchanged. Concrete Creator backdrop capture must allow a real scene draw before redirecting the Canvas camera; test physical window zoom and restoration while a blurred overlay remains open, not only resize on the title screen.

Concrete Creator box projection preserves rounded borders using an inset rounded stroke instead of rectangular edge strips. QUI select decoration roles map to the optional `CocosHostBoxStyle.shape: "chevron-down"`; unsupported hosts retain plain-box fallback. Fake-host and Creator drawing fixtures verify the metadata and geometry. Visual review includes actual slider thumb and select chevron shapes, in addition to panel bounds.


Creator 3.8.8 processed audio is injected by the Cocos resolver. Preview processing wraps imported SDK AudioPlayer nodes and its existing context, never a new context/autoplay/DOM runtime. macOS processing is static public host Objective-C++ copied into the generated workspace, with bounded local PCM and biquads/rate/gain projection; do not modify the installed SDK or add dynamic runtime code loading. Generic hosts keep optional capabilities. Validate processed output PCM and device content clocks as well as teardown, public-dist target isolation and standalone Creator builds. Processing evidence is distinct from audible/OS-recorded output.

Cocos demo media QA listeners are enabled only by the resolver debug/review flag and retain at most 256 recent events. Release bootstraps must not collect review history. CI runs Cocos/public-workspace, shared Web media and demo build lifecycle regression suites after dependency builds and typechecks.

## Embedded module delivery

Embedded modules use @quajs/plugin-embedded for engine-owned session projection and terminal outcomes, with only transport/lifecycle state in platform adapters. Await optional persistence hooks before result; reserve one terminal winner; teardown precedes closed. Quack --embedded produces a clean owned artifact and exactly one active core. Native host messages must dispatch outside VM callbacks; do not add a renderer-side business bus or arbitrary eval/store/asset command.

Engine scene routes own their UI and navigation stack. Keep loading as a single feature projection. Bootstrap is opt-in, its post-prepare entry can be any registered scene. Save serializable return frames, restore the QS continuation and guard outstanding package dependencies.
