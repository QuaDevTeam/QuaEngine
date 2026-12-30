# QuaScript Compiler

A TypeScript-first DSL compiler for QuaEngine that transforms QuaScript dialogue syntax into executable TypeScript modules and importable standalone `.qs` files.

## Features

- **Simple Dialogue Syntax**: Write character dialogue using `Character: Text` and bare narration lines with no speaker
- **Decorator System**: Use `@Decorator()` syntax for actions and effects
- **Decorator Auto-Collection**: Discover plugin decorators from project metadata by default, with an opt-out switch
- **Template Literals**: Full TypeScript template string support with `${expression}`
- **Standalone Modules**: Compile `.qs` files into importable script factories
- **Typed `.qs` Files**: Use `<script lang="ts">`, `<script setup lang="ts">`, and typed `Scope`
- **Vite Plugin**: Integrated through `@quajs/vite-plugin` for Vite builds and HMR
- **CLI Tool**: Standalone `qua-script` compiler, linter, and formatter
- **Type Safety**: Generates typed TypeScript output and `.d.ts` declarations

## QuaScript Syntax

### Basic Dialogue

```typescript
function scene1() {
  dialogue(qs`
    Jack: Hello world!
    Rain folds over the station roof.
    John: How are you doing?
    Jack: I'm doing great, thanks!
  `)
}
```

### With Decorators

```typescript
function scene1() {
  dialogue(qs`
    @AudioChapter('chapter-1', {
      voiceMap: {
        'chapter-1:1': 'voice/hello',
      },
      bgm: 'bgm/chapter-1',
    })
    @PlayBGM('bgm/chapter-1')
    Jack: Hello world!

    @SetSprite('john_happy.png')
    @PlayVoice('voice/hello')
    John: How are you doing?
  `)
}
```

### With Template Expressions

```typescript
function scene1() {
  const playerName = 'Hero'
  dialogue(qs`
    Jack: Hello ${playerName}!
    John: Nice to meet you, ${playerName}.
  `)
}
```

### Choices and Branching

```qs
- Visit the harbor -> harbor if scope.hasTicket
- Stay at the station -> station

@Choice('Inspect the locked gate', node('gate'), {
  id: 'inspect-gate',
  disabled: !scope.hasKey,
  disabledReason: 'Requires the brass key',
})
```

Choice lines use `- Option -> target` with an optional `if <condition>` guard, or omit `-> target` to record the selection and continue to the next step. `@Choice(text, target?, options?)` accepts structured options such as `id`, `disabled`, `disabledReason`, `thumbnail`, and typed targets (`node(...)`, `label(...)`, `scene(...)`, `script(...)`, `packageNode(...)`).

### Standalone `.qs` Files

```qs
<script lang="ts">
import { formatName } from './logic.ts'

export interface Scope {
  playerName: string
}
</script>

<script setup lang="ts">
const displayName = formatName(scope.playerName)
</script>

@PlayVoice('voice/hello')
Jack: Hello ${displayName}!
```

```typescript
import { dialogue } from '@quajs/engine'
import intro from './intro.qs'

dialogue(intro)
dialogue(intro, { playerName: 'Hero' })
```

Standalone `.qs` compilation targets TypeScript, not JavaScript. The generated factory is typed as `GameStep[]`; if the module script exports `interface Scope` or `type Scope`, that type is used for the `scope` parameter. QuaScript expressions are normal TypeScript expressions: read external inputs through `scope` (for example `scope.playerName`), while local bindings declared in `<script setup>` (such as `displayName` above) can be referenced directly.

### Decorator Resolution

QuaScript decorator names are resolved in this order:

1. built-in engine decorators
2. explicit `decoratorMappings`
3. decorators activated by value imports in the current file
4. auto-collected plugin decorators discovered from package metadata

Plugins no longer inject custom compiler modules into QuaScript. They may only contribute decorator metadata and runtime functions. If a plugin decorator is neither registered explicitly, imported in the current `.qs`/host module, nor auto-collected, compilation fails with an unknown decorator error.

When you want local, explicit wiring inside a standalone `.qs` file, import any value from the plugin module in `<script lang="ts">`:

```qs
<script lang="ts">
import { decorators } from '@quajs/plugin-background'
</script>

@SetBackground('classroom.png')
Yuki: Ready.
```

To disable project-wide automatic decorator collection, set `decorators.autoCollect: false` in QuaScript tooling config, set `autoCollectDecorators: false` in the Vite/plugin API, or pass `--no-auto-collect-decorators` to the CLI.

## Installation

```bash
npm install @quajs/script-compiler
```

## Usage

### Vite Plugin

```typescript
import { quaScriptPlugin } from '@quajs/script-compiler'
// vite.config.ts
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [
    quaScriptPlugin({
      autoCollectDecorators: true,
      include: /\.(qs|ts|tsx|js|jsx)$/,
      exclude: /node_modules/
    })
  ]
})
```

### CLI Usage

```bash
# Compile a single file
qua-script compile scene1.qs
qua-script compile scene1.ts

# Specify output file or explicit decorator mappings
qua-script compile -i scene1.ts -o scene1.compiled.ts
qua-script compile scene1.qs --no-auto-collect-decorators
qua-script compile scene1.qs --decorator-mappings '{"CustomAction":{"function":"runCustomAction","module":"./actions"}}'

# Generate a TypeScript arbitrary-extension declaration (.d.qs.ts), or emit declarations only
qua-script compile scene1.qs --declaration
qua-script compile scene1.qs --declaration-only

# Lint and format QuaScript files
qua-script lint "src/**/*.qs"
qua-script lint "src/**/*.qs" --json --max-warnings 0
qua-script lint "src/**/*.qs" --fix
qua-script format "src/**/*.qs" --check
qua-script format "src/**/*.qs" --write
```

`--declaration` emits a `.d.qs.ts` declaration file alongside each `.qs` module (compatible with TypeScript `allowArbitraryExtensions`), while `--declaration-only` writes `.d.qs.ts` files without emitting compiled runtime code. `--decorator-mappings <json>` merges inline JSON decorator mappings on top of project configuration.

`qua-script lint` always runs parser/document and style lint. When `@quajs/language-server` is resolvable from the current project it also runs virtual TypeScript diagnostics and project/story diagnostics. If the language server cannot be loaded, the CLI prints a warning and falls back to parser/style lint only instead of silently omitting project diagnostics.

`qua-script format` is conservative: it preserves `<script lang="ts">` and `<script setup lang="ts">` content byte-for-byte, trims DSL trailing whitespace, collapses excessive blank lines, attaches decorators to their target statement, preserves line-ending policy, and inserts a final newline by default.

QuaScript tooling reads configuration from `quascript.config.json`, `qua.config.json#quascript`, or `package.json#quascript`:

```json
{
  "decorators": {
    "autoCollect": true,
    "mappings": {
      "SetBackground": {
        "function": "setBackgroundWithEngine",
        "module": "@quajs/plugin-background"
      }
    }
  },
  "lint": {
    "rules": {
      "QS_STYLE_TRAILING_WHITESPACE": "error",
      "QS_STYLE_MULTIPLE_BLANK_LINES": "warning",
      "QS_STYLE_DECORATOR_SPACING": "warning",
      "QS_STYLE_FINAL_NEWLINE": "warning"
    }
  },
  "format": {
    "maxBlankLines": 1,
    "insertFinalNewline": true
  },
  "files": {
    "include": ["src/**/*.qs"],
    "exclude": ["node_modules/**", "dist/**", ".git/**", ".qua/**", "coverage/**"]
  }
}
```

`decorators.autoCollect` and `decorators.mappings` are shared by the CLI, Vite compilation, language server, and VS Code extension so editor semantics stay aligned with build-time compilation. When `files.include` is omitted, it defaults to `["**/*.qs"]` (narrowed to `["src/**/*.qs"]` in the example above).

### Programmatic Usage

```typescript
import { QuaScriptTransformer } from '@quajs/script-compiler'

const transformer = new QuaScriptTransformer()
const compiledCode = transformer.transformSource(sourceCode)
```

For standalone `.qs` source, use `compileQuaScriptModuleToTs(source)` or `transformer.transformModuleSource(source)`.

## Transformation Example

**Input:**

```typescript
import { dialogue } from '@quajs/engine'

function part1() {
  const time = 'minutes ago'
  dialogue(qs`
    @AudioChapter('chapter-1', {
      voiceMap: {
        'chapter-1:1': 'voice/page.wav',
      },
    })
    @PlayVoice('voice/page.wav')
    Jack: I said it.

    John: That's not what we talked about before.

    @SetSprite('xx.png')
    Jack: Yes, but I said it ${time}.
  `)
}
```

**Output (with `moduleId: 'scenes/part1.ts'`):**

```typescript
import { speakWithEngine, spriteWithEngine } from '@quajs/character'
import { configureAudioChapterWithEngine, playVoiceWithEngine } from '@quajs/plugin-audio'

function part1() {
  const time = 'minutes ago'
  dialogue([
    {
      uuid: 'qs:scenes/part1.ts:8f3a1c92',
      run: async (ctx) => {
        await configureAudioChapterWithEngine(ctx.engine, 'chapter-1', { voiceMap: { 'chapter-1:1': 'voice/page.wav' } })
        await playVoiceWithEngine(ctx.engine, 'voice/page.wav', { lineId: 'chapter-1:1', chapterId: 'chapter-1', characterId: 'Jack' })
        await speakWithEngine(ctx.engine, 'Jack', 'I said it.')
      }
    },
    {
      uuid: 'qs:scenes/part1.ts:4b7e2d10',
      run: async (ctx) => {
        await speakWithEngine(ctx.engine, 'John', 'That\'s not what we talked about before.')
      }
    },
    {
      uuid: 'qs:scenes/part1.ts:c5190e4a',
      run: async (ctx) => {
        await spriteWithEngine(ctx.engine, 'Jack', 'xx.png')
        await speakWithEngine(ctx.engine, 'Jack', `Yes, but I said it ${time}.`)
      }
    }
  ])
}
```

### Step IDs

Saves, rewind and read progress refer to steps by ID: `qs:<moduleId>:<hash>`. The hash covers only the step's own source, so other lines can be added, moved or removed without affecting it. Editing a line gives it a new ID. A line released with a `@LineId` keeps its ID when its text changes. Identical steps are numbered (`:2`, `:3`).

`moduleId` defaults to the script's path in the project for the CLI and the Vite plugin. Quack sets it for packages and bundles. Pass it yourself when you call the compiler directly; without it every compile creates new random IDs.

## Available Decorators

Decorators are discovered from package metadata and package-local compiler subentries. The current workspace provides these core feature decorators:

| Decorator                                                                                                                                                                                                                             | Function                                                                 | Module                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ---------------------------- |
| `@GotoScene(target, options?)`                                                                                                                                                                                                        | `gotoScene`                                                              | `@quajs/engine`              |
| `@PushScene(target, options?)`                                                                                                                                                                                                        | `pushScene`                                                              | `@quajs/engine`              |
| `@PopScene()`                                                                                                                                                                                                                         | `popScene`                                                               | `@quajs/engine`              |
| `@Choice(text, target?, options?)`                                                                                                                                                                                                    | `showChoices` / choice step                                              | `@quajs/engine`              |
| `@SaveToSlot(slotId, metadata?, options?)`                                                                                                                                                                                            | `saveToSlot`                                                             | `@quajs/engine`              |
| `@LoadFromSlot(slotId, options?)`                                                                                                                                                                                                     | `loadFromSlot`                                                           | `@quajs/engine`              |
| `@QuickSave(metadata?, options?)`                                                                                                                                                                                                     | `quickSave`                                                              | `@quajs/engine`              |
| `@QuickLoad()`                                                                                                                                                                                                                        | `quickLoad`                                                              | `@quajs/engine`              |
| `@AutoSave(metadata?, options?)`                                                                                                                                                                                                      | `autoSave`                                                               | `@quajs/engine`              |
| `@FlowControl(mode)` / `@FlowControlPolicy(policy)` / `@ResetFlowControlPolicy()`                                                                                                                                                     | `setFlowControlMode` / `setFlowControlPolicy` / `resetFlowControlPolicy` | `@quajs/engine`              |
| `@Skippable(enabled?)` / `@NoSkip()`                                                                                                                                                                                                  | `setFlowControlPolicy`                                                   | `@quajs/engine`              |
| `@Forwardable(enabled?)` / `@NoForward()`                                                                                                                                                                                             | `setFlowControlPolicy`                                                   | `@quajs/engine`              |
| `@AutoAdvanceable(enabled?)` / `@NoAutoAdvance()`                                                                                                                                                                                     | `setFlowControlPolicy`                                                   | `@quajs/engine`              |
| `@RollbackAnchor(reason?, metadata?)`                                                                                                                                                                                                 | `createRollbackAnchor`                                                   | `@quajs/engine`              |
| `@RollbackBoundary(reason?, metadata?)` / `@NoRollback(reason?, metadata?)`                                                                                                                                                           | `markRollbackBoundary`                                                   | `@quajs/engine`              |
| `@FixRollback(metadata?)`                                                                                                                                                                                                             | `fixRollback`                                                            | `@quajs/engine`              |
| `@Chapter(value, options?)`                                                                                                                                                                                                           | `setStoryMetadataWithEngine`                                             | `@quajs/plugin-story-graph`  |
| `@Scene(value, options?)`                                                                                                                                                                                                             | `setStoryMetadataWithEngine`                                             | `@quajs/plugin-story-graph`  |
| `@Entry(value, options?)`                                                                                                                                                                                                             | `setStoryMetadataWithEngine`                                             | `@quajs/plugin-story-graph`  |
| `@Node(value, options?)`                                                                                                                                                                                                              | `setStoryMetadataWithEngine`                                             | `@quajs/plugin-story-graph`  |
| `@Label(value, options?)`                                                                                                                                                                                                             | `setStoryMetadataWithEngine`                                             | `@quajs/plugin-story-graph`  |
| `@Lane(value, options?)`                                                                                                                                                                                                              | `setStoryMetadataWithEngine`                                             | `@quajs/plugin-story-graph`  |
| `@Route(value, options?)`                                                                                                                                                                                                             | `setStoryMetadataWithEngine`                                             | `@quajs/plugin-story-graph`  |
| `@StoryTimeline(value, options?)`                                                                                                                                                                                                     | `setStoryMetadataWithEngine`                                             | `@quajs/plugin-story-graph`  |
| `@Protagonist(value, options?)`                                                                                                                                                                                                       | `setStoryMetadataWithEngine`                                             | `@quajs/plugin-story-graph`  |
| `@Interaction(value, options?)`                                                                                                                                                                                                       | `setStoryMetadataWithEngine`                                             | `@quajs/plugin-story-graph`  |
| `@EmitStoryEvent(type, payload?)`                                                                                                                                                                                                     | `emitStoryEventWithEngine`                                               | `@quajs/plugin-story-graph`  |
| `@ChapterSelect(options?)`                                                                                                                                                                                                            | `setStoryChapterSelectWithEngine`                                        | `@quajs/plugin-story-graph`  |
| `@SetBackground(asset, options?)`                                                                                                                                                                                                     | `setBackgroundWithEngine`                                                | `@quajs/plugin-background`   |
| `@ClearBackground(options?)`                                                                                                                                                                                                          | `clearBackgroundWithEngine`                                              | `@quajs/plugin-background`   |
| `@VideoBackground(asset, options?)`                                                                                                                                                                                                   | `setVideoBackgroundWithEngine`                                           | `@quajs/plugin-background`   |
| `@SetLayeredBackground(options?)`                                                                                                                                                                                                     | `setLayeredBackgroundWithEngine`                                         | `@quajs/plugin-background`   |
| `@BackgroundLayer(id, asset, options?)`                                                                                                                                                                                               | `addBackgroundLayerWithEngine`                                           | `@quajs/plugin-background`   |
| `@RemoveBackgroundLayer(id, options?)`                                                                                                                                                                                                | `removeBackgroundLayerWithEngine`                                        | `@quajs/plugin-background`   |
| `@ClearBackgroundLayers(options?)`                                                                                                                                                                                                    | `clearBackgroundLayersWithEngine`                                        | `@quajs/plugin-background`   |
| `@BackgroundTransition(type?, duration?, easing?)`                                                                                                                                                                                    | `transitionBackgroundWithEngine`                                         | `@quajs/plugin-background`   |
| `@BackgroundLayerTransition(layerId, type?, duration?, easing?)`                                                                                                                                                                      | `transitionBackgroundLayerWithEngine`                                    | `@quajs/plugin-background`   |
| `@ShowCgOverlay(asset, options?)`                                                                                                                                                                                                     | `showCgOverlayWithEngine`                                                | `@quajs/plugin-background`   |
| `@HideCgOverlay(options?)`                                                                                                                                                                                                            | `hideCgOverlayWithEngine`                                                | `@quajs/plugin-background`   |
| `@AudioChapter(chapterId, options?)`                                                                                                                                                                                                  | `configureAudioChapterWithEngine`                                        | `@quajs/plugin-audio`        |
| `@LineId(id)`                                                                                                                                                                                                                         | `lineIdDirective`                                                        | `@quajs/plugin-audio`        |
| `@PlayVoice(asset?, options?)`                                                                                                                                                                                                        | `playVoiceWithEngine`                                                    | `@quajs/plugin-audio`        |
| `@PlayBGM(asset, options?)`                                                                                                                                                                                                           | `playBGMWithEngine`                                                      | `@quajs/plugin-audio`        |
| `@PlaySFX(asset, options?)`                                                                                                                                                                                                           | `playSFXWithEngine`                                                      | `@quajs/plugin-audio`        |
| `@PlayAmbient(asset, options?)`                                                                                                                                                                                                       | `playAmbientWithEngine`                                                  | `@quajs/plugin-audio`        |
| `@SetAudioGain(target, gainDbOrCurve, options?)`                                                                                                                                                                                      | `setAudioGainWithEngine`                                                 | `@quajs/plugin-audio`        |
| `@SetAudioEq(target, bands, options?)`                                                                                                                                                                                                | `setAudioEqWithEngine`                                                   | `@quajs/plugin-audio`        |
| `@SetAudioPlaybackRate(target, rate)`                                                                                                                                                                                                 | `setAudioPlaybackRateWithEngine`                                         | `@quajs/plugin-audio`        |
| `@SetAudioAutomation(target, propertyPath, curve, options?)`                                                                                                                                                                          | `setAudioAutomationWithEngine`                                           | `@quajs/plugin-audio`        |
| `@SetAudioSpatial(target, spatial, options?)`                                                                                                                                                                                         | `setAudioSpatialWithEngine`                                              | `@quajs/plugin-audio`        |
| `@SetAudioListener(listener, options?)`                                                                                                                                                                                               | `setAudioListenerWithEngine`                                             | `@quajs/plugin-audio`        |
| `@SetAudioRoom(room?)`                                                                                                                                                                                                                | `setAudioRoomWithEngine`                                                 | `@quajs/plugin-audio`        |
| `@SetAudioEffect(target, name, params?, options?)`                                                                                                                                                                                    | `setAudioEffectWithEngine`                                               | `@quajs/plugin-audio`        |
| `@ClearAudioEffect(target, name?)`                                                                                                                                                                                                    | `clearAudioEffectWithEngine`                                             | `@quajs/plugin-audio`        |
| `@StopAudio(target?, options?)`                                                                                                                                                                                                       | `stopAudioWithEngine`                                                    | `@quajs/plugin-audio`        |
| `@StopVoice(options?)`                                                                                                                                                                                                                | `stopVoiceWithEngine`                                                    | `@quajs/plugin-audio`        |
| `@StopBGM(options?)`                                                                                                                                                                                                                  | `stopBGMWithEngine`                                                      | `@quajs/plugin-audio`        |
| `@StopSFX(options?)`                                                                                                                                                                                                                  | `stopSFXWithEngine`                                                      | `@quajs/plugin-audio`        |
| `@StopAmbient(options?)`                                                                                                                                                                                                              | `stopAmbientWithEngine`                                                  | `@quajs/plugin-audio`        |
| `@PauseAudio(target?, options?)`                                                                                                                                                                                                      | `pauseAudioWithEngine`                                                   | `@quajs/plugin-audio`        |
| `@ResumeAudio(target?, options?)`                                                                                                                                                                                                     | `resumeAudioWithEngine`                                                  | `@quajs/plugin-audio`        |
| `@SeekAudio(target, positionMs, options?)`                                                                                                                                                                                            | `seekAudioWithEngine`                                                    | `@quajs/plugin-audio`        |
| `@Speaker(idOrAlias)`                                                                                                                                                                                                                 | speaker context                                                          | `@quajs/character`           |
| `@SpeakerName(value)`                                                                                                                                                                                                                 | `speakWithEngine` options                                                | `@quajs/character`           |
| `@SpeakerStyle(style)`                                                                                                                                                                                                                | `speakWithEngine` options                                                | `@quajs/character`           |
| `@SetSprite(asset, character?)`                                                                                                                                                                                                       | `spriteWithEngine`                                                       | `@quajs/character`           |
| `@ShowCharacter()` / `@ShowCharacter(options)` / `@ShowCharacter(character, options?)`                                                                                                                                                | `showWithEngine`                                                         | `@quajs/character`           |
| `@HideCharacter(character?)`                                                                                                                                                                                                          | `hideWithEngine`                                                         | `@quajs/character`           |
| `@HideAllCharacters()`                                                                                                                                                                                                                | `hideAllCharactersWithEngine`                                            | `@quajs/character`           |
| `@MoveCharacter(character, x?, y?, scale?, rotation?, anchor?)`                                                                                                                                                                       | `moveWithEngine`                                                         | `@quajs/character`           |
| `@SetExpression(expression, character?)`                                                                                                                                                                                              | `expressionWithEngine`                                                   | `@quajs/character`           |
| `@CharacterFade(character, from, to, duration?, optionsOrWait?, wait?)`                                                                                                                                                               | `playCharacterFadeWithEngine`                                            | `@quajs/character/animation` |
| `@CharacterEnter(character, direction, durationOrOptions?, optionsOrWait?, wait?)`                                                                                                                                                    | `playCharacterEnterWithEngine`                                           | `@quajs/character/animation` |
| `@CharacterExit(character, direction, durationOrOptions?, optionsOrWait?, wait?)`                                                                                                                                                     | `playCharacterExitWithEngine`                                            | `@quajs/character/animation` |
| `@DefineAnimation(id, duration)`                                                                                                                                                                                                      | `registerAnimationWithEngine`                                            | `@quajs/plugin-animation`    |
| `@AnimationTimeline(duration, wait?)`                                                                                                                                                                                                 | `playTimelineWithEngine`                                                 | `@quajs/plugin-animation`    |
| `@Key(property, at, value, easing?)` / `@Key(target, property, at, value, easing?)`                                                                                                                                                   | `defineAnimationKeyframe`                                                | `@quajs/plugin-animation`    |
| `@PlayAnimation(id, ...bindings, wait?)`                                                                                                                                                                                              | `playAnimationWithEngine`                                                | `@quajs/plugin-animation`    |
| `@Backlog(options)`                                                                                                                                                                                                                   | `setBacklogPolicyWithEngine`                                             | `@quajs/plugin-backlog`      |
| `@NoBacklog()`                                                                                                                                                                                                                        | `setBacklogPolicyWithEngine`                                             | `@quajs/plugin-backlog`      |
| `@UnlockGallery(entryId, options?)`                                                                                                                                                                                                   | `unlockGalleryEntryWithEngine`                                           | `@quajs/plugin-gallery`      |
| `@OpenGalleryScene(entryId, options?)`                                                                                                                                                                                                | `openGallerySceneWithEngine`                                             | `@quajs/plugin-gallery`      |
| `@UnlockAchievement(achievementId, options?)`                                                                                                                                                                                         | `unlockAchievementWithEngine`                                            | `@quajs/plugin-achievement`  |
| `@OpenAchievementBoard(options?)`                                                                                                                                                                                                     | `openAchievementBoardWithEngine`                                         | `@quajs/plugin-achievement`  |
| `@GrantInventoryItem(itemId, options?)`                                                                                                                                                                                               | `grantInventoryItemWithEngine`                                           | `@quajs/plugin-inventory`    |
| `@ConsumeInventoryItem(itemId, options?)`                                                                                                                                                                                             | `consumeInventoryItemWithEngine`                                         | `@quajs/plugin-inventory`    |
| `@SetInventoryItemQuantity(itemId, quantity, options?)`                                                                                                                                                                               | `setInventoryItemQuantityWithEngine`                                     | `@quajs/plugin-inventory`    |
| `@OpenUiSurface(surfaceKey, props?, options?)`                                                                                                                                                                                        | `openUiSurfaceWithEngine`                                                | `@quajs/plugin-ui-surface`   |
| `@UpdateUiSurface(surfaceKey, propsPatch, options?)`                                                                                                                                                                                  | `updateUiSurfaceWithEngine`                                              | `@quajs/plugin-ui-surface`   |
| `@CloseUiSurface(surfaceKey, options?)`                                                                                                                                                                                               | `closeUiSurfaceWithEngine`                                               | `@quajs/plugin-ui-surface`   |
| `@ShowLive2D` / `@HideLive2D` / `@ClearLive2D` / `@BindCharacterLive2D` / `@UnbindCharacterLive2D` / `@PlayLive2DMotion` / `@SetLive2DExpression` / `@SetLive2DParameters` / `@SetLive2DLookAt` / `@SetLive2DLipSync` / `@MoveLive2D` | `*WithEngine` Live2D staging helpers                                     | `@quajs/plugin-live2d`       |
| `@ShowSpine` / `@HideSpine` / `@ClearSpine` / `@BindCharacterSpine` / `@UnbindCharacterSpine` / `@PlaySpineAnimation` / `@QueueSpineAnimation` / `@ClearSpineTrack` / `@SetSpineSkin` / `@SetSpineTimeScale` / `@MoveSpine`           | `*WithEngine` Spine staging helpers                                      | `@quajs/plugin-spine`        |

## Configuration

### Custom Decorator Mappings

```typescript
const customMappings = {
  MyDecorator: {
    function: 'myFunction',
    module: '@my/package'
  }
}

const transformer = new QuaScriptTransformer(customMappings)
```

## API Reference

### Compiler & Transformer Functions

- **`compileQuaScript(source, options?)` / `compileQuaScriptAsync(source, options?)`**: Compiles inline or snippet QuaScript source into executable JS/TS code
- **`compileQuaScriptModuleToTs(source, options?)` / `compileQuaScriptModuleToTsAsync(source, options?)`**: Compiles standalone `.qs` files (including `<script lang="ts">` and `Scope` exports) into typed TypeScript modules
- **`createPluginAwareTransformer(mappings?, options?)` / `createPluginAwareTransformerAsync(mappings?, options?)`**: Creates a `QuaScriptTransformer` preloaded with discovered plugin decorator metadata and compilers
- **`quaScriptPlugin(options?)`**: Vite plugin for automatic `.qs` and `qs` template compilation

### Metadata, Declarations, Formatting & Linting

- **`extractQuaScriptStoryDeclaration(source, options?)`**: Extracts story graph nodes, choices, and `@ChapterSelect` metadata from `.qs` source
- **`collectQuaScriptOutline(source)`**: Produces document outline symbols for scenes, nodes, labels, and choices
- **`generateQuaScriptModuleDeclaration(source, options?)`**: Generates `.d.qs.ts` TypeScript declaration output for standalone `.qs` modules
- **`formatQuaScriptDocument(source, options?)`**: Formats a `.qs` document while preserving `<script>` blocks byte-for-byte
- **`lintQuaScriptSource(source, options?)`**: Runs parser, document structure, and style lint checks on `.qs` source

### Localization Helpers

- **`extractQuaScriptLocalizableUnits(source, options?)`**: Extracts translatable dialogue, narration, and choice units with stable step/line keys
- **`createQuaScriptLocaleSkeleton(units, locale)` / `syncQuaScriptLocale(existing, units)`**: Generates and updates locale translation files as script lines evolve
- **`applyQuaScriptLocaleOverlay(source, overlay)`**: Applies translated units onto base `.qs` source while preserving base step IDs
- **`compileLocalizedQuaScriptModuleToTs(source, overlay, options?)` / `compileLocalizedQuaScriptModuleToTsAsync(source, overlay, options?)`**: Compiles localized `.qs` modules aligned to base-package step IDs

### Classes

- **QuaScriptParser**: Parses QuaScript DSL into AST
- **QuaScriptTransformer**: Transforms parsed AST to host code and standalone `.qs` TypeScript modules

### Types

- **QuaScriptDialogue**: Dialogue step definition
- **QuaScriptDecorator**: Decorator definition
- **ParsedQuaScript**: Complete parsed script structure
- **DecoratorMapping**: Custom decorator mapping configuration
