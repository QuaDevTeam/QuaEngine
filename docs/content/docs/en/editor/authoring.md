---
title: "QuaScript authoring and drafts"
description: "Edit dialogue and staging with Monaco and statement properties, then review diagnostics, undo, and save."
order: 5
---

## Write and check scripts

Start from the complete `.qs` example in [your first scene](/docs/en/getting-started/first-story). Monaco provides syntax highlighting, `Ctrl+Space` completions, hover docs, `F12` go-to-definition, `Shift+Alt+F` formatting, and `Ctrl/Cmd+Shift+Space` parameter hints. Go-to-definition opens editable source files inside the current project.

Speakers receive consistent dialogue colors, while narration, comments, choices, and TypeScript interpolation keep their syntax colors. Coloring is purely a reading aid and does not register characters or affect runtime identity.

## Edit statement properties

With a `.qs` file open, select the Statement Properties (**语句属性**) bottom tab—or click Open Statement Properties (**打开语句属性**) in the document toolbar. The form follows your cursor automatically, and you can also step through statements with its dropdown and previous/next buttons. The current workflow pairs Monaco with this standalone property panel (the legacy code/split/visual mode switch has been removed).

Use the form to edit dialogue text, speakers, literal strings, numbers, booleans, and nested object fields on existing commands, or add background, clear-background, voice, BGM, SFX (**音效**), ambient (**环境音**), spatial audio / listener (**空间音频 / 听者朝向 (HRTF)**), room reverb (**房间混响**), live audio effect / clear live audio effect (**实时音效** / **清除实时音效**), character entrance/exit, sprite, expression, and position commands using project candidates.

Omitting a background command inherits the previous state; clearing requires an explicit clear-background command. The form describes only the current statement and does not simulate the accumulated scene state up to that line. Drop back into source editing for complex expressions, arrays, and choices. If the file has syntax errors, the form pauses until you fix them.

## Author scenes and video

Expand Startup and Scenes (**启动与场景**) in the Story Outline to open the source for the bootstrap, preparation task, loading UI, entry, or registered scene. The outline indexes `defineBootstrap`, loading surface factories, and literal `registerScene` IDs in project JS/TS. Inspect dynamically chosen destinations directly in the running preview.

Open Statement Properties (**语句属性**) in an empty or existing `.qs` file and use Add Command (**添加指令…**) to insert Switch Scene (**切换场景**), Push Scene (**压入场景**), or Return to Parent Scene (**返回上层场景**) as a standalone step. A push can open an independent scene or an overlay, while Video Background (**视频背景**) supports one-shot and looping playback beneath your project's menu UI. Type a scene ID or pick a project suggestion to update the undoable source draft.

## Undo and save

Every edit in the form updates the same undoable Monaco draft, and code edits flow back into the form automatically. `Ctrl/Cmd+Z` undoes changes, while disk files and project indexes update only after normal saving. Tabs keep their drafts across switches; handle external disk edits through [saving and conflicts](/docs/en/editor/projects#save-and-resolve-conflicts).

Character and animation tools include an extra Apply to Source step that turns panel edits into a source draft, which still needs to be saved afterward. Panel-local drafts, Monaco drafts, and saved files on disk are distinct layers.

## Diagnostics and navigation

Problems (**问题**) gathers configuration, syntax, and type diagnostics from indexed `.qs` files and your project's TypeScript config with clickable source locations. Dirty open tabs get live diagnostics, whereas unopened files are checked from disk.

If your project installs and configures ESLint, TS/JS checking runs using your project's own parser, rules, and ignore patterns (if unconfigured, ESLint is skipped; missing dependencies or broken configs are reported). The editor never runs auto-fix writes behind your back.

Moving files or renaming character or asset IDs does not automatically rewrite story references. Review the Problems panel afterward and click through affected choices, jumps, and save restores in preview.

## Edit from the running scene

In a Web project wired to the development preview protocol, enable Pick Properties (**拾取属性**) inside Scene Debugging (**场景调试**). Clicking a background or character jumps to its QuaScript source line, and clicking plain single-line dialogue lets you edit the text inline to produce a normal source draft. Interpolated, rich, multiline, or stale lines fall back to opening the source location instead.

This feature is limited to Web development previews and takes effect through normal save and reload. It never bypasses the engine to mutate runtime state in the renderer, and it does not let you scrub the story like a video timeline. Continue with [preview and debugging](/docs/en/editor/preview).

## Update the voice track after a script edit

Voice Studio matches QuaTTS recordings against the saved script. Give each spoken line a stable, project-wide unique `@LineId` so inserting narration or moving the line preserves its association. The example requires the audio plugin and the referenced project asset.

```qs
@LineId('arrival-001')
@PlayVoice('voice/ja/arrival-001.mp3', { id: 'scene-voice' })
ユキ: もうすぐ着くよ。
@StopVoice()
窓の外に灯台が見えた。
```

1. Save the script and open Pending Updates (**待更新**) in Voice Studio (**配音导演台**). Editing the dialogue text, pronunciation, speaker, or scripted delivery marks the previous recording as stale (**台词已变更 · 配音待更新**). Fix any duplicate `@LineId` diagnostics first. Conditional dialogue tracks each branch option separately.
2. Audition the old take, then run Single Reroll (**单抽重录**) or Best-of-4 to generate replacements. Compare candidates and pin the new take. Older takes remain playable for reference, but stale takes cannot be re-pinned or packed into a chapter bank.
3. Run your project's export workflow. If your exporter writes a `voice-takes.json` receipt at the project root, store that receipt alongside the exported audio in private storage so Voice Studio can audition exported files (**试听导出音频**) and detect later script edits even without the raw take database. Matching filenames alone cannot verify which script revision was recorded.

`@LineId` sets the base ID; for a two-way `scope.pick` expression, branch takes use `-opt0` and `-opt1` in order. Keep the condition and option order identical across the dialogue, audio paths, and playback `lineId` arguments.

## Try effects on raw recordings

Open Recording Effects (**录音音效**) in Voice Studio (**配音导演台**) to process raw voice recordings through phone, radio, tape, or custom effect chains. This workflow requires the desktop editor and `ffmpeg` on `PATH`.

1. If the project does not have `audio.effects.yaml` yet, enter your raw recordings folder and output folder, create the file, and save it.
2. Pick a recording and an effect, then toggle between Preview Raw (**试听原声**) and Preview Effect (**试听音效**). Switching preserves the playhead position so you can A/B compare the exact same phrase without writing files into the project.
3. Click Apply Effect to Selected Recording (**将音效用于所选录音**) to append an undoable rule draft to `audio.effects.yaml`, then save the file.
4. Click Process All Recordings (**处理全部录音**) to render processed files into the output folder while leaving your raw recordings untouched.

Effect cards list both built-in presets and project-defined effects; Copy as YAML to Customize (**复制为 YAML 以便修改**) copies a built-in preset as a starting point. While editing `audio.effects.yaml`, Monaco provides autocompletion and range checks for step names and parameters. Note that effects containing `custom` or `command` steps execute project code during preview and batch processing.

## Choose a spatial room for a scene

The Spatial Soundfield / HRTF (**空间声场 / HRTF**) tab in Voice Studio (**配音导演台**) lists built-in rooms alongside rooms declared in your `AudioPlugin` `rooms` option, using the same WebAudio graph code as Web gameplay. Clicking Use from Current Line (**从当前台词起使用**) inserts `@SetAudioRoom` before the selected line, keeping that room active until a later command changes it. The same room list is available in Statement Properties (**语句属性**). Rooms whose acoustic parameters are computed dynamically at runtime can still be inserted by name into scripts, though they cannot be auditioned in the panel.

## Apply live audio effects on a line

Statement Properties (**语句属性**) can insert and edit [live audio effects](/docs/en/plugins/audio#live-effects). Choose Add Command… → Live Audio Effect (**添加指令… → 实时音效**), then pick the target channel or track ID (default `voice`), effect preset, wet amount, and transition duration. The dropdown includes built-in presets as well as custom effects and parameter names declared in `AudioPlugin` `effects`. The command is placed after the statement's playback decorators so it immediately affects tracks started on that step; use Clear Live Audio Effect (**清除实时音效**) to remove it.

When a custom effect call includes parameter fields in source (such as `{ signal: 0.2 }`), Statement Properties renders an input field for each parameter. Run the scene in Web preview to hear the live transition.
