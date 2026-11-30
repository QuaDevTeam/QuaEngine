---
title: "Native：Rust、JSC 与 wgpu"
description: "理解原生运行时、QuaUI 表面、音视频与着色器合成、移动端构建以及当前操作系统验证边界。"
order: 6
---

## 运行时结构

Native 宿主采用 Rust 编写，JavaScript 业务代码运行在 JavaScriptCore（JSC）中，画面则通过 wgpu 渲染。UI 层由独立的 **`packages/quaui`（QuaUI）** Git 子模块提供 TSX/QUI 与 QSS 的布局和绘制能力，引擎则负责管线、覆盖层注册、QPK 资源查找、原生绘制命令转译与剧情状态管理。

```bash
pnpm --dir packages/quaui install --frozen-lockfile
pnpm dev:native
pnpm native:e2e
```

上述仓库命令会自动开启 JavaScriptCore 特性。Native 目标原先使用的 QuickJS 路径已经彻底移除，升级宿主后请重新生成原生 JS、QPK 以及 `target-bundle-manifest.json`。[Godot 目标](/docs/platforms/godot) 与 [Unity 目标](/docs/platforms/unity)使用各自独立的 QuickJS 宿主，不在这条迁移路径上。

## 桌面与移动平台依赖

| 操作系统 / 目标 | JavaScriptCore 来源 | 额外准备与基线 |
| --- | --- | --- |
| macOS | 系统自带 JavaScriptCore framework | Rust、Xcode Command Line Tools（deployment target 11.0+） |
| Linux | JavaScriptCoreGTK（推荐 4.1） | 对应开发头文件包与系统链接器 |
| Windows x64 MSVC | 固定版本的 bun-webkit / otter-jsc-sys | MSVC 工具链与固定依赖下载 |
| iOS / iOS Simulator | 系统自带 JavaScriptCore framework | Xcode 与 iOS 15.4+ SDK；通过 Quack `ios` / `ios-simulator` 平台构建 |
| Android | 随包预构建 JavaScriptCore 库（`prepare-android-jsc.py`） | Android NDK、API 28+（Vulkan 1.1+）；通过 Quack `android` 平台构建 |

在 macOS 上以 Hardened Runtime 分发时，记得在签名 entitlements 里允许 JSC JIT。另外，`target-bundle-manifest.json` 中的 `nativeRuntime.jscVersion` 必须和实际签名宿主的 JSC 版本完全匹配。模块解析、执行预算与沙箱边界见 [JavaScriptCore 运行时](/docs/design/native-jsc-runtime)，完整的桌面与移动端构建细节见 [Native 架构与移动端指南](/docs/reference/native-stack)。

## UI、媒体、着色器与显示特性

- **QuaUI 与排版**：共享界面由 `packages/quaui`（`@quajs/quaui`）驱动，具体细节参考 [Native / Web 渲染一致性检查](/docs/reviews/native-web-render-parity)、[Native UI 创作评审](/docs/reviews/native-ui-authoring)、[Native 文字排版](/docs/design/native-text-layout) 以及 [Native UI 编辑扩展](/docs/reference/native-vscode)。QSS 只支持文档化的受控子集，不支持把任意 Web CSS 属性直接当作 QSS 使用。
- **视频背景与着色器合成**：Native 渲染器已支持 MP4 背景视频播放、完整画面交叉淡化、着色器图层合成，以及通过 `@quajs/plugin-animation` 时间轴驱动的作用域着色器。
- **按需加载验证包**：支持在 `targets.native.build.startupAssets` 中区分首屏必备资源与后续按需加载的已签名原生资源包，缩短冷启动时间。
- **显示、存储与输入**：支持 sRGB/ICC 与 HDR/EDR swapchain、最高 240 Hz 的 Follow Display 刷新节奏、手柄导航、应用私有目录持久化存档（`resolveNativeProductStorage`）以及移动端 wgpu Surface 重建恢复。

## 当前验证边界

- **2026-09-21 迁移验证**：涵盖 macOS 运行时、原生应用启动、动态 QPK 加载、Demo E2E 流程以及 Windows 交叉编译检查，详见 [迁移验证报告](/docs/reviews/native-jsc-migration-2026-09-21)。
- **2026-11-21 移动端就绪度评估**：覆盖模糊管线、图集预算与移动端性能热点优化，详见 [Native 移动端性能评估](/docs/reviews/native-renderer-mobile-performance-2026-11-21)。
- **尚未覆盖项**：上述记录不包含 Windows 实际链接与 JIT、Linux 实机运行，以及 iOS / Android 真机长时间游玩与发布包验收；GPU 离屏读回、编译通过与真实操作系统窗口呈现属于不同的验证层级，发布前仍需在目标设备实测。

## 导出给父应用作为原生库

`quack project build --target native --embedded --all` 可以导出 C ABI 1 的动态库与静态库，并附带独立的 Cocoa 父窗口示例。父应用负责管理 Metal 视图、主事件循环与界面导航，独立的 JSC VM 接收 `open` 和 `cancel` 指令并返回业务结果，`close` / `closed` 则表示资源回收完毕。配置方式、文件锁、哈希锁定、签名及输入边界见 [Native 父应用集成](/docs/guides/exported-module#native-父应用) 与 [Native C ABI 1 SDK](/docs/reference/native-sdk)。该嵌入库入口目前仅支持构建 macOS 本机架构（Editor 自带的私有 compositor 预览不走这里），暂不提供 Windows、Linux、移动端嵌入式 SDK 或 IME 输入法支持。
