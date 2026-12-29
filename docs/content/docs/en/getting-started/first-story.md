---
title: "Write your first scene"
description: "Write dialogue in a real QuaScript file, add interpolation and choices, then bring in backgrounds and music."
order: 2
---

## Replace the opening scene

Open `src/game/scenes/opening.qs` in your new project and replace its contents with the file below. It uses no images or audio, so you can verify the dialogue flow first.

```qs
<script lang="ts">
export interface Scope {
  playerName: string
}
</script>

<script setup lang="ts">
const playerName = scope.playerName
</script>

The afternoon breeze turns an unfinished page.
Aoi: There you are, ${playerName}.
Aoi: What kind of story shall we write today?

- Begin with a meeting
- Begin with a secret

Aoi: Then let's write the first line.
```

Lines without a speaker prefix are narration. `Aoi:` starts character dialogue; `Narrator:` creates a speaker literally named Narrator instead of anonymous narration. Expressions inside `${...}` accept standard TypeScript.

The template passes scene inputs via `engine.dialogue(opening, { playerName: 'Player' })`. Change `playerName` to see interpolation update. The `Scope` interface declares the input contract expected from the host.

## Understand the choices

Choices without targets pause for player input, record the selection in the step context, and continue straight to the next line. Both options above converge on the same reply so you can test the input loop first.

With `- Go to the sea -> seaside`, `seaside` is treated as a story-node target. Register it in the story graph or in `engine.registerStoryTargetResolver(...)` inside `src/game/bootstrap.ts`—writing the name alone does not create a destination. See [Branching and story graphs](/docs/en/authoring/branching).

## Add backgrounds and music

The template already enables the background and audio plugins (and includes a sample `assets/images/backgrounds/classroom.svg`). Place your own files at `assets/images/backgrounds/sunset.png` and `assets/audio/evening.ogg` (or test `@SetBackground` right away with `'backgrounds/classroom.svg'`), then append to `opening.qs`:

```qs
@SetBackground('backgrounds/sunset.png', {
  transition: { type: 'fade', duration: 500 }
})
@PlayBGM('evening.ogg', { loop: true, fadeInMs: 600 })
Sunset rests by the window. Aoi slides a pen toward you.
```

Asset IDs are relative to their domain folder under `assets/` (`assets/images/`, `assets/audio/`, `assets/characters/`, `assets/video/`, `assets/fonts/`). Quack and the dev VFS strip that top-level domain folder automatically, so omit `images/` or `audio/` prefixes and never use OS filesystem paths. Decorators placed directly above a line run right before that line appears; inserting a blank line turns them into a standalone action step.

If you place `@PlayBGM` at the very start of a scene, browsers may hold audio until the player interacts with the page—the Web renderer automatically keeps playback pending and starts it on the first click without interrupting the story.

## Check the result

Run `pnpm typecheck`, then click through the dialogue and choices in the preview. Confirm the background loads, music starts after clicking, and refreshing leaves no asset errors in the console. When you later add saves or chapter jumps, verify that loading restores the exact same story state.

Next, see [Core engine concepts](/docs/en/getting-started/concepts) for how state and projections flow under the hood, or jump to [Characters and staging](/docs/en/authoring/characters) to add sprites.
