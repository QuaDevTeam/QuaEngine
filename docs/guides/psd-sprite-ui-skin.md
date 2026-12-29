# PSD Sprite and UI Skin Authoring

QuaEngine supports build-time PSD/PSB import for character sprites and Unity-style 9-slice UI skins. The importer produces normal QuaAssets entries, so the same files work in static QPK builds and runtime QPK packages.

## Character Sprites

Put character PSD/PSB sources under:

```text
assets/characters/<family>/<source>.psd
assets/characters/<family>/<source>.psb
```

Visible raster layers and groups are exported as PNG files under `characters/<family>/`. Layers named `base`, `sprite`, or `default` become the base sprite. Other visible exportable layers become expression assets and are collected into `characters/<family>/sprite.manifest.json`.

Example output:

```text
characters/alice/base.png
characters/alice/happy.png
characters/alice/sprite.manifest.json
```

A physical `assets/characters/<family>/sprite.manifest.json` on disk is authoritative. When it exists, the importer still exports PSD layers, but it does not generate a replacement manifest.

## UI Skins

Put UI skin `.psd` or `.psb` sources either directly under the theme folder or inside a per-skin folder named `source`, `skin`, `sprite`, or `states`:

```text
assets/ui/<theme>/<skin>.psd
assets/ui/<theme>/<skin>.psb
assets/ui/<theme>/<skin>/source.psd
assets/ui/<theme>/<skin>/source.psb
assets/ui/<theme>/<skin>/{skin,sprite,states}.{psd,psb}
```

Visible layers named `default`, `hover`, `pressed`, `disabled`, and `selected` become skin state PNGs:

```text
ui/default/button/default.png
ui/default/button/hover.png
ui/default/button/pressed.png
```

Author a single `assets/ui/<theme>/ui-skin.json` per theme (a per-skin `assets/ui/<theme>/<skin>/ui-skin.json` is also supported, though one theme-level file keeps every control for that theme in a single generated `ui/<theme>/ui-skin.manifest.json` bundle entry):

```text
assets/ui/default/ui-skin.json
```

When standard state PNGs (`default.png` or `base.png`, plus `hover.png`, `pressed.png`, `disabled.png`, `selected.png`) exist under `assets/ui/<theme>/<skin>/`, the importer infers `base` and `states` automatically. Explicit `base` or `states` entries in `ui-skin.json` are optional overrides:

```json
{
  "family": "default",
  "skins": {
    "button": {
      "slice": { "top": 4, "right": 4, "bottom": 4, "left": 4 },
      "mode": "sliced",
      "fill": true,
      "contentInsets": { "top": 8, "right": 12, "bottom": 8, "left": 12 }
    }
  }
}
```

The generated manifest is:

```text
ui/<theme>/ui-skin.manifest.json
```

`slice` is explicit by design. The importer does not infer 9-slice margins from image pixels. A physical `assets/ui/<theme>/ui-skin.manifest.json` on disk wins over generated output.

## Runtime Projection

Skin selection is projected through `view.plugins.ui`, not renderer-owned state:

```ts
view.plugins.ui = {
  themeId: 'default',
  defaults: {
    button: 'button',
    panel: 'panel',
    input: 'input',
    tab: 'tab',
    toggle: 'toggle',
  },
}
```

Controls may override the default:

```ts
choice.presentation = { skinId: 'button' }
view.ui.overlays = {
  settings: { open: true, skinId: 'panel' },
}
```

Web rendering uses CSS `border-image` plus `contentInsets` padding, while the Native wgpu renderer and the shared scene renderer (`@quajs/renderer-scene` for Cocos, Godot, and Unity) draw 9-slice meshes and apply `contentInsets` from the same `ui-skin.manifest.json` projection. Hover, pressed, focus, disabled, and selected states stay transient in the renderer; they are never authoritative engine state.

## PSD Support Boundaries

The current importer supports raster layers, groups, order, opacity, offsets, blend modes, and masks. Text layers, smart objects, and adjustment layers should be rasterized before import, or represented by exported raster layers. Runtime atlas 9-slice and Photoshop-perfect full feature emulation are intentionally out of scope.

All generated assets must continue through Quack/QPK packaging. Do not ship generated PSD sprites or UI skins through loose runtime resource pushes.
