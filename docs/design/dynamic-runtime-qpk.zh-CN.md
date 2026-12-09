# 动态 Runtime QPK 架构

本文档定义了 QuaEngine 中 AI 生成增量内容的开发规范。运行时内容以 Quack 构建的已签名 QPK 资源包形式分发，由 QuaAssets 挂载，并由引擎通过 `RuntimeContentManager` 激活。

激活流程依赖当前活动目标注入的运行时加载器与信任策略。[Godot 目标](../content/docs/platforms/godot.md)目前仅接受构建期静态 QPK 资源包，拒绝动态 Runtime QPK 和可执行模块。引擎 API 可用本身并不意味着每个宿主都启用了动态加载。

## 目标

- 将每一次 AI 生成的增量都作为完整的资源包处理，而非散落的单资源推送。
- 保持渲染器无状态且仅持有瞬态实现数据。
- 在资源包加载、续写、卸载或后续恢复时，维持存读档、回退（rewind）、回看、时间轴、动画、音频与状态库（store）的正确性。
- 支持多个 QPK 资源包续写同一场景、时间轴、叙事线（lane）或视觉合成。
- 通过哈希/签名信任策略确保生产环境的运行时 JS 加载可验证。

## 术语

- **Runtime Package（运行时资源包）**：包含 `manifest.runtimePackage` 的动态 QPK 资源包。其内容可包括资源、编译后的 QuaScript 模块、场景模块、引擎/渲染器/编译器插件模块、剧情图增量（story graph delta）以及状态库迁移。
- **Bundle（资源包单元）**：QuaAssets 的挂载单位。Runtime QPK 以并列（side-by-side）方式作为独立 bundle 挂载，除非显式请求强制替换，否则不会对已有 bundle 执行补丁更新。
- **内容来源（Content provenance）**：`contentPackageId` 记录创建某个剧情点或投影的主资源包；`requiredRuntimePackages` 记录安全恢复或维持该投影所需的全部资源包。
- **视图投影（View projection）**：引擎持有的渲染相关状态，例如角色、背景、选项、特效、UI 浮层、动画和插件投影。

## 资源包流转流程

1. Quack 以动态模式构建 `.qpk`。
2. QuaAssets 通过 `loadDynamicBundle(source, options)` 加载该包，并在 bundle 及其资源上保存 `runtimePackageId`、优先级、版本和加载时间。
3. 引擎通过 `RuntimeContentManager` 调用 `loadRuntimePackage(source)`。
4. 信任策略在激活前校验所需的哈希/签名元数据。
5. 引擎激活运行时引擎插件、场景工厂、剧情图增量、状态库迁移、脚本模块以及渲染器插件清单。
6. 渲染器仅接收管线事件和视图快照。Web 运行时代码通过 Web 侧加载器加载渲染器插件 JS，而非经由引擎核心。

Runtime QPK 采用追加式并列挂载。旧的补丁（patch）流程仅用于更新已存在的 bundle。不要将 AI 生成的场景续写建模为单资源推送。

## 清单契约

`manifest.runtimePackage` 是激活流程的权威来源：

- `id`、`version`，以及可选的 `sequence`、`priority` 和 `dependencies`
- `scripts[]`：编译后的 QuaScript 模块
- `scenes[]`：由 `RuntimeContentManager` 注册的场景模块
- `plugins[]`：引擎、渲染器或编译器插件模块
- `storyGraphDeltas[]`：图、节点、边、叙事线、路线及时间轴增量
- `storeMigrations[]`：幂等的运行时状态/结构默认值迁移
- `integrity` 和 `signature`：用于生产环境信任策略校验

动态 QuaScript 模块必须使用稳定的 ID。不要为运行时内容生成随机步骤 UUID。编译期应根据模块 ID、稳定种子以及步骤索引或标签生成步骤 ID，以确保存读档和已读进度键具备确定性。

运行时场景模块使用 `{ id, assetName, exportName?, version?, metadata? }`。引擎核心仅通过注入的 `runtimeModuleLoader.loadSceneModule` 加载这些模块，并通过 `registerScene` 注册返回的 `Scene` 或场景工厂。场景模块随所属资源包一起卸载，且不得依赖渲染器侧状态。

## 资源解析

QuaAssets 必须按以下顺序对未显式指定目标的查找进行排序：

1. 显式传入的 `bundleName`（若提供）
2. `bundlePriority`
3. 资源或 bundle 的 `version`
4. `loadedAt`
5. 语言区域（locale）匹配及默认语言回退

Provider 记录和持久化 bundle 记录必须遵循同一套排序规则。开发期 provider 不得意外覆盖同名资源的高优先级 Runtime QPK。

动态卸载会移除对应 bundle 的资源并触发 `asset:changed` 移除事件。渲染器的 object URL、WebAudio 缓冲区和 DOM 插件资源属于渲染器实现细节，必须通过现有的资源修订路径刷新或释放。

剧情树展示资源以结构化引用形式存储，而非 URL。引擎可通过 `resolveStoryAssetRef()` 将 `{ type, name, runtimePackageId? }` 解析为包感知的 `AssetData`；Web 或剧情图 UI 应在引擎核心之外瞬态创建所需的 object URL。

## 引擎运行时职责

`RuntimeContentManager` 在 `@quajs/engine` 中负责 Runtime QPK 的生命周期管理：

- `loadRuntimePackage(source, options)`
- `activateRuntimePackage(packageId)`
- `unloadRuntimePackage(packageId, options)`
- `getRuntimePackages()`
- `registerScriptModule(record)`
- `runScriptModule(moduleId, scope?)`
- `runScriptModuleFrom(moduleId, { nodeId?, labelId?, entryId?, stepId?, packageId?, scope? })`
- 基于 `runtimePackage.scenes[]` 激活运行时场景工厂
- `ensureRuntimePackages(packageIds)`

引擎核心保持平台中立。JS 字节加载和 `import()` 通过注入的运行时模块加载器提供。引擎核心不得使用 `Blob`、object URL、DOM API 或浏览器全局变量。

## 存档、读档与跳转

凡是涉及运行时内容的存档槽、检查点、剧情点、回看条目和回退目标，都必须携带依赖信息。

- 剧情点使用 `contentPackageId`、`scriptModuleId` 和 `scriptModuleVersion`。
- 检查点与存档元数据使用 `requiredRuntimePackages`。
- 视图投影可携带 `contentPackageId` 和 `requiredRuntimePackages`。
- 在执行跳转、读档或回退前，引擎必须确保必需资源包已激活。
- 如果注册表无法解析缺失的资源包，恢复操作必须明确报错，不得部分恢复出损坏的状态。

默认卸载必须拒绝被当前剧情点、当前检查点元数据或当前视图投影引用的资源包。`{ force: true }` 仅保留用于整体销毁、回滚、测试，或在将玩家切回安全内容后主动驱逐状态。

## 同场景续写

多个 QPK 资源包可以共同续写同一个场景、时间轴、叙事线、路线或视觉合成，这是预期设计。

规则：

- 不要仅以 `sceneId + stepId` 作为已读进度的键。在适用处应纳入 `contentPackageId`、脚本模块标识、叙事线、路线、时间轴、主角、节点和行号。
- 如果包 A 创建了角色或背景，而包 B 修改了表情、立绘、位置、图层、光照或动画，则该投影必须同时依赖 A 和 B。
- 包作用域的更新除非有意替换，否则不得夺取已有基础图层的所有权。
- 存读档必须恢复全部所需资源包，而不只是当前剧情点所属的包。

这使得生成的新资源包可以在同一场景内直接追加“下一刻”的内容，而无需强制切分场景或重复打包基础素材。

## 剧情图与时间轴

`@quajs/plugin-story-graph` 持有路线、叙事线、主角、时间轴、节点与边元数据。引擎核心不应硬编码时间轴语义。

运行时剧情图增量必须限定在包作用域内：

- 节点、边、叙事线、路线及时间轴记录均携带包来源信息
- 选项目标可指向动态节点或动态脚本模块
- 卸载单个资源包时，仅移除该包的剧情图增量，同场景内的其他资源包不受影响

章节选择属于剧情图模型的一部分。可选章节即带有 `chapterSelect` 元数据的剧情节点，对外展示的章节选择列表由剧情图节点与 `unlockedNodes` 共同派生，不得另建第二套权威章节进度存储。Runtime QPK 卸载时会从章节选择投影中移除已删除的节点，并清理属于该包的过期解锁条目。

## 状态库迁移策略

Runtime QPK 只能通过声明式、幂等的迁移变更状态。

- 每条迁移由资源包 ID、迁移 ID 和版本号唯一标识。
- 已应用的迁移记录保存在引擎持有的运行时状态中。
- 迁移可用于设置默认值、注册作用域或升级投影。
- 迁移不得盲目覆盖玩家进度、选项、设置或当前场景状态。
- 重新激活时不得重复执行已应用的迁移。

## 插件开发规则

功能插件必须将 Runtime QPK 的激活与卸载纳入自身状态模型。

- 当插件持有包作用域状态时，添加 `onRuntimePackageActivate`、`onRuntimePackageUnload` 或 `onRuntimePackageMigrate`。
- 运行时内容写入的每一条引擎侧投影都必须携带包来源信息。
- 若投影可能依赖多个资源包，应保留 `contentPackageId` 并合并 `requiredRuntimePackages`。
- 卸载时仅移除归属于或依赖该资源包的状态。
- 未知插件投影仍属于引擎持有的视图状态；强制卸载时可清除声明了运行时资源包依赖的插件投影。

各插件的具体要求：

- **backlog（回看）**：条目与语音重播携带必需资源包；重播/回退前先确保资源包已就绪。
- **settings（设置）**：动态设置作用域携带包 ID；卸载时注销作用域，但保留玩家已保存的值。
- **animation（动画）**：定义、活跃播放与填充后的终态投影均携带包 ID；卸载时移除包所属定义及活跃/终态投影。
- **audio（音频）**：音轨和章节语音默认值携带包 ID；卸载时停止音轨并清理包所属的章节/当前台词引用。
- **background（背景）**：背景和图层携带包元数据；运行时内容期间的图层更新需合并包依赖。
- **character/sprite（角色/立绘）**：角色投影持有运行时来源信息；立绘渲染器仍为无状态资源投影。
- **inventory（背包/物品）**：物品/分类定义可归属资源包，卸载时若归属或依赖该包则一并移除。档案物品记录属于长期留存的 `QuaStore` 档案数据，卸载时予以保留；投影将缺少活跃定义的记录标记为不可用。
- **story graph（剧情图）**：图增量、章节选择缩略图与章节选择元数据保留包依赖；跳转辅助方法在进入动态目标前确保必需资源包已激活。
- **renderer plugins（渲染器插件）**：引擎仅通过管线发出渲染器插件清单；由 Web 渲染器加载与销毁瞬态插件资源。Vue/React/Svelte 适配器应包装 Web 渲染器插件工厂，而非重复实现 DOM 运行时行为。

## 立绘增量

运行时立绘包可以仅包含表情差分增量。例如，仅带 `characters/alice/expressions/happy.png` 的资源包可以生成一份立绘清单，引用早期 bundle 中的 `alice/base.png` 并叠加新的表情层。

不要要求每个 Runtime QPK 都重复包含基础角色美术素材。资源排序规则与包依赖元数据共同保障了跨包立绘合成的安全性。

## 信任策略

生产环境的运行时 JS 和插件模块要求通过完整性与签名校验。开发和测试环境可以显式允许未签名资源包。

规则：

- `trustPolicy.requireSignature` 拒绝未签名资源包。
- `runtimePackage.integrity.hash` 即 Quack 清单的 `merkleRoot`；由于它由包内负载资源计算得出，而非基于包含清单本身的最终 QPK 字节，因此保持稳定。
- `trustPolicy.verifyPackage` 接收完整 bundle 哈希与清单元数据，包括包完整性哈希和清单 merkle root。
- 信任校验失败必须卸载已挂载的 bundle，并保持运行时资源包状态干净。
- 引擎核心仅负责校验策略，不执行 Web 模块导入细节。

## 必需测试覆盖

任何 Runtime QPK 相关特性都应包含以下针对性测试：

- 包含资源、脚本、插件、剧情图增量、迁移和信任元数据的动态 QPK 清单创建
- 运行时场景工厂注册、重复拒绝、注册表加载、回滚清理与卸载清理
- 动态 bundle 加载/卸载、同名资源排序、语言回退与 `asset:changed`
- 稳定的脚本步骤 ID 与同场景多包续写
- 缺失包时的存读档/跳转失败及注册表恢复
- 同场景中来自多个包的剧情图/时间轴增量
- 状态库迁移幂等性
- 面向剧情点、检查点元数据与视图投影的卸载保护
- backlog、settings、animation、audio、background、inventory、sprite/character、story graph/chapter select 和 renderer plugins 的插件状态清理

## 生成式 Runtime QPK 扩展

QuaEngine 将 Runtime QPK 扩展为支持“千人千面”生成式玩法体验的完整载体，同时严格保持渲染层无状态与 `@quajs/pipeline` 单一事件总线边界：

- **全局统一签名标准（`ecdsa-p384-sha384`）**：所有签名 Runtime QPK 统一采用 NIST P-384（`secp384r1`）+ SHA-384 与 96 字节 IEEE P1363 base64url 签名（`QUA_RUNTIME_SIGNATURE_ALGORITHM = 'ecdsa-p384-sha384'`）。`@quajs/quack`、`@quajs/security-web`、`@quajs/engine-native` 与 Rust `quajs_native_runtime` 均拒绝旧版 P-256 与 Ed25519 签名。
- **基于信任等级的执行路由（默认不做硬执行时间强杀）**：通过 P-384 验签的可信包/本机设备签名包直接在宿主常驻 JS 引擎（`executionMode: 'direct'`）执行，零 JSON 序列化开销，并通过零拷贝能力门面约束副作用上限（`allowSaveMutations`、`allowDisableTargets`、`maxActiveOverlays`、`maxActiveTimers`、`maxEventListeners`、`maxScopeBytes`）；仅不可信/UGC 包路由至 `executionMode: 'sandboxed'`。Native JSC 默认 `maxExecutionTimeMs: 0`（无硬超时）。
- **完整 QuaUI TSX + QSS 动态界面（`@quajs/plugin-ui-surface`）**：动态包可声明 `uiSurfaces[]`，TSX 中的回调（如 `onClick={() => ...}`）在逻辑层经 `createQuiActions()` 降级为纯 JSON `{ event: 'ui/intent', action: 'cb.<scope>.<nodeId>.<slot>' }`，表面键采用无冒号斜杠格式 `runtime/<packageId>/<surfaceId>`。跨包界面组合通过 `<UiSlot id/name="..." />` 实现，自动合并 `requiredRuntimePackages` 溯源并提供逐贡献者的 Fault Boundary。
- **一等自定义 Save / Load / Rewind 生命周期钩子（常规开发与动态包通用）**：支持通过 `EngineConfig.lifecycle`、`engine.registerLifecycleHooks(...)`、`Scene.rollbackPolicy`/`onRollback`/`onBeforeSave`/`onAfterSave`/`onBeforeLoad`/`onRestore`、`EnginePlugin` 钩子及按 Scope 定义的 `lifecycle` 定制回退与存读档策略；玩家主权原则保证 `loadFromSlot(..., { force: true })` 始终可强制覆盖动态包发起的 `block`。
- **增量可逆禁用（`disable ≠ unload`）与四层 Fault Boundary**：支持通过 `disables[]` / `enables[]` 可逆禁用过往包、脚本、场景、插件、UI 表面、Slot 贡献或剧情节点，保留历史与存档兼容性；渲染/回调/定时器/API 等运行期异常会自动隔离故障包（`quarantineRuntimePackage`、`RUNTIME_PACKAGE_FAULT`）而不击穿游戏本体。
- **海量包性能与本体升级迁移**：`QuaAssets` 提供 O(1) `AssetRoutingIndex` 与缓存优先加载；`RuntimeContentManager` 支持 4 级驻留态（`dormant`/`active`/`disabled`/`incompatible-suspended`）、按需唤醒（`activationMode: 'on-demand'`、`wakeRuntimePackage`、`evictDormantPackages`）、`compatibilityShims` 以及保留玩家作用域数据的原子同 ID 升级 `upgradeRuntimePackage`。
- **标准化 ACP + MCP 生成与迁移管线（`@quajs/generative`）**：不自研私有 Agent Harness，基于标准 ACP JSON-RPC 2.0 + QuaEngine MCP Server（`qua_inspect_context`、`qua_validate_draft`、`qua_generate_asset`、`qua_finalize_package`）；玩家侧零源码披露依赖构建期 `.d.ts` 专用 `host-sdk.json`（`buildHostSdkArtifact`）与受限 `fs/*` 沙盒门卫；提供 5 阶段内存 Dry-Run（含 wgpu 投影校验）、双模式 P-384 签名与拓扑 DAG 迁移（`migratePackageGraph` 先迁 `A@1->2` 再向 `B@1->2` 注入更新后的 `contract.d.ts`）。

## 审查清单

- 所有权威状态变更是否都通过引擎/状态库 API 执行？
- 所有运行时创建的投影是否都携带 `contentPackageId` 或合并了 `requiredRuntimePackages`？
- 存读档是否捕获了视图级别的包依赖，而不仅是剧情点依赖？
- 包 B 续写包 A 的场景时，是否不会破坏已读进度或卸载清理？
- 默认卸载是否拒绝卸载仍存在活跃依赖的资源包？
- 强制卸载是否在移除资源前先清理了运行时投影？
- 状态库迁移是否是声明式、幂等且非破坏性的？
- 动态 JS/插件模块是否通过注入加载器加载并经过信任策略校验？
- 渲染器状态是否依然保持瞬态且可替换？
