---
title: "QuaScript authoring and drafts"
description: "Edit dialogue and staging with Monaco and statement properties, then review diagnostics, undo, and save."
order: 5
---

## Write and check scripts

Start from the complete `.qs` example in [your first scene](/docs/en/getting-started/first-story). Monaco provides syntax highlighting, `Ctrl+Space` completions, hover docs, `F12` go-to-definition, `Shift+Alt+F` formatting, and `Ctrl/Cmd+Shift+Space` parameter hints. Go-to-definition opens editable source files inside the current project.

Speakers receive consistent dialogue colors, while narration, comments, choices, and TypeScript interpolation keep their syntax colors. Coloring is purely a reading aid and does not register characters or affect runtime identity.

## Edit statement properties

Open Statement Properties (**语句属性**) from the `.qs` document toolbar. The bottom panel follows your cursor, and you can also step through statements with its selector and previous/next buttons. The current workflow pairs Monaco with this standalone property panel (the legacy code/split/visual mode switch has been removed).

Use the form to edit dialogue text, speakers, literal strings, numbers, booleans, and nested object fields on existing commands, or add background, clear-background, voice, BGM, character entrance/exit, sprite, expression, and position commands using project candidates.

Omitting a background command inherits the previous state; clearing requires an explicit clear-background command. The form describes only the current statement and does not simulate the accumulated scene state up to that line. Drop back into source editing for complex expressions, arrays, and choices. If the file has syntax errors, the form pauses until you fix them.

## Author scenes and video

Expand Startup and Scenes (**启动与场景**) in the Story Outline to open the source for the bootstrap, preparation task, loading UI, entry, or registered scene. The outline indexes `defineBootstrap`, loading surface factories, and literal `registerScene` IDs in project JS/TS. Inspect dynamically chosen destinations directly in the running preview.

Open Statement Properties (**语句属性**) in an empty or existing `.qs` file to add a scene switch, push, or return as a standalone step. A push can open a scene or present an overlay, while the video background command supports one-shot and looping playback alongside the project's own menu UI. Type a scene ID or pick a project suggestion; each change updates the undoable source draft.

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

1. Save the script and open **待更新** in **配音导演台**. A change to the words, pronunciation, speaker or scripted delivery marks the earlier recording as stale. Resolve duplicate IDs first. Each alternative in conditional dialogue has its own take and status.
2. Listen to the old take and use a single reroll or Best-of-4 to record replacements. Compare the candidates and pin the new take. Earlier versions remain available for listening. Stale takes cannot be pinned again or included in a chapter bank.
3. Run the project's export workflow. When your exporter writes a `voice-takes.json` receipt at the project root, keep it together with the exported audio in private storage. Voice Studio can then audition the files and check later edits even without the original take database. A matching filename alone cannot establish which script revision was recorded.

For a two-way `scope.pick` expression, append `-opt0` and `-opt1` to the base ID from `@LineId`. Use the same condition and option order for the dialogue, audio paths and playback `lineId` values.

## Try effects on raw recordings

Open **配音导演台** and choose **录音音效** to give a recording the sound of a phone, a radio, a tape, or your own effect. This needs the desktop editor and `ffmpeg`.

1. If the project has no `audio.effects.yaml`, enter the folder of the raw recordings and the output folder, create the file, and save it.
2. Choose a recording and an effect. Play **试听原声** and **试听音效**; switching between them keeps the position, so you compare the same moment. A preview writes nothing into the project.
3. Click **将音效用于所选录音**. This adds a rule to the draft of `audio.effects.yaml`, which you can undo. Save it.
4. Click **处理全部录音**. The results go to the output folder, and the raw recordings stay as they were.

The cards list the built-in effects and the effects of your game. **复制为 YAML 以便修改** copies a built-in effect as a starting point for your own. While you edit `audio.effects.yaml`, the editor completes and checks step names and value ranges. An effect with a `custom` or `command` step runs code from the project when you preview or process it.

## Choose a room for a scene

The **空间声场 / HRTF** tab of **配音导演台** also has a list of rooms: the built-in ones and those from the `rooms` option of your `AudioPlugin`. The preview uses the same audio code as the Web game. **从当前台词起使用** writes `@SetAudioRoom` in front of the selected line; the room then lasts until the next one. Statement Properties (**语句属性**) offers the same rooms. If a room is computed while the game runs, you can insert it but not preview it.

## Change a voice during a line

Statement Properties adds and edits [live effects](/docs/en/plugins/audio#live-effects). Choose **添加指令… → 实时音效**, then the effect, its strength, and the time in which it is reached. The list has the built-in effects and those from the `effects` option of your `AudioPlugin`, with the names of their parameters. The command goes after the other commands of the statement, so that it changes the voice they start. **清除实时音效** removes an effect.

Set the parameters of your own effects in the code, for example `{ signal: 0.2 }`. Statement Properties then shows a field for each. Play the scene in the Web preview to hear the result.
