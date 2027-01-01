---
title: "参考手册"
description: "查阅 QuaEngine 的 TypeScript API 参考，以及从源码包 README 同步的接口、配置与平台宿主文档。"
collapsed: true
order: 7
---

## API 参考

直接查阅各公开包的 TypeScript 导出符号、子路径、事件枚举、插件配置与 QuaScript 装饰器签名：

- [API 参考总览](/docs/reference/api)：公开包清单、子路径导出与核心架构约束。
- [核心运行时 API](/docs/reference/api/core)：`@quajs/engine`、`@quajs/store`、`@quajs/pipeline`、`@quajs/assets`、`@quajs/plugin-discovery`。
- [渲染契约与渲染器 API](/docs/reference/api/render)：`@quajs/render-core` 事件与逻辑舞台、`@quajs/renderer-web`、Vue / React / Svelte 适配器与共享场景渲染器。
- [功能插件与 QuaScript 装饰器 API](/docs/reference/api/plugins)：16 个官方插件、`@quajs/character` 以及 QuaScript 装饰器列表。
- [平台适配器与 Native API](/docs/reference/api/platforms-native)：资源 / 存储 / 安全适配器、`SceneHost` / `scene-runtime`、Cocos / Godot / Unity 宿主与 Native C ABI 1。
- [编译、打包与工具链 API](/docs/reference/api/tooling)：`@quajs/script-compiler`、`@quajs/quack`、`@quajs/audio-effects`、`@quajs/generative`、`@quajs/vite-plugin`、`@quajs/project-inspector`、`@quajs/language-server` 与工具库。

## 引擎核心

以下文档由各包 README 同步生成，示例可直接用于通过 npm 安装公开 `@quajs/*` 包（当前 `0.4.0`，配套 QuaUI `0.3.0`、QuaAudio 与 QuaLix `0.2.0`）的项目、编辑器新建的 SDK 项目或源码工作区。入门引导见[快速开始](/docs/getting-started)。

- [Engine 全局 API](/docs/reference/engine)：引擎运行时与全局快捷操作。
- [引擎插件开发](/docs/reference/plugin-system)：扩展点、生命周期与插件发现。
- [Pipeline 事件管线](/docs/reference/pipeline)：逻辑层与渲染层之间唯一的事件总线。
- [Store 状态与持久化](/docs/reference/store)：状态容器、快照与存储后端。
- [QuaAssets 资源系统](/docs/reference/assets)：字节级资源读取、包加载与平台适配器契约。
- [角色与对白运行时](/docs/reference/character)：`@quajs/character` 角色身份、立绘、表情、对白与动画辅助接口。
- [故事图与章节选择](/docs/reference/story-graph)：节点、路线与章节解锁投影。
- [嵌入会话插件](/docs/reference/embedded)：模块导出参数传入、持久化钩子与结果回传协议。

## 构建与语言工具

- [QuaScript 语法与编译器](/docs/reference/quascript)：剧本语法、编译选项与配置。
- [Quack 打包参考](/docs/reference/quack)：资源打包、清单、平台目标、Host SDK 与增量补丁。
- [音频效果与预设](/docs/reference/audio-effects)：`@quajs/audio-effects` 离线与实时音效链、内置预设及 `audio.effects.yaml` JSON Schema。
- [Generative ACP/MCP 生成服务](/docs/reference/generative)：标准化 ACP + MCP 生成式 Runtime QPK 编排、5 阶段验证与版本迁移。
- [Vite 集成](/docs/reference/vite)：项目开发与构建接入。
- [项目脚手架](/docs/reference/create-qua-game)：模板项目初始化工具。
- [QuaScript 语言服务](/docs/reference/language-server) 与 [VS Code 剧本扩展](/docs/reference/vscode)。

## 渲染与平台适配

- **Web 家族**：[Web 渲染器](/docs/reference/renderer-web)、[Vue 渲染适配器](/docs/reference/renderer-vue)、[React 渲染适配器](/docs/reference/renderer-react)、[Svelte 渲染适配器](/docs/reference/renderer-svelte) 与 [Web 资源适配器](/docs/reference/assets-web)。
- **Cocos 家族**：[Cocos 渲染器与共享 QUI](/docs/reference/renderer-cocos)、[Creator 宿主与媒体能力](/docs/reference/cocos-host)、[Cocos 存档持久化](/docs/reference/store-cocos)。上手顺序见 [Cocos 工作区指南](/docs/platforms/cocos)，媒体对比见 [媒体一致性](/docs/platforms/cocos-media)。
- **Godot 家族**：[Godot 渲染适配器](/docs/reference/renderer-godot) 与 [Godot 宿主与独立项目](/docs/reference/godot-host)。起步请看 [Godot 独立项目指南](/docs/platforms/godot)。
- **Unity 家族**：[Unity 渲染适配器](/docs/reference/renderer-unity) 与 [Unity 宿主与嵌入包](/docs/reference/unity-host)。范围与限制见 [Unity 适配与嵌入](/docs/platforms/unity)。
- **跨宿主共享场景层**：[共享场景投影](/docs/reference/renderer-scene)、[共享场景宿主契约](/docs/reference/scene-host) 与 [共享场景脚本宿主](/docs/reference/scene-runtime)（供 Cocos、Godot 与 Unity 共用）。
- **Native 家族与 QuaUI**：[Native 架构与移动端指南](/docs/reference/native-stack)、[Native C ABI 1 SDK](/docs/reference/native-sdk)、[Native UI 编辑扩展](/docs/reference/native-vscode)，以及独立子模块 [QuaUI 文档站](https://ui.quaengine.com/)。

## 插件与设计文档

按功能查阅[功能插件目录](/docs/plugins)（含 [Live2D 插件](/docs/plugins/live2d) 与 [Spine 插件](/docs/plugins/spine) 等全部官方插件），按内部设计查阅[架构与设计](/docs/design)。各平台当前支持边界见[项目当前进展](/docs/project/status)与源码实现。

从源码同步的包文档会在每次构建文档站时重新生成；如需修正，请通过页底源码链接修改原仓库文件，不要直接编辑 `.generated` 目录。
