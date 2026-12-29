---
title: "维护与部署文档站"
description: "独立 svedocs 工程的双语内容同步、严格翻译检查、主题定制与 Cloudflare Workers 静态部署说明。"
order: 3
---

## 本地运行

从仓库根目录执行：

```bash
pnpm --dir docs install --frozen-lockfile
# 已安装 Chrome 时可跳过；Linux CI 需要 Chromium 及中文字体
pnpm --dir docs exec playwright install --with-deps chromium
pnpm docs:dev
```

文档站使用独立 pnpm 工程与锁文件，无需安装 Rust、Electron 或整套游戏依赖。终端会输出本地预览地址。

## 内容目录与双语覆盖

文档站实行中英文双语对等覆盖，并在 `docs/svedocs.config.ts` 中启用 `checks.translations: true`，由 `svedocs check --strict` 强制校验每个路由都具备对应语言版本：

- **手册正文**：简体中文位于 `docs/content/docs/`，英文位于 `docs/content/docs/en/`；独立页面（首页、品牌页）分别位于 `docs/content/pages/` 与 `docs/content/pages/en/`。同一页面在两种语言下保持相同的相对路径及 `order`/`collapsed` frontmatter。
- **同步的包 README 与设计/指南/安全文档**：源文件保留在原目录，由 `docs/scripts/prepare-content.mjs` 成对导入。各包与插件 README、引擎文档以及 `docs/design/`、`docs/guides/`、`docs/security/` 均使用 `.zh-CN.md` 作为中文对应文件、`.md` 作为英文源文件（`packages/editor/` 除外，中文为 `README.md`、英文为 `README.en.md`）。
- **历史评审记录**：`docs/reviews/*.md` 会双语挂载到 `/docs/reviews/*` 与 `/docs/en/reviews/*`，分别附带本地化标题、描述与顶部历史提示，正文保留记录当时的原始中文或英文内容。

`docs/scripts/prepare-content.mjs` 在每次启动、检查和构建时重新生成 `.generated/content`：补齐 `source`、标题、描述与分享图 frontmatter，给英文页面包裹 `<div lang="en">`，按当前语言改写跨文件相对链接，并把 `assets/brand` 下的品牌图复制到 `docs/static/brand`。新增同步包或设计文档时需在脚本里补充双语元数据；新增或编辑手册页直接修改 `docs/content/` 下对应的中英文文件，不要手动编辑 `.generated` 目录。

## 定制主题

`docs/svedocs.config.ts` 管理站点元信息、导航、`zh`/`en` 多语言文案、按当前语言分区的本地搜索（`scope: 'current'`）、SEO 与检查开关。`docs/vite.config.ts` 接入 `svedocs` 与 `sveltekit` 插件（SvelteKit 3，无单独的 `svelte.config.js`），并将导航栏、侧边栏、页脚、文档外壳和错误页覆写指向 `docs/src/lib/theme`。svedocs 负责内容编译、搜索索引、路由、代码块工具与机器可读输出。

不要在页面组件里重新扫描 Markdown 或另建搜索索引。404 页面通过主题 `Error` 组件提供搜索、首页与常用文档入口，构建脚本 `docs/scripts/finalize-build.mjs` 会把 `build/404/index.html` 复制为 `build/404.html` 供静态宿主回退使用；不要把错误页重定向到首页。`vite.config.ts` 保持 `paths: { relative: false }`，确保任意深度的错误路径都能加载根路径 CSS 与交互脚本。

## 分享卡片与 SEO

每页自动生成 1200×630 PNG，包含页面标题、描述、路径、对应语言的角标以及 QuaEngine 的樱花剧本册标志。模板位于 `docs/scripts/social-template.html`，生成逻辑在 `docs/scripts/social-images.mjs`；正文可通过 frontmatter `image` 覆盖默认图片，并同时设置 `imageAlt`、`imageWidth`、`imageHeight`、`imageType`。自动生成的分享卡片写入被 Git 忽略的 `docs/static/og` 目录，不会修改原始 Markdown。

站点配置维护发布者、组织身份与品牌图标；svedocs 统一输出 canonical、`zh-CN`/`en` 语言标记与互指 `hreflang`、`og:locale`、OG/Twitter 元信息、页面与面包屑结构化数据、`sitemap.xml` 与 `robots.txt`。首页的 `seoTitle` 可独立于视觉标题。错误页输出 `noindex, follow`，不进入 sitemap。

## 检查与构建

```bash
pnpm docs:check
pnpm --dir docs test:markdown
pnpm docs:build
pnpm --dir docs preview
# 在另一个终端执行浏览器与导航验证：
pnpm --dir docs test:smoke
pnpm --dir docs test:seo
pnpm --dir docs test:sidebar
pnpm --dir docs test:editor
```

`pnpm docs:check` 依次执行内容准备、`svelte-kit sync`、`svelte-check` 与 `svedocs check --strict`（校验资源引用与 `checks.translations: true` 双语完整性；当前工作区使用 **svedocs 0.5.0** 与 **SvelteKit 3**）。内容准备生成 PNG 分享卡片时需要 Chrome 或 Playwright Chromium，可用 `CHROME_PATH` 指定浏览器路径；首次生成后按模板、文案与素材哈希复用图片。Linux CI 使用 `playwright install --with-deps chromium` 安装浏览器及中文字体依赖。浏览器冒烟测试默认连接 `preview` 服务（`http://127.0.0.1:4173`）；每次重新执行 `docs:build` 后请重启预览进程，确保客户端清单与最新静态产物一致。

## 使用 Wrangler 部署

生产域名是 [quaengine.com](https://quaengine.com)。`docs/wrangler.jsonc` 将静态构建发布到独立的 `quaengine-docs` Worker，并通过 Custom Domain 绑定主域名；插件市场的 `registry.quaengine.com` 独立运行。

使用已有的 Cloudflare 项目账号登录 Wrangler，然后从仓库根目录执行：

```bash
# 先构建并检查 Wrangler 配置，不发布
pnpm docs:check
pnpm docs:build
pnpm --dir docs deploy:check

# 验证 Cloudflare 静态路由；在另一个终端运行浏览器检查
pnpm --dir docs dev:worker
DOCS_TEST_URL=http://127.0.0.1:4176 pnpm --dir docs test:smoke

# 重新检查、构建并发布到正式域名
DOCS_SITE_URL=https://quaengine.com pnpm --dir docs deploy
DOCS_TEST_URL=https://quaengine.com pnpm --dir docs test:smoke
```

Wrangler 使用文档工作区锁定的版本，凭据保存在本机认证或 CI 受保护环境中，不写入仓库。`DOCS_SITE_URL` 决定规范链接与 sitemap 域名，正式发布时必须与绑定域名一致。

构建产物输出到 `docs/build/`。Workers Assets 保留目录 `index.html`、`404.html`、静态资源、sitemap 与 Markdown twins，为未知路径返回 HTTP 404。带内容哈希的应用资源使用长期缓存，HTML 正文不使用不可变缓存策略。

本地搜索不依赖在线服务。`/llms.txt`、`/llms-full.txt` 与每页 `/index.md` 提供机器可读文本，静态模式不使用 SSR 内容协商。

CI 默认执行检查并保存静态产物，正式发布通过上述 Wrangler 命令完成。上线后仍需检查 HTTPS、直接打开深层页面、语言切换、搜索、代码复制与 404 响应。
