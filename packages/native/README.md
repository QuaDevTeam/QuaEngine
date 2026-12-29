# Native packages

This directory contains the Hermes/wgpu target, the engine-side UI
authoring tools, and the native host adapters. Within each package,
implementation files are grouped by responsibility inside each `src` directory.
Consumers should use package exports rather than internal source paths.

For standalone Rust audio processing, use [quajs_audio_effects](https://crates.io/crates/quajs_audio_effects) for live effect chains and [quajs_audio_hrtf](https://crates.io/crates/quajs_audio_hrtf) for spatial audio. Both operate on PCM buffers and work without an engine host.

| Package           | Source organization                                                                                                                                                                                                                                                                    |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `contracts`       | `host/` defines host capabilities and wire protocols; `target/` selects and isolates target cores; `target-bundle/` validates artifact manifests; `compatibility/` checks renderer requirements; `package-guard/` rejects unsafe runtime package content.                              |
| `engine-native`   | `bootstrap/` validates startup manifests and installs adapters; `runtime/` checks compatibility and loads restricted modules; `bridge/` forwards pipeline and renderer messages; `renderer/` serializes frames, forwards intents and handles preload/save-preview projections. |
| `assets-native`   | `storage/` owns cache records, paths, index persistence and the host storage adapter. The root entry creates the QuaAssets adapter.                                                                                                                                                    |
| `store-native`    | `storage/` owns the native persistence backend, storage keys and record serialization. The root entry exports the public API.                                                                                                                                                          |
| `language-server` | `language/` adapts compiler document operations; `project/` indexes documents, assets and references; `lsp/` owns protocol conversion, code actions, session settings and session coordination; `shared/` contains source-range conversion. `server.ts` is the process entry.          |
| `vscode`          | One extension entry plus language configuration, snippets, grammars and extension packaging.                                                                                                                                                                                           |
| `vite-plugin`     | One plugin entry for build-time native UI compilation.                                                                                                                                                                                                                                 |
| `benchmarks`      | `authoring/` contains deterministic fixtures and benchmark definitions; `measurement/` contains timing, memory sampling and threshold checks. `bench-smoke.ts` is the CLI entry.                                                                                                       |
| `product-smoke`   | Integration tests using compiled QuaScript, QPK assets and the real Rust bridge.                                                                                                                                                                                                   |

The Rust workspace already follows domain modules:

- `quajs_native_runtime`: `host/` owns host APIs and metadata; `js/` owns the
  script bridge contract, request validation and namespace registry; `hermes/`
  runs the bytecode.
- `quajs_wgpu_renderer`: projection, layout, render graph, input, resource and
  media modules, with GPU execution under `renderer/backend/wgpu/`.
- `quajs_native_app`: startup and target manifests, product/window coordinators,
  media backends and synchronization, plus separate renderer/window smoke
  modules. Existing child directories contain each module's helpers and tests.

Keep small entry-oriented packages flat. Add a directory when multiple modules
share a responsibility; avoid creating a folder for every file. Tests stay in
their package's `test/` tree, or beside Rust modules using Rust's existing test
layout. Shared resolved-frame fixtures live in `test-fixtures/renderer/`.

The [QuaUI submodule](../quaui) owns TSX, the QSS subset and logical layout, DOM and scene-node painting, and Rust UI surface types. Import `@quajs/quaui/runtime` in game code and `@quajs/quaui/compiler` for build-time Sass and authoring tools. Native package compatibility helpers are available from `@quajs/native-contracts/ui`. The wgpu host consumes the `quaui` path dependency and converts the resolved surface into draw commands. Engine/store/plugins retain game-state authority, and renderer intents continue through the pipeline.

## Standalone desktop presentation

A Hermes desktop window starts hidden. Content and errors can appear immediately. The VM and GPU continue working offscreen. Use `new AssetLoadingPlugin({ nativeStartup: { revealAfterMs: 400, minVisibleMs: 450, handoffGraceMs: 450 } })` to customize these default times. The first complete loader starts the reveal delay. GPU completion starts the handoff grace period. Only an actual presentation starts the minimum visible time. Editor and mobile hosts manage their own reveal.

Set `nativeStartup: 'skip'` to wait for content or an error. An optional synchronous `nativeStartup.strategy` can return `'show'`, `'skip'`, or `{ waitMs: 100 }` to check again in 100 ms. Forward `asset-loading/startup-check` and `asset-loading/renderer-progress` through `emitNativeRendererIntentToPipeline`. The plugin reports `presented` to the `prepareRenderer` callback after any visible hold. Use it to skip the outro on a hidden launch. See the [strategy example](../../docs/content/docs/en/plugins/asset-loading.md).

For Web and Native QUI overlays, set `surface.pageTransition` to `{ key, durationMs }`. A stable key updates in place. Departing pages retain paint only. Keep a shared background on a persistent surface. When a panel masks an active line, keep its text and revision in the projection and set `visible: false`. Native pauses the reveal and resumes the same line when the panel closes. Increment the revision for a new line even if its text repeats.

With Rodio, send `audio/select-output` on the pipeline with a string value of `system` or an opaque device id. The host reports `audio/outputs` with `devices: [{id, label}]`, `preferred`, `defaultId` and `activeId`. The two actual ids can be null. Persist the preference and display the active fallback separately. The shared game and MP4 mixer survives route changes and keeps time without a device. No system preference is modified.

## Window color and refresh rate

Start a desktop game with `--fullscreen`, or press F11 to toggle borderless fullscreen. For the Demo, run `pnpm --dir demo dev:native --fullscreen`. The host keeps the selected FPS cap when the window moves or changes mode. On an opaque DX12 surface, an enabled gaming FreeSync or G-SYNC output on the rendering adapter can use Immediate with DXGI tearing support. Unconfirmed outputs use FIFO. On macOS the pacer reads the active refresh range from AppKit. On Wayland the window requests compositor feedback before presenting. Window reports include `borderlessFullscreen`, `variableRefreshEnabled`, `refreshRangeMillihertz` and `presentMode`. The first three describe the OS window and output. Panel scanout requires a driver indicator or a monitor with live refresh telemetry.


Native scene art and CSS colors share an sRGB working space. The PNG, JPEG and
WebP loader converts supported embedded RGB and grayscale ICC profiles before
premultiplication and mip generation. Untagged pixels use sRGB. GPU frame
captures and save previews export straight-alpha PNGs with an sRGB tag, including
when the window presents through an HDR swapchain. The working frame is 8-bit
SDR, so wide-gamut colors are mapped into sRGB and authored HDR highlights are
outside the current asset pipeline.

A standalone window probes its current monitor. On macOS it reads the screen
profile and EDR headroom and labels the Metal layer with its output color
space. On Windows it queries the active DXGI output and the desktop's SDR white
level. An eligible display and backend can present the scene in extended linear
sRGB via an FP16 swapchain. The final pass decodes the scene's sRGB transfer
function and maps white to the system's SDR reference level. Unknown monitor
capabilities, including Linux and an embedded layer without screen information,
use SDR. Window smoke diagnostics report the monitor and the negotiated output
separately.

The player's **Follow Display** setting tracks the current display up to 240 Hz
and uses 60 FPS when the monitor rate is unavailable. Numeric settings cap the
cadence. The native scheduler uses millihertz for fractional display modes and
reports its effective target separately from measured frame throughput.

### Window input

A primary tap activates the hit-tested UI or advances the stage. Dragging scrolls a list, and dragging a slider adjusts its value. Touch cancellation, focus loss and suspension discard the gesture, except that a slider keeps the value it reached. Mouse and touch use separate pointer identities.

The D-pad moves focus through visible actions and choices. A/Cross activates the focused item, confirms the first visible modal action, or advances dialogue during gameplay, B/Circle cancels, and Start requests the menu. Left/right adjust a focused range or selection. A/Cross toggles a focused switch and opens a focused selection, whose list then takes the D-pad, A/Cross and B/Circle. The right shoulder and right trigger hold fast-forward and skip. Apple windows use GameController extended gamepads. Windows and Linux use gilrs (Linux builds require the libudev development package). On Android the NativeActivity reads the NDK input source, D-pad HAT axes and right-trigger/GAS axes during the winit callback. Controllers that report both a key and an axis produce one logical press and release. Ordinary keyboard and touchscreen events retain their winit bindings. The embedded C SDK accepts host-forwarded standard button indices and primary touches. See [the SDK input contract](sdk/include/qua_native.h).

## Embed texture binding and CSS pipeline planning

`quajs_wgpu_renderer` treats `<Embed>` slots (`DrawCommandKind::Embed`, `DrawBatchPipeline::Embed`) as first-class compositing primitives separate from static `Image` decoding so arbitrary on-screen textures compose inside QuaUI layout, clipping, rounded borders, shadows, opacity, and `LayerShader` stacks before swapchain presentation:

- **Decoupled slot-to-texture association (`RealRuntimeEmbedRegistry`)**: hosts register external GPU textures via `register_embed_external_texture(content_key, ExternalEmbedTexture)` (`EmbedAlphaMode::{Premultiplied, Straight, Opaque}`, `flip_y`, `[f32; 4]` `uv_transform`) or renderer-managed offscreen targets via `register_embed_render_target` / `render_to_embed_target`, and bind or swap them on any `<Embed>` slot via `bind_embed_slot(slot_or_id, content_key)`, `unbind_embed_slot`, `unregister_embed_content`, or per-frame `NativeEmbedRenderProvider`. Unbound slots issue zero draws without placeholder textures, and switching same-size bound textures reuses `stable_device_plan`.
- **CSS-driven dynamic pipeline & post-processing planning**: each layer and draw selects lean passthrough shaders (`SolidColor`, `TexturedQuad`, `EmbedComposite`, `TextPlaceholder`) by default, escalating to specialized shaders (`GradientFill`, `BoxShadow`, `TexturedQuadFiltered`, `EmbedFiltered`, `TextAtlasBlurred`) only when active CSS properties require them. When active CSS omits blur, multi-draw opacity, non-normal blend, mask, backdrop-filter, and `LayerShader`, `Compositor` allocates zero intermediate textures and passes; single-draw opacity folds into per-vertex alpha, and opacity/transform-only multi-draw groups select a fast group compositor shader.

## Building a standalone mobile game

Enable `ios` and/or `android` in `targets.native.platforms` and include the
`release` profile. The Demo's `qua.project.yaml` supplies the native app entry,
Quack workspace, icon, bundle ID and Cargo features. Run from the game directory.

| Command                                                                  | Output                                                |
| ------------------------------------------------------------------------ | ----------------------------------------------------- |
| `pnpm exec quack project build --target native --platform ios-simulator` | Simulator .app for the Mac's architecture             |
| `pnpm exec quack project build --target native --platform ios`           | Device arm64 .xcarchive, optionally a signed Game.ipa |
| `pnpm exec quack project build --target native --platform android`       | arm64-v8a APK, optionally signed                      |

The iOS deployment target is 15.4. Apple builds require macOS with Xcode and the matching Rust target
(`aarch64-apple-ios`, `aarch64-apple-ios-sim`, or `x86_64-apple-ios`). Install
the simulator bundle with `xcrun simctl install booted <path-to-app>`.

For an installable development or ad-hoc IPA, set `QUA_IOS_SIGNING_IDENTITY`
to the SHA-1 fingerprint of a local signing identity and
`QUA_IOS_PROVISIONING_PROFILE` to its matching Xcode-installed device profile.
The same `--platform ios` build validates the profile and signs the archive,
then exports `Game.ipa` locally. Device installation requires the profile to
include that device. Without these inputs the build produces an unsigned archive.
See the [Quack production build guide](../build/quack/docs/production-build.md).

Android builds use a macOS or Linux build host, JDK 17+, Rust target
`aarch64-linux-android`, SDK platform 35, Build Tools 35.0.0, and NDK
28.2.13676358. Set `ANDROID_HOME` and `JAVA_HOME`, then build the
[Hermes SDK](../../docs/design/native-aot-runtime.md#toolchain) for the host and Android. Devices require Android 9 (API 28) or
later and Vulkan 1.1.
To emit an installable signed APK, set `QUA_ANDROID_KEYSTORE`,
`QUA_ANDROID_KEY_ALIAS` and `QUA_ANDROID_STORE_PASSWORD` before building.
Set `QUA_ANDROID_KEY_PASSWORD` if the key uses a separate password.
Outputs are staged per platform under the configured native output directory.
Both targets load the project's QPKs through the native resolver and render
the shared QUI with wgpu. The separately exported embedded C SDK targets macOS.

The signed standalone game stores save slots and settings in the application's
private data directory. Slot payloads and indexes are committed together and
survive process termination. On Android the data belongs to the NativeActivity's
internal files directory. On iOS it lives under Application Support in the sandbox.
