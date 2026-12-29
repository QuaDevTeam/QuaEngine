---
title: "Core engine concepts"
description: "How scenes, steps, view projections, the pipeline, and QPK packages work together to run a visual novel."
order: 3
---

## How a click advances the next line

1. QuaScript compiles into executable `GameStep[]` arrays that scenes and the engine step through.
2. The active step writes characters, dialogue, choices, and audio intent into engine-owned state.
3. The engine publishes a readonly view projection through `@quajs/pipeline`.
4. The renderer draws that projection on screen and sends player intents back on click or key press.
5. The engine handles the intent and decides whether to advance, jump, or open an overlay.

Renderers may hold transient details such as DOM nodes, textures, animation handles, or hover focus, but they never keep their own copy of story progress. Keeping all authoritative state in the engine ensures save/load, replay, and multi-target playback stay consistent.

## Key terms

| Term | Role | Owned by |
| --- | --- | --- |
| Scene | Scene lifecycle and narrative entry point | Engine / `SceneManager` |
| `GameStep` | Awaitable dialogue, action, or choice step | QuaScript compiler / TypeScript |
| View projection | Readonly snapshot of what should appear on screen | Engine / Store |
| Pipeline | Single event channel for engine updates and player intents | `@quajs/pipeline` |
| Renderer | Projects state into visuals, UI, and audio | Web / Cocos / Godot / Unity / Native |
| QPK | Asset or runtime content package built by Quack | Quack / QuaAssets |
| `RuntimeContentManager` | Dynamic package activation, dependency checks, save checks, and guarded unload | Engine |

## Logical stage and screen fit

The landscape preset uses a `1920 × 1080` logical stage; the portrait preset uses `1080 × 2340`. Character positions, background offsets, and animation tracks are authored in these logical coordinates. Renderers scale the stage uniformly to fit and center inside the container, adding black bars when aspect ratios differ instead of cropping or stretching the composition.

Keep dialogue, choices, and other primary interactive UI inside the safe area. Device pixel ratio (DPR), measured window size, and OS safe-area insets are renderer projection details only and are never written back into story state. See [Logical stage and screen adaptation](/docs/en/design/mobile-rendering-adaptation).

## One build target at a time

Your scenes, state, and feature plugins stay platform-neutral while Quack injects exactly one target runtime—Web, Cocos, Godot, Unity, or Native—per build, keeping other platforms' bootstrap code out of the bundle. See [Platform comparison](/docs/en/platforms) for target capabilities.

Shared UI and media runtimes are provided across targets by three companion ecosystem submodules: **[QuaUI](https://ui.quaengine.com/en/)** (TSX/QUI and QSS surfaces), **[QuaAudio](https://github.com/QuaDevTeam/QuaAudio)** (lossless and spatial VBR audio codec + solid audio banks), and **[QuaLix](https://qualix.quaengine.com/en/)** (lossless RGBA, VBR/CBR, and HDR10 game video). See the full layered system diagram in [Architecture and design](/docs/en/design).

Next, read [Run the sample story](/docs/en/getting-started/demo), [Feature plugins](/docs/en/plugins), [Runtime QPK packages](/docs/en/guides/runtime-packages), or the [API Reference](/docs/en/reference/api).
