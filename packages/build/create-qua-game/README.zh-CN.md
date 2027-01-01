# create-qua-game

用于创建 QuaEngine 视觉小说游戏与插件的项目脚手架 CLI。

## 用法

```bash
# 通过 npm 直接创建：
pnpm create qua-game@0.4.0 my-game
# 或
npx create-qua-game@0.4.0 my-game

# 从源码仓库本地运行：
pnpm --filter create-qua-game build
node packages/build/create-qua-game/bin/create-qua-game.cjs my-game --no-install
```

选择 pnpm 时，两个模板都会在安装前写入 `pnpm-workspace.yaml`，使用 `--no-install` 也会生成。两个模板都允许 `@parcel/watcher@2.6.0` 执行安装脚本，Vue 游戏模板还允许 `lzma-native@8.0.6`。升级依赖后若 pnpm 提示需要审批，请用 `pnpm approve-builds` 审核新版本。即使指定 `--force`，脚手架也会保留已有的工作区配置。

### 命令行选项

| 选项                         | 说明                                                                 |
| ---------------------------- | -------------------------------------------------------------------- |
| `-t, --template <name>`      | 指定模板（`visual-novel-vue` 或 `plugin`），默认 `visual-novel-vue`  |
| `--list-templates`           | 列出所有可用模板并退出                                               |
| `--install` / `--no-install` | 脚手架生成后安装或跳过依赖安装                                       |
| `--package-manager <pm>`     | 指定包管理器（`pnpm`、`npm` 或 `yarn`），默认自动检测或回退到 `pnpm` |
| `--force`                    | 允许写入非空目标目录                                                 |
| `-y, --yes`                  | 使用默认值并跳过交互式提问                                           |
| `--dry-run`                  | 仅输出待生成文件列表，不写入磁盘                                     |
| `-h, --help`                 | 显示帮助信息                                                         |
| `-v, --version`              | 显示当前包版本                                                       |

## 可用模板

- **`visual-novel-vue`**（默认）：Vue 3 + Vite 起始项目，已接入 QuaEngine、QuaScript、`@quajs/renderer-vue/plugins/preset`、开发期 Vite VFS 与生产构建 QPK 校验加载（`asset-manifest.json`）、`@quajs/security-web`（hash CSP / SRI）以及 Quack 资源打包。
- **`plugin`**：包含 TypeScript 运行时入口与可选 Lit + 作用域 Sass 编辑器面板的插件模板，预置 `quajs.extension` 发布元数据。插件项目使用 `npm run build` 构建，不包含游戏预览。

官方同时提供 `@quajs/renderer-react` 和 `@quajs/renderer-svelte` 渲染适配器；当前内置脚手架游戏模板默认面向 Vue。

## 包发布与编辑器说明

- 独立 CLI 生成的项目默认从当前配置的 npm 源安装已发布的 `@quajs/*` 依赖（`^0.4.0`，配套 QuaUI `0.3.0`、QuaAudio 与 QuaLix `0.2.0`），发布流水线采用 GitHub Actions + npm Trusted Publishing（OIDC 与 provenance，见 `.github/workflows/npm-publish.yml`）。
- 若通过 [QuaEngine 编辑器](../../../docs/content/docs/getting-started/index.md) 的 **文件 → 新建项目** 创建工程，编辑器还会向 `vendor/quajs` 注入便携式本地 SDK 压缩包，便于离线环境或直接验证本地源码构建。
