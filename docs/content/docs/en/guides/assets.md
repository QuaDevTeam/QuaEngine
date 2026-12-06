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
  backgrounds/
  characters/
  audio/
  fonts/
  app/
```

These directory names are project conventions rather than hardcoded paths. Scripts reference asset IDs, and Quack configuration controls which files enter each bundle. Do not bundle unreviewed drafts under `.generated` or local credentials.

## Platform split

Core asset APIs operate on raw bytes. Browser `fetch`, IndexedDB, `Blob`, and object URLs live in `@quajs/assets-web`. Node filesystem I/O and compression live in `@quajs/assets-node`. Unit tests can use `@quajs/assets-memory`. Cocos, Native, and shared scene targets (Godot and Unity) use `@quajs/assets-cocos`, `@quajs/assets-native`, and `@quajs/scene-runtime/assets`.

## Pre-build asset checks

Before bundling, verify filename casing, file extensions, and bundle IDs against your script references. Confirm that font files cover every glyph your target language requires, and avoid oversized single textures that exhaust mobile memory. Test audio codecs and video containers directly on each target platform.

Preloading cuts wait times, but do not keep every object URL, decoded image, or audio handle alive indefinitely. Once the active view projection no longer references an asset, the renderer should release its implementation resources.

## Updating assets vs. adding content

Use the patch flow when updating an existing bundle. Use side-by-side Runtime QPK packages when adding new chapters, scripts, plugins, or dynamic asset capabilities. Do not add a loose single-resource push path for AI-generated content.

Dynamic mounting also depends on target host support. Godot currently accepts build-time static QPKs only, so content changes require regenerating the project; see [Godot standalone projects](/docs/en/platforms/godot).

For APIs and bundler configuration, see [QuaAssets](/docs/en/reference/assets), [Quack](/docs/en/reference/quack), and [Asset loading scene](/docs/en/plugins/asset-loading).
