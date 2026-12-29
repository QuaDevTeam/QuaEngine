---
title: "QuaEngine 编辑器"
seoTitle: "QuaEngine Editor 使用手册"
description: "从创建项目到编写、调试与打包，按工作流程使用独立的 QuaEngine 创作工作区。"
collapsed: true
order: 4
---

QuaEngine Editor 是基于 Electron 的独立创作工作区。你可以在 Monaco 编辑器里编写 QuaScript 和 TypeScript，配合语句属性、角色浏览器、动画编辑器和配音导演台编排演出与音频，并直接在旁侧运行项目的 Web 或 Native 开发预览。

本节提供中英文双语文档，可在页面右上角切换。Editor 应用本身的界面目前仍以中文为主，切换文档语言不会改变软件界面语言。

## 从创建项目开始

准备好 Node.js ≥22.22.2（`^22.22.2 || ^24.15.0 || >=26.0.0`，CI 使用 22.x）与 pnpm 12.30.1 后，在已初始化子模块的仓库根目录执行：

```bash
pnpm install --frozen-lockfile
pnpm --dir packages/quaui install --frozen-lockfile
pnpm --dir packages/quaaudio install --frozen-lockfile
pnpm --dir packages/qualix install --frozen-lockfile
pnpm dev:editor
```

如果还没克隆仓库（需加 `--recurse-submodules`），或者想了解正式安装包发布情况，可以先看[获取编辑器](/docs/editor/downloads)。macOS 源码构建编辑器本身需要 Xcode Command Line Tools 和对应 Electron 版本的 Node-API 头文件；如果要运行 Native 游戏预览或打包 Native 目标，还需安装 Rust/Cargo、Python 3 与 CMake，并预先执行 `python3 packages/native/sdk/prepare-hermes-aot.py .local/hermes-aot` 构建 Hermes SDK（仓库外独立项目需设置 `QUA_HERMES_AOT_SDK_DIR`）。

## 一次完整的创作流程

1. 参考[项目、文件与资源](/docs/editor/projects)新建或打开游戏项目，检查配置和依赖状态。
2. 在 Monaco 中编写剧本正文，打开[语句属性](/docs/editor/authoring)调整对白、角色、音效、空间房间和演出指令。
3. 使用[角色浏览器](/docs/editor/character)、[动画编辑器](/docs/editor/animation)和[配音导演台](/docs/editor/authoring#台词改动后更新配音)处理角色差分、关键帧、台词重录、录音音效与空间声场，生成源码与配置草稿后正常保存。
4. 按[预览、定位与调试](/docs/editor/preview)启动 Web 或 Native 预览，定位到光标所在行，实际点一遍受影响的选项分支。
5. 保存文件并处理好磁盘冲突后，按[生产打包与产物检查](/docs/editor/builds)导出产物，并在对应目标平台上单独做一次实测。

## 按任务查阅

| 你想做什么 | 推荐入口 |
| --- | --- |
| 新建游戏、插件或管理资源文件 | [项目、文件与资源](/docs/editor/projects) |
| 调整布局、主题、集成终端与 Git | [工作区、设置与工具](/docs/editor/workspace) |
| 编辑对白、装饰器、配音与音频效果 | [QuaScript 创作与源码草稿](/docs/editor/authoring) |
| 检查元素树、存储、资源和性能 | [预览、定位与调试](/docs/editor/preview) |
| 使用 AI 规划、改写与审核稿件 | [Novel Writer 写作助手](/docs/editor/novel-writer) |
| 安装、启停或发布编辑器插件 | [安装与发布插件](/docs/editor/marketplace) |
| 打包 Web 或本机桌面端 Native 产物 | [生产打包与产物检查](/docs/editor/builds) |
| 排查启动、保存与预览报错 | [Editor 常见问题](/docs/editor/troubleshooting) |
| 接入预览协议或开发编辑器扩展 | [工作区开发参考](/docs/editor/workbench) · [Registry 服务参考](/docs/editor/registry) |

## 当前功能边界

编辑器内嵌预览面向 Web 与 Native 两种目标，其中 Native 图层内嵌目前仅支持 macOS（Windows 和 Linux 暂不支持，也不会回退到截图传输）。Cocos、Godot 与 Unity 需要通过项目工具链单独生成各自的工作区或嵌入包，并不在这个内嵌预览菜单里。

游戏状态依然归 engine 和 store 所有。编辑器里的可视化表单与 AI 回写生成的都是源码草稿，预览调试工具也是通过项目接入的开发协议向引擎发送意图。另外，预览时的临时会话数据、磁盘上的源码文件和正式游戏的玩家存档分属不同层级，具体说明见[存储与资源](/docs/editor/preview#存储与资源)。
