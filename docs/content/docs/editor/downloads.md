---
title: "获取 QuaEngine Editor"
description: "下载稳定版或测试版 QuaEngine Editor 桌面端安装包，或从源码构建启动，了解自动更新与校验机制。"
order: 2
---

QuaEngine Editor 与引擎 npm 包采用独立发版节奏。上方下载面板会自动查询 [GitHub Releases](https://github.com/QuaDevTeam/QuaEngine/releases) 上的 `editor-stable-latest`（稳定版）与 `editor-beta-latest`（测试版）频道并展示各平台直链与校验信息；若当前频道尚无公开 Editor Release，可先按下方步骤从源码启动。

<span id="source-setup"></span>

## 当前从源码启动

准备好 Node.js ≥22.22.2（支持 `^22.22.2 || ^24.15.0 || >=26.0.0`，CI 使用 22.x）和 pnpm 12.30.1。在 macOS 上从源码构建编辑器还需安装 Xcode Command Line Tools 与对应版本的 Node-API 头文件；启动编辑器与 Web 预览无需 Rust，而运行 Native 游戏预览或 Native 打包则另需 Rust/Cargo、Python 3、CMake 以及预先构建的 Hermes SDK（`python3 packages/native/sdk/prepare-hermes-aot.py .local/hermes-aot`）。克隆仓库（含子模块）后在根目录执行：

```bash
git clone --recurse-submodules https://github.com/QuaDevTeam/QuaEngine.git
cd QuaEngine
pnpm install --frozen-lockfile
pnpm --dir packages/quaui install --frozen-lockfile
pnpm --dir packages/quaaudio install --frozen-lockfile
pnpm --dir packages/qualix install --frozen-lockfile
pnpm dev:editor
```

如果本地克隆时漏掉了子模块，可先补跑 `git submodule update --init --recursive`（更多起步说明见[快速开始](/docs/getting-started)）。`pnpm dev:editor` 会先构建编辑器、Native 预览嵌入层、项目模板与 SDK；打开后在「文件 → 新建项目」里就能直接使用内置的 SDK 压缩包创建项目。更多内部机制见[工作区开发参考](/docs/editor/workbench)。

## 发布频道与自动更新

编辑器在启动时以及每隔 6 小时会自动检查一次更新，也可以随时在「帮助 → 检查编辑器更新…」里手动触发。新版下载并校验完哈希后，点击状态栏的更新按钮即可保存未保存文档并重启安装。内置模板和 runtime 会在兼容范围内随更新同步，供新建项目使用，已有项目则会继续沿用锁定的依赖版本。

所有网络请求都会优先遵循系统的代理配置、PAC 自动代理脚本和绕过规则。更新过程中会保留原来的用户数据目录和旧版备份；如果新版未能在启动自检时限内完成启动，更新器会自动回滚到旧版并提示失败原因。

发布工作流配置了 `editor-stable-latest`（稳定版）与 `editor-beta-latest`（测试版）两个频道。测试频道使用独立的应用数据和更新缓存，不会干扰稳定版配置。工作流已配置并不代表安装包已上线，具体以 GitHub Releases 页面的实际产物为准。

| 平台 | 规划的安装包命名格式 |
| --- | --- |
| macOS Apple Silicon | `QuaEngine-Editor-<channel>-macos-arm64.tar.gz` |
| Windows x64 | `QuaEngine-Editor-<channel>-windows-x64.tar.gz` |
| Linux x64 | `QuaEngine-Editor-<channel>-linux-x64.tar.gz` |

## 拿到安装包后的安装方式

下载 `.tar.gz` 并解压后：macOS 将 `.app` 拖入「应用程序」目录打开；Windows 直接运行解压目录中的 `.exe`；Linux 运行目录内的 `quaengine-editor`（测试版为 `quaengine-editor-beta`）。如果想启用自动更新，请确保应用所在目录具备写入权限。

正式下载前请先在 Release 页面核对版本号、文件哈希、代码签名与平台说明。在配置好的 CI 流程里，macOS 发布要求完成 Developer ID 签名与 Apple 公证；Windows 目前尚未配置代码签名，Windows/Linux 平台的自动化测试也暂未启用。

编辑器安装包会随附 MPL-2.0 覆盖源码的获取说明，二次分发时请保留包内的 `LICENSE` 与 `NOTICE` 文件。打包自己的游戏项目见[生产打包与产物检查](/docs/editor/builds)。
