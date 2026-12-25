---
title: "背景、音乐与时间轴"
description: "把对白、空间、声音和动作组合成可恢复的演出。"
order: 4
---

## 从一个简单转场开始

```qs
@SetBackground('backgrounds/station-night.png', {
  transition: { type: 'fade', duration: 400 }
})
@PlayBGM('audio/night.ogg', { loop: true, fadeInMs: 600 })
站台的灯，一盏接一盏亮了起来。
```

这些路径只是示例，需要先放入有权使用的素材。背景和音频分别由功能插件写入引擎投影，实际图片、视频和音频句柄由平台渲染器管理。

## 背景层与 CG

背景插件支持图片、视频、分层背景、CG 覆盖和过渡。层的位置、混合与时间轴坐标使用逻辑舞台单位；全屏背景可以延伸到舞台边缘，关键互动区域应在安全区域内。

阅读 [背景 API](/docs/plugins/background)、[转场设计](/docs/design/background-transitions) 和 [合成动画](/docs/design/background-composition-animation) 了解具体字段与当前平台行为。当前 Web、Cocos、Godot、Unity 与 Native 均已提供各自的视频背景路径（例如 Native 已支持 MP4 背景视频、完整画面交叉淡化、着色器图层合成以及动画时间轴作用域着色器），但不同宿主的编码格式、色彩管理与回退策略仍有差异，上线前必须在目标平台实测对应素材。

## 音频总线与自动播放

BGM、语音、音效与环境声通过统一的音频意图和总线来组织。音量调节、EQ、渐入渐出、交叉淡化与播放结束回调，都要走插件与 pipeline 契约。

在浏览器里，WebAudio 可能会因为自动播放策略而暂停，等玩家点击页面解锁后再开始播放属于正常现象；只有当 `AudioContext` 真正进入 `running` 状态后，渲染器才会上报已解锁。Cocos、Godot 与 Unity 则按宿主实际声明的能力播放或回退，不会套用 Web 浏览器的解锁策略。例如 Godot 目前不支持参数化 EQ，具体的编码与效果差异见 [Godot 独立项目](/docs/platforms/godot)。

## 为场景设置空间感

剧情换到新地点时设置一次房间。带方位的配音会像在那里说出来一样，直到下一次 `@SetAudioRoom`：

```qs
@SetBackground('backgrounds/corridor.png')
@SetAudioRoom('corridor')
@PlayVoice('voice/arrival-012.ogg')
凛: 灯怎么还亮着。

@PlayVoice('voice/call-003.ogg', { spatial: { enabled: false } })
春香（电话）: 听得见吗？

@SetAudioRoom()
```

在插件选项中用 `defaultSpatial` 让所有配音跟随说话人，用 `rooms` 为游戏中的地点命名。听者通过电话或耳机听到的台词，用 `spatial: { enabled: false }` 保持干声。预设混响较轻，以保证台词清晰。参数与各平台支持情况见[声源位置与房间](/docs/plugins/audio#声源位置与房间)。

电话、收音机或隔门这类从头到尾不变的音色属于录音本身，应在构建前写入文件，见[原始录音音效](/docs/guides/assets#原始录音音效)。

## 在说话过程中改变声音

声音要跟随剧情变化时，使用实时音效。下面的通话会在两秒内变得断断续续：

```qs
@PlayVoice('voice/call-021.ogg', { effect: { name: 'weak-signal', params: { signal: 0.9 } } })
@SetAudioEffect('voice', 'weak-signal', { signal: 0.15 }, { durationMs: 2000 })
春香: 暴风雨越来越近了。
```

`weak-signal` 是游戏自己定义的音效，带有自己的参数。`phone`、`behind-door` 等内置音效无需定义即可使用，`amount` 可让任一音效在原声（0）与完整效果（1）之间过渡。音效随音轨一起结束。Web、Native、Godot 与 Unity 支持实时音效，Cocos 播放原声。详见[实时音效](/docs/plugins/audio#实时音效)。

## 动画属于可读的演出数据

动画轨道在逻辑舞台坐标中完成插值，再由渲染器换算并投影到实际屏幕上。不要把从 DOM 测出来的 CSS 像素直接存成剧情坐标。可复用的动画、着色器时间轴和关键帧类型见 [动画插件](/docs/plugins/animation)。

## 检查一段演出

安排好演出后，分别在转场开始、过渡中途以及对白出现后检查人物遮挡关系和背景文字对比度。接着还要测一遍跳过、自动阅读、回看、存档恢复和章节跳转——动画在播放结束时看起来正常，并不保证中途被取消或切章恢复时资源也能干干净净地释放掉。
