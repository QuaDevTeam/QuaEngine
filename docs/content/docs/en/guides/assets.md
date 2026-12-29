---
title: "Asset workflow"
description: "Preview raw assets during development and ship verifiable QPK bundles with Quack and QuaAssets."
order: 1
---

## Three asset stages

During development, Vite VFS serves raw source files directly so edits appear immediately. At build time, Quack discovers assets, extracts metadata, and writes QPK or ZIP bundles. At runtime, QuaAssets reads bundle bytes while platform adapters handle caching, fetching, decoding, and rendering handles.

## Directory layout

```text
assets/
  images/
    backgrounds/
    cg/
  characters/
  audio/
    bgm/
    voice/
    sfx/
  video/
  fonts/
  data/
  app/
```

`images/`, `characters/`, `audio/`, `video/`, `fonts/`, `scripts/`, and `data/` are top-level asset-domain directories: both the dev VFS and Quack classify assets by these folders and strip the top-level domain prefix from script-facing asset keys. For example, `assets/images/backgrounds/station.png` is referenced as `'backgrounds/station.png'` in `@SetBackground`, `assets/characters/alice/base.svg` as `'alice/base.svg'`, and `assets/audio/bgm/night.ogg` as `'bgm/night.ogg'` in `@PlayBGM`. `assets/app/` holds application icons referenced by `qua.project.yaml`. Never bundle unreviewed drafts under `.generated` or local credentials.

## Effects on raw recordings

Keep raw recordings outside `assets/`, for example in `sound/raw/`, and let Quack render phone, radio, tape, or your own effects into the files that the game plays:

```yaml
# audio.effects.yaml
source: sound/raw
output: assets/audio
files:
  voice/call-*.wav: phone
```

Run `quack audio process` before bundling. Raw files are only read, every target plays the same result, and a second run renders only what changed. Besides the built-in steps, an effect can run your own JavaScript or TypeScript function or any external program. The command needs `ffmpeg`.

See the [Quack reference](/docs/en/reference/quack#sound-effects-on-raw-files) for all steps, or compare effects by ear in [Voice Studio](/docs/en/editor/authoring#try-effects-on-raw-recordings). When a sound has to change during play, use a [live effect](/docs/en/plugins/audio#live-effects) instead.

## Platform split

Core asset APIs operate on raw bytes. Browser `fetch`, IndexedDB, `Blob`, and object URLs live in `@quajs/assets-web`. Node filesystem I/O and compression live in `@quajs/assets-node`. Unit tests can use `@quajs/assets-memory`. Cocos, Native, and shared scene targets (Godot and Unity) use `@quajs/assets-cocos`, `@quajs/assets-native`, and `@quajs/scene-runtime/assets`.

## Pre-build asset checks

Before bundling, verify filename casing, file extensions, and bundle IDs against your script references. Confirm that font files cover every glyph your target language requires, and avoid oversized single textures that exhaust mobile memory. Test audio codecs and video containers directly on each target platform.

Preloading cuts wait times, but do not keep every object URL, decoded image, or audio handle alive indefinitely. Once the active view projection no longer references an asset, the renderer should release its implementation resources.

## Updating assets vs. adding content

Use the patch flow when updating an existing bundle. Use side-by-side Runtime QPK packages when adding new chapters, scripts, plugins, or dynamic asset capabilities. Do not add a loose single-resource push path for AI-generated content.

Dynamic mounting also depends on target host support. Godot and Unity currently accept build-time static QPKs only, so content changes require regenerating the project; see [Godot standalone projects](/docs/en/platforms/godot) and [Unity integration and embedding](/docs/en/platforms/unity).

For APIs and bundler configuration, see [QuaAssets](/docs/en/reference/assets), [Quack](/docs/en/reference/quack), and [Asset loading scene](/docs/en/plugins/asset-loading).
