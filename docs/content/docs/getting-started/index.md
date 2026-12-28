---
title: "快速开始"
description: "从源码启动编辑器，用自带 SDK 创建 Vue + QuaScript 项目，运行第一段对白并验证构建。"
order: 1
---

## 环境准备

准备 Node.js **22.x（≥22.22.2）** 与 pnpm **12.30.1**。如果要在 macOS 上从源码构建编辑器，还需要安装 Xcode Command Line Tools 以及 Node-API 头文件来编译编辑器嵌入层（缺少头文件时，构建报错会直接给出对应 Electron 版本的安装命令）。如果要运行 Native 或 Godot 游戏目标，另需安装 Rust 和 Cargo。更多环境与构建细节见[工作区开发参考](/docs/editor/workbench)。

```bash
node --version
pnpm --version
```

## 从源码启动编辑器

在终端运行 `pnpm create qua-game my-game` 即可创建项目。CLI 和 SDK 依赖均已发布到公共 npm，用法见[项目脚手架参考](/docs/reference/create-qua-game)。源码构建的编辑器内置项目模板和便携式 SDK，也可以在工作台中创建项目。

```bash
git clone --recurse-submodules https://github.com/QuaDevTeam/QuaEngine.git
cd QuaEngine
pnpm install --frozen-lockfile
pnpm --dir packages/quaui install --frozen-lockfile
pnpm --dir packages/quaaudio install --frozen-lockfile
pnpm --dir packages/qualix install --frozen-lockfile
pnpm dev:editor
```

`packages/quaui`、`packages/quaaudio` 与 `packages/qualix` 是独立的 Git 子模块，首次克隆后安装各自的依赖，即可确保编辑器、SDK 打包、多媒体编解码与各目标构建正常工作。`dev:editor` 会先构建编辑器依赖、模板和 SDK，随后打开工作区。在菜单里点击「文件 → 新建项目」，选好父目录和项目名称，再选择 Vue / QuaScript 游戏模板。

默认模板为 `visual-novel-vue`，已经配好引擎、Vue 渲染器、QuaScript 编译、开发期资源加载和构建脚本。编辑器会把 SDK 压缩包复制到新项目的 `vendor/quajs` 目录并作为本地依赖引用，所以新项目可以自由移出源码仓库；安装第三方依赖时仍需要连接 npm 源。

## 运行新项目

在编辑器里打开刚创建的项目并启动 Web 预览，按界面提示完成依赖安装即可。也可以在新项目目录下手动执行：

```bash
pnpm install
pnpm run project:validate
pnpm run project:doctor
pnpm dev
```

浏览器地址以终端输出为准。首次预览会进入示例对白；点击或使用输入插件的推进操作，确认故事能正常继续。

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
