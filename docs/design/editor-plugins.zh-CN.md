# 编辑器插件扩展机制

编辑器插件用于扩展创作工作台，与游戏插件、渲染器插件以及可执行的 Runtime QPK 模块相互独立。`editor-core` 定义带版本号的契约接口，且不加载任何游戏运行时。

## 包元数据与插件市场

默认插件市场连接 `https://registry.quaengine.com`（基于 Cloudflare Workers + D1 构建）。它只收录已在公共 npm 发布且显式声明 `quajs.extension` 能力的包，tarball 仍由 npm 托管分发。服务端默认采用系统自动规则审核，可选开启 TypeSafe Jev 辅助筛查。首次发布时，作者既可以生成一次性所有权声明（claim）并提交登记，也可以在 `keywords` 中标注 `"quaengine-plugin"` 由定时任务自动发现收录（后续仍可随时认领所有权），此后的 `latest` 版本均由 Cron 自动同步；「官方」徽章仅根据服务端白名单核验授予。详见 [Registry 服务参考](../../packages/services/plugin-registry/README.zh-CN.md)。

活动栏「插件」视图内的**发布**标签页可直接识别不含游戏配置的独立插件包目录，支持 GitHub 登录、受版本保护的所有权声明草稿、禁用脚本的 npm/pnpm 暂存打包、文件清单与完整性预览、调用本机 npm 凭据/OTP 显式发布，以及登记与审核状态查询。编辑器绝不会把 npm 凭据上传给 Registry。

内置 JSON 目录（`packages/editor/electron/src/plugins/catalog.json`）和自定义 HTTPS JSON 目录仍可用于发现插件，可在「插件」视图底部的**目录源**中配置。只要启用了 Registry，即便插件是通过自定义 JSON 目录或完整 npm 包名查找到的，安装前依然必须匹配 Registry 审核通过的版本和完整性哈希；自定义目录也无法授予官方徽章。JSON 条目结构如下：

```json
{
  "schemaVersion": 1,
  "plugins": [
    {
      "name": "@example/characters",
      "title": "Characters",
      "description": "Character authoring tools",
      "tags": ["角色"]
    }
  ]
}
```

目录条目仅提供发现用描述文本，不能提供可执行 URL、安装命令或权威能力声明。选中某个条目后会读取 npm 清单、校验插件元数据与 API 兼容性，并解析出具体版本。精确 npm 包名查找可定位自定义目录之外的包，但在安装前仍必须收录于所选 Registry。请求使用 HTTPS、限制响应大小与超时时间，且禁止重定向。私有源可通过宿主的 `QUA_EDITOR_NPM_REGISTRY` 环境变量配置；HTTP 仅允许用于本地回环（loopback）测试夹具源。凭据不会存储在目录中，包管理器凭据沿用现有的 npm 配置。

插件包在 `package.json` 中声明 **runtime**、**devtools**，或两者兼有：

```json
{
  "name": "@example/characters",
  "version": "1.0.0",
  "type": "module",
  "quajs": {
    "extension": {
      "schemaVersion": 1,
      "id": "example.characters",
      "title": "Characters",
      "runtime": { "entry": "." },
      "devtools": {
        "apiVersion": 1,
        "entry": "./dist/editor.js",
        "export": "myEditorPlugin",
        "indexer": "./dist/indexer.js",
        "indexerExport": "myIndexer",
        "style": "./dist/editor.css"
      }
    }
  }
}
```

只需省略另一项，即可单独发布纯 runtime 或纯 devtools 包。`indexer`、`style` 与导出名均可选；默认先查找 `editorPlugin` / `editorIndexer`，再回退到默认导出。Devtools 入口必须使用包内相对 `.js`/`.mjs` 路径，禁止路径穿越；样式使用 `.css`。浏览器侧 devtools 必须是原生浏览器 ESM，依赖需内联打包或使用包内相对导入，编辑器不会解析裸模块导入（bare import）。请不要将 indexer 或 Node 导入混入该浏览器模块图，并将所有入口、chunk 和样式表文件一并发布到 npm tarball 中。旧版 `quajs.type: feature` 或 `plugin` 元数据仍可在本地按纯 runtime 模式发现；向 Registry 注册则必须显式声明 `quajs.extension`。官方功能包现已声明该元数据。目标核心包不属于普通插件市场扩展。

**项目内**标签页列出已安装的直接项目依赖以及四项内置编辑器扩展（`character`、`animation`、`novel-writer` 与 `voice-studio`）。扫描时只读取包清单，不加载项目代码。支持 npm 与 pnpm，包括继承的 pnpm workspace 配置。安装会锁定所选版本，保留正常的 lockfile、完整性与信任校验，并禁用生命周期脚本；纯 devtools 包写入 `devDependencies`，runtime 包或混合包写入 `dependencies`。同一时间只运行一个安装任务，界面会实时展示进度、报错与取消按钮。取消或出错后包管理器的部分写入可能已落盘，因此编辑器会刷新发现列表，而不会擅自覆写用户的 `package.json` 或 lockfile 回滚。安装前请先保存源码草稿。

安装兼容的 devtools 会自动在当前项目中启用该精确版本；项目原有依赖需显式点击**启用 Devtools**，外部修改版本号后也需重新启用。禁用会卸载面板与样式并回收资源 URL，但不会移除项目依赖。安装 runtime 插件不会改写游戏启动代码或自动激活引擎插件，仍需按常规引擎/插件配置在入口注册。Runtime QPK 分发与目标核心选择保持不变。

四项内置 UI 插件（`character`、`animation`、`novel-writer` 与 `voice-studio`）在 `packages/editor/ui/src/workbench/plugins/registry.ts` 中显式注册，三项内置 worker 索引器（`character`、`animation` 与 `voice-studio`）在 `packages/editor/electron/src/project-service/plugins.ts` 中显式注册。外部 devtools 通过带版本号的描述符动态加载，无需重新编译编辑器。会话资源 URL 只向当前项目已启用的插件包开放规范路径文件，同时校验路径边界、文件大小与项目会话有效性。索引器运行在一次性 Node worker 中（10 秒超时、128 MiB 堆内存预算）；浏览器面板复用现有生命周期。当前每个项目最多启用 16 个外部 devtools 插件。

已安装的 devtools 是**受信任的可执行代码，并非安全沙箱**。精简的插件上下文是一层 API 边界，不能防护恶意浏览器代码或 Node 索引器；启用即代表以当前系统用户的权限执行代码。插件作者必须在 `dispose()` 中清理瞬态资源，禁用操作无法撤销异常包已造成的外部副作用。仅浏览发现插件不会执行任何游戏源码。插件视图目前暂不提供第三方插件自动升级或一键卸载按钮（依赖移除请走包管理器）。

在 JSON 发现目录中列出某个条目并不代表该包已在 npm 发布或已有兼容版本。如果目标包尚未发布、网络离线或缺少通过 Registry 审核的版本，界面会直接显示原因并将安装按钮置灰。本地测试源集成测试在不向公共 npm 发包的前提下覆盖了完整安装链路。

## 扩展接口（Contribution API）

```ts
import type { EditorPlugin, EditorProjectIndexer } from "@quajs/editor-core";

export const myEditorPlugin: EditorPlugin = {
  id: "example.catalog",
  apiVersion: 1,
  panels: [
    {
      id: "browser",
      title: "Catalog",
      mount: async (element, context) => {
        const { CatalogPanel } = await import("./panel.js");
        return new CatalogPanel(element, context);
      },
    },
  ],
};

// Separate worker entry, never imported by the browser entry.
export const myIndexer: EditorProjectIndexer = {
  id: "example.catalog",
  apiVersion: 1,
  index: async ({ entries, readDocument }) => {
    // Read only indexed documents through the host. Bound work and result size.
    return { paths: entries.map((entry) => entry.path) };
  },
};
```

## 生命周期与职责归属

工作台负责校验插件 API 版本与 ID、注册带无障碍语义的停靠标签页、接入键盘导航并恢复上次选中的面板。面板采用按需懒挂载，实例依次接收 `update(project)`、`setVisible(boolean)` 与 `dispose()`。切换项目或销毁工作台时会一并卸载所有已挂载实例；如果某个异步挂载在项目切换后才完成，宿主会直接将它销毁，不会让它接触新项目的面板容器。单个插件抛出的异常只会在该面板内显示错误提示，不影响其他工具面板；索引器同样在项目刷新与文件监听周期内隔离运行，报错或返回不可克隆数据时只记录在该插件自己的数据槽中。

面板可基于索引结果实现 `acceptsSource(project, location)`。当用户打开、切换源码标签或跳转到某处源码时，工作台会自动展开第一个匹配的插件面板（键盘焦点仍留在代码编辑器内），并向实例调用 `revealSource(location)`；当前文件不再匹配时则传入 `undefined` 取消待定选中。懒挂载面板只会收到最后一次有效位置。常规索引刷新不会强行弹开用户已关掉的面板，但新完成索引的当前文件仍能正常触发识别。插件实例必须保留未应用的表单草稿，遇到会覆盖草稿的切换需先请用户确认，旧导航的迟到回调不得冲掉当前草稿。

`EditorProject.plugins[id]` 仅承载可结构化克隆的静态创作数据或错误信息，磁盘上的源码文件始终是唯一权威数据。面板选中项、搜索词、未应用表单草稿与分栏尺寸都只留在编辑器本地，绝不写入引擎、store 或游戏存档。索引器直接复用宿主传入的有界项目文件列表，不得另起文件监听器或执行游戏代码。

UI 插件拿到的上下文仅限源码跳转、可撤销的源码编辑、有界资源 URL 和错误上报接口，不暴露通用 IPC、文件系统、终端或预览代码求值能力。每次源码编辑请求都需携带项目根目录、文档修订号、UTF-16 偏移区间和预期原文；工作台核对磁盘版本、当前模型、项目身份与偏移范围后，会将其合入单次 Monaco 撤销事务，并继续走统一的冲突检测与原子保存链路。由于改代码可能影响其他文件的引用，除非插件自己实现了跨文件改写，否则不要向用户承诺自动跨文件重构。

## 角色扩展

`@quajs/editor-character` 是首个接入这套机制的内置插件，同时包含底部面板与 worker 索引器，在宿主资源预览边界内提供静态 TS/JS 角色扫描、立绘清单表情差分预览以及源码草稿回写。静态分析范围、支持编辑的字段与单图层非合成预览限制详见[角色编辑器文档](../../packages/editor/character/README.zh-CN.md)。

改动相关能力后，请运行 core、character 与 Electron 单测、编辑器各工作区包的类型检查、UI/Electron 构建与 lint，以及 `character-plugin-smoke.mjs`、`marketplace-smoke.mjs` 和 `publishing-smoke.mjs`（若修改了服务端逻辑，还需跑 registry 单测与真实 `workerd` 冒烟测试）。角色冒烟测试结合真实 Demo 角色与隔离夹具验证草稿/撤销/保存保护、增删改查、图片解码、监听刷新、面板隐藏与切换项目清理，但不代表 Web/Native 运行时的最终立绘叠加一致性或桌面安装包签名验收。

`marketplace-smoke.mjs` 在临时项目与独立配置目录中使用真实本地 npm tarball，验证禁用脚本下的精确版本安装、动态 ESM 相对导入、样式表与索引器加载、启用/禁用/重载，以及停靠标签页的关闭与通过「视图」选择器重新打开。单元集成测试还覆盖纯 runtime 包与混合包安装，检查依赖归属字段、过期版本激活、符号链接逃逸及非法元数据。这些夹具不代表公共 npm 线上发包、Windows 包管理器行为、任意第三方包兼容性或生产环境运行时资源包信任。

## 面板停靠与视图发现

扩展贡献的面板会作为可停靠视图注册到底部工具分组（`DockWorkbench`），而资源管理器、搜索、源代码管理与故事大纲固定保留在左侧导航栏。用户可以拖动插件标签页合并或拆分分组，右键标签（或按 `Shift+F10`）调用原生的拆分、移动、最大化与关闭菜单，关闭后随时可从标题栏右上角的「视图」选择器重新打开。内置的角色浏览器、动画编辑器与配音导演台归入「编辑与创作」分类，外部插件面板归入「资源与扩展」分类。面板的临时可用条件（例如未运行预览时检查器置灰）与关闭状态分开管理，停靠布局保存在当前编辑器配置的本地存储中。

## 内置写作扩展

`@quajs/editor-novel-writer` 保留 `qua.novel-writer`，提供一个完整工作区以及由 `EditorHostPlugins` 管理的桌面宿主插件。激活流程持有按需启动的鉴权服务和隔离 preload。宿主能力仅限内置使用，npm devtools 不会获得宿主/服务激活权限。其项目上下文复用现有 worker/剧情树与静态角色索引。QS 采集包含未保存的 Monaco 文本；格式转换与保结构文本替换复用 script-compiler。新文件拒绝冲突；已有文件同时校验采集缓冲区和磁盘修订号，再应用可撤销草稿。集成契约与验证见 novel-writer skill 和 `writing-project-smoke.mjs`。
