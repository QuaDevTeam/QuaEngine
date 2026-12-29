---
title: "Building and releasing"
description: "Build target artifacts, configure CSP and signing checks, and validate releases on target systems."
order: 7
---

## Web template

```bash
pnpm typecheck
pnpm run project:validate
pnpm run project:doctor
pnpm run assets:build
pnpm build
```

Serve and inspect the production output rather than testing only against the Vite dev server. Check subpaths, asset manifests, QPK downloads, console output, and caching. At minimum, walk through starting the story, making a choice, saving, reloading to restore state, and changing settings.

## Security headers

The Vue template generates hash-based CSP and SRI metadata by default. Configure your host's `Content-Security-Policy` response header from `dist/qua-security/csp.txt` and keep the generated integrity attributes intact. Sign production Runtime QPK packages, register the verification public key, and keep private keys inside your build environment.

Do not grant `script-src blob:` unless you explicitly enable the Blob module fallback. Set `webSecurity.csp.allowWebAssembly: true` only when the game uses [live audio effects](/docs/en/plugins/audio#live-effects); without it, they play as clean sound. See the [Web security guide](/docs/en/security/web-security) for details.

## Cocos, Godot, Unity, and Native

Each release artifact includes only the active target core family; packagers, installers, and startup shells read the emitted `target-bundle-manifest.json`. Clean cross-platform compilation does not guarantee runtime parity. Test window presentation, fonts, input, audio, saving, and shutdown cleanup on each target system before shipping.

For Cocos, generate the standalone workspace first, then pass `qua-build/<platform>.build.json` to Creator's `configPath` option (Creator CLI exits with code 36 on success). On macOS, run `stage=make` as well and launch the `.app` bundle to verify the startup scene. The repository demo script copies the workspace into an isolated import directory, updates the output directory only after verification passes, and preserves the previous working artifact on failure; see [Cocos and Creator workspaces](/docs/en/platforms/cocos). Turn off `buildOptions.debug` before release and re-test startup and assets. Passing debug media tests does not cover signing, notarization, or store review.

For Godot, run `quack project build --target godot --all` to generate the standalone project and set `targets.godot.build.profile` to `release` for production builds. The compiled GDExtension library matches the build host's OS and CPU architecture only, and exporting the final app requires matching Godot export templates and presets. Rebuild on the target OS and verify QPK loading, save persistence, and cleanup before signing or distributing. Godot currently supports build-time static QPKs only; see [Godot standalone projects](/docs/en/platforms/godot).

For Unity, run `quack project build --target unity --all` to generate a Unity 6.3 LTS standalone project and local UPM package, then verify import, C# compilation, Play Mode, and Player or IL2CPP builds in the pinned Unity Editor version; see [Unity integration and embedding](/docs/en/platforms/unity).

For Native, besides macOS `.app` bundles and the C ABI 1 shared library, Quack packages portable Windows and Linux desktop directories (executable plus adjacent `resources/`) as well as `ios`, `ios-simulator`, and `android` builds with target-specific textures. Real-device testing, code signing, and notarization remain required before distribution; see the [Native platform guide](/docs/en/platforms/native) and [Native runtime and mobile stack](/docs/en/reference/native-stack).

## Versioning and updates

Pin engine dependencies and content versions at release time so entry manifests never point at mismatched QPK bundles. Whenever the native runtime version changes, regenerate JS bundles, QPK assets, and host manifests together. If a target `release` directory already holds a manifest from a different build, Quack refuses to overwrite it—bump the version or `buildNumber` instead.

## Pre-release content checks

Replace placeholder engine icons with artwork you have permission to distribute, and verify licensing for every image, audio file, and font in your project. Engine code (Apache-2.0), Editor source (MPL-2.0), demo creative assets, and reserved brand assets follow different terms; see [Licensing and brand](/docs/en/project/license).

For local preview and static deployment of the documentation site itself, see [Maintaining and deploying the docs](/docs/en/project/documentation).
