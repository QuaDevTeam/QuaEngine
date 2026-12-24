# Native JavaScriptCore runtime

JavaScriptCore is an opt-in engine for packaged Native apps that set
`targets.native.distribution.jsExecution: jit`. Everything else on Native,
including development and the embeddable library, runs on
[Hermes](./native-aot-runtime.md). An app that opts in runs on a different
engine from the one you develop with, so test it separately.

Build `quajs_native_runtime` or `quajs_native_app` with
`--features javascriptcore`. `hermes-aot` wins when both features are on, and
builds with neither expose the unsupported evaluator explicitly.

## Platform dependencies

| Target | JavaScriptCore provider |
| --- | --- |
| macOS arm64 / x64 | System JavaScriptCore framework |
| iOS arm64 and iOS Simulator | System JavaScriptCore framework, with an OS-independent provider identifier for signed bundles |
| Android arm64-v8a | Packaged JavaScriptCore shared library pinned in `crates/quajs_native_runtime/mobile-jsc.json` |
| Linux | JavaScriptCoreGTK development package, preferably `libjavascriptcoregtk-4.1-dev` |
| Windows x64 MSVC | `otter-jsc-sys = 0.1.1`, statically linked bun-webkit distribution |

The Windows dependency downloads and caches the pinned distribution
`aaf3f80b1cc701b412f8abfb7c7f413644a229ff` from `oven-sh/WebKit` on its first
build. It links JavaScriptCore, WTF, ICU and the required Windows system
libraries. An intentional `BUN_WEBKIT_VERSION` override is embedded in the
host's runtime identity. Windows runtime and linking tests are configured in
`.github/workflows/native-jsc.yml`; a cross-target `cargo check` alone does not
prove Windows linking, JIT execution or window behavior.

Run `python3 packages/native/sdk/prepare-android-jsc.py <directory>` and set
`QUA_ANDROID_JSC_LIB_DIR` to that directory before building for Android.
The helper verifies the pinned arm64 bun-webkit static distribution and links
its C API into a 16 KB-aligned shared library using NDK r28c. Cargo verifies
the resulting library digest before linking. Quack packages that exact binary. A Linux builder compiling the desktop window
probe needs the JavaScriptCoreGTK, ALSA and libudev development packages.

The iOS system JSC exports the execution-time watchdog used by this runtime.
Its set/clear functions are absent from the public iOS JavaScriptCore headers.
An archive or a simulator run establishes no App Store qualification for that
API dependency.

A hardened-runtime macOS release must enable
`com.apple.security.cs.allow-jit` in its signing entitlements for JSC JIT code.

`QuaNativeHostInfo.runtime.jscVersion` reports the diagnostic provider/engine
build paired with the QuaEngine bridge ABI (`javascriptcore-<provider>;javascriptcore-c-api-1`):
macOS reports the installed framework version, Linux reports the loaded GTK
library version, iOS reports its system provider tag, and Windows/Android
report their bundled `bun-webkit` build. Startup validation checks
JavaScriptCore availability (`unsupported` vs enabled) and bridge ABI
compatibility (`javascriptcore-c-api-1`) rather than pinning the underlying
WebKit or GTK revision, so OS updates or WebKit security patches do not
invalidate compatible bundles. Changing the bridge ABI or `nativeRuntimeVersion`
requires regenerating the target manifest and the native JS/QPK bundle. There
is no QuickJS fallback or old wire-protocol alias.

## Module execution and ownership

The public JSC C API evaluates scripts, not ESM graphs. Rust parses the verified
module bytes with SWC and lowers ESM to `System.register`. A package-local
loader handles live exports, cyclic dependencies, asynchronous execution and
top-level await. Module definitions compile in the global scope with only a
fixed registration API, so package code cannot reach loader-local graph state.
Registration closes before any module executes. Both static and dynamic imports resolve only inside the
explicit `metadata.nativeJsc.imports` graph or the native host's fixed helper
catalog. Import attributes, filesystem/URL resolution and native payloads are
rejected. SWC is a syntax transform; all application JavaScript runs in JSC.

Each evaluation owns its graph. Retained namespace, GameStep, continuation and
listener values keep their context alive and use JSC GC roots. Package release
removes those roots through the existing host registry and pipeline lifecycle.
There is no process-global cache of package code. Re-evaluation after unload
uses the newly supplied QPK bytes.

Every context explicitly owns an independent context group. Rooted values keep
both alive. Teardown clears the execution watchdog, releases the global context,
then releases the group through JSC's VM-locked group API. The pinned Windows
distribution does not lock `JSGlobalContextRelease`; allowing it to destroy the
last VM reference directly can corrupt the weak-block heap during teardown.
Keep the group reference until that call returns; do not leak contexts or disable
concurrent runtime tests to avoid destruction.

JavaScript remains on the resident engine worker. JSC drains Promise jobs when
C API calls return; the worker wakes for renderer intents or the next timer
deadline and otherwise parks. Renderer state authority and communication
remain unchanged: engine/store own game state, and `@quajs/pipeline` carries
projections and intents.

## Limits and bridge

`NativeJscSandboxLimits` contains `maxModuleBytes` (default 4 MiB) and
`maxExecutionTimeMs` (default 1000, accepted range 1–60000). A namespace's budget
also applies to later export, GameStep and listener calls. Timer pumping uses
the smallest active namespace budget. JSC manages heap and stack internally;
the C API does not provide hard per-context heap/stack byte quotas. This
contract does not claim process-level memory isolation.

Immutable engine command names and bridge function handles are cached once
per context. String output uses the JSC UTF-8 conversion API to avoid a Rust
per-character conversion loop on every projection.

The TS/Rust wire API uses `Jsc` / `jsc` names. The JSONL test host is enabled
with `QUA_NATIVE_JSC_BRIDGE=1`; it accepts the existing host request envelope,
including `evaluateJscModule`, JSON-safe exports and GameStep continuation
calls. It does not bypass QPK validation or provide arbitrary filesystem
script execution.

## Validation

```sh
cargo test --locked --manifest-path packages/native/Cargo.toml -p quajs_native_runtime --features javascriptcore
cargo test --locked --manifest-path packages/native/Cargo.toml -p quajs_native_app --features javascriptcore
cargo run --locked --manifest-path packages/native/Cargo.toml -p quajs_native_runtime --features javascriptcore --example jsc_performance
```

Compare benchmarks using the same Rust profile and fixture. Bridge timings do
not measure overall gameplay speed or FPS. `pnpm native:e2e` runs on Hermes and
does not cover this engine.
