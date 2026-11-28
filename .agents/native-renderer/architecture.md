# 架构与包结构

## 目标

native 路线的目标不是“尽量像 Web”，而是“在 native 目标上提供与 Web renderer 同等级的可用 UI 投影能力”，同时保持：

- engine/store 仍然是唯一权威状态来源。
- QuickJS 负责运行 QS / JS / 运行时模块。
- wgpu 负责渲染。
- native runtime package 只能带内容，不带 native code。
- Web / Cocos / native 的 target core 必须完全隔离。

## 目标隔离

三套 target core 分别是：

- `web-core`
- `cocos-core`
- `native-core`

它们不是普通 game plugin，也不能放进同一个共享 preset 或 umbrella plugin array。它们只能由对应目标的 packager bootstrap resolver 创建：

- Web 入口调用 Web resolver，只贡献 Web bootstrap、Web renderer/framework adapter 和 Web 目标 renderer plugin entry。
- Cocos 入口调用 Cocos resolver，只贡献 Cocos host / renderer adapter 和 Cocos 目标 renderer plugin entry。
- Native 入口调用 Native resolver，只贡献 `@quajs/engine-native`、`@quajs/assets-native`、`@quajs/store-native`、native contracts 元数据和 Rust native app/runtime/renderer 元数据。

打包到具体 Web / Cocos / Native 项目时，核心插件接线不能借项目模板或启动壳“顺手补齐”。项目模板、startup shell、debug/release shell、installer、updater、smoke runner 和 Runtime QPK 只能消费已经 emit 且 validate 过的 active-target manifest；它们不能自己 import 当前目标 core，也不能携带其他目标 core 后过滤。核心插件只允许由当前目标 resolver 注入一次。

任何普通 game/plugin、shared preset、第三方插件 shared entry、Runtime QPK executable dependency、debug smoke 或 authoring tool 如果直接引入上述 target core adapter，都要按串线处理。正确顺序是：

1. 先选 target。
2. 再生成 `TargetCoreSelection`。
3. 再做普通 plugin / runtime package 解析。
4. 再 bundle / tree-shake。
5. 再 emit `target-bundle-manifest.json`。
6. 再在 packaging / startup 两端重复校验。

每个目标必须有自己独立的 resolver context：

- Web 打包入口只能 materialize `web-core-resolver`，不能 import Cocos 或 Native bootstrap。
- Cocos 打包入口只能 materialize `cocos-core-resolver`，不能 import Web 或 Native bootstrap。
- Native 打包入口只能 materialize `native-core-resolver`，不能 import Web 或 Cocos bootstrap。
- debug、release、updater、installer、手写 shell 和测试 fixture 都必须复用同一套 manifest validation，不能另开绕过 target isolation 的快速路径。
- `target-bundle-manifest.json` 是目标交接契约，`target`、`targetCoreResolver`、selected adapters、renderer entries、Runtime QPK executable dependencies 和 `projectGraphs` 必须同属一个 core family。

实现时不要提供一个三端共享的 `corePlugins`、`targetCorePlugins`、`bootstrapPlugins` 或 umbrella preset，然后在后续流程里按 target 过滤。Web、Cocos、Native 必须分别有自己的 resolver 函数 / resolver context，并且只有当前 resolver 能注入核心插件：

- `resolveWebTargetCore()` 只能返回 Web bootstrap、Web assets/store、Web renderer / framework adapter 和 Web renderer plugin entries。
- `resolveCocosTargetCore()` 只能返回 Cocos host / renderer adapter 和 Cocos renderer plugin entries。
- `resolveNativeTargetCore()` 只能返回 `@quajs/engine-native`、`@quajs/assets-native`、`@quajs/store-native`、native contracts 元数据和 Rust native app/runtime/renderer 元数据。

项目生成层也必须遵守同一个单向门：Web / Cocos / Native 的 template、startup shell、debug/release shell、installer、updater、smoke runner 都只能读取已经校验的 active-target manifest。它们不能导入任何 target core adapter，也不能把当前 active core 再声明一次。核心插件只能从 packager resolver 进入 post-bundle graph；非 `post-bundle` 的 `projectGraphs` 必须保持平台无关。

普通插件、第三方插件和 Runtime QPK 只能消费已经选好的 `TargetCoreSelection`，不能再追加或覆盖 target core。即使某个 shared helper 只是为了“统一处理三端”，也只能处理 target metadata / schema 数据，不能 import inactive target bootstrap entrypoint 或把 inactive core adapter 放进依赖图。

建议把目标选择实现成“单向门”：

1. packager 入口根据 `target` 创建唯一 `TargetCoreSelection`。
2. active target resolver 依据该 selection 注入目标私有 bootstrap adapter。
3. ordinary plugin resolver 只能接收 selection 的只读结果，并在解析前调用 `validateOrdinaryPluginListTargetIsolation`。
4. renderer entry selector 只 materialize active target entry；inactive entry 只能保留在 manifest metadata 中。
5. bundle 后的 dependency graph 和 `target-bundle-manifest.json` 再次调用 `validateTargetBundleManifest`。

这条链路不能有返回三端全集的中间层。`resolveAllTargetCore()`、`corePluginsByTarget` 先枚举全部目标再过滤、或者通过 barrel export 同时暴露 Web / Cocos / Native bootstrap 的实现，都应该被代码审查和 fixture 测试当作串线风险拒绝。

打包到 Cocos、Web、Native 项目时，核心 bootstrap 插件不能串线：

- Web artifact 只能包含 Web core resolver、Web assets/renderer/framework adapter。
- Cocos artifact 只能包含 Cocos host/renderer adapter。
- Native artifact 只能包含 `engine-native`、`assets-native`、`store-native`、native contracts 元数据和 Rust native app/runtime/renderer。
- 普通 game/plugin 解析只能消费已经选好的 `TargetCoreSelection`，不能拿一个三端全集再靠运行时过滤。
- 普通 game/plugin 列表必须先通过 `validateOrdinaryPluginListTargetIsolation`。Quack 打包入口、CLI `--plugin`、generated resolver 和 loaded plugin 阶段应分别使用 `assertQuackPluginReferencesTargetIsolation` / `assertLoadedQuackPluginTargetIsolation`。任何 Web / Cocos / Native target core 根包或子入口都不能出现在 `plugins`、shared preset 或 generated resolver 里。普通 plugin reference 如果同时带 `specifier` 和 `packageName`，两个字段都要归一化检查，不能让安全的 `packageName` 掩盖 `specifier` 里的 target core subentry，反过来也一样。
- Runtime QPK 可声明多端 compatibility metadata，但 active artifact 只能评估当前 target block；QPK 不允许声明或携带任何 target core executable dependency。
- 第三方 plugin manifest 必须通过 `validateTargetPluginManifest`：shared entry 只能 import 平台无关逻辑，active target entry 只能 import 本 target core，inactive target entry 不能 eager 进入产物。
- target-specific renderer plugin entry 也属于目标隔离面：Web renderer subentry 不能进入 Cocos/Native，Cocos renderer subentry 不能进入 Web/Native，Native capability / bridge entry 不能进入 Web/Cocos。进入 `target-bundle-manifest.json` 的 app renderer entry 和 Runtime QPK renderer entry 必须显式声明 `target`，缺失 `target` 或声明为其他目标都要失败，不能靠包名猜测或运行时过滤。
- 所有 target bundle reference、plugin import reference、Runtime QPK executable/renderer reference 都要同时校验 `specifier` 和 `packageName`；不能让一个普通包名字段遮住另一个字段里的 Web/Cocos/Native target core 子入口、query/hash-suffixed bundler specifier、Windows/backslash 路径、`node_modules` 路径或 pnpm `.pnpm` store 路径。
- `target-bundle-manifest.json.projectGraphs` 要记录 project-template、startup-shell、debug/release-shell、smoke-runner、installer、updater、dev-server 和 post-bundle graph。非 `post-bundle` graph 只能包含平台无关依赖，不能重新声明任何 target core；`post-bundle` graph 可以包含 active core family，但必须拒绝 inactive target core。
- 最终 `target-bundle-manifest.json` 必须通过 `validateTargetBundleManifest`；Web、Cocos、Native 的 debug/release、installer/updater、手写 shell 和 CI fixture 都不能跳过这一步。
- release artifact 的依赖图检查必须发生在 bundle / tree-shake 之后，防止源码层过滤正确但产物里残留其他 target core 子入口。

这里的“不能串线”要落实到项目生成边界，而不只是 manifest 字段：

- Web 项目生成器只能消费 Web resolver 写入的 manifest；生成模板、dev server、PWA/installer/updater 配置都不能自行 import 或声明任一 target core。
- Cocos 项目生成器只能消费 Cocos resolver 写入的 manifest；Creator 接线、native host bridge 配置和调试入口不能自行 import 或声明任一 target core。
- Native 项目生成器只能消费 Native resolver 写入的 manifest；Rust app manifest、QuickJS bootstrap、native installer/updater 和 renderer smoke 不能自行 import 或声明任一 target core。
- 三端项目模板、starter、debug shell、installer、updater、smoke runner 和 Runtime QPK 都不能先携带 Web / Cocos / Native core 全集再按 target 过滤。核心插件只能由当前目标 resolver 注入一次；只要模板或壳层自己 import、声明、合并或过滤任一 target core，就按打包串线失败处理。
- Runtime QPK、普通插件和第三方插件 target entry 不能作为“补齐缺失 core 插件”的逃逸口。它们只能声明兼容性和平台无关逻辑，不能安装任一目标 bootstrap。
- post-bundle graph 必须同时检查目标项目模板生成物和 app runtime graph。只检查 package manifest 不够，因为串线可能来自模板、调试壳、installer/updater script 或 generated resolver。

开发者在新增能力时，如果它需要三端支持，应该分别新增或更新 Web entry、Cocos entry 和 Native entry，并分别走对应 resolver；不能新建一个包含三端核心插件的 shared preset，再让打包参数决定启用哪一端。

打包产物必须把这条规则当作 release blocker，而不是普通 warning：Web、Cocos、Native 三类核心插件只能由各自目标 resolver 注入一次，不能在项目配置、普通插件列表、shared preset、Runtime QPK、renderer entry、installer/updater manifest 或 debug shell 里二次声明。任何产物只要同时出现两个 target core family，就必须终止打包；不能依赖运行时分支、tree-shaking 预期或手动约定来“稍后排除”另一端核心插件。

### 三端核心插件隔离矩阵

| 打包目标 | 必须选择 | 必须排除 | 失败条件 |
| --- | --- | --- | --- |
| Web | `web-core-resolver`、Web assets / renderer / framework adapter | Cocos host / renderer、Native engine/assets/store/runtime/renderer | 任一 Cocos / Native core 根包或子入口出现在 bootstrap、普通插件、renderer entry、Runtime QPK dependency、bundle graph 或 manifest |
| Cocos | `cocos-core-resolver`、Cocos host / renderer adapter | Web assets / renderer / framework adapter、Native engine/assets/store/runtime/renderer | 任一 Web / Native core 根包或子入口出现在 bootstrap、普通插件、renderer entry、Runtime QPK dependency、bundle graph 或 manifest |
| Native | `native-core-resolver`、`@quajs/engine-native`、`@quajs/assets-native`、`@quajs/store-native`、Rust native app / runtime / renderer | Web assets / renderer / framework adapter、Cocos host / renderer | 任一 Web / Cocos core 根包或子入口出现在 bootstrap、普通插件、renderer entry、Runtime QPK dependency、bundle graph 或 manifest |

隔离检查必须覆盖五个阶段，不能只在源码 metadata 上通过：

1. bootstrap selection：`validateExclusiveTargetBootstrap` 保证只有一个 target core family。
2. ordinary plugin resolution：`validateOrdinaryPluginListTargetIsolation` 拦截 shared preset、普通 `plugins` 和 generated resolver 中的 target core 根包或子入口。
3. plugin entry selection：`validateTargetPluginManifest` 只允许 active target entry 进入依赖图，shared entry 必须保持平台无关，inactive target entry 不能 eager。
4. post-bundle graph：bundle / tree-shake 后重新扫描 `specifier` 与 `packageName`，先把 subentry、`npm:` specifier、`?query` / `#hash` 后缀、Windows/backslash 路径、`node_modules` 路径和 pnpm `.pnpm` store 路径归一到 package root，再防止其他 target core 带入 release 产物。
5. startup / Runtime QPK：`validateTargetBundleManifest` 和 runtime startup 重复校验 target、resolver、selected adapters、renderer entries、Runtime QPK executable dependencies 与 active target 一致；Runtime QPK 的非 active target compatibility block 只能是 metadata。

native 包装必须始终通过：

- `@quajs/native-contracts`
- `@quajs/engine-native`
- `@quajs/assets-native`
- `@quajs/store-native`
- Rust `quajs_native_runtime`
- Rust `quajs_wgpu_renderer`
- Rust `quajs_native_app`

`@quajs/assets-native` 的 cache root 是 native host storage prefix，不是文件系统路径或 URL。打包器 / host 配置只能传安全的包内逻辑 namespace：允许多段 `profiles/player-a/cache` 这类 forward-slash 前缀，首尾 `/` 可以被规整掉，但必须拒绝空段、`.`、`..`、反斜杠、URL 和 URI scheme，避免 `clearAll()` / prefix cleanup 误删其他 native storage 命名空间。`@quajs/store-native` 的 list / prefix clear 操作同样依赖 host `listStorageKeys`，没有该能力时必须显式失败。

## 建议的 `packages/native` 结构

```text
packages/quaui/             # TSX, QSS, layout and surface rendering
packages/native/
  Cargo.toml
  crates/
    quajs_native_runtime/
    quajs_wgpu_renderer/
    quajs_native_app/
  contracts/
  engine-native/
  assets-native/
  store-native/
  language-server/
  vscode/
  benchmarks/
  test-fixtures/
```

当前仓库里已有 native contracts / adapters、native LSP、VSCode extension、authoring benchmark、共享 `test-fixtures` 和三个 Rust crate。后续跨 TS/Rust 的 renderer fixture 继续放在 `packages/native/test-fixtures/*`，不要塞进 `packages/build/*` 或现有 QuaScript 工具链。

## Runtime 分层

### 1. Native app

`quajs_native_app` 是宿主入口，职责是：

- 读取 `target-bundle-manifest.json`。
- 校验 `target`, `profile`, `platform`, `bundleId`, `version`, `buildNumber`, `icon`。
- 校验 native renderer package / version / backend / declared backendVersion / capability ids / capability hash 与 host info 一致。
- 通过 `quickjs_runtime_version()` 写入 `QuaNativeHostInfo.runtime.quickjsVersion`；未安装真实 QuickJS evaluator 的 build 明确报告 `unsupported`，不能留下 `pending` 占位或伪造真实引擎版本。
- 组装 QuickJS host 和 wgpu renderer。
- 在启动前再次确认 target bootstrap 没有混入其他 family。
- 复验 `target-bundle-manifest.json.projectGraphs`：非 `post-bundle` 图不能声明任何 Web / Cocos / Native target core，`post-bundle` 图只能包含 active native core family，不能残留 Web / Cocos core。
- 可选读取 `QUA_NATIVE_RENDERER_SMOKE_FRAME` 指向的 projection JSON 文件，使用 `NullNativeRenderBackend` 跑一次 `NativeRendererJsonFrameInput` smoke frame，验证 native app 到 renderer JSON facade 的宿主接线；如果设置 `QUA_NATIVE_RENDERER_SMOKE_BUDGET`，则读取预算 JSON 并对 missing / fallback / declarative memory / audio / total memory 等指标做上限门禁。这只用于 debug / CI smoke，不是动态包 native code 入口，也不能加载 Web/Cocos/native target core bootstrap 列表。
- 在启用 Cargo feature `native-window` 且设置 `QUA_NATIVE_RENDERER_WINDOW_SMOKE=1` 时，打开一个 `winit` 窗口，创建真实 `wgpu::Surface`，通过 `create_real_wgpu_surface_target` 选择 adapter / device / queue 并配置 surface，然后用 real `WgpuNativeRenderBackend` 渲染已解析 projection JSON 并尝试 present。`native-window` 会启用 `image-decode`，并通过内存 `NativeHostApi` 提供默认 fixture 需要的 `ui/panel.png` / `ui/poster.png` bytes；window smoke 使用 `render_json_frame_with_host_texture_lifecycle_sync` 先完成 JSON facade 校验、frame host cleanup、pending texture discovery、real WGPU decode/upload、成功上传后的 prepared frame 重提交，再按产品 loop 顺序执行 mounted-bundle lifecycle sync。smoke 会处理基础 resize / scale-factor 事件：重新执行 `configure_wgpu_surface_for_native_renderer`，再通过 `resize_target_from_surface_config` 同步 offscreen target，并在 JSON 报告里输出 `resizeCount` 与最后一次 resize 的物理尺寸。smoke 也会把 `winit` cursor / mouse input 转成 native pointer event，且在默认 fixture 上执行一次 deterministic pointer probe，验证已解析 UI 命中测试可以通过 `NativeHostApi` 发出 `NativeRendererIntent`；报告包含 `pointerEventCount`、`pointerDispatchCount`、`pointerIntentEmitCount`、`pointerProbeCount` 和 `pointerLastIntentType`，也包含 `textureLifecycleSyncCount`、`textureLifecycleInitialSyncCount`、`textureLifecycleTrackedPackageCount`、`textureLifecycleReleaseAttemptCount`、`textureLifecycleReleasedPackageCount` 和 `textureLifecycleTextureCleanupErrorCount`。present acquisition 返回 `Lost` 或 `Outdated` 时，smoke 会按当前窗口尺寸重新配置 surface / backend target，记录 `surfaceRecoveryCount`，并请求下一次 redraw。输出 `Qua native window smoke json: ...`，其中 `textureUploadUploadedCount` / `textureUploadResubmitCount` 是本次 smoke 的累计真实上传指标，`textureUploadAlreadyResidentCount` / `textureUploadPendingRequestCount` 是最后一帧的资源状态；`presented=false` / `OccludedAfterRetry` 表示 window/surface/offscreen render 已跑通，但当前 OS 会话没有给出可 present 的可见 swapchain texture，不能当作真实 swapchain present 已验证。这个路径只用于 smoke，不是产品级持续 frame loop，也不能加载 Web/Cocos/native target core bootstrap、普通插件、Runtime QPK executable dependency、文件系统/网络资源或 native payload。

### 2. QuickJS runtime

`quajs_native_runtime` 负责：

- QuickJS 宿主。
- 模块注册、命名空间 registry、释放和摘要。
- host API / pipeline bridge。
- 运行时模块加载约束。
- 资源受限执行环境。
- 当前没有真实 QuickJS evaluator backend 时，受限桥会返回结构化 `UnsupportedRuntime`，host info 的 `quickjsVersion` 同步报告 `unsupported`。

### 3. wgpu renderer

`quajs_wgpu_renderer` 负责：

- stage layout / safe area / logical coordinate projection。
- 纹理、字体、视频 poster/fallback、输入事件、资源账本。
- UI surface 的绘制和命中测试。
- 当前文本路径对普通 ASCII、常见 UI 标点、unsupported non-whitespace glyph 的逐字符 solid fallback block、normal / italic font style、已解析 native `text-align` / `white-space` / `text-overflow` 子集，且 `text-decoration` 为 `none` / `underline` / `line-through` 的 Text / RichText / Button label 生成确定性的内建 bitmap TextAtlas fallback；real WGPU 路径会采样内建 atlas texture 来绘制 atlas glyph、unsupported-glyph solid mask 和 solid decoration mask。`pre` / `pre-wrap` 的连续空白会保留，bitmap 路径使用 bitmap glyph 宽度做换行，`clip` / `ellipsis` 会做确定性裁剪和省略号 marker。它还不是真实 CJK 字形渲染、font shaping、bidi、字体 fallback 或字体资源 rasterization 后端，更复杂 typography 仍可能需要 placeholder geometry 或未来文本后端。
- pointer press/release 解析后可通过调用方传入的 `NativeHostApi` 发出 `NativeRendererIntent`，再由 native host / engine bridge 进入既有 pipeline；renderer 自身不持有 host，也不引入第二事件总线。
- projection DTO 提供 camelCase JSON serde 边界，供 native app / QuickJS bridge 输入已解析的 view、QUI/QSS style、stage layout 和 media/audio projection；组件 kind 保持 QUI registry 名称，如 `Box`、`Text`、`Button`。
- `NativeRendererJsonFrameInput` 是 native app / QuickJS bridge 的薄 JSON facade：只接收已解析的 `layout`、`container`、`view`，解析失败返回结构化 parse error，渲染失败和 audio backend 失败分开上报；它复用 `prepare_frame` / `prepare_and_render` / audio apply 路径，不引入新的 renderer 状态。
- JSON facade 必须在 serde 默认值生效前要求顶层 `view` 显式存在。native app / QuickJS bridge 不能把 `{}`、只有 `layout` 或只有 `container` 的输入静默解释为空 projection frame，否则会掩盖 engine projection 丢失并错误推进 renderer revision。
- JSON facade 要防御性拒绝 bridge 传入的不安全 stage 输入：`layout.width/height` 与 `container.width/height` 必须是有限正数并在 native logical limit 内；`aspectRatio/minAspectRatio/maxAspectRatio` 必须是有限正数并在上限内；`minAspectRatio` 不能大于 `maxAspectRatio`；`devicePixelRatio` 必须是有限正数并在上限内；safe-area inset 必须是有限、非负且不超限。内部 `resolve_stage_layout` 可以继续对直接 Rust 调用者做保守 fallback / normalization，但 JSON bridge 不能把 malformed app / QuickJS 输入静默修正后继续入帧。
- JSON facade 要防御性拒绝已解析 UI projection 中的不安全几何值，例如非有限 `bounds.x/y/width/height`、负尺寸、超出 native logical limit 的坐标/尺寸和超限 `scrollOffsetX/Y`。这只是 resolved projection guard，不能演变成 Rust 侧 QUI/QSS parser、selector/cascade 或 renderer-owned layout state。
- JSON facade 也要拒绝已解析 UI style 中的不安全数值，例如越界 opacity、越界 `backgroundPosition`、负数或超限的 `borderWidth` / `fontSize` / `lineHeight` / `padding` 等。这同样只是 resolved projection guard；Rust 不应通过 clamp 或 fallback 去重新解释 malformed QSS 输出。
- JSON facade 还要要求已解析图片资源显式携带 `assetType`，包括 dialogue avatar、UI node `image` 和 UI style `backgroundImage`。Rust DTO builder 可以继续为了内部测试默认 `images`，但 native app / QuickJS bridge JSON 不能把缺失 `assetType` 的资源静默变成 `images:*` resource id，否则会掩盖 compiler / tooling 没有输出完整 resolved projection 的问题。
- JSON facade 还要要求已解析 dialogue projection 显式携带 `visible` 和 `mode`。Rust DTO builder 可以继续为了内部测试默认 visible / `say`，但 native app / QuickJS bridge JSON 不能把缺失的 dialogue 可见性静默解释成显示对话，也不能把缺失 `mode` 的 dialogue 静默当作 `say`，否则会掩盖 engine / compiler 没有输出完整 projection，并可能改变隐藏/显示或 narration/say 的渲染语义。
- JSON facade 还要要求已解析 choices projection 显式携带 `view.choices.visible`、`view.choices.choices` 和每个 choice 的 `enabled`。Rust DTO builder 可以继续为了内部测试默认 visible / enabled，但 native app / QuickJS bridge JSON 不能把缺失的选择集可见性、选项数组或可点击状态静默解释成可见且可点击。
- JSON facade 还要要求已解析 character projection 显式携带每个角色的 `visible`。Rust DTO builder 可以继续为了内部测试默认 visible，但 native app / QuickJS bridge JSON 不能把缺失的角色可见性静默解释成显示角色。
- JSON facade 还要要求已解析 UI projection 显式携带 `view.ui.visible`。Rust DTO builder 可以继续为了内部测试默认 UI visible，但 native app / QuickJS bridge JSON 不能把缺失的 UI 可见性静默解释成显示 overlays。
- JSON facade 还要要求每个已解析 `UiSurfaceNodeProjection.visible` 显式存在。`@quajs/quaui/compiler` 在没有 QUI `show` 或 QSS `display` / `visibility` 覆盖时必须输出 `visible: true`；native app / QuickJS bridge JSON 不能让 Rust serde 默认把 malformed QUI/QSS surface node 静默解释成可见 UI。
- JSON facade 还要拒绝已解析 UI text 中的不安全 payload，例如超过 native text payload 上限或包含不支持的控制字符。`UiSurfaceNodeProjection.text` 会进入 button / text draw params 和后续 glyph layout，因此必须在 frame preparation 前失败；这不是 QUI content model、文本插值、本地化或 rich text authoring 语义校验，那些仍然属于 TS compiler / LSP。
- JSON facade 还要拒绝已解析 dialogue / rich-text 中的不安全文本 payload，包括 plain text、speaker text、span text 以及 `rich_text_to_plain_text` 合并后的总字节数。它们会进入 `TextDrawParams` 和后续 glyph layout，因此必须在 frame preparation 前失败；dialogue authoring policy、本地化、插值和 rich-text syntax 仍然属于 engine/compiler/tooling。
- JSON facade 还要拒绝已解析 UI intent metadata 中的不安全 key 和超限 payload。metadata key 复用 native dispatch identifier 规则，metadata payload 需要限制 entry 数、字符串大小、总估算字节、array/object fanout 和嵌套深度，因为它会进入 `NativeRendererIntent.payloadJson` 并交给 native host / `@quajs/engine-native` 桥接；这只是 resolved payload guard，不能变成 Rust 侧业务 action parser。
- JSON facade 还要要求已解析 UI intent 显式携带 `event`。Rust DTO builder 可以继续为了内部测试默认 `ui/intent`，但 native app / QuickJS bridge JSON 不能把缺失 `event` 的 intent 静默变成 `ui/intent`，否则会掩盖 compiler / tooling 没有输出 renderer event envelope 的错误。
- JSON facade 还要拒绝已解析 z-order 字段中的不安全值，例如背景层 `zIndex`、角色 `layer`、UI overlay / scene overlay 的 `stackPriority` 和 `zIndex`、UI surface node `zIndex`。这些值会进入 overlay 排序、render graph z ordering、hit testing 和 command generation，必须在 frame preparation 前保持在 native renderer 上限内；内部 render graph 排序可以使用 saturating arithmetic 做防线，但不能把 malformed bridge JSON 靠 saturation 当成有效输入。
- JSON facade 也要拒绝已解析 dialogue / rich text style 中的不安全数值，例如非有限、小于等于 0 或超出上限的 `fontSize` / `lineHeight`。这些值会进入文本 draw params 和字体资源规划上下文，不能让 malformed resolved projection 靠默认字号 / 行高 fallback 继续入帧。
- JSON facade 还要拒绝已解析 background / video projection 中的不安全数值，例如非有限或超出上限的背景 `x/y`、负数或超限 `width/height`、小于等于 0 或超限的 `scale`、超限 `rotation`，以及超出 `0..=1` 的背景 / layer / video `opacity`。背景、背景层和视频的 `origin` 字符串也必须是已解析 native origin 子集：`left|center|right`、`top|center|bottom` 或 `0%..100%` 百分比的一/二轴组合；URL、路径、traversal、URI scheme 和越界百分比必须在 frame preparation 前失败。这只保护背景布局、image/layer transform 和 video poster/fallback 投影输入，不能把 Rust 变成 QSS parser，也不能把 malformed projection 通过 clamp 当成有效输入。
- JSON facade 还要拒绝已解析 character projection 中的不安全数值，例如非有限或超出上限的角色 `position.x/y`、`xPercent/yPercent`、负数或超限 `width/height`、小于等于 0 或超限的 `scale`、超限 `rotation`，以及超出 `0..=1` 的角色 `opacity`。这只保护 character draw command planning 和资源账本输入，不能把 malformed projection 通过 layout fallback 当成有效输入。
- JSON facade 还要拒绝已解析 audio projection 中的不安全数值，例如非有限或超出 `0..=1` 的 track `volume`，以及超出 native renderer 限制的 `bufferCpuBytes` / `streamCpuBytes` / `handleCpuBytes` 内存估算。这些值会进入 audio backend command planning、资源账本、内存指标和 package unload blocker，因此必须在 frame preparation 前失败；这不代表 native 已具备真实音频播放 capability。
- JSON facade 还要要求 native audio track 显式携带 `assetType`、`loadMode` 和 `playbackState`。Rust DTO builder 可以继续为了内部测试默认它们，但 native app / QuickJS bridge JSON 不能把缺失 `assetType` 的 `voice` / `sfx` / `ambient` track 静默变成 `bgm` resource，不能把缺失加载策略静默当作 `buffered`，也不能把缺失播放意图静默当作 `playing`。
- JSON facade 还要拒绝 Web/audio projection alias 混入 native bridge JSON，例如 `assetKey`、`state`、`loop`、`playing`。native 已解析输入必须使用 `assetName`、`playbackState`、`looped` 等 native projection 字段；不能让 serde 忽略未知字段后靠默认值继续渲染，也不能在 Rust 侧把 Web 字段重新解释成 native 语义。
- 背景 media origin 只消费 TS compiler / LSP 已解析通过的投影字符串，支持关键字和 `0%..100%` 的单轴 / 双轴百分比 origin（例如 `25%`、`25% 75%`、`top 25%`、`right 75%`）。Rust 侧不能因此增加 QSS selector、cascade、invalid value 诊断或 fallback 语义。
- renderer smoke 路径必须继续使用已解析 projection JSON；不得把 QUI/QSS authoring parser、普通 plugin resolver、Web/Cocos/native target core resolver 或 Runtime QPK executable dependency 加进 `quajs_native_app` smoke。
- 只消费 resolved QUI/QSS / capability data。

### 4. TS bridge

`@quajs/engine-native` 负责：

- native host info 读取。
- runtime package compatibility guard。
- restricted runtime module loader。
- trust policy / signature verification。
- host 与 engine 的桥接。
- native renderer intent bridge：把 Rust `NativeRendererIntent` 的 `choice/select` 转成 `USER_CHOICE_SELECT`，把 `ui/intent` 保留为通用 UI intent，并只对约定的 `open` / `close` / `update` action 转成现有 UI overlay request 事件。

## 动态包策略

动态小包的边界要明确：

- 允许：`qs`、`js`、`qui`/`qss` 编译产物、tokens、images、fonts、audio、video、json 等资源。
- 不允许：任何 native code。
- 不允许：dylib / so / dll / framework / bundle / WASM-native bridge / shell / FFI / Rust callback。

这意味着 runtime package 的可变性只存在于内容层，不存在于 native 功能层。

`@quajs/native-contracts` 的 runtime package guard 需要在 QuickJS 评估前统一扫描动态包中的资源引用：

- 显式入口：`scripts`、`scenes`、`plugins`、`storeMigrations` 的 `assetName` / `module` / `variants`。
- Quack bundle manifest：asset `name` / `path` / `relativePath` 以及 variant 对应字段。
- 动态 UI / media / resource metadata：只在资源语义字段里递归收集引用，例如 `assets`、`resources`、`surface`、`style`、`tokens`、`qui`、`qss`、`audio`、`video`、`image`、`poster`、`fallbackImage`、`assetName`、`module`、`path`、`relativePath`、`src`、`name`、`url`、`uri`、`href`。

这些引用必须拒绝空值、只有 query/hash suffix 的值、远程 URL、URI scheme、绝对路径、Windows/backslash 逃逸、`..` traversal 和 native payload 后缀。普通 compatibility 字符串不进入资源引用集合，例如 `packageName`、`versionRange`、`capabilities`、`capabilityIds`、`qssFeatures`、`quiComponents`，避免把能力声明误判成资源路径。

`@quajs/engine-native` 的 restricted runtime module loader 还要在读取 QuaAssets 前重复做 defense-in-depth 校验：动态模块 `assetName` 和 variants 中的 `assetName` / `module` 只能是包内相对 JS module asset，必须拒绝空值、只有 query/hash suffix 的值、反斜杠路径、绝对路径、URL/URI scheme、`..` traversal、非 JS 资源和 native payload 后缀。即使 trust policy 已经在激活前跑过，loader 也不能把不安全引用交给 asset lookup 或 Rust QuickJS evaluator。

## 兼容性与版本

native 兼容性要分三层：

1. `target-bundle-manifest.json` 的 target / profile / platform / resolver / app metadata。
2. `NativeHostInfo` 的 renderer package / version / backend / capability hash。
3. runtime package 的 native compatibility metadata。

第三方 plugin / runtime package 需要显式声明：

- native renderer package / version range
- required / optional capability ids
- required / optional asset kinds
- required / optional QSS features
- required / optional QUI components
- `nativeCode: false`

动态 UI 小包、native menu / overlay package 和第三方插件的 native renderer entry 应优先用 `createNativeUiSurfaceCompatibility` 生成 compatibility block。这个 helper 从实际 `native-wgpu.ui.surface@1` capability metadata 派生基础 UI surface 能力，并固定补齐 `qui`、`qss`、`tokens` 和 `nativeCode: false`，避免手写 metadata 漏掉声明或误声明尚未实现的 `native-wgpu.audio@1`。

当输入已经是 analyzed QUI / QSS 文档时，包构建器应使用 `@quajs/native-contracts/ui` 的 `createNativeUiSurfaceCompatibilityFromDocuments`：

- 从 QUI component tree 收集 `quiComponents`。
- 从 QSS declaration 收集 `qssFeatures`。
- 从 QUI `src` / `image` 和 QSS `background-image: asset(...)` 收集 `assetKinds`。
- 再委托 `@quajs/native-contracts` 生成最终 compatibility block。

这个派生 helper 只能依赖平台无关 contracts，不得 import Web/Cocos/native bootstrap 或 runtime adapter。它不会自动声明 `native-wgpu.audio@1` 或真实 video playback capability；音视频只能在调用方明确传入已实现且 host capability 已公开的 optional / required capability 后出现。

host 侧版本和 capability 以 signed native build 为准，QPK 不可覆盖。

## 打包与发布

### 目标优先级

1. macOS
2. Windows
3. Linux

### 输出隔离

debug / release 必须分开；release 还要再按版本分开。推荐目录类似：

```text
dist/native/
  debug/<version-buildNumber>/<platform>/
  release/<version-buildNumber>/<platform>/
```

`createQuaProjectNativeArtifactPlans` 会把 `targets.native.app.version` 和 `buildNumber` 规整成 plan 级 `versionSegment`，并用 `outputDir/profile/versionSegment/platform` 生成 `artifactDir`。后续签名、加固、release immutability、更新通道 metadata 和分发产物都应使用这个字段，而不是从路径字符串里反向解析版本。

### 需要写入的元数据

- app bundleId / appId
- app version
- buildNumber
- icon
- profile
- platform
- target renderer version
- renderer backend
- capability ids
- capability manifest hash
- targetCoreResolver

### 平台重点

- macOS: `.app` / `.dmg` / `.zip`，`icns`，签名与 notarization。
- Windows: `.exe` / `.zip` / installer，`ico`，签名与 publisher metadata。
- Linux: `.AppImage` / `.deb` / `.rpm`，desktop entry 与 PNG icon sizes。

## 内存与 media

resource ledger 需要单独统计：

- QuickJS heap
- UI AST / QSS style IR / tokens
- textures / glyph atlas
- texture upload sync: pending / resident / orphaned resident texture ids from backend snapshots
- host texture sync: pending request -> mounted bundle candidate -> package-relative asset bytes -> WGPU upload sink, with owner / required package provenance preserved for resident texture memory and unload checks; package-scoped requests must fail as missing when no mounted bundle matches owner/required package candidates, rather than falling back to unscoped host asset reads
- orphaned resident texture cleanup: host texture sync must pass `NativeRendererFrameResult.texture_upload_sync.orphaned_resident_resource_ids` to the upload sink release hook; the real WGPU sink releases decoded resident textures through `release_decoded_texture`, invalidating sampler cache entries, and release failures must be reported as texture sync errors rather than silently ignored
- host cleanup texture release: package release / renderer clear paths should use `release_package_resources_with_host_texture_cleanup` / `clear_renderer_with_host_texture_cleanup` or their audio-teardown variants in `quajs_native_app::texture_sync`; these helpers call the renderer release/clear API first, then pass returned `NativeRendererHostCleanupRecord` entries through `sync_texture_releases_from_host_cleanup`. The sync step may release only `Texture` and `DecodedImage` records through the upload sink release hook, report missing already-cleared texture handles as non-fatal, and ignore declarative/UI/resource records such as `UiAst`, `QssStyle`, and `TokenTable` instead of treating them as GPU textures. Package unload blockers must continue to come from renderer state; blocked package release must not clean resident texture handles.
- mounted bundle lifecycle texture cleanup: `NativeTextureBundleMountRegistry` stores the last host-observed runtime package bundle set from `NativeHostApi::list_mounted_bundles`, and `sync_mounted_texture_bundle_lifecycle_from_host` compares it with the current host set. First sync establishes a baseline only; later host unmounts call renderer package release plus host texture cleanup for removed packages. Packages blocked by active renderer unload guards remain tracked so later lifecycle syncs retry instead of dropping resident texture handles. Product frame loops should prefer `render_frame_with_host_texture_lifecycle_sync`, which runs `render_frame_with_host_texture_sync` first and only then runs mounted-bundle lifecycle cleanup, so the current projection can release stale frame texture references before package-unmount cleanup evaluates renderer unload blockers. This is app/host transient resource management, not Rust ownership of runtime package authority.
- texture-synced frame helpers: `render_frame_with_host_texture_sync` must prepare the frame, release any texture / decoded-image records from `NativeRendererFrameUpdate.host_cleanup` through the upload sink release hook before submitting the current frame, submit once to discover pending texture resources, resolve host uploads, release remaining orphaned resident textures, and resubmit the same prepared frame only after successful uploads. When only cleanup/release happened, the helper refreshes or preserves a post-cleanup texture sync snapshot without resubmitting; the JSON helper must parse and validate `NativeRendererJsonFrameInput` before any host read, so unsafe resolved asset refs fail without touching QuaAssets/native storage.
- real-wgpu presentation staging: the real runtime can copy a completed offscreen frame target into an external `COPY_DST` texture, consume a `wgpu::SurfaceTexture` through `present_frame_to_surface_texture`, or acquire from an externally owned `wgpu::Surface` through `present_frame_to_surface`, which prepares the swapchain-present bridge.
- real-wgpu surface bootstrap/config planning: `create_real_wgpu_surface_target` can select a surface-compatible adapter, request device/queue, configure an externally owned surface, and return a `RealWgpuNativeRenderRuntimeTarget`; `configure_wgpu_surface_for_native_renderer` selects format/present/alpha modes and requires `RENDER_ATTACHMENT | COPY_DST` on surface textures; `resize_target_from_surface_config` rebuilds frame uniforms and the offscreen frame target after external surface resize while preserving reusable buffers/textures and clearing pipeline caches only when the color format changes.
- native-window smoke: `quajs_native_app` has a `native-window` feature that wires `image-decode`, `winit` window creation, real surface bootstrap, in-memory host texture bytes, real WGPU texture upload/resubmit, basic resize/scale-factor surface reconfiguration, Lost/Outdated present recovery through surface reconfigure + backend target resize, one-shot real wgpu backend rendering, winit cursor/mouse to native pointer-event translation, deterministic resolved-UI pointer probing through `NativeHostApi`, and present attempt reporting behind `QUA_NATIVE_RENDERER_WINDOW_SMOKE=1`. It is intentionally a smoke/debug path; continuous app frame scheduling, full device/surface lifecycle recovery, and product input/focus/IME loops remain future product loop work.
- audio buffers / streams
- video poster / frame queue
- frame resource sync / release / unload blockers

bench 不仅看 frame time，也要看内存和资源释放行为。
