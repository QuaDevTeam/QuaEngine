---
title: "Native: Rust, Hermes, and wgpu"
description: "Architecture, QuaUI surfaces, media and shader compositing, mobile toolchains, C ABI 1 embedding, and OS verification limits for the Native target."
order: 6
---

## Runtime architecture

The Native host is written in Rust, runs JavaScript application code as Hermes bytecode, and renders through wgpu. The UI layer comes from the standalone **`packages/quaui` (QuaUI)** Git submodule for TSX/QUI and QSS layout and drawing, while QuaEngine owns the event pipeline, overlay registration, QPK asset lookup, native draw command translation, and story state.

```bash
pnpm --dir packages/quaui install --frozen-lockfile
pnpm dev:native
pnpm native:e2e
```

The development window, packaged apps, the [embeddable library](#export-as-a-native-library-for-parent-apps) and signed runtime packages all run on Hermes. So do [Godot](/docs/en/platforms/godot) and [Unity](/docs/en/platforms/unity) by default. After upgrading the host, regenerate the app, QPK bundles, and `target-bundle-manifest.json`.

Build the Hermes SDK once per computer, and again when QuaEngine updates its Hermes version. This takes about ten minutes:

```sh
python3 packages/native/sdk/prepare-hermes-aot.py .local/hermes-aot
```

During development, errors name your original source file and line.

## Desktop and mobile dependencies

Every system needs the Hermes SDK and Rust. Building the SDK also takes Python 3, CMake and a C++ compiler.

| OS / Target | Also needed | State of Hermes |
| --- | --- | --- |
| macOS | Xcode Command Line Tools (deployment target 11.0+) | Tested in the demo and CI (`quajs_native_runtime`, `quajs_native_app`, `quajs_scene_vm`) |
| Linux | ALSA, libudev and window system development packages | Hermes SDK builds and `quajs_native_runtime`, `quajs_native_app`, and `quajs_scene_vm` tests pass in CI on x64 (and on arm64); interactive desktop window/audio playtests remain pending |
| Windows x64 | MSVC toolchain | Hermes SDK builds, `quajs_native_runtime`, `quajs_native_app`, and `quajs_scene_vm` tests pass in CI, and `native-window` + `native-audio-rodio` compile; interactive desktop window/audio playtests remain pending |
| iOS / iOS Simulator | Xcode and iOS 15.4+ SDK; built via Quack `ios` / `ios-simulator` platforms | Compiles in CI and the demo runs in the simulator; physical-device testing still pending |
| Android | Android NDK, API 28+ (Vulkan 1.1+); built via Quack `android` platform | Compile check passes; physical-device testing still pending |

`nativeRuntime.jsEngineVersion` in `target-bundle-manifest.json` names the engine a bundle was built for, and the host refuses a different one. See [Native bytecode runtime](/docs/en/design/native-aot-runtime) for startup checks, execution limits, and runtime packages. See [Native runtime and mobile stack](/docs/en/reference/native-stack) for desktop and mobile build instructions.

## UI, media, shaders, and display features

- **QuaUI, text layout, and page transitions**: Shared UI runs on `packages/quaui` (`@quajs/quaui`), supporting continuous mixed-style `<Span>` runs and inline links, sticky boxes and tables, and reversible `surface.pageTransition` fades. See [Native and Web render parity check](/docs/en/reviews/native-web-render-parity), [Native UI authoring review](/docs/en/reviews/native-ui-authoring), [Native text layout and Web parity](/docs/en/design/native-text-layout), and [Native UI VS Code extension](/docs/en/reference/native-vscode). QSS supports only its documented controlled subset; arbitrary Web CSS properties are not accepted as QSS.
- **Video, QuaLix media, and shader compositing**: The Native renderer supports MP4 background video playback, QuaLix (`.qlx`) static and animated textures, full-frame crossfades, layer shader compositing, and scoped shaders driven by `@quajs/plugin-animation` timelines.
- **Spatial audio, live effects, and desktop output routing**: Desktop audio runs on Rodio with 3D HRTF + room reflections, live audio effect chains, click-free voice fade-outs on detached handles, and runtime output-device switching via `audio/select-output` (`audio/outputs` reports available, preferred, default, and active devices without modifying OS preferences).
- **Startup presentation and signed Runtime QPK downloads**: `@quajs/plugin-asset-loading` `nativeStartup` timings or synchronous `strategy` callbacks control when hidden desktop windows reveal, while `targets.native.build.startupAssets`, resident signed Runtime QPK bytecode loading, and pinned-origin `downloadOrigins` downloads let packaged apps fetch and activate verified packages on demand.
- **Display, storage, and input**: Supports sRGB/ICC and HDR/EDR swapchains, Follow Display pacing up to 240 Hz, gamepad navigation, app-private save persistence (`resolveNativeProductStorage`), and mobile wgpu surface recreation.

Launch desktop builds in borderless fullscreen with `--fullscreen`, or toggle with `F11` (for the demo: `pnpm --dir demo dev:native --fullscreen`). Frame-rate caps still honor player settings. On Windows DX12, the host selects Immediate presentation automatically only when running an opaque fullscreen window whose display matches the render adapter, the driver reports game VRR enabled, and the swapchain allows tearing; all other cases use FIFO. macOS tracks the active display's refresh range, and Wayland follows the compositor. Window diagnostics report the actual present mode, driver state, and queried refresh range; verify live display Hz through your driver overlay or monitor OSD.

## Shared QuaUI interaction, control, and CSS transform rules

Native shares QuaUI's transition, focus, pointer, and form-control engine with other self-painting hosts, matching Web behavior:

- **Transition engine**: `transition` runs on the renderer's clock; both state changes and new UI projections start transitions, descendants move and scale with their parent, and the window redraws only while a transition is active. Overlapping states resolve in `:active`, `:focus-visible`, `:focus`, `:hover` order, and pointer focus never matches `:focus-visible` outside text fields.
- **Focus rules**: One focus session spans every overlay and story choice. `autoFocus`, `modal`, `onFocus`, and `onBlur` match Web behavior, closing a dialog restores focus to the control behind it, and key events reach the innermost element with `onKeyDown`. Gamepads also stop on text fields, checkboxes, and radios; `Tab` does not move focus because engine input bindings own the keyboard.
- **Pointer rules**: Wheel events, context menus, double-clicks, and drags work across overlays, and the window displays each node's declared `cursor`. A scroll region at its boundary hands wheel events to its ancestor; panels, scroll areas, and disabled buttons block hits beneath them. Only the primary button clicks controls or advances the story, and presses consumed by UI never advance dialogue.
- **Form controls**: Dragging a slider emits `onChange` on each step and `onCommit` on release, updating thumb position immediately before the next engine projection. Selects open a scrollable list of up to 8 options that accepts key navigation, stays open across UI updates, and ignores re-selecting the active option; on a gamepad, left/right step a slider or select, confirm opens a select, and cancel closes its list. Text fields render text, mask passwords, dim placeholders, enforce `type`, `maxLength`, and `readOnly`, and keep the caret at the end of the text.
- **Filters, scale, rotation, and backgrounds**: `filter` functions apply in written order, `scale` magnifies a node's text, media, and children, and background images without `background-size` repeat at natural size. `rotate` turns a node and its background, borders, shadows, text, and children around `transform-origin` as a single surface while ancestor clips stay fixed and pointer/wheel hits follow the rotated geometry. Single-rectangle nodes rotate vertices directly, while other rotated nodes take `1` offscreen pass; a `backdrop-filter` inside a rotated node blurs the scene behind it (adding `1` pass unless the node also has `opacity`, `filter`, `backdrop-filter`, or a `LayerShader`), and rotated content larger than the stage renders in tiles (typically `2` tiles at `1` pass each).

## `<Embed>` texture binding and dynamic shader planning

- **Decoupled embed texture registration and slot binding (`RealRuntimeEmbedRegistry`)**: Native compiles `<Embed>` (QuaUI `<Embed>` / `embed().id(...)`) as a first-class element into a dedicated `DrawBatchPipeline::Embed` compositing pipeline (separate from static `Image` decoding), decoupling slot IDs from underlying content and textures:
  - `register_embed_external_texture(content_key, external: ExternalEmbedTexture)`: zero-copy binding for caller-owned `wgpu::Texture` resources (supporting custom `TextureView`, `Sampler`, `EmbedAlphaMode::{Premultiplied, Straight, Opaque}`, `flip_y`, and `[f32; 4]` `uv_transform`).
  - `register_embed_render_target(content_key, pixel_width, pixel_height, needs_depth_stencil, alpha_mode)` and `render_to_embed_target(content_key, |ctx: EmbedSurfaceRenderContext| ...)`: renderer-managed persistent `Rgba8Unorm` (and optional `Depth24PlusStencil8`) offscreen render targets so Live2D, Spine, 3D sub-scenes, or custom render pipelines can draw directly without CPU readback.
  - Live content switching on the same `<Embed>` slot: rebind dynamically via `bind_embed_slot(slot_or_id, content_key)`, `unbind_embed_slot(slot_or_id)`, `unregister_embed_content(content_key)`, `backend().embed_slot_binding(slot_or_id)`, or per-frame `NativeEmbedRenderProvider` callbacks (`render_embed_surfaces` / `prepare_and_render_with_embed_provider`). Candidate lookup runs in order: `embed:slot:{slot_id}` → `embed:slot:{surface_id}` → `embed:src:{src}` → `{resource_id}` → `embed:id:{surface_id}`. Unbound slots skip GPU draw calls entirely (no 1×1 placeholder texture allocation), and swapping same-size textures reuses `stable_device_plan` without rebuilding vertex or index buffers.
- **CSS-driven dynamic render pipeline and post-processing pruning**: The wgpu backend picks shaders and offscreen passes per layer and node based on active CSS/QSS styles:
  - **Per-draw shader specialization**: Elements without filters, shadows, or gradients use passthrough shaders (`SolidColor`, `TexturedQuad`, `EmbedComposite`, `TextPlaceholder`). `GradientFill`, `BoxShadow`, `TexturedQuadFiltered`, `EmbedFiltered`, and `TextAtlasBlurred` are selected only when the element actively uses those effects.
  - **Offscreen pass pruning**: When a container or layer has no `filter: blur(...)`, no multi-draw `opacity < 1`, no multi-draw `rotate`, no non-`normal` `blend-mode`, and no `mask`, `backdrop-filter`, or `LayerShader`, `Compositor` allocates `0` intermediate textures and `0` extra render passes.
  - **Single-draw alpha folding and lightweight compositing**: Single-draw elements (such as `<Embed style={{ opacity: 0.8 }}>` and opacity-only wrappers around them) fold opacity straight into vertex alpha (`0` offscreen passes). Multi-draw groups with only `opacity < 1` or 2D affine `transform` use `COMPOSITE_FAST_WGSL`. Inactive `:hover` / `:focus` / `:active` rules incur zero GPU cost while idle, and fully transparent media box backgrounds or zero-blur zero-offset shadows are culled before vertex assembly.

## Current verification boundaries

- **Hermes bytecode and multi-OS CI verification**: `native-product-smoke`, `quajs_native_runtime`, `quajs_native_app`, and `quajs_scene_vm` tests run against Hermes bytecode in CI across macOS, Linux x64 (plus arm64), and Windows x64 (including building `native-window` + `native-audio-rodio` on Windows).
- **2026-09-21 migration validation (historical pre-Hermes milestone)**: Covered the earlier JavaScriptCore-era macOS runtime, native app launch, dynamic QPK loading, demo E2E flow, and Windows cross-compile checks prior to the Hermes migration; see [Native JavaScriptCore migration validation (2026-09-21)](/docs/en/reviews/native-jsc-migration-2026-09-21).
- **2026-11-21 mobile readiness review**: Covered blur pipelines, atlas budgets, and mobile performance hotspots; see [Native renderer mobile performance review (2026-11-21)](/docs/en/reviews/native-renderer-mobile-performance-2026-11-21).
- **Not yet covered**: Interactive desktop window and audio playtests on Linux and Windows, and long-session iOS/Android physical-device playtests and release builds. Headless CI tests, offscreen GPU readback, compilation checks, and real OS window presentation are separate validation tiers—always test on target hardware before release.

## Export as a native library for parent apps

`quack project build --target native --embedded --all` exports C ABI 1 dynamic and static libraries together with a standalone Cocoa parent-window example. The parent app owns the Metal view, main event loop, and navigation; an isolated Hermes VM receives `open` and `cancel` commands, emits business results, and sends `close` / `closed` once cleanup completes. For configuration, file locking, hash pinning, signing, and input limits, see the Native parent app section of [Embedding exported modules](/docs/en/guides/exported-module) and [Native C ABI 1 SDK](/docs/en/reference/native-sdk). This embedded library target currently builds for the local macOS architecture only (the Editor's private compositor preview does not use this entry) and does not yet provide Windows, Linux, mobile embedded SDKs, or IME input support.
