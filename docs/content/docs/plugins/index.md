---
title: "按需组合功能插件"
description: "引擎负责叙事流与状态，可选插件负责音画演出、图库、成就、设置与资源加载。"
collapsed: true
order: 3
---

## 插件与渲染插件要配对

逻辑插件持有状态、API 和投影；渲染插件把投影画出来，再通过 `@quajs/pipeline` 发回用户意图。Web 的复用实现都在 `@quajs/renderer-web/plugins/*` 下，Vue、React、Svelte 适配器直接复用这一层。

```ts
import { BackgroundPlugin } from '@quajs/plugin-background'
import { AudioPlugin } from '@quajs/plugin-audio'

// engine 是项目已经创建的 QuaEngine 实例。
engine.use(new BackgroundPlugin()).use(new AudioPlugin())
```

具体注册时序、渲染 preset 和样式导入应以目标平台模板为准。官方 Web 渲染器不会隐式导入视觉样式。

## 功能目录

| 功能 | 包 / 文档 |
| --- | --- |
| 背景、视频、分层和 CG | [Background](/docs/plugins/background) |
| BGM、语音、音效、环境音、空间房间与实时音效 | [Audio](/docs/plugins/audio) |
| 时间轴与关键帧 | [Animation](/docs/plugins/animation) |
| 立绘、表情与 UI 皮肤 | [Sprite](/docs/plugins/sprite) |
| Live2D Cubism 模型、动作表情与口型同步 | [Live2D](/docs/plugins/live2d) |
| Spine 2D 骨骼、多轨道混合与换肤 | [Spine](/docs/plugins/spine) |
| 字体按需注册与排版 | [Fonts](/docs/plugins/fonts) |
| 回看、回溯和语音重放 | [Backlog](/docs/plugins/backlog) |
| 图库与内容解锁 | [Gallery](/docs/plugins/gallery) |
| 成就、奖励与提示 | [Achievement](/docs/plugins/achievement) |
| 道具、分类与数量 | [Inventory](/docs/plugins/inventory) |
| 玩家与开发者设置 | [Settings](/docs/plugins/settings) |
| 资源等待与重试 | [Asset loading](/docs/plugins/asset-loading) |
| QuaUI TSX/QSS 界面与跨包槽位 | [UI surface](/docs/plugins/ui-surface) |
| 故事路线与章节选择 | [Story graph](/docs/reference/story-graph) |
| 导出模块的嵌入会话与终态结果协议 | [Embedded session](/docs/reference/embedded) |

## 编写自己的插件

从 [引擎插件开发](/docs/reference/plugin-system) 开始，按规范定义状态、生命周期和 pipeline 事件。如果插件需要接入 Runtime QPK，还要补齐包来源标记、依赖收集、幂等迁移和卸载清理。

需要扩展编辑器面板的插件，见 [编辑器插件契约](/docs/design/editor-plugins) 与 [Registry 服务参考](/docs/editor/registry)。另外，Web、Cocos、Godot、Unity、Native 这五套目标核心（target core）由构建阶段按目标注入，不能当成普通插件注册。
