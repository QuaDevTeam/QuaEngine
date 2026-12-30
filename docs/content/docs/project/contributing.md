---
title: "参与共建"
description: "QuaEngine 贡献指南：环境搭建、仓库结构、架构边界、测试范围、PR 与提交规范以及许可说明。"
order: 2
---

欢迎参与 QuaEngine 的开发、平台适配、插件生态、测试与文档建设。无论是修复一个小问题、补齐某平台的媒体一致性，还是完善文档示例，都请先快速浏览下面的工作流与边界约定。

## 1. 环境准备与工作区初始化

仓库开发使用 **pnpm 12.30.1**，Node.js 版本范围为 `^22.22.2 || ^24.15.0 || >=26.0.0`。CI 使用 22.x 的最新版本。

- 如需改动 **Native、Godot、Unity 原生 VM 或 QuaLix**：另需安装 Rust / Cargo、Python 3、CMake 与 C++ 编译器，并[构建一次 Hermes SDK](/docs/platforms/native)（Quack 测试同样依赖该 SDK）。编辑器配音导演台（Voice Studio）的录音音效试听与处理需在 `PATH` 中安装 FFmpeg；QuaLix 视频集成测试则需准备 FFmpeg 9。
- 如需在 macOS 上从源码构建 **QuaEngine Editor**：另需 Xcode Command Line Tools 及对应 Electron 版本的 Node-API 头文件。

首次克隆请拉取全部子模块，并安装主工作区与三个生态子模块依赖：

```bash
git clone --recurse-submodules https://github.com/QuaDevTeam/QuaEngine.git
cd QuaEngine
pnpm install --frozen-lockfile
pnpm --dir packages/quaui install --frozen-lockfile
pnpm --dir packages/quaaudio install --frozen-lockfile
pnpm --dir packages/qualix install --frozen-lockfile
```

> 已有克隆若缺少子模块，可先执行 `git submodule update --init --recursive`。

## 2. 仓库结构与子模块归属

| 目录                                                     | 职责与贡献去向                                                                                                                                                                                                       |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/core/`                                         | 平台中立核心（`@quajs/engine`、`store`、`pipeline`、`assets`、`plugin-discovery`）                                                                                                                                   |
| `packages/game/`、`packages/plugins/`                    | 角色 API 与可组合游戏功能插件（背景、音频、动画、立绘、Live2D、Spine、故事图、嵌入会话等）                                                                                                                           |
| `packages/render/`、`packages/platform/`                 | 渲染契约、Web/Vue/React/Svelte、共享场景投影，以及 Cocos / Godot / Unity 适配器与宿主                                                                                                                                |
| `packages/native/`                                       | Rust + Hermes + wgpu 原生运行时、移动端构建、C ABI 1 与语言工具                                                                                                                                              |
| `packages/services/`                                     | 生成式 Runtime QPK 管线（`@quajs/generative`，支持 ACP/MCP）与插件市场 Registry Worker                                                                                                                               |
| `packages/utils/`                                        | 共享工具与音频效果基础包（日志、`@quajs/audio-effects` DSP 与配置契约等）                                                                                                                                            |
| `packages/build/`                                        | Quack、QuaScript 编译器、Vite 插件、`create-qua-game` 脚手架、项目检查与语言服务                                                                                                                                     |
| `packages/editor/`                                       | Electron 创作工作区、角色/动画工具、配音导演台（Voice Studio）与 Novel Writer（**MPL-2.0**）                                                                                                                          |
| `packages/quaui`、`packages/quaaudio`、`packages/qualix` | 独立 Git 子模块（[QuaUI](https://github.com/QuaDevTeam/QuaUI)、[QuaAudio](https://github.com/QuaDevTeam/QuaAudio)、[QuaLix](https://github.com/QuaDevTeam/QuaLix)）；请直接向对应仓库提 PR，再在主仓库更新子模块指针 |
| `docs/`                                                  | 基于 svedocs 的中英文双语文档站（独立 pnpm 工作区）                                                                                                                                                                  |
| `demo/`                                                  | 跨 Web / Cocos / Godot / Unity / Native 的共享示例工程（游戏专用代码和内容适用专有许可）                                                                                                                             |
| `examples/`                                              | 聚焦特定能力的可运行示例工程（如 `examples/live2d-spine` 中的 Live2D Cubism 5 与 Spine 4.2 WebGL 示例）                                                                                                              |

## 3. 架构约定与硬性边界

动手修改前，请结合[架构与设计总览](/docs/design)和仓库根目录的 [AGENTS.md](https://github.com/QuaDevTeam/QuaEngine/blob/main/AGENTS.md) 确认以下底线：

- **状态归属**：剧情进度、角色、对白、选项、音频意图与存档状态由 `@quajs/engine` 与 `@quajs/store` 持有；渲染器只能做无状态投影，只保留 DOM 引用、纹理句柄、对象 URL 等临时实现细节。
- **唯一事件管线**：逻辑与渲染之间只通过 `@quajs/pipeline` 通信，禁止引入第二套事件总线或旁路状态修改 API。
- **核心平台中立**：`@quajs/engine`、`@quajs/assets`、`@quajs/store`、`@quajs/render-core` 等通用核心不得依赖 DOM、`Blob`、WebCrypto 或特定宿主 API。
- **逻辑舞台坐标**：所有面向引擎的坐标、相机与动画轨道都在逻辑舞台空间（`1920 × 1080` 或 `1080 × 2340`）编写，DPR 与屏幕尺寸仅在渲染边界换算。
- **目标核心隔离**：Web、Cocos、Godot、Unity、Native 五套目标核心彼此互斥，每次构建只能激活当前目标的 resolver，严禁在普通插件或 Runtime QPK 中携带跨平台启动代码。
- **动态内容包化**：运行期增量或 AI 生成内容必须通过 Quack 构建为 Runtime QPK 交付，生产环境需经哈希/签名校验。

## 4. 本地开发与验证

日常改动优先使用 `--filter` 只运行受影响的包，提交前再补全相关检查：

```bash
# 工作区构建、类型检查、测试与代码规范检查
pnpm run build
pnpm run typecheck
pnpm run test
pnpm run lint

# 按包聚焦检查示例
pnpm --filter @quajs/engine test -- --run
pnpm --filter create-qua-game exec vitest run

# 端到端验证 create-qua-game 脚手架与两套模板（附加 --browser 可运行真实浏览器冒烟检查）
pnpm run verify:create-qua-game
pnpm run verify:create-qua-game -- --browser

# 文档站检查与构建（仅编辑 docs/content/ 或包 README，不要手动修改 docs/.generated/）
pnpm --dir docs install --frozen-lockfile
pnpm docs:check
pnpm --dir docs run test:markdown
pnpm docs:build
```

请如实区分测试覆盖边界：Mock 单元测试、无头浏览器验证、GPU 离屏读回与真实桌面窗口 / Unity Editor / 真机实测覆盖的是不同问题，不可互相替代。

升级第三方依赖时请遵循[第三方依赖维护](/docs/project/dependencies)，用 `pnpm deps:report` 检查工作区状态；涉及宿主版本要求变化时同步更新[宿主版本与兼容性](/docs/platforms/compatibility)。

## 5. Issue 与 Pull Request 规范

### 提交 Issue

请优先选用仓库提供的 GitHub Issue 模板（Bug 报告、功能建议或文档反馈），写明：

- 影响的区域或目标平台（Web / Cocos / Godot / Unity / Native / Editor / CLI / 文档）
- 操作系统、Node.js / pnpm 与目标引擎版本
- 最小复现步骤、预期行为与实际报错日志
- 切勿上传密钥、个人隐私数据或无权再分发的私有素材

### 提交 Pull Request

1. **分支与聚焦**：从最新的 `main` 切出特性或修复分支，尽量让一个 PR 聚焦解决一个清晰的问题；较大的架构或公共 API 变更请先通过 Issue 讨论。
2. **PR 标题格式（CI 强制检查）**：遵循 [Conventional Commits](https://www.conventionalcommits.org/) 规范，且标题末尾不要加句号，例如：
   - `feat(unity): bind dynamic scene nodes`
   - `fix(create-qua-game): load production QPK manifest in bootstrap`
   - `docs(design): add layered system architecture diagram`
   - 允许类型：`feat`、`fix`、`docs`、`chore`、`refactor`、`test`、`perf`、`ci`、`build`、`style`、`revert`。
3. **文档与 Skill 同步**：改动面向用户的能力时，请在同一个 PR 中同步更新对应包的中英文文档（`README.md` / `README.zh-CN.md`、`docs/content/`）以及 `.codex/skills/` 下的项目技能说明。
4. **填写 PR 清单**：完整填写 PR 模板中的改动说明（PR 检查会拒绝空白 PR 描述）、已执行的验证命令，以及尚未覆盖的平台或真机测试范围。
5. **通过 PR Checks**：CI 会自动校验 PR 标题规范（含禁止末尾句号）与非空描述、Lint（零警告）、TypeScript 类型检查、工作区构建与可移植测试集、`create-qua-game` 模板端到端构建以及文档检查（如涉及文档改动）。

## 6. 开源许可与品牌边界

- **引擎与核心包**：`packages/editor/` 之外的第一方源码默认采用 **Apache-2.0** 许可。
- **独立编辑器**：`packages/editor/` 下的第一方源码采用 **MPL-2.0** 许可；修改编辑器前请阅读[编辑器贡献指南](https://github.com/QuaDevTeam/QuaEngine/blob/main/packages/editor/CONTRIBUTING.md)。
- **Demo 与品牌**：游戏专用代码、素材及制作资料适用 [Demo 专有许可](https://github.com/QuaDevTeam/QuaEngine/blob/main/demo/LICENSE)。贡献前请核实权属，另行书面约定使用与分发权限。请勿将游戏内容或[保留品牌资产](https://github.com/QuaDevTeam/QuaEngine/blob/main/TRADEMARKS.md)复制到插件、模板或测试样本中。

## 7. 维护者发布说明（npm Trusted Publishing）

`@quajs/*` 与 `create-qua-game` 的 npm 发布由 `.github/workflows/npm-publish.yml` 驱动，采用 **npm Trusted Publishing（GitHub Actions OIDC + Sigstore provenance）**，无需长期静态 `NPM_TOKEN`：

- 查看所有通过本仓库发布的 npm 包（自动排除三个独立子模块与 VS Code 扩展）：`pnpm npm:packages:publishable`
- 统一升级版本号并同步模板依赖范围：`pnpm npm:bump <patch|minor|major|version>`
- 触发发布：推送 `create-qua-game-v<version>`（单发脚手架）或 `v<version>`（批量发布），或在 GitHub Actions 中手动触发 `Publish npm packages`（默认开启 `dry_run` 预演）。
- 每个包都要在 npm 绑定其源码仓库的 `npm-publish.yml`。QuaUI、QuaAudio 和 QuaLix 在各自仓库发布，通过 `npm-v<version>` 标签触发。
- 手动启用 QuaEngine 的 `verify_oidc`，或在独立仓库选择 `verify-oidc`，可核对 npm 是否接受对应 GitHub Actions 的身份。新绑定仍需在两天内完成首次 OIDC 发布。参见 [npm Trusted Publishing 文档](https://docs.npmjs.com/trusted-publishers/)。

手动触发 npm 预演（`dry_run`）会完整构建所选包：若目标版本已在 npm 发布，工作流会改用 `npm pack --dry-run` 校验新生成的归档；若为尚未发布的新版本，则执行 `npm publish --dry-run`。预演不会实际发包，也不会校验发布者身份（验证 OIDC 绑定请勾选 `verify_oidc`）。编辑器与组件发布工作流默认同样以预演模式运行，且 macOS 构建只有完成签名与公证后才会写入正式发布清单。

## 8. 发布 VS Code 扩展

维护者从 `main` 运行 [Publish VS Code extensions](https://github.com/QuaDevTeam/QuaEngine/actions/workflows/vscode-publish.yml)，发布 `quajs.quascript` 和 `quajs.qua-native-authoring`。在发布者 `quajs` 的 [Trusted Publishing 设置](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#publish-with-github-actions-and-trusted-publishing)里，将仓库所有者、仓库名、工作流文件名依次设为 `QuaDevTeam`、`QuaEngine`、`vscode-publish.yml`，Environment 留空。

1. 运行 `pnpm --filter quascript vscode:package` 和 `pnpm --filter qua-native-authoring vscode:package`。在全新的 VS Code 配置中安装两份 VSIX，检查 `.qs` 和 `.qss` 文件的语言服务与格式化。
2. 将通过验证的两份 VSIX 和 `quaengine-<version>-packages.json` 附到 GitHub Release。逐项核对清单中 `vscode` 的记录与本地文件，在 `vscode-publish.yml` 中提交发布版本和清单的 SHA-256。
3. 保持 `dry_run` 开启并运行工作流。预演会核对哈希、扩展身份与包内文件，无需发布凭据。通过后关闭 `dry_run`，通过 OIDC 上传同一批文件。部分发布失败时可单选一个扩展重试。
4. 在全新的配置中从 Marketplace 安装这两个版本，再次验证语言服务。
