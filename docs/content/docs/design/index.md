---
title: "架构与设计"
description: "QuaEngine 系统分层架构图、生态组件关系，以及动态内容、渲染边界、目标隔离与工具链的技术设计文档。"
collapsed: true
order: 8
---

## 系统架构总览

QuaEngine 将 **逻辑与权威状态**、**事件管线**、**共享生态组件** 以及 **目标渲染宿主** 严格解耦。创作工具与编译器把剧本与资源编译为平台中立产物，核心引擎推进剧情并将只读投影发布到唯一管线，五套互斥的目标核心家族分别在各自宿主中完成画面、音频与交互投影。

<figure class="qua-diagram">
  <img class="qua-diagram-light" src="/diagrams/architecture-zh-light.svg" alt="QuaEngine 系统架构图（浅色主题）：从创作工具链、逻辑与状态层、Pipeline 事件管线、QuaUI/QuaAudio/QuaLix 共享生态层，到 Web、Cocos、Godot、Unity、Native 五套互斥目标核心家族的分层关系。" width="1080" height="768" />
  <img class="qua-diagram-dark" src="/diagrams/architecture-zh-dark.svg" alt="QuaEngine 系统架构图（深色主题）：从创作工具链、逻辑与状态层、Pipeline 事件管线、QuaUI/QuaAudio/QuaLix 共享生态层，到 Web、Cocos、Godot、Unity、Native 五套互斥目标核心家族的分层关系。" width="1080" height="768" />
  <figcaption>QuaEngine 当前分层架构：逻辑层持有全部权威状态，渲染层通过 @quajs/pipeline 投影，生态子模块跨五大目标复用。</figcaption>
</figure>

### 核心分层说明

1. **创作与工具链**：作者使用 QuaScript（`.qs`）与 TypeScript 编写故事与演出，通过 **QuaEngine Editor**（Electron + Lit/SCSS、Monaco、角色/动画面板、Live2D/Spine 预览与 Novel Writer）进行可视化创作，由 **Quack**、**Vite Plugin** 和 **`create-qua-game`** 完成构建、校验与打包。
2. **逻辑与状态层（平台中立）**：`@quajs/engine`（含 `SceneManager` 与 `RuntimeContentManager`）和 `@quajs/store` 持有全部剧情进度、选项、存档、检查点、音频意图与视图投影。背景、音频、动画、立绘、Live2D、Spine、回看、图库、成就、故事图和嵌入会话均以独立插件组合接入，不污染引擎核心。
3. **资源与内容交付**：`@quajs/assets`（QuaAssets）以字节优先方式读取静态 QPK 与动态 Runtime QPK。运行期动态增量内容必须通过 Quack 构建为 QPK 包交付，并在生产环境中经哈希与签名信任策略校验后激活。
4. **唯一事件管线**：`@quajs/pipeline` 与 `@quajs/render-core` 是逻辑层与渲染层之间唯一的通信通道。引擎沿管线向下发布基于固定比例逻辑舞台（横屏 `1920 × 1080`、竖屏 `1080 × 2340`）的只读视图投影，渲染器向上回传玩家与宿主意图。
5. **共享生态子模块与场景层**：
   - **[QuaUI](https://ui.quaengine.com/)**（`packages/quaui`，`@quajs/quaui` / Rust）：跨平台 TSX/QUI 与 QSS 布局和绘制系统，统一覆盖 DOM、场景图与 wgpu。
   - **[QuaAudio](https://github.com/QuaDevTeam/QuaAudio)**（`packages/quaaudio`，`@quajs/quaaudio` / Rust）：无专利负担的频谱无损与空间 VBR 音频编解码器及 `.qaa` / `.qaab` 固实音库，直接集成进 Quack 打包流程。
   - **[QuaLix](https://qualix.quaengine.com/)**（`packages/qualix`，`@quajs/qualix` / Rust & WASM）：支持无损 RGBA、感知 VBR、严格 CBR 与 10-bit HDR 的 `.qlx` 游戏视频编解码器与多引擎运行时。
   - **共享场景层**（`@quajs/renderer-scene`、`@quajs/scene-host`、`@quajs/scene-runtime`）：为 Cocos、Godot 与 Unity 复用统一场景投影、资源租约与脚本宿主契约。
6. **五套互斥目标核心家族**：**Web**（Vue / React / Svelte）、**Cocos**（Creator 3.8.8）、**Godot**（4.7.x GDExtension + QuickJS）、**Unity**（6.3 LTS UPM + QuickJS）与 **Native**（Rust + JavaScriptCore + wgpu，覆盖桌面端、iOS/Android 与 C ABI 1）。每次构建仅激活一套目标核心，所有启动壳与工程生成器只消费产物中的 `target-bundle-manifest.json`。

## 运行期与资产

- [动态 Runtime QPK](/docs/design/dynamic-runtime-qpk)
- [Web 资源加载流程](/docs/design/web-asset-loading)
- [JavaScriptCore 运行时](/docs/design/native-jsc-runtime)
- [原生 AOT 编译与运行时](/docs/design/native-aot-runtime)

## 画面与坐标

- [逻辑舞台与屏幕适配](/docs/design/mobile-rendering-adaptation)
- [背景合成与动画](/docs/design/background-composition-animation)
- [背景转场](/docs/design/background-transitions)
- [Native 文字排版](/docs/design/native-text-layout)
- [Cocos 集成审查](/docs/design/cocos-integration-audit)

## 编辑器扩展

- [编辑器插件契约](/docs/design/editor-plugins)

下方的专题文档保留了原始技术设计方案。阅读时请结合文档日期、当前源码与[项目当前进展](/docs/project/status)核对实际落地范围。
