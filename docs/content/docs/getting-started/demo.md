---
title: "运行示例故事"
description: "在仓库中运行《明天，请再一次呼唤我》，并区分内容演示与平台验证范围。"
order: 4
---

## 运行 Web 版本

```bash
git clone --recurse-submodules https://github.com/QuaDevTeam/QuaEngine.git
cd QuaEngine
pnpm install
pnpm --dir packages/quaui install --frozen-lockfile
pnpm exec turbo run build --filter=demo^...
pnpm --filter demo dev
```

《明天，请再一次呼唤我》讲述声音档案员神代凛、录音员 Mara 与一段提前到来的广播。Demo 在 Web、Cocos、Godot、Unity 与 Native 之间共用同一套叙事逻辑、存档、设置和回看基础。启动时设置 `VITE_QUA_OPENING=1` 可开启可选的开场影片与循环动态标题画面。

主菜单包含继续阅读、从头开始、读档、章节和设置。已读章节可回到章首重读，未读章节默认隐藏内容。需要查看分支结构和引擎接线时，可直接查阅 `demo/src/game/`。

## 使用独立编辑器

```bash
pnpm dev:editor
```

打开仓库中的 `demo` 目录。启动预览后，可以对照脚本阅读故事、从源码位置跳到对应步骤，也可以选择「预演启动流程」测试从加载界面、开场影片到标题画面的启动顺序。编辑器与预览细节见[预览、定位与调试](/docs/editor/preview)和[工作区开发参考](/docs/editor/workbench)。

## 原生与其他引擎入口

```bash
pnpm dev:native
```

运行前需要安装 Rust 与当前操作系统的构建工具链。原生运行时使用 Hermes，需要先构建一次 SDK，命令和各操作系统的依赖见[Native 平台](/docs/platforms/native)。

其他引擎目标各自通过独立构建入口生成：

- Godot 使用独立的 GDExtension 宿主。在 macOS 上先[构建 Hermes SDK](/docs/platforms/godot#选择-javascript-引擎)，然后执行 `pnpm --dir demo build:godot` 后运行 `pnpm --dir demo run:godot`，详见[Godot 指南](/docs/platforms/godot)。
- Cocos Creator 工作区构建见[Cocos 指南](/docs/platforms/cocos)。
- Unity 6.3 LTS 初始工程与 UPM 包可通过 `pnpm --dir demo build:unity` 生成，详见[Unity 指南](/docs/platforms/unity)。

## 验证范围与素材权利

Demo 主要用于演示引擎的内容组织方式与各端运行链路，故事文本和演出仍在继续完善。同时要注意，Web 流程跑通、原生 GPU 读回、真实操作系统窗口展示以及逐帧跨平台对比验证的是不同层面的问题，通过其中一项并不代表其余各项也已通过验证。

你可以按照 [Demo 专有许可](https://github.com/QuaDevTeam/QuaEngine/blob/main/demo/LICENSE)在本地构建和运行本作，用于评估或演示 QuaEngine。许可覆盖游戏专用源码、故事与角色、视听素材、应用图标、制作资料，以及导出包内的这些内容。复用、改编、公开托管、分发和模型训练等用途需要另行授权。详见[开源许可与品牌](/docs/project/license)。
