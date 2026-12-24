# QuaScript 编译器

面向 QuaEngine 的 TypeScript 优先 DSL 编译器，可将 QuaScript 对话语法编译为可执行的 TypeScript 模块，以及可直接导入的独立 `.qs` 文件。

## 特性

- **简洁的对话语法**：使用 `Character: Text` 编写角色对话，无说话人的纯文本行直接作为旁白
- **装饰器系统**：使用 `@Decorator()` 语法表达动作与效果
- **装饰器自动收集**：默认从项目包元数据中自动发现插件装饰器，同时提供关闭开关
- **模板字面量**：完整支持带 `${expression}` 的 TypeScript 模板字符串
- **独立模块**：将 `.qs` 文件编译为可导入的脚本工厂
- **带类型的 `.qs` 文件**：支持 `<script lang="ts">`、`<script setup lang="ts">` 以及带类型定义的 `Scope`
- **Vite 插件**：通过 `@quajs/vite-plugin` 集成到 Vite 构建与 HMR 流程中
- **CLI 工具**：独立的 `qua-script` 编译、Lint 检查与格式化工具
- **类型安全**：输出带类型信息的 TypeScript 代码和 `.d.ts` 类型声明

## QuaScript 语法

### 基础对话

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

### 使用装饰器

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

### 使用模板表达式

```typescript
function scene1() {
  const playerName = 'Hero'
  dialogue(qs`
    Jack: Hello ${playerName}!
    John: Nice to meet you, ${playerName}.
  `)
}
```

### 独立 `.qs` 文件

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

独立 `.qs` 文件的编译目标是 TypeScript，而非 JavaScript。生成的脚本工厂返回值类型为 `GameStep[]`；如果模块脚本导出了 `interface Scope` 或 `type Scope`，该类型会自动用作 `scope` 参数的类型。QuaScript 中的表达式就是普通的 TypeScript 表达式，因此独立文件中需要显式引用作用域字段，例如 `scope.playerName`。

### 装饰器解析顺序

QuaScript 装饰器名称按以下顺序解析：

1. 内置引擎装饰器
2. 显式配置的 `decoratorMappings`
3. 当前文件中通过值导入（value import）激活的装饰器
4. 从包元数据中自动收集的插件装饰器

插件不再向 QuaScript 注入自定义编译器模块，仅可提供装饰器元数据与运行时函数。如果某个插件装饰器既未显式注册、也未在当前 `.qs` / 宿主模块中导入，且未被自动收集，编译时会报未知装饰器错误。

如果希望在单个独立 `.qs` 文件中进行局部显式引入，可在 `<script lang="ts">` 中从插件模块导入任意值：

```qs
<script lang="ts">
import { decorators } from '@quajs/plugin-background'
</script>

@SetBackground('classroom.png')
Yuki: Ready.
```

如需关闭项目级的装饰器自动收集，可在 QuaScript 工具链配置中设置 `decorators.autoCollect: false`，在 Vite/插件 API 中设置 `autoCollectDecorators: false`，或向 CLI 传入 `--no-auto-collect-decorators`。

## 安装

```bash
npm install @quajs/script-compiler
```

## 使用方式

### Vite 插件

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

### CLI 用法

```bash
# 编译单个文件
qua-script compile scene1.qs
qua-script compile scene1.ts

# 指定输出文件
qua-script compile -i scene1.ts -o scene1.compiled.ts
qua-script compile scene1.qs --no-auto-collect-decorators

# 生成 TypeScript 任意扩展名类型声明
qua-script compile scene1.qs --declaration

# 对 QuaScript 文件执行 Lint 检查与格式化
qua-script lint "src/**/*.qs"
qua-script lint "src/**/*.qs" --json --max-warnings 0
qua-script lint "src/**/*.qs" --fix
qua-script format "src/**/*.qs" --check
qua-script format "src/**/*.qs" --write
```

`qua-script lint` 始终会运行解析器/文档检查与代码风格检查。当当前项目可以解析到 `@quajs/language-server` 时，它还会同时运行虚拟 TypeScript 诊断以及项目/剧情诊断。若无法加载语言服务器，CLI 会打印告警并回退为仅执行解析器与风格检查，而不会静默跳过项目级诊断。

`qua-script format` 采用保守策略：逐字节保留 `<script lang="ts">` 与 `<script setup lang="ts">` 的内容，清除 DSL 中的行尾空白、合并多余空行、将装饰器紧贴目标语句、保留原有换行符风格，并默认在文件末尾插入换行符。

QuaScript 工具链按顺序从 `quascript.config.json`、`qua.config.json#quascript` 或 `package.json#quascript` 读取配置：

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

`decorators.autoCollect` 和 `decorators.mappings` 由 CLI、Vite 编译、语言服务器以及 VS Code 扩展共享，确保编辑器内的语义与构建时编译保持一致。

### 编程接口

```typescript
import { QuaScriptTransformer } from '@quajs/script-compiler'

const transformer = new QuaScriptTransformer()
const compiledCode = transformer.transformSource(sourceCode)
```

对于独立 `.qs` 源码，可使用 `compileQuaScriptModuleToTs(source)` 或 `transformer.transformModuleSource(source)`。

## 编译转换示例

**输入：**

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

**输出：**

```typescript
import { speakWithEngine, spriteWithEngine } from '@quajs/character'
import { configureAudioChapterWithEngine, playVoiceWithEngine } from '@quajs/plugin-audio'

function part1() {
  const time = 'minutes ago'
  dialogue([
    {
      uuid: '550e8400-e29b-41d4-a716-446655440000',
      run: async (ctx) => {
        await configureAudioChapterWithEngine(ctx.engine, 'chapter-1', { voiceMap: { 'chapter-1:1': 'voice/page.wav' } })
        await playVoiceWithEngine(ctx.engine, 'voice/page.wav', { lineId: 'chapter-1:1', chapterId: 'chapter-1', characterId: 'Jack' })
        await speakWithEngine(ctx.engine, 'Jack', 'I said it.')
      }
    },
    {
      uuid: '550e8400-e29b-41d4-a716-446655440001',
      run: async (ctx) => {
        await speakWithEngine(ctx.engine, 'John', 'That\'s not what we talked about before.')
      }
    },
    {
      uuid: '550e8400-e29b-41d4-a716-446655440002',
      run: async (ctx) => {
        await spriteWithEngine(ctx.engine, 'Jack', 'xx.png')
        await speakWithEngine(ctx.engine, 'Jack', `Yes, but I said it ${time}.`)
      }
    }
  ])
}
```

### 步骤 ID

存档、回退和已读进度通过 ID 引用步骤：`qs:<moduleId>:<hash>`。哈希只涵盖步骤自身的源码，因此新增、移动或删除其他台词都不会影响它。修改台词会使其得到新的 ID；发布时就带有 `@LineId` 的台词在修改文本后仍保留原 ID。内容完全相同的步骤会依次编号（`:2`、`:3`）。

CLI 与 Vite 插件默认以脚本在项目中的路径作为 `moduleId`，Quack 会为资源包和 bundle 设置它。直接调用编译器时请自行传入，否则每次编译都会生成新的随机 ID。

## 可用装饰器

装饰器通过包元数据与各包自带的编译器子入口自动发现。当前工作区提供以下核心功能装饰器：

| 装饰器                                                                                 | 函数                                  | 模块                         |
| -------------------------------------------------------------------------------------- | ------------------------------------- | ---------------------------- |
| `@Chapter(value, options?)`                                                            | `setStoryMetadataWithEngine`          | `@quajs/plugin-story-graph`  |
| `@Scene(value, options?)`                                                              | `setStoryMetadataWithEngine`          | `@quajs/plugin-story-graph`  |
| `@Entry(value, options?)`                                                              | `setStoryMetadataWithEngine`          | `@quajs/plugin-story-graph`  |
| `@Node(value, options?)`                                                               | `setStoryMetadataWithEngine`          | `@quajs/plugin-story-graph`  |
| `@Label(value, options?)`                                                              | `setStoryMetadataWithEngine`          | `@quajs/plugin-story-graph`  |
| `@Lane(value, options?)`                                                               | `setStoryMetadataWithEngine`          | `@quajs/plugin-story-graph`  |
| `@Route(value, options?)`                                                              | `setStoryMetadataWithEngine`          | `@quajs/plugin-story-graph`  |
| `@StoryTimeline(value, options?)`                                                      | `setStoryMetadataWithEngine`          | `@quajs/plugin-story-graph`  |
| `@Protagonist(value, options?)`                                                        | `setStoryMetadataWithEngine`          | `@quajs/plugin-story-graph`  |
| `@Interaction(value, options?)`                                                        | `setStoryMetadataWithEngine`          | `@quajs/plugin-story-graph`  |
| `@EmitStoryEvent(type, payload?)`                                                      | `emitStoryEventWithEngine`            | `@quajs/plugin-story-graph`  |
| `@ChapterSelect(options?)`                                                             | `setStoryChapterSelectWithEngine`     | `@quajs/plugin-story-graph`  |
| `@SetBackground(asset, options?)`                                                      | `setBackgroundWithEngine`             | `@quajs/plugin-background`   |
| `@ClearBackground(options?)`                                                           | `clearBackgroundWithEngine`           | `@quajs/plugin-background`   |
| `@VideoBackground(asset, options?)`                                                    | `setVideoBackgroundWithEngine`        | `@quajs/plugin-background`   |
| `@SetLayeredBackground(options?)`                                                      | `setLayeredBackgroundWithEngine`      | `@quajs/plugin-background`   |
| `@BackgroundLayer(id, asset, options?)`                                                | `addBackgroundLayerWithEngine`        | `@quajs/plugin-background`   |
| `@RemoveBackgroundLayer(id, options?)`                                                 | `removeBackgroundLayerWithEngine`     | `@quajs/plugin-background`   |
| `@ClearBackgroundLayers(options?)`                                                     | `clearBackgroundLayersWithEngine`     | `@quajs/plugin-background`   |
| `@BackgroundTransition(type?, duration?, easing?)`                                     | `transitionBackgroundWithEngine`      | `@quajs/plugin-background`   |
| `@BackgroundLayerTransition(layerId, type?, duration?, easing?)`                       | `transitionBackgroundLayerWithEngine` | `@quajs/plugin-background`   |
| `@AudioChapter(chapterId, options?)`                                                   | `configureAudioChapterWithEngine`     | `@quajs/plugin-audio`        |
| `@LineId(id)`                                                                          | `lineIdDirective`                     | `@quajs/plugin-audio`        |
| `@PlayVoice(asset?, options?)`                                                         | `playVoiceWithEngine`                 | `@quajs/plugin-audio`        |
| `@PlayBGM(asset, options?)`                                                            | `playBGMWithEngine`                   | `@quajs/plugin-audio`        |
| `@PlaySFX(asset, options?)`                                                            | `playSFXWithEngine`                   | `@quajs/plugin-audio`        |
| `@PlayAmbient(asset, options?)`                                                        | `playAmbientWithEngine`               | `@quajs/plugin-audio`        |
| `@SetAudioGain(target, gainDbOrCurve, options?)`                                       | `setAudioGainWithEngine`              | `@quajs/plugin-audio`        |
| `@SetAudioEq(target, bands, options?)`                                                 | `setAudioEqWithEngine`                | `@quajs/plugin-audio`        |
| `@SetAudioAutomation(target, propertyPath, curve, options?)`                           | `setAudioAutomationWithEngine`        | `@quajs/plugin-audio`        |
| `@StopAudio(target?, options?)`                                                        | `stopAudioWithEngine`                 | `@quajs/plugin-audio`        |
| `@StopVoice(options?)`                                                                 | `stopVoiceWithEngine`                 | `@quajs/plugin-audio`        |
| `@StopBGM(options?)`                                                                   | `stopBGMWithEngine`                   | `@quajs/plugin-audio`        |
| `@StopSFX(options?)`                                                                   | `stopSFXWithEngine`                   | `@quajs/plugin-audio`        |
| `@StopAmbient(options?)`                                                               | `stopAmbientWithEngine`               | `@quajs/plugin-audio`        |
| `@PauseAudio(target?, options?)`                                                       | `pauseAudioWithEngine`                | `@quajs/plugin-audio`        |
| `@ResumeAudio(target?, options?)`                                                      | `resumeAudioWithEngine`               | `@quajs/plugin-audio`        |
| `@SeekAudio(target?, positionMs, options?)`                                            | `seekAudioWithEngine`                 | `@quajs/plugin-audio`        |
| `@Speaker(idOrAlias)`                                                                  | 说话人上下文                          | `@quajs/character`           |
| `@SpeakerName(value)`                                                                  | `speakWithEngine` 选项                | `@quajs/character`           |
| `@SpeakerStyle(style)`                                                                 | `speakWithEngine` 选项                | `@quajs/character`           |
| `@SetSprite(asset, character?)`                                                        | `spriteWithEngine`                    | `@quajs/character`           |
| `@ShowCharacter()` / `@ShowCharacter(options)` / `@ShowCharacter(character, options?)` | `showWithEngine`                      | `@quajs/character`           |
| `@HideCharacter(character?)`                                                           | `hideWithEngine`                      | `@quajs/character`           |
| `@MoveCharacter(character, x?, y?, scale?, rotation?, anchor?)`                        | `moveWithEngine`                      | `@quajs/character`           |
| `@SetExpression(expression, character?)`                                               | `expressionWithEngine`                | `@quajs/character`           |
| `@CharacterFade(character, options?)`                                                  | `playCharacterFadeWithEngine`         | `@quajs/character/animation` |
| `@CharacterEnter(character, options?)`                                                 | `playCharacterEnterWithEngine`        | `@quajs/character/animation` |
| `@CharacterExit(character, options?)`                                                  | `playCharacterExitWithEngine`         | `@quajs/character/animation` |
| `@DefineAnimation(animationId, definition?)`                                           | `registerAnimationWithEngine`         | `@quajs/plugin-animation`    |
| `@AnimationTimeline(durationOrOptions, tracks?)`                                       | `playTimelineWithEngine`              | `@quajs/plugin-animation`    |
| `@Key(targetOrProperty, property?, value?)`                                            | `defineAnimationKeyframe`             | `@quajs/plugin-animation`    |
| `@PlayAnimation(animationId, options?)`                                                | `playAnimationWithEngine`             | `@quajs/plugin-animation`    |
| `@Backlog(options)`                                                                    | `setBacklogPolicyWithEngine`          | `@quajs/plugin-backlog`      |
| `@NoBacklog()`                                                                         | `setBacklogPolicyWithEngine`          | `@quajs/plugin-backlog`      |
| `@UnlockGallery(entryId, options?)`                                                    | `unlockGalleryEntryWithEngine`        | `@quajs/plugin-gallery`      |
| `@OpenGalleryScene(entryId, options?)`                                                 | `openGallerySceneWithEngine`          | `@quajs/plugin-gallery`      |
| `@UnlockAchievement(achievementId, options?)`                                          | `unlockAchievementWithEngine`         | `@quajs/plugin-achievement`  |
| `@OpenAchievementBoard(options?)`                                                      | `openAchievementBoardWithEngine`      | `@quajs/plugin-achievement`  |
| `@GrantInventoryItem(itemId, options?)`                                                | `grantInventoryItemWithEngine`        | `@quajs/plugin-inventory`    |
| `@ConsumeInventoryItem(itemId, options?)`                                              | `consumeInventoryItemWithEngine`      | `@quajs/plugin-inventory`    |
| `@SetInventoryItemQuantity(itemId, quantity, options?)`                                | `setInventoryItemQuantityWithEngine`  | `@quajs/plugin-inventory`    |

## 配置

### 自定义装饰器映射

```typescript
const customMappings = {
  MyDecorator: {
    function: 'myFunction',
    module: '@my/package'
  }
}

const transformer = new QuaScriptTransformer(customMappings)
```

## API 参考

### 类

- **QuaScriptParser**：将 QuaScript DSL 解析为 AST
- **QuaScriptTransformer**：将解析后的 AST 转换为宿主代码和独立 `.qs` TypeScript 模块
- **quaScriptPlugin**：用于自动编译的 Vite 插件

### 类型

- **QuaScriptDialogue**：对话步骤定义
- **QuaScriptDecorator**：装饰器定义
- **ParsedQuaScript**：完整的已解析脚本结构
- **DecoratorMapping**：自定义装饰器映射配置
