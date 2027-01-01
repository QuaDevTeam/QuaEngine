<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/quaengine-readme-zh-dark.png" />
    <img src="assets/brand/quaengine-readme-zh-light.png" alt="QuaEngine 视觉小说引擎。樱色黄昏，系着发带的女孩抱着剧本站在海边站台上。" width="960" />
  </picture>
</h1>

<p align="center">
  <strong>TypeScript 视觉小说引擎、独立 Electron 创作工作区与跨引擎多媒体生态。</strong><br />
  QuaScript 剧本 · 插件化演出 · Web / Cocos / Godot / Unity / Native
</p>

<p align="center"><a href="README.md">English</a> · <strong>简体中文</strong></p>

<p align="center">
  <a href="#当前进展"><img src="https://img.shields.io/badge/version-0.4.0-b45172?style=flat&amp;labelColor=40363c" alt="版本 0.4.0" /></a>
  <a href="https://github.com/QuaDevTeam/QuaEngine/actions/workflows/ci.yml"><img src="https://github.com/QuaDevTeam/QuaEngine/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://quaengine.com/docs/"><img src="https://img.shields.io/badge/文档-quaengine.com-7d9ec0?style=flat&amp;labelColor=40363c" alt="在线文档" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/engine-Apache--2.0-92b8a3?style=flat&amp;labelColor=40363c" alt="引擎许可：Apache 2.0" /></a>
  <a href="packages/editor/LICENSE"><img src="https://img.shields.io/badge/editor-MPL--2.0-b6a2ce?style=flat&amp;labelColor=40363c" alt="编辑器许可：MPL 2.0" /></a>
</p>

<p align="center">
  <a href="#快速开始">快速开始</a> &nbsp;·&nbsp;
  <a href="#生态体系">生态体系</a> &nbsp;·&nbsp;
  <a href="#渲染目标">渲染目标</a> &nbsp;·&nbsp;
  <a href="https://quaengine.com/docs/">在线文档</a> &nbsp;·&nbsp;
  <a href="#当前进展">当前进展</a> &nbsp;·&nbsp;
  <a href="#参与共建">参与共建</a>
</p>

QuaEngine 将 **引擎持有的叙事状态** 与 **无状态的多目标渲染层** 清晰解耦。用 **QuaScript** 和 **TypeScript** 编写故事，用插件组合功能，把同一份作品输出到 **Web、Cocos Creator、Godot、Unity 或 Native**，并配套独立 Electron 编辑器以及共享的 UI、音频与视频生态组件。

<table>
  <tr>
    <td width="25%" valign="top">
      <h3>写故事</h3>
      <p>QuaScript 对白、分支、内嵌 TypeScript 与插件装饰器。</p>
      <a href="https://quaengine.com/docs/authoring/quascript/">QuaScript 指南 →</a>
    </td>
    <td width="25%" valign="top">
      <h3>编排演出</h3>
      <p>统一逻辑舞台承载立绘、Live2D、Spine、音频、视频与着色器。</p>
      <a href="https://quaengine.com/docs/platforms/">平台支持 →</a>
    </td>
    <td width="25%" valign="top">
      <h3>创作工作区</h3>
      <p>独立编辑器内置 Monaco、角色/动画工具、Voice Studio、预览与 Novel Writer。</p>
      <a href="https://quaengine.com/docs/editor/">编辑器手册 →</a>
    </td>
    <td width="25%" valign="top">
      <h3>持续扩展</h3>
      <p>可组合插件、<code>--embedded</code> 嵌入模块与经签名校验的 Runtime QPK。</p>
      <a href="https://quaengine.com/docs/guides/runtime-packages/">Runtime QPK →</a>
    </td>
  </tr>
</table>

```qs
@SetBackground('bg/station-night.png', { transition: { type: 'fade', duration: 400 } })
@PlayBGM('bgm/night-grid.ogg', { loop: true, fadeInMs: 600 })
电台的灯，一排一排重新亮了起来。
```

<sub>功能包通过 <code>./script-compiler</code> 提供装饰器，编译器自动完成导入接线与异步剧情步骤。详见 <a href="https://quaengine.com/docs/authoring/quascript/">QuaScript 创作指南</a>。</sub>

## 生态体系

QuaEngine 围绕叙事核心配套了三个独立维护、跨引擎复用的生态子模块（通过 Git 子模块接入 Quack 与五大渲染目标）：

| 项目          | 包 / 运行时                                                           | 定位与能力                                                                         | 入口                                                                                            |
| ------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| **QuaEngine** | `@quajs/engine`、`@quajs/quack`、`create-qua-game`、Editor            | 平台中立视觉小说运行时、插件系统、打包器、脚手架与 Electron IDE                    | [文档手册](https://quaengine.com/docs/) · [API 参考](https://quaengine.com/docs/reference/api/) |
| **QuaUI**     | [`packages/quaui`](packages/quaui)（`@quajs/quaui` / Rust）           | 以 TSX/QUI 或 Rust + QSS 编写跨平台界面，统一投影到 DOM、场景图与 `wgpu`           | [官网](https://ui.quaengine.com/) · [仓库](https://github.com/QuaDevTeam/QuaUI)                 |
| **QuaAudio**  | [`packages/quaaudio`](packages/quaaudio)（`@quajs/quaaudio` / Rust）  | 无专利负担的频谱无损与空间 VBR 音频编解码器，支持 `.qaa`/`.qaab` 固实音库          | [仓库](https://github.com/QuaDevTeam/QuaAudio) · [说明](packages/quaaudio/README.zh-CN.md)      |
| **QuaLix**    | [`packages/qualix`](packages/qualix)（`@quajs/qualix` / Rust & WASM） | 支持无损 RGBA、感知 VBR、严格 CBR 与 10-bit HDR 的 `.qlx` 游戏视频编解码器与运行时 | [官网](https://qualix.quaengine.com/) · [仓库](https://github.com/QuaDevTeam/QuaLix)            |

## 渲染目标

每次构建仅激活五套互斥目标核心家族之一，由 `target-bundle-manifest.json` 统一驱动，杜绝跨平台核心泄漏：

| 目标       | 技术栈                                                | 输出形态与当前状态                                                                                                       | 指南                                                        |
| ---------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| **Web**    | `@quajs/renderer-web` + Vue / React / Svelte 薄适配器 | 共用 DOM 与 WebAudio 运行时、逻辑舞台适配、Hash CSP/SRI 与 Runtime QPK                                                   | [Web 指南](https://quaengine.com/docs/platforms/web/)       |
| **Cocos**  | `@quajs/renderer-cocos` + `@quajs/cocos-host`         | 独立 Creator 3.8.8 工作区、共享 QuaUI、QuaLix 解码，已验证 Web 与 macOS                                                  | [Cocos 指南](https://quaengine.com/docs/platforms/cocos/)   |
| **Godot**  | `@quajs/renderer-godot` + `@quajs/godot-host`         | Godot 4.7.x 独立工程与嵌入场景、Rust GDExtension + 默认 Hermes（可选 QuickJS）、共享 QuaUI 与 QuaLix；已完成 macOS 验证，静态 QPK | [Godot 指南](https://quaengine.com/docs/platforms/godot/)   |
| **Unity**  | `@quajs/renderer-unity` + `@quajs/unity-host`         | Unity 6.3 LTS（`6000.3.28f1`）独立工程与本地 UPM 嵌入包、C# uGUI + 默认 Hermes（可选 QuickJS）+ QuaLix；初始适配，待真实 Editor/Player 验收 | [Unity 指南](https://quaengine.com/docs/platforms/unity/)   |
| **Native** | Rust + Hermes + `wgpu` + QuaUI                        | 桌面端、iOS/Android 移动构建、HDR/240 Hz、着色器、Runtime QPK 与 macOS C ABI 1 嵌入库                                    | [Native 指南](https://quaengine.com/docs/platforms/native/) |

如需把视觉小说作为子模块嵌入已有游戏或应用，请参阅[嵌入已有应用](https://quaengine.com/docs/guides/embedding/)、[模块导出指南](https://quaengine.com/docs/guides/exported-module/)与[宿主版本兼容性](https://quaengine.com/docs/platforms/compatibility/)。

## 快速开始

### 方式一：使用项目脚手架（`create-qua-game`）

```bash
pnpm create qua-game@0.4.0 my-game
# 创建 QuaEngine 插件项目
pnpm create qua-game@0.4.0 my-plugin --template plugin
```

`create-qua-game` 和 QuaEngine SDK 已在公共 npm 发布。CLI 内置经过验证的 `visual-novel-vue` 和 `plugin` 模板。源码构建的编辑器也可以使用 `vendor/quajs` 中的便携式 SDK 创建项目。参见 [npm 包页面](https://www.npmjs.com/package/create-qua-game)和[脚手架参考](packages/build/create-qua-game/README.zh-CN.md)。

### 方式二：从源码启动编辑器或运行 Demo

需准备 **Node.js `^22.22.2 || ^24.15.0 || >=26.0.0`**（推荐 22.x LTS）与 **pnpm 12.30.1**。Native、Godot 与 Unity VM 目标另需 Python 3、CMake、C++ 编译器、Rust/Cargo，并执行一次 Hermes SDK 构建（`python3 packages/native/sdk/prepare-hermes-aot.py .local/hermes-aot`）；macOS 源码构建编辑器另需 Xcode CLT 与 Node-API 头文件。

```bash
git clone --recurse-submodules https://github.com/QuaDevTeam/QuaEngine.git
cd QuaEngine
pnpm install --frozen-lockfile
pnpm --dir packages/quaui install --frozen-lockfile
pnpm --dir packages/quaaudio install --frozen-lockfile
pnpm --dir packages/qualix install --frozen-lockfile

# 启动独立编辑器（通过「文件 → 新建项目」创建可运行工程）：
pnpm dev:editor

# 或构建 Demo 依赖并在浏览器中运行示例故事：
pnpm exec turbo run build --filter=demo^...
pnpm --filter demo dev

# 可选 —— 运行 Native、Godot、Unity 或 Quack VM 测试前，每台机器构建一次：
# python3 packages/native/sdk/prepare-hermes-aot.py .local/hermes-aot
```

完整的上手步骤、第一幕教程以及 Cocos / Godot / Unity / Native 示例构建命令，请参阅 **[快速开始](https://quaengine.com/docs/getting-started/)** 与 **[运行示例故事](https://quaengine.com/docs/getting-started/demo/)**。

## 文档与架构

完整教程、**系统分层架构图**、平台接入指南、设计文档以及可搜索的 API 与包参考均托管在双语 **svedocs** 文档站（支持中英文切换、Markdown 副本与 `llms.txt`）。

**[访问 quaengine.com](https://quaengine.com)** · **[阅读中文手册](https://quaengine.com/docs/)** · **[查看架构总览图](https://quaengine.com/docs/design/)** · **[API 参考](https://quaengine.com/docs/reference/api/)**

<a href="https://quaengine.com/docs/getting-started/first-story/">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/quaengine-docs-dark.png" />
    <img src="assets/brand/quaengine-docs-light.png" alt="QuaEngine 中文手册实际截图：中文导航、第一幕教程、带语法高亮的 QuaScript 与本页目录。" width="960" />
  </picture>
</a>

- **逻辑持有状态**：剧情进度、选项、音频意图与存档完全由 `@quajs/engine` 与 `@quajs/store` 管理，渲染器只做无状态投影。
- **唯一事件管线**：全部视图投影与玩家意图经由 `@quajs/pipeline` 在固定逻辑舞台坐标系（`1920×1080` / `1080×2340`）内流转。
- **单目标核心隔离**：Web、Cocos、Godot、Unity、Native 五套启动核心严格互斥。

## 当前进展

**2027 年 1 月 1 日 · 版本 `0.4.0`。** 公开 API 与包边界仍在演进，正式发布前请在目标平台完成回归验证。详细的里程碑记录与实测边界见 **[项目当前进展](https://quaengine.com/docs/project/status/)**。

| 领域                 | 当前能力                                                                                                                                                                                                |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **叙事与功能插件**   | 可恢复场景栈、对白、选择、角色、存档/检查点、故事图、背景、音频（双耳 HRTF 房间声学与实时/文件音效）、动画（着色器与动态模型轨道）、QuaUI 界面面板、立绘、Live2D、Spine、回看、图库、成就、物品、设置、启动加载与 `--embedded` 嵌入会话 |
| **五大渲染目标**     | Web（Vue/React/Svelte）、Cocos Creator 3.8.8、Godot 4.7.x（默认 Hermes，macOS 已验证）、Unity 6.3 LTS（默认 Hermes，初始 UPM 适配，待 Editor/Player 实测）、Native（Rust/Hermes/wgpu 桌面端、iOS/Android 构建与 C ABI 1） |
| **共享生态组件**     | QuaUI（`@quajs/quaui`，npm `0.3.0`、crates.io `0.2.0`）、QuaAudio（`@quajs/quaaudio`）与 QuaLix（`@quajs/qualix`，两者均为 npm `0.2.0`、crates.io `0.1.0`，含 `quajs_audio_hrtf`、`quajs_audio_effects`），统一接入 Quack 与各目标宿主 |
| **动态 Runtime QPK** | 并列挂载、哈希/签名信任校验、动态脚本与插件、故事图增量、幂等迁移、受保护卸载（视宿主能力开放），以及 ACP/MCP Runtime QPK 生成管线（`@quajs/generative`）                                               |
| **编辑器与工具链**   | Electron + Lit/SCSS IDE、Monaco、角色/动画与 Live2D/Spine 工具、配音导演台（Voice Studio，含台词配音、录音音效与空间声场试听）、Web/Native 预览、Inspector、Runtime QPK 调试器、插件市场、Novel Writer、QuaScript 编译器/LSP、Quack 与 `create-qua-game` |
| **文档站**           | 中英文双语 svedocs 0.5.0 手册、分层架构图、API Reference 与 `llms.txt`                                                                                                                                  |

## 参与共建

欢迎贡献运行时特性、跨平台一致性、插件、工具链与文档！

- 阅读 **[参与共建指南](https://quaengine.com/docs/project/contributing/)**（或 [`CONTRIBUTING.md`](CONTRIBUTING.md)），了解环境搭建、Conventional Commits PR 规范与验证命令。
- 修改前请遵守 **[AGENTS.md](AGENTS.md)** 架构边界；涉及 `packages/editor/` 请同步阅读 **[packages/editor/CONTRIBUTING.md](packages/editor/CONTRIBUTING.md)**。
- **QuaUI**、**QuaAudio** 与 **QuaLix** 的源码改动请优先提交至各自独立仓库。

## 品牌与许可

- **引擎与核心包**：除特别说明外均采用 **[Apache-2.0](LICENSE)** 许可。
- **独立编辑器（`packages/editor/`）**：采用 **[MPL-2.0](packages/editor/LICENSE)** 目录专属许可（涵盖 IDE、角色与动画编辑器、Voice Studio 及 Novel Writer）。
- 《明天，请再一次呼唤我》可用于本地评估与演示。游戏专用代码、剧情、角色、视听内容、界面、图标、制作资料及导出包中的这些内容适用 [Demo 专有许可](demo/LICENSE)。[随附字体](demo/assets/fonts/OFL.txt)与[品牌资产](TRADEMARKS.md)各有独立条款。详见 [NOTICE](NOTICE) 和 [LEGAL.md](LEGAL.md)。

<hr />

<p align="center">
  <img src="assets/brand/quaengine-favicon.png" alt="" width="40" height="40" /><br />
  <strong>为你的下一部视觉小说准备的家。</strong><br />
  <a href="https://github.com/QuaDevTeam">由 QuaDevTeam 用心打造</a>
</p>
