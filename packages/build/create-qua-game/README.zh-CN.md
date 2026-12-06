# create-qua-game

用于创建 QuaEngine 视觉小说游戏与插件的项目脚手架 CLI。

截至 **2026 年 10 月 27 日**，该 CLI 尚未发布到 npm。若要创建一个可直接运行的新项目，请[从源码启动编辑器](../../../docs/content/docs/getting-started/index.md)并使用 **File → New Project**（文件 → 新建项目），编辑器会为模板注入便携式 SDK 归档包。

可用模板：`visual-novel-vue` 用于创建游戏项目，而 `--template plugin` 用于创建带有 `quajs.extension` 元数据的 TypeScript 运行时插件及可选编辑器面板。插件项目使用 `npm run build` 构建，不包含游戏预览功能。QuaEngine Editor 会复用这些模板，并将本地 SDK 归档包复制到 `vendor/quajs`。

如需直接从源码仓库生成模板文件而不安装依赖：

```bash
pnpm --filter create-qua-game build
node packages/build/create-qua-game/bin/create-qua-game.cjs my-game --no-install
```

独立 CLI 生成的模板声明的是带版本号的 npm 依赖，因此安装依赖时要求对应包在你的包仓库中可用；它不会注入编辑器自带的本地 SDK 归档包。

默认的 `visual-novel-vue` 模板是一个 Vue + Vite 起始项目，已接入 QuaEngine、QuaScript、Vue 渲染器预设、Vite 开发期资源服务、Web 运行时包信任策略以及 Quack 资源构建。官方渲染器包还包含 `@quajs/renderer-react` 和 `@quajs/renderer-svelte`；在新增其他框架模板之前，脚手架默认生成的起始项目仍以 Vue 为主。
