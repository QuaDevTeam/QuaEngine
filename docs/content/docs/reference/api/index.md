---
title: "API 参考总览"
description: "QuaEngine 公开包的 TypeScript API 目录、子路径导出表与核心架构约束。"
order: 0
---

本节汇总 QuaEngine 公开包的 TypeScript API，涵盖核心运行时、渲染契约与各目标渲染器、16 个官方功能插件与 QuaScript 装饰器、平台适配器与 Native 栈，以及编译、生成与打包工具链。

> 各公开包目前处于 `0.x` 演进阶段（引擎、渲染器、插件与工具链 npm 版本为 `0.4.0`，QuaUI 为 `0.3.0`，QuaAudio / QuaLix 为 `0.2.0`）。符号名称、子路径导出与参数类型均核对自各包 `package.json` 与 TypeScript 源码；具体安装与打包限制请结合[宿主版本与兼容性](/docs/platforms/compatibility)及[项目当前进展](/docs/project/status)阅读。

## 章节目录

| 章节 | 涵盖内容 | 适用读者 |
| --- | --- | --- |
| [核心运行时 API](/docs/reference/api/core) | `@quajs/engine`、`@quajs/store`、`@quajs/pipeline`、`@quajs/assets`、`@quajs/plugin-discovery` | 游戏逻辑开发、引擎集成、自定义插件作者 |
| [渲染契约与渲染器 API](/docs/reference/api/render) | `@quajs/render-core` 事件与逻辑舞台、`@quajs/renderer-web`、Vue / React / Svelte 适配器、共享场景与 Cocos / Godot / Unity 渲染器 | UI 定制、自研渲染器、跨平台接入 |
| [功能插件与 QuaScript 装饰器 API](/docs/reference/api/plugins) | 16 个官方功能插件 + `@quajs/character` + QuaScript 装饰器列表 | 剧本创作者、演出系统与功能扩展开发 |
| [平台适配器与 Native API](/docs/reference/api/platforms-native) | Web / Node / Memory / Cocos / Native 资源与存储适配器、安全信任策略、共享 `SceneHost` / `scene-runtime`、Cocos / Godot / Unity / Native 宿主与 C ABI 1 | 多端构建、宿主桥接、原生嵌入开发 |
| [编译、打包与工具链 API](/docs/reference/api/tooling) | `@quajs/script-compiler`、`@quajs/quack`、`@quajs/audio-effects`、`@quajs/generative`、`@quajs/vite-plugin`、`@quajs/project-inspector`、`@quajs/language-server`、`create-qua-game`、`@quajs/utils`、`@quajs/logger` | 构建管线定制、生成式包管线、编辑器集成、CI 自动化 |

## 架构边界

使用这些 API 时需要遵守四条边界：

1. **状态归属引擎**：场景、当前步骤、背景、角色、对白、选项、音频意图、流控状态与插件投影统一由 `@quajs/engine` 与 `@quajs/store` 持有。渲染器只能读取只读投影（`QuaViewProjection`）并发送用户意图事件，不可持久化权威游戏状态。
2. **唯一通信通道**：逻辑层通知渲染层（`LogicToRenderEvents`）与渲染层上报意图（`RenderToLogicEvents`）全部经过 `@quajs/pipeline`，不得另建第二套事件总线。
3. **逻辑舞台坐标先行**：所有位置、缩放、相机偏移、裁剪区域与动画轨道默认使用逻辑舞台坐标（横屏预设 `1920×1080`、竖屏预设 `1080×2340`，原点在舞台左上角），物理像素、安全区和 DPR 仅在渲染投影边界换算。
4. **目标核心互斥隔离**：Web、Cocos、Godot、Unity 与 Native 为五套互斥目标家族；打包由对应目标解析器注入唯一核心，跨目标共享逻辑仅放在平台中立包（`@quajs/render-core`、`@quajs/scene-host`、`@quajs/renderer-scene`、`@quajs/scene-runtime`）中。

## 公开包索引

### 核心运行时（`packages/core/*`）

| 包名 | 子路径导出 | 核心职责 | 详细文档 |
| --- | --- | --- | --- |
| `@quajs/engine` | `.`、`./script-compiler` | 引擎单例与生命周期、场景/对白/存档/回滚/流控/Runtime QPK、全局 API 与插件系统 | [核心 API](/docs/reference/api/core#quajsengine) · [全局 API](/docs/reference/engine) · [插件系统](/docs/reference/plugin-system) |
| `@quajs/store` | `.` | 响应式状态容器、快照、存档槽与预览元数据、存储后端接口 | [核心 API](/docs/reference/api/core#quajsstore) · [包 README](/docs/reference/store) |
| `@quajs/pipeline` | `.` | 事件管线、中间件、传输层与通配符监听 | [核心 API](/docs/reference/api/core#quajspipeline) · [包 README](/docs/reference/pipeline) |
| `@quajs/assets` | `.` | 字节级资源读取、静态/工作区/动态 QPK 包加载、补丁与本地化目录 | [核心 API](/docs/reference/api/core#quajsassets) · [包 README](/docs/reference/assets) |
| `@quajs/plugin-discovery` | `.` | 扫描项目插件清单、汇聚装饰器映射与语言服务贡献 | [核心 API](/docs/reference/api/core#quajsplugin-discovery) |

### 渲染契约与渲染器（`packages/render/*`）

| 包名 | 子路径导出 | 核心职责 | 详细文档 |
| --- | --- | --- | --- |
| `@quajs/render-core` | `.` | 逻辑/渲染事件枚举、载荷类型、`QuaViewProjection`、逻辑舞台布局与动画/叠加层投影 | [渲染 API](/docs/reference/api/render#quajsrender-core) |
| `@quajs/renderer-web` | `.`、`./audio`、`./devtools`、`./dom`、`./framework-host`、`./input`、`./qui`、`./react`、`./save-preview`、`./save-preview-capture`、`./skin`、`./plugins/*`（24 项） | 框架无关浏览器 DOM + WebAudio 运行时与官方插件子入口 | [渲染 API](/docs/reference/api/render#quajsrenderer-web) · [包 README](/docs/reference/renderer-web) |
| `@quajs/renderer-vue` | `.`、`./save-preview`、`./styles/*`、`./plugins/*`（22 项） | Vue 3 组件与 18 个只读 Composable 适配层 | [渲染 API](/docs/reference/api/render#框架适配层vue--react--svelte) · [包 README](/docs/reference/renderer-vue) |
| `@quajs/renderer-react` | `.`、`./save-preview`、`./plugins/*`（22 项） | React `QuaRenderer`、Context 与 Hooks 适配层 | [渲染 API](/docs/reference/api/render#框架适配层vue--react--svelte) · [包 README](/docs/reference/renderer-react) |
| `@quajs/renderer-svelte` | `.`、`./save-preview`、`./plugins/*`（22 项） | Svelte `quaRenderer` Action 与 Store 适配层 | [渲染 API](/docs/reference/api/render#框架适配层vue--react--svelte) · [包 README](/docs/reference/renderer-svelte) |
| `@quajs/renderer-scene` | `.`、`./controller`、`./projection`、`./qui`、`./plugins/*`（23 项）等 | Cocos / Godot / Unity 共享场景投影运行时 | [渲染 API](/docs/reference/api/render#跨宿主共享场景渲染器) · [包 README](/docs/reference/renderer-scene) |
| `@quajs/renderer-cocos` | `.`、`./qui`、`./plugins/*`（21 项） | Cocos Creator 渲染适配层 | [渲染 API](/docs/reference/api/render#跨宿主共享场景渲染器) · [包 README](/docs/reference/renderer-cocos) |
| `@quajs/renderer-godot` | `.`、`./qui`、`./plugins/*`（21 项） | Godot 4 渲染适配层 | [渲染 API](/docs/reference/api/render#跨宿主共享场景渲染器) · [包 README](/docs/reference/renderer-godot) |
| `@quajs/renderer-unity` | `.`、`./qui`、`./plugins/*`（21 项） | Unity 6.3 LTS 渲染适配层 | [渲染 API](/docs/reference/api/render#跨宿主共享场景渲染器) · [包 README](/docs/reference/renderer-unity) |

### 官方功能插件与角色（`packages/plugins/*` 与 `packages/game/*`）

| 包名 | 插件 ID / 类型 | 提供的 QuaScript 装饰器数量 | 详细文档 |
| --- | --- | --- | --- |
| `@quajs/character` | 角色运行时 | 12 个（`@ShowCharacter`、`@SetExpression`、`@CharacterEnter` 等） | [插件 API](/docs/reference/api/plugins#quajscharacter) · [包 README](/docs/reference/character) |
| `@quajs/plugin-achievement` | `achievement` | 2 个（`@UnlockAchievement`、`@OpenAchievementBoard`） | [插件 API](/docs/reference/api/plugins#quajsplugin-achievement) · [功能文档](/docs/plugins/achievement) |
| `@quajs/plugin-animation` | `animation` | 4 个（`@DefineAnimation`、`@AnimationTimeline`、`@Key`、`@PlayAnimation`） | [插件 API](/docs/reference/api/plugins#quajsplugin-animation) · [功能文档](/docs/plugins/animation) |
| `@quajs/plugin-asset-loading` | `asset-loading` | 无（通过 `defineBootstrap` / 实例方法驱动） | [插件 API](/docs/reference/api/plugins#quajsplugin-asset-loading) · [功能文档](/docs/plugins/asset-loading) |
| `@quajs/plugin-audio` | `audio` | 23 个（`@AudioChapter`、`@PlayVoice`、`@SetAudioRoom`、`@SetAudioEffect` 等） | [插件 API](/docs/reference/api/plugins#quajsplugin-audio) · [功能文档](/docs/plugins/audio) |
| `@quajs/plugin-background` | `background` | 11 个（`@SetBackground`、`@VideoBackground`、`@ShowCgOverlay` 等） | [插件 API](/docs/reference/api/plugins#quajsplugin-background) · [功能文档](/docs/plugins/background) |
| `@quajs/plugin-backlog` | `backlog` | 2 个（`@Backlog`、`@NoBacklog`） | [插件 API](/docs/reference/api/plugins#quajsplugin-backlog) · [功能文档](/docs/plugins/backlog) |
| `@quajs/plugin-embedded` | `@quajs/plugin-embedded` | 无（面向宿主嵌入会话协议） | [插件 API](/docs/reference/api/plugins#quajsplugin-embedded) · [包 README](/docs/reference/embedded) |
| `@quajs/plugin-fonts` | `fonts` | 无（运行时字体面注册） | [插件 API](/docs/reference/api/plugins#quajsplugin-fonts) · [功能文档](/docs/plugins/fonts) |
| `@quajs/plugin-gallery` | `gallery` | 2 个（`@UnlockGallery`、`@OpenGalleryScene`） | [插件 API](/docs/reference/api/plugins#quajsplugin-gallery) · [功能文档](/docs/plugins/gallery) |
| `@quajs/plugin-inventory` | `inventory` | 3 个（`@GrantInventoryItem`、`@ConsumeInventoryItem`、`@SetInventoryItemQuantity`） | [插件 API](/docs/reference/api/plugins#quajsplugin-inventory) · [功能文档](/docs/plugins/inventory) |
| `@quajs/plugin-live2d` | `live2d` | 11 个（`@ShowLive2D`、`@BindCharacterLive2D`、`@PlayLive2DMotion` 等） | [插件 API](/docs/reference/api/plugins#quajsplugin-live2d) · [功能文档](/docs/plugins/live2d) |
| `@quajs/plugin-settings` | `settings` | 无（基于 Schema 的设置作用域注册） | [插件 API](/docs/reference/api/plugins#quajsplugin-settings) · [功能文档](/docs/plugins/settings) |
| `@quajs/plugin-spine` | `spine` | 11 个（`@ShowSpine`、`@BindCharacterSpine`、`@PlaySpineAnimation` 等） | [插件 API](/docs/reference/api/plugins#quajsplugin-spine) · [功能文档](/docs/plugins/spine) |
| `@quajs/plugin-sprite` | `sprite`（构建与契约包） | 无（PSD/九宫格皮肤清单与 Vite/Quack 插件） | [插件 API](/docs/reference/api/plugins#quajsplugin-sprite) · [功能文档](/docs/plugins/sprite) |
| `@quajs/plugin-story-graph` | `storyGraph` | 12 个（`@Chapter`、`@Scene`、`@Node`、`@ChapterSelect` 等） | [插件 API](/docs/reference/api/plugins#quajsplugin-story-graph) · [包 README](/docs/reference/story-graph) |
| `@quajs/plugin-ui-surface` | `ui-surface` | 3 个（`@OpenUiSurface`、`@UpdateUiSurface`、`@CloseUiSurface`） | [插件 API](/docs/reference/api/plugins#quajsplugin-ui-surface) · [功能文档](/docs/plugins/ui-surface) |

### 平台适配、Native 与构建工具（`packages/platform/*`、`packages/native/*`、`packages/build/*`、`packages/utils/*`）

- **资源、存储与安全适配器**：`@quajs/assets-web`、`@quajs/assets-node`、`@quajs/assets-memory`、`@quajs/assets-cocos`、`@quajs/assets-native`；`@quajs/store-web`、`@quajs/store-node`、`@quajs/store-cocos`、`@quajs/store-native`；`@quajs/security-web`、`@quajs/security-cocos` → 见[平台适配器与 Native API](/docs/reference/api/platforms-native)。
- **多端宿主与 Native 栈**：`@quajs/scene-host`、`@quajs/scene-runtime`、`@quajs/cocos-host`、`@quajs/godot-host`、`@quajs/unity-host`、`@quajs/native-contracts`、`@quajs/engine-native`、`@quajs/vite-plugin-native-ui`、Native C ABI 1（`qua_native.h`） → 见[平台适配器与 Native API](/docs/reference/api/platforms-native)。
- **编译、打包与生成服务**：`@quajs/script-compiler`、`@quajs/quack`、`@quajs/audio-effects`（[包 README](/docs/reference/audio-effects)）、`@quajs/generative`、`@quajs/vite-plugin`、`@quajs/project-inspector`、`@quajs/language-server`、`create-qua-game`、`@quajs/utils`、`@quajs/logger` → 见[编译、打包与工具链 API](/docs/reference/api/tooling)。
