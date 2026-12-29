---
title: "Preview, source seeking, and debugging"
description: "Run Web or macOS Native preview, seek script steps, and inspect elements, storage, audio intent, and performance."
order: 9
---

## Run and switch targets

Select Web or Native in the preview toolbar. Press `F5` to launch or restart, and `Shift+F5` to stop. The workbench saves open documents and verifies dependencies first, stopping if any file has a save conflict. Web runs `dev:web` or `dev`, while Native runs `dev:native`. Switching targets shuts down the previous backend and does not migrate live game state across runtimes.

Native layer embedding currently supports macOS only and requires Rust/Cargo, Xcode Command Line Tools, a staged Hermes AOT SDK (`python3 packages/native/sdk/prepare-hermes-aot.py .local/hermes-aot`, or `QUA_HERMES_AOT_SDK_DIR` outside the repository), and the project's Editor preview protocol. Interaction currently focuses on pointer input; keyboard/IME, scroll wheel, and independent viewport resizing are not yet fully wired. Windows and Linux report unsupported embedding rather than falling back to screenshot transport.

Cocos, Godot, and Unity use generated projects and their own host toolchains. See the [platform guides](/docs/en/platforms).

## Rehearse loading, the intro, and the menu

Select Rehearse Startup (**预演启动流程**) in the preview toolbar's launch selector, press `F5`, and open Scene Debugging (**场景调试**). In the Demo, you can follow resource preparation, the opening scene, and the main menu with its looping video background. The panel shows the engine's current scene, return stack, and video asset. A loading task that reports a fraction displays a percentage, while a task with only a phase displays an indeterminate indicator.

Project Default (**项目默认**) follows the game's existing entry (the launch selector offers Project Default / **项目默认** and Rehearse Startup / **预演启动流程**). During an editor preview (`VITE_QUA_EDITOR_PREVIEW=1`), a project can read `import.meta.env.VITE_QUA_EDITOR_LAUNCH`: `startup` requests the project's optional bootstrap, while seeking via To Cursor (**到光标**) automatically passes `script` to jump straight into story debugging. The project chooses the destination after loading.

## Seek, step, and reload

Place your cursor on a dialogue line or choice and click To Cursor (**到光标**) or press `Ctrl/Cmd+Alt+Enter` (or right-click and choose Run to This Line / **运行到此行**). The editor saves first and jumps to the compiler's matching step index. `F10` advances one waiting step; when execution hits a choice, click an option in the preview to continue.

Projects register a recoverable baseline and script factories so seeking can reset to that baseline and replay the target `.qs` file sequentially. It does not guess branch variables from earlier chapters, so prepare an appropriate development baseline when your scene depends on prior state.

Saving a `.qs` file reloads the preview and tries to restore the current step. If the step was removed or no longer matches, playback restarts from the top of the file; deleting the file returns to project startup. Web refreshes the browser session, while Native rebuilds the app bytecode and QPK and restarts its process. Changes to engine packages or Rust code still require a normal rebuild.

## Popout, fullscreen, and mute

Preview in Separate Window (**在独立窗口中预览**), Fullscreen Preview (**全屏预览**), and Return to Editor (**返回编辑器**) in the popout header all preserve the active game session; closing the popout window automatically redocks it, and `Escape` exits fullscreen. The speaker button mutes preview audio across restarts, target switches, and hot reloads for the duration of the editor session without altering your game's volume settings or audio timeline.

## Inspector and scene debugging

Inspector (**检查器**) shows the live Web DOM or Native QUI hierarchy along with properties, bounds, and computed styles. You can filter, collapse nodes, navigate by keyboard, or refresh manually. It is a read-only structural inspector, not a full Chrome DevTools or style editor. Node attribute summaries prioritize QuaUI provenance attributes (`data-qua-surface-key`, `data-qua-package-id`, `data-qua-slot`, `data-qua-action`) so you can trace which runtime package owns a dynamic surface or slot item.

Web Scene Debugging logs executed dialogue and `voice`, `BGM`, `SFX`, and `ambient` intent intervals. You can single-step, toggle auto or manual reading, or replay a selected line. Active tracks also display spatial placement, room acoustics (for example `房间 5m/0.4s` for room size and decay time), and active live effects with their current parameter values (for example `音效 weak-signal signal 0.40`). Intent intervals represent scripted durations rather than decoded audio waveforms, and pausing auto-read does not freeze already-dispatched actions. See [edit from the running scene](/docs/en/editor/authoring#edit-from-the-running-scene) for source property picking.

## Storage and resources

Storage (**存储**) inspects the active session: Web shows Local Storage, Session Storage, IndexedDB, and Cache Storage; Native shows engine saves, Host namespaces, mounted QPKs, and resident resources. When the preview runtime is connected, Storage also lists four engine state tables: `engine:scopes`, `engine:runtime-packages`, `engine:disabled-targets`, and `engine:faults`. You can filter, paginate, inspect JSON, raw text, or bounded hex previews, and copy values. Green rows highlight resources currently resident in memory.

Web previews run in a temporary isolated partition that clears on stop, and Native development preview sessions also use session-only `MemoryBackend` and `InMemory Host` storage (packaged standalone Native builds persist saves and settings to the app's private data directory via `resolveNativeProductStorage`). Hover over a storage source to see its backend type, and do not rely on temporary preview storage for real game saves.

Web resource inspection requires injecting the project's resource-query callback (handle counts, references, and estimated bytes exclude browser-internal caches and GPU memory), and Native engine-save inspection requires the development runtime. Stopping or replacing a session clears previous entries.

## Runtime packages debugging

While a Web preview session is running, open the **Runtime Packages** (**运行时包**) bottom panel to inspect mounted Runtime QPKs, active QuaUI overlays, scopes, disabled targets, and fault records, and run live preview actions:

- Choose a local QPK file or enter a URL or base64 payload, or run an in-place upgrade on an existing package;
- Disable a package or enable a target listed under disabled targets;
- Wake dormant packages or evict dormant packages under a residency threshold;
- Simulate and clear package faults to verify Fault Boundary recovery;
- Inspect the current engine context under either `full` or `player-safe` disclosure (player-safe export omits private scopes).

## Performance and logs

Performance (**性能**) graphs the last 60 seconds of FPS, frame intervals, CPU/RSS usage, and available GPU telemetry. Web FPS tracks `requestAnimationFrame` callbacks; Native FPS tracks submitted frames, and draw calls include composition, shadow, and blur passes. CPU covers the preview rendering process (100% per logical core). System GPU utilization and process allocations come from different scopes, and unavailable metrics display `—`.

Debug Console (**调试控制台**) collects runtime and dependency logs along with error details; use the integrated terminal for interactive commands. When something breaks, check the first error and its source location, then follow [troubleshooting](/docs/en/editor/troubleshooting).
