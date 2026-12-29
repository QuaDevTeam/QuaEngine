# 实时音频效果

**状态：共享步骤已可在 Web、Native、Godot 和 Unity 上运行。Cocos、自定义代码和总线效果仍是提案。** 本文说明游戏如何在播放时处理声音，并使用开发者自己定义的效果。使用方法见[实时音效](../../packages/plugins/audio/README.zh-CN.md#实时音效)。

## 目标

`quack audio process` 在构建前处理录音，适合从头到尾音色不变的语音。有些效果取决于剧情的进展：

- 信号变弱时通话断断续续，之后恢复。
- 同一句台词中，声音从电话里转到房间里。
- 玩家关上门后，音乐退到墙的另一侧。
- 怪物的声音随游戏数值变化。

这类效果应当只需定义一次，由剧本控制，并在所有支持的平台上听起来一致。开发者也应当能够加入引擎没有提供的处理。

## 第一阶段之前

| 能力                   | 构建前                          | 游戏运行时                             |
| ---------------------- | ------------------------------- | -------------------------------------- |
| 滤波                   | `audio.effects.yaml` 的全部步骤 | Web、Native 与 Cocos 的音轨和总线 `eq` |
| 失真、噪声、回声、压缩 | 支持                            | 不支持                                 |
| 自定义代码             | `custom` 与 `command` 步骤      | 不支持                                 |
| 方位                   | 不支持                          | 所有平台                               |
| 房间                   | 不支持                          | Web、Native、Godot 与 Unity            |
| 随时间变化的数值       | 不支持                          | 通过 `automation` 控制增益、EQ 与位置  |

以上是撰写本设计时的状态。Godot 与 Unity 不支持 `eq`，但会用 Rust crate `quajs_audio_hrtf` 处理带方位音轨的采样，Native 也使用同一个 crate。因此这三个平台原本就有可供共享 Rust 代码接入的音轨处理环节。Web 使用 WebAudio 节点处理声音。Cocos 的 Web 构建使用 WebAudio，macOS 构建有自己的 C++ 处理阶段。

## 方案比较

| 方案                                                              | 各平台声音一致 | 游戏开发者的工作                       | 主要问题                              |
| ----------------------------------------------------------------- | -------------- | -------------------------------------- | ------------------------------------- |
| A. Web 使用 WebAudio 节点与 JavaScript worklet，其他平台使用 Rust | 否，有两套实现 | 自定义代码要写两遍                     | 结果会逐渐不一致                      |
| B. 只支持自定义 WASM 模块                                         | 是             | 连电话滤波也要自己编写信号处理         | 入门成本高；Rust 平台需要 WASM 运行时 |
| C. 由共享步骤组成的效果链加命名参数，另支持自定义 WASM 步骤       | 是             | 用数据组合步骤，只有全新的声音才写代码 | 引擎需要维护共享步骤                  |

**决定采用方案 C。** 大多数效果只需要共享步骤和一两个变化的数值。各平台运行同一个 Rust crate 中的步骤，不需要让多套实现保持一致。自定义代码则作为其中一种步骤加入。

## 定义效果

效果是一组步骤，名称与取值范围和 `audio.effects.yaml` 相同。字段可以跟随参数变化，而不必是固定数值：

```ts
const audio = new AudioPlugin({
  effects: {
    'weak-signal': {
      params: { signal: { default: 1, min: 0, max: 1 } },
      steps: [
        { type: 'highpass', frequency: { param: 'signal', from: 900, to: 260 } },
        { type: 'lowpass', frequency: { param: 'signal', from: 1500, to: 3400 } },
        { type: 'drive', gainDb: { param: 'signal', from: 14, to: 3 } },
        { type: 'noise', levelDb: { param: 'signal', from: -12, to: -38 }, color: 'pink' },
        { type: 'dropout', amount: { param: 'signal', from: 0.6, to: 0 }, lengthMs: 60 },
      ],
    },
  },
})
```

`from` 对应参数的最小值，`to` 对应最大值。频率按对数变化。每个效果最多有 16 个步骤和 8 个参数。所有效果都自带参数 `amount`，从 0（原声）到 1（完全处理）。原声会按效果链的延迟同步推后，使两者保持对齐。游戏不能自行声明 `amount`。`order`、`delayMs`、`repeats` 和 `color` 是固定字段，因为修改它们会重置步骤的内部状态。

## 在剧本中使用

```qs
@PlayVoice('voice/call-021.ogg', { id: 'call', effect: { name: 'weak-signal', params: { signal: 0.9 } } })
@SetAudioEffect('call', 'weak-signal', { signal: 0.15 }, { durationMs: 2000 })
春香: 暴风雨越来越近了。

@ClearAudioEffect('call', 'weak-signal')
春香: 现在听得见吗？
```

在代码中可以使用 `audio.setEffect(target, name, params?, options?)` 和 `audio.clearEffect(target, name?)`。需要多个控制点的曲线时，`automation` 接受 `effects.<name>.<parameter>` 形式的路径。`setEffect` 设置新数值时，会结束该参数的曲线。名称或参数不存在时抛出错误，超出范围的数值会被限制在范围内。

如果整句台词的音色不变，仍应使用 `quack audio process`：处理后的文件能在所有平台播放，运行时也没有额外开销。

## 投影与存档

```ts
interface AudioTrackProjection {
  effects?: readonly AudioLiveEffectState[]
}
interface AudioLiveEffectState {
  name: string
  steps: readonly AudioLiveStep[]
  ranges: Readonly<Record<string, readonly [min: number, max: number]>>
  params: Readonly<Record<string, number>>
  inputDb: number
  levelDb: number
  durationMs?: number
}
```

与房间一样，引擎在剧本执行时解析名称，并保存步骤、取值范围和目标数值，渲染器不需要查找名称。`durationMs` 只对正在播放的音轨有意义。读档后，效果以存档中的数值继续。滤波器状态、噪声位置和正在进行的参数变化都是临时数据，只保留在渲染器中。

QPK 可以定义效果。这些效果仅供该包自己的内容使用。数据步骤会复制到投影中，因此无需引用该包。到第三阶段，自定义步骤会引用包内的模块，并带上 `contentPackageId`，将该包加入 `requiredRuntimePackages`，并在有音轨使用时阻止卸载。

## 处理顺序

音轨上的顺序为：音源、EQ、**效果**、增益、方位与房间、总线。因此电话里的声音可以处在房间中，房间混响也来自处理后的声音。增益放在效果之后，淡出时噪声和回声会一起减弱，调整音量也不会改变失真程度。初稿曾把增益放在最前面。

新的 crate `quajs_audio_effects` 与 `quajs_audio_hrtf` 并列，以 128 帧为一块运行这些步骤。播放期间不分配内存，所有数值在 20 毫秒内平滑变化。

- **可用步骤：** 各类滤波、`compress`、`drive`、`crush`、`wow`、`echo`、`noise`，以及新增的 `dropout`。`dropout` 也会加入 `quack audio process`。
- **不支持实时运行：** `ffmpeg` 和 `command` 依赖其他程序；`pitch` 需要较长的窗口，会使语音延迟。
- **输入电平：** 构建前，Quack 会测量每个文件，让效果链从 −20 LUFS 开始，最后恢复文件原来的响度。实时处理无法提前测量，因此假定输入为 −20 LUFS；录音偏响或偏轻时，用效果的 `inputDb` 修正。内置效果的实时版本带有固定的 `levelDb`，即台词录音所需修正的平均值。
- **播放速度：** 加速播放时滤波频率不变。Native 按音源采样率乘以播放速度来运行步骤；Godot 和 Unity 在步骤之前改变速度。
- **曲线：** Web 与 Native 在音频线程上跟随曲线。对于 Godot 和 Unity，场景渲染器每帧发送曲线的当前值，由 crate 平滑过渡。
- **音轨结束：** `audio/ended` 随音源的最后一个采样发出，`echo` 的余音继续播放。房间已经遵循这条规则。

步骤名称、取值范围和预设已从 Quack 移到 `@quajs/audio-effects`，由 Quack、音频插件、Web 渲染器和编辑器共用。该包还包含编译为 WASM 的 crate。Quack 使用同一个处理器渲染这些步骤，ffmpeg 只负责解码、编码以及 `pitch` 和 `ffmpeg` 步骤，因此文件与实时音轨的声音不会逐渐不一致。之前使用的 ffmpeg 滤镜有两处错误：`drive` 会让较轻的声音再降低 6 dB，`crush` 没有真正降低位深。

### 总线效果

第一版只支持音轨。Native 会对每条音轨分别应用总线阶段。对增益和 EQ 来说，结果与真正混音后的总线相同；但 `drive` 和 `compress` 取决于混合后的信号，结果会不同。要支持总线效果，Native 需要先有真正的混音总线。

## 各平台支持

| 平台   | 运行方式                                                        | 条件                                                                                       |
| ------ | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Web    | 编译为 WASM，在 `AudioWorklet` 中运行                           | 需要 HTTPS 或 localhost，并在内容安全策略中加入 `'wasm-unsafe-eval'`（`allowWebAssembly`） |
| Native | 在 `ProcessedSource` 中，位于 EQ 与 HRTF 之间                   | 无                                                                                         |
| Godot  | 在 `QuaAudioTrack` 中，位于解码器与 `AudioStreamGenerator` 之间 | 生成器会缓冲声音，因此变化最多晚 0.2 秒听到                                                |
| Unity  | 在 `QuaAudioFilter` 中，位于 `AudioSource` 之后的音频线程上     | 回声与房间混响随音频片段一起结束。尚未在 Unity Editor 中运行过                             |
| Cocos  | 提案：Web 构建使用同一个 worklet                                | macOS 与小游戏播放不带效果的音轨                                                           |

不支持的平台提示一次并播放原声，与 Cocos 对房间的处理相同。目前只有 Cocos 如此。场景宿主通过 `capabilities.audioEffects` 声明支持，并在音频句柄上实现 `setEffects`。

在 Godot 和 Unity 中，只有带效果或方位的音轨走这条处理路径，其他音轨仍直接交由 Godot 或 Unity 原生音频播放器输出。场景运行时把效果打包成一组数字，与 WASM 版本读取的格式相同，因此宿主无需解析效果定义。在使用 Rust 的平台上，`EffectRack` 负责在播放中的音轨上添加、调整和移除效果。

## 自定义代码

`custom` 步骤引用游戏自己的 WASM 模块：

```ts
const formantShift = { type: 'custom', module: 'effects/formant-shift.wasm', params: { shift: { param: 'signal', from: -0.4, to: 0 } } }
```

模块导出内存和四个函数：`init(sampleRate, channels)`、`process(frames)`、`reset()` 与 `latency()`。模块没有任何导入，因此无法访问文件、网络、时钟或游戏。可以使用 Rust、C 或 AssemblyScript 编写。Quack 检查导出并打包模块，但不编译源码。

同一个模块可以在三处运行：Web 的 worklet、Rust 平台内的 WASM 运行时，以及 `quack audio process`。因此同一个效果也能预先渲染到文件中。

- **信任：** 模块属于可执行内容。放在运行时 QPK 中时，需要与脚本相同的哈希和签名检查。
- **故障：** 非有限数值的输出会被静音。模块出错，或在 Rust 平台上多次超出时间预算时，将被跳过，并通过 `audio/error` 报告一次。
- **待确认的风险：** iOS 不允许应用在运行时把 WASM 编译为机器码，因此 Rust 平台在 iOS 上需要使用解释器。它在手机上的速度决定第三阶段的实现方式。

### 解释器的速度

[速度测试](../../packages/native/benchmarks/custom-effects/README.md)以 48 kHz 对四条语音运行四种效果，所用线程的工作方式与音频回调相同。平均占用不超过单核的 10%，且 100 次回调中有 99 次不超过 30%，即视为足够快。其余时间要留给解码、声源定位、房间混响和共享步骤。

以下是 M5 Max 上的结果，单位为单核占用百分比。系统会调整频率并切换核心，因此平均值有波动：

| 效果                        | Rust    | 编译为机器码的 WASM | `wasmi` 2.0 解释执行 |
| --------------------------- | ------- | ------------------- | -------------------- |
| 环形调制（轻）              | 0.1     | 0.1–0.2             | 0.3–1.1              |
| 16 频段声码器（中）         | 0.4–1.5 | 2.1–2.3             | 6–23                 |
| 基于 FFT 的共振峰移动（重） | 1–3     | 1.6–5.5             | 19–34                |
| 弱信号（共享步骤）          | 0.6–2.2 | 0.9–1.0             | 8–24                 |

Wasmtime 的解释器 Pulley 比 `wasmi` 慢 4 到 7 倍；使用 SIMD 指令的模块也没有稳定的提升。两者都已从测试中移除。**手机上尚未测量。**

手机上的结果对应两种设计：

- **`wasmi` 能运行所有效果：** 所有 Rust 平台都用解释器运行模块。
- **只能运行轻量效果**（上面的数据表明这更有可能）：Quack 在构建时把游戏自带的模块编译为机器码，速度接近 Rust。解释器只用于运行时 QPK 带来的模块，并通过时间预算拒绝过重的模块。

## 编辑器

- 「录音音效」标出可以实时运行的效果，并在试听时为每个参数提供滑块。
- 试听使用 Web 运行时的 worklet，与房间试听的做法相同。
- 第一阶段已完成：「语句属性」提供 `@SetAudioEffect`，列出游戏的效果及其参数名。
- 第一阶段已完成：「场景调试」显示每条播放中音轨的效果和当前数值。

## 实施阶段

1. **Web 与 Native 的共享步骤（已完成）。** 包括数据包、crate、插件 API、装饰器、存档、worklet 和内容安全策略。完成后可以运行上面的弱信号示例。
2. **Godot 与 Unity（已完成），Cocos Web 以及「录音音效」中的实时试听（待实现）。**
3. **自定义 WASM 步骤。** [速度测试](#解释器的速度)已经就绪，还需要在手机上运行。结果将决定使用解释器，还是由 Quack 编译模块。
4. **总线效果**，在 Native 具备混音总线之后进行。

## 测试

- **Crate：** 每个步骤的响应、静音输入得到静音、没有 NaN、参数突变时没有爆音，以及不同块大小得到相同结果。
- **一致性：** 每个步骤与对应的 ffmpeg 滤镜相比，各倍频程的差异不超过 2 dB。
- **Web：** worklet 输出与 crate 输出相同；无法使用 worklet 的页面播放原声并提示一次。
- **引擎：** 定义、覆盖、QPK 加载与卸载、参数变化期间存读档，以及跳过台词。
- **速度：** 目标指标是在手机上测量各平台同时对四条语音运行弱信号效果时的单块处理耗时（**手机真机尚未测量**）。在 Apple 芯片的 Mac 上，四条语音在 Rust 和 Chrome 中均约占单核的 1%。在 Godot 中，处理在主线程上运行，四条同时带效果和房间的语音约占 2%。[速度测试](#解释器的速度)也会测量这个效果的 Rust 版本。
- **试听：** 由人比较实时效果与预先渲染的文件。

## 决定

1. 采用方案 C。
2. 使用实时效果的 Web 游戏通过 `allowWebAssembly` 加入 `'wasm-unsafe-eval'`，该选项默认关闭。未开启时，这些游戏播放原声。
3. Godot 与 Unity 先于自定义代码实现，让同一份剧本在更多平台上听起来一致。
