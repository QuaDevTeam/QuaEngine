# Native AOT compilation and runtime design

> Status: Implemented architecture and specification (AOT-first production packaging, multi-unit Static Hermes compilation, fail-closed enforcement on JIT-forbidden targets, and signed `.hbc` dynamic Runtime QPK variants are active; see [Native JavaScriptCore runtime](./native-jsc-runtime.md) for local HMR and opt-in JIT).

This document specifies the ahead-of-time (AOT) JavaScript compilation architecture for QuaEngine Native builds (`quack project build --target native`), covering multi-unit sharded machine-code compilation, fail-closed enforcement on JIT-restricted distribution platforms, and precompiled bytecode delivery for dynamic Runtime QPKs.

## Background and goals

In the initial JavaScriptCore-based Native packaging pipeline, logic code (`@quajs/engine`, feature plugins, QuaUI runtime, and TypeScript/JavaScript modules compiled from `.qs` scripts) is bundled by Vite in single-file SSR mode into plain-text ESM at `assets/scripts/native-app.mjs` and packed into uncompressed, unencrypted `startup.qpk` and `content-0.qpk` archives (see [`packages/build/quack/src/production/build.ts`](../../packages/build/quack/src/production/build.ts)). At launch, the client parses that source with Rust SWC to lower ESM into `System.register`, wraps it in `Function('System', ...)`, and parses it a second time inside `JSEvaluateScript` (see [`packages/native/crates/quajs_native_runtime/src/jsc/modules.rs`](../../packages/native/crates/quajs_native_runtime/src/jsc/modules.rs)).

Four constraints motivate moving production builds to AOT:

1. **No machine-code path on JIT-restricted platforms**: On iOS (App Store, Ad-Hoc, and Enterprise distribution), macOS sandboxed / Mac App Store builds without `com.apple.security.cs.allow-jit`, and closed/console operating systems (Switch, PlayStation, Xbox, tvOS, visionOS), the kernel enforces `W^X` and blocks third-party writable-executable pages. JavaScriptCore degrades on those targets to double client-side source parsing followed by pure LLInt interpretation, and Apple's public `JavaScriptCore.framework` headers do not expose offline bytecode caching (`JSScript.h` is private SPI).
2. **Unpublished iOS system JSC watchdog symbols**: The execution-time watchdog functions (`JSContextGroupSetExecutionTimeLimit` / `JSContextGroupClearExecutionTimeLimit` in [`packages/native/crates/quajs_native_runtime/src/jsc/value.rs`](../../packages/native/crates/quajs_native_runtime/src/jsc/value.rs)) are absent from public iOS JavaScriptCore headers, creating static-scanner rejection risk during App Store review.
3. **Plain-text application and story source in release archives**: Uncompressed `.qpk` bundles expose `native-app.mjs` and compiled `.qs` narrative scripts directly on disk.
4. **Cold-start parse cost and external runtime footprint**: Monolithic bundles approach the default 4 MiB `JscSandboxLimits.maxModuleBytes` cap as chapter count grows, while Linux relocatable builds require host-installed `JavaScriptCoreGTK` and Windows/Android builds carry `bun-webkit` plus full ICU data.

### Design principles

1. **AOT-first across production targets, fail-closed AOT on JIT-forbidden distributions**: All five Native production targets (`macos`, `windows`, `linux`, `ios`, `android`) default to machine-code AOT in `release` builds. Any target whose distribution environment forbids runtime JIT (`ios`, `macos` without `allow-jit`, and future console targets) strictly locks `aot` and rejects `jit` configuration or plain-text script fallback at both build time and startup. JIT-capable platforms retain `pnpm dev:native` for sub-second hot reload and allow explicit `jit` opt-in.
2. **Preserve the `.qs` → TypeScript/JavaScript compilation model**: `@quajs/script-compiler` continues compiling `.qs` files into standard TS/JS modules without introducing a separate table interpreter. AOT runs directly on the bundled TS/JS output through multi-unit sharded compilation.

## Empirical baseline

Measurements on the Demo bundle ([`demo/vite.native-jsc.config.ts`](../../demo/vite.native-jsc.config.ts)) and the Release runtime benchmark ([`packages/native/crates/quajs_native_runtime/examples/jsc_performance.rs`](../../packages/native/crates/quajs_native_runtime/examples/jsc_performance.rs)) establish the following baseline:

- **Bundle composition**: The unminified Demo SSR bundle is 3,247.1 KB (104,206 lines across 158 modules), or 2,453.1 KB after Rolldown `--minify`. Sixteen compiled `.qs` chapter modules account for 1,955.8 KB (61.7% unminified), while the engine, plugins, QuaUI, and application TS account for 1,291.3 KB.
- **Language feature audit**: Static inspection of the complete bundle confirms `eval` = 0, `new Function` = 0, dynamic `import()` = 0, `function*` = 0, `async function*` = 0, `WeakRef` = 0, `FinalizationRegistry` = 0, and no hard dependency on `Intl`. Only standard ES2022 constructs are used (5 `new Proxy` sites, 4 `BigInt` 64-bit FNV-1a hash sites, 17 `WeakMap` sites, `TypedArray`, `RegExp`, and `Promise` / `async` / `await`).
- **JIT sensitivity at runtime**: On macOS Release builds, `jsc_performance` measures `9.89 µs` per `GameStep` bridge call and `24.3 µs` per 32 KB view projection with JIT enabled, versus `8.95 µs` and `21.5 µs` with `JSC_useJIT=false`. High-frequency work—WGPU command submission, animation interpolation, typewriter reveal, Rodio/HRTF mixing, and QuaLix video decoding—already runs in native Rust, while the JS worker sleeps between user intents and timer deadlines.

### Multi-unit Static Hermes compilation

Static Hermes (`shermes`, MIT License) provides the JS-to-C AOT compiler:

1. **Direct compatibility with type-stripped TS output**: Running `shermes -O -emit-c --exported-unit=<name>` in its standard untyped/type-stripped mode compiles ES2022 code emitted by Vite/Rolldown directly into C functions without requiring application or `.qs`-generated TypeScript to be rewritten into a restricted sound-typed dialect, preserving `Proxy`, `BigInt`, `async/await`, and decorator helpers.
2. **Sharded `SHUnit` compilation avoids monolithic C translation bottlenecks**: Emitting 100k+ lines into a single `.c` file causes super-linear compile times and memory spikes in Clang `-O2` and Windows MSVC. Static Hermes natively supports linking and initializing multiple independent `SHUnit` symbols (`sh_export_<unit_name>`) inside one `SHRuntime`. Splitting the bundle into 50–250 KB chunks enables parallel `shermes` and C compilation across CPU cores plus per-chunk SHA-256 build caching, keeping single-chapter `.qs` rebuilds within seconds.

## Architecture and platform matrix

```text
[Source layer]
  *.qs scripts ──(@quajs/script-compiler)──┐
  *.scss/QSS ───(@quajs/vite-plugin-native-ui)─┼─> Standard TS / TSX module graph
  @quajs/* engine, plugins, game TS ───────┘
                     │
                     ▼ (Vite / Rolldown chunked build + Target Isolation check)
        Sharded JS compilation units (unit_0_runtime, unit_1_app, unit_2_scene_a, ...)
                     │
        ┌────────────┴─────────────────────────────────────┐
        │ Default AOT-first & forced on JIT-less targets   │ Explicit opt-in on JIT-capable targets
        ▼                                                  ▼
  Parallel shermes -O -emit-c --exported-unit=qua_unit_i   Build-time SWC lowering + minification
  (with per-chunk SHA-256 object cache)                            │
        │                                                  ▼
        ▼                                            cargo build --release
  Parallel C build (Clang / clang-cl / MSVC / NDK)   --features javascriptcore
  Archived into libqua_native_app_aot.a / .lib             │
        │                                                  ▼
        ▼                                            Optional JSC JIT host
  cargo build --release --features hermes-aot        (also used by local dev:native HMR)
  Statically links all SHUnits + libhermesvm_aot
        │
        ▼
  [Signed native executable]
   - Invokes compiled native machine-code SHUnit table directly at startup
   - Zero plain-text .mjs in QPKs, zero client SWC crate, no macOS allow-jit by default
   - Dynamic Runtime QPKs load P-384 v2 signed .hbc precompiled bytecode variants
```

### Platform execution policy matrix

| Platform / mode | Distribution JIT availability | Default `jsExecution` | Explicit `'jit'` allowed? | Resident app delivery | Dynamic Runtime QPK payload |
| --- | --- | --- | --- | --- | --- |
| `ios` / `ios-simulator` (Release) | Forbidden (`W^X`) | `aot` (forced) | No (build fails closed) | Sharded `SHUnit` machine code linked into `game` Mach-O | Precompiled signed `.hbc` variant |
| `macos` (Mac App Store / no `allow-jit`) | Forbidden / restricted | `aot` (forced) | No (build fails closed) | Sharded `SHUnit` machine code linked into `.app` (no `cs.allow-jit`) | Precompiled signed `.hbc` variant |
| Consoles / closed OS (planned) | Forbidden | `aot` (forced) | No (build fails closed) | Sharded `SHUnit` machine code statically linked | Precompiled signed `.hbc` variant |
| `macos` (Developer ID / Ad-Hoc Release) | Permitted | `aot` (default) | Yes (opt-in) | Same as above (`cs.allow-jit` omitted by default) | Precompiled signed `.hbc` variant |
| `windows` (`x64 MSVC` Release) | Permitted | `aot` (default) | Yes (opt-in) | Sharded `SHUnit` compiled via `clang-cl` / MSVC into `game.exe` | Precompiled signed `.hbc` variant |
| `linux` (`x64 / arm64` Release) | Permitted | `aot` (default) | Yes (opt-in) | Sharded `SHUnit` linked into `game` (removes host `JavaScriptCoreGTK` dependency) | Precompiled signed `.hbc` variant |
| `android` (`arm64-v8a` Release) | Permitted | `aot` (default) | Yes (opt-in) | Sharded `SHUnit` compiled via NDK Clang into `libquajs_native.so` (no separate `libjsc.so`) | Precompiled signed `.hbc` variant |
| Local dev window (`pnpm dev:native`) | Permitted on dev host | `jit` (dev default) | Default (`--aot` available) | Live Vite `.mjs` + CDP endpoint `127.0.0.1:4789` | Direct dev policy evaluation |

## Subsystem contracts

### 1. Multi-unit sharding and incremental object cache

Without altering `.qs` → TS/JS semantics, Quack injects deterministic chunking rules during production `aot` builds:

1. **Chunk partitioning**:
   - `unit_000_vendor`: `@quajs/*` core engine, feature plugins, and pure-logic third-party packages;
   - `unit_001..N_scene_<hash>`: individual `.qs` story modules (or small module groups merged up to ~150 KB);
   - `unit_last_entry`: session bootstrap entry registering `{ bootstrap, destroy, getInteractionDiagnostics }` and `globalThis.__quaDirectSharedModules` through the host slot `__quaRegisterResidentApp`.
   - Cross-chunk imports lower to closures registered on a sealed host table `globalThis.__quaAotRegistry`, making every chunk a self-contained top-level script ready for `shermes --exported-unit`. Rendered modules across all chunks still emit `retained-module-graph.json` for five-target isolation validation.
2. **Syntax normalization and parallel C compilation**:
   - Each chunk passes through a fixed SWC normalization pass so constructs such as `async function*` from third-party libraries lower to standard ES2020 Promise state machines before reaching `shermes`;
   - Chunks cache compiled objects under `.quack-cache/native-aot/<key>.o` keyed by `sha256(shermesDigest + targetTriple + compileFlags + chunkBytes)`, compiling cache misses in parallel across CPU cores via `shermes -O -g -emit-c --exported-unit=qua_unit_<i>` and the target C compiler (`-O2 -fvisibility=hidden`);
   - Quack emits a compact `qua_aot_manifest.c` table:

```c
#include <hermes/VM/static_h.h>
#include <stdint.h>

extern SHUnit *sh_export_qua_unit_0(void);
extern SHUnit *sh_export_qua_unit_1(void);

typedef SHUnit *(*QuaShUnitCreator)(void);
const QuaShUnitCreator QUA_AOT_UNITS[] = {
    sh_export_qua_unit_0,
    sh_export_qua_unit_1,
};
const uint32_t QUA_AOT_UNIT_COUNT = 2;
const char QUA_AOT_MANIFEST_SHA256[] = "<all-units-sha256>";
```

All unit objects and `qua_aot_manifest.o` are archived into `libqua_native_app_aot.a` (`qua_native_app_aot.lib` on Windows) and linked statically during `cargo build --release`. Because Static Hermes `SHRuntime::units[8]` reserves index `0` as an unassigned sentinel and permits up to `7` (`1..=7`) registered `SHUnit`s per process (`include/hermes/VM/sh_runtime.h`), Quack deterministically packs arbitrary numbers of fine-grained `.cjs` chunks into at most `7` byte-balanced `SHUnit` compilation shards, scaling to unbounded `.qs` chapter counts while preserving parallel C compilation and per-shard SHA-256 caching.

### 2. Project configuration and fail-closed guards (`qua.project.yaml` & `@quajs/quack`)

Extensions to [`packages/build/quack/src/project-native-distribution.ts`](../../packages/build/quack/src/project-native-distribution.ts) and [`packages/build/quack/src/project-native.ts`](../../packages/build/quack/src/project-native.ts):

```yaml
targets:
  native:
    distribution:
      # Default 'aot' (AOT-first): all five native platforms compile with Static Hermes AOT in release builds
      # 'auto': resolves to 'aot'
      # 'jit': opt-in only on JIT-permitted platforms; fails closed if ios or non-JIT macos is targeted
      jsExecution: aot
      macos:
        minimumSystemVersion: '11.0'
        signing:
          # Supports 'adhoc' | 'developer-id' | 'mac-app-store'
          mode: developer-id
```

Validation and normalization rules:

- `platform === 'ios'` (both `--platform ios` and `--platform ios-simulator`), or `platform === 'macos'` with `signing.mode === 'mac-app-store'` or `signing.allowJit === false`, is classified as a JIT-forbidden distribution. Setting `jsExecution: 'jit'` causes `validateQuaProjectConfig`, `quack project doctor`, and `createQuaProjectNativeArtifactPlans` to throw immediately.
- For `release` plans using `aot`, Quack normalizes the active runtime Cargo feature on `quajs_native_app` to `hermes-aot`, allowing projects to keep `javascriptcore` in `build.cargoFeatures` for local `dev:native` workflows.
- When `macos` builds in `aot` mode, [`packages/build/quack/src/production/macos.ts`](../../packages/build/quack/src/production/macos.ts) omits `com.apple.security.cs.allow-jit` from the generated signing `entitlements.plist`.

### 3. Pinned five-platform Static Hermes toolchain

Following the reproducibility model of `mobile-jsc.json` and [`packages/native/sdk/prepare-android-jsc.py`](../../packages/native/sdk/prepare-android-jsc.py):

- **`packages/native/crates/quajs_native_runtime/aot-hermes.json`**: Pins the exact `meta/hermes` commit SHA, source and prebuilt archive SHA-256 digests, HBC bytecode version (`hbcVersion`), host `shermes` and `hermesc` digests for macOS / Linux / Windows builders, and `libhermesvm_aot` static library digests across all nine target slices (`aarch64-apple-darwin`, `x86_64-apple-darwin`, `aarch64-apple-ios`, `aarch64-apple-ios-sim`, `x86_64-apple-ios`, `x86_64-pc-windows-msvc`, `x86_64-unknown-linux-gnu`, `aarch64-unknown-linux-gnu`, `aarch64-linux-android`).
- **`packages/native/sdk/prepare-hermes-aot.py`**: Stages hash-verified compilers and static archives into `QUA_HERMES_AOT_SDK_DIR` (default `.local/hermes-aot`) and supports `--build-from-source` via CMake + Ninja + Clang/MSVC/NDK with `-DHERMES_ENABLE_JIT=OFF -DHERMES_ENABLE_DEBUGGER=OFF`. Both `build.rs` and Quack verify digests before linking.

### 4. Rust `hermes-aot` runtime backend (`quajs_native_runtime`)

`@quajs/pipeline` remains the sole bus between logic and `quajs_wgpu_renderer`; renderer DTOs and TypeScript adapters require no wire-protocol redesign.

```toml
[features]
default = []
javascriptcore = [
  "dep:javascriptcore-sys",
  "dep:otter-jsc-sys",
  "dep:swc_common",
  "dep:swc_ecma_ast",
  "dep:swc_ecma_parser",
  "dep:swc_ecma_codegen",
  "dep:swc_ecma_transforms_base",
  "dep:swc_ecma_transforms_module",
]
hermes-aot = ["dep:cc"]
```

- **No client-side SWC crates**: `hermes-aot` excludes all `swc_*` dependencies from shipped binaries.
- **Explicit microtask draining**: Unlike JSC, which drains microtasks automatically when outermost C API calls return, the `hermes-aot` C++ shim must loop `drainJobs()` before returning to Rust after `_sh_unit_init` (across `QUA_AOT_UNITS[0..QUA_AOT_UNIT_COUNT]`), renderer intent callbacks, and timer pumps so `async function bootstrap()` and pipeline continuations publish `view/update` frames deterministically.
- **Host globals and storage parity**: Installs the same `console`, `AbortController`, timer hooks, `__quaNativeRendererBridge`, `__quaNativePipelineBridge`, `TextEncoder`/`TextDecoder`, and atomic `ProductStorage` callbacks as [`jsc_backend.rs`](../../packages/native/crates/quajs_native_runtime/src/jsc/jsc_backend.rs) prior to unit initialization.
- **Public watchdog and heap quotas**: Enforces `maxExecutionTimeMs` through Hermes's public timeout monitor (eliminating undocumented iOS JSC symbols), configures a hard GC max-heap limit on isolated `sandboxed` `SHRuntime` instances, and tears down in strict order: app `destroy` → clear watchdog → release persistent handle tables → destroy `SHRuntime`.

### 5. Plain-text script removal and startup verification

- **Zero resident app scripts in QPKs**: During production packaging, `QuackBundler` omits `build.appAsset` from `content-*.qpk` and `startup.qpk` in both default `aot` builds (statically linked machine code) and opt-in `jit` builds (build-time SWC-lowered, compressed embedded binary payload).
- **Manifest and startup gates**:
  - `TargetBundleNativeRuntimeInfo` in [`packages/native/contracts/src/target-bundle/native-runtime-validation.ts`](../../packages/native/contracts/src/target-bundle/native-runtime-validation.ts) adds `executionMode: 'aot' | 'jit'` and records `"hermes-static-<commit>;hermes-aot-c-api-1;hbc-<ver>"` under `hermes-aot`;
  - `native-app.json` (pinned by compile-time `QUA_NATIVE_DISTRIBUTION_SHA256`) records `appDelivery: { mode: "aot-linked", manifestSha256: "<QUA_AOT_MANIFEST_SHA256>", unitCount: N }`;
  - [`packaged_app.rs`](../../packages/native/crates/quajs_native_app/src/packaged_app.rs) verifies the linked `QUA_AOT_MANIFEST_SHA256` against `native-app.json` and `target-bundle-manifest.json`, rejecting any attempt to evaluate external or QPK-resident plain-text resident scripts on JIT-forbidden platforms or `hermes-aot` binaries.

### 6. Precompiled `.hbc` bytecode loop for dynamic Runtime QPKs

Dynamic [Runtime QPKs](./dynamic-runtime-qpk.md) retain `nativeCode: false` (no dynamic libraries or native payloads) and run precompiled `.hbc` bytecode inside `SHRuntime`:

1. **Build-time dual variants and P-384 v2 signing**: Using the existing `variants` map in [`packages/native/engine-native/src/runtime/module-loader.ts`](../../packages/native/engine-native/src/runtime/module-loader.ts), Quack keeps `.js` modules for Web and `dev:native` while merging each declared module and its `metadata.nativeJsc.imports` graph at build time, compiling `<module>.hbc` via `hermesc -O -emit-binary`, registering `variants["hermes-hbc-<ver>"]`, and signing `.hbc` digests inside the ECDSA P-384 + SHA-384 v2 catalog.
2. **Guard validation and execution modes**:
   - `@quajs/native-contracts/package-guard` continues blocking native binary extensions (`.dylib`, `.so`, `.dll`, `.wasm`), permitting `.hbc` only when declared under `variants["hermes-hbc-*"]` with `nativeCode: false`; Rust validates the `.hbc` magic header, exact `hbcVersion`, and `maxModuleBytes` before evaluation;
   - Trusted signed packages (`executionMode: 'direct'`) load `.hbc` zero-parse into the resident `SHRuntime`, sharing `@quajs/*` objects on the same GC heap via `globalThis.__quaDirectSharedModules`;
   - Untrusted/UGC packages (`executionMode: 'sandboxed'`) execute `.hbc` inside a separate isolated `SHRuntime` across the JSON-safe `GameStep` continuation bridge, failing closed if no `sandboxEvaluator` is configured.

## Phased rollout and verification gates

1. **Milestone M1 (Pinned Static Hermes SDK and sharded `SHUnit` PoC)**: Land `aot-hermes.json` and `prepare-hermes-aot.py`; compile the complete Demo TS + 16 `.qs` chapter graph as sharded `SHUnit` archives with `shermes` + Clang and boot through a minimal Rust FFI harness, verifying initial `view/update` emission, single-chapter incremental cache rebuild latency, microtask draining, `Proxy`/`BigInt` behavior, and 100-cycle `SHRuntime` create/destroy leak checks.
2. **Milestone M2 (`quajs_native_runtime` `hermes-aot` backend)**: Complete resident product bridging, `GameStep` factory/continuation calls, pipeline subscriptions, namespace memory ledgers, and isolated sandbox `SHRuntime` support against the existing runtime test suite and comparative benchmarks.
3. **Milestone M3 (Quack five-platform AOT-first production packaging and fail-closed gates)**: Integrate automatic chunk sharding, SHA-256 object caching, default `jsExecution: 'aot'`, JIT-forbidden fail-closed validation, QPK resident-script exclusion, and `--progress-fd 3` build stages; pass AOT production `pnpm native:e2e` (all 15 WGPU checkpoint captures), QPK zero-plain-script checks, iOS Mach-O symbol audits (`otool -L` / `nm -u` confirming zero system `JavaScriptCore.framework` link, zero private symbols, and zero `MAP_JIT`), and mobile kill/relaunch save persistence checks.
4. **Milestone M4 (Dynamic Runtime QPK `.hbc` variant loop)**: Complete Quack `.hbc` variant emission and P-384 v2 signing, package-guard validation and tamper rejection, multi-QPK same-scene continuation, save/load dependency enforcement, unload cleanup tests, and five-target isolation gates.
