---
title: "第三方依赖维护"
description: "排查各工作区依赖更新、弃用标记与安全公告，按平台和能力验证升级，保持锁文件可复现。"
order: 4
---

## 锁定版本与定期排查

QuaEngine 主仓库维护三份 pnpm 锁文件，分别位于根目录、`docs` 和 `packages/editor/release`。QuaUI、QuaAudio、QuaLix 三个 Git 子模块各自维护锁文件和 pnpm 版本。并行检查前，在对应目录使用 `--frozen-lockfile` 安装依赖。升级根目录 `pnpm-workspace.yaml` 的共享版本时，同步检查 peer 依赖、脚手架模板和 Demo。当前根目录 catalog 将第一方 `@quajs/*` 引擎包与脚手架模板统一锁定在 `^0.4.0`。三个生态子模块采用各自的版本线：`@quajs/quaui` 为 `0.3.0`，`@quajs/quaaudio` 与 `@quajs/qualix` 为 `^0.2.0`。

在仓库根目录执行：

```sh
pnpm deps:test
pnpm deps:report
```

检查报告会写入被 Git 忽略的 `.local/dependencies/report.json` 与 `report.md`，记录仓库内三个工作区（根目录、`docs` 与 `packages/editor/release`）的已装版本、最新版本、弃用标记，以及 `npm audit` 安全公告与影响路径（子模块的独立锁文件由各自仓库检查）。只有遇到 `high`/`critical` 级别公告或查询失败时命令才会返回退出码 1，仅有新版本发布不会导致失败。报告范围包含开发工具链依赖，因此公告条目数不直接等同于可被攻击的产品漏洞数，需要结合实际调用链判断；此外，`npm audit` 不覆盖 Rust、系统 SDK、FFmpeg 或原生二进制的供应链。

**Dependency health** 在相关文件推送到 `main`、`develop` 或发起 PR 时运行，也支持手动运行和每周一 09:00（新加坡时间）的定期检查。pnpm 检查无需安装依赖。Rust 检查使用固定版本的 `cargo-audit`，覆盖 Native、自定义效果基准、共享场景虚拟机、Godot 和 Unity 的五份锁文件。检查失败也会上传相应报告。Hermes SDK 单独锁定在 `packages/native/crates/quajs_hermes/aot-hermes.json`。

`renovate.json` 配置了针对 npm/pnpm catalog、Cargo 与 GitHub Actions 的更新策略，把 Vitest、React、Tailwind 和 svedocs 的关联包编为同一组且不自动合并（如果尚未在仓库启用 Renovate 应用，仅凭配置文件不会自动产生 PR，具体选项见 [Renovate 官方文档](https://docs.renovatebot.com/configuration-options/)）。脚手架模板目录已配置跳过自动更新，随对应版本升级时手工同步；像 Godot、rquickjs、Electron 这类紧耦合或 0.x 预发布 API 仍需人工单独评估。

## 一次升级的处理顺序

1. 先读上游 Release Notes 和迁移指南，确认 Node、Rust 或宿主版本要求、废弃 API、行为变更与开源协议变化，列出受影响的包与入口。优先处理安全漏洞和弃用项；大版本、0.x 小版本和宿主 SDK 变动单独评估。
2. 在对应工作区更新 catalog、manifest 与锁文件，保留 `trustPolicy: no-downgrade`、完整性校验、签名与构建脚本白名单。不要为了强行安装某个包而关掉全局安全策略；确需临时例外时，写清楚精确版本、原因和移除条件（Renovate 的 release age 只控制 PR 节奏，不能替代包管理器本身的策略，详见[官方说明](https://docs.renovatebot.com/presets-security/)）。
3. 同步更新 `peerDependencies` 范围、脚手架模板、Demo、构建工作流、对应 skill 以及[宿主版本与兼容性](/docs/platforms/compatibility)。复查现有 `overrides` 与 `patch`：上游修复后及时移除不再需要的覆盖项，不要用跨大版本 override 硬凑 API 兼容。
4. 先跑受影响包的单测、类型检查和构建（跨包构建按依赖拓扑顺序执行），再到真实宿主环境实测。遇到问题时回退版本或修复调用方，不要悄悄删减功能或放宽信任策略。
5. 重新审计并核对锁文件 diff，用 `--frozen-lockfile` 干净重装一遍确认可复现。最后记录已修复项、遗留低风险公告、上游阻塞因素、实测范围和回滚方案；未经实测的新大版本不要写进兼容列表。

## 按依赖类别选择验证项

| 变更范围 | 重点验证内容 |
| --- | --- |
| `fflate` / QPK / 压缩与加密 | 打包与读取、损坏包拦截、签名与哈希校验、缓存与 Runtime Package 生命周期 |
| `Dexie` / 存储适配器 | 数据库升级、事务回滚、缓存身份、存档读写往返与账号隔离；跑完 mock 后在真实 IndexedDB 验证 |
| Vue / React / Svelte / Vite | 各框架薄适配器、SSR 客户端挂载边界、生产构建、资源 base 路径、挂载卸载及宿主样式与输入隔离 |
| Electron / `node-pty` / `lzma-native` / `@parcel/watcher` | 对应 Electron 版本的 Node-API 原生重编译、Editor 启动与嵌入预览、安装包及目标操作系统 |
| Creator / Godot / Unity / `godot-rust` / `rquickjs` / Hermes | 桥接编译、独立工程生成、目标核心隔离、真实 SDK 导入与构建、窗口输入和媒体存档；嵌入场景另测 |
| `wgpu` / 字体 / 媒体编解码 | Rust 锁定构建、GPU/字体/媒体专项夹具与真实窗口呈现；数值检查不能代替实际视觉和听音验收 |
| 文档站依赖 | `docs check`、Markdown 测试、静态构建、smoke 与 SEO；升级 svedocs 后额外检查侧栏滚动与浏览器历史导航 |

Rust 依赖更新请在对应的五个 Cargo 工作区里分别操作：先通过 `cargo metadata --locked` 或 `cargo tree` 看清依赖树，需要更新时用 `cargo update -p <crate>` 定向更新，再跑对应的 Cargo 测试与平台门禁，并用 `cargo audit` 检查五个锁文件（npm 报告不包含 Rust 漏洞）。系统级工具和 SDK 的版本、来源及许可信息请另外记录在交付文档里。

## 2026-12-28 维护批次记录

本轮对齐了工作区运行时、框架测试栈与原生凭据存储：

- **包管理器与运行时基线**：主工作区与文档站统一至 **pnpm `12.30.1`**，根目录 Node.js 引擎范围调整为 `^22.22.2 || ^24.15.0 || >=26.0.0`（CI 运行最新 22.x LTS）。
- **框架、测试与文档站**：测试运行器升级至 **Vitest `4.1.12`**；编辑器内置 Novel Writer 升级至 **SvelteKit `^3.7.0`**、**`@sveltejs/adapter-node` `^6.0.8`** 与 **Svelte `5.59.2`**；`docs/` 工作区升级至 **`svedocs` / `svedocs-cli` `0.5.0`** 与 **Vite `^8.4.0`**。
- **移除原生 `keytar`**：编辑器凭据存储改用 Electron 内置的 `safeStorage` API，移除了原生 `keytar` 模块，仅保留 `node-pty`、`lzma-native` 与 `@parcel/watcher` 参与 Electron Node-API 原生重编译。
- **RustSec 五锁文件门禁**：Dependency health 工作流的 `cargo-audit` 检查扩展至 **5 份 Cargo 锁文件**（Native、自定义效果基准、共享场景虚拟机、Godot 与 Unity）。

## 2026-11-14 维护批次记录

该批次更新了资源与构建相关的基础依赖：当时将资源核心包升至 Dexie 4.4.7、fake-indexeddb 6.2.8、fflate 0.8.3，并将受影响的 Tinypool v2 约束到 2.1.2，以修复 [GHSA-85c8-ppgw-ccpr](https://github.com/advisories/GHSA-85c8-ppgw-ccpr) 等 worker 选项原型污染公告。破坏性较大的 TypeScript 7、Vitest 5、Electron 45 和 SvelteKit 3 未在该批次迁入。

当时的排查还发现 `lucide-svelte` 已标记弃用，以及 Vite、DOMPurify、Undici、sharp、SvelteKit 和 Vitest 传递依赖路径上的若干公告，复核后按当时的活跃版本分支完成了修补。`lucide-svelte` 更换包名需要一并验证 Novel Writer UI 和仓库中的其余导入；文档站随后于 **2026-11-30** 完成 `svedocs` / `svedocs-cli` **0.4.0** 与 `@sveltejs/kit` **3.4.1** 迁移（移除旧 `svelte.config.js`，将配置迁入 `vite.config.ts` 的 `sveltekit(...)` 插件），并通过了构建检查与四套浏览器冒烟测试。注意 `npm audit` 报出的公告总数包含开发期工具链，是否构成真实产品风险仍需结合实际调用路径判断。

该批次的具体版本调整如下：Electron 当时固定在 44.9.1，在同主版本内修补了证书通告；Vite 8.3.8、Vue 3.5.45、markdown-it 15.0.3 与 Zod 4.6.7 同步升级以修复路径问题。`sharp` 升至 0.35.5，并依据[上游迁移说明](https://sharp.pixelplumbing.com/changelog/v0.35.0/)核对了 Node 20.9+ 要求、输入通道上限和 JP2 命名，Quack 适配了新的 default export 类型。PSD 导入器采用 `ag-psd` 31.0.3，保留其新增的[解码内存上限](https://github.com/Agamnentzar/ag-psd/blob/master/CHANGELOG.md)保护。测试环境升级至 Happy DOM 21.0.4，与当时的 Node 基线兼容。

在当时那轮维护中，根目录与 `docs` 两个 pnpm 工作区的传递依赖按各自 API 主版本配置了拆分后的安全 override（例如分别维护 Undici 6/7 的修复线及按主版本约束的 `brace-expansion` 范围；`packages/editor/release` 未设置 override）；VS Code 扩展依赖的 Azure Identity 4.x 则保留了由上游同步适配的 MSAL，不跨大版本强换内部依赖。文档站的 `sharp` 0.35 override 属于已评估的 0.x API 升级，升级后复测了 OG 图片生成与静态站点构建。

Rust 侧在当时对已有的三个 Cargo 工作区执行了 RustSec 审计。Native 端按兼容分支更新了 Wayland scanner、quick-xml、rustls/webpki、rustix 和 yoke，消除了对应漏洞与 unsound/yanked 提示；该批次结束时那三份 Cargo 锁文件均无已知安全漏洞。Native 当时仍保留 `rustybuzz` 0.20.1 与 `ttf-parser` 0.25.1 的停止维护提示，持续跟进上游字体栈迁移与排版实测。Godot 与 Unity 的依赖审计通过，不代表其宿主 SDK 的编译和真机运行已完成验收。
