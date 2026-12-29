---
title: "理解引擎的几个概念"
description: "场景、步骤、投影、管线和资源包如何共同运行一个视觉小说。"
order: 3
---

## 一次点击如何变成下一句对白

1. QuaScript 编译为可执行的 `GameStep[]`，交给场景和引擎运行。
2. 当前步骤把角色、对白、选项和音频意图写入引擎拥有的状态。
3. 引擎通过 `@quajs/pipeline` 发布渲染投影。
4. 渲染器把投影画到屏幕上，点击时发送用户意图。
5. 引擎接收意图并决定是否继续、跳转或打开界面。

渲染器自己可以维护 DOM 节点、纹理、动画句柄或悬停焦点这类临时细节，但绝不私自保存另一份剧情进度。只有让引擎掌握全部权威状态，存档读档、剧情回放和多平台表现才有统一依据。

## 常用名词

| 名称 | 含义 | 维护位置 |
| --- | --- | --- |
| Scene | 场景生命周期和叙事入口 | Engine / `SceneManager` |
| `GameStep` | 对话、动作、选择等可等待步骤 | QuaScript 编译结果 / TypeScript |
| View projection | 当前应当展示的只读视图状态 | Engine / Store |
| Pipeline | 逻辑通知与玩家意图的唯一管线 | `@quajs/pipeline` |
| Renderer | 把投影渲染为画面、界面和声音 | Web / Cocos / Godot / Unity / Native |
| QPK | Quack 构建的资源或运行期内容包 | Quack / QuaAssets |
| `RuntimeContentManager` | 动态包的激活、依赖校验、存档检查与受保护卸载 | Engine |

## 逻辑舞台与屏幕

横屏预设使用 `1920 × 1080` 的逻辑分辨率，竖屏预设使用 `1080 × 2340`。角色坐标、背景偏移和动画轨道都在这套逻辑坐标里编写。渲染器按实际容器尺寸等比缩放并居中显示，比例不一致时自动补黑边，不裁切画面，也不拉伸构图。

对白、选项等关键交互元素应放在安全区域内。设备像素比（DPR）、窗口尺寸和系统安全区只属于渲染投影信息，不会写回剧情状态。详见[逻辑舞台与屏幕适配](/docs/design/mobile-rendering-adaptation)。

## 选择一个发布目标

剧本、状态和普通功能插件保持平台中立；构建时由 Quack 按所选目标（Web、Cocos、Godot、Unity 或 Native）每次只注入对应的一套平台运行时，不会混入其他平台的启动代码。各平台的能力与接入方式见[平台比较](/docs/platforms)。

同时，界面与多媒体底层能力由三个独立生态子模块跨平台共享：**[QuaUI](https://ui.quaengine.com/)**（TSX/QUI 与 QSS 界面渲染）、**[QuaAudio](https://github.com/QuaDevTeam/QuaAudio)**（无损与空间 VBR 音频编解码及固实音库）以及 **[QuaLix](https://qualix.quaengine.com/)**（无损 RGBA / VBR / HDR10 游戏视频）。完整的系统分层架构图见[架构与设计总览](/docs/design)。

接下来可以阅读[运行示例故事](/docs/getting-started/demo)、[功能插件](/docs/plugins)、[追加章节与 Runtime QPK](/docs/guides/runtime-packages) 与 [API Reference](/docs/reference/api)。
