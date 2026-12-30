# @quajs/character

**English** · [简体中文](./README.zh-CN.md)

Character profile registry, speaker styling, dialogue helpers, logical-stage positioning, motion presets, and QuaScript decorators for QuaEngine. All mutations write directly to engine-owned character and dialogue projections without introducing renderer-owned state.

## Subpath Exports And Renderer Entries

| Subpath                            | Purpose                                                                                     |
| ---------------------------------- | ------------------------------------------------------------------------------------------- |
| `@quajs/character`                 | Character profiles, registry, `QuaCharacter`, dialogue, and staging helpers                 |
| `@quajs/character/animation`       | Motion timelines, presets, and `*WithEngine` playback helpers for `@quajs/plugin-animation` |
| `@quajs/character/script-compiler` | QuaScript decorator metadata and compiler lowering                                          |

Renderer entries: `@quajs/renderer-{web,vue,react,svelte}/plugins/character` (Web DOM & framework adapters) and `@quajs/renderer-{cocos,godot,unity}/plugins/character` (scene hosts).

## Runtime Configuration And Profile Registry

Bind the singleton helpers to an engine instance with `configureCharacterRuntime({ engine, waitForAdvance })` (clear with `clearCharacterRuntime()`), or pass `engine` explicitly through the `*WithEngine` functions.

```ts
import {
  configureCharacterRuntime,
  createCharacter,
  registerCharacter,
  registerCharacters,
  resolveCharacterId,
} from '@quajs/character'

configureCharacterRuntime({ engine, waitForAdvance: true })

const alice = createCharacter('alice', {
  displayName: 'Alice',
  aliases: ['A.'],
  avatar: { type: 'characters', name: 'alice/avatar.png' }, // or 'ui/alice-avatar.png' under assets/images/
  speakerStyle: { color: '#f3d19c' },
  spriteManifest: 'alice/sprite.manifest.json',
  expressions: {
    calm: 'neutral',
    smile: 'happy',
  },
  position: { x: 960, y: 648 },
})

registerCharacter({
  id: 'unit7',
  displayName: 'Unit-7',
  spriteBase: 'unit7',
})

registerCharacters([
  { id: 'operator', displayName: 'Operator' },
])

const canonicalId = resolveCharacterId('A.') // 'alice'
```

Registry helpers:

- `createCharacter(name, options?)`: normalizes options into a `QuaCharacter` instance and registers the profile when profile fields (`id`, `displayName`, `aliases`, `avatar`, `speaker`, `speakerStyle`, `spriteBase`, `spriteManifest`, `sprites`, `expressions`, or `metadata`) are supplied.
- `registerCharacter(profile)` / `registerCharacters(profiles)`: store normalized `CharacterProfile` definitions and return `QuaCharacter` instances.
- `getCharacterProfiles()` / `clearCharacterRegistry()`: inspect cloned profiles or reset the registry.
- `resolveCharacterRef(character)` / `resolveCharacterId(character)`: resolve an ID, display name, alias, or `QuaCharacter` into a `QuaCharacter` or canonical `id`.
- `useCharacter(...names)`: build a keyed object of `QuaCharacter` instances for quick script setup.

### Runtime Package Provenance Scoping

Profiles are stored in the registry under the composite key `(contentPackageId, id)` (reading `profile.metadata?.contentPackageId`). Runtime QPK packages can register their own character profiles—even reusing an `id` defined by the host or another package—without overwriting unrelated definitions.

When resolving a string reference, `@quajs/character` searches profiles in priority order:

1. Profiles owned by the active runtime package (`engine.getCurrentRuntimePackageId()`).
2. Host profiles (no `contentPackageId`).
3. Other runtime packages, ordered newest-registered first.

Within each tier, exact `id` matches win first, followed by `displayName`, `name`, and `aliases`. If an alias or display name matches multiple distinct character IDs in the same tier, resolution throws an ambiguity error; disambiguate with `@Speaker(id)` or a `QuaCharacter` reference.

## Dialogue And Staging Actions

`QuaCharacter` methods (`alice.speak(...)`, `alice.show(...)`, `alice.hide()`, `alice.move(...)`, `alice.expression(...)`, `alice.sprite(...)`, `alice.configure(...)`, `alice.getDefaults()`, `alice.getSpriteAssets(...)`) share the same behavior as the top-level action helpers:

| Singleton helper                            | Explicit-engine helper                                     | Purpose                                                                                                                   |
| ------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `speak(character, text, options?)`          | `speakWithEngine(engine, character, text, options?)`       | Project a character line (`say` or `narration`) and wait for `USER_ADVANCE` unless `wait: false`                          |
| `narrate(text, options?)`                   | `narrateWithEngine(engine, text, options?)`                | Project narration dialogue without a speaker                                                                              |
| `show(character, options?)`                 | `showWithEngine(engine, character, options?)`              | Show or update a character on stage while preserving unspecified fields                                                   |
| `hide(character)`                           | `hideWithEngine(engine, character)`                        | Hide one character projection                                                                                             |
| `hideAllCharacters()`                       | `hideAllCharactersWithEngine(engine)`                      | Hide every currently visible character while keeping sprites, expressions, positions, and package metadata                |
| `move(character, position)`                 | `moveWithEngine(engine, character, position)`              | Update logical stage `{ x, y, scale, rotation, anchor }` (auto-shows if off-stage with a default sprite)                  |
| `stageCharacters(characters, options?)`     | `stageCharactersWithEngine(engine, characters, options?)`  | Distribute multiple characters across `view.layout` (`centerX`, `y`, `spacing`, `autoScale`, `scaleByCount`, `positions`) |
| `expression(character, nextExpression?)`    | `expressionWithEngine(engine, character, nextExpression?)` | Switch expression (and mapped sprite when configured in `expressions`)                                                    |
| `sprite(character, nextSprite?)`            | `spriteWithEngine(engine, character, nextSprite?)`         | Switch sprite asset or mapped sprite/expression entry                                                                     |
| `setCurrentSprite(spriteAsset, character?)` | _(singleton only)_                                         | Update the sprite of `character`, or fall back to the active speaker in `view.dialogue`                                   |

`setCurrentSprite` is intentionally singleton-only because it reads the configured runtime's active dialogue state when `character` is omitted. Compiled QuaScript and multi-engine code use `spriteWithEngine(engine, character, asset)` instead.

## Motion Presets (`@quajs/character/animation`)

The `./animation` subentry builds `@quajs/plugin-animation` timelines targeting `character:<id>` (`position.x`, `position.y`, `position.scale`, `position.rotation`, `opacity`, and discrete `visible`):

```ts
import {
  characterMotionPresets,
  createCharacterMotionTimeline,
  playCharacterEnterWithEngine,
  playCharacterExitWithEngine,
  playCharacterFadeWithEngine,
  playCharacterMotionWithEngine,
} from '@quajs/character/animation'

await playCharacterEnterWithEngine(engine, 'alice', 'left', {
  duration: 450,
  toX: 640,
  y: 648,
  wait: true,
})

const custom = createCharacterMotionTimeline('character:alice', [
  { at: 0, y: 648 },
  { at: 220, y: 624, easing: 'easeOutQuad' },
  { at: 440, y: 648, easing: 'easeInQuad' },
], { duration: 440 })
await playCharacterMotionWithEngine(engine, custom, { wait: true })

await playCharacterFadeWithEngine(engine, 'alice', 1, 0.4, 250)
await playCharacterExitWithEngine(engine, 'alice', 'right', { duration: 350 })
```

`characterMotionPresets` bundles timeline builders that require an explicit `target: 'character:<id>'`:

- `fadeIn` (`fadeInCharacter`), `fadeOut` (`fadeOutCharacter`)
- `enter` (`enterCharacter`), `exit` (`exitCharacter`)
- `enterFromLeft` (`enterCharacterFromLeft`), `enterFromRight` (`enterCharacterFromRight`), `enterFromTop` (`enterCharacterFromTop`), `enterFromBottom` (`enterCharacterFromBottom`)
- `exitToLeft` (`exitCharacterToLeft`), `exitToRight` (`exitCharacterToRight`), `exitToTop` (`exitCharacterToTop`), `exitToBottom` (`exitCharacterToBottom`)

## QuaScript Decorators

`@quajs/character/script-compiler` lowers 12 decorators. On dialogue lines, `character` defaults to the line's speaker when omitted.

| Decorator            | Signature                                                  | Lowered target / behavior                                                              |
| -------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `@Speaker`           | `(character)`                                              | Dialogue line only; resolves the speaker profile by ID or alias                        |
| `@SpeakerName`       | `(speaker)`                                                | Dialogue line only; overrides the displayed speaker string or rich text for that line  |
| `@SpeakerStyle`      | `(style)`                                                  | Dialogue line only; overrides `speakerStyle` for that line                             |
| `@SetSprite`         | `(asset, character?)`                                      | `spriteWithEngine`                                                                     |
| `@ShowCharacter`     | `() \| (options) \| (character) \| (character, options)`   | `showWithEngine`                                                                       |
| `@HideCharacter`     | `(character?)`                                             | `hideWithEngine`                                                                       |
| `@HideAllCharacters` | `()`                                                       | `hideAllCharactersWithEngine`                                                          |
| `@MoveCharacter`     | `(character?, x?, y?, scale?, rotation?, anchor?)`         | `moveWithEngine`                                                                       |
| `@SetExpression`     | `(expression?, character?)`                                | `expressionWithEngine`                                                                 |
| `@CharacterFade`     | `(character, from, to, duration?, optionsOrWait?)`         | `playCharacterFadeWithEngine`                                                          |
| `@CharacterEnter`    | `(character, direction, duration?, optionsOrWait?, wait?)` | `playCharacterEnterWithEngine` (`direction`: `'left' \| 'right' \| 'top' \| 'bottom'`) |
| `@CharacterExit`     | `(character, direction, duration?, optionsOrWait?, wait?)` | `playCharacterExitWithEngine` (`direction`: `'left' \| 'right' \| 'top' \| 'bottom'`)  |

```qs
@ShowCharacter('alice', { expression: 'calm', position: { x: 640, y: 648 } })
@CharacterEnter('alice', 'left', 400, true)

@Speaker('alice')
@SpeakerName('???')
@SetExpression('smile')
Alice: You made it before the last train.

@CharacterExit('alice', 'right', 320)
@HideAllCharacters()
```
