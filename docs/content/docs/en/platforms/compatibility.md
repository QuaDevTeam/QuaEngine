---
title: "Host versions and compatibility"
description: "Build baselines, exported host requirements, verified platforms, and Unity 6.3 LTS acceptance boundaries."
order: 7
---

## Current baseline declarations

The table below reflects repository configuration as of **2026-11-30**. Each baseline identifies the host environment targeted by the code and generators; actual platform coverage depends on recorded runs on real targets. Having a newer third-party SDK installed locally does not imply QuaEngine compatibility.

| Environment / Target | Version requirement or build baseline | Current verification boundary |
| --- | --- | --- |
| Source toolchain | Node.js **22.12+**, pnpm **12.3.4**, including the `packages/quaui` submodule | CI runs on Node 22; fresh checkouts must also install `packages/quaui` dependencies |
| Web | Vite 8, TypeScript 6; Vue 3, React 19, Svelte 5 adapters | Exact dependency versions live in the lockfile; other host framework versions require self-testing, and SSR mounts client-side only |
| Cocos | **Creator 3.8.8** generator config and native media artifacts | Current workspace baseline; compatibility across all 3.x or newer majors is not promised, and Web/macOS runs do not qualify Android/iOS |
| Godot | **Godot 4.7 API**, godot-rust **0.5.5**, rquickjs **0.12.1** or the [pinned Hermes](/docs/en/platforms/godot#choose-the-javascript-engine) | GDExtension declares minimum 4.7; newer 4.x minors need regression checks, and Godot 5 is unsupported. Initial verification covers macOS only; Windows/Linux require local builds and runs |
| Native | `Cargo.lock`-pinned crates, standalone `packages/quaui` submodule, macOS 11.0+ / iOS 15.4+ / Android API 28+ (Vulkan 1.1) | `.app` and C ABI 1 library exports target the local macOS architecture; Windows/Linux and standalone iOS/Android packages still need device testing |
| Unity | **6.3 LTS / 6000.3.x**, default project pinned to **6000.3.28f1** | Initial desktop adaptation; native plugin and contract tests are separate from Unity Editor, Player, and IL2CPP acceptance, which remain pending |

Godot, Cocos, Unity, and Native library outputs include `qua-host-compatibility.json` describing the declared SDK line, build-host OS/architecture, and remaining runtime acceptance items. Creator workspaces currently accept 3.8.8 only; Godot declares support for 4.7.x, while 4.8 or 5.x require separate adaptation.

The minimum version in Godot's `.gdextension` file and feature tags in `project.godot` are loader baselines, not proof that every newer release has been tested. Built native libraries also target only the build host's OS and CPU architecture—cross-OS distribution requires rebuilding on each target platform with matching export templates. Likewise, upgrading Cocos requires re-validating engine profiles, native media artifacts, asset import metadata, and CLI behavior together rather than editing a version string alone.

## Recommended handoff records for exported projects

When handing off or maintaining exported projects, keep a record listing: QuaEngine version and source commit, exact target SDK version, minimum loader version, tested SDK versions, build-host OS and CPU architecture, build profile, Rust or native compiler versions, export template and SDK dependencies, QPK identity and hashes, acceptance date, and known uncovered items. Treat project configuration and lockfiles as the source of truth for actual dependencies; `target-bundle-manifest.json` proves target-core isolation and bundle dependencies, not an SDK test matrix.

Keep compatibility notes inside the generated project README and handoff log in sync with the generator. Whenever a third-party SDK changes, rebuild native bridges, re-import assets, repackage, and re-test input, fonts, audio/video, saves, exit, and unload in a real window before expanding claimed support. See [Third-party dependency maintenance](/docs/en/project/dependencies) for the full upgrade workflow.

## Unity version declarations

Running `quack project build --target unity --all` produces both a standalone test project and an embeddable UPM package. `targets.unity.editorVersion` must be a stable `6000.3.NfN` version string; the generated project pins that exact version in `ProjectVersion.txt`, the UPM manifest declares compatibility with the 6000.3 line, and `qua-host-compatibility.json` records the initial adaptation scope and native plugin OS/CPU architecture. A real `Packages/packages-lock.json` appears only after Unity imports the project for the first time—the generator does not fabricate SDK lockfiles.

Because this is an initial Unity 6.3 LTS adaptation, **real Unity Editor and Player acceptance has not been run yet**. Current Rust/C ABI and generator tests run the generated program in the real native plugin with a recording draw bridge to check protocol and lifecycle behavior, which cannot replace C# compilation, uGUI verification, IL2CPP builds, or device media testing—see [Unity adaptation and UPM embedding](/docs/en/platforms/unity). Unity's official [Unity as a Library](https://docs.unity.com/en-us/engine/6000.3/manual/platform-specific/cross-platform-features/unityasa-library) feature embeds Unity itself inside a native app and is distinct from installing this UPM module.

File ownership between the standalone project and the UPM package stays strictly separated: existing Unity apps install only the exported UPM package and attach `QuaEngineHost`. Only standalone generated projects containing `.qua-generated.json` allow the Editor helper to auto-create the starter scene and settings, so parent `ProjectSettings`, `Packages`, and exit logic are never overwritten.

To integrate QuaEngine as a module inside an existing product, continue with [Embedding in existing apps](/docs/en/guides/embedding).
