---
title: "选择与故事图"
description: "让每个可见选项都有明确、可恢复的叙事目标。"
order: 2
---

## 选择不会凭空创建节点

```qs
- 去海边 -> seaside
- 留在书店 -> bookshop
```

这种写法只负责展示选项并发起跳转，目的地本身仍需在故事图或项目的跳转处理器中注册。脚手架模板里的 `settings` 与 `continue` 也是宿主代码自行处理的目标，并非语言内置关键字。

## 目标类型

| 写法 | 目标 |
| --- | --- |
| `seaside` | 故事节点 |
| `#letter` | 脚本标签 |
| `scene:station#arrival` | 场景与入口 |
| `script:chapter-two#opening` | 脚本模块与节点 |
| `package:chapter-two#opening` | Runtime QPK 中的节点 |

目标注册与跳转的 TypeScript 接口见 [故事图参考](/docs/reference/story-graph)。选择生成后，引擎等待 `user/choice_select`，记录 `ctx.choice` 并执行跳转，渲染器只展示选项和发送选择意图。

## 条件与不可用选项

```qs
- 打开房门 -> room if scope.hasKey
```

这要求 `hasKey` 存在于剧本的 Scope。需要显示禁用原因、稳定选项 ID 或缩略图时，用 `@Choice(text, target, options)`。不要把 `@Choice` 与背景等非选择装饰器混在同一个块内。

## 章节选择与已读状态

安装并注册 `@quajs/plugin-story-graph` 后，章节列表会由带有 `chapterSelect` 元数据的节点与引擎维护的解锁记录共同派生，不要在 UI 层另外维护一份章节解锁状态。开发时至少顺着测一遍：首次阅读、打完一章、刷新重进、跳转到章首，以及未解锁入口是否依然处于锁定状态。

## 运行期扩展章节

新增的 Runtime QPK 可以承接同一个场景、路线、主角或时间线。为了正确恢复现场，节点、检查点、存档和回看条目必须记录 `contentPackageId` 及所需的运行期包列表，不能只凭场景 ID 判断依赖是否齐全。

下一步阅读 [Runtime QPK](/docs/guides/runtime-packages) 与 [故事图参考](/docs/reference/story-graph)。
