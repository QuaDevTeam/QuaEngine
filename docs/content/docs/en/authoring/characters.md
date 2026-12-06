---
title: "Characters and sprites"
description: "Separate character identity, dialogue, sprites, and stage visibility so characters appear only when scripted."
order: 3
---

## Character identity vs. on-screen appearance

`@quajs/character` provides APIs for character definitions, dialogue, sprites, expressions, positioning, and visibility. A character profile can declare a stable ID, display name, aliases, avatar, default sprite, and expression map.

Having a line of dialogue does not automatically place a character on stage. Narration, recordings, phone calls, and off-screen voices should appear on stage only when the script explicitly shows them. The Editor's [Character editor](/docs/en/editor/character) indexes project characters and sprite manifests.

## Showing a character

The asset path below must exist in the project's asset bundle, and character decorators must be enabled in your compiler configuration.

```qs
@ShowCharacter('Alice', {
  sprite: 'alice/base.svg',
  position: { x: 960, y: 640 },
  layer: 1
})
Alice: This time, I want to stand a little closer to the window.
```

`x` and `y` use logical stage units, not browser pixels. The default landscape stage is `1920 × 1080`. Check sprite pivot points, scaling, and bottom alignment against your asset export conventions—do not assume a desktop screenshot predicts how a sprite fits on mobile.

## Expressions and layered sprites

Sprite manifests organize base sprites, expression variants, layers, and UI skins. At runtime, assets are resolved through the manifest rather than keeping PSD layer data in private renderer state.

See the [Sprite and UI skin plugin](/docs/en/plugins/sprite) and [PSD sprite and UI skin authoring](/docs/en/guides/psd-sprite-ui-skin) for asset preparation and variant naming. For movement, opacity changes, or chained expression swaps, use the [Animation plugin](/docs/en/plugins/animation) and [Animation editor](/docs/en/editor/animation).

## Saves, backlog, and dynamic packages

Character position and visibility come strictly from engine projections. Expressions, avatars, and sprites supplied by a Runtime QPK must preserve their source package metadata so the engine knows which QPKs to preload when restoring a save or replaying voice lines. Never treat temporary styling attached to a DOM element as authoritative character state.

For full TypeScript definitions, see the [`@quajs/character` source](https://github.com/QuaDevTeam/QuaEngine/blob/main/packages/game/character/src/index.ts). For renderer integration, see [Web renderer](/docs/en/reference/renderer-web) or [Vue renderer adapter](/docs/en/reference/renderer-vue).
