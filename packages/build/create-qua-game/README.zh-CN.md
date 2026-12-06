# create-qua-game

用于创建 QuaEngine 视觉小说游戏与插件的项目脚手架 CLI。

## 用法

```bash
# 发布到 npm 后可直接运行：
pnpm create qua-game my-game
# 或
npx create-qua-game my-game

# 从源码仓库本地运行：
pnpm --filter create-qua-game build
node packages/build/create-qua-game/bin/create-qua-game.cjs my-game --no-install
```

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

- 独立 CLI 生成的项目声明的是带版本号的 `@quajs/*` npm 依赖，因此安装依赖时要求对应包已在当前配置的 npm 源发布可用。
- npm 包发布流程已通过 GitHub Actions + npm Trusted Publishing（OIDC 与 provenance，见 `.github/workflows/npm-publish.yml`）配置。在首批 `@quajs/*` 与 `create-qua-game` 完成上线前，可[从源码启动 QuaEngine 编辑器](../../../docs/content/docs/getting-started/index.md)并使用 **文件 → 新建项目**，编辑器会自动向新项目的 `vendor/quajs` 注入本地便携式 SDK 压缩包。
