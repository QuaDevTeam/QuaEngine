---
title: "Target platforms"
description: "Compare Web, Cocos, Godot, Unity, and Native runtimes, build entry points, and current verification boundaries."
collapsed: true
order: 5
---

## Platform comparison

| Platform | Implementation | Recommended starting point | Current boundaries and notes |
| --- | --- | --- | --- |
| Web | DOM / WebAudio + thin Vue, React, and Svelte adapters | Default Vue scaffolder | Subject to browser security policies and autoplay restrictions |
| Cocos | Cocos renderer + Creator Host + shared QuaUI (QUI/TSX) | Generate a standalone Creator workspace from the demo | Based on local Creator 3.8.8 Web and macOS builds; optional generic host capabilities fall back automatically |
| Godot | Godot 4.7 API + Rust GDExtension / Hermes (optional QuickJS) + shared scene projection | Generate a standalone Godot project from the demo | Verified on macOS first; static QPK only; Windows and Linux require local testing |
| Unity (initial adaptation) | Unity 6.3 LTS + Rust / Hermes (optional QuickJS) + shared scene projection | Generate a project or install the UPM package | Real Unity Editor, Player, and IL2CPP validation is still pending |
| Native | Rust + Hermes + wgpu + QuaUI | Repo demo or Native toolchain | Supports macOS and mobile target builds; Windows, Linux, and mobile device testing are still required |

The project scaffolder currently ships a built-in Vue starter template; React and Svelte renderer adapters are already available in the repository, with dedicated starter templates planned.

See [Host versions and compatibility](/docs/en/platforms/compatibility) for exact host versions, minimum loader requirements, and current verified targets. See [Unity adaptation and UPM embedding](/docs/en/platforms/unity) for the Unity 6.3 LTS target and UPM package details. If you plan to embed QuaEngine inside an existing application, start with [Embedding in existing apps](/docs/en/guides/embedding).

## What is shared across platforms

QuaScript scripts, scene flow, story state, asset identity, save dependencies, and feature plugins are reused across targets. Cocos, Godot, and Unity also share `@quajs/renderer-scene` and `@quajs/scene-host` to project the same UI authored with the standalone [QuaUI](https://ui.quaengine.com/) submodule (`packages/quaui`, QUI/TSX and QSS) onto each host. DOM nodes, object URLs, WebAudio unlocking, Cocos/Godot nodes, Unity uGUI components, and wgpu textures stay inside each platform's own implementation layer rather than leaking into engine core.

Native, Godot, and Unity all run scripts as Hermes bytecode by default (Godot and Unity can also opt into QuickJS via `build.jsEngine: 'quickjs'`), so a game behaves consistently across targets. Web and Cocos use the JavaScript engine of their platform. Whether dynamic Runtime QPK loading is available at runtime depends on what the target host exposes: Godot, Unity, and generated Creator workspaces currently accept build-time static QPKs only and reject dynamic packages and executable modules.

## One artifact, one target core

Packaging starts from the active platform resolver. Project dependency graphs, renderer sub-entries, and the emitted `target-bundle-manifest.json` must exclude core modules belonging to every other target. Web, Cocos, Godot, Unity, and Native are five mutually exclusive target families—do not bundle every startup shell together and expect a bundler to tree-shake the inactive ones later.

Continue by target: [Web](/docs/en/platforms/web), [Cocos](/docs/en/platforms/cocos), [Godot](/docs/en/platforms/godot), [Unity](/docs/en/platforms/unity), or [Native](/docs/en/platforms/native).

To compare real audio, video, and numeric animation support on Cocos across production Web, Creator Web, and Cocos macOS, see [Cocos audio, video, and animation parity](/docs/en/platforms/cocos-media).
