---
title: "快速开始"
description: "使用 create-qua-game 或独立编辑器创建 Vue + QuaScript 视觉小说项目，运行第一段对白并验证构建。"
order: 1
---

## 环境准备

准备 Node.js **`^22.22.2 || ^24.15.0 || >=26.0.0`**（推荐 22.x LTS）与 pnpm **12.30.1**。Web 游戏项目的日常创建与运行只需这两项：

```bash
node --version
pnpm --version
```

如果你还需要从源码构建桌面编辑器或运行原生目标，再按需准备：

- **macOS 源码构建编辑器**：Xcode Command Line Tools 与对应 Electron 版本的 Node-API 头文件（缺少头文件时，构建报错会直接给出安装命令）。
- **Native、Godot 或 Unity 目标**：Rust / Cargo、Python 3、CMake 与 C++ 编译器，并构建一次 Hermes SDK（`python3 packages/native/sdk/prepare-hermes-aot.py .local/hermes-aot`）。更多细节见[工作区开发参考](/docs/editor/workbench)。

## 创建新项目

### 方式一：用命令行脚手架创建（最快）

使用 npm 上的 `create-qua-game@0.3.1` 创建 QuaEngine `0.3.0` 项目。指定脚手架版本可以避免 pnpm 在新版本发布初期选中旧版。

```bash
pnpm create qua-game@0.3.1 my-game
cd my-game
```

按提示选择默认的 `visual-novel-vue` 模板并完成依赖安装。完整参数见[项目脚手架参考](/docs/reference/create-qua-game)。

### 方式二：从源码启动独立编辑器创建

如果你想在可视化工作区中编写剧本和预览（或使用便携式本地 SDK），可以[下载编辑器安装包](/docs/editor/downloads)，或直接从源码启动编辑器：

```bash
git clone --recurse-submodules https://github.com/QuaDevTeam/QuaEngine.git
cd QuaEngine
pnpm install --frozen-lockfile
pnpm --dir packages/quaui install --frozen-lockfile
pnpm --dir packages/quaaudio install --frozen-lockfile
pnpm --dir packages/qualix install --frozen-lockfile
pnpm dev:editor
```

`packages/quaui`、`packages/quaaudio` 与 `packages/qualix` 是独立的 Git 子模块，首次克隆后安装各自依赖，即可确保编辑器、SDK 打包与多媒体编解码正常工作。`dev:editor` 会先构建编辑器依赖、模板和便携式 SDK，随后打开工作台。在菜单中点击「文件 → 新建项目」，选好目录与名称并选择 `visual-novel-vue` 模板；编辑器会把本地 SDK 归档复制到新项目的 `vendor/quajs` 目录，项目可自由移出源码仓库（安装第三方依赖时仍需连接 npm 源）。

## 运行新项目

在编辑器中打开项目即可直接启动 Web 预览；在终端中则可在项目目录下执行：

```bash
pnpm install
pnpm run project:validate
pnpm run project:doctor
pnpm dev
```

打开终端输出的浏览器地址，你会看到示例角色 Alice 的开场问候。点击画面（或按空格 / 回车）推进对白，并点选分支选项确认交互链路正常。

## 找到要修改的文件

| 文件                         | 作用                             |
| ---------------------------- | -------------------------------- |
| `src/game/scenes/opening.qs` | 第一段故事                       |
| `src/game/bootstrap.ts`      | 引擎、插件、初始场景和渲染器接线 |
| `qua.project.yaml`           | 游戏名称、标识、图标和发布目标   |
| `assets/`                    | 背景、立绘、音频等原始资源       |
| `src/game/styles.css`        | 项目自己的视觉样式               |
| `vite.config.ts`             | QuaScript、资源与 Web 构建集成   |

## 确认项目可以构建

```bash
pnpm typecheck
pnpm run assets:build
pnpm build
```

模板图标是 QuaEngine 品牌的开发占位图。发布自己的作品前，应替换成你有权使用的游戏素材，并检查 `qua.project.yaml` 中的图标路径。

接下来继续阅读[写下第一幕](/docs/getting-started/first-story)；如果想先体验仓库里现成的示例工程，看[运行示例故事](/docs/getting-started/demo)。
