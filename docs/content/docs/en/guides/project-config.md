---
title: "Project configuration"
description: "Define game identity, icons, and Web, Cocos, Godot, Unity, and Native targets in qua.project.yaml."
order: 2
---

## One manifest per project

Keep a single manifest at the project root: `qua.project.yaml`, `qua.project.yml`, or `qua.project.json`. Auto-discovery fails if multiple manifest files exist at once; remove duplicates or pass an explicit path.

The starter Vue template uses this baseline shape. Referenced icon files must exist on disk:

```yaml
schemaVersion: 1
name: My Story
bundleId: com.example.my-story
version: 0.1.0
home:
  title: My First Story
  shortName: My Story
  lang: en-US
  themeColor: '#fffaf6'
  backgroundColor: '#fffaf6'
icons:
  source: assets/app/icon.png
  favicon: assets/app/favicon.png
targets:
  web:
    enabled: true
    layout: landscape
    devices:
      desktop: true
      pad: true
      phone: true
    pwa:
      enabled: false
```

## Parsed by build tooling

`@quajs/quack/project` reads, normalizes, and validates the manifest. Under Vite, import `quaProject` and `quaWebRuntime` from `virtual:qua-project`. The engine receives only normalized metadata and logical stage settings—it does not parse YAML itself or depend on browser APIs.

```bash
pnpm run project:validate
pnpm run project:doctor
```

Starter templates include both scripts. `project:doctor` checks icons, device support, PWA settings, and Cocos, Godot, Unity, and Native target configs.

## Identity and icons

Keep `bundleId` stable under a domain namespace you control. Before shipping, replace the template placeholder icons with artwork you have permission to distribute, and verify the HTML favicon, Web manifest, and native app icon paths rather than replacing only a README cover image.

## Cocos, Godot, Unity, and Native targets

Enable each target explicitly under `targets`. For Native builds, `targets.native.platforms` in `qua.project.yaml` accepts `macos`, `windows`, `linux`, `ios`, and `android` (with `--platform ios-simulator` selectable at CLI build time when `ios` is configured). The target platform, debug/release profile, `version`, and `buildNumber` determine the output directory. Use `targets.native.build.startupAssets` to separate startup bundles from on-demand verification bundles. If a release directory already contains a manifest from a different build, Quack refuses to overwrite it in place.

Cocos requires `creatorVersion`, `projectDir`, `platforms`, and `build.entry` exporting `bootstrap(services)`. Note the difference between commands: `quack project sync --target cocos` updates only platform configs and icons, whereas `quack project build --target cocos --all` generates a standalone Creator workspace. See [Cocos and Creator workspaces](/docs/en/platforms/cocos) for Hybrid media, static assets, and demo configuration.

Godot configuration lives under `targets.godot` and requires at least `build.entry`, with optional `projectDir`, `layout`, `build.viteConfig`, `build.profile` (`debug` or `release`), [`build.jsEngine`](/docs/en/platforms/godot#choose-the-javascript-engine) (`hermes` by default, or `quickjs`), and `assetTarget`. Running `quack project build --target godot --all` produces the host-architecture GDExtension, the compiled game program, QPK assets, and a standalone Godot project. Godot uses `godot-core-resolver` and currently supports build-time static QPKs only; see [Godot standalone projects](/docs/en/platforms/godot).

Unity configuration lives under `targets.unity` and requires `build.entry`, with an optional `editorVersion` (`6000.3.NfN`, defaulting to `6000.3.28f1`) and the same `build.jsEngine` setting. Running `quack project build --target unity --all` generates a standalone project and local UPM package; see [Unity integration and embedding](/docs/en/platforms/unity).

For all manifest fields and tooling APIs, see the [Quack bundler reference](/docs/en/reference/quack), [Tooling API reference](/docs/en/reference/api/tooling), and [Target platforms](/docs/en/platforms).
