# @quajs/plugin-sprite

Sprite tooling package for QuaEngine. It provides sprite manifest contracts, expression diff resolution helpers, UI skin manifests, Quack asset generation integration, and Vite dev HMR helpers.

This package is a feature/build package rather than an engine state plugin. Character and UI skin selection state belongs to engine/character projections, while Web, Native wgpu, and shared scene renderers (Cocos, Godot, and Unity) resolve sprite layers and 9-slice UI skin manifests as transient projection resources.

## Entries

| Entry                            | Purpose                                                   |
| -------------------------------- | --------------------------------------------------------- |
| `@quajs/plugin-sprite`           | Contracts and helper exports                              |
| `@quajs/plugin-sprite/contracts` | Sprite manifest, expression, atlas, and UI skin contracts |
| `@quajs/plugin-sprite/build`     | Quack plugin for derived sprite asset generation          |
| `@quajs/plugin-sprite/vite`      | Vite plugin for dev VFS synthetic sprite assets and HMR   |

Renderer entries: `@quajs/renderer-{web,vue,react,svelte}/plugins/sprite` (Web DOM & framework adapters) and `@quajs/renderer-{cocos,godot,unity}/plugins/sprite` (scene hosts; Native wgpu resolves `sprite.manifest.json` and 9-slice `ui-skin.manifest.json` directly from QPK bytes).

## Sprite Layout

Character sprite assets usually live under `assets/characters`.

```text
assets/characters/unit7/
  base.png
  expressions/
    neutral.png
    alert.png
  sprite.manifest.json
```

Minimal manifest:

```json
{
  "version": 1,
  "family": "unit7",
  "base": { "asset": "unit7/base.png" },
  "expressions": {
    "neutral": {
      "layers": []
    },
    "alert": {
      "layers": [
        { "asset": "unit7/expressions/alert.png", "zIndex": 10 }
      ]
    }
  }
}
```

Expression layers can specify offsets, z-index, opacity, masks, blend mode, anchors, scale, rotation, visibility, fallback assets, and atlas frames.

## UI Skins

UI skins live under `assets/ui/<theme>/` (authored via `ui-skin.json` + state PNGs/PSDs or a physical `ui-skin.manifest.json`) and define 9-slice or tiled control assets:

```json
{
  "version": 1,
  "family": "ui/demo",
  "skins": {
    "button": {
      "base": { "asset": "button/default.png" },
      "slice": { "top": 12, "right": 12, "bottom": 12, "left": 12 },
      "states": {
        "hover": { "asset": "button/hover.png" },
        "disabled": { "asset": "button/disabled.png", "opacity": 0.5 }
      }
    }
  }
}
```

## Quack Integration

```ts
import { createSpriteQuackPlugin } from '@quajs/plugin-sprite/build'

export default {
  plugins: [
    createSpriteQuackPlugin({
      generateMissingManifests: true,
    }),
  ],
}
```

The Quack plugin can generate derived sprite assets and missing manifests during asset collection.

## Vite Integration

```ts
import { createSpriteVitePlugin } from '@quajs/plugin-sprite/vite'

export default {
  plugins: [
    createSpriteVitePlugin({
      source: 'assets',
      devVfsBase: '/@qua-assets',
    }),
  ],
}
```

The Vite plugin adds synthetic sprite records to the dev VFS manifest and emits `qua-assets:update` HMR events when derived sprite assets change.

## Runtime Boundary

Sprite and UI skin manifests are asset metadata. They do not create authoritative character or UI state. Character visibility, position, expression selection, transitions, and active UI themes/skin overrides are engine-owned projections consumed across Web (`border-image` + `contentInsets`), shared scene renderers (`@quajs/renderer-scene` on Cocos, Godot, and Unity), and Native wgpu 9-slice and layered sprite drawing.
