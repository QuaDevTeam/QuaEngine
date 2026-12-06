# 编辑器插件扩展机制

编辑器插件用于扩展创作工作台，与游戏插件、渲染器插件以及可执行的 Runtime QPK 模块相互独立。`editor-core` 定义带版本号的契约接口，且不加载任何游戏运行时。

## 包元数据与插件市场

默认插件市场为 `https://registry.quaengine.com`，由 Cloudflare Workers + D1 驱动。它仅接受已在 npm 发布且显式声明 QuaEngine 插件能力的包，tarball 仍由 npm 分发。默认采用系统审核，可选开启 TypeSafe Jev 筛查。首次发布的作者需提交一次性所有权声明并完成一次注册，后续的 `latest` 版本由 Cron 自动同步。官方徽章来自 Registry 的精确包名白名单。参见 [Registry 配置与策略](../../packages/services/plugin-registry/README.md)。

**插件 → 发布**可识别不含游戏清单的独立插件包目录，支持 GitHub 登录、受保护的所有权声明草稿、分阶段 npm/pnpm 打包、文件/完整性预览、使用本地 npm 凭据/OTP 显式发布，以及注册/审核状态说明。编辑器绝不会向 Registry 上传 npm 凭据。

内置 JSON 目录（`packages/editor/electron/src/plugins/catalog.json`）以及自定义 HTTPS JSON 目录仍可用于发现插件。可在**插件 → 目录源**中配置目录源。启用 Registry 时，即便插件是通过 JSON 目录或精确 npm 包名发现的，安装前仍要求匹配 Registry 批准的版本与完整性校验值。自定义目录不能授予官方状态。JSON 条目结构如下：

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

省略任意一项能力即可只发布另一项。`indexer`、`style` 与导出名均可选；默认先查找 `editorPlugin` / `editorIndexer`，再回退到默认导出。Devtools 入口必须使用包内相对 `.js`/`.mjs` 路径，禁止路径穿越；样式使用 `.css`。浏览器侧 devtools 必须是原生浏览器 ESM，依赖需内联打包或使用包内相对导入，编辑器不会解析裸模块导入（bare import）。请不要将 indexer 或 Node 导入混入该浏览器模块图，并将所有入口、chunk 和样式表文件一并发布到 npm tarball 中。旧版 `quajs.type: feature` 或 `plugin` 元数据仍可在本地按纯 runtime 模式发现；向 Registry 注册则必须显式声明 `quajs.extension`。官方功能包现已声明该元数据。目标核心包不属于普通插件市场扩展。

**项目内**视图列出已安装的直接项目依赖以及内置角色工具。发现过程只读取包清单，不导入游戏/项目代码。支持 npm 与 pnpm，包括继承的 pnpm workspace 配置。安装会锁定所选版本，并保留正常的 lockfile/完整性/信任检查。纯 devtools 包安装到 `devDependencies`；runtime 包或混合包安装到 `dependencies`。安装期间禁用生命周期脚本。同一时刻仅执行一个安装任务，进度、错误与取消均可观测。取消或出错可能使包管理器的部分改动留在原地，因此编辑器会刷新发现列表，而不会覆写用户的清单或 lockfile 来回滚。安装前请保存未保存的源码。

安装兼容的 devtools 会自动在当前项目中启用该精确版本。项目原有依赖需要显式点击**启用 Devtools**。外部版本变动后需要重新启用。禁用会释放面板与样式并回收资源 URL，但不会移除项目依赖。安装 runtime 插件不会改写游戏启动代码或自动激活引擎插件：请在项目常规的引擎/插件配置中配置运行时入口。Runtime QPK 分发与目标核心选择保持不变。

内置角色 UI 与索引器继续在 `ui/src/plugins.ts` 和 `electron/src/project-service/plugins.ts` 中显式注册。外部 devtools 通过带版本号的描述符加载，无需重新构建 IDE。会话 URL 仅从已启用包提供规范路径文件，附带路径/大小校验并拒绝过期项目请求。索引器运行在一次性 Node worker 中（10 秒超时、128 MiB 堆内存预算）；浏览器面板复用现有生命周期。当前每个项目最多启用 16 个外部 devtools 插件。

已安装的 devtools 是**受信任的可执行代码，并非安全沙箱**。精简的插件上下文是一层 API 边界，不能防护恶意浏览器代码或 Node 索引器。启用即以编辑器/当前用户的权限执行代码。作者必须在 `dispose()` 中清理瞬态资源；禁用无法撤销异常包产生的任意副作用。仅发现插件不会执行任何游戏源码。首个版本不宣称支持自动更新、卸载 UI 或签名应用分发。

截至实现检查时，公共 npm 源对 `@quajs/character` 和 `@quajs/plugin-sprite` 返回 404；目录中列出条目不代表其已经发布。UI 会标出不可用的 npm 版本并保持安装禁用。面向公众安装前请先执行发布流程。本地测试源的集成测试在不对外发布的前提下验证了完整安装路径。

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

工作台校验 API 版本和 ID、创建具备无障碍属性的底部标签页、将扩展面板纳入键盘导航并恢复面板选中状态。面板采用懒挂载。实例会接收 `update(project)`、`setVisible(boolean)` 和 `dispose()`。切换项目和销毁工作台时会销毁所有已挂载实例；滞后完成的异步挂载会被直接销毁，且无法访问替换后的新面板。插件异常会呈现局部错误界面，其余面板不受影响继续运行。宿主在现有的项目刷新/监听生命周期内运行索引器；索引失败和不可克隆的结果均被隔离在各插件独立的数据槽内。

面板可基于自身索引元数据声明 `acceptsSource(project, location)`。打开/切换源码标签页或跳转到源码位置时，会展开首个匹配的面板，同时不将键盘焦点移出编辑器。已挂载实例会收到 `revealSource(location)`；当活跃源码不再匹配时传入 `undefined` 以取消挂起的选择。懒挂载只接收最新位置。常规刷新不会重新打开已被关闭的面板，但新完成索引的活跃源码仍可被识别。实例应保留未应用的草稿并对破坏性选择加以保护，来自旧导航的回调不得丢弃草稿。

`EditorProject.plugins[id]` 携带可结构化克隆的创作数据或错误。源码文件仍是唯一真相来源。选中项、搜索、草稿表单输入和分栏状态留在编辑器本地，均不进入引擎/状态库或存档文件。索引器复用现有的规范化有界项目文件列表，不得启动第二套扫描器/监听器，也不得执行游戏源码来发现定义。

UI 插件仅获得源码导航、可撤销的源码编辑能力、有界图片 URL 与错误上报接口，不提供通用 IPC、文件系统、终端或预览求值 API。源码编辑请求包含项目根目录、文档修订号、UTF-16 偏移量与预期文本。工作台检查磁盘修订号、当前模型、项目标识与边界后，作为单次 Monaco 撤销事务应用修改。未保存/冲突缓冲区会被保留；保存复用现有的乐观锁与原子保存路径。修改代码可能影响引用，因此除非确实实现，插件不得宣称具备自动跨文件重构能力。

## 角色扩展

`@quajs/editor-character` 提供首个面板与 worker 索引器。它借助现有资源预览边界提供静态 TS/JS 角色发现、清单差异比对与源码编辑功能。其 README 记录了静态分析限制、支持的创作操作以及非合成图层预览说明。

运行 core/character/Electron 测试、四个编辑器包的类型检查、UI/Electron 构建、编辑器 lint，以及 `character-plugin-smoke.mjs`、`marketplace-smoke.mjs` 和 `publishing-smoke.mjs`。涉及服务端改动时还需运行 registry 测试与真实 workerd 冒烟测试。该冒烟测试使用真实 Demo 角色及隔离夹具，验证草稿/撤销/保存保护、CRUD、图片解码、监听刷新、面板隐藏与项目替换，但不证明 Web/原生运行时立绘合成对等或签名分发。

`marketplace-smoke.mjs` 在临时项目与配置文件中使用真实本地 npm tarball，验证禁用脚本下的精确版本安装、动态 ESM 相对导入、样式表与索引器加载、启用/禁用/重载以及两处原生导航菜单。单元集成测试还安装纯 runtime 包与混合包，检查依赖归属字段、过期版本激活、符号链接逃逸及非法元数据。这些夹具不证明公共 npm 发布、Windows 安装、任意第三方兼容性或生产环境运行时资源包信任。

## 导航可见性

右键点击底部标签栏或左侧活动切换栏（也支持 Shift+F10）可选择可见入口。偏好设置以稳定标签 ID 保存在编辑器配置文件的 local storage 中，涵盖动态扩展面板。隐藏当前活动项时会自动回退到另一个可见项，且至少保留一个可用入口可见。面板的临时可用状态（例如没有运行预览时的 Inspector）与用户可见性设置分开处理。键盘导航会跳过隐藏项，显式功能快捷键则会展开对应目标面板。Novel Writer 拥有独立的写作图标，Story Outline 保留树形图标。

## 内置写作扩展

`@quajs/editor-novel-writer` 保留 `qua.novel-writer`，提供一个完整工作区以及由 `EditorHostPlugins` 管理的桌面宿主插件。激活流程持有按需启动的鉴权服务和隔离 preload。宿主能力仅限内置使用，npm devtools 不会获得宿主/服务激活权限。其项目上下文复用现有 worker/剧情树与静态角色索引。QS 采集包含未保存的 Monaco 文本；格式转换与保结构文本替换复用 script-compiler。新文件拒绝冲突；已有文件同时校验采集缓冲区和磁盘修订号，再应用可撤销草稿。集成契约与验证见 novel-writer skill 和 `writing-project-smoke.mjs`。
