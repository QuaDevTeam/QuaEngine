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
| macOS | Xcode Command Line Tools (deployment target 11.0+) | Tested in the demo |
| Linux | ALSA, libudev and window system development packages | Native runtime and shared VM tests pass on arm64. The app is untested |
| Windows x64 | MSVC toolchain | Untested |
| iOS / iOS Simulator | Xcode and iOS 15.4+ SDK; built via Quack `ios` / `ios-simulator` platforms | Compiles. Not run on a device |
| Android | Android NDK, API 28+ (Vulkan 1.1+); built via Quack `android` platform | Compiles. Not run on a device |

`nativeRuntime.jsEngineVersion` in `target-bundle-manifest.json` names the engine a bundle was built for, and the host refuses a different one. See [Native bytecode runtime](/docs/en/design/native-aot-runtime) for startup checks, execution limits, and runtime packages. See [Native runtime and mobile stack](/docs/en/reference/native-stack) for desktop and mobile build instructions.

## UI, media, shaders, and display features

- **QuaUI and text layout**: Shared UI runs on `packages/quaui` (`@quajs/quaui`). See [Native and Web render parity check](/docs/en/reviews/native-web-render-parity), [Native UI authoring review](/docs/en/reviews/native-ui-authoring), [Native text layout and Web parity](/docs/en/design/native-text-layout), and [Native UI VS Code extension](/docs/en/reference/native-vscode). QSS supports only its documented controlled subset; arbitrary Web CSS properties are not accepted as QSS.
- **Video backgrounds and shader compositing**: The Native renderer supports MP4 background video playback, full-frame crossfades, layer shader compositing, and scoped shaders driven by `@quajs/plugin-animation` timelines.
- **On-demand verified packages**: `targets.native.build.startupAssets` separates initial startup assets from signed native packages loaded on demand to reduce cold-start time.
- **Display, storage, and input**: Supports sRGB/ICC and HDR/EDR swapchains, Follow Display pacing up to 240 Hz, gamepad navigation, app-private save persistence (`resolveNativeProductStorage`), and mobile wgpu surface recreation.

Launch desktop builds in borderless fullscreen with `--fullscreen`, or toggle with `F11` (for the demo: `pnpm --dir demo dev:native --fullscreen`). Frame-rate caps still honor player settings. On Windows DX12, the host selects Immediate presentation automatically only when running an opaque fullscreen window whose display matches the render adapter, the driver reports game VRR enabled, and the swapchain allows tearing; all other cases use FIFO. macOS tracks the active display's refresh range, and Wayland follows the compositor. Window diagnostics report the actual present mode, driver state, and queried refresh range; verify live display Hz through your driver overlay or monitor OSD.

## Embed texture binding and CSS-driven pipeline planning

- **Decoupled embed texture registration and slot binding (`RealRuntimeEmbedRegistry`)**: Native compiles `<Embed>` (QuaUI `<Embed>` / `embed().id(...)`) as a first-class element into a dedicated `DrawBatchPipeline::Embed` compositing pipeline (separate from static `Image` decoding), decoupling slot IDs from underlying content and textures:
  - `register_embed_external_texture(content_key, external: ExternalEmbedTexture)`: zero-copy binding for caller-owned `wgpu::Texture` resources (supporting custom `TextureView`, `Sampler`, `EmbedAlphaMode::{Premultiplied, Straight, Opaque}`, `flip_y`, and `[f32; 4]` `uv_transform`).
  - `register_embed_render_target(content_key, pixel_width, pixel_height, needs_depth_stencil, alpha_mode)` and `render_to_embed_target(content_key, |ctx: EmbedSurfaceRenderContext| ...)`: renderer-managed persistent `Rgba8Unorm` (and optional `Depth24PlusStencil8`) offscreen render targets so Live2D, Spine, 3D sub-scenes, or custom render pipelines can draw directly without CPU readback.
  - Live content switching on the same `<Embed>` slot: rebind dynamically via `bind_embed_slot(slot_or_id, content_key)`, `unbind_embed_slot(slot_or_id)`, `unregister_embed_content(content_key)`, `backend().embed_slot_binding(slot_or_id)`, or per-frame `NativeEmbedRenderProvider` callbacks (`render_embed_surfaces` / `prepare_and_render_with_embed_provider`). Candidate lookup runs in order: `embed:slot:{slot_id}` → `embed:slot:{surface_id}` → `embed:src:{src}` → `{resource_id}` → `embed:id:{surface_id}`. Unbound slots skip GPU draw calls entirely (no 1×1 placeholder texture allocation), and swapping same-size textures reuses `stable_device_plan` without rebuilding vertex or index buffers.
- **One transition engine with the browser's timing**: `transition` runs on the transition engine QuaUI shares between self-painting hosts, on the renderer's clock. State changes and new UI projections both start transitions, descendants move and scale with their parent, and the window redraws only while one is running. When several states apply, the order is `:active`, `:focus-visible`, `:focus`, then `:hover`. Pointer focus does not match `:focus-visible`, except in text fields.
- **Shared focus rules**: Focus runs on the session QuaUI shares between self-painting hosts, across every overlay and the story choices. `autoFocus`, `modal`, `onFocus` and `onBlur` work as on the Web, a closed dialog returns focus to the control behind it, and key events reach the innermost element with `onKeyDown`. Controllers also stop on text fields, checkboxes and radios. Tab does not move focus, because the engine's input bindings own the keyboard.
- **Shared pointer rules**: The wheel, context menus, double-clicks and drags run on the session QuaUI shares between self-painting hosts, and can cross overlays. The window shows the `cursor` a node declares. A viewport that has reached its end passes the wheel to the one around it. Panels, scroll areas and disabled buttons cover what lies below them. Only the primary button clicks and advances the story, and a press that the interface used does not advance it.
- **Shared control rules**: Sliders, selects, switches and text fields follow the rules QuaUI shares between self-painting hosts. A slider reports each step while the pointer drags it (`onChange`) and where it comes to rest (`onCommit`), and shows its position before the engine projects it. A select opens a list of up to 8 options that scrolls, takes keys and stays open while the UI updates, and choosing the current option sends nothing. On a controller, left and right step a slider or select, confirm opens a select, and cancel closes its list. Text fields paint their text, mask passwords, mute the placeholder, and keep to `type`, `maxLength` and `readOnly`. The caret stays at the end of the text.
- **CSS order for filters, scale and backgrounds**: `filter` functions apply in the order written, `scale` magnifies a node's text, media and children, and a background image without `background-size` keeps its natural size and repeats. `rotate` turns a node about its `transform-origin` as one picture, with its background, borders, shadows, text and children. Ancestor clips stay in place, and pointer hits and the wheel follow the turned picture. A node that paints a single rectangle turns its vertices, and any other turned node takes `1` offscreen pass. A `backdrop-filter` inside a turned node blurs what is behind that node, unless the node also has `opacity`, `filter`, `backdrop-filter` or a `LayerShader`, and usually adds `1` pass. Turned content larger than the stage is painted in tiles, usually `2`, with `1` pass each.
- **CSS-driven dynamic render pipeline and post-processing pruning**: The wgpu backend picks shaders and offscreen passes per layer and node based on active CSS/QSS styles:
  - **Per-draw shader specialization**: Elements without filters, shadows, or gradients use passthrough shaders (`SolidColor`, `TexturedQuad`, `EmbedComposite`, `TextPlaceholder`). `GradientFill`, `BoxShadow`, `TexturedQuadFiltered`, `EmbedFiltered`, and `TextAtlasBlurred` are selected only when the element actively uses those effects.
  - **Offscreen pass pruning**: When a container or layer has no `filter: blur(...)`, no multi-draw `opacity < 1`, no multi-draw `rotate`, no non-`normal` `blend-mode`, and no `mask`, `backdrop-filter`, or `LayerShader`, `Compositor` allocates `0` intermediate textures and `0` extra render passes.
  - **Single-draw alpha folding and lightweight compositing**: Single-draw elements (such as `<Embed style={{ opacity: 0.8 }}>` and opacity-only wrappers around them) fold opacity straight into vertex alpha (`0` offscreen passes). Multi-draw groups with only `opacity < 1` or 2D affine `transform` use `COMPOSITE_FAST_WGSL`. Inactive `:hover` / `:focus` / `:active` rules incur zero GPU cost while idle, and fully transparent media box backgrounds or zero-blur zero-offset shadows are culled before vertex assembly.

## Current verification boundaries

- **2026-09-21 migration validation**: Covered macOS runtime, native app launch, dynamic QPK loading, demo E2E flow, and Windows cross-compile checks; see [Native JavaScriptCore migration validation (2026-09-21)](/docs/en/reviews/native-jsc-migration-2026-09-21).
- **2026-11-21 mobile readiness review**: Covered blur pipelines, atlas budgets, and mobile performance hotspots; see [Native renderer mobile performance review (2026-11-21)](/docs/en/reviews/native-renderer-mobile-performance-2026-11-21).
- **Not yet covered**: Any Windows run, live Linux app runs, and long-session iOS/Android physical-device playtests and release builds. Offscreen GPU readback, compilation checks, and real OS window presentation are separate validation tiers—always test on target hardware before release.

## Export as a native library for parent apps

`quack project build --target native --embedded --all` exports C ABI 1 dynamic and static libraries together with a standalone Cocoa parent-window example. The parent app owns the Metal view, main event loop, and navigation; an isolated Hermes VM receives `open` and `cancel` commands, emits business results, and sends `close` / `closed` once cleanup completes. For configuration, file locking, hash pinning, signing, and input limits, see the Native parent app section of [Embedding exported modules](/docs/en/guides/exported-module) and [Native C ABI 1 SDK](/docs/en/reference/native-sdk). This embedded library target currently builds for the local macOS architecture only (the Editor's private compositor preview does not use this entry) and does not yet provide Windows, Linux, mobile embedded SDKs, or IME input support.
