# @quajs/quack

> 面向 QuaEngine 的资源打包器与项目打包工具

## 特性

- **面向游戏的资源识别**：自动分类图片、角色立绘、音频、视频、脚本、字体和数据文件
- **多种资源包格式**：支持标准 ZIP 归档和 QuaEngine 二进制 QPK 格式
- **媒体元数据提取**：读取尺寸、时长、编码器和格式等元数据
- **压缩支持**：支持 Deflate 和 LZMA 压缩，压缩级别可配置
- **图片优化**：通过 `sharp` 重新压缩 PNG、JPEG、WebP 和 AVIF，支持 PNG 无损重压缩和可选的 `pngquant`
- **资源加密**：支持 XOR 及自定义加密插件
- **多语言资源支持**：按语言区域组织资源目录结构
- **增量补丁生成**：构建不同资源包版本之间的增量更新包
- **Runtime QPK 元数据**：生成脚本、场景、插件、剧情图增量与 Store 迁移的运行时资源包清单
- **运行时签名**：使用 ECDSA 对 Runtime QPK 进行签名与校验，满足生产环境信任策略
- **插件系统**：可扩展的资源处理管线
- **工作区模式**：支持多资源包项目打包以及目标项目生成（Web、Cocos、Godot、Unity、Native）
- **Node.js CLI 与 API**：可在构建脚本或 `quack` CLI 中直接使用

## 安装

```bash
# 使用 pnpm（推荐）
pnpm add @quajs/quack

# 使用 npm
npm install @quajs/quack

# 使用 yarn
yarn add @quajs/quack
```

## 快速开始

### 基础资源包打包

```typescript
import { QuackBundler } from '@quajs/quack'

const bundler = new QuackBundler({
  source: './assets',
  output: './dist/game.zip',
  format: 'zip',
  compression: {
    algorithm: 'deflate',
    level: 6
  }
})

const stats = await bundler.bundle()
console.log(`Bundle created: ${stats.totalFiles} files, ${stats.totalSize} bytes`)
```

### 媒体元数据提取

```typescript
import { MediaMetadataExtractor } from '@quajs/quack'

const extractor = new MediaMetadataExtractor()

// 提取图片元数据
const imageMetadata = await extractor.extractMetadata('./assets/background.png')
if (imageMetadata && 'width' in imageMetadata)
  console.log(`Image: ${imageMetadata.width}x${imageMetadata.height}, aspect ratio: ${imageMetadata.aspectRatio}`)

// 提取音频元数据
const audioMetadata = await extractor.extractMetadata('./assets/bgm.mp3')
if (audioMetadata && 'duration' in audioMetadata)
  console.log(`Audio: ${audioMetadata.duration}s, format: ${audioMetadata.format}`)
```

### 带元数据的资源发现

```typescript
import { AssetDetector } from '@quajs/quack'

const detector = new AssetDetector()
const assets = await detector.discoverAssets('./assets')

// 发现的资源会自动附带媒体元数据
assets.forEach((asset) => {
  console.log(`${asset.name}: ${asset.type}`)
  if (asset.mediaMetadata) {
    console.log(`  Metadata:`, asset.mediaMetadata)
  }
})
```

## 配置

### 单包配置

```typescript
import { defineConfig } from '@quajs/quack'

export default defineConfig({
  source: './src/assets',
  output: './dist',
  format: 'qpk', // 或 'zip'

  compression: {
    algorithm: 'lzma', // 'none', 'deflate', 'lzma'
    level: 9 // deflate 为 1-9，lzma 为 1-9
  },

  encryption: {
    enabled: true,
    algorithm: 'xor', // 'none', 'xor', 'custom'
    key: process.env.QUACK_ENCRYPTION_KEY
  },

  versioning: {
    incrementVersion: true,
    buildNumber: process.env.BUILD_NUMBER
  },

  ignore: [
    '**/*.tmp',
    '**/.*',
    'node_modules/**'
  ]
})
```

### 工作区配置

多资源包项目可使用 `quack.workspace.ts`（或 `.js` / `.json`）：

```typescript
// quack.workspace.ts
export default {
  name: 'my-game',
  version: '1.0.0',
  bundles: [
    {
      name: 'core',
      source: './assets/core',
      priority: 1,
      loadTrigger: 'immediate'
    },
    {
      name: 'level1',
      source: './assets/levels/level1',
      priority: 2,
      loadTrigger: 'lazy',
      dependencies: ['core']
    },
    {
      name: 'audio',
      source: './assets/audio',
      priority: 3,
      loadTrigger: 'manual'
    }
  ],
  globalSettings: {
    compression: { algorithm: 'lzma', level: 6 },
    encryption: { enabled: true, algorithm: 'xor' }
  }
}
```

### Runtime QPK 配置

运行时资源包属于动态 QPK 资源包，在注入了动态加载器的目标平台上由 `RuntimeContentManager` 消费。Godot 与 Unity 目标当前会拒绝加载动态运行时资源包。执行下方签名命令前，请先将以下示例保存为 `quack.runtime.config.js`：

```typescript
import { defineConfig } from '@quajs/quack'

export default defineConfig({
  source: './runtime/chapter-2',
  output: './dist/runtime.chapter-2.qpk',
  format: 'qpk',
  compatibility: {
    minGameVersion: '0.1.0',
  },
  runtimePackage: {
    id: 'runtime.chapter-2',
    version: '1.0.0',
    compatibility: {
      minGameVersion: '0.1.0',
    },
    dependencies: ['base'],
    scripts: [
      { id: 'runtime.chapter-2.opening', version: '1.0.0', assetName: 'opening.js' },
    ],
    storyGraphDeltas: [
      { id: 'chapter-2-graph', graphId: 'main', nodes: [] },
    ],
  },
})
```

QuaScript 的剧情声明（包括 `@Node`、缩略图与 `@ChapterSelect`）会写入运行时脚本元数据，并可用于生成供工具链与运行时激活使用的剧情图增量（story graph delta）。面向 Native 目标构建时，Runtime QPK 与语言包默认将脚本编译为 Hermes 字节码（`.hbc`，即 `hermesAot`）。

## 资源类型与目录组织

Quack 会自动识别并对资源分类：

### 支持的资源类型

- **图片**（`.png`、`.jpg`、`.jpeg`、`.gif`、`.webp`、`.bmp`、`.svg`）
  - 子类型：`backgrounds`、`cg`、`ui`
  - 元数据：宽度、高度、宽高比、是否为动图、是否含透明通道

- **角色**（`.png`、`.jpg`、`.jpeg`、`.gif`、`.webp`、`.bmp`）
  - 子类型：`sprites`
  - 元数据：宽度、高度、宽高比、是否为动图
- **音频**（`.mp3`、`.wav`、`.ogg`、`.m4a`、`.flac`、`.aac`、`.qaa`）
  - 子类型：`bgm`、`sfx`、`voice`
  - 元数据：时长、格式、比特率、采样率、声道数

- **视频**（`.mp4`、`.webm`、`.avi`、`.mov`、`.mkv`、`.m4v`、`.wmv`、`.flv`、`.qlx`）
  - 子类型：`cutscenes`、`effects`、`intro`
  - 元数据：宽度、高度、宽高比、时长、格式、帧率、编码器、是否含音轨

- **字体**（`.woff2`、`.woff`、`.ttf`、`.otf`、`.ttc`）
  - 子类型：`typefaces`、`fontFamilies`

- **脚本**（`.qs`、`.js`、`.mjs`）
  - 子类型：`logic`
- **数据**（`.json`、`.xml`、`.yaml`、`.yml`、`.txt`、`.csv`）
  - 子类型：`config`、`save`

### 目录结构

```
assets/
├── images/
│   ├── backgrounds/
│   ├── cg/
│   └── ui/
├── characters/
│   ├── alice/
│   └── bob/
├── audio/
│   ├── bgm/
│   ├── sfx/
│   └── voice/
├── video/
│   ├── cutscenes/
│   └── effects/
├── fonts/
├── scripts/
└── data/
```

## 多语言资源

资源可以按语言区域（locale）进行组织：

```
assets/
├── images/
│   ├── ui/
│   │   ├── button.en.png
│   │   ├── button.zh-cn.png
│   │   └── button.ja.png
│   └── en-us/
│       └── background.png
└── audio/
    ├── voice/
    │   ├── en/
    │   └── ja/
```

脚本以 `scripts/` 之下的路径标识，不含语言区域。`scripts/ch1/intro.qs` 编译为资源 `ch1/intro.js`，默认模块 ID 为 `<包名>.ch1.intro`。只有当其他目录中没有同名脚本时，脚本条目才能只写文件名。

步骤 ID 由模块 ID 和各步骤的文本得出，与包版本无关，因此存档在新版本中仍然有效。修改过的台词会得到新的 ID，除非它发布时就带有 `@LineId`。语言包中的本地化脚本沿用基础包的步骤 ID，因此存档和回退在各语言下都有效。如果基础包中没有对应脚本，构建会失败。

## CLI 用法

在项目终端中运行 Quack：

```bash
pnpm exec quack --help
```

### 基础命令

```bash
# 打包资源
quack bundle ./assets --output ./dist/game.zip

# 在 quack.config.js 中指定 compression.algorithm
quack bundle ./assets -o ./dist/game.qpk -f qpk --config ./quack.config.js

# 打包并签名 Runtime QPK，或对已有 Runtime QPK 单独签名
quack bundle ./runtime/chapter-2 --config ./quack.runtime.config.js -o ./dist/runtime.chapter-2.qpk -f qpk --sign-key ./keys/runtime-private.pem --sign-key-id release-2026-01
quack sign ./dist/runtime.chapter-2.qpk --key ./keys/runtime-private.pem --key-id release-2026-01

# 校验 Runtime QPK 签名
quack verify ./dist/runtime.chapter-2.qpk --public-key ./keys/runtime-public.pem --require-signature --key-id release-2026-01

# 初始化单包或工作区配置
quack init
quack workspace:init

# 工作区模式打包、状态查看与增量补丁
quack workspace:bundle --all
quack workspace:status
quack workspace:patch --from 1 --to 2
quack workspace:patches

# 生成、查看与校验单包补丁及构建历史
quack patch --from 1 --to 2
quack validate-patch ./dist/patch-1-to-2.qpk
quack version-info ./dist/game.qpk
quack builds
quack patches

# 多语言骨架同步与语言包 Runtime QPK 打包
quack i18n sync
quack i18n pack

# 多目标工程配置校验、诊断、独立生产构建与嵌入模块导出
quack project validate
quack project doctor
quack project build --target web
quack project build --target native --platform macos
quack project build --target web --embedded --all

# 列出资源包内容
quack list ./dist/game.qpk

# 解包资源包
quack extract ./dist/game.qpk ./extracted
```

### 进阶 CLI 选项

```bash
# 在配置中开启加密，并通过环境变量注入 QUACK_ENCRYPTION_KEY
quack bundle ./assets -o game.qpk --config ./quack.config.js

# 详细日志输出
quack bundle ./assets -o game.zip --verbose

# 在配置中设置忽略规则和 compression.algorithm，并通过命令行覆盖压缩级别
quack bundle ./assets -o game.qpk --config ./quack.config.js --compression-level 9

# 打包工作区中的指定资源包
quack workspace:bundle --bundle core
```

`-c` 表示 `--config`，而非压缩算法。忽略规则、压缩算法以及开启加密均在配置文件中声明（CLI 仅提供 `--compression-level`、`--no-compress`、`--no-encrypt` 与 `--encryption-key` 覆盖项，不提供 `--ignore` 或 `--encrypt` 参数）。补丁版本号为数字形式的归档版本。签名要求具备 `runtimePackage` 元数据及对应资源，普通静态资源包无法签名。

### 为原始录音添加音效

`quack audio process` 把效果直接渲染进录音文件。各个平台播放同一份处理后的文件，游戏运行时无需额外计算。请把原始录音放在资源目录之外，并列出需要处理的文件：

```yaml
# audio.effects.yaml
source: sound/raw
output: assets/audio
format: mp3
effects:
  old-intercom:
    levelDb: -1
    steps:
      - {type: noise, levelDb: -38, color: pink}
      - {type: highpass, frequency: 260, order: 4}
      - {type: lowpass, frequency: 3300, order: 4}
      - {type: drive, gainDb: 5}
files:
  voice/ja/call-*.wav: phone
  voice/ja/door-*.wav: old-intercom
```

```bash
quack audio process
quack audio process take.wav /tmp/listen.wav --effect phone
quack audio effects        # 列出全部效果
quack audio effects phone  # 以 YAML 输出某个效果，便于修改
```

原始文件只读不写。处理结果按相同的相对路径写入 `output`，剧本照常引用。同一文件匹配多条规则时以第一条为准，没有规则的文件不会处理。第二条命令只处理一个文件，便于试听。

内置效果有 `phone`（电话）、`radio`（收音机）、`walkie-talkie`（对讲机）、`tape`（磁带）、`behind-door`（隔门）和 `loudspeaker`（扩音喇叭）。在 `effects` 中使用同名效果即可替换内置版本。各步骤按顺序执行：

| 步骤                               | 参数                                                          |
| ---------------------------------- | ------------------------------------------------------------- |
| `highpass`、`lowpass`              | `frequency`、`order`（2 或 4）                                |
| `bandpass`、`notch`                | `frequency`、`q`                                              |
| `peaking`、`lowshelf`、`highshelf` | `frequency`、`gainDb`、`q`                                    |
| `compress`                         | `thresholdDb`、`ratio`、`attackMs`、`releaseMs`               |
| `drive`                            | `gainDb`                                                      |
| `crush`                            | `bits`、`sampleRate`                                          |
| `wow`                              | `rateHz`、`depth`（0–1）                                      |
| `echo`                             | `delayMs`、`levelDb`、`repeats`                               |
| `noise`                            | `levelDb`（相对人声）、`color`（`white`、`pink`、`brown`）    |
| `dropout`                          | `amount`（丢失时间的占比，0–1）、`lengthMs`                   |
| `pitch`                            | `semitones`                                                   |
| `ffmpeg`                           | `filter`：任意单输入、单输出的 ffmpeg 音频滤镜                |
| `custom`                           | `processor`：自己编写的模块，`options`                        |
| `command`                          | `binary`、包含 `{input}` 和 `{output}` 的 `args`、`timeoutMs` |

每个文件以 −20 LUFS 进入效果链，输出时恢复原来的响度，再加上 `levelDb`。因此无论录音轻重，阈值和噪声的效果都一致。`echo` 会让文件变长。

除 `pitch`、`ffmpeg`、`custom` 和 `command` 外，游戏也可以在播放时运行这些步骤，并由剧本改变参数。两者使用同一个处理器，音色一致。见[实时音效](../../plugins/audio/README.zh-CN.md#实时音效)。

再次运行时，只处理录音或效果有变化的文件。结果记录在 `audio.effects.state.json` 中，请与配置一起提交。如果目标资源不是由该命令生成，命令会停止，传入 `--force` 才会替换。运行需要 `ffmpeg`（可用 `--ffmpeg <path>` 指定），可读取 WAV、FLAC、MP3、Ogg、Opus、M4A、AAC 和 QAA。建议使用无损录音，因为 MP3 会被再次压缩。在 Node 中可调用 `processAudioEffects()` 和 `processAudioFile()`。

工具可以为这两个命令传入 `--result-file <path>`，以 JSON 读取结果。[`@quajs/audio-effects`](../../utils/audio-effects/README.zh-CN.md) 导出内置音效和 `createAudioEffectsSchema()`，后者生成此文件的 JSON Schema，也能在浏览器中运行。QuaEngine Editor 使用这两项能力：编辑 `audio.effects.yaml` 时提供补全与检查，并在「配音导演台」中先试听音效，再指定给录音。

#### 自定义处理

可以在内置步骤之间加入自己的处理，既可以写代码，也可以调用其他程序：

```ts
// audio/ring-modulator.ts
import { defineAudioProcessor } from '@quajs/quack'

export default defineAudioProcessor<{ frequency: number }>(({ channels, sampleRate, options }) => {
  for (const samples of channels) {
    for (let i = 0; i < samples.length; i++)
      samples[i] *= Math.sin(2 * Math.PI * options.frequency * i / sampleRate)
  }
})
```

```yaml
effects:
  robot:
    steps:
      - {type: highpass, frequency: 120}
      - {type: custom, processor: ./audio/ring-modulator.ts, options: {frequency: 45}}
      - {type: command, binary: sox, args: ['{input}', '{output}', phaser, 0.8, 0.74, 3, 0.4, 0.5]}
```

`custom` 步骤会调用 JavaScript 或 TypeScript 模块的默认导出函数。函数可以直接修改 `channels` 中的 48 kHz 采样数组；如果长度或声道数有变化，则返回新的数组。函数可以是异步的，此外还会收到：

- `options`：步骤中填写的参数。
- `random()`：对同一文件每次都给出相同序列的随机数，保证重复运行时结果一致。
- `loadSound(path)`：读取另一段声音的采样，例如脉冲响应。
- `file`：原始文件名。

`command` 步骤把 WAV 文件交给任意程序（如 SoX、Python 脚本或插件宿主），再读取程序写出的 WAV 文件。

路径和工作目录都以 `audio.effects.yaml` 所在目录为准。模块本身、它导入的本地文件、依赖包版本、读取的声音或 `args` 中的脚本发生变化时，相关文件会重新渲染。其他依赖（例如程序升级）变化时，请删除处理结果或修改任一参数。在 Node 中，`processor` 也可以直接传入函数。

### Cocos Creator 工作区

在 `qua.project.yaml` 中配置 `targets.cocos`：启用该目标，设置 `creatorVersion: 3.8.8`、生成目录 `projectDir`、`platforms: [web-desktop, mac]`，以及指向导出 `bootstrap(services)` 的业务模块的 `build.entry`。配置 `build.viteConfig` 以处理 QuaScript 和共享 QUI 编译，并在 `assetTarget.cocos.hybrid` 下配置混合导入的媒体域；结构化内容仍保留在 QPK 资源包中。完整配置示例见 [demo 项目清单](../../../demo/qua.project.yaml)。

在游戏源码项目目录下执行：

```bash
# 仅同步平台构建配置与图标
quack project sync --target cocos
# 构建全部资源包、运行时 ESM、场景以及完整的可移植 Creator 工作区
quack project build --target cocos --all
```

公共 API `@quajs/quack/project` 提供了 `buildQuaProjectCocosWorkspace({ cwd, configPath?, workspaceConfig?, signal? })`，返回 `{ target: 'cocos', artifact, manifest }`。其中 `artifact` 是工作区目录，`manifest` 是生成的目标清单路径。Cocos 目标不接受局部 `--bundle`、Creator `--platform` 以及原生 `--progress-fd` 参数。

只有 `cocos-core-resolver` 会注入目标引导逻辑。依赖全部走公开包的 `dist` 入口，`cc` 保持外部化（external），并且保留模块图（retained-module graph）能够验证没有任何 Web/Godot/Unity/Native 目标核心、DOM、Node 或开发服务器代码泄漏进运行时。工作区外壳直接读取 `target-bundle-manifest.json`，不会另行声明目标核心列表。混合导入的媒体文件保留 QPK 逻辑名称与包来源信息；QPK 资源包本身使用通用的 Creator `.binary` 资源类型。生成的 macOS 宿主音视频产物会从公开导出 `@quajs/cocos-host/creator-native-products` 复制并在工作区内编译。

生成流程会先在临时目录中暂存，验证通过后才会替换经校验的生成目标目录。构建失败时保留上一次生成的工作区；手工维护的 Creator 项目目录会被拒绝替换。重新生成成功后，会替换整个目标目录，包括旧的平台构建产物。

Quack 生成的是工作区，而不是最终的平台可执行应用。请将生成的 `qua-build/<platform>.build.json` 传给 Creator 的 `configPath` 执行构建；成功时会以退出码 36 退出，macOS 平台需要先后执行 `stage=build` 与 `stage=make`，并实际启动生成的应用进行验证。构建各平台时应使用干净的原始工作区副本，以避免 Creator 3.8.8 导入器数据库复用导致的报错。[demo 构建与审查命令](../../../demo/README.md) 自动化了独立导入副本、有界 Editor 导入恢复、启动场景校验以及失败时保留旧产物的平台发布流程。复制后的工作区不依赖仓库链接或 QuaEngine 服务器。

### Godot 工作区

在 `targets.godot` 中配置 `enabled: true`、指向导出 `bootstrap(services)` 的 `build.entry`，以及可选的 `projectDir`、`layout`、`build.viteConfig`、`build.profile: debug|release`、`build.jsEngine: hermes|quickjs` 和 `assetTarget`。Godot 目标使用静态 QPK 资源包；视频转码应在资源目标管线中配置 `video: { format: ogv, rewriteExtension: false }`。完整配置与示例命令见 [Godot 项目指南](../../../docs/content/docs/platforms/godot.md)。

```bash
quack project build --target godot --all
godot --path dist/godot/workspace
```

公共 API `@quajs/quack/project` 提供了 `buildQuaProjectGodotWorkspace({ cwd, configPath?, workspaceConfig?, signal?, onLog? })`，返回 `{ target: 'godot', artifact, manifest, hostPlatform }`。`@quajs/godot-host` 的 npm 包在 `dist/runtime` 下自带独立的 Rust 运行时源码与 `Cargo.lock`（无需检出引擎主仓库）；生成过程需要 Rust/Cargo 与 C 编译器，`build.jsEngine` 为 `hermes` 时还需要 Hermes SDK（`build.jsEngine: quickjs` 则无需 Hermes SDK）。产物包含 Godot 4.7+ 项目、当前宿主平台的 GDExtension 动态库、游戏程序（`runtime.hbc` 或 `runtime.js`）、QPK 资源包、Rust 源码、保留模块图以及目标清单。视频转码需要内置 libtheora/libvorbis 的 FFmpeg。导出独立应用还需要对应版本的 Godot 导出模板与平台导出配置。

只有 `godot-core-resolver` 会注入引导逻辑。共享的 `@quajs/renderer-scene` 和 `@quajs/scene-host` 保持平台中立，Web/Cocos/Unity/Native 目标核心都会被拦截。运行时不依赖浏览器、Node 服务或源码仓库。宿主会严格校验静态 QPK 哈希，并拒绝动态 Runtime QPK 和可执行模块。

生成过程会先完整构建并暂存产物，成功后再替换带有标记的输出目录；失败时保留原有工作区，且不会覆盖手工创建的目录。Rust 编译缓存保留在源码项目的 `node_modules/.cache/qua-godot-runtime` 中。每个目标操作系统和架构都需要重新构建并验证实际应用；macOS 上的验证结果不能替代 Windows/Linux 运行时验收。服务契约、媒体与特效差异以及原生测试夹具检查详见 [Godot 宿主文档](../../platform/godot-host/README.zh-CN.md)。

### Unity 工作区

在 `qua.project.yaml` 的 `targets.unity` 中配置 `enabled: true`、指向导出 `bootstrap(services)` 的 `build.entry`、可选的 `editorVersion`（默认 `6000.3.28f1`）以及可选的 `build.jsEngine`（默认 `hermes`，也可设为 `quickjs`）。

```bash
quack project build --target unity --all
```

公共 API `@quajs/quack/project` 提供 `buildQuaProjectUnityWorkspace({ cwd, configPath?, workspaceConfig?, signal?, onLog? })`，生成通过 `unity-core-resolver` 隔离的 Unity 6.3 LTS 工作区与本地 `com.quajs.unity-host` UPM 包（Web/Cocos/Godot/Native 目标核心都会被拦截）。`@quajs/unity-host` 在 `dist/runtime` 下自带独立的 Rust 运行时源码与 `Cargo.lock`，构建无需检出引擎主仓库（默认 `hermes` 需准备 Hermes SDK，`quickjs` 则不需要）。Unity 目标当前同样只接受构建时静态 QPK（拒绝动态 Runtime Package 与可执行模块），且仍待真实 Unity Editor、Player 与 IL2CPP 实测验收。

### Web 与 Native 生产构建

执行 `quack project build --target web` 或 `quack project build --target native`（可附加 `--platform macos|windows|linux|ios|ios-simulator|android`，或附加 `--embedded --all` 导出嵌入式模块；编程接口 `buildQuaProjectProduction` 与 `buildQuaProjectEmbeddedModule` 位于 `@quajs/quack/project`）。关于 Native Hermes AOT 打包、移动端签名、桌面纹理压缩与公证流程，请参阅[生产工程构建说明（英文）](./docs/production-build.md)。

## 插件开发

你可以编写自定义插件来扩展 Quack 的处理流程：

```typescript
import { defineConfig } from '@quajs/quack'
import { AssetPipelinePlugin, ImageOptimizationPlugin } from '@quajs/quack/plugins'

export default defineConfig({
  assetTargets: [
    {
      name: 'safari-jxl',
      suffix: 'safari-jxl',
      browserCondition: 'image/jxl',
      pipeline: {
        images: { format: 'jxl', quality: 90 },
        characters: { format: 'jxl', quality: 90 },
      },
    },
    {
      name: 'modern-avif',
      suffix: 'modern-avif',
      browserCondition: 'image/avif',
      pipeline: {
        images: { format: 'avif', quality: 82 },
        characters: { format: 'avif', quality: 82 },
        video: { format: 'webm', codec: 'libvpx-vp9', crf: 32 },
        audio: { format: 'opus', bitrate: '96k' },
        fonts: { format: 'woff2', text: 'QuaEngine' },
      },
    },
    {
      name: 'fallback-webp',
      suffix: 'fallback-webp',
      browserCondition: 'image/webp',
      pipeline: {
        images: { format: 'webp', quality: 84 },
        characters: { format: 'webp', quality: 84 },
        audio: { bitrate: '128k' },
        video: { crf: 34 },
        fonts: { format: 'woff2' },
      },
    },
  ],
  plugins: [
    new AssetPipelinePlugin({
      tools: {
        jxl: { binary: 'cjxl' },
        audio: { binary: 'ffmpeg' },
        video: { binary: 'ffmpeg' },
        fonts: { binary: 'pyftsubset' },
      },
    }),
    new ImageOptimizationPlugin({
      quality: 85,
      progressive: true,
      stripMetadata: true,
      pngquant: {
        enabled: true,
        quality: [65, 90],
        speed: 3,
      },
    }),
  ]
})
```

内置的图片优化器在压缩完成后会自动更新资源包清单中的体积与哈希值。环境可用时，它会通过 `sharp` 处理 PNG/JPEG/WebP/AVIF，对 PNG 文件在无 `sharp` 时回退到安全的 PNG IDAT 重压缩，也可调用系统已安装的 `pngquant` 可执行文件进行调色板量化。

`AssetPipelinePlugin` 是面向生产打包的目标感知资源管线。Quack 会为配置中的每个 `assetTargets` 条目输出独立的 QPK 资源包，并将目标元数据记录在 `index.json` / `workspace-index.json` 中。图片转码对 PNG/JPEG/WebP/AVIF 使用 `sharp`，对 JPEG XL 调用外部 `cjxl` 命令。启用管线但未显式指定格式时，图片与角色资源默认转为 WebP，音频默认转为 AAC，视频默认转为 WebM。音频与视频转码使用可配置的外部命令（默认 `ffmpeg`），字体子集化与格式转换默认使用 `pyftsubset`。

### QuaAudio（`solidAudio` / `.qaa`）与 QuaLix 视频（`qualixVideo` / `.qlx`）

`@quajs/quack/plugins` 内置专用音视频编码与固实音频库打包插件（也可在单包配置中通过 `solidAudio`、`qualixVideo` 或目标管线的 `format: 'qaa'` / `format: 'qlx'` 启用）：

- **`solidAudio`（`QuaAudioPlugin`、`packAudioAssetsIntoSolidBank`、`transcodeAudioBufferToQaa`）**：将音频转码为 `.qaa` 容器并采用净室实现的 Kaiser-sinc 重采样，支持无损编码以及感知 VBR（按目标压缩比 `targetRatio` 或 `0.0..1.0` 恒定质量 `quality` 控制）。启用 `solidBank` 后会将短音频合并打包为 `.qaab` 固实音频库，同时将时长达到或超过 `streamThresholdSeconds` 的长音轨保留为可独立流式读取的 `.qaa` 条目。
- **`qualixVideo`（`QuaLixPlugin`、`packVideoAssetsWithQuaLix`、`transcodeVideoBufferToQlx`）**：将视频资源编码为 `.qlx` 容器，供多端 QuaLix 视频解码管线确定性播放。

## API 参考

### 核心类

#### QuackBundler

创建资源包的主打包类。

```typescript
const bundler = new QuackBundler(config)
const result = await bundler.bundle()
```

#### AssetDetector

扫描并分析目录中的资源文件。

```typescript
const detector = new AssetDetector(ignoredPatterns)
const assets = await detector.discoverAssets(sourcePath)
const asset = await detector.analyzeAsset(filePath, basePath)
```

#### MediaMetadataExtractor

提取媒体文件元数据。图片元数据使用 Quack 自带的轻量级文件头读取器；现代音视频元数据采用 Mediabunny 作为 Node 构建时依赖，AVI、WMV/ASF 与 FLV 则使用 Quack 自带的纯元数据读取器。

```typescript
const extractor = new MediaMetadataExtractor()
const metadata = await extractor.extractMetadata(filePath)
```

只要容器提供对应信息，MP3、WAV、M4A、FLAC、AAC、OGG、MP4/MOV/M4V、WebM/MKV、AVI、WMV/ASF 与 FLV 均会返回结构化的时长与轨道元数据。若解析失败，Quack 会保留格式级元数据并将无法解析的字段置为零或 `undefined`，以便资源质检阶段排查问题。Mediabunny 以 MPL-2.0 协议引入。

#### MetadataGenerator

生成资源包清单与元数据。

```typescript
const generator = new MetadataGenerator()
const manifest = generator.generateManifest(assets, bundleName, options)
```

#### WorkspaceManager

管理多资源包工作区。

```typescript
const workspace = new WorkspaceManager(process.cwd())
const config = await workspace.loadConfig('./quack.workspace.ts')
const bundler = new QuackBundler({ workspace: config })
const result = await bundler.bundleWorkspace()
console.log(result.bundleStats)
```

#### PatchGenerator

生成资源包版本之间的增量补丁。

```typescript
const patchGen = new PatchGenerator()
await patchGen.generatePatch(patchOptions)
```

增量补丁是一个包含新增与变更资源的 ZIP 或 QPK，由 `QuaAssets.applyPatch()` 将已加载的版本更新为目标版本。请保留两个版本的构建日志和目标 bundle：经过编译、优化或打包的资源会从已发布的 bundle 中复制。旧版 Quack 的构建日志缺少资源详情，需要先重新构建对应版本。

### 工具类

#### EncryptionManager

处理资源加密与解密。

```typescript
const encryption = new EncryptionManager('xor', secretKey)
const encrypted = await encryption.encrypt(buffer)
const decrypted = await encryption.decrypt(encrypted)
```

#### VersionManager

管理资源包版本与构建记录。

```typescript
const versions = new VersionManager(outputDir)
const logs = await versions.listBuildLogs()
console.log(logs)
```

#### PluginManager

管理并执行打包插件。

```typescript
const plugins = new PluginManager()
plugins.register(new MyPlugin())
await plugins.initialize(config)
await plugins.processAsset(context)
```

### 生成式 Runtime QPK、P-384 签名与 Host SDK

`@quajs/quack` 提供纯内存的 Runtime QPK 构建、静态门禁校验、ECDSA P-384 签名与零源码披露的 `host-sdk.json` 导出接口，供服务端或玩家侧生成管线（如 `@quajs/generative`）直接调用：

- **内存封包与读取**：`buildRuntimePackageBuffer(input)` 直接将脚本、TSX/QSS UI 表面、作用域迁移、契约 `.d.ts`、来源快照 `source-snapshot.json` 与媒体字节打包为 QPK `Buffer`；`readQpkBuffer(buffer)` / `readQpkBufferSummary(buffer)` 无需落盘即可读取清单与条目。
- **静态门禁校验**：`validateRuntimePackage(input)` 检查 `additive` 资产冲突、非法冒号 `surfaceKey`、QSS 原生属性兼容性、跨目标 core 泄漏与语义化版本约束。
- **ECDSA P-384 + SHA-384 签名**：`generateP384KeyPair()`、`signQpkFile` / `verifyQpkFile`、`verifyQpkBuffer`、`signRuntimePackageManifest` / `verifyRuntimePackageSignature` 统一采用 `ecdsa-p384-sha384`（96 字节原始 R‖S 签名，schema `quajs.runtime-package-signature.v2`）。
- **Host SDK 构建产物**：`buildHostSdkArtifact(options)` 从项目配置与公开契约生成不含游戏源码和未解锁剧情的 `host-sdk.json`，包含公共 `.d.ts`、已注册 Host Actions、公开作用域 Schema、UI Slot 与非剧透素材目录。

## 资源包格式

### ZIP 格式

附带 JSON 清单的标准 ZIP 归档：

- 工具与平台支持广泛
- Deflate 压缩率良好
- 便于查看和解压
- 跨平台兼容性好

### QPK 格式（Quack Package）

专为游戏场景设计的自定义二进制格式：

- 使用 LZMA 压缩清单（`.lzma` 格式，Node 与浏览器均可读取）
- 内置加密支持
- 针对顺序读取优化
- 内嵌元数据
- 支持版本追踪

## 性能考量

### 压缩算法

- **LZMA**：压缩率最高，处理耗时较长
- **Deflate**：在压缩速度与体积之间取得平衡
- **None**：处理最快，不进行压缩

### 内存占用

QPK 打包会将资源字节读入内存缓冲区。体量较大的游戏应拆分为多个大小可控的工作区资源包，并实测构建峰值内存；API 本身不限制进程内存配额。

### 缓存机制

版本/构建标识、成员文件哈希与构建日志用于支持增量补丁和运行时缓存校验，但不保证未变更的资源在打包阶段完全跳过处理。

## 错误处理

Quack 提供完整的错误抛出与捕获流程：

```typescript
try {
  const result = await bundler.bundle()
}
catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  throw error
}
```

## 环境变量

当配置中未显式提供密钥时，内置的 XOR 密钥解析器会读取 `QUACK_ENCRYPTION_KEY`。请在构建环境中注入该变量：

```bash
# 加密密钥
QUACK_ENCRYPTION_KEY=your-secret-key

```

`BUILD_NUMBER` 仅在配置文件显式读取时生效。详细日志通过 `verbose` / `--verbose` 控制，压缩算法与级别通过 `compression` 配置；不存在内置的 `QUACK_VERBOSE` 或 `QUACK_LZMA_MEMORY` 环境变量开关。

## 集成示例

### Node.js 构建脚本

```typescript
import { QuackBundler } from '@quajs/quack'

async function buildAssets() {
  const bundler = new QuackBundler({
    source: './src/assets',
    output: './dist/assets.qpk',
    format: 'qpk',
    compression: { algorithm: 'lzma', level: 6 },
    encryption: { enabled: true, algorithm: 'xor' }
  })

  const stats = await bundler.bundle()

  console.log(`✅ Bundle created!`)
  console.log(`📁 Files: ${stats.totalFiles}`)
  console.log(`📏 Size: ${(stats.totalSize / 1024 / 1024).toFixed(2)} MB`)
  console.log(`🏷️ Version: v${stats.bundleVersion} (${stats.buildNumber})`)
  console.log(`⏱️ Time: ${stats.processingTime} ms`)
}

buildAssets().catch(console.error)
```

### GitHub Actions

```yaml
name: Build Assets
on: [push]

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6.0.2
      - uses: pnpm/action-setup@v6.0.7
        with:
          version: 12.30.1
      - uses: actions/setup-node@v6.4.0
        with:
          node-version: '22'

      - name: Install dependencies
        run: pnpm install --frozen-lockfile

      - name: Build assets
        run: pnpm exec quack bundle ./assets -o ./dist/game.qpk --config ./quack.config.js --compression-level 9
        env:
          QUACK_ENCRYPTION_KEY: ${{ secrets.ENCRYPTION_KEY }}

      - name: Upload artifacts
        uses: actions/upload-artifact@v7
        with:
          name: game-assets
          path: ./dist/
```

## 参与贡献

请参阅[贡献指南](../../../docs/content/docs/project/contributing.md)。

### 本地开发环境配置

```bash
git clone --recurse-submodules https://github.com/QuaDevTeam/QuaEngine.git
cd QuaEngine
pnpm install
pnpm exec turbo run build --filter=@quajs/quack...
pnpm --filter @quajs/quack test -- --run
```

### 运行测试

```bash
# 运行全部测试
pnpm test

# 运行测试并生成覆盖率报告
pnpm test --coverage

# 运行指定测试文件
pnpm test media-extractor.test.ts
```

## 许可证

Apache-2.0 © QuaDevTeam

版本变更记录请查看[仓库提交历史](https://github.com/QuaDevTeam/QuaEngine/commits/main/packages/build/quack)。

## 相关包

- [`@quajs/engine`](../../core/engine) - QuaEngine 核心运行时
- [`@quajs/assets`](../../core/assets) - 运行时资源管理
- [`@quajs/store`](../../core/store) - 状态管理
- [`@quajs/logger`](../../utils/logger) - 日志工具
- [`@quajs/utils`](../../utils/common) - 通用工具库
