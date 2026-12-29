---
title: "Choices and story graph"
description: "Give every visible choice a registered, restorable narrative target."
order: 2
---

## Choices do not create nodes automatically

```qs
- Head to the coast -> seaside
- Stay at the bookshop -> bookshop
```

This syntax emits a choice step and a jump request, but you still have to define the destination in the story graph or your project's jump handler. Targets such as `settings` and `continue` in starter templates are handled explicitly by the host; they are not built-in language keywords.

## Target formats

| Syntax | Target |
| --- | --- |
| `seaside` | Story node |
| `#letter` | Script label |
| `scene:station#arrival` | Scene and entry point |
| `script:chapter-two#opening` | Script module and node |
| `package:chapter-two#opening` | Node inside a Runtime QPK |

See [Story graph and chapters](/docs/en/reference/story-graph) for the TypeScript APIs that register and resolve targets. Once choices are emitted, the engine waits for `user/choice_select`, writes `ctx.choice`, and performs the jump. Renderers only display the options and send the player's selection intent.

## Conditions and disabled options

```qs
- Open the door -> room if scope.hasKey
```

This expects `hasKey` on the script's `Scope`. When you need a disabled reason, a stable option ID, or a thumbnail, use `@Choice(text, target, options)`. Do not mix `@Choice` with non-choice decorators such as background directives in the same block.

## Chapter select and read progress

With `@quajs/plugin-story-graph` installed and registered, the chapter list is derived from nodes carrying `chapterSelect` metadata together with engine-tracked unlock records. Do not store a separate UI-owned copy of chapter unlocks. During development, test at least one full pass covering first-time reading, finishing a chapter, reloading the page or app, jumping to the chapter start, and verifying that locked entries remain locked.

## Extending chapters at runtime

A newly mounted Runtime QPK can continue the same scene, route, protagonist, or timeline. To restore state accurately, story nodes, checkpoints, saves, and backlog entries must retain `contentPackageId` and the required runtime package list—relying on a scene ID alone is not enough to know whether dependencies are loaded.

Continue with [Runtime QPK packages](/docs/en/guides/runtime-packages) and [Story graph and chapters](/docs/en/reference/story-graph).
