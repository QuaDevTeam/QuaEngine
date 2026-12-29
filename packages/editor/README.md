# QuaEngine Editor

[English](README.en.md) · **简体中文**

面向 QuaEngine Web / Native 开发的独立 Electron 创作工作区，不依赖 devframe 或 VS Code 运行时。日常创作流程请先阅读 [Editor 使用手册](../../docs/content/docs/editor/index.md)（涵盖[项目与文件](../../docs/content/docs/editor/projects.md)、[工作区](../../docs/content/docs/editor/workspace.md)、[源码创作](../../docs/content/docs/editor/authoring.md)、[预览调试](../../docs/content/docs/editor/preview.md)、[生产打包](../../docs/content/docs/editor/builds.md)与[常见问题](../../docs/content/docs/editor/troubleshooting.md)）；本文档说明工程集成、内部架构与验证边界。

## 源码构建与项目创建

要求 Node.js `^22.22.2 || ^24.15.0 || >=26.0.0`（CI 使用 22.x）与 pnpm `12.30.1`。在已初始化子模块的仓库根目录依次安装根工作区与三个子模块依赖并启动：

```sh
pnpm install --frozen-lockfile
pnpm --dir packages/quaui install --frozen-lockfile
pnpm --dir packages/quaaudio install --frozen-lockfile
pnpm --dir packages/qualix install --frozen-lockfile
pnpm dev:editor
```

该命令会在启动前构建编辑器依赖、项目模板、内置便携 SDK、Novel Writer 以及 macOS 原生预览嵌入层（`dist/native-layer.node`）。在 macOS 上从源码构建编辑器本身需要 Xcode Command Line Tools 与编译报错提示的对应版本 Electron Node-API 头文件（构建和启动编辑器以及运行 Web 预览均无需 Rust）；若要运行 Native 游戏预览或执行 Native 打包，则还需安装 Rust/Cargo、系统链接器、Python 3 与 CMake，并预先构建固定版本的 Hermes AOT SDK（仓库内执行 `python3 packages/native/sdk/prepare-hermes-aot.py .local/hermes-aot`，仓库外独立项目需通过 `QUA_HERMES_AOT_SDK_DIR` 指定）。已构建完成时也可直接启动并传入项目绝对路径：

```sh
pnpm --filter @quajs/editor-electron start --project /absolute/path/to/QuaEngine/demo
```

通过「文件 → 新建项目」可在新子目录创建 Vue / QuaScript 游戏项目或 Runtime / Devtools 插件包项目（不会覆盖已有目录）。模板附带源码、配置、README 以及 `vendor/quajs` 下的本地 SDK 压缩包，可移出仓库独立使用；插件项目仅使用构建与发布操作，不展示游戏预览窗格。未打开项目时，欢迎页与命令面板均列出「最近的项目」供一键重开。

打开项目或启动预览时，工作区会自动检测项目依赖与受管工具链，提供进度、日志、取消与重试操作。缺失的 Node.js、npm/pnpm 与 Rust/Cargo 会下载到编辑器用户数据目录的 `runtimes` 下并校验官方 SHA-256，安装依赖时禁用生命周期脚本，不会改动全局工具链或 shell 配置。操作系统编译 SDK、链接器与 Hermes AOT SDK 仍需在宿主机配置。

## 开源许可与社区共建

IDE 采用 **[Mozilla Public License 2.0（MPL-2.0）](LICENSE)**，希望通过公开协作持续改进，并让对外分发的 IDE 代码改进继续可供社区使用。欢迎提交问题、修复、功能、文档和测试；参与方式见 [CONTRIBUTING.md](CONTRIBUTING.md)。

许可范围是 `packages/editor/` 下的第一方源文件，包括 8 个工作区包（`core`、`controls`、`ui`、`electron`、`character`、`animation`、`voice-studio`、`novel-writer`）与独立发版工具目录 `release`，以及对应的测试、构建脚本、配置、文档和内置 agent 指令。目录级声明见 [NOTICE](NOTICE)，各工作区包也各自附带 `LICENSE` 和 `NOTICE`。根目录的 Apache-2.0 不是这些 IDE 文件的可选许可证。

- **允许商用、修改和 Fork**。合规商业使用不是侵权；MPL 不包含禁止商用或禁止二次开发的限制。
- **对外分发时保留源码义务**。分发受 MPL 覆盖的源文件及其修改，必须遵守 MPL；分发应用、编译后的 JavaScript 或其他可执行形式时，也要按 MPL 第 3.1、3.2 节向接收者提供对应版本的受覆盖源码，并告知获取方式。
- **保护范围以文件为单位**。修改受覆盖文件，或将其中代码复制进新文件，仍受 MPL 约束。没有包含 MPL 代码的独立文件可以采用其他许可；MPL 不要求整个组合产品全部开源。
- **鼓励贡献回上游**。提交 PR 是社区倡议，不是许可义务；只在内部修改、未分发软件的服务端使用，本身也不触发 MPL 的源码披露义务。
- **保留声明并区分品牌**。不得移除 MPL 要求保留的许可和版权等声明。Fork 不得冒充官方，名称和 Logo 使用遵守 [商标政策](../../TRADEMARKS.md)。

IDE 使用的外部引擎、编译器、语言服务、项目检查器和 VS Code 扩展等共享包沿用各自许可。第三方依赖和引入的第三方代码沿用其自身许可与声明。使用 IDE 创作游戏、剧本或其他作品，不会仅因使用工具而使作品适用 MPL；若作品包含受覆盖代码，仍须遵守该代码的许可。Demo 创作素材和品牌资产另有条款，见 [LEGAL.md](../../LEGAL.md)。

发布 IDE 或其修改版时，应随包提供 MPL 文本与适用声明，并在发布说明或随附文档中提供与该发布版本一致的源码归档或固定 tag/commit 链接；修改版不能只链接未包含修改的上游源码。npm 包需保留各包根目录的 `LICENSE`、`NOTICE`，桌面发行包还需随附实际打包依赖的第三方许可。以上是说明与发布指引，具体权利义务以 MPL 正文为准。

## 桌面发行、更新频道与网络代理

编辑器的 `stable` / `beta` 发版链路独立于引擎 npm 包发布：`.github/workflows/editor-release.yml` 按目标平台原生构建桌面归档，`.github/workflows/editor-components.yml` 独立更新兼容范围内的 boilerplate 模板与 SDK runtime 组件（无需重发 Electron 主程序）。`release/config.json` 维护双向兼容范围；新建项目使用当前匹配的组件版本，既有项目保持已锁定的依赖不变。

```sh
pnpm --dir packages/editor/release install --frozen-lockfile
QUA_EDITOR_CHANNEL=stable QUA_EDITOR_VERSION=0.1.0 \
QUA_EDITOR_TARGET=macos QUA_EDITOR_ARCH=arm64 \
pnpm --filter @quajs/editor-electron build:release
```

`beta` 版本号须带预发布后缀（如 `0.1.0-beta.1`），稳定版与测试版隔离各自的应用身份、用户数据与更新缓存。两个工作流手动触发（`workflow_dispatch`）时默认 `dry_run: true`：`editor-release.yml` 在各平台运行 `build.mjs --dry-run`、核查 `dist/release-staging/check` 归档并在 macOS 上跑同标志的打包更新冒烟测试，不上传产物或创建 GitHub Release（正式通道清单也会拒绝带 `verificationOnly` 标记的演练包）；`editor-components.yml` 演练则校验两份组件归档哈希并验证兼容目录合并。完整签名与发版凭据说明见 [发版配置](release/README.md)，安装包实际发布状态见 [获取编辑器](../../docs/content/docs/editor/downloads.md)。

更新检查在启动时、每 6 小时自动执行（可通过 `QUA_EDITOR_DISABLE_AUTO_UPDATE=1` 关闭自动轮询），也可从「帮助 → 检查编辑器更新…」手动触发。下载缓存与原子替换前会完整校验 HTTPS、字节大小与 SHA-256、产品/版本/频道/平台/架构及兼容范围；用户点击状态栏更新按钮后，编辑器先保存草稿并通过关闭守卫，再由随包更新脚本替换应用并保留原用户数据目录与旧版备份。新版若未在 60 秒内完成窗口加载并返回一次性启动确认，会自动回滚至旧版并记录原因；开发模式下的 Electron 绝不会被更新器替换。

macOS 正式分发要求在 GitHub Actions 中完成 Developer ID 签名（含解包签名 `dist/native-layer.node` 与 `node-pty` 原生二进制）、Apple 公证、staple、Gatekeeper 校验及归档复验；Windows 目前尚未配置代码签名，Windows 与 Linux 当前启用构建与哈希校验，自动化平台测试暂缓。本机打包结果不等同于 CI 签名或线上发布验收。

主进程远程请求统一走 Chromium 系统代理栈；npm、pnpm、Cargo、Rustup 与 Novel Writer 子进程通过仅监听本机且带每进程令牌的代理桥按目标地址查询系统代理、PAC、绕过规则与系统 CA（仅在规则明确返回 `DIRECT` 时直连，代理失败绝不静默绕过；本机预览与写作回环端口保持直连）。

## 包职责划分

| 包名 | 职责边界 |
| --- | --- |
| `core` | 与宿主无关的项目/文档契约、预览会话、取消/停止控制器，以及可选的 `@quajs/editor-core/runtime` 游戏开发预览接入层 |
| `controls` | 共享 Lit 轻量 DOM 基类、原生表单控件适配、字段/折叠面板/空状态组件与 `--editor-*` 语义主题 token |
| `ui` | 无宿主依赖的 Lit + SCSS 工作台、Monaco 语言接入、源码草稿与撤销协调、自由停靠布局与调试面板 |
| `electron` | 隔离 preload、Node 后台 worker、带磁盘版本校验的原子保存、文件操作、受管子进程及 Web / Native 预览适配器 |
| `character` / `animation` / `voice-studio` | 内置角色浏览器、关键帧动画编辑器与配音导演台（QuaTTS 台词核对、`audio.effects.yaml` 录音音效与空间声场 / HRTF），统一输出受保护的源码草稿 |
| `novel-writer` | 隔离运行的 SvelteKit AI 写作应用、按需本地鉴权服务与保结构 QuaScript 智能回写适配器 |
| `release`（独立目录） | 独立于根工作区锁文件的桌面端多通道打包、通道清单与组件目录工具 |

高耗时的文件索引、语言服务分析与 ESLint 均在后台 worker 中运行；项目诊断直接复用 `project-inspector`、`language-server` 与 `script-compiler`，不执行任意游戏业务代码。

## 文档、静态诊断与文件资源

Monaco 支持 QuaScript 与 TypeScript 诊断、`Ctrl+Space` 补全、悬浮文档、`F12` 项目内定义跳转、`Shift+Alt+F` 格式化、`Ctrl/Cmd+Shift+Space` 参数提示及多光标编辑。编译器 AST 为同一说话角色赋予跨文件一致的对白配色，旁白、注释、选项与 `${…}` 插值保留原语法颜色；装饰器补全与参数签名读取编译器及 `quajs.language.decorators` 元数据，不臆测运行时函数签名。

后台自动检查所有已索引 `.qs` 文件及项目实际 `tsconfig.json` 的配置、语法与类型错误；当前打开的脏缓冲区提供实时诊断并覆盖该文件的磁盘诊断。若项目安装并配置了 ESLint（`eslint.config.*`、`.eslintrc*` 或 `package.json#eslintConfig`），worker 会按项目自身的解析器、规则与忽略配置检查 TS/JS 文件并以 `ESLint/规则名` 展示（无配置时跳过，缺失依赖或配置报错时提示，绝不后台自动写盘修复）。

整个编辑区复用单个 Monaco 实例并维护有界模型池（最多 24 个文档模型、24 MiB 文本预算）：仅回收已保存的非激活标签，所有未保存草稿、撤销栈与滚动位置均完整保留。磁盘外部改动时，干净标签自动同步，脏标签保留草稿并提供只读「比较差异」、二次核对磁盘版本的「保留本地并保存」以及需确认的「载入磁盘版本」；文件被外部删除或不可读时保留缓冲区并阻断保存（不提供自动三方合并或崩溃草稿恢复）。

有界文件监听合并突发变更后刷新文件树、资源、故事节点、构建目标与诊断，不会重置已打开草稿。遍历上限为 20000 个文件、1024 个目录、深度 10 层，跳过符号链接、隐藏目录、`node_modules` 与构建产物目录；触达上限后可点击「刷新项目」重扫。

资源管理器采用 22px 紧凑虚拟树（支持文件夹优先自然排序、`Ctrl/Cmd+F` 模糊过滤、键盘导航、新建/重命名/剪切/复制/粘贴/移入系统废纸篓及拖拽移动；重命名会同步已打开 Tab 路径，但不会自动改写脚本 import 或资源路径，单次复制上限 1 GiB）。全文搜索调用内置 ripgrep 扫描已保存磁盘文本，支持大小写、全词、Rust 正则与逗号分隔的包含/排除 glob（单文件上限 2 MB、结果上限 1000 条）。「资源浏览器」支持目录/类型/名称筛选、网格与列表视图、读取原图文件头（含 EXIF 旋转）展示尺寸与透明通道、音视频试听、64 MiB 以内 Live2D/Spine「动态模型」（`.model3.json`、`.moc3`、`.skel`、`.atlas` 及同目录同名配对 `.json`）元数据与图集贴图检查、双击独立大窗口预览以及跳过同名文件的安全「导入」。「故事大纲」基于编译器 AST 与静态分析展示章节、场景、选项及 `defineBootstrap` / 加载界面 / `registerScene` 启动入口，点击直达源码行列。

## 工作区布局、表单与主题

左侧活动栏切换的资源管理器、搜索、源代码管理与故事大纲组成固定导航栏（不可拖离、拆分或合并，分隔线支持拖拽、方向键微调与双击复位，`Ctrl/Cmd+B` 收起）。代码编辑器、预览、语句属性与所有工具/插件面板运行在 `DockWorkbench` 中，支持拖拽或标签右键 / `Shift+F10` 合并、拆分、最大化分组与关闭收起；标题栏右侧提供侧栏、底部面板、预览三个显隐开关以及「打开视图」选择器（按「编辑与创作」「预览与调试」「资源与扩展」「开发工具」分组检索，底部「重置布局」可恢复默认分栏且不丢失草稿、终端会话与插件实例）。资源管理器单击打开斜体预览标签（双击或编辑后固定，可在设置中关闭「预览标签页」），标题栏左箭头支持按历史光标位置后退/前进。`ui/src/app/commands.ts` 集中登记全部命令供快捷键、命令面板（与快速打开共用输入框，`>` 查命令，`:` 跳行号）、原生应用菜单（「文件 / 编辑 / 终端 / 视图 / 帮助」）与设置快捷键页复用。

「语句属性」是跟随 `.qs` 光标的独立停靠面板（早期代码/分栏/可视化三模式切换已移除）。表单可修改当前句台词、说话人、字面量/嵌套参数，并通过「添加指令…」插入切换场景、压入场景、返回上层场景、`VideoBackground` 视频背景、背景/清除背景、语音/BGM/音效/环境音、空间音频与听者朝向（HRTF）、房间混响、实时音效/清除实时音效及角色登退场/立绘/表情/位置指令。每次编辑都直接写入同一份可撤销 Monaco 草稿，绝不绕过引擎直接改写渲染器状态；复杂表达式、数组与分支选项直接回源码编写，存在语法错误时表单暂停。

工作台与内置/第三方插件统一复用 [`@quajs/editor-controls`](controls/README.md) 的 Lit 轻量 DOM 基类（`EditorElement`，通过 `render(nothing, host)` 清理根节点）、原生表单控件、`disclosure` 折叠面板、`emptyState` 空状态与底部状态栏挂载接口（`context.mountStatus`）。设置页支持检索、仅看已修改项、逐项/整体重置，涵盖 Qua / 石墨两套明暗/跟随系统配色、字体排版、「保存时格式化 QuaScript」、终端参数、控件密度、减少动态效果与恢复工作区布局；切换主题即时同步工作台、Monaco、xterm、插件与独立预览窗框，不干扰游戏画面与 Novel Writer 自身样式。

## 预览与源码定位

Web 预览调用项目的 `dev:web`（或 `dev`）脚本，在禁用 Node 权限且使用临时隔离 Chromium 分区的 `WebContentsView` 中加载本地 Vite 服务（停止预览即清空分区存储）。Native 预览调用 `dev:native`：在 macOS 上，游戏进程将 WGPU `CAMetalLayer` 注册到 `CAContext`，Electron 通过原生 `NSView` / `CALayerHost` 直接合成嵌入画面，不回读像素也不传输截图；当前仅支持 macOS 与指针点击输入，Windows/Linux 会明确报告不支持嵌入而非回退截图流。两条预览适配器均严格遵守目标隔离，不导入任何 target core，也不篡改游戏 bootstrap；切换目标前自动保存文档并关闭旧后端，运行期状态不跨端迁移。子进程 stdout/stderr 在进入「调试控制台」前做流式 ANSI 控制码清洗。

项目通过可选的 `@quajs/editor-core/runtime` 接入开发期预览协议（生产构建通过条件动态导入自动剔除）：

```ts
const preview = import.meta.env.DEV && import.meta.env.VITE_QUA_EDITOR_PREVIEW === '1'
  ? await (await import('@quajs/editor-core/runtime')).createEditorPreviewRuntime(engine, {
      baselinePoint: { sceneId: 'main', stepId: 'editor:baseline' },
      resolveFile: path => registeredScriptFactories[path],
    })
  : undefined
```

`resolveFile` 校验已注册的项目相对路径并返回在基线 checkpoint 恢复后延迟执行的脚本工厂。Web 暴露固定入口 `globalThis.__QUA_EDITOR_PREVIEW__`，Native 则通过既有 host bridge 与 pipeline 转发受限 `editor/preview/request` 意图，不开放任意 JS 求值。预览工具栏「运行起点」支持「项目默认」与「预演启动流程」（向 `VITE_QUA_EDITOR_LAUNCH` 传入 `startup`）；执行「到光标」（`Ctrl/Cmd+Alt+Enter`）或右键「运行到此行」时自动保存并传入 `script`，恢复项目基线后按单文件顺序重放到目标步骤（遇到未决分支选项会暂停等待点击，不会猜测前置章节分支变量）。

保存 `.qs` 后预览自动热重载并尝试恢复当前步骤（步骤被删或失配时回到文件开头，文件被删时退回项目启动态）：Web 端经 CDP 刷新，Native 端自动重编字节码、重打 QPK 并重启渲染进程。「在独立窗口中预览」、「全屏预览」与弹出窗顶部的「返回编辑器」均保留活跃会话；扬声器静音开关在单次编辑器会话内跨重启、切端与重载保持，不修改游戏内音量设置。

## 检查器、存储、运行时包、性能与音频工具

「检查器」通过 CDP 只读读取 Web DOM 或 Native QUI 真实层级、坐标尺寸与计算样式（虚拟化树上限 10000 节点，仅在面板可见时轮询，非完整浏览器 DevTools），属性摘要优先高亮 QuaUI 溯源属性（`data-qua-surface-key`、`data-qua-package-id`、`data-qua-slot`、`data-qua-action`）。

「存储」面板在 Web 端读取 Local/Session Storage、IndexedDB、Cache Storage 及通过 `getWebAssetMemoryEntries` 注入的渲染器资源句柄估算（不含浏览器内部缓存与 GPU 显存），在 Native 端读取引擎存档、Host 命名空间、已挂载 QPK 与内存驻留资源（绿色高亮）；接入 `editor-core/runtime` 后同时展示 `engine:scopes`、`engine:runtime-packages`、`engine:disabled-targets` 与 `engine:faults` 四张只读引擎状态表。注意开发预览默认运行在临时分区或 `MemoryBackend` 上，正式发行的独立 Native 应用才通过 `resolveNativeProductStorage` 落盘持久化。Web 预览运行中还可打开「运行时包」面板，直接向引擎派发测试 QPK 挂载/热升级、禁用/恢复、休眠唤醒/阈值驱逐、Fault Boundary 故障模拟/恢复以及 `full` / `player-safe` 上下文提取。

「性能」面板在可见时按 5 Hz 采样最近 60 秒曲线：Web 统计 `requestAnimationFrame` 频率与 JS 堆；Native 统计实际提交帧率、CPU 帧耗时与含合成/阴影/模糊通道的 Draw Calls；CPU/RSS 仅统计预览渲染进程（单逻辑核满载 100%），macOS 另读取系统级 `IOAccelerator` GPU 利用率与 Metal 分配量，缺失指标显示 `—`。

Web「场景调试」面板记录已执行对白与 `voice` / `BGM` / `SFX` / `ambient` 音频意图区间、空间方位与房间余响（如 `房间 5m/0.4s`）及实时音效当前参数（如 `音效 weak-signal signal 0.40`），支持单步、自动阅读与单句重播；开发模式下动态接入 `@quajs/renderer-web/devtools` 后可开启「拾取属性」，在画面上点击立绘/背景定位源码，或对单行纯文本对白就地内联编辑生成可撤销源码草稿（插值、富文本或多行对白自动回退至源码跳转）。

「配音导演台」除核对 `@LineId` QuaTTS 台词录音版本外，「录音音效」通过 `packages/editor/electron/src/runtime/audio-effects.ts` 在独立子进程中调用内置 `quack audio process`（因 `custom` / `command` 步骤会执行项目代码；试听输出至临时目录返回字节，批处理要求文档已保存且绝不传 `--force`，规则经 `applyEdit` 写入可撤销的 `audio.effects.yaml` 草稿并由 `@quajs/audio-effects` JSON Schema 提供补全校验）。`packages/editor/voice-studio/src/indexing/audio-plugin.ts` 仅按语法静态解析 `new AudioPlugin({ rooms, effects })`，不执行项目代码；「空间声场 / HRTF」试听与离线双耳烘焙直接复用 `@quajs/renderer-web/audio` 节点函数，与 Web 端游戏听感一致。

## 集成终端、Git、插件市场与 Novel Writer

集成终端按需懒加载 `xterm.js` 与独立 `node-pty` 服务，在项目根目录（无项目时为用户主目录）启动真实系统登录 shell（Windows 使用 `COMSPEC`），最多支持 6 个会话与 2000 行回滚缓冲，自动剔除失效的 `BASH_ENV`/`ENV`/`ZDOTDIR`，并通过解析确认背压控制内存。切换项目或退出编辑器时自动清理受管会话与子进程（脱离进程树的 daemon 除外，打包发行版需解包保留可执行的 `node-pty` 二进制与 `spawn-helper`）。终端运行在当前系统用户权限下，并非目录沙箱，会话输出不跨重启持久化。

源代码管理支持为无仓库项目执行「初始化仓库」（若已处于外层 Git 仓库内则拒绝重复初始化），活动栏徽章展示变更文件数，树形/列表视图分组呈现合并冲突、已暂存更改与工作区更改，最多保留 12 个独立于编辑 Tab 的只读 Monaco Diff Tab。切换本地分支遇到脏文档时提供「保存全部并切换」「保留草稿并切换」「取消」，磁盘未暂存改动交由常规 `git switch` 判断能否安全携带，不提供自动 stash、强制检出或远程 push/pull。

活动栏「插件」打开可停靠视图，包含「项目内」「插件市场」「发布」三个标签页：扫描 `package.json#quajs.extension` 的 `runtime` / `devtools` 声明，以禁用生命周期脚本的方式安装经 Registry 审核的精确 npm/pnpm 版本（启用 devtools 不会自动改写游戏 bootstrap；第三方代码以当前用户权限运行，Registry 规则与可选 AI 筛查并非沙箱）。直接打开独立插件包目录即可在「发布」页完成 GitHub 登录、受保护的 claim 草稿写入、暂存 tarball 文件与 SHA-512 预览、调用本机 npm 凭据/OTP 发布及 Registry 登记。详见[安装与发布插件](../../docs/content/docs/editor/marketplace.md)、[角色编辑器](character/README.zh-CN.md)、[动画编辑器](animation/README.zh-CN.md)与[编辑器插件契约](../../docs/design/editor-plugins.zh-CN.md)。

内置 `Novel Writer`（`@quajs/editor-novel-writer`）同样作为 `DockWorkbench` 可停靠视图（`home: 'source'`）运行，打开或分栏时保留左侧固定导航栏与周边停靠分组；同组切回源码只需点击「代码编辑器」标签页或从资源管理器打开文件，隐藏视图不会中断后台生成任务，数据默认存于 `~/.quaengine/novel-writer`。顶部「从 QS 改写」会抓取当前 Monaco 全文或选区（含未保存草稿）及版本快照并打开「写入项目」稿件与差异预览弹窗（关闭后可从「继续稿件」恢复）；弹窗内可直接预览应用「新建文件 / 追加到末尾 / 更新原稿」，也可点击底部「建立 AI 改写任务」将截取文本、保结构改写说明与提取到的项目设定带入新建任务表单。智能回写将源稿关联独立保存在任务的 `editor-source.json` 中，经源码锚点与变量计划保留 TypeScript、演出指令与分支结构并运行项目编译器静态检查；写作专家/对话（`deepSeekModel`）与 QS 适配（`codeModel`）可分别配置 `deepseek-v4-pro` 或 `deepseek-flash` 及各自的推理强度。详见 [Novel Writer 写作助手](../../docs/content/docs/editor/novel-writer.md)。

## 生产打包

编辑器的[应用图标](../../assets/brand/quaeditor-icon.png)采用圆脊樱花粉剧本配奶油色铅笔图案，用于窗口标题与 macOS Dock，PNG / ICNS / ICO 导出脚本见[品牌素材说明](../../assets/brand/README.md)。

从应用菜单选择「文件 → 生产打包…」（或按 `Ctrl/Cmd+Shift+B`）会先保存全部文档并停止预览，再调用项目自身的 Quack 构建管线，支持导出 Web 生产目录与当前宿主系统的桌面端 Native 应用（macOS `.app` 或 Windows/Linux `Game/` 目录）。弹窗实时展示真实阶段、资源包计数与耗时，关闭弹窗后台任务继续运行，失败时自动展开基于 `disclosure` 的语法高亮日志（保留最近 1200 行），并提供「取消打包」与「显示产物」。游戏身份、图标以及 macOS Developer ID 签名与 Apple 公证均在项目的 `qua.project.*` 中配置（未配置公证时明确标记为「跳过」而非通过）；游戏产物构建与编辑器自身发版完全独立。详见[生产构建配置](../build/quack/docs/production-build.md)与[生产打包与产物检查](../../docs/content/docs/editor/builds.md)。

## 验证与证据边界

在仓库根目录执行 `pnpm run test:editor:e2e` 会构建 Editor 与 Demo 依赖并依次驱动真实 Electron 窗口，结果与各场景日志写入 `.codex-tmp/editor-e2e/run-*/results.json`（单个场景失败后继续跑完其余所选场景，最终返回非零退出码）：

| 分组 | 覆盖场景 |
| --- | --- |
| `workbench` | 空项目、窗口与主题、停靠布局、文件导航、64 MiB 动态模型素材预览（`workbench/model-assets`）、1200+ 文件键盘导航延迟（P95 ≤ 250 ms）、全文搜索、外部修改冲突与草稿保存 |
| `authoring` | 故事大纲、语言服务与装饰器、语句属性、角色与动画插件、配音导演台与 `voice-effects` 录音音效/空间房间（需 `PATH` 中安装 `ffmpeg`）、嵌入式 Novel Writer 与回写 |
| `tools` | 集成终端、Git 暂存/分支/Diff、插件市场与发布、新建项目、更新检查及生产打包的取消、恢复与产物校验 |
| `preview` | Web 预览、独立窗口弹出与嵌回、热重载、场景调试与拾取属性、存储与运行时包面板、检查器与性能采样 |
| `native` | macOS Native 预览、实际 `CALayerHost` 嵌入表面与跨窗口交互（需安装 Rust/Cargo、Xcode Command Line Tools、预先构建 `.local/hermes-aot` Hermes SDK，并处于已解锁桌面会话；测试期间在单次运行内缓存成功编码的 QuaLix 产物，正式构建不读取该缓存） |

默认执行前四组；可按需指定分组（如 `pnpm run test:editor:e2e workbench authoring` 或 `pnpm run test:editor:e2e native`），已构建完成时可直接运行 `node packages/editor/electron/scripts/e2e.mjs <分组>`。加上 `--coverage`（例如 `node packages/editor/electron/scripts/e2e.mjs --coverage workbench authoring tools preview`）会使用 Istanbul 对 `packages/editor/ui/src` 下所有非声明 TypeScript 源码插桩，在运行目录输出 `renderer-coverage-summary.json` 与 `renderer-coverage-final.json`（仅统计通过场景；跑满默认四组时强制校验回归底线：可执行行 ≥ 84%、函数 ≥ 80%、分支 ≥ 72%）。Electron 主进程、独立编辑器插件包、Novel Writer 与各平台游戏渲染器另有各自的单测范围。

若仅修改文档，只需检查并构建独立的 `docs` 工作区并核验双语路由、搜索与导航，无需重新编译编辑器。修改运行时或界面代码后，应按影响范围执行单测、类型检查、lint、构建与对应 Electron 冒烟脚本：

```sh
pnpm --filter @quajs/editor-core test
pnpm --filter @quajs/editor-electron test
pnpm --filter @quajs/editor-core typecheck
pnpm --filter @quajs/editor-ui typecheck
pnpm --filter @quajs/editor-electron typecheck
pnpm exec eslint packages/editor
cargo test --manifest-path packages/native/Cargo.toml -p quajs_native_app --features native-window,native-audio-rodio,hermes-aot editor_preview
pnpm exec turbo build --filter=@quajs/editor-electron...
node packages/editor/electron/scripts/settings-dock-smoke.mjs
node packages/editor/electron/scripts/theme-smoke.mjs
node packages/editor/electron/scripts/controls-smoke.mjs
node packages/editor/electron/scripts/empty-states-smoke.mjs
node packages/editor/electron/scripts/visual-authoring-smoke.mjs
node packages/editor/electron/scripts/voice-effects-smoke.mjs
node packages/editor/electron/scripts/character-plugin-smoke.mjs
node packages/editor/electron/scripts/animation-plugin-smoke.mjs
node packages/editor/electron/scripts/animation-scene-smoke.mjs
node packages/editor/electron/scripts/writing-project-smoke.mjs
node packages/editor/electron/scripts/marketplace-smoke.mjs
node packages/editor/electron/scripts/publishing-smoke.mjs
node packages/editor/electron/scripts/terminal-smoke.mjs
node packages/editor/electron/scripts/git-smoke.mjs
node packages/editor/electron/scripts/scene-debugger-smoke.mjs
node packages/editor/electron/scripts/preview-tools-smoke.mjs
node packages/editor/electron/scripts/native-embedding-smoke.mjs
node packages/editor/electron/scripts/check-project.mjs demo
```

各冒烟脚本产物统一写入被 Git 忽略的 `.codex-tmp/editor-*/` 目录（发布归档安装与自更新另用 `packaged-smoke.mjs`、`packaged-update-smoke.mjs` 与 `network-smoke.mjs` 验证）。在 macOS 开发环境通过验证不代表 Windows/Linux 平台兼容性、Native 跨平台视觉一致性、未覆盖的操作系统级物理输入、在线模型生成质量或 CI 正式签名发版已完成验收。
