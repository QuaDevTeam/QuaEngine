# @quajs/plugin-audio

QuaEngine 的音频意图插件，负责在引擎侧维护语音、BGM、音效（SFX）、环境音轨道、总线（bus）、增益、均衡器（EQ）、参数自动化以及按章节划分的语音映射投影。

实际的音频解码、混音、空间化与设备输出由各平台渲染器或宿主完成（Web 端为 `@quajs/renderer-web/audio`，Native 端为 Rust 音频运行时，Cocos、Godot 与 Unity 通过场景宿主桥接），引擎核心不直接调用任何平台音频接口。

## 安装与启用

```ts
import { QuaEngine } from '@quajs/engine'
import { AudioPlugin } from '@quajs/plugin-audio'

const engine = new QuaEngine()
const audio = new AudioPlugin({
  voiceInterruptFadeOutMs: 100,
  defaultProjection: {
    buses: {
      master: { gainDb: -3 },
      bgm: { gainDb: -8 },
      voice: { gainDb: 0 },
      sfx: { gainDb: -4 },
      ambient: { gainDb: -10 },
    },
  },
})

engine.use(audio)
await engine.init()
```

渲染器入口：`@quajs/renderer-{web,vue,react,svelte}/plugins/audio`（Web DOM 与框架适配层，底层由 `@quajs/renderer-web/audio` 驱动）及 `@quajs/renderer-{cocos,godot,unity}/plugins/audio`（场景宿主；Native wgpu 直接在 Rust 侧消费 `view.plugins.audio`）。

## 播放 API

```ts
await audio.playBGM('bgm/night-grid.ogg', {
  loop: true,
  fadeInMs: 800,
  delayMs: 500,
})

await audio.playVoice('voice/ch01/unit7-001.ogg', {
  characterId: 'unit7',
  lineId: 'unit7-001',
})

await audio.playSFX('sfx/access-granted.ogg')
await audio.playAmbient('ambient/rain.ogg', { loop: true })
await audio.stopBGM({ fadeOutMs: 500 })
```

QuaScript 编译器产物和运行时集成会直接导入 `*WithEngine` 系列辅助函数。这些函数不会作为面向开发者的 JS 插件 API 注册；业务代码应持有已初始化的 `AudioPlugin` 实例并直接调用其方法，无需在每次音频调用时透传 `engine`。

`delayMs` 会在引擎持有的音频投影中归一化为 `playAt` 时间戳。Web 渲染器解码音轨后，会按该时间戳调度 WebAudio 音源；如果浏览器自动播放解锁发生得更晚，挂起的音轨会在音频上下文进入运行状态后立即启动。

### 播放倍速

所有播放选项均支持 `playbackRate`（0.25–4 之间的有限数值，默认为 1）。`await audio.setPlaybackRate('bgm', 1.5)` 会更新指定总线下的活跃音轨或单个音轨 ID 的倍速，不会重新播放，也不会解除暂停状态。QuaScript 中对应 `@SetAudioPlaybackRate('bgm', 1.5)`。播放时长与音高都会随该值同步缩放；包来源信息与存档中的音频意图仍归引擎所有。

当音频变化需要与视觉时间轴对齐时，可使用动画子入口。它返回标准的 `@quajs/plugin-animation` 时间轴，并直接作用于现有的 `audioBus:*` 和 `audioTrack:*` 适配器：

```ts
import { AnimationPlugin } from '@quajs/plugin-animation'
import { AudioPlugin } from '@quajs/plugin-audio'
import { fadeBgmIn, fadeBgmOut } from '@quajs/plugin-audio/animation'

const animation = new AnimationPlugin()
const audio = new AudioPlugin()

engine.use(animation).use(audio)
await engine.init()

await audio.playBGM('bgm/night-grid.ogg', {
  id: 'scene-bgm',
  gainDb: -48,
  loop: true,
})
await animation.playTimeline(fadeBgmIn({
  target: 'audioTrack:scene-bgm',
  duration: 1200,
  toGainDb: -8,
}))
await animation.playTimeline(fadeBgmOut({
  target: 'audioTrack:scene-bgm',
  duration: 700,
}), { wait: true })
```

`@quajs/plugin-audio/animation` 同时导出 `createAudioGainTimeline`、`playAudioGainTimelineWithEngine`、`fadeAudioGain`、`createAudioSpatialTimeline` 与 `createAudioOrbitTimeline`，可在 `audioTrack:*` 目标上对 3D 方位角、仰角、距离或笛卡尔坐标（`spatial.azimuthDeg`、`spatial.elevationDeg`、`spatial.distance`、`spatial.x`、`spatial.y`、`spatial.z`）编排关键帧轨迹。

## 总线、均衡器与参数自动化

```ts
await audio.setGain('bgm', -12, { fadeOutMs: 300 })

await audio.setEq('voice', [{
  type: 'highpass',
  frequency: 120,
  q: 0.8,
}])

await audio.setAutomation('master', 'gainDb', {
  points: [
    { at: 0, value: -6 },
    { at: 1000, value: 0 },
  ],
})
```

Cocos Creator 3.8.8 预览与 macOS 宿主支持单轨、总线及主总线 EQ，以及高于单位增益（1.0 / 0 dB）的线性放大。生成的 macOS 工作区已内置静态 AVAudioEngine 宿主产物，无需额外配置仓库链接或修改本地 SDK；其他通用宿主按各自能力独立声明可选的音频处理特性。

## 声源位置与房间

带有 `spatial` 选项的音轨会放置在听者周围。`defaultSpatial` 为某一类音轨提供默认位置，仅作用于自身没有指定位置的音轨。这样无需逐行修改脚本，语音就能跟随角色：

```ts
import { AUDIO_SPATIAL_PRESETS, AudioPlugin } from '@quajs/plugin-audio'

const audio = new AudioPlugin({
  defaultSpatial: { voice: { ...AUDIO_SPATIAL_PRESETS['follow-speaker'], refDistance: 1.5 } },
})

await audio.playVoice('voice/phone.ogg', { spatial: { enabled: false } }) // 居中，无混响
await audio.setRoom('corridor')
await audio.setRoom({ sizeMeters: 9, decayMs: 700, damping: 0.3, level: 0.2 })
await audio.setRoom(undefined)
```

房间随音频投影一起存档，并一直保持到下一次 `setRoom`。只有带位置的音轨会产生房间混响。预设包括 `small-room`、`studio`、`corridor`、`hall`、`tunnel` 和 `outdoors`。`spatial.roomSend`（0–1）决定单条音轨有多少声音进入房间。远处的声源以房间声为主，高频也会减弱；`refDistance` 较短的耳语几乎没有混响。

预设的混响比 1.5 米外的人声低 13 dB（`tunnel`）至 24 dB（`outdoors`），以保证台词清晰。如需统一减弱所有语音的混响，可在 `defaultSpatial.voice` 中设置 `roomSend`。

游戏自己的房间只需命名一次，代码和剧本中都可以使用。与预设同名的房间会替换该预设：

```ts
const audio = new AudioPlugin({
  rooms: { attic: { sizeMeters: 6, decayMs: 500, damping: 0.7, level: 0.18 } },
})

await audio.setRoom('attic') // 剧本中写作 @SetAudioRoom('attic')
```

音轨在 `refDistance` 处保持原始音量。该预设距离听者 1.5 米，参考距离为 1 米，因此音量会衰减约 3.5 dB；像上例那样调大参考距离即可保持原始响度。

Web、Native、Godot 和 Unity 支持房间混响。Unity 中的回声会随音频片段一起结束。Cocos 会忽略房间并提示一次。

## 实时音效

从头到尾音色不变的人声（例如电话里的台词）应当写进文件：用 [`quack audio process`](../../build/quack/README.zh-CN.md#为原始录音添加音效) 渲染，所有平台都能播放，还可以运行[自己的代码或工具](../../build/quack/README.zh-CN.md#自定义处理)。如果声音要随游戏进程变化，例如信号减弱时通话断断续续，就使用实时音效。

音效由一组步骤组成。字段除了固定数值，还可以跟随一个命名参数：参数取最小值时字段为 `from`，取最大值时为 `to`。

```ts
const audio = new AudioPlugin({
  effects: {
    'weak-signal': {
      params: { signal: { default: 1 } }, // 默认范围为 0 到 1，可用 min 和 max 修改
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

播放音轨时指定音效，之后在播放过程中改变参数：

```qs
@PlayVoice('voice/call-021.ogg', { id: 'call', effect: { name: 'weak-signal', params: { signal: 0.9 } } })
@SetAudioEffect('call', 'weak-signal', { signal: 0.15 }, { durationMs: 2000 })
春香: 暴风雨越来越近了。

@ClearAudioEffect('call')
春香: 现在听得见吗？
```

在代码中：

```ts
await audio.playSFX('sfx/announcement.ogg', { effect: 'loudspeaker' })
await audio.setEffect('voice', 'weak-signal', { signal: 0.5 }, { durationMs: 800 })
await audio.setAutomation('voice', 'effects.weak-signal.signal', {
  points: [{ at: 0, value: 1 }, { at: 600, value: 0.2 }, { at: 1500, value: 0.8 }],
})
await audio.clearEffect('voice', 'weak-signal')
```

- **目标**：音轨 ID，或 `voice` 等通道名（作用于该通道当前正在播放的全部音轨）。音效属于音轨，随音轨一起结束，后面的台词需要各自指定 `effect`。`@SetAudioEffect` 要写在它所改变的 `@PlayVoice` 之后。
- **内置音效**：`phone`（电话）、`radio`（收音机）、`walkie-talkie`（对讲机）、`tape`（磁带）、`behind-door`（隔门）和 `loudspeaker`（扩音喇叭）。使用同名音效即可替换内置版本。
- **`amount`**：每个音效都有此参数，0 为原声，1 为完整效果。`setEffect('voice', 'behind-door', { amount: 0 }, { durationMs: 1500 })` 相当于把门打开。
- **步骤**：与 [`quack audio process`](../../build/quack/README.zh-CN.md#为原始录音添加音效) 相同，但不包括 `pitch`、`ffmpeg`、`custom` 和 `command`。`order`、`delayMs`、`repeats` 和 `color` 不能跟随参数。
- **响度**：各步骤按 −20 LUFS 的人声调校。录音偏响或偏轻时，在音效上用 `inputDb` 设置负或正的增益，处理后会自动还原。`levelDb` 调整输出音量。
- **上限**：每个音效 16 个步骤、8 个参数，每条音轨 4 个音效。名称或参数不存在时会抛出错误，超出范围的数值会被限制在范围内。

音效位于音轨 EQ 之后，音量、方位和房间之前。存档会保存步骤和参数值，读档后继续生效。运行时内容包通过 `defineAudioEffectsWithEngine(engine, packageId, effects)` 添加音效，仅供该包自己的内容使用，并随包一起移除。

Web、Native、Godot 和 Unity 支持实时音效，Cocos 播放原声并提示一次。Godot 会缓冲声音，因此变化最多晚 0.2 秒听到。Unity 中的回声会随音频片段一起结束。Web 端需要 HTTPS（或 localhost），并在内容安全策略中开启 [`allowWebAssembly`](../../../docs/security/web-security.zh-CN.md#实时音效)；条件不满足时播放原声并提示一次。

## 章节音频配置

章节配置可提供语音映射表与默认音频设置：

```ts
await audio.configureChapter('ch01', {
  voiceMap: {
    'unit7-001': 'voice/ch01/unit7-001.ogg',
  },
  bgm: 'bgm/ch01.ogg',
})
```

## QuaScript 装饰器

本包通过 `@quajs/plugin-audio/script-compiler` 导出装饰器元数据与编译降级规则。

```qs
@AudioChapter('ch01', { bgm: 'bgm/ch01.ogg' })
@PlayBGM('bgm/ch01.ogg', { loop: true, fadeInMs: 600 })
Narrator: Rain folds over the station roof.

@LineId('unit7-001')
@PlayVoice('voice/ch01/unit7-001.ogg')
Unit-7: Signal integrity restored.
```

包含 `@PlayVoice`、`@PlayBGM`、`@PlaySFX`、`@PlayAmbient`，`@SetAudioRoom('hall')`（不带参数时离开房间）、`@SetAudioEffect`、`@ClearAudioEffect`，以及增益/均衡器/自动化和停止/暂停/恢复/跳转（seek）相关装饰器。

即使当前章节配置了 `voiceMap`，也可使用 `@PlayVoice(null)` 让某句台词保持静默。动态计算的键或 `playVoiceWithEngine` 的首个参数同样可以解析为 `null`：这会清除上一句的重放目标并淡出可打断的配音，而不会发起资源加载请求。缺失必填资源键时仍按常规加载错误上报。

## 设置、语音打断与自动播放策略

安装 `@quajs/plugin-settings` 后，`AUDIO_SETTINGS_SCOPE`（`'@quajs/plugin-audio'`）会注册开发者默认音频参数与玩家偏好设置，包括五条总线音量滑块（`masterGainDb`、`bgmGainDb`、`voiceGainDb`、`sfxGainDb`、`ambientGainDb`，范围 `-80..12 dB`）以及空间音频输出模式 `spatialOutputProfile`（`'headphones' | 'speakers' | 'off'`，默认 `'headphones'`）。玩家设置属于档案级偏好，不受剧情存读档影响。

当玩家推进到下一句、替换当前语音或进入快进/跳过（skip / fast-forward）流控时，可打断的对白语音会按 `voiceInterruptFadeOutMs`（默认 `100` 毫秒）平滑淡出，避免硬切爆音。快进或跳过激活期间，新的可打断台词配音会被抑制而不会排队堆积；退出快进/跳过回到常规或自动推进模式后，后续台词恢复正常配音播放。

启动音轨时可能需要先等待获取其时长。等待期间可以执行其他音频调用，它们的改动都不会丢失。同一通道的音轨按请求顺序启动。停止通道、音轨或其所属的包时，尚未启动的请求也会一并取消。

暂停只影响正在播放的音轨，恢复只影响已暂停的音轨。正在淡出的音轨会完成淡出，恢复或跳转都不会让它重新播放。

浏览器自动播放策略由 Web 渲染器运行时处理。自动播放拦截不会被视为引擎音频错误；在有效的用户交互解锁 WebAudio 后，挂起的音轨会自动恢复播放。

## 运行时包

音轨投影会保留 `contentPackageId` 与 `requiredRuntimePackages`。卸载运行时包时，会清除归属于该包的音频条目。包被禁用、隔离、休眠或升级时同样会清除。总线增益、听者和音频解锁状态属于玩家，会予以保留。
