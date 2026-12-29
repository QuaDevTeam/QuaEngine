---
title: "QuaScript basics"
description: "Practical rules for script modules, narration, interpolation, decorators, and typed Scope."
order: 1
---

## Standalone script modules

A `.qs` file compiles to a default-exported factory function that accepts `Scope` and returns story steps. The module `<script>` block holds imports and type declarations; `<script setup>` runs when the steps are created.

```qs
<script lang="ts">
export interface Scope {
  playerName: string
  letters: number
}
</script>

<script setup lang="ts">
const name = scope.playerName
</script>

There are still ${scope.letters} unsent letters on the desk.
Aoi: ${name}, want to go mail them together?
```

Each file may contain at most one module `<script>` block and one `<script setup>` block, and both require `lang="ts"`. Do not try to turn general loops or full application logic into script syntax; organize complex logic in the TypeScript host, scope inputs, and helper functions.

## Dialogue and narration

`Speaker: text` produces attributed dialogue, and non-ASCII speaker names (such as Chinese names) are supported. Plain text without a colon prefix becomes anonymous narration. Speaking does not automatically put a character on stage; someone on a phone call can have lines without showing a sprite.

`${expression}` accepts any non-empty TypeScript expression with balanced braces. Read factory inputs through `scope`; shorthand identifiers only work for variables declared in `<script setup>`.

## Decorator order

```qs
@SetBackground('backgrounds/station.png')
@PlayBGM('bgm/station.ogg', { loop: true })
The radio by the window finally lights up.
```

Consecutive decorators attach to the line immediately below them and run in order before that line appears. Inserting a blank line breaks the attachment and turns the decorators into a standalone action step—the Editor's visual statement form follows the same rule. To remove a background, call `@ClearBackground()` explicitly; omitting background decorators keeps the previous background on screen.

Once a feature plugin package (such as background, audio, or animation) is installed, the compiler, Vite plugin, and language server recognize its decorators automatically—no manual import in each `.qs` file is needed. Compile-time discovery does not activate runtime behavior, however: you still need to register the corresponding plugin with `engine.use(new Plugin())` during startup. If auto-collection is disabled or you are defining custom decorators, see the compiler and plugin references below.

## Choices, targets, and scene navigation

```qs
- Mail the letters -> post-office
- Put them away for now
```

The first option expects a registered node named `post-office`. The second has no target, so it records the player's selection and continues to the next step. Targets can also point to labels, scenes, scripts, or runtime packages. Use structured arguments on `@Choice(...)` when you need conditions, disabled reasons, or thumbnails.

When a script needs to temporarily push or switch to a registered standalone scene (such as an opening movie, title screen, or returnable minigame), use the built-in restorable scene navigation decorators:

```qs
@PushScene(scene('mini-game'), { presentation: 'overlay' })
@PopScene()
@GotoScene(scene('title'))
```

These decorators match the engine's `pushScene`, `popScene`, and `gotoScene` methods and preserve the scene stack across save/load and scene restoration. See [Asset loading scenes](/docs/en/plugins/asset-loading) for pairing them with startup and preload flows.

## Editing and diagnostics

Edit `.qs` files in QuaEngine Editor or the VS Code extension for diagnostics, completion, hover tooltips, and go-to-definition. When compiler errors appear, fix the earliest syntax error first, then check your decorator catalog and project config.

For grammar details, compiler options, and TypeScript host examples, see [QuaScript syntax and compiler](/docs/en/reference/quascript) and [Plugin and decorator API](/docs/en/reference/api/plugins).
