---
title: "欢迎来到 QuaEngine"
description: "QuaEngine 文档入口：从启动编辑器、编写 QuaScript 剧本，到组合插件与发布多平台视觉小说。"
order: 0
---

QuaEngine 是一套基于 TypeScript 的视觉小说引擎。你可以用 QuaScript 写对白与分支，用插件组合背景、音乐和立绘，在独立编辑器里编写和预览，再把作品部署到 Web、Cocos、Godot 或 Native 平台；Unity 目前提供 6.3 LTS 初始适配。

## 从这里开始

| 你想做什么 | 推荐入口 |
| --- | --- |
| 第一次使用，先跑一个项目 | [快速开始](/docs/getting-started) |
| 写对白、旁白和选项 | [第一幕](/docs/getting-started/first-story) · [QuaScript](/docs/authoring/quascript) |
| 在可视化工具中工作 | [编辑器](/docs/editor) · [角色](/docs/editor/character) · [动画](/docs/editor/animation) |
| 加背景、音乐与立绘 | [功能插件](/docs/plugins) |
| 选择或接入目标平台 | [平台比较](/docs/platforms) · [Web](/docs/platforms/web) · [Cocos](/docs/platforms/cocos) · [Godot](/docs/platforms/godot) · [Unity](/docs/platforms/unity) · [Native](/docs/platforms/native) |
| 嵌入已有应用、确认宿主版本 | [嵌入接入](/docs/guides/embedding) · [模块导出](/docs/guides/exported-module) · [兼容性](/docs/platforms/compatibility) |
| 查具体函数、配置和包 | [API Reference](/docs/reference/api) · [参考手册](/docs/reference) |
| 分发游戏或增量章节 | [构建与发布](/docs/guides/releasing) · [Runtime QPK](/docs/guides/runtime-packages) |

## 先了解三个基本原则

**故事状态归引擎所有。** 场景、台词、人物位置、选项、设置与音频意图都由 engine 和 store 管理。渲染器只负责读取投影并渲染画面，再把玩家的点击和选择通过 `@quajs/pipeline` 传回引擎。

**功能以插件按需启用。** 背景、音频、动画、图库、物品和成就都是独立插件，不写死在引擎核心里；项目只需引入自己用到的能力。

**内容通过资源包交付。** 开发期通过 Vite 虚拟资源文件系统直接读取本地素材；发布时用 Quack 打成 QPK 资源包。运行期追加内容以 Runtime QPK 形式挂载，由引擎统一校验信任策略、依赖关系、状态迁移与卸载条件。

## 如何阅读这套文档

这套创作者手册、API Reference、各包文档与架构设计指南均同时维护中英文版本（[English](/docs/en)），可在页面顶部的语言切换器中随时切换。包参考页和设计文档在构建文档站时直接从仓库 README 与设计源码同步，页底附有对应的 GitHub 源码链接。[历史评审与验证记录](/docs/reviews)按测试日期归档，正文保留当时的原始记录语言；阅读时请以最新的平台支持说明为准。

当前功能范围与平台验证边界见[项目进展](/docs/project/status)。引擎 API 仍在迭代，新建项目时建议锁定依赖版本，并在目标设备上实测阅读、分支和存取档流程。
