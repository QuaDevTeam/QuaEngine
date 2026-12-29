# Native AOT compilation and runtime design

> Status: implemented. Hermes runs the game everywhere QuaEngine supplies the JavaScript engine.

`quack project build --target native` compiles the app's JavaScript ahead of time to Hermes bytecode (`.hbc`), embeds it in the executable and runs it without a JIT. "AOT" in names such as the `hermes-aot` Cargo feature and the `hermesAot` package option means exactly this. No JavaScript is compiled to machine code.

## One engine

| Where JavaScript runs | Engine |
| --- | --- |
| Native development window, packaged apps and embeddable library | Hermes |
| Signed runtime packages in packaged Native apps | Hermes |
| Godot and Unity | Hermes. `build.jsEngine: quickjs` opts out |
| Web, Cocos | The platform's own engine |
| Dry run of generated packages in `@quajs/generative` | QuickJS compiled to WebAssembly, as a sandbox |

Engines differ in ways a game can notice. QuickJS sorts `'a'` after `'B'` and formats dates its own way, so the same save or list could look different on two targets. Pinning one Hermes commit for all hosts removes that, and developers run what players run.

## Goals

- **Run where JIT is forbidden.** iOS, Mac App Store builds and consoles block writable-executable memory.
- **Use only public APIs on iOS.** Hermes ships inside the app, including its execution-time limit.
- **Ship no plain-text story source.** Bytecode can still be extracted and decompiled, so treat it as obfuscation, not protection.
- **Avoid system runtimes.** The engine does not change with the operating system, and Linux builds need no JavaScript library.

`.qs` files still compile to ordinary TypeScript/JavaScript modules.

## Why Hermes bytecode

Two alternatives were built, measured and removed: machine code from Static Hermes, and JavaScriptCore with its JIT.

**Machine code** compiled the bundle to C and linked it. It was no faster and harder to ship. Median time per step over a 400-step Demo playthrough on macOS arm64, including the JSON sent to the renderer:

| Engine | ms per step |
| --- | --- |
| JavaScriptCore with JIT | 5.2–5.4 |
| Hermes bytecode | 19.9–25.7 |
| Hermes machine code | 20.9–24.4 |
| JavaScriptCore without JIT | 26–29 |
| QuickJS | 89.5–96.3 |

**JavaScriptCore** won that benchmark, which runs only the JavaScript without pauses. In the packaged macOS Demo its JIT brought no gain and used about 165 MB more memory. It was also a second engine that players ran and developers did not. Launching and advancing 12 lines, four runs each on an M5 Max that was busy with other work:

| | Hermes bytecode | JavaScriptCore with JIT |
| --- | --- | --- |
| Launch to title screen | 0.7–0.9 s | 0.9 s (first launch 2.6 s) |
| Median click to new text | 47–48 ms | 49–52 ms |
| CPU time | 3.1–3.4 s | 3.5–3.6 s |
| Memory | 633–636 MB | 792–804 MB |

| | Bytecode | Machine code |
| --- | --- | --- |
| Demo output | 5.2 MB, same file for every target | 76 MB of C per target |
| Build tools | `hermesc` only | `shermes` plus a C compiler per target |
| Limits per process | none | 7 compiled units, then abort |
| Execution time limits | work | ignored by compiled code |

These numbers cover one machine and one game. Measure on target devices before relying on them.

## Build

1. Vite bundles the project's Native entry into one minified CommonJS file. The build fails on any import that is not bundled. The rendered modules are recorded for target isolation checks.
2. Quack wraps the file in a strict-mode function whose completion value is the module's exports, then runs `hermesc -O -emit-async-break-check`. Break checks are what make time limits work.
3. Cargo builds `quajs_native_app` with `--features hermes-aot`. `QUA_NATIVE_APP_BYTECODE` names the `.hbc` file, and `build.rs` embeds it with its SHA-256.

`hermesc` runs with a relative source path, so bytecode contains no local paths and identical input gives identical output. Release builds of the Rust code also replace the home, Cargo and source folders in panic messages with `/home`, `/cargo` and `/source`. The Demo takes about six seconds from source to bytecode. `pnpm dev:native` follows the same steps with a source map and rebuilds on save.

The code is in [`hermes-bytecode.ts`](../../packages/build/quack/src/production/hermes-bytecode.ts), [`vite.ts`](../../packages/build/quack/src/production/vite.ts) and [`build.ts`](../../packages/build/quack/src/production/build.ts).

### Toolchain

[`aot-hermes.json`](../../packages/native/crates/quajs_hermes/aot-hermes.json) pins the Hermes commit, source hash and bytecode version. Build the SDK once per machine, and again whenever the pin changes:

```sh
python3 packages/native/sdk/prepare-hermes-aot.py .local/hermes-aot --targets aarch64-apple-darwin aarch64-apple-ios
```

Mobile releases need the host slice too, because Quack runs a host build to read runtime metadata. Quack lists every missing slice before it compiles anything. Both Quack and `build.rs` verify SDK hashes. Set `QUA_HERMES_AOT_SDK_DIR` to use another location.

The SDK differs from a stock Hermes build:

- The heap limit raises an error instead of aborting (`HERMESVM_EXCEPTION_ON_OOM`).
- Text functions use Hermes's built-in Unicode tables (`HERMES_UNICODE_LITE`) on every target. The default backends call the operating system, so sorting, dates and case mapping would change with the system and its language.
- `drainMicrotasks(n)` stops after `n` promise jobs. Hermes ignores that limit, which Godot and Unity need to spread long job chains over several frames.

## Startup checks

`native-app.json` records the bytecode's hash as `appBytecodeSha256`, and the executable pins the hash of `native-app.json`. At startup [`packaged_app.rs`](../../packages/native/crates/quajs_native_app/src/packaged_app.rs) compares that hash with the embedded bytecode's. It also rejects a launch file with fields it does not know.

`nativeRuntime.jsEngineVersion` in `target-bundle-manifest.json` must match the host exactly. It has the form `hermes-static-<commit>;hermes-aot-c-api-<n>;hbc-<version>`, or `unsupported` for a host built without an engine. Bump the C API number whenever the shim or SDK build changes incompatibly.

## Runtime

The backend is [`src/hermes`](../../packages/native/crates/quajs_native_runtime/src/hermes): a Rust module, a C++ shim over JSI and a JavaScript prelude. JavaScript runs on one worker thread, which sleeps until the next timer or input.

- **Bytecode in place.** Hermes reads the embedded app directly from the executable, so the OS pages it in on demand.
- **Microtasks.** The shim drains microtasks before each host call returns.
- **Time limits.** `maxExecutionTimeMs` uses Hermes's public time-limit API. Hermes only checks for an expired limit in bytecode with break checks, so a limit that expires inside native code stays pending. The shim runs a small probe after each limited call to clear it. Otherwise it would interrupt the next call.
- **Heap limits.** The default limit is 1 GiB. Reaching it fails the call and retires the runtime. The process keeps running. Hermes does not see the size of buffers it receives from Rust, so `array_buffer` in [`qua_hermes.h`](../../packages/native/crates/quajs_hermes/include/qua_hermes.h) reports it. Otherwise dropped packages and images would stay in memory.
- **Pipeline listeners.** Listeners may await work that settles at once. A listener that suspends, for example on `waitFor`, fails with `unsupportedStepContextCommand`.
- **Missing built-ins.** This Hermes build has no `Intl`, `eval` or `Function` constructor. The prelude supplies UTF-8 `TextEncoder` and `TextDecoder`. `splitGraphemes` in `@quajs/render-core` falls back to a pattern so the typewriter never splits emoji or accents.

### Script bridge

When the engine runs outside the app, such as in tests, it calls package scripts through JSON requests. Their types are the `NativeJs*` names in `@quajs/native-contracts` and [`src/js`](../../packages/native/crates/quajs_native_runtime/src/js) in Rust.

- **Handles.** Modules, steps, continuations and listeners are opaque ids owned by a package. Unloading the package releases them.
- **Limits.** `maxModuleBytes` defaults to 4 MiB. `maxExecutionTimeMs` defaults to `0`, which means no limit, and accepts up to 60,000.
- **Modules.** Only bytecode runs. Quack bundles a module's imports into it, and a module cannot use top-level `await`.
- **Test host.** With `QUA_NATIVE_JS_BRIDGE=1`, an app built with `hermes-aot` reads these requests from standard input, one JSON object per line. It applies the usual package checks and cannot run loose files.

## Runtime QPKs

[Runtime QPKs](./dynamic-runtime-qpk.md) keep `nativeCode: false`. Quack compiles each declared module and the package modules it can reach into one `.hbc` file, declares it as `variants["hermes-hbc-<version>"]` and signs it with the package. The original `.js` stays for other targets. Hermes hosts reject modules without a matching variant.

This happens by default when the package or one of its plugins declares Native support, through `metadata.nativeRenderer` or `metadata.renderers.native`. `buildRuntimePackageBuffer`, `QuackBundler` and locale packs follow the same rule:

| `hermesAot` | Result |
| --- | --- |
| Not set | Bytecode for packages that target Native. A missing SDK fails the build |
| `true` or `{ sdkDir }` | Bytecode for any package |
| `false` | No bytecode. Quack warns if the package targets Native |

`QuackBundler` skips bytecode when it builds for another platform. A module gets its own `.hbc` for each language that translates it or anything it imports. Other languages use the default version. `buildRuntimePackageBuffer` takes file names literally, so translate its packages with locale packs, whose scripts are `.qs` files. `@quajs/generative` takes `hermesAot` from the host, never from the generated draft.

Hermes **does not validate bytecode**. A crafted `.hbc` file can corrupt memory, and a separate heap does not contain it.

- Load bytecode only from packages whose signature you verified, with `executionMode: 'direct'`.
- Never pass bytecode from an untrusted author to a `sandboxModuleEvaluator`. Compile their source on a server you control, or run it in a separate process.

### Loading packages in a packaged app

Package bytecode runs in the app's own heap and shares its `@quajs/*` instances. `resolveNativeResidentHost` returns `undefined` outside a packaged app.

```ts
import * as engine from '@quajs/engine'
import { createNativeResidentAssetsAdapter } from '@quajs/assets-native'
import { createNativeResidentRuntimeAdapters, resolveNativeResidentHost } from '@quajs/engine-native'

const host = resolveNativeResidentHost({ trustedKeys: { studio: STUDIO_PUBLIC_KEY_PEM } })
if (!host)
  throw new Error('Runtime packages need a packaged app.')

const game = new engine.QuaEngine({
  assets: { adapter: createNativeResidentAssetsAdapter({ host }) },
  ...createNativeResidentRuntimeAdapters({ host, sharedModules: { '@quajs/engine': engine } }),
})
await game.init()
for (const file of host.listInstalledPackages())
  await game.loadRuntimePackage(file)
```

- **Delivery.** Ship what the game needs to start as bundles in the app. Later packages can be downloaded, as described below, or placed in `qua-packages`, next to `qua-store` in the app's data folder, by an installer or store add-on. Files there are loaded by name. Links, subfolders and files over 1 GiB are refused.
- **Trust.** The keys are part of the app's bytecode, which the signed executable pins. The first call fixes them for the process. Unsigned packages, unknown keys and changed files are refused before anything is mounted.
- **Rendering.** The asset adapter copies the active version of each package, without its scripts, to the renderer. Package images and sounds are visible under the package's id. A package cannot replace a base game asset for other content.
- **Upgrades.** An upgrade takes everything the package was showing off screen. Show the new version's content yourself, for example by running its script again.
- **Shared modules.** List every module that packages import from the app. Sharing a whole module keeps all its exports in the app bundle. A computed `import()` that Vite cannot resolve rejects at run time.

### Downloading packages

List each server in the project configuration. The signed app pins the list, and its Native host refuses every other address:

```yaml
targets:
  native:
    distribution:
      downloadOrigins:
        - https://packages.example.com
```

Then load a package by URL, as on Web. `assetsAdapter` is the adapter you passed to the engine:

```ts
const index = await assetsAdapter.fetcher!.fetchJSON!<{ event: string }>('https://packages.example.com/index.json')
await game.loadRuntimePackage(`https://packages.example.com/${index.event}`)
```

- **Addresses.** Only HTTPS is accepted, except plain HTTP from `localhost`, `127.0.0.1` and `[::1]` for development. An HTTPS server may redirect to another HTTPS server, such as a CDN.
- **Trust.** Downloaded packages pass the same signature check as local ones. An index or other JSON file is not signed, so use it only to choose what to load.
- **Stored copies.** A package is stored once its signature is verified. Later loads of the same URL use that copy and need no connection. Give every version its own URL. `host.removeDownloadedPackage(url)` deletes a copy.
- **Progress and cancelling.** `host.download(url, { package: true, onProgress, signal, timeout })` always downloads and returns the bytes. Pass them to `loadRuntimePackage`, which stores them the same way.
- **Limits.** A file can be up to 1 GiB. A transfer that receives nothing for 30 seconds fails, or for the `timeout` in milliseconds that you pass to `host.download`. Interrupted downloads start again from the beginning.
- **Permissions.** Quack adds the Android `INTERNET` permission and the Mac App Store network entitlement only when the list is not empty. A custom macOS entitlements file must include `com.apple.security.network.client` itself.
- **iOS backups.** Stored packages count towards the player's device backup.

## Godot and Unity

Both hosts run the same bytecode by default. [`build.jsEngine`](../content/docs/en/platforms/godot.md#choose-the-javascript-engine) can select QuickJS instead.

- **One VM crate.** [`quajs_scene_vm`](../../packages/platform/scene-runtime/native) gives both hosts one API over either engine, and one test suite runs on both. [`quajs_hermes`](../../packages/native/crates/quajs_hermes) holds the pin, SDK checks and linking that Native uses too. Published `@quajs/godot-host` and `@quajs/unity-host` archives stage `quajs_scene_vm`, `quajs_hermes`, and companion crates under `dist/runtime` (vendoring only the active build host's Hermes library slice at generation time), so generated projects compile standalone outside the monorepo.
- **Frame budget.** Promise jobs run for up to 4 ms per frame, then continue in the next frame. `quajs_scene_vm` steps one job per turn on both engines—calling patched `drainMicrotasks(1)` on Hermes and `JS_ExecutePendingJob` on QuickJS—checking elapsed time between turns to enforce the 4 ms per-frame job budget.
- **No time limits.** These hosts never interrupt JavaScript, so their bytecode has no break checks.
- **Trust.** The program is trusted like the native library shipped next to it. Both hosts still refuse runtime QPKs.

## Other targets

| Target | Fit |
| --- | --- |
| Web, Cocos | Not applicable. The platform supplies the JavaScript engine. |
| Consoles | Bytecode suits them, but each needs its platform SDK. Not evaluated. |

## Testing

These need the staged SDK. The last command drives the real app with signed packages:

```sh
cargo test --manifest-path packages/native/Cargo.toml -p quajs_native_runtime --features hermes-aot --lib
cargo test --manifest-path packages/native/Cargo.toml -p quajs_native_app --features hermes-aot
pnpm --filter @quajs/native-product-smoke exec vitest run
```
