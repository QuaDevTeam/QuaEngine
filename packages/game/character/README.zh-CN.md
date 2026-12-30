# @quajs/character

[English](./README.md) · **简体中文**

提供角色档案注册、说话人样式、对白与旁白接口、逻辑舞台站位、动作预设及 QuaScript 装饰器。所有变更直接写入引擎的角色与对白投影，不在渲染器侧维护角色状态。

## 子路径导出与渲染器入口

| 子路径                             | 用途                                                                       |
| ---------------------------------- | -------------------------------------------------------------------------- |
| `@quajs/character`                 | 角色档案、注册表、`QuaCharacter` 实例、对白与舞台站位辅助函数              |
| `@quajs/character/animation`       | 面向 `@quajs/plugin-animation` 的动作时间轴、预设与 `*WithEngine` 播放函数 |
| `@quajs/character/script-compiler` | QuaScript 装饰器元数据与编译降级规则                                       |

渲染器入口：`@quajs/renderer-{web,vue,react,svelte}/plugins/character`（Web DOM 与框架适配层）及 `@quajs/renderer-{cocos,godot,unity}/plugins/character`（场景宿主）。

## 运行时配置与角色注册

使用单例辅助函数前，可通过 `configureCharacterRuntime({ engine, waitForAdvance })` 绑定当前引擎实例（使用 `clearCharacterRuntime()` 清理），也可以直接调用显式传入 `engine` 的 `*WithEngine` 系列函数。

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
  avatar: { type: 'characters', name: 'alice/avatar.png' }, // 或 assets/images/ 下的 'ui/alice-avatar.png'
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

注册表辅助函数：

- `createCharacter(name, options?)`：归一化参数并返回 `QuaCharacter` 实例；当传入档案字段（`id`、`displayName`、`aliases`、`avatar`、`speaker`、`speakerStyle`、`spriteBase`、`spriteManifest`、`sprites`、`expressions` 或 `metadata`）时同步写入注册表。
- `registerCharacter(profile)` / `registerCharacters(profiles)`：注册归一化后的 `CharacterProfile` 并返回对应的 `QuaCharacter` 实例。
- `getCharacterProfiles()` / `clearCharacterRegistry()`：读取角色档案副本或清空注册表。
- `resolveCharacterRef(character)` / `resolveCharacterId(character)`：将角色 ID、显示名、别名或 `QuaCharacter` 解析为实例或规范 `id`。
- `useCharacter(...names)`：按名称批量创建键值对应的 `QuaCharacter` 字典。

### Runtime QPK 来源作用域隔离

注册表以 `(contentPackageId, id)`（读取 `profile.metadata?.contentPackageId`）作为复合键存储档案。Runtime QPK 内容包注册自己的角色档案时，即使复用了宿主或其他包的 `id`，也不会覆盖无关定义。

解析字符串角色引用时，按以下优先级查找：

1. 当前运行时包（`engine.getCurrentRuntimePackageId()`）注册的档案；
2. 宿主档案（无 `contentPackageId`）；
3. 其他运行时包注册的档案（按最近注册优先）。

同一优先级内优先精确匹配 `id`，再匹配 `displayName`、`name` 与 `aliases`。若同一层级的别名或显示名命中多个不同角色 ID，会直接抛出歧义错误，需通过 `@Speaker(id)` 或 `QuaCharacter` 实例显式指定。

## 对白与舞台编排动作

`QuaCharacter` 实例方法（`alice.speak(...)`、`alice.show(...)`、`alice.hide()`、`alice.move(...)`、`alice.expression(...)`、`alice.sprite(...)`、`alice.configure(...)`、`alice.getDefaults()`、`alice.getSpriteAssets(...)`）与顶层动作函数行为一致：

| 单例辅助函数                                | 显式引擎辅助函数                                           | 作用                                                                                                              |
| ------------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `speak(character, text, options?)`          | `speakWithEngine(engine, character, text, options?)`       | 输出角色台词（`say` 或 `narration`），默认等待 `USER_ADVANCE`（除非 `wait: false`）                               |
| `narrate(text, options?)`                   | `narrateWithEngine(engine, text, options?)`                | 输出无说话人的旁白文本                                                                                            |
| `show(character, options?)`                 | `showWithEngine(engine, character, options?)`              | 让角色上场或更新局部展示属性，未传字段保持原状                                                                    |
| `hide(character)`                           | `hideWithEngine(engine, character)`                        | 隐藏单个角色投影                                                                                                  |
| `hideAllCharacters()`                       | `hideAllCharactersWithEngine(engine)`                      | 隐藏当前场上所有可见角色，同时保留其立绘、表情、站位与包元数据                                                    |
| `move(character, position)`                 | `moveWithEngine(engine, character, position)`              | 更新逻辑舞台坐标 `{ x, y, scale, rotation, anchor }`（角色未上场且有默认立绘时自动上场）                          |
| `stageCharacters(characters, options?)`     | `stageCharactersWithEngine(engine, characters, options?)`  | 按 `view.layout` 自动横向排布多名角色（支持 `centerX`、`y`、`spacing`、`autoScale`、`scaleByCount`、`positions`） |
| `expression(character, nextExpression?)`    | `expressionWithEngine(engine, character, nextExpression?)` | 切换角色表情（若 `expressions` 映射了立绘则同步切换）                                                             |
| `sprite(character, nextSprite?)`            | `spriteWithEngine(engine, character, nextSprite?)`         | 切换立绘资源或映射的立绘/表情项                                                                                   |
| `setCurrentSprite(spriteAsset, character?)` | _（仅单例版）_                                             | 更新指定角色的立绘；省略 `character` 时回退到 `view.dialogue` 当前说话人                                          |

`setCurrentSprite` 在省略 `character` 时依赖已绑定运行时的当前对白状态，因此仅提供单例版本；QuaScript 编译产物与多引擎实例场景统一使用 `spriteWithEngine(engine, character, asset)`。

## 动画预设（`@quajs/character/animation`）

`./animation` 子入口生成作用于 `character:<id>` 的 `@quajs/plugin-animation` 时间轴（驱动 `position.x`、`position.y`、`position.scale`、`position.rotation`、`opacity` 以及离散 `visible` 轨道）：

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

`characterMotionPresets` 汇总了需要显式传入 `target: 'character:<id>'` 的时间轴构造函数：

- `fadeIn`（`fadeInCharacter`）、`fadeOut`（`fadeOutCharacter`）
- `enter`（`enterCharacter`）、`exit`（`exitCharacter`）
- `enterFromLeft`（`enterCharacterFromLeft`）、`enterFromRight`（`enterCharacterFromRight`）、`enterFromTop`（`enterCharacterFromTop`）、`enterFromBottom`（`enterCharacterFromBottom`）
- `exitToLeft`（`exitCharacterToLeft`）、`exitToRight`（`exitCharacterToRight`）、`exitToTop`（`exitCharacterToTop`）、`exitToBottom`（`exitCharacterToBottom`）

## QuaScript 装饰器

`@quajs/character/script-compiler` 提供 12 个装饰器的编译降级规则。在对白行上省略 `character` 参数时，默认作用于该行说话人。

| 装饰器               | 参数签名                                                   | 降级目标 / 行为                                                                         |
| -------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `@Speaker`           | `(character)`                                              | 仅限对白行；按角色 ID 或别名解析当前说话人档案                                          |
| `@SpeakerName`       | `(speaker)`                                                | 仅限对白行；覆写当前台词显示的说话人名称或富文本                                        |
| `@SpeakerStyle`      | `(style)`                                                  | 仅限对白行；覆写当前台词的说话人样式 `speakerStyle`                                     |
| `@SetSprite`         | `(asset, character?)`                                      | `spriteWithEngine`                                                                      |
| `@ShowCharacter`     | `() \| (options) \| (character) \| (character, options)`   | `showWithEngine`                                                                        |
| `@HideCharacter`     | `(character?)`                                             | `hideWithEngine`                                                                        |
| `@HideAllCharacters` | `()`                                                       | `hideAllCharactersWithEngine`                                                           |
| `@MoveCharacter`     | `(character?, x?, y?, scale?, rotation?, anchor?)`         | `moveWithEngine`                                                                        |
| `@SetExpression`     | `(expression?, character?)`                                | `expressionWithEngine`                                                                  |
| `@CharacterFade`     | `(character, from, to, duration?, optionsOrWait?)`         | `playCharacterFadeWithEngine`                                                           |
| `@CharacterEnter`    | `(character, direction, duration?, optionsOrWait?, wait?)` | `playCharacterEnterWithEngine`（`direction`：`'left' \| 'right' \| 'top' \| 'bottom'`） |
| `@CharacterExit`     | `(character, direction, duration?, optionsOrWait?, wait?)` | `playCharacterExitWithEngine`（`direction`：`'left' \| 'right' \| 'top' \| 'bottom'`）  |

```qs
@ShowCharacter('alice', { expression: 'calm', position: { x: 640, y: 648 } })
@CharacterEnter('alice', 'left', 400, true)

@Speaker('alice')
@SpeakerName('???')
@SetExpression('smile')
Alice: 赶在末班车前到了呢。

@CharacterExit('alice', 'right', 320)
@HideAllCharacters()
```
