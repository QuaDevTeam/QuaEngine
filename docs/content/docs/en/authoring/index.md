---
title: "Authoring guide"
description: "Move from plain dialogue scripts to branching routes, characters, and audiovisual staging."
order: 2
---

## Recommended authoring order

Get a single scene's dialogue and choices running in plain text first, then layer in backgrounds, characters, animation, and audio. Whenever you add something that affects saves or jumps, test restoring the current position and jumping to targets right away.

| Stage | Guide |
| --- | --- |
| Write scripts | [QuaScript basics](/docs/en/authoring/quascript) |
| Design routes | [Choices and story graph](/docs/en/authoring/branching) |
| Place characters | [Characters and sprites](/docs/en/authoring/characters) |
| Stage visuals and sound | [Backgrounds, audio, and timelines](/docs/en/authoring/staging) |
| Manage assets | [Asset workflow](/docs/en/guides/assets) |
| Edit visually | [QuaEngine Editor](/docs/en/editor) |

## What belongs in scripts vs. project code

Use QuaScript for dialogue, staging directives, and branching choices. Keep numeric logic, project configuration, plugin registration, platform services, and release builds in TypeScript and build config.

Never hardcode local disk paths in scripts, and never mutate story variables directly from renderer UI. Character expressions and audio state should be recorded through script decorators and engine plugins so loading a save or opening the backlog restores the exact same scene.
