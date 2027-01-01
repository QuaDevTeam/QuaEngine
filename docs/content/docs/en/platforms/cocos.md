---
title: "Cocos and Creator workspaces"
description: "Generate standalone Cocos Creator 3.8.8 workspaces from the demo, build Web and macOS targets, and embed shared stories."
order: 2
---

## Embedding in an existing Creator project

The generator currently declares support for **Creator 3.8.8** only and writes `qua-host-compatibility.json` alongside its output. Upgrading Creator requires re-validating engine profiles, asset importers, native media artifacts, and real SDK behavior—do not just bump the version number in configuration.

When integrating generated assets and runtime files into a parent project, keep your own scenes, Canvas, and Camera. Mount the generated runtime entry point under a parent node with explicit width and height, and supply input and layout subscriptions from the host project:

```ts
const session = await start(regionNode, {
  embedded: true,
  storageNamespace: 'my-game/account-42',
  input: { onInput: listener => parentInput.subscribe(listener) },
  layout: {
    getContainerSize: () => ({ width: 640, height: 360 }),
    onLayoutChange: listener => parentLayout.subscribe(listener),
  },
  onClose: () => returnToHost(),
})
// When navigating away:
await session.destroy()
```

Embedded mode requires both input and parent container size bridges. Input coordinates use the container's top-left corner as the origin with positive Y pointing downward (before dividing by logical stage scale). The parent project owns focus routing, gamepad ownership, and window blur handling. Exiting the story destroys the renderer, app instance, and resources before calling `onClose`, without calling `cc.game.end()`, so the parent node and host game continue running. `session.engine` exposes logic-layer APIs; host interactions must still flow through the engine and pipeline rather than mutating renderer state directly.

In Cocos, the story and parent project share the same JS realm. Integrate one active story engine per realm, destroy it completely, and recreate it serially rather than mounting multiple nodes to bypass the singleton constraint. Treat the generated directory as replaceable build output and never point it at your authored project directory. Media playback and native extensions inside a parent project still need to be tested directly on the target SDK.

Running `pnpm --dir demo test:cocos:embedding` locally builds a real Creator 3.8.8 Web bundle and verifies sub-container rendering, parent app survival after exit, preservation of authored nodes, serial recreation, and input listener cleanup. Reports and screenshots are written to `demo/.generated/cocos-embedding-smoke`. This smoke test does not cover native embedding, mobile devices, or OS-level input automation.

## Starting from the demo

The current verified baseline is local **Creator 3.8.8 (`web-desktop` and macOS)**. Install Creator before running these commands; macOS native builds also require Xcode and its command-line tools. Repository builds require Node 22.x (≥22.22.2) and pnpm 12.30.1, and browser QA scripts use local Google Chrome. Mobile devices, other Creator versions, and store submission workflows are outside the current baseline.

From the repository root, install dependencies, build the public packages required by the demo, and generate the Creator workspace:

```bash
pnpm install --frozen-lockfile
pnpm exec turbo run build --filter=demo^...
# Required for three-target parity checks: production Web build with QA hooks
VITE_QUA_PARITY=1 pnpm --filter demo build
pnpm --filter demo build:cocos
```

The workspace is generated at `demo/dist/cocos/workspace`. Import that directory in Cocos Dashboard, open `assets/main.scene`, wait for asset import to finish, and press Play. It runs the same demo story and shared TSX/QSS UI.

The demo Vite config sets `emptyOutDir: false` so rebuilding Web preserves `dist/cocos` and `dist/native`. Whenever you change story scripts or assets, rebuild every target participating in parity checks and confirm that build identities match in the report.

The generated workspace contains compiled ESM, scenes, the bootstrap component, QPK bundles, Creator media assets, stable `.meta` files, icons, and platform build configs. You can copy it outside the repository and open it standalone without installing QuaEngine npm packages or running a dev server. When game content changes, regenerate from your source project instead of editing code inside the generated workspace.

## Project configuration

Below is the Cocos configuration used by the demo, which you can merge into your own `qua.project.yaml`. Make sure the referenced entry file, Vite config, and asset workspace exist:

```yaml
targets:
  cocos:
    enabled: true
    creatorVersion: 3.8.8
    projectDir: dist/cocos/workspace
    layout: landscape
    platforms: [web-desktop, mac]
    build:
      entry: src/targets/cocos/main.ts
      viteConfig: vite.cocos.config.ts
      macOSDeploymentTarget: '12.0'
    assetTarget:
      name: cocos-demo
      platform: cocos
      staticOnly: true
      pipeline:
        images: { format: png, rewriteExtension: false, optimize: false }
        characters: { format: png, rewriteExtension: false, optimize: false }
      cocos:
        staticOnly: true
        hybrid:
          enabled: true
          resourceRoot: assets
          assetBundle: resources
          domains:
            images: cocos-bundle
            characters: cocos-bundle
            audio: cocos-bundle
            video: cocos-bundle
            fonts: cocos-bundle
    buildOptions:
      debug: true
```

Run `pnpm exec quack project build --target cocos --all` inside your QuaEngine project directory to generate the workspace. `project sync --target cocos` only syncs platform configs and icons without generating a full workspace. Cocos workspaces require bundling all assets (`--bundle` partial builds are not supported), and subsequent Creator platform builds do not use Quack's `--platform` flag.

The generator stages and validates everything in a temporary directory before replacing the previous output: failures preserve the last working workspace, and the generator refuses to overwrite an authored Creator project. Because regenerating replaces the entire output directory (including prior platform builds), pass `--no-generate` when building multiple Creator platforms from the same generated workspace.

## Building Creator release artifacts

From the repository root:

```bash
node demo/scripts/cocos-build.mjs web-desktop --no-generate
node demo/scripts/cocos-build.mjs mac --no-generate
open demo/dist/cocos/workspace/build/mac/proj/Debug/CocosGame.app
```

Running `pnpm --filter demo build:cocos:mac` regenerates the workspace first and then builds the macOS app. Set `COCOS_CREATOR` to override the Creator executable path, and `QUA_COCOS_WORKSPACE` to point at a workspace copied outside the repository. The macOS native audio and video extensions compile statically with the workspace without modifying your installed Creator SDK.

The build script copies the workspace into a fresh temporary import copy per platform so Creator 3.8.8 does not corrupt asset types by reusing an import database across targets. Successful outputs publish to `build/<platform>`, while failures preserve the previous good artifact. Build logs default to `demo/dist/cocos/review/logs` and can be redirected with `QUA_COCOS_BUILD_LOGS`.

To manually build a workspace copied outside the repository, prepare a clean copy of the workspace for each platform and run inside that copy:

```bash
export COCOS_CREATOR=/Applications/Cocos/Creator/3.8.8/CocosCreator.app/Contents/MacOS/CocosCreator
"$COCOS_CREATOR" --project "$PWD" --build "configPath=$PWD/qua-build/web-desktop.build.json;stage=build"
# Build macOS from a separate clean copy
"$COCOS_CREATOR" --project "$PWD" --build "configPath=$PWD/qua-build/mac.build.json;stage=build"
"$COCOS_CREATOR" --project "$PWD" --build "configPath=$PWD/qua-build/mac.build.json;stage=make"
```

Creator CLI exits with code **36** on success, so automation scripts must handle that explicitly. For macOS, finish `stage=make` and launch the `.app` bundle to verify startup. See the [Creator command-line publish documentation](https://docs.cocos.com/creator/3.8/manual/en/editor/publish/publish-in-command-line.html) for full details on `configPath`, stages, and exit codes. Exit code 36 only means the CLI finished—always test the launch scene before shipping.

## Entry contract and target isolation

`build.entry` must export an async `bootstrap(services)` function. The generator's `cocos-core-resolver` injects host and platform services and wires the returned values into Cocos projection. Your entry module only needs target-neutral engine initialization, story flow, and UI session setup—never declare target cores inside ordinary plugins or app code.

| Contract section | Fields consumed by the generator |
| --- | --- |
| Injected services | `host`, `assets`, `adapter`, `store`, `project`, `runtimeModuleLoader`, `trustPolicy`, `review` |
| Return values | `engine`, `features`, `surfaceKeys`, `surfaceKeyPrefixes`, `characterBoxSize`, `renderDialogue`, `renderChoices`, `getDiagnostics`, `destroy`; optionally `mediaReview` when debug media checks are enabled |

The generated project draws `UiSurfacePlugin` surfaces and Runtime QPK surfaces for you. Return `surfaceKeys` only when your game draws its own UI with QuaUI: it lists the other overlay keys to draw and turns off the built-in UI panels. `surfaceKeyPrefixes` defaults to `['surface/']`.

See the [demo Cocos entry](https://github.com/QuaDevTeam/QuaEngine/blob/main/demo/src/targets/cocos/main.ts) and [Cocos Vite config](https://github.com/QuaDevTeam/QuaEngine/blob/main/demo/vite.cocos.config.ts) for complete examples (packages are on the `0.x` line, with QuaEngine packages at `0.4.0` on npm, QuaUI at `0.3.0`, and QuaAudio and QuaLix at `0.2.0`).

During bundling, QuaEngine dependencies are imported from their public `dist` entry points while `cc` stays external for Creator to supply. The bundler records the final retained module graph and emits `target-bundle-manifest.json`, verifying that no Web, Godot, or Native cores, DOM APIs, Node APIs, or dev-server dependencies leaked into the output.

`@quajs/renderer-cocos/qui` projects the shared UI tree and feature surfaces onto Creator nodes—title screen, HUD, menus, chapter select, save/load, settings, and backlog all reuse the demo UI definitions. Player intents still flow through `@quajs/pipeline`, authoritative state stays in the engine, store, and plugins, and nodes, playback handles, hover state, and scroll positions remain transient renderer state. Coordinates are positioned on the `1920 × 1080` logical stage before mapping to screen pixels, and clicks on letterbox bars do not advance dialogue.

QSS `filter` applies to a UI node together with its children. The host always blurs last, so a color filter written after `blur()` can differ slightly from CSS where it clips bright or dark colors. Video played through Creator's SDK `VideoPlayer` (Web builds) is a DOM element below the canvas, so the host gives it the same filters, blur and opacity as CSS. Other content in a blurred node that holds such a video is not blurred. This has been checked in a Creator 3.8.8 Web build, not yet in the macOS app.

### Custom content (`<Embed>`), Live2D, and Spine

- **`<Embed>` host bindings and runtime switching**: `@quajs/cocos-host` (`createCocosCreatorRuntimeHost` / `createCocosCreatorHost` / `__QUA_COCOS__.host`) provides `registerEmbed(key, target)`, `unregisterEmbed(key)`, and `emitEmbedEvent(mountId, event, payload)`. Paired with `@quajs/renderer-cocos/plugins/embed` (`createEmbedCocosRendererPlugin`) and QUI `<Embed />`, you can mount arbitrary `cc.Node` instances or factory callbacks inside pages, stage `embedLayers`, or `character.metadata.embed`. Changing bindings remounts in place, and interactive events return to engine logic via `RenderToLogicEvents.EMBED_EVENT` (`embed/event`).
- **Dynamic 2D and QPK byte bridges**: `@quajs/renderer-cocos/plugins/live2d` and `@quajs/renderer-cocos/plugins/spine` load model bytes and textures from QPK with asset and package provenance checks. `@quajs/cocos-host` integrates Spine through `cc.sp?.Skeleton` by default and accepts custom `live2d` / `spine` host extensions (`CocosLive2DHost` / `CocosSpineHost`) to plug in Cubism SDK or custom runtimes. Run `pnpm --dir demo test:cocos:dynamic2d` from the repository root to build and test this pipeline with real Creator 3.8.8.

## Assets and persistence

Hybrid builds import images, sprites, audio, video, and fonts into Creator's asset system while keeping structured data and asset maps inside the QPK. Images stay lossless PNG. Logical asset names, bundle identity, and `contentPackageId` provenance stay intact throughout loading, with no hardcoded paths back to the source repository.

QPK files use the **`.binary` extension with the generic `cc.Asset` importer**. Do not rename them to `.bin` (reserved for Creator CCON) or narrow the type to `cc.BufferAsset` (which does not match the generic asset type used here). Under native JSB, assets may only expose `nativeUrl`, in which case the injected `fileUtils` reads the packaged file.

Native app saves and settings write into an app-scoped namespace under Creator's writable path; Web preview uses a dedicated IndexedDB byte store (browser origin and QA profile affect the isolation key). `@quajs/store-cocos` backs up only files touched by the active transaction for error rollback and does not promise cross-file crash or power-loss atomicity.

Generated Creator workspaces enforce a `staticOnly` trust policy and do not expose a runtime dynamic module loader. Asset projections retain QPK provenance metadata, but arbitrary runtime JS or renderer plugin imports are not supported.

## Verification and troubleshooting

| Symptom | What to check |
| --- | --- |
| CLI exits 36, but launch fails or misses the startup scene | Confirm the startup scene is inside the main bundle. Demo scripts restore stable `.meta` files automatically; if needed, open the regenerable import copy briefly in full Creator to finish import, close it, and retry. |
| Web and macOS builds interfere with each other | Generate the workspace once, then build platforms sequentially using separate import copies. A lock beside the workspace blocks concurrent runs; before clearing a stale lock, verify the process in `owner.json` has exited. |
| QA scripts cannot find `__QUA_COCOS__` | Confirm `buildOptions.debug` is `true` and launch the newly built app. Release builds do not register QA hooks. |
| Video playback clock advances, but the screen is black | Check actual pixels, transparent Canvas setup, container stacking order, codec support, and HTTP Range support on the local server; see [Cocos audio, video, and animation parity](/docs/en/platforms/cocos-media). |
| Saves or settings disappear after restarting | Verify `bundleId`, writable path, preview origin, and QA profile match across runs, and confirm you are not running with the in-memory fake host. |

After launching the freshly built macOS Debug app, run these checks from the repository root:

```bash
pnpm --filter demo test:cocos
pnpm --filter demo test:cocos:mac
# Quit any manually launched macOS app first so port 6086 is free
QUA_COCOS_NATIVE_APP=/absolute/path/CocosGame.app pnpm --filter demo test:cocos:lifecycle
# Reopen the fresh app for three-target parity checks
open demo/dist/cocos/workspace/build/mac/proj/Debug/CocosGame.app
pnpm --filter demo test:cocos:parity
pnpm --filter demo test:cocos:surfaces
```

The lifecycle script manages app launch, exit, and relaunch itself, so port 6086 must be free beforehand. The native debug endpoint defaults to `http://127.0.0.1:6086/json` and can be overridden with `QUA_COCOS_NATIVE_DEBUG_URL`. `test:cocos:parity` walks story branches by default (pass `--quick` to check the opening only). Surface parity binds Web on port 46181 and Creator on port 46182 with matching persistence profiles so chapter unlocks and save slots can be compared directly.

Reports are written to `demo/dist/cocos/review` with screenshots, projection snapshots, logs, layout deltas, and build identities. "Three-target" here means **production Web, Creator `web-desktop`, and Cocos macOS**—not the Rust/wgpu Native target. Native input bindings and GPU readback also do not substitute for OS-level mouse and keyboard automation.

Across all three targets, story text, choices, and asset identities must match, with key layout deltas within 2 logical units. Font antialiasing may vary by platform, while missing effects, broken line wrapping, or obscured elements are bugs. Because the current demo has empty gallery and achievement catalogs, those unlock flows are not yet covered by real-app runs.

Further reading: [Cocos audio, video, and animation parity](/docs/en/platforms/cocos-media), [Cocos renderer and shared QUI](/docs/en/reference/renderer-cocos), [Cocos Creator host and media](/docs/en/reference/cocos-host), [Cocos save persistence](/docs/en/reference/store-cocos), and [Cocos integration audit](/docs/en/design/cocos-integration-audit). Fake-host tests and GitHub CI check projection contracts and build output; real Creator windows, media playback, and save persistence still require local verification.
