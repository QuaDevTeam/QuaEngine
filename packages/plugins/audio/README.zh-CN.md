# @quajs/plugin-audio

QuaEngine 的音频意图插件，负责在引擎侧维护语音、BGM、音效（SFX）、环境音轨道、总线（bus）、增益、均衡器（EQ）、参数自动化以及按章节划分的语音映射投影。

实际的 WebAudio 解码与播放位于 `@quajs/renderer-web/audio` 及各渲染器插件入口中，引擎核心不会直接执行任何浏览器音频操作。

## 安装与启用

```ts
import { QuaEngine } from '@quajs/engine'
import { AudioPlugin } from '@quajs/plugin-audio'

const engine = new QuaEngine()
const audio = new AudioPlugin({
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

渲染器入口：

- `@quajs/renderer-web/plugins/audio`
- `@quajs/renderer-vue/plugins/audio`
- `@quajs/renderer-web/audio`（WebAudio 运行时基础能力）

## 播放 API

```ts
await audio.playBGM('audio/bgm/night-grid.ogg', {
  loop: true,
  fadeInMs: 800,
  delayMs: 500,
})

await audio.playVoice('voice/ch01/unit7-001.ogg', {
  characterId: 'unit7',
  lineId: 'unit7-001',
})

await audio.playSFX('audio/sfx/access-granted.ogg')
await audio.playAmbient('audio/ambient/rain.ogg', { loop: true })
await audio.stopBGM({ fadeOutMs: 500 })
```

QuaScript 编译器产物和运行时集成会直接导入 `*WithEngine` 系列辅助函数。这些函数不会作为面向开发者的 JS 插件 API 注册；业务代码应持有已初始化的 `AudioPlugin` 实例并直接调用其方法，无需在每次音频调用时透传 `engine`。

`delayMs` 会在引擎持有的音频投影中归一化为 `playAt` 时间戳。Web 渲染器解码音轨后，会按该时间戳调度 WebAudio 音源；如果浏览器自动播放解锁发生得更晚，挂起的音轨会在音频上下文进入运行状态后立即启动。

当音频变化需要与视觉时间轴对齐时，可使用动画子入口。它返回标准的 `@quajs/plugin-animation` 时间轴，并直接作用于现有的 `audioBus:*` 和 `audioTrack:*` 适配器：

```ts
import { AnimationPlugin } from '@quajs/plugin-animation'
import { AudioPlugin } from '@quajs/plugin-audio'
import { fadeBgmIn, fadeBgmOut } from '@quajs/plugin-audio/animation'

const animation = new AnimationPlugin()
const audio = new AudioPlugin()

engine.use(animation).use(audio)
await engine.init()

await audio.playBGM('audio/bgm/night-grid.ogg', {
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

## 章节音频配置

章节配置可提供语音映射表与默认音频设置：

```ts
await audio.configureChapter('ch01', {
  voiceMap: {
    'unit7-001': 'voice/ch01/unit7-001.ogg',
  },
  bgm: 'audio/bgm/ch01.ogg',
})
```

## QuaScript 装饰器

本包通过 `@quajs/plugin-audio/script-compiler` 导出装饰器元数据与编译降级规则。

```qs
@AudioChapter('ch01', { bgm: 'audio/bgm/ch01.ogg' })
@PlayBGM('audio/bgm/ch01.ogg', { loop: true, fadeInMs: 600 })
Narrator: Rain folds over the station roof.

@LineId('unit7-001')
@PlayVoice('voice/ch01/unit7-001.ogg')
Unit-7: Signal integrity restored.
```

包含 `@PlayVoice`、`@PlayBGM`、`@PlaySFX`、`@PlayAmbient`，以及增益/均衡器/自动化和停止/暂停/恢复/跳转（seek）相关装饰器。

## 设置与自动播放策略

安装 `@quajs/plugin-settings` 后，本插件会注册开发者默认音频参数与玩家音量偏好。玩家设置属于档案级偏好，不会随剧情读档而被还原。

启动音轨时可能需要先等待获取其时长。等待期间可以执行其他音频调用，它们的改动都不会丢失。同一通道的音轨按请求顺序启动。停止通道、音轨或其所属的包时，尚未启动的请求也会一并取消。

暂停只影响正在播放的音轨，恢复只影响已暂停的音轨。正在淡出的音轨会完成淡出，恢复或跳转都不会让它重新播放。

浏览器自动播放策略由 Web 渲染器运行时处理。自动播放拦截不会被视为引擎音频错误；在有效的用户交互解锁 WebAudio 后，挂起的音轨会自动恢复播放。

## 运行时包

音轨投影会保留 `contentPackageId` 与 `requiredRuntimePackages`。卸载运行时包时，会清除归属于该包的音频条目。包被禁用、隔离、休眠或升级时同样会清除。总线增益、听者和音频解锁状态属于玩家，会予以保留。

### 播放倍速

所有播放选项均支持 `playbackRate`（0.25–4 之间的有限数值，默认为 1）。`await audio.setPlaybackRate('bgm', 1.5)` 会更新指定总线下的活跃音轨或单个音轨 ID 的倍速，不会重新播放，也不会解除暂停状态。QuaScript 中对应 `@SetAudioPlaybackRate('bgm', 1.5)`。播放时长与音高都会随该值同步缩放；包来源信息与存档中的音频意图仍归引擎所有。

实际的 Creator 3.8.8 预览与 macOS 音频处理支持单轨/总线/主总线 EQ 以及高于 1.0（unity）的线性增益。生成的 macOS 工作区已包含静态 AVAudioEngine 宿主产物，无需额外配置仓库链接或修改本地已安装的 SDK。通用宿主则会独立声明各自支持的可选音频处理能力。
