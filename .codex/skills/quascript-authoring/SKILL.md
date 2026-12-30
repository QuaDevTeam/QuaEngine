---
name: quascript-authoring
description: Write, review, explain, or update QuaScript `.qs` files and `qs` template literals. Covers the full QuaScript language surface, standalone module structure, dialogue, decorators, choices, interpolation, built-in helpers, decorator activation, plugin decorators, compiler/tooling config, and authoring boundaries.
---

# QuaScript Authoring

## Purpose

Use this skill whenever writing, reviewing, explaining, or changing QuaScript source, compiler behavior, decorator metadata, examples, or docs.

QuaScript is a TypeScript-first narrative DSL for visual-novel content. It deliberately owns a small syntax surface: dialogue, action decorators, choices, metadata decorators, interpolation, and TypeScript integration. It is not a general-purpose scripting language.

## Source Forms

QuaScript appears in two forms:

- Standalone `.qs` modules compiled to a default `createQuaScript(scope?)` factory returning `GameStep[]`.
- `qs` tagged template literals inside TypeScript host modules.

Standalone `.qs` files may contain one module script and one setup script:

```qs
<script lang="ts">
import { formatName } from './story-helpers'

export interface Scope {
  playerName: string
  hasKey: boolean
}
</script>

<script setup lang="ts">
const displayName = formatName(scope.playerName)
</script>

Heroine: Hello ${displayName}.
```

Rules:

- `<script>` blocks must use `lang="ts"`.
- Only one non-setup script and one setup script are allowed.
- The module script is for imports, exported `Scope`, exported helpers, and declarations.
- The setup script is evaluated inside the generated factory and can reference `scope`.
- In standalone modules, use `scope.foo` unless a setup binding gives the value a local name.

In TypeScript host files, use `qs` template literals:

```ts
const steps = qs`
Heroine: The door is open.
- Enter -> library
- Leave -> #outside
`
```

## Core Syntax

### Dialogue

Character dialogue is one line with a top-level colon:

```qs
Character: Text
Yukino: Hello ${scope.playerName}.
Narrator: A colon inside ${format({ label: 'x:y' })} is safe.
```

The speaker name is everything before the top-level `:` after trimming. Speaker names may be non-ASCII. Dialogue text is everything after the colon after leading whitespace is removed.

Bare non-structural text lines are narration with no speaker:

```qs
Rain folds over the station roof.
${scope.playerName} hears footsteps in the hall.
```

Narration lines compile to engine-owned `mode: 'narration'` dialogue and do not add a character to the file speaker set. `Narrator: Text` is still normal character dialogue for a speaker named `Narrator`.

### Interpolation

Use `${...}` inside character dialogue, narration, and choice text for normal TypeScript expressions:

```qs
Narrator: ${scope.playerName} has ${scope.coins} coins.
The pouch holds ${scope.coins} coins.
- Buy ${itemName} -> shop-buy if scope.coins >= price
```

Interpolation must be non-empty and balanced. The compiler exposes `$t` and `t` aliases for `ctx.t(...)` inside interpolated text, and uses `resolveQuaText` for mixed text/expression output.

### Decorators

Decorators start with `@Name` or `@Name(...)`. Arguments are parsed as TypeScript expressions:

```qs
@SetBackground('images/bg/station.jpg', { transition: { type: 'fade', duration: 400 } })
@PlayBGM('audio/bgm/night.ogg', { loop: true })
Narrator: Rain folds over the station roof.
```

Supported argument values include strings, numbers, booleans, `null`, arrays, objects, unary negative numbers, and arbitrary TypeScript expressions such as helper calls.

Decorator placement:

- Consecutive decorators immediately before a dialogue line attach to that dialogue and run before `speakWithEngine`.
- Consecutive decorators immediately before a narration line attach to that narration and run before `narrateWithEngine`; decorators that require a current speaker must use `Character: Text` or an explicit character argument.
- A blank line between decorators and the next dialogue makes the decorators an action-only step.
- Decorators without a following dialogue are action-only steps.
- Saves, rewind and read progress find a step by its own source. Adding or moving other lines is safe. Editing a released line makes it a new step, unless it was released with a `@LineId`; adding one later is an edit too.
- Multi-line decorator calls are allowed as long as parentheses are balanced.

The editor's Statement Properties (`语句属性`) bottom panel exposes current-step forms through `analyzeQuaScript(source, { authoring: true })`. Authoring metadata reuses the compiler AST and active decorator catalog, with UTF-16 ranges into the original buffer. A missing background directive inherits prior state; `@ClearBackground()` clears it explicitly. Literal arguments and static object properties may be edited in forms; expressions and choice blocks remain code-authored. Keep parser diagnostics, blank-line attachment, Unicode/CRLF ranges and unknown parameters intact. Validate authoring changes with language-server `test/authoring.test.ts` and the editor's `visual-authoring-smoke.mjs`.

### Choice Sugar

Choice sugar lines start with `- `:

```qs
- Choice text
- Choice text -> target
- Choice text -> target if condition
- Choice text if condition
```

Sugar target strings are normalized as:

- `target` -> `{ kind: 'node', id: 'target' }`
- `#label` -> `{ kind: 'label', id: 'label' }`
- `scene:sceneId#entryId` -> scene target with optional `entry`
- `script:moduleId#nodeId` -> script target with optional `nodeId`
- `package:packageId#nodeId` -> runtime package node target

When a choice has a target, the generated step shows choices, waits for `user/choice_select`, stores the selected payload on `ctx.choice`, then calls `ctx.engine.jumpToChoice(...)`. If no target is present, it clears choices after selection.

### `@Choice(...)`

Use `@Choice(text, target?, options?)` for structured targets, metadata, presentation, unavailable policy, and helper calls:

```qs
@Choice('Go library', node('library'), {
  id: 'go-library',
  when: scope.hasKey,
  unavailable: { mode: 'disabled', reason: 'Need key' },
  presentation: { thumbnail: image('story/library-thumb.jpg') },
  metadata: { route: 'night' }
})
@Choice('Return dorm', scene('dorm', { entry: 'nightReturn', state: { from: 'library' } }))
```

Do not mix `@Choice` with non-choice decorators in the same decorator block. Multiple consecutive `@Choice` decorators become one choice step.

Targetless choices are valid: `@Choice('Stay', undefined, { id: 'stay' })` (or an omitted/null target) records the selection without jumping. Shared story inspection must not report these as unstructured targets. `@Choice` forms its own step, so a blank line before the following dialogue is valid and must not trigger decorator-attachment lint. Concrete malformed targets must still produce diagnostics.

Editor character colors must come from shared `analyzeQuaScript(...).dialogueHighlights` AST ranges, not a second editor parser. Only speaker labels and literal dialogue text are colored; expressions, narration, comments and choice text keep their syntax treatment. The language helper can reuse a caller-owned `QuaScriptTypeScriptSession`; callers must dispose it on workspace replacement. Project checking combines `.qs` compiler/semantic diagnostics with `checkTypeScriptProject` for tsconfig and unopened TypeScript errors.

## Built-In Helpers

QuaScript expressions may call engine helper functions; the compiler imports them when used:

- `node(id, options?)`
- `label(id, options?)`
- `scene(sceneId, options?)`
- `script(moduleId, options?)`
- `checkpoint(id)`
- `packageNode(packageId, nodeId, options?)`
- `image(name, options?)`

Use these helpers in `@Choice` targets, choice presentation, story metadata, and similar TypeScript expression positions.

## Built-In Decorators

Engine/save decorators:

- `@SaveToSlot(slotId, metadata?, options?)`
- `@LoadFromSlot(slotId, options?)`
- `@QuickSave(metadata?, options?)`
- `@QuickLoad()`
- `@AutoSave(metadata?, options?)`

Load decorators such as `@LoadFromSlot` and `@QuickLoad` terminate the current generated step after loading so later dialogue in the same step does not overwrite restored state.

Flow-control decorators:

- `@FlowControl(policy)` / `@FlowControlPolicy(policy)`
- `@ResetFlowControlPolicy`
- `@Skippable(value = true)` / `@NoSkip`
- `@Forwardable(value = true)` / `@NoForward`
- `@AutoAdvanceable(value = true)` / `@NoAutoAdvance`

Rollback decorators:

- `@RollbackAnchor(reason?, options?)`
- `@RollbackBoundary(reason?, options?)`
- `@FixRollback(options?)`
- `@NoRollback`

Choice decorator:

- `@Choice(text, target?, options?)`

## Feature Decorators

Decorator availability is explicit. A plugin decorator is usable only if it is a built-in, registered through tooling config, activated by a current-file value import, or auto-collected from package metadata.

Common package decorators:

- `@quajs/character`: `Speaker`, `SpeakerName`, `SpeakerStyle`, `SetSprite`, `ShowCharacter`, `HideCharacter`, `HideAllCharacters`, `MoveCharacter`, `SetExpression`, `CharacterFade`, `CharacterEnter`, `CharacterExit`
- `@quajs/plugin-story-graph`: `Chapter`, `Scene`, `Entry`, `Node`, `Label`, `Lane`, `Route`, `StoryTimeline`, `Protagonist`, `Interaction`, `EmitStoryEvent`, `ChapterSelect`
- `@quajs/plugin-background`: `SetBackground`, `ClearBackground`, `VideoBackground`, `SetLayeredBackground`, `BackgroundLayer`, `RemoveBackgroundLayer`, `ClearBackgroundLayers`, `BackgroundTransition`, `BackgroundLayerTransition`, `ShowCgOverlay`, `HideCgOverlay`
- `@quajs/plugin-audio`: `AudioChapter`, `LineId`, `PlayVoice`, `PlayBGM`, `PlaySFX`, `PlayAmbient`, `SetAudioGain`, `SetAudioPlaybackRate`, `SetAudioEq`, `SetAudioSpatial`, `SetAudioListener`, `SetAudioRoom`, `SetAudioEffect`, `ClearAudioEffect`, `SetAudioAutomation`, `StopAudio`, `PauseAudio`, `ResumeAudio`, `SeekAudio`, `StopVoice`, `StopBGM`, `StopSFX`, `StopAmbient`
- `@quajs/plugin-animation`: `DefineAnimation`, `AnimationTimeline`, `Key`, `PlayAnimation`
- `@quajs/plugin-backlog`: `Backlog`, `NoBacklog`
- `@quajs/plugin-gallery`: `UnlockGallery`, `OpenGalleryScene`
- `@quajs/plugin-achievement`: `UnlockAchievement`, `OpenAchievementBoard`
- `@quajs/plugin-inventory`: `GrantInventoryItem`, `ConsumeInventoryItem`, `SetInventoryItemQuantity`

For detailed package usage, load the matching project skill such as `quajs-plugin-audio`, `quajs-plugin-background`, `quajs-character`, or `quajs-plugin-story-graph`.

Use `@HideAllCharacters()` for a cast-wide exit before a scene change or full-screen insert instead of listing every character. It hides the currently visible engine-projected cast, takes no arguments and needs no speaker context. It preserves character presentation/package metadata and leaves backgrounds, dialogue, choices and audio unchanged. Keep `@HideCharacter('id')` for selective exits; use background/audio decorators explicitly when those should also change.

## Decorator Activation

Resolution order:

1. Built-in engine decorators.
2. Explicit `decoratorMappings`.
3. Value imports in the current `.qs`/host module.
4. Auto-collected plugin decorators discovered from package metadata.

Local explicit activation example:

```qs
<script lang="ts">
import { decorators } from '@quajs/plugin-background'
</script>

@SetBackground('images/bg/station.jpg')
Narrator: The station returns.
```

Tooling config can disable auto-collection:

```json
{
  "decorators": {
    "autoCollect": false,
    "mappings": {
      "SetBackground": {
        "function": "setBackgroundWithEngine",
        "module": "@quajs/plugin-background"
      }
    }
  }
}
```

The same config shape is read from `quascript.config.json`, `qua.config.json#quascript`, and `package.json#quascript`.

## Story Metadata

Use story decorators to make routing and graph/tooling metadata visible:

```qs
@Chapter('chapter-1', { title: 'Chapter 1' })
@Scene('school')
@Entry('library-entry')
@Node('library', { title: 'Library', summary: 'Night route' })
@StoryTimeline('main-route')
@Protagonist('yuki')
@ChapterSelect({
  title: 'Opening',
  summary: 'The first morning.',
  order: 0,
  unlockOnVisit: true,
  lockedTitle: '???'
})
Yuki: We are here.
```

Story-point metadata becomes generated step metadata. Runtime package builds must preserve `contentPackageId` and required runtime package provenance.

Decorator arguments execute at runtime. Keep type-only imports such as `StoryScope` in `export interface Scope extends StoryScope {}`; never put `scope: StoryScope` in `@Node` metadata. Builds can succeed while playback later throws `ReferenceError`. Validate Demo narrative changes with `demo/scripts/story-playback.test.ts`, which executes the compiled scripts through all three endings with real choice intents and headless animation clocks. This complements the browser story/navigation smoke checks; it does not validate rendered artwork or native windows. Current Demo route counts and narrative revision notes live in `demo/.agents/manuscript-status.md` and `manuscript-count.json`; recount with `python3 demo/scripts/story-length.py` after text changes.

## Audio Chapter Pattern

`@AudioChapter` can establish chapter defaults and a voice map. Dialogue without explicit `@PlayVoice` may resolve an implicit voice from the current chapter:

```qs
@AudioChapter('ch01', {
  bgm: 'audio/bgm/ch01.ogg',
  voiceMap: {
    'ch01:1': 'voice/ch01/yuki-001.ogg',
    'line-custom': 'voice/ch01/yuki-custom.ogg'
  }
})
@PlayBGM('audio/bgm/ch01.ogg', { loop: true })
Yuki: First mapped line.

@LineId('line-custom')
Yuki: Custom mapped line.
```

`@PlayVoice()` may omit the asset only when a current chapter voice map contains the resolved line id.

For optional recorded takes, use `@PlayVoice(null)` when a line is silent. A computed `@PlayVoice` key may resolve to `null` on a missing branch. Keep the branch expression, speaker and localized dialogue intact. Demo generates these decorators before the regular compiler runs. Preserve the blank boundary after a group of `@Choice` actions and revalidate the cue sheet whenever the corresponding scene changes.

## Animation Pattern

Use `@AnimationTimeline(duration, wait?)` followed by `@Key(...)` for inline timelines. On dialogue lines, omitted key targets default to `character:<speaker>`.

```qs
@AnimationTimeline(600, true)
@Key('opacity', 0, 0)
@Key('opacity', 600, 1)
Unit7: I am here.

@AnimationTimeline(1200)
@Key('background:main', 'scale', 0, 1)
@Key('background:main', 'scale', 1200, 1.08, 'easeOutCubic')
Narrator: The room breathes.
```

Use `@DefineAnimation(id, duration)` plus `@PlayAnimation(id, ...bindings, wait?)` for reusable timelines.

## Boundaries

QuaScript should not grow into:

- a custom control-flow language;
- a plugin-extensible grammar surface;
- large imperative logic blocks;
- plugin-specific compiler branches;
- hidden syntax changed by installed plugins.

Plugins may provide runtime functions and decorator compilers owned by their package. They must not alter the QuaScript grammar or redefine core syntax.

When a need is stateful, algorithmic, reusable, or complex, implement it in TypeScript and call it from the `.qs` file.

## Demo story baseline

For `demo/` narrative work, read `demo/.agents/README.md` and its linked world, character, mystery, timeline, relationship, and prologue documents first. The current project is **明天，请再一次呼唤我 / Call Me Again Tomorrow**, with 神代凛 and Mara; the previous story and media have been retired. The shared Web/native story plugin executes 14 `.qs` modules spanning the prologue, seven chapters, epilogue and three endings. `demo-story` owns grouped saved choices, stable step IDs, ending resolution and load/menu-return continuation. Chapter replay restores chapter-start saves, never later choices. The current text is a complete first draft, shorter than the final expansion budget. The user has authorized missing artwork and allowed either built-in image generation or Replicate CLI `openai/gpt-image-2.5-flare`, at most `medium`; the older image-generation pause is superseded. Only visually reviewed assets with real project files may be integrated. Speakerless narration uses third-person limited perspective centered on Rin; character dialogue retains each speaker's own perspective. Future-audio timestamps, knowledge, and relationship continuity must follow the archived story baseline.

### Demo pose and scene assets (2026-11-14)

Mara's sprite manifest includes `pose-headphones`, `pose-headphones-shock`, `pose-book`, `pose-tea`, `date-pose-confession` and `autumn-pose-scarf`; Yumi has `pose-command`. Keep date/autumn selections explicit so a pose change cannot revert the outfit. The scene assets `inserts/rin-kitchen-evening.webp` and `cg/late-edit.webp` use the ordinary QPK background path. Hide the cast during these full-screen images and restore the location and authored cast afterward. Validate manifest paths, literal QS expression selections and image decoding together; a headless ending run does not establish visual acceptance.

### Current Demo continuity and validation (2026-11-14)

Current QS and `demo/.agents/manuscript-status.md` supersede the historical route counts and ending notes below: eight choice groups yield 192 reachable combinations, with 64 per ending. Run `story-length.py` and refresh `manuscript-count.json` after prose changes. Keep Rin's three years of work, contract employment and later independent schedule consistent; distinguish preliminary course material from Mara's final admission email, and keep chapter04's suspicions separate from chapter05's document/site evidence. The early-handoff route includes a 13:00 inspection, 18:40 overload, 18:42 emergency discharge and damage to the old station; Mara remains in Aoba for reconstruction and writes in November. It does not share the complete endings' safe station shutdown or autumn move to Tokyo. Validate with the existing three-ending engine playback, native bytecode build, Web/QPK build, opening story smoke and navigation smoke; state their coverage separately from all-combination execution and rendered-artwork acceptance.

### Narrative direction and insert illustrations

See `demo/.agents/narrative-direction-2026-09-12.md` for research, concrete revisions and validation, and `demo/.agents/narrative-direction-assets.json` for prompts, prediction IDs, rejected attempts and shipped image hashes.

- Revise scene goals, obstacles, information and emotional turns before polishing sentences. Write subtext through specific observable action, without appending an explanation of the character's growth to every gesture.
- Author movement at a change in attention, distance or intention. Do not apply the same bounce to every speaker. Preserve outfit-specific expression keys and start a timeline from the character's actual committed logical position.
- Use existing `AnimationTimeline`/`Key`, character enter/exit and background decorators; game-facing coordinates remain in the 1920×1080 logical stage. Commit final positions through engine projections so save/load and both targets agree. `CharacterExit` commits opacity as well as visibility: after a fade-out, pair the next `ShowCharacter` with `CharacterEnter` to restore opacity. A visible flag alone does not prove that a sprite is painted.
- Full-screen object inserts use `SetBackground('inserts/...')` and explicitly hide the cast. Restore the correct location, costume, expression and position when returning to people. A speaker in the text need not be visible during a close-up, telephone call or recording.
- Select the insert's exact entry and exit in the prose: do not reveal both umbrellas before the comparison, keep the intact pudding shot before eating, and end the hands insert before an embrace. Do not expose death reports or imagined fire scenes before the protagonist knows them.
- Real location changes need an authored image. Reserve `ClearBackground` for intentional darkness with a defined dramatic purpose, not missing asset placeholders.
- Visually inspect objects against clues and inspect generated images for baked-in UI. Confirm actual QPK image bytes, cast visibility, committed motion and fresh-page insert save/load in `demo/scripts/story-smoke.mjs`; compilation alone is not visual acceptance.

## Authoring Rules

Prefer:

- dialogue in plain `Character: text`
- declarative stage/audio/animation/story metadata in decorators
- branching in choices
- short, named setup bindings
- compact decorator groups attached to their target

Do not hide primary story flow inside large helper calls when a normal dialogue/decorator/choice structure would be clearer.

Use `<script lang="ts">` for imports, exported `Scope`, shared constants, and helper declarations.

Use `<script setup lang="ts">` for local computed bindings consumed by dialogue text, decorator args, or choice conditions.

Prefer:

```qs
<script setup lang="ts">
const canEnterLibrary = scope.flags.libraryUnlocked && scope.time === 'night'
</script>

@Choice('Enter library', node('library'), { when: canEnterLibrary })
```

Over:

```qs
@Choice('Enter library', node('library'), { when: scope.flags.libraryUnlocked && scope.time === 'night' && complexCall(scope) })
```

If the condition is getting busy, name it in setup code.

Feature behavior comes from decorators and imported helpers, not from plugin-defined syntax.

Prefer domain-qualified names when a generic term could clash with another feature.

Examples:

- use `AnimationTimeline`
- use `StoryTimeline`
- do not overload a generic `Timeline`

Avoid:

- deeply nested object literals in-place when a named binding would read better
- long chains of opaque decorators with no clear grouping
- large amounts of business logic in `${...}`
- adding syntax where an imported TypeScript helper would work

## Recommended Patterns

Feature actions:

```qs
@SetBackground('bg/library-night.png')
@PlayBGM('bgm/night-theme.ogg')
@AnimationTimeline(360, true)
@Key('position.x', 0, -120)
@Key('position.x', 360, 0)
Yuki: It's quiet tonight.
```

Imported helpers:

```qs
<script lang="ts">
import { buildLibraryThumbnail } from './story-helpers'
</script>

<script setup lang="ts">
const thumbnail = buildLibraryThumbnail(scope.chapter)
</script>

@Choice('Inspect library', node('library'), {
  presentation: { thumbnail }
})
```

## Review Checklist

When reviewing a `.qs` file, ask:

- Is the primary story flow readable directly from the DSL?
- Is complex logic kept in TypeScript instead of growing the DSL?
- Are decorators actually activated by built-ins, explicit mappings, local imports, or auto-collect?
- Are plugin decorators handled by package-owned compiler entries instead of custom grammar?
- Are choice targets structured when runtime package, scene, script, or checkpoint semantics matter?
- Do story metadata and runtime package content preserve provenance?
- Would this feature be better expressed as an imported helper than as new syntax?
- Are timeline/story decorator names collision-resistant?
- If syntax, decorator behavior, or plugin usage changes, was the relevant project skill updated in the same change?

### Demo line editing

After changing narration person, re-read adjacent QS beats for speaker changes, prop custody, audio playback source and sitting/standing continuity. Keep observed facts distinct from Rin’s inference and remote reports; see `demo/.agents/third-person-continuation.md`. Do not mechanically replace every pronoun or invent a question to force the next dialogue line.

For the demo's multiple outfits, consult `demo/.agents/wardrobe.md`. Use explicit combined outfit/expression keys in QS, e.g. `@SetExpression('date-blush', 'mara')`, including every later expression in that scene. Do not infer clothes in the renderer, mutate global character profiles to retain a costume, or fall back to an old-outfit pose. Engine-owned expression keys already preserve the selected costume through saves and chapter entry. The demo now uses third-person limited narration centered on Rin; first-person words belong to character speech/messages. Keep the current authored cast rather than auto-showing a speaker, and do not prohibit Rin staging on the old first-person premise. Review implicit monologue and changing pronoun referents as well as literal 我; see `demo/.agents/third-person-review.md`. Keep wardrobe and the prose's pockets/buttons/outerwear consistent across each dated outing.

The latest demo authoring baseline also includes `demo/.agents/narrative-foundation.md`: opening context and overnight suspense now supersede the earlier same-night disclosure plan in QS. Consult `demo/.agents/manuscript-status.md` for integrated scope; do not count unexpanded scene-card budgets as prose, and do not add extra death-warning receptions that violate the fixed 24-hour window.

For manuscript expansion, use `demo/.agents/scene-plan.md` and `story-review.md`: the 89 main scenes (114.5k target) and three early-handoff scenes define the current expansion budget. The revised narrative chain is integrated but the 90–120k complete-route length is not achieved. New scene steps and the redesigned last two choices require updating current-version regression assertions. The unpublished demo explicitly permits breaking changes: no legacy step/save compatibility, migrations or revision-specific save databases. Never keep the old injury consequence behind the new early-handoff text, or count planned chapter budgets as existing QS prose.

For demo prose, follow `demo/.agents/writing-guide.md` including the current editing notes. Keep narrator observations separate from author commentary and UI instructions. Preserve evidence/branch semantics when simplifying choice labels. Demo prose can freely replace steps and IDs; old saves and implementations impose no compatibility requirements. Validate shared QS changes with the demo Web and native bytecode builds and the existing three-ending story regression.

The demo now includes two independent, eight-scene minor mysteries before the death warning. Follow `demo/.agents/minor-mysteries.md` for source-date, human-origin and physical-object checks; the user authorizes additional low-stakes events within the established echo rules. Keep their scene prose in QS and preserve the normal-reading browser checks for discovery, investigation and closure.

The expanded demo prologue uses four existing QS modules and eleven scene cards. Research tenancy, ordinary signal reference samples and daily radio work precede the first anomaly; chapter01 must acknowledge that prior knowledge. Follow `demo/.agents/prologue.md`: ordinary old-file playback is not an additional echo. Its normal-reading regression runs through the same saved continuation and pipeline clicks as other content.

## Demo world and commission causality

For current demo writing, read `demo/.agents/world-causality-review.md` (paths relative to repository root). Archive restoration is commissioned by the station with library cultural funding and station move budget: exhibit candidates, authorized family copies and reusable editorial archives. It is independent of the research lease. Rin was recommended through a previous library job, assessed samples and accepted the assignment; Yumi assigns Mara for local source and location knowledge and reallocates everyday duties. Broadcast is an independently logged, replaceable test source over existing local lines, not magic archive fuel. Sea-sound Technology is the company; East Embankment is a facility location.

Keep the town routes and separate residences in worldbuilding. June 16 Rin waits outside Mara's apartment after their harbor walk; June 20 remains Mara's first entry into Rin's room. The death recording now names entrapment in ordinary maintenance space, unconscious rescue and severe smoke inhalation, with medical death confirmation at 19:12; it does not provide a full electrical diagnosis or prove a locked door. Current site evidence, work orders and qualified inspection establish the risk path later. Retain the fixed single reception, source knowledge limits and consent/romance chronology. The current 89-card/114.5k budget uses 19k prologue, 12k chapter01, 11k chapter02, 19.5k chapter03, 10k chapter04, 12k chapter05, 11k chapter06, 13k chapter07 and 7k epilogue. Recount actual QS and run the shared native/Web compilation plus story regression after edits.

## Demo work shifts and off-duty life

Read `demo/.agents/work-and-off-duty.md` for the current dated roster and scene order. Normal day work is 09:00–17:30 with meal breaks; specific evening checks use split shifts. Research staff preserve the fixed 20:00–20:03 receptions and station staff rotate ordinary broadcasts; neither heroine must attend every night. June 19/26/27 are full shared days off, June 16 afternoon is off, June 24 afternoon is recovery leave, June 28 is morning acceptance only. June 26 is Wednesday and 27 Thursday, not a weekend.

Four additional scene cards are integrated: June 11 Rin with the landlord after work, June 15 Haruka's home street and family stationery shop, June 17 Yumi's shopping between Rin's split shifts, June 19 Rin's solo library/bus morning. Show individual purposes and environments; do not turn residents into interview targets or append a mystery to every outing. The off-duty round had 81 main cards plus 2 early-handoff cards; the warning/aftermath round had 86 plus 3; the current coherence revision has 89 plus 3, a 114.5k single-route budget and 14 QS modules.

June 16's first personal invitation is now at Rin's lodging; its six-minute backup is her own project. June 18 Rin hears an ordinary public web broadcast at home, and June 19 the substitute editor forwards the service desk’s completed umbrella collection notice; no extra temporal reception or compulsory holiday office work. June 20 noodles follow 17:30 departure. June 21's personal editing is 17:45–18:45, so Rin cannot know that evening's future audio yet. June 25 Rin submits her own application from home after work; June 26 returns a privately borrowed record catalog, not station adapters. Maintain June 19 name change, June 20 first entry into Rin's room and June 27 mutual confession. June 23 remains an exceptional emergency, followed by actual rest.

The current 19-case production story suite normally reads the new off-duty scenes and revised home/phone transitions, preserving all three endings and save/navigation checks. Its click bound is 2400 for the longer sections, not a bypass of expected prose order. Recount QS, update current status and validate native bytecode build→Web build→story regression after further changes.

## Contemporary demo media logic

Read `demo/.agents/contemporary-media.md` (repository-relative). Set in 2019, the community FM station distributes local FM and web/app programming alongside routine scheduling, logs, and archive transfers; show concrete local verification and individual listeners rather than inventing anachronistic tech. The research lease buys a read-only output tap, space and independent logging/checking labor; existing wiring and cooperation make it economical, while another suitable source or documented network feed remains possible. Audio can carry encoded measurements; neither human voices nor old archives power the anomaly. Archive work selects problematic older digital and analog material for a funded exhibit, permitted family copies and editorial reuse. Separate enhancement from invented reconstruction, and let Rin and Mara verify names, dates and permissions through real tasks. These changes are in arrival, commission, restoration and chapter01; preserve prologue normal-reading assertions and refresh the count after edits.

## Progressive warning, deliberate concealment and aftermath

Read `demo/.agents/warning-and-aftermath.md` for the current integrated revision. A replacement monitor uses an obsolete channel table; local monitoring and preview inherit it, while independent raw channels remain intact. Distinguish the 20:00–20:03 acquisition from 20:12 identifiable fire/location, 20:35 partial name/date and 21:05 verified complete export. Each existing file is immutable; no generative word filling, extra temporal reception or signal becoming stronger near death. Report facility danger at 20:12, share that clip with Mara, and treat Rin withholding later name/death details as her failure, not a necessary safety policy. July investigation closes the mundane channel-error question.

June 20 resident follow-up precedes June 23 investigation: a permitted passage signature was merged into a false complaint-resolution reply, and lawful drain-cleaning footage was cropped to suggest interference. Full records disprove that allegation; Reiko knowingly approved misleading documents, selected footage and extended unrepaired test exceptions. Mayu acknowledges her own temporary-test approval and lack of reinspection; Yumi corrects her unverified forwarding. Source-branch fire results from unisolated electrical danger, obstructed drainage and defective fire separation, not intentional ignition. Current-branch inspection cannot certify unseen source events or prosecute a death that did not occur. Preserve timely professional isolation.

The active plan is 89 main cards/114.5k and 3 handoff cards/3.6k (92 unique); chapter03 now 19.5k, chapter07 now 13k, epilogue 7k, other totals unchanged. There remain 14 QS modules and six choice groups. July residents' meeting and November final replies close accountability, corrective work, compensation and archive delivery, while September dating remains. Both complete evidence branches resolve their records; early handoff has the same public safety/accountability outcome and an open relationship. The chapter menu epilogue date spans June–November. Production regression now has 19 cases, with new normal-reading checks of progressive understanding, allegation versus verified evidence, and later-life closure. Consult current manuscript status/count for measured prose and final validation.

## Current demo coherence revision

Read `demo/.agents/coherence-review.md` first for the latest integrated narrative baseline. All 14 QS modules were reviewed for presence, knowledge, time and work continuity. Rin’s relocation-sound contract includes selected restoration/catalog work and the old-port feature mix/stems, with two paid field visits (June 14/15). Mara handles recording/interviews, local sources and ordinary equipment liaison; Haruka handles introductions and everyday editing under Yumi, who commissions, schedules and approves. Limited source/interface checks are arranged work, not unlimited unpaid research. Mara’s June 21 off-duty course sample is private; Haruka requests a 20-second harbor excerpt June 28 for the June 30 feature.

Ordinary traffic, weather, public reporting and existing station material do not require individual resident approval on each use. Keep private family transfers and private conversations out of public programs unless that use is agreed. The birthday submission was broadcast last June; its family copy and dated replay are distinct uses. Do not turn every dialogue into a permission exchange.

June 16 lunch establishes the four-person South Bay outing, confirmed June 18. June 19 Rin visits the library 09:00–09:50, joins Mara/Haruka/Yumi at 10:30, plays ball and shares lunch; Haruka/Yumi leave by 13:20 bus for school work/dentist. The station has substitute coverage. Rin/Mara keep their prearranged 14:00 lighthouse meeting and retrieve the stored ball afterward. The beach is now one compact node/card, with the other two 1.5k budgets moved to the June 26 cruise and cafe; there is no extra echo, recording assignment, swim rescue or early romantic name change.

The pump cools research equipment. Noise shows operation, not an electrical diagnosis. Preserve June 12 complaint call, June 20 owner’s visit about 22:30–23:40 noise, early-shift spouse, ineffective daytime inspection, passage signature and water-damaged tools; the full passage form arrives that evening. June 21 independent nighttime measurement leads to June 22 advice against additional tests after 22:00. This does not pre-cancel the 18:40 acceptance or 20:00 reception. June 22 fire warning triggers overnight closure/main disconnection and auxiliary investigation. June 23 new evidence proves continued use of a withdrawn reply, cropped footage and approvals; it is not the first discovery of the complaint. July/November close sleep, drainage, independent checks, corrections and actual payments.

Keep the normal-reading 19-case story regression, including the single beach node through the lighthouse, June 20 complaint, June 26 cruise/cafe and June 27 confession. Current scope is 89 main cards/114.5k plus 3 handoff cards/3.6k, 92 unique cards; extra alternative budget 5.55k. Actual complete-route prose 90,205–90,288 has reached the 90k lower bound but is not a finished literary manuscript. Recount and update status after QS changes; historical revision documents do not override this baseline.

## Varied demo leisure scenes

User correction: one June 19 beach outing is enough. Keep `daily-beach-outing` as a condensed scene with gathering, a short ball game, lunch/photo and departure. Delete the separate beach-arrival/ball/lunch nodes and 03-04f/g cards. Add `daily-harbor-cruise` and `daily-cafe-afternoon` in chapter07: June 25 dinner invitation/booking; June 26 10:30–11:10 public cruise around uninhabited White Island, lunch ashore, private shopping, cafe around 14:20–15:30, then the existing street invitation for June 27. No extra echo, water rescue, early confession or holiday work. This redistributes two 1.5k budgets: chapter03 has 19 cards/19.5k; chapter07 has 10 cards/13k. Total 89 main/114.5k plus 3 handoff/3.6k remains. Keep normal-reading checks of each distinct outing into confession, and update counts; images remain deferred. See `demo/.agents/coherence-review.md` and current scene cards.

## Demo literary polish

The latest integrated prose pass is archived in `demo/.agents/prose-review.md`: 79 passage edits across 14 QS modules. Remove author explanations after already legible actions; do not mechanically ban “没有”, short replies, metaphors or reflective narration. Preserve Rin’s limited viewpoint and her self-justification while withholding the warning. Remote characters’ gestures cannot be narrated as observed; use audible pauses or received files. Differentiate professional voices by role and concrete tasks. Retain explicit mutual confession/consent, but give repeated intimate beats distinct reactions. Present aftermath accountability through the couple’s reading and questions without dropping compensation, correction, archive or source-branch limits. All nodes/choice IDs and chronology remain. Update existing normal-reading assertions when wording changes without weakening the evidence being checked; compile the same final QS for native/Web, run the 19-case story regression, and refresh the measured-count archive.


## Demo plain Chinese review

Read `demo/.agents/plain-language-review.md` and `writing-guide.md` when revising demo prose. Use common Chinese collocations and explicit action/object phrases in dialogue, narration, choices and author-facing summaries. Distinguish checking a recording, inspecting a connector and confirming receipt instead of shortening every action to “核”. Use role-appropriate speech: private work can be “交作品”, contract dates can remain “交付日期”. Explain necessary technical conditions in context; retain both power-source isolation, remaining-energy disposal, local scheduled-test cancellation and independent site verification. Never replace these distinct facts with a vague “停了”. Check adjacent actions for causal sense, not only vocabulary. The audio verification choice now displays “先核对节目的原始录音”; its ID remains `verify-audio`. Update existing normal-reading assertions with wording changes, compile the same QS for native and Web, run the 19-case production story regression, and refresh manuscript counts. Images remain deferred.


## Demo paragraph and continuity review

See `demo/.agents/narrative-flow-review.md`. Plain vocabulary alone does not make natural narrative: read adjacent replies, subject/object relationships, physical action order and Rin's knowledge together. Avoid narrator explanations that merely certify an already visible character arc. Keep necessary inner hesitation, source provenance and safety conditions. Track phones versus mouse input, handed objects, books already put away, and recorded versus directly visible actions. Original recordings permit remembered context only when Rin actually attended their creation; a future recording is not a person available for questions. Mara's June 21 private course recording follows her existing admission and must not be relabeled as an admission application. Preserve explicit mutual confession and kiss consent without turning ordinary assistance into repeated formal permission dialogue. Check newly introduced prose for continuity before running final native/Web builds and the 19-case production story regression; update manuscript measurements and current docs together.


## Demo full-manuscript continuity pass

Read `demo/.agents/full-read-review.md`. Audit source passages and alternate replies in context, including scene entry/exit, item custody, prior knowledge, dates inclusive of deadlines, first invitations and dialogue callbacks. Never give an unidentified recording a revealing speaker label; fragmented excerpts must preserve the full source's word order. Separate the fixed 20:00–20:03 reception from later replay and discussion. After a local rewrite, recheck the adjacent actions: setting down a two-person equipment box precedes browsing books; lending a paper novel requires a separate reading source if its owner finishes it before return. Preserve Rin's limited viewpoint and the existing safety/romance rules. Update current narrative docs and measured counts with QS; an achieved length threshold does not prove scene-budget completion or literary quality.

Normal-reading browser checks must allow the revealed dialogue to paint before advancing again. Keep content/order assertions intact when improving frame synchronization, and validate the final compiled QS rather than a build predating the last prose correction.


## Demo dialogue continuity review (2026-09-13)

Read `demo/.agents/dialogue-coherence-2026-09-12.md` for the latest all-14-module pass. Revise connected exchanges, not isolated synonyms: identify what each question asks, which person performs the next action, and what evidence supports the answer. Preserve intentional avoidance during Rin’s warning concealment; remove accidental non sequiturs, invented prior dialogue, premature conclusions and repetitive misunderstandings of ordinary objects. Track agreed meeting times, film/loan follow-through, clothing, physical handoffs and source versus receipt timestamps. A screenshot or file count cannot prove audio completeness; a current measurement cannot become an earlier unperformed measurement. Re-read new wording on both sides before validation.

Preserve both material-custody choices: witnessed preservation transfers originals to the designated custodian after comparing copies, while formal follow-up records the original custodian and retains authorized copies. No new safety outcome or romance condition follows from this wording. The added June 27 film scene follows the agreed outing, uses existing night-room art, retains Mara’s date outfit and commits the seated logical position.

Current validation uses the existing three-ending production story suite with 46 authored acting/image checkpoints, including the film scene, rather than the historical 19-case counts in earlier revision notes. Update prose anchors without weakening behavior checks. Recount all 48 reachable choice combinations, update current manuscript documents, compile the shared native script to bytecode, build Web and run the production story suite on the final text. Old demo save compatibility is not required.

The shared `analyzeQuaScript` result includes AST-derived `previewSteps` for waiting dialogue/choice steps, with original compiler step indexes and zero-based source ranges. Editor adapters convert these to one-based Monaco lines for preview-to-cursor. Action-only steps execute during replay but are not independent waiting targets. Reuse the existing parse; this does not introduce editor-specific grammar.

## Source outline tooling

- When packaging the QuaScript extension, keep both bundles on the Node.js platform and run the language-server protocol smoke test against `server/server.cjs`. Install the VSIX in a clean VS Code profile and verify that opening and formatting a `.qs` file works outside the monorepo.
- Publish `quajs.quascript` with `vscode-publish.yml` on `main`. Verify the release inventory and the installed VSIX first. Keep the checked archive unchanged for Marketplace OIDC publication.
- `extractQuaScriptStoryDeclaration(source, { includeOutline: true }).outline` returns compiler-derived static chapter/scene/entry/node/label/choice symbols; `collectQuaScriptOutline(parsed)` reuses an existing AST. Each symbol carries its original zero-based UTF-16 `SourceRange` and optional parent index. Literal ids/titles are read without evaluating metadata expressions; TypeScript blocks and comments never become story declarations.
- Preserve multiline and indented decorator locations, including CRLF source. Decorator ranges begin at `@`, not at the start of indentation. The inspector uses these ranges for definition destinations, including repeated ids and choice options, instead of line-based regular expressions.
- Project-inspector exposes source documents through `storyTree.outline` and accepts an explicit `files` index to share host scan limits. Parse failures are reported as `story.source_parse_failed`; do not silently equate a failed parse with an empty story. Source hierarchy does not establish runtime execution order or infer branches controlled by host TypeScript.
- Validate outline/range changes with compiler, language-server and project-inspector tests/typechecks and the editor's Demo outline unit/Electron smoke checks. The editor source tree groups equal chapter ids with different titles separately and indexes saved editable files only.

- Outline generation is opt-in for tooling; default story extraction used by Quack must not add source-outline payload to shipped runtime package metadata. Monaco capture-array rules must capture leading whitespace as their own token to avoid runtime tokenization exceptions on indented declarations/dialogue.

## Editor AI writing source adapter

The built-in `@quajs/editor-novel-writer` uses compiler document parsing and dialogue text ranges for current-project authoring. Prose conversion encodes structural and interpolation-like text as literal JSON string expressions, never executable model code. Intelligent rewrite maps every revised paragraph to an original AST anchor and supports count/speaker changes. It restores existing dynamic expressions through validated manuscript spans, retaining expression identity, order and source execution location. Decorated anchors, occupied control-flow zones, choices, TypeScript and metadata are preserved; incompatible changes block rather than silently changing executable contracts. The project compiler checks preview/application, and source/selection/revision snapshots persist with writing tasks. It produces guarded Monaco drafts, not runtime QPK content or direct disk writes. Validate selection offsets (including CRLF/Unicode), code-looking literal text, round trips, conflicts and actual Electron source/save integration.

## Shared decorator language service

`@quajs/language-server` indexes active decorator bindings with the compiler resolver. Completion and hover include package descriptions and DSL parameter names; completion edits preserve `@` and replace the entire existing name or quoted value. The tolerant lexical index handles multiline/incomplete arguments, nested expressions, strings, templates and comments while excluding embedded script blocks. `getQuaScriptSignatureHelp` and LSP `textDocument/signatureHelp` expose the active DSL parameter from language metadata. Missing metadata does not imply that the runtime helper has the same argument list.

`getQuaScriptDefinitions` resolves decorator bindings through TypeScript, including local re-exports and caller-provided unsaved files. Keep editor navigation scoped to its project file policy. LSP clients may navigate dependency definitions. The standalone LSP uses the Node ESM `vscode-languageserver/node.js` entry, keeps it external in the library build, reuses a disposable TypeScript session and discards superseded diagnostic results. Validate the built stdio entry with `node packages/build/language-server/test/lsp-smoke.mjs` as well as the language-server tests.

## Positioned scene image example

`@BackgroundLayer('letter', 'inserts/letter.png', { x: 320, y: 180, width: 480, height: 320, fit: 'contain', zIndex: 10 })` adds/replaces an image by id without discarding the existing image/video background. Values use logical stage units. Multiple ids coexist behind characters; `zIndex` orders the background composition. `@RemoveBackgroundLayer('letter')` removes one; `@ClearBackgroundLayers()` preserves the retained base. See `../quajs-plugin-background/SKILL.md` for runtime updates, transitions and package provenance. Screenshot mode is an optional engine/UI plugin (`ScreenshotModePlugin`, H toggle), not new QuaScript grammar.

To animate a placed image, enable animation decorators and target `backgroundLayer:letter` with `@AnimationTimeline` / `@Key`. Layer tracks use `x`, `y`, numeric `width`/`height`, `scale`, `rotation`, `opacity`; positions are logical stage units. For example, group `@Key('backgroundLayer:letter', 'x', 0, 320)` and `@Key('backgroundLayer:letter', 'x', 800, 700, 'easeOutCubic')` under `@AnimationTimeline(800, true)` after adding the layer. The `true` waits for completion; omit it for simultaneous dialogue. Default final values persist in engine state. A reusable definition targeting `self` can play with `@PlayAnimation('letter.slide', 'self=backgroundLayer:letter', true)`. Screenshot mode does not pause the animation.


## Development source markers

`QuaScriptTransformer({ ... }, { editorPreview: true })` may prepend a pipeline source marker to standalone QS steps for authoring tools. Ranges are the compiler's original UTF-16 ranges (including attached decorators), with one-based display lines and an exact source slice; preserve CRLF and Unicode. The Vite adapter enables this only for `serve` with `VITE_QUA_EDITOR_PREVIEW=1`, bypassing shared transform caches so instrumented code cannot leak into production. Default compiler output and all Vite builds contain no marker or duplicated source text. Embedded `qs` templates are not editable through this preview protocol. Keep shared parser/language-server semantics and no editor-specific syntax. Validate with the compiler serve/build cache regression and the Electron scene debugger's final production-bundle scan.

## Reusable background transitions

`@SetBackground(asset, { transition: definition })` accepts `defineBackgroundTransition` values imported from a TypeScript module in a script block. Definitions use normalized incoming/outgoing numeric keyframes or a custom shader pair (`glsl`, `wgsl`, vec4 `params`); durations and parameters can be overridden with ordinary object spread. `@BackgroundTransition(definition)` accepts the object form for the current picture. This is package-owned decorator lowering, not new QuaScript syntax. Replacement without options now performs a 300 ms crossfade after assets are prepared; `{ type: 'instant' }` opts out. Keep shader/program logic in imported TypeScript and consult `docs/design/background-transitions.md` for the shared Web/native contract.

Decorator parsing must preserve Babel expression nodes for object spreads, computed properties, methods and array spreads/holes. Do not reduce those expressions to static records/arrays: doing so silently loses transition definitions and parameter overrides. Plain literal records remain available to static authoring tools.

## Static resource hints

Decorator compilers may return `assetHints` alongside their runtime call. The generic compiler stores these as `GameStep.metadata.assetHints` while preserving story-point metadata. Background/character compilers extract literal assets and literal character/expression/sprite selections only; dynamic calls, getters and interpolated expressions stay deferred to the step's `run`. Native uses the engine's bounded `assets/preload` lookahead to prepare images before use. This is advisory and never executes later code or commits a branch. Validate `transformer.test.ts` and the engine asset-hint tests when changing this boundary.


Audio play options accept `playbackRate` in the range 0.25–4. `@SetAudioPlaybackRate('bgm', 1.5)` lowers through the audio package compiler to an engine-owned projection update, preserving track identity and paused state. Rate changes pitch as well as content speed; renderer device clocks must reflect the multiplier. See `quajs-plugin-audio` for actual Creator/Web/native processing validation.

Use standalone `@GotoScene(scene('id'))`, `@PushScene(scene('id'), { presentation: 'overlay' })` and `@PopScene()` steps. Register returnable scene factories. Popping resumes after the push step, including across a slot reload. The demo opening routes through `demo/src/game/ui/after-opening.qs`.

### Japanese dialogue and stable voice IDs

Place a unique `@LineId('arrival-001')` and `@PlayVoice('voice/ja/arrival-001.mp3', { id: 'scene-voice' })` immediately above the spoken line. Reuse the channel to interrupt a previous take. Stop it with `@StopVoice()` on the first silent narration, including entry from another module. For conditional dialogue use the same scope.pick condition for speech, asset path and lineId, suffixing the base with -opt0 and -opt1. Exercise both routes. Preserve IDs on edits. The sibling QuaTTS extractor applies the adjacent voice-readings.json only to synthesis and retains the authored subtitles. Recheck the saved project in Voice Studio before exporting. Keep private demo scripts and audio outside the tracked sample project.
