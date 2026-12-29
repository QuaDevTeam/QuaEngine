---
name: quack-configuration
description: Configure, review, or update @quajs/quack asset bundling. Covers QuackConfig, quack.config.*, quack.workspace.*, QPK/ZIP output, runtimePackage manifests, assetTargets, pipelines, signing, encryption, workspace bundles, patches, and QuaScript integration.
---

# Quack Configuration

For Godot and Unity, resolve the selected host through the game's installed packages and use its `dist/runtime/Cargo.toml`. Copy the same Rust sources and VM notices into the generated project. Never resolve Cargo dependencies through siblings of an npm package. Verify both archives in `test/scene-host-package.test.ts` and exercise QuickJS and Hermes generation.

Godot export is `quack project build --target godot --all`, configured by `targets.godot.build.entry`. Its resolver emits a standalone project with exact-hash static QPKs, bundled JS, current-host GDExtension and Rust sources. Video uses cleanroom QuaLix `.qlx` v9 by default in QPK (decoded natively by `QuaLixVideoClip`); explicit `video: { format: ogv, rewriteExtension: false }` (Theora/Vorbis) remains available when targeting custom FFmpeg pipelines. Keep Godot bootstrap adapters out of ordinary Quack plugin lists and Runtime Package dependencies. See [qua-godot-renderer](../qua-godot-renderer/SKILL.md).

Use this skill when creating, reviewing, or changing `@quajs/quack` configuration, Quack CLI usage, runtime QPK manifests, workspace bundles, asset target builds, or Quack plugin integration.

## Entry Points

Validate the declarations in the packed npm artifact for the root, `/plugins`, `/project`, and `/qpk-reader` entries. Quack resolves native contracts through the built `@quajs/native-contracts` package so its declarations also resolve in external projects.

Production builds expose `onProgress` with versioned stage events (`running`, `completed`, `skipped`). Emit completion only after the operation succeeds, count actual completed resource bundles, and explicitly skip unconfigured notarization. The editor CLI transport is `--progress-fd 3`, a dedicated inherited pipe; ordinary stdout/stderr remain human logs. Preserve the public event contract when changing build stages, editor labels and decoder tests together.

Use `defineConfig` from `@quajs/quack` for TypeScript config:

```ts
import { defineConfig } from '@quajs/quack'

export default defineConfig({
  source: './assets',
  output: './dist/game.qpk',
  format: 'qpk',
  compression: { algorithm: 'lzma', level: 6 },
})
```

Config may be single-bundle or workspace mode. Do not mix loose runtime content push flows into Quack; dynamic generated content must be built as QPK Runtime Packages.

## Single Bundle Config

Nested asset records must retain their path relative to the type directory in both manifest keys and `name`, matching dev VFS lookups: `images/backgrounds/room.webp` is `images` + `backgrounds/room.webp`; `images/cg/room.webp` is a distinct asset. Flattening a record's name to its basename makes correctly authored background/audio/script references fail after packaging even when bytes exist in the QPK. Explicit plugin-assigned path names and locale normalization remain respected. Verify actual production image decode as well as the presence of bundle bytes.

`cg` and `ui` are asset directories, not language codes; locale detection must retain these path segments. A real locale above them (e.g. `locales/ja/images/cg/scene.webp`) still identifies a Japanese variant. For a product that keeps its mounted static QPK in MemoryAssetStorage, budget cache capacity from the emitted manifest's uncompressed totalSize; the default 100 MiB can otherwise evict source images immediately after a large bundle loads.

`QuackConfig` supports:

- `source`: source asset directory.
- `output`: output file or directory.
- `format`: `zip`, `qpk`, or `auto`.
- `compression`: `{ algorithm: 'none' | 'deflate' | 'lzma', level?: number }`.
- `compatibility`: `{ minGameVersion?: string }`.
- `encryption`: `{ enabled?, algorithm?: 'none' | 'xor' | 'custom', key?, keyGenerator?, plugin? }`.
- `versioning`: `{ bundleVersion?, buildNumber?, incrementVersion?, versionFile? }`.
- `plugins`: `QuackPlugin[]`.
- `ignore`: glob patterns.
- `verbose`: diagnostic output.
- `runtimePackage`: runtime QPK package metadata (including `uiSurfaces`, `disables`, `enables`, `contract`, `contentMode`, `activationMode`, `sourceSnapshotAssetName`, `migrationLineage`, and extended `compatibility`).
- `signing`: `{ key?, keyId? }` using global ECDSA P-384 + SHA-384 (`ecdsa-p384-sha384`, 96-byte raw IEEE P1363 base64url; legacy P-256/Ed25519 keys are rejected). Use `generateP384KeyPair`, `buildRuntimePackageBuffer`, `validateRuntimePackage`, `readQpkBuffer`, `verifyQpkBuffer`, and `buildHostSdkArtifact` (`.d.ts`-only zero-source-disclosure SDK generator) for generative runtime package pipelines.
- Verify signed output with `verifyQpkBuffer(buffer, { publicKey, requireSignature: true })`. The v2 payload includes the full asset catalog and runtime metadata. Existing v1 signatures need to be regenerated.
- `quascript`: QuaScript compile/story declaration config.
- `assetTargets` / `assetTarget`: platform or format-specific target outputs.

Example:

```ts
export default defineConfig({
  source: './assets',
  output: './dist/base.qpk',
  format: 'qpk',
  compatibility: { minGameVersion: '0.1.0' },
  compression: { algorithm: 'lzma', level: 7 },
  ignore: ['**/*.tmp', '**/.*'],
  versioning: {
    incrementVersion: true,
    buildNumber: process.env.BUILD_NUMBER,
  },
})
```

`QuackConfig.plugins`, `defineConfig({ plugins })`, `QuackBundler.addPlugin`, and CLI `--plugin` are ordinary Quack asset-bundling plugin paths. They must not include Web, Cocos, or native target core adapters such as `@quajs/renderer-web`, `@quajs/renderer-cocos`, `@quajs/engine-native`, or their subentries. Target bootstrap is selected through target-core resolver metadata and validated through target bundle manifests, not through Quack plugin lists.

When checking loaded plugin objects, Quack must inspect the plugin `name` plus optional source metadata fields such as `specifier` and `packageName` before registration. A business-looking plugin name must not mask a Web, Cocos, or native target core adapter in metadata produced by CLI loading, generated resolvers, or third-party plugin factories. Normalize target-core references from bare subentries, `npm:` specifiers, `?query` / `#hash` suffixes, Windows/backslash paths, `node_modules` paths, and pnpm `.pnpm` store paths before classifying package roots.

Generated plugin resolvers and shared presets must not first build a Web/Cocos/native target-core union and filter it by target afterward. Even if the final manifest appears single-target, the prefiltered union is a blocker because inactive core adapters have entered the ordinary plugin graph. Web, Cocos, and native packagers must select exactly one target-core resolver before resolving ordinary Quack plugins.

## Workspace Config

Use workspace mode for multi-bundle projects:

```ts
export default defineConfig({
  workspace: {
    name: 'MyGameAssets',
    version: '1.0.0',
    output: './dist',
    globalSettings: {
      compression: { algorithm: 'lzma', level: 6 },
      compatibility: { minGameVersion: '0.1.0' },
      versioning: { incrementVersion: true },
    },
    bundles: [
      {
        name: 'core',
        displayName: 'Core Assets',
        source: './assets/core',
        priority: 0,
        loadTrigger: 'immediate',
        dependencies: [],
        format: 'qpk',
      },
      {
        name: 'audio',
        source: './assets/audio',
        priority: 3,
        loadTrigger: 'lazy',
        dependencies: ['core'],
        compression: { algorithm: 'lzma', level: 9 },
      },
    ],
  },
})
```

Bundle definitions support `name`, `displayName`, `source`, `priority`, `compatibility`, `dependencies`, `loadTrigger`, `description`, `format`, `compression`, `encryption`, `assetTargets`, and `assetTarget`.

The CLI uses `QuackBundler.bundleWorkspace(bundleName?)` for both `--all` and `--bundle`. Resolve the workspace once per build, apply project targets once, and initialize its output index before writing any selected bundle. Scope the version manager to each build so a later standalone bundle keeps its index and logs in its own output directory. Exercise a first single-bundle call and reuse with another workspace or a standalone output in `test/bundler.test.ts`. Verify the generated Vue game with `pnpm run verify:create-qua-game --browser`.

Inline `workspace` configs and config files both feed the workspace builder. The archive manifest's `name` is the canonical bundle name; `displayName` belongs to `workspaceBundle` metadata. Explicit `zip`/`qpk` formats must survive normalization, and a QPK without compression settings defaults to `none`, never `deflate`. Runtime `loadWorkspaceBundles(index, names?, options)` consumes `workspace-index.json`, loads dependencies before selected packs, and defaults to `immediate` packs. Revalidate that index and retain each artifact's version/build/archive hash.

## Qua Project Manifest

Qua projects may define one shared project manifest in `qua.project.yaml`, `qua.project.yml`, or `qua.project.json`. If more than one exists and no explicit path is provided, validation must fail instead of merging split truth.

Use `@quajs/quack/project` for manifest work:

```ts
import {
  loadQuaProjectConfig,
  normalizeQuaProjectConfig,
  validateQuaProjectConfig,
} from '@quajs/quack/project'
```

The manifest owns project identity (`name`, `bundleId`, `version`), home metadata, icons, Web/Cocos/native targets, Web device support, PWA settings, Cocos sync/build options, and native packaging intent. `version` falls back to `package.json`, Web defaults to enabled with desktop/pad/phone enabled, PWA defaults to disabled, and Cocos/native are enabled only when their target blocks exist and are not disabled.

`createQuaProjectNativeArtifactPlans` expands normalized native project metadata into concrete `platform` × `profile` artifact plans with `artifactDir` isolated as `outputDir/profile/version-buildNumber/platform`. Native packagers should consume these plans before writing debug/release outputs or target-bundle manifests. After a Web, Cocos, or native post-bundle dependency graph is known, use `emitQuaTargetBundleManifest` with the active `expectedTarget` to validate before writing `target-bundle-manifest.json`. Post-bundle dependency references must be normalized from bundle paths, `node_modules`, pnpm `.pnpm` store paths, and query/hash-suffixed specifiers before target-core checks. Native packagers can use `emitQuaProjectNativeTargetBundleManifest` as a thin helper that creates the native manifest from the native artifact plan and then delegates to the shared emitter.

Native target manifests created through `createQuaProjectNativeTargetBundleManifest` automatically append a `projectGraphs` post-bundle graph named `native.<profile>.<platform>.post-bundle`, built from the provided dependencies, renderer entries, and Runtime QPK executable/renderer references. Callers may pass additional `projectGraphs` for project templates, startup shells, debug/release shells, smoke runners, installers, updaters, or dev servers, but those non-`post-bundle` graphs must stay platform-neutral and must not declare any target core adapter, including native active core.

Quack workspace loading automatically merges manifest-derived `assetTargets` into each workspace bundle unless `projectConfig: false` is set. CLI helpers are:

```bash
quack project validate
quack project doctor
quack project sync --target web|cocos|all
quack project build --target cocos --all
```

`quack project doctor` loads the manifest and reports Web device support, favicon/PWA icon readiness, PWA service worker caveats, Cocos platform configuration, Cocos project directory presence, icon sources, hybrid asset output hints, and native platform/profile/icon/output metadata. Treat `error` results as blockers and `warning` results as things to resolve or explicitly accept before packaging.

`quack project sync --target cocos` writes importable Creator build config JSON under `<projectDir>/qua-build/<platform>.build.json` and copies configured Cocos icon assets into `<projectDir>/assets/qua-app-icons/`. Use Creator command-line `configPath` with these files. Standalone Creator builds also supply Web icons via `build-templates/web-desktop` and macOS icons via `native/engine/common/localCfg.cmake`. Creating `native/engine/mac` before Creator copies its template breaks native builds. Keep icon generation out of embedded host settings.

`quack project build --target cocos --all` also compiles the configured business entry, QuaScript and shared QUI into Creator-compatible ESM, emits the actual retained-module graph and target manifest, then creates a portable Canvas/Camera scene and startup component. Creator supplies `cc`; runtime imports must not resolve to repository source, Node or Web target cores. All configured bundles are required; partial `--bundle` generation is rejected. Build a platform afterward with Creator's generated configPath, not Quack's `--platform`. Native media domains include imported images, audio and fonts; hybrid output never redirects JSON or other structured bytes to the native importer. PNG optimization can be disabled for lossless RGBA. Generate in a temporary sibling directory and replace only after validation; a failed build preserves the last workspace.

The Vite plugin exposes `virtual:qua-project`, injects Web home meta, emits the explicit favicon in either mode, and emits `manifest.webmanifest`, PWA icons, and generated service worker assets when PWA is enabled.

## Runtime QPK Packages

Runtime packages must declare a `runtimePackage` manifest and use `format: 'qpk'`:

```ts
export default defineConfig({
  source: './runtime/chapter-2',
  output: './dist/runtime.chapter-2.qpk',
  format: 'qpk',
  compatibility: { minGameVersion: '0.1.0' },
  runtimePackage: {
    id: 'runtime.chapter-2',
    version: '1.0.0',
    compatibility: { minGameVersion: '0.1.0' },
    dependencies: ['base'],
    scripts: [
      { id: 'chapter-2.opening', version: '1.0.0', assetName: 'scripts/opening.js' },
    ],
    scenes: [
      { id: 'chapter-2.scene', assetName: 'scripts/scene.js', exportName: 'createScene' },
    ],
    plugins: [
      { id: 'chapter-2.engine-plugin', kind: 'engine', assetName: 'plugins/engine.js' },
    ],
    storyGraphDeltas: [
      { id: 'chapter-2-graph', graphId: 'main', operation: 'upsert', nodes: [], edges: [] },
    ],
    storeMigrations: [
      { id: 'chapter-2-store', assetName: 'migrations/chapter-2.js' },
    ],
  },
})
```

Runtime package fields:

- `id`, `version`, optional `sequence`, `priority`, `compatibility`, `dependencies`.
- `localePack`: locale pack target metadata.
- `scripts`: script modules with `id`, `assetName`, optional `version`, `exportName`, `dependsOnBundles`, `variants`, `metadata`.
  - `.qs` scripts are keyed by their path below `scripts/`, without the locale: `scripts/ch1/intro.qs` becomes `ch1/intro.js` with the default ID `<package>.ch1.intro`. A bare file name works in `assetName` only while it is unambiguous. Two scripts with one default ID fail the build.
  - Step IDs start with the script's module ID and do not depend on the package version. Locale packs use the module IDs of the base package, so step IDs match. A localized script the base does not have fails the build.
  - Shared key helpers live in `src/assets/asset-keys.ts` and the Merkle root in `src/security/merkle.ts`. Do not reimplement them.
- `scenes`: runtime scene modules.
- `plugins`: engine/renderer/compiler plugin modules.
- `storyGraphDeltas`: graph delta records.
- `storeMigrations`: idempotent store/plugin migrations.
- `integrity` and `signature`: populated for trusted production packages.
- `metadata`: serializable package metadata.

Runtime rules:

- Production dynamic JS/plugin loading needs integrity/signature trust policy.
- Runtime store changes must be idempotent migrations, not arbitrary progress overwrites.
- Story points, projections, backlog, voice replay, saves, jumps, and graph deltas must preserve package provenance.
- Do not create loose single-asset dynamic update paths.

## QuaScript Integration

Use `quascript` when Quack should compile/read `.qs` story metadata:

```ts
export default defineConfig({
  source: './runtime/chapter-2',
  output: './dist/runtime.chapter-2.qpk',
  format: 'qpk',
  quascript: {
    projectRoot: process.cwd(),
    autoCollectDecorators: true,
    decoratorMappings: {},
  },
})
```

`autoCollectDecorators` and `decoratorMappings` must match QuaScript tooling semantics so CLI, Vite, language server, and Quack agree.

## Asset Targets

Use `assetTargets` to build platform or format variants:

```ts
export default defineConfig({
  source: './assets',
  output: './dist',
  format: 'qpk',
  assetTargets: [
    {
      name: 'web-modern',
      platform: 'web',
      suffix: 'web',
      browserCondition: 'image/webp',
      pipeline: {
        images: { format: 'webp', quality: 84, rewriteExtension: true },
        audio: { format: 'aac', bitrate: '160k', rewriteExtension: true },
        video: { format: 'webm', crf: 28, rewriteExtension: true },
      },
    },
    {
      name: 'cocos-mobile',
      platform: 'cocos',
      suffix: 'cocos',
      cocos: {
        mobile: true,
        buildPlatforms: ['android', 'ios'],
        hybrid: {
          enabled: true,
          resourceRoot: 'assets',
          assetBundle: 'remote',
          domains: { images: 'cocos-bundle', characters: 'cocos-bundle', audio: 'qpk', video: 'qpk', fonts: 'qpk' },
        },
      },
    },
  ],
})
```

Target fields include `name`, `platform`, `displayName`, `suffix`, `description`, `browserCondition`, `staticOnly`, `cocos`, `optional`, `pipeline`, `compression`, `compatibility`, and `encryption`.

Pipeline domains:

- `images` / `characters`: `source`, `png`, `jpeg`, `webp`, `avif`, `jxl`.
- `audio`: `source`, `mp3`, `ogg`, `opus`, `aac`, `m4a`, `flac`, `wav`, `qaa` (cleanroom QuaAudio: enabled by default for QPK bundles in spectral `lossless` mode with blank/silence elision, sharded cross-track `.qaab` solid banks, and standalone seekable `.qaa` streams for long `>= 15s` tracks; opt out via `solidAudio: false` or selecting another `pipeline.audio.format`; supports `mode: 'lossy'` VBR with `targetRatio` or `quality`, plus cleanroom Kaiser-windowed sinc resampling via `sampleRate` and remixing via `channels`).
- `video`: `source`, `mp4`, `webm`, `mov`, `mkv`, `ogv`, `qlx` (cleanroom QuaLix v9: enabled by default for QPK bundles in `vbr` mode with `profile: 'fast'`, preserving logical asset paths and passing through muxed A/V containers unless `stripAudio: true`; opt out via `qualixVideo: false` or selecting another `pipeline.video.format`).
- `fonts`: `source`, `woff2`, `woff`, `ttf`, `otf`.

## Plugins

Quack plugins extend asset collection, processing, and post-bundle steps:

```ts
import { QuackPlugin } from '@quajs/quack'

class MyPlugin extends QuackPlugin {
  name = 'my-plugin'
  version = '1.0.0'

  async processAsset(context) {
    context.metadata.processedBy = this.name
  }
}
```

Hooks:

- `initialize(config)`
- `collectAssets({ source, assets })`
- `processAsset({ asset, buffer, metadata })`
- `postBundle(bundlePath, manifest)`
- `cleanup()`

Built-in exports include `AssetPipelinePlugin`, `ImageOptimizationPlugin`, and `BundleAnalyzerPlugin`.

## CLI

Common commands:

```bash
quack bundle ./assets --output ./dist/game.qpk --format qpk
quack bundle ./runtime/chapter-2 --config ./quack.runtime.config.js -o ./dist/runtime.chapter-2.qpk -f qpk --sign-key ./keys/runtime-private.pem --sign-key-id release-2026-01
quack sign ./dist/runtime.chapter-2.qpk --key ./keys/runtime-private.pem --key-id release-2026-01
quack verify ./dist/runtime.chapter-2.qpk --public-key ./keys/runtime-public.pem --require-signature --key-id release-2026-01
quack audio process
quack workspace:bundle --all
quack workspace:bundle --bundle core
quack patch --from 1 --to 2
quack list ./dist/game.qpk
quack extract ./dist/game.qpk ./extracted
```

Verify examples against the actual CLI: `-c` selects a config, compression algorithm/ignore/encryption enablement are config fields, and signed bundles require `runtimePackage` metadata. `QuackBundler.bundle()` returns `BundleStats` directly, without `manifest` or nested `stats`. Vue template `assets:build` must use `quack workspace:bundle --all`.

`quack patch` and `PatchGenerator` need the `.quack-logs` entries of both versions and the published target bundle, because compiled, optimized and packed bytes come from that bundle. Patches keep locales, media metadata and asset types. Test a patch by applying it with `QuaAssets.applyPatch()` and comparing the result with a direct load of the target version (`packages/build/quack/test/patch-application.test.ts`).

### Optional Demo soundtrack

Use the existing asset-directory discovery and the Demo's pre-compiler Vite plugin together. Run `optionalDemoAudio()` before QuaScript on every target. It emits only playable local keys. Keep `solidAudio: false` in both Web and workspace bundling for the pre-encoded private library, and keep the locale-neutral `voice/japanese` path. A directory named `ja` would be interpreted as a locale variant. Verify a clean checkout, one missing branch and a full import by matching QPK keys to script references. Keep required assets strict and private media out of Git.

## Review Checklist

- Keep the native LZMA codec lazy in both QPK writer and reader. Electron starts cancellable workers to inspect project configuration; those workers should reach the codec only when they actually compress or decompress a bundle.
- QPK manifests use the `.lzma` format (`aloneEncoder`). `lzma.compress()` writes `.xz`, which browsers cannot decode.
- Take native libraries from the path cargo reports (`buildHostLibrary`), never from an assumed target directory. Cargo configuration can redirect it and leave an outdated library behind.
- Is this single-bundle, workspace, or runtime QPK mode?
- Does runtime-generated content ship as a Quack-built QPK Runtime Package?
- Are runtime scripts, scenes, plugins, graph deltas, migrations, dependencies, compatibility, integrity, and signature declared where needed?
- Do `quascript` options match compiler/editor decorator resolution?
- Are asset target pipelines explicit about formats and extension rewriting?
- Are Cocos hybrid/static assets described through target metadata instead of renderer-side loose caches?
- Are encryption and signing separate and appropriate for the environment?
- If a Quack config option, runtime manifest field, or bundler behavior changed, was this skill updated in the same change?


## Vite static bundle output

The demo excludes the loading illustration from its main Web pack. Its Vite plugin uses Quack to emit a second static archive and adds `loading: { bundleFile, bundleIdentity }` to the same deployment manifest. Verify both identities and a single copy of the image. During development only, Vite supplies the same VFS URL to the static first paint and the loading surface before the module graph is ready. Check for one dev image request and no VFS requests in production. Native production lists the image in `startupAssets`. The demo development runner builds only the selected Native asset target under `dist/native/dev/assets`.

The Vite integration captures the finished Quack artifact through `postBundle` and emits its bytes through Vite, so `emptyOutDir` cannot remove the only bundle. Production `asset-manifest.json.bundleFile` names the emitted versioned QPK/ZIP at the output root. Clients should resolve that name relative to their deployment base and use `createWebAssetRuntime`; `createViteDevAssetRuntime` requires the development server and is not a production loader. Verify the named file exists after a complete Vite build.

The same manifest includes `bundleIdentity: { name, version, buildNumber, hash, target? }`, where hash is SHA-256 of the final archive. Supply it as `loadBundle(file, { expected: bundleIdentity })` (or a Web runtime `{ filename, expected }` initial entry) for complete-cache reuse before downloading. Read `../quajs-plugin-asset-loading/SKILL.md` for loading scene integration and cache validation.

## Production project distribution

Generated Cocos/Godot READMEs must state the implementation SDK/API baseline separately from a configured SDK version or loader minimum. Creator currently uses the 3.8.8 profile; Godot uses the 4.7 API with godot-rust 0.5.5 and rquickjs 0.15.0 or the pinned Hermes. `targets.godot.build.jsEngine` and `targets.unity.build.jsEngine` accept `hermes` (default) or `quickjs`; a missing Hermes SDK must fail before any slow step. Unity has an initial 6.3 LTS target, default Editor 6000.3.28f1. Emit UPM/native/program/QPK through unity-core-resolver, separating C ABI evidence from pending Editor/Player validation. Do not promise future SDK versions. Point users to exact SDK/platform regression and independent embedding validation; generated outputs must never replace host authoring projects. See `docs/content/docs/platforms/compatibility.md` and `guides/embedding.md`.

`quack project build --target web|native` runs production Vite and validates the retained module graph through the active target resolver. Native production bundles the app into one file, compiles it with `hermesc` and embeds the bytecode in `quajs_native_app`, whose `cargoFeatures` must include `native-window` and `hermes-aot`. Unknown settings under `targets.native.distribution` or its `macos.signing` are errors. `distribution.downloadOrigins` lists the HTTPS servers for runtime packages, is pinned in `native-app.json`, and is the only thing that adds the Android `INTERNET` permission and the Mac App Store network entitlement. Stage the pinned Hermes SDK first, including the host target for mobile releases, with `python3 packages/native/sdk/prepare-hermes-aot.py .local/hermes-aot` (or `QUA_HERMES_AOT_SDK_DIR`). Desktop distribution builds on the selected OS with staged QPKs, pinned startup metadata, a Cargo release executable and project icon. macOS emits a signed `.app` with optional notarization. Windows and Linux emit a relocatable `Game/` directory with sibling executable and resources. Use `buildQuaProjectProduction` from `@quajs/quack/project`; see `packages/build/quack/docs/production-build.md` and `docs/design/native-aot-runtime.md`. `QuackBundler.bundle(manifestName, { allowEmpty })` optionally preserves a workspace bundle's identity when staging individual outputs. Never overwrite an existing release/version directory, silently downgrade requested signing/notarization, inject inactive target cores or bundle dev transport into a production app.

## Creator opaque QPK import

Generated Creator QPK resources use `.binary` with the generic `*` importer. `.bin` is reserved for CCON and causes builder deserialization failures; `.bytes` falls through to text download in Creator. Load opaque resources as `cc.Asset`, then read its ArrayBuffer/typed-array native asset: `cc.BufferAsset` filters out generic imported resources. Emit Creator 3.8.8 engine profile version `1.0.12`, explicit enabled and disabled module cache entries, and the custom pipeline; sparse profiles silently enable Creator default modules. Verify imports and runtime startup after clean library/temp regeneration, independently of CLI exit 36.

On native JSB, generic assets may expose only `nativeUrl`; the injected `native.fileUtils` reads the Creator-resolved packaged file. This path must be verified in the actual app and covered separately from Web typed-array fixtures.

The generated build config must also set `customPipeline: true`; Creator lets this flag override engine module selection. Matching the engine profile alone is insufficient. Keep the optional profiler module disabled in the demo workspace; Debug native inspection remains available.

Creator 3.8.8 builds select the custom pipeline even if a legacy profile/false flag was authored. Include its `3d` and `primitive` SDK dependencies, use the matching engine profile and rebuild the import cache after changing pipeline selection. QuaEngine target isolation applies to Qua target adapters, not removal of Creator SDK pipeline dependencies.

Creator exit 36 is necessary but insufficient: check the published main bundle contains every requested scene (`config.json` for Web, `cc.config.json` for macOS data). If import caches/metadata became generic `*`, restore generated assets and `.meta` as well as clearing the owned workspace library/temp; clearing library alone preserves corrupted importer selections. Never delete authoring-project caches indiscriminately.

Generated workspaces carry `qua-import-meta.json`, containing the authored stable importer metadata including audio/video clips. The demo builder restores this metadata and clears only the regeneratable workspace library/temp before each build. Published Web/macOS data must include requested startup scenes before make or delivery. Keep both target artifacts across these clean imports; never treat a generic scene importer as acceptable.
For the local Creator 3.8.8 CLI cold-import failure, scene presence is the gate after exit 36. The demo builder may restore authored metadata, start a dedicated full Editor process until every generated resource is imported with its expected type, close that process, and retry CLI once with the imported library intact. It must stop if import times out, that process remains alive, or the retry still omits a requested scene. Preserve both failed CLI and import logs; this is a recovery for an observed SDK failure, not proof of its underlying cause.

Concrete macOS video decoding is a static host product from the public `@quajs/cocos-host/creator-native-products` dist entry, copied to workspace-relative native/engine/common/Classes and compiled with AVFoundation/CoreVideo/CoreMedia. The generator must require the emitted manifest to select cocos-host; no other target bootstrap is added. Use the SDK existing .mm compiler rules, rather than enabling OBJCXX with its bundled CMake. Enable the SDK video module for supported Creator Web, and import video through the hybrid domain. Independent real macOS compilation and moving GPU frames are required evidence.

The generated Web shell must enable `ENABLE_TRANSPARENT_CANVAS` through engine settings before graphics initialization and isolate the game container's CSS stacking context so SDK VideoPlayer below Canvas is visible. Otherwise its negative z-index can put it behind the page background. Decoder clocks alone miss a black screen; require decoded color-bar pixels in real browser captures. Keep UI above video and preserve black bars through the host stage projection.


Creator 3.8.8 CLI 构建使用每次独立的临时工作区导入副本，避免跨平台／重复使用导入数据库时将资源识别成普通文件。demo 构建脚本保留原始生成文件，验证启动场景（原生还要求 make 产出应用）后原子发布 build/<platform>；失败保留上一份可用输出。临时副本和构建锁自动清理。生成 package.json 使用稳定项目 UUID。脚本调用仍为 configPath，SDK 成功码为 36；该退出码本身不构成验收。独立 CLI 手动复现时请为每个平台复制一份原始工作区；Creator 图形编辑器可直接打开生成目录。

## Embedded module delivery

Embedded delivery: project build --embedded --target web|godot|cocos|unity|native --all [--output path] [--result-file path]. `project/embedded.ts` atomically stages a complete module with module.json hashes/entrypoints and no application shell. Web requires build.embeddedEntry/embeddedOrigins (optional embeddedViteConfig), linked business CSS and a generated parent client.js. Scene targets gate startup on the native open request. Keep target manifests/retained graph and QPK identities; validate consumers plus actual parent fixtures, with separate Native library acceptance below.

Native `--embedded` exports a host-driven macOS C ABI SDK from targets.native.build.embeddedEntry, embeddedViteConfig and cargoManifest. It is independent of production .app packaging and keeps normal module icon metadata without changing the parent icon. Use native-core-resolver, public dist inputs, emitted manifest selection, uncompressed verified static QPKs, atomically owned output and module inventory. Ship lib/include/qua-native.cmake/native-sdk.md/examples, no parent startup shell. The module is Hermes bytecode (`runtime.hbc`), so the export needs the Hermes SDK and links `c++`. Native consumer tests cover standalone dynamic and static C consumers, results and storage; QUA_NATIVE_VISUAL_SMOKE=1 separately exercises Cocoa/Metal. Unsupported host OS fails explicitly; deployment minimum is not runtime qualification.

Vite 8.3/Rolldown emits source-path comments in simple debug mode; disable experimental.attachDebugInfo in active-target bundlers, preserving legal comments. Do not depend on stripping obsolete //#region markers for portability. sharp 0.35 factories use the module default export type.

### Native texture encoding

`targets.native.distribution.desktopTextures` applies the same encoder options specifically to desktop release artifact plans. `assetTarget.nativeTextures` opts native QPKs into GPU-ready variants. Standalone targets select `astc` or `bc7`. Project targets can select `auto`, resolved from the artifact platform. `paths` selects source-relative files/directories and `ktx` selects the KTX-Software executable on the builder. Keep fallback images and generate private data entries before hashing and signing. See `packages/build/quack/docs/production-build.md` for defaults and package-size implications.

For native production, `targets.native.build.startupAssets` lists exact assets/ member paths. An empty array builds an app-script-only startup QPK. Omit it to use the regular eager bundle path. Keep all content in versioned QPKs. Check both modes using the relocatable desktop production fixture.

### Effects on raw sound files

`quack audio process` (`src/audio/`) renders `audio.effects.yaml` into asset files before bundling, so the dev VFS and all five targets play the same bytes. `@quajs/audio-effects` owns steps, limits, presets and the processor that renders them, which live effects use as well; ffmpeg only decodes, encodes and runs the `pitch` and `ffmpeg` steps. `pcm.ts` moves samples, `loudness.ts` the BS.1770 level match, `process.ts` the configuration, state file and encoding, and `processor.ts` the steps that developers write themselves: `custom` (a module that exports a function, see `defineAudioProcessor`) and `command` (any program from WAV to WAV). Everything such a step reads must reach its fingerprint or `track`, or a change leaves stale results. Keep built-in presets generic; an effect of one game belongs in its own `audio.effects.yaml`. Raw recordings stay outside the asset folder and are only read. Never replace an asset without a matching entry in `audio.effects.state.json` unless `--force` is given. Raise `RENDER_VERSION` when the same input would sound different. `createAudioEffectsSchema()` of `@quajs/audio-effects` reads the same limits as the checks. Give a new step its limits in that package; the schema and the editor follow. Both commands write JSON for tools with `--result-file`. Validate with `test/audio-effects.test.ts` and `test/audio-effects-reference.test.ts` (rendering cases need ffmpeg) and let someone listen.

### Voice authoring assets

Exclude QuaTTS .qvoice directories and .qvoice.json cards from asset discovery, dev VFS records, reads and hot updates. Keep published audio available. The Vite assetBundling options forward Quack ignore patterns and solidAudio to production bundling. Use solidAudio: false to keep pre-encoded MP3 speech and WAV loops. Keep demo audio, authoring data and built QPKs out of Git. Verify the full audio inventory in the finished QPK and test cache reuse. The Web IndexedDB adapter protects active bundle members above its soft budget.
