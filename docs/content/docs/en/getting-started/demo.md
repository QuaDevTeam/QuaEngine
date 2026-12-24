---
title: "Run the sample story"
description: "Run Call Me Again Tomorrow from the repository and distinguish content demos from platform verification."
order: 4
---

## Run the Web version

```bash
git clone --recurse-submodules https://github.com/QuaDevTeam/QuaEngine.git
cd QuaEngine
pnpm install
pnpm --dir packages/quaui install --frozen-lockfile
pnpm exec turbo run build --filter=demo^...
pnpm --filter demo dev
```

*Call Me Again Tomorrow* follows sound archivist Rin Kamishiro, recording engineer Mara, and a broadcast that arrives ahead of schedule. The demo shares the same narrative logic, save/load, settings, and backlog foundation across Web, Cocos, Godot, Unity, and Native. Setting `VITE_QUA_OPENING=1` at launch enables the optional opening video and looping animated title screen.

The main menu includes Continue, Start from Beginning, Load, Chapters, and Settings. Completed chapters can be replayed from the chapter start, while unread chapters stay hidden. Inspect `demo/src/game/` directly to see the story branches and engine wiring.

## Open in the standalone editor

```bash
pnpm dev:editor
```

Open the repository's `demo` directory. Once the preview is running, you can read the story beside the script, jump from a source line straight to its step, or select Rehearse Startup (**预演启动流程**) to run through the loading screen, opening video, and title screen in sequence. See [Preview, source seeking, and debugging](/docs/en/editor/preview) and the [workbench development reference](/docs/en/editor/workbench) for details.

## Native and other engine targets

```bash
pnpm dev:native
```

This requires Rust and your OS build toolchain. The native runtime runs scripts on Hermes, whose SDK you build once; see the [Native platform guide](/docs/en/platforms/native) for the command and per-OS dependencies.

Other engine targets are generated through their own build scripts:

- Godot uses a standalone GDExtension host. On macOS, [build the Hermes SDK](/docs/en/platforms/godot#choose-the-javascript-engine) first. Run `pnpm --dir demo build:godot` followed by `pnpm --dir demo run:godot`; see the [Godot guide](/docs/en/platforms/godot).
- Cocos Creator workspace generation and builds are covered in the [Cocos guide](/docs/en/platforms/cocos).
- The initial Unity 6.3 LTS project and UPM package can be generated with `pnpm --dir demo build:unity`; see the [Unity guide](/docs/en/platforms/unity).

## Verification scope and asset rights

The demo shows how content and multi-target pipelines fit together while the story and staging are still under active development. Passing a Web flow check, native GPU readback, a live OS window run, or frame-by-frame cross-platform parity each tests a different layer—passing one does not imply the others are verified.

You may build and run the game locally to evaluate or demonstrate QuaEngine under the [Demo license](https://github.com/QuaDevTeam/QuaEngine/blob/main/demo/LICENSE). It covers game-specific code, narrative, characters, audiovisual work, icons, production files and those materials in exports. Reuse, adaptation, public hosting, distribution and model training require separate permission. See [Licensing and brand](/docs/en/project/license).
