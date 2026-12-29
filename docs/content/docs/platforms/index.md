---
title: "选择你的舞台"
description: "比较 Web、Cocos、Godot、Unity 与 Native 的运行时、构建入口和平台验证边界。"
collapsed: true
order: 5
---

## 平台比较

| 平台 | 实现方式 | 推荐起点 | 当前边界与注意 |
| --- | --- | --- | --- |
| Web | DOM / WebAudio + Vue、React、Svelte 薄适配器 | 默认 Vue 脚手架 | 需遵循浏览器安全策略与自动播放限制 |
| Cocos | Cocos renderer + Creator Host + 共享 QuaUI（QUI/TSX） | 从 Demo 生成独立 Creator 工作区 | 基于本机 Creator 3.8.8 的 Web 与 macOS 构建；通用 Host 可选能力自动回退 |
| Godot | Godot 4.7 API + Rust GDExtension / Hermes（可选 QuickJS）+ 共享场景投影 | 从 Demo 生成独立 Godot 项目 | 首批已完成 macOS 验证；仅支持静态 QPK；Windows 与 Linux 需自行实测 |
| Unity（初始适配） | Unity 6.3 LTS + Rust / Hermes（可选 QuickJS）+ 共享场景投影 | 生成工程或接入 UPM 包 | 仍待真实 Unity Editor、Player 与 IL2CPP 运行验收 |
| Native | Rust + Hermes + wgpu + QuaUI | 仓库 Demo 或 Native 工具链 | 已支持 macOS 与移动目标构建；Windows/Linux 与移动真机仍需实机验收 |

默认脚手架目前内置 Vue 起始模板；仓库已同时提供 React 与 Svelte 渲染器适配包，对应的内置模板将在后续补充。

准确的宿主版本、最低加载要求与当前已验证范围见 [宿主版本与兼容性](/docs/platforms/compatibility)。Unity 的 6.3 LTS 适配与 UPM 嵌入包详情见 [Unity 适配与嵌入](/docs/platforms/unity)。如果要把 QuaEngine 嵌入到现有应用里，请先看 [嵌入已有应用](/docs/guides/embedding)。

## 平台之间共享什么

QuaScript 剧本、场景流程、故事状态、资源身份、存档依赖和功能插件都可以跨平台复用。Cocos、Godot 和 Unity 还共同使用 `@quajs/renderer-scene` 与 `@quajs/scene-host`，把由独立子模块 [QuaUI](https://ui.quaengine.com/)（`packages/quaui`，QUI/TSX 与 QSS）编写的同一套界面投影到各自宿主。DOM、对象 URL、WebAudio 解锁、Cocos/Godot 节点、Unity uGUI 组件和 wgpu 纹理则属于各平台自己的实现细节，不会混进引擎核心。

Native、Godot 和 Unity 默认都以 Hermes 字节码执行脚本（Godot 与 Unity 也可用 `build.jsEngine: 'quickjs'` 切换为直接运行源码），因此同一款游戏在这些目标上的行为保持一致。Web 和 Cocos 使用所在平台的 JavaScript 引擎。运行期能否加载动态 Runtime QPK 取决于目标宿主的能力边界——例如 Godot、Unity 和生成的 Creator 工作区目前仅支持构建期静态 QPK，拒绝动态包和可执行模块。

## 一个产物只保留一套目标核心

项目打包会从当前选定的平台 resolver 出发。项目依赖图、渲染器子入口和最终产出的 `target-bundle-manifest.json` 都必须排除其他平台的核心模块。Web、Cocos、Godot、Unity、Native 这五个目标家族彼此互斥，不能先把所有启动壳都打进去再指望打包器自动裁剪。

你可以继续按平台查看：[Web](/docs/platforms/web)、[Cocos](/docs/platforms/cocos)、[Godot](/docs/platforms/godot)、[Unity](/docs/platforms/unity) 或 [Native](/docs/platforms/native)。

如果想具体对比 Cocos 平台下音频、视频和数值动画的真实支持情况，可以查阅 [Cocos 媒体一致性](/docs/platforms/cocos-media)（该报告对比的是生产 Web、Creator Web 与 Cocos macOS 三端）。
