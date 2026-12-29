# 动态 Runtime QPK 架构

本文档定义了 QuaEngine 中 AI 生成增量内容的开发规范。运行时内容以 Quack 构建的已签名 QPK 资源包形式分发，由 QuaAssets 挂载，并由引擎通过 `RuntimeContentManager` 激活。

激活流程依赖当前活动目标注入的运行时加载器与信任策略。[Godot](../content/docs/platforms/godot.md) 与 [Unity](../content/docs/platforms/unity.md) 目标目前仅接受构建期静态 QPK 资源包，拒绝动态 Runtime QPK 和可执行模块。引擎 API 可用本身并不意味着每个宿主都启用了动态加载。

## 目标

- 将每一次 AI 生成的增量都作为完整的资源包处理，而非散落的单资源推送。
- 保持渲染器无状态且仅持有瞬态实现数据。
- 在资源包加载、续写、卸载或后续恢复时，维持存读档、回退（rewind）、回看、时间轴、动画、音频与状态库（store）的正确性。
- 支持多个 QPK 资源包续写同一场景、时间轴、叙事线（lane）或视觉合成。
- 通过哈希/签名信任策略确保生产环境的运行时 JS 加载可验证。

## 术语

- **Runtime Package（运行时资源包）**：包含 `manifest.runtimePackage` 的动态 QPK 资源包。其内容可包括资源、编译后的 QuaScript 模块、场景模块、引擎/渲染器/编译器插件模块、剧情图增量（story graph delta）以及状态库迁移。
- **Bundle（资源包单元）**：QuaAssets 的挂载单位。Runtime QPK 以并列（side-by-side）方式作为独立 bundle 挂载；除非显式请求强制替换，否则不会覆盖已挂载的 bundle。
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
- `compatibility`（`minGameVersion`、`maxGameVersion` 及语义化版本约束）、`contentMode`（`'additive'` 或 `'override'`）与 `activationMode`（`'eager'` 或 `'on-demand'`）
- `localePack`：当 QPK 为面向基础包的多语言叠加包时声明语言包元数据
- `scripts[]`：编译后的 QuaScript 模块
- `scenes[]`：由 `RuntimeContentManager` 注册的场景模块
- `plugins[]`：引擎、渲染器或编译器插件模块
- `uiSurfaces[]`：编译后的 QuaUI TSX/QSS 界面表面定义与插槽（Slot）贡献
- `storyGraphDeltas[]`：图、节点、边、叙事线、路线及时间轴增量
- `storeMigrations[]`：幂等的运行时状态/结构默认值迁移
- `disables[]` 与 `enables[]`：只追加的可逆目标禁用/恢复指令
- `contract`（供下游依赖包与生成式上下文读取的公开 `.d.ts` 接口契约）、`sourceSnapshotAssetName`（内嵌 `data/<pkg>/source-snapshot.json`）与 `migrationLineage`（前置版本及摘要谱系元数据）
- `integrity` 和 `signature`：用于生产环境信任策略校验

动态 QuaScript 模块必须使用稳定的 ID。不要为运行时内容生成随机步骤 UUID。编译器根据模块 ID 与该步骤自身的源码（或其 `@LineId`）生成步骤 ID：`qs:<moduleId>:<hash>`，其中不包含包版本和步骤位置。因此新版本可以新增、移动或删除其他步骤，存档、回退和已读进度仍能找到保留下来的步骤。修改过的台词会得到新的 ID，除非它从发布起就带有 `@LineId`；事后再添加同样会改变 ID。内容完全相同的步骤按顺序编号（`:2`、`:3`）。如果正在运行的版本已没有存档所在的步骤，恢复操作会明确报错。

运行时场景模块使用 `{ id, assetName, exportName?, version?, metadata? }`。引擎核心仅通过注入的 `runtimeModuleLoader.loadSceneModule` 加载这些模块，并通过 `registerScene` 注册返回的 `Scene` 或场景工厂。场景模块随所属资源包一起卸载，且不得依赖渲染器侧状态。

## 资源解析

QuaAssets 必须按以下顺序对未显式指定目标的查找进行排序：

1. 显式传入的 `bundleName`（若提供）
2. `bundlePriority`
3. 资源或 bundle 的 `version`
4. `loadedAt`
5. 语言区域（locale）匹配及默认语言回退

Provider 记录和持久化 bundle 记录必须遵循同一套排序规则。开发期 provider 不得意外覆盖同名资源的高优先级 Runtime QPK。

为资源包内容查找资源时，先查找投影中声明的资源包（最后声明的依赖包优先，其次是所属包），再执行普通的无作用域查找。资源包内容正是通过这一机制复用本体素材：

- 资源包无需自带本体资源的副本。Quack 的增量检查会拒绝重复打包本体文件。
- 只有资源不存在时才会继续向后查找。资源包中存在但加载或校验失败的资源会直接报错。
- Web、scene（Cocos、Godot、Unity）与 native 渲染器以及 `resolveStoryAssetRef()` 均遵循同一顺序。Native 按名称缓存纹理，因此仅在至少一个声明的资源包已挂载后才会使用无作用域查找。

挂载、卸载、打补丁或切换 bundle 时，会触发一次 `asset:changed`，其中列出受影响的资源。`@quajs/assets` 导出的 `isAssetAffectedByChange()` 用于判断某个资源是否在其中。渲染器只重新加载受影响的资源，因此无关的资源包绝不会让画面变空或重新开始。重启后，动态 bundle 仍保留在缓存中，但在引擎再次请求之前处于未激活状态；`getMountedBundles()` 只列出已激活的 bundle。渲染器的 object URL、WebAudio 缓冲区和 DOM 插件资源属于渲染器实现细节，必须通过现有的资源修订路径刷新或释放。

剧情树展示资源以结构化引用形式存储，而非 URL。引擎可通过 `resolveStoryAssetRef()` 将 `{ type, name, runtimePackageId? }` 解析为包感知的 `AssetData`；Web 或剧情图 UI 应在引擎核心之外瞬态创建所需的 object URL。

## 引擎运行时职责

`RuntimeContentManager` 在 `@quajs/engine` 中负责 Runtime QPK 的生命周期管理：

- `loadRuntimePackage(source, options)` 与 `loadRuntimePackageFromBytes(bytes, bundleName?, options?)`
- `activateRuntimePackage(packageId)` 与 `upgradeRuntimePackage(packageId, nextSource, options?)`
- `wakeRuntimePackage(packageId)` 与 `evictDormantPackages(options?)`：在四级驻留层级（`indexed`、`dormant`、`loaded`、`active`）之间流转，并与可用性状态（`disabled`、`incompatible-suspended`）正交维护
- `unloadRuntimePackage(packageId, options)` 与 `getRuntimePackages()`
- `ensureRuntimePackages(packageIds)` 与 `ensureLocalePacks(locale, options?)`
- `disableRuntimeTarget(directive, options?)` 与 `enableRuntimeTarget(directive, options?)`
- `quarantineRuntimePackage(packageId, phase, error, metadata?)` 与 `recoverFromFaultedPackage(packageId)`
- `registerScriptModule(record)`
- `runScriptModule(moduleId, scope?)`
- `runScriptModuleFrom(moduleId, { nodeId?, labelId?, entryId?, stepId?, packageId?, scope? })`
- 基于 `runtimePackage.scenes[]` 激活运行时场景工厂

引擎核心保持平台中立。JS 字节加载和 `import()` 通过注入的运行时模块加载器提供。引擎核心不得使用 `Blob`、object URL、DOM API 或浏览器全局变量。

资源包会在玩家游玩过程中流式加载，因此激活过程绝不能让玩家损失进度：

- 代表资源包执行的状态库写入会被逐条记录。激活或升级失败时，仅撤销这些写入，且仅当该值仍是资源包所写入的值时才撤销，绝不恢复整份状态快照。
- `disables[]` / `enables[]` 在资源包自身不会再失败之后才最后生效。
- 迁移必须使用传入的 `engine` 和 `store`。通过其他状态库引用执行的写入不会被记录。
- `disables[]` / `enables[]` 每次挂载只执行一次。唤醒资源包时不会重复执行，以免覆盖玩家之后的选择。

资源包代码以所属包的身份运行，并受该包的限制约束：

- 资源包脚本的步骤通过 `ctx.engine` 获得包作用域引擎，并获得与之对应的 `ctx.pipeline`。存档、禁用、浮层、定时器和事件监听器都计入该包的 `sideEffectLimits`；资源包停止时，其定时器和监听器随之结束。
- 没有包元数据的步骤归属本体，或归属于运行它的引擎或场景所在的资源包，不会继承上一步的资源包。
- 作用域监听器抛出异常时，会隔离注册该监听器的资源包。

运行与离开内容：

- 跳转或选项会先准备好目标，再结束当前场景。目标无法加载时，选项保留在屏幕上，玩家可以重新选择。
- 剧情目标会唤醒或加载所需的资源包，包括通过注册表加载。
- 从未知的入口、节点、标签或步骤运行脚本会抛出错误，绝不会改为从头开始。
- 收到 `render/ready` 后，会重新公布活跃资源包的渲染器插件和当前视图，因此在激活之后创建的渲染器与之前创建的显示一致。

## 存档、读档与跳转

凡是涉及运行时内容的存档槽、检查点、剧情点、回看条目和回退目标，都必须携带依赖信息。

- 剧情点使用 `contentPackageId`、`scriptModuleId` 和 `scriptModuleVersion`。
- 检查点与存档元数据使用 `requiredRuntimePackages`。
- 视图投影可携带 `contentPackageId` 和 `requiredRuntimePackages`。
- 在执行跳转、读档或回退前，引擎必须确保必需资源包已激活。
- 如果注册表无法解析缺失的资源包，恢复操作必须明确报错，不得部分恢复出损坏的状态。
- 读档或回退会替换剧情状态，但已挂载的资源包保持不变。引擎随后会让恢复的状态与正在运行的资源包保持一致：保留活跃资源包的运行时状态，并应用存档中从未执行过的迁移。存档中玩家主动停用的设置会被保留；存档中的故障记录则不会，因为它描述的是另一次会话。

激活、升级或卸载资源包都会保留玩家的回退历史。回退仅提供所需资源包已挂载或可重新获取的目标。截断历史必须是显式行为：调用 `markRollbackBoundary()`。

默认卸载必须拒绝被当前剧情点、当前检查点元数据或当前视图投影引用的资源包。`{ force: true }` 仅保留用于整体销毁、回滚、测试，或在将玩家切回安全内容后主动驱逐状态。

## 同场景续写

多个 QPK 资源包可以共同续写同一个场景、时间轴、叙事线、路线或视觉合成，这是预期设计。

规则：

- 不要仅以 `sceneId + stepId` 作为已读进度的键。在适用处应纳入 `contentPackageId`、脚本模块标识、叙事线、路线、时间轴、主角、节点和行号。
- 如果包 A 创建了角色或背景，而包 B 修改了表情、立绘、位置、图层、光照或动画，则该投影必须同时依赖 A 和 B。
- 包作用域的更新除非有意替换，否则不得夺取已有基础图层的所有权。
- 资源包对不归其所有的角色、背景或图层所做的改动，由引擎记录在 `metadata.runtimePackageEdits` 中。移除资源包时会恢复之前的值并保留内容本身。如果本体之后又修改了同一字段，则保留本体的值。本体的浮层、特效和插件投影遵循同一规则。
- 资源包也可以替换或清除整个背景。引擎会保留被替换的背景，移除资源包后恢复。多个资源包先后替换时，恢复最近一个所属资源包仍在的背景。期间由本体设置的背景保持不变。
- 存读档必须恢复全部所需资源包，而不只是当前剧情点所属的包。

这使得生成的新资源包可以在同一场景内直接追加“下一刻”的内容，而无需强制切分场景或重复打包基础素材。

## 剧情图与时间轴

`@quajs/plugin-story-graph` 持有路线、叙事线、主角、时间轴、节点与边元数据。引擎核心不应硬编码时间轴语义。

运行时剧情图增量必须限定在包作用域内：

- 节点、边、叙事线、路线及时间轴记录均携带包来源信息
- 选项目标可指向动态节点或动态脚本模块
- 卸载单个资源包时，仅移除该包的剧情图增量，同场景内的其他资源包不受影响

章节选择属于剧情图模型的一部分。可选章节即带有 `chapterSelect` 元数据的剧情节点，对外展示的章节选择列表由剧情图节点与 `unlockedNodes` 共同派生，不得另建第二套权威章节进度存储。Runtime QPK 卸载时会从章节选择投影中移除该包的节点。

玩家解锁或访问过的内容属于玩家的历史。读档、回退、跳转和移除资源包都会保留 `unlockedNodes` 以及剧情步骤记录的章节。资源包重新加载后，其章节仍保持已解锁状态。只有 `lockNode()` 等显式调用才会移除解锁。

## 状态库迁移策略

Runtime QPK 只能通过声明式、幂等的迁移变更状态。

- 每条迁移由资源包 ID、迁移 ID 和版本号唯一标识。
- 已应用的迁移记录保存在引擎持有的运行时状态中。
- 迁移可用于设置默认值、注册作用域或升级投影。
- 迁移不得盲目覆盖玩家进度、选项、设置或当前场景状态。
- 重新激活时不得重复执行已应用的迁移。

## 插件开发规则

功能插件必须将 Runtime QPK 的激活与卸载纳入自身状态模型。

- 当插件持有包作用域状态时，添加 `onRuntimePackageActivate`、`onRuntimePackageDeactivate`、`onRuntimePackageUnload` 或 `onRuntimePackageMigrate`。
- 资源包可以停止运行而不离开游戏。每当包被禁用或隔离、进入休眠、被升级替换、卸载或激活失败时，都会调用 `onRuntimePackageDeactivate`，原因见 `ctx.runtimePackage.reason`。应在此释放该包驱动的内容（音频、动画、字体、设置作用域、回调），并保留玩家记录；下次激活时会重新注册。只有包真正离开游戏时，才会随后调用 `onRuntimePackageUnload`。
- 归属于某个引擎的状态应以 `engine.getStore()` 为键，绝不能以引擎对象为键。资源包步骤拿到的是包作用域引擎，且每一步都可能是新的对象。
- 每个 ID 只有一个所有者。资源包必须使用唯一的界面、物品、画廊和成就 ID，不能接管本体或其他资源包的 ID。
- 运行时内容写入的每一条引擎侧投影都必须携带包来源信息。
- 若投影可能依赖多个资源包，应保留 `contentPackageId` 并合并 `requiredRuntimePackages`。
- 卸载时仅移除归属于或依赖该资源包的状态。对于资源包修改过但不归其所有的内容，应撤销改动而不是删除内容。
- 玩家档案读取失败时，绝不能用默认值覆盖保存。应报告失败并重试，在档案成功加载或玩家主动重置之前保持禁用保存。
- 未知插件投影仍属于引擎持有的视图状态；强制卸载时可清除声明了运行时资源包依赖的插件投影。

各插件的具体要求：

- **backlog（回看）**：条目与语音重播携带必需资源包；重播/回退前先确保资源包已就绪。
- **settings（设置）**：动态设置作用域携带包 ID；卸载时注销作用域，但保留玩家已保存的值。
- **animation（动画）**：定义、活跃播放与填充后的终态投影均携带包 ID；卸载时移除包所属定义及活跃/终态投影。
- **audio（音频）**：音轨和章节语音默认值携带包 ID；卸载时停止音轨并清理包所属的章节/当前台词引用。
- **background（背景）**：背景和图层携带包元数据；运行时内容期间的图层更新需合并包依赖。图层标记与撤销资源包改动由引擎负责，插件只需先取消转场。
- **character/sprite（角色/立绘）**：角色投影持有运行时来源信息；立绘渲染器仍为无状态资源投影。
- **inventory（背包/物品）**：物品/分类定义可归属资源包，卸载时若归属或依赖该包则一并移除。档案物品记录属于长期留存的 `QuaStore` 档案数据，卸载时予以保留；投影将缺少活跃定义的记录标记为不可用。
- **story graph（剧情图）**：图增量、章节选择缩略图与章节选择元数据保留包依赖；跳转辅助方法在进入动态目标前确保必需资源包已激活。
- **renderer plugins（渲染器插件）**：引擎仅通过管线发出渲染器插件清单；由 Web 渲染器加载与销毁瞬态插件资源，包括插件在 `layers` 中声明的 DOM 或框架图层。单个资源加载失败不得影响其他角色、图层、音轨或模型。Vue/React/Svelte 适配器应包装 Web 渲染器插件工厂，而非重复实现 DOM 运行时行为。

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
- 宿主未提供沙箱求值器时，Web 与 Native 加载器都会拒绝 `sandboxed` 资源包，绝不回退到可信代码的求值器。
- 清单条目可以用 `module` 指定页面同源的 URL，从而不依赖 Blob 模块。Web 加载器会获取该 URL 及其相对导入的每个文件，只要有一个与已校验资源包内的文件不一致，就拒绝加载该模块；为此条目必须带有 `assetName`。浏览器运行代码时会再次请求这些文件，因此服务端必须原样提供，并且每个包版本都要使用各自的 URL：页面会一直沿用某个 URL 首次运行的代码。

## 资源包版本与导入

QuaAssets 以名称、bundle 版本和构建号标识 bundle，绝不会用不同的字节覆盖已存储的 bundle。`buildRuntimePackageBuffer` 根据包内容推导 `buildNumber`，因此新版本无需额外选项即可与运行中的旧版本并存挂载；切勿在不同版本间硬编码同一个 `buildNumber`。仅当发布流程自行分配版本时，才需要传入 `bundleVersion` 或 `buildNumber`。升级过程中移除已退役的旧 bundle 版本时，必须保留当前活跃替换包及其状态与资源路由；回滚（`promotePrevious: true`）时，仅提升同一逻辑 bundle 的已缓存版本。

QPK 压缩仅作用于清单，采用 Node 与浏览器都能读取的 `.lzma` 格式。Cocos、Godot、Unity 与 Native 没有解码器，因此这些目标的构建不压缩清单。

包内文件之间的相对导入可以省略扩展名，Quack 会将其指向实际产出的文件。编译后的 `.qs` 文件会导入 `@quajs/character`，因此运行它们的宿主必须共享该模块以及 `@quajs/engine`。同一个已挂载资源包的各入口模块，共用其所导入文件的同一个实例。面向 Native 目标构建时，Quack 默认将 Runtime QPK 与语言包中的脚本编译为 Hermes 字节码（`.hbc`，即 `hermesAot`），供内嵌 Hermes 运行时直接执行预编译字节码。

QuaScript 入口以其在 `scripts/` 下的路径标识，默认 ID 包含文件夹名。语言包沿用基础包的步骤 ID；语言包可以重复请求，并在基础包升级后继续生效。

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
- 激活失败、升级和卸载后，玩家进度、回退历史与解锁记录均得以保留
- 本体资源回退，以及资源包资源优先于本体资源
- 禁用、隔离、休眠、升级与激活失败后的插件状态，以及资源包之后恢复运行的情形
- 使用默认构建选项挂载并升级到资源包的第二个版本
- 资源包步骤的限制、定时器与监听器，包括步骤执行期间和资源包停止之后
- 目标加载失败的选项或跳转，以及随后的再次尝试
- 画面显示期间挂载或卸载无关资源包，以及在激活之后创建的渲染器
- backlog、settings、animation、audio、background、inventory、sprite/character、story graph/chapter select 和 renderer plugins 的插件状态清理

## 生成式 Runtime QPK 扩展

QuaEngine 将 Runtime QPK 扩展为面向每位玩家的个性化生成式玩法载体，同时严格保持渲染层无状态与 `@quajs/pipeline` 单一事件总线边界：

- **全局统一签名标准（`ecdsa-p384-sha384`）**：所有签名 Runtime QPK 统一采用 NIST P-384（`secp384r1`）+ SHA-384 与 96 字节 IEEE P1363 base64url 签名（`QUA_RUNTIME_SIGNATURE_ALGORITHM = 'ecdsa-p384-sha384'`）。`@quajs/quack`、`@quajs/security-web`、`@quajs/engine-native` 与 Rust `quajs_native_runtime` 均拒绝旧版 P-256 与 Ed25519 签名。
- **基于信任等级的执行路由（默认不做硬执行时间强杀）**：通过 P-384 验签的可信包/本机设备签名包直接在宿主常驻 JS 引擎（`executionMode: 'direct'`）执行，零 JSON 序列化开销，并通过零拷贝能力门面约束副作用上限（`allowSaveMutations`、`allowDisableTargets`、`maxActiveOverlays`、`maxActiveTimers`、`maxEventListeners`、`maxScopeBytes`）；仅不可信/UGC 包路由至 `executionMode: 'sandboxed'`。Native 默认 `maxExecutionTimeMs: 0`（无硬超时）。
- **完整 QuaUI TSX + QSS 动态界面（`@quajs/plugin-ui-surface`）**：动态包可声明 `uiSurfaces[]`，TSX 中的回调（如 `onClick={() => ...}`）在逻辑层经 `createQuiActions()` 降级为纯 JSON `{ event: 'ui/intent', action: 'cb.<scope>.<nodeId>.<slot>' }`，表面键采用无冒号斜杠格式 `runtime/<packageId>/<surfaceId>`。跨包界面组合通过 `<UiSlot id/name="..." />` 实现，自动合并 `requiredRuntimePackages` 溯源并提供逐贡献者的 Fault Boundary。
- **一等自定义 Save / Load / Rewind 生命周期钩子（常规开发与动态包通用）**：支持通过 `EngineConfig.lifecycle`、`engine.registerLifecycleHooks(...)`、`Scene.rollbackPolicy`/`onRollback`/`onBeforeSave`/`onAfterSave`/`onBeforeLoad`/`onRestore`、`EnginePlugin` 钩子及按 Scope 定义的 `lifecycle` 定制回退与存读档策略；玩家主权原则保证 `loadFromSlot(..., { force: true })` 始终可强制覆盖动态包发起的 `block`。
- **增量可逆禁用（`disable ≠ unload`）与四层 Fault Boundary**：支持通过 `disables[]` / `enables[]` 可逆禁用过往包、脚本、场景、插件、UI 表面、Slot 贡献或剧情节点，保留历史与存档兼容性；渲染/回调/定时器/API 等运行期异常会自动隔离故障包（`quarantineRuntimePackage`、`RUNTIME_PACKAGE_FAULT`）而不击穿游戏本体。
- **海量包性能与本体升级迁移**：`QuaAssets` 提供 O(1) `AssetRoutingIndex` 与缓存优先加载；`RuntimeContentManager` 将四级驻留层级（`indexed` / `dormant` / `loaded` / `active`）与可用性状态（`disabled` / `incompatible-suspended`）分别维护，配合按需唤醒（`activationMode: 'on-demand'`、`wakeRuntimePackage`、`evictDormantPackages`）、`compatibilityShims` 以及保留玩家作用域数据的原子同 ID 升级 `upgradeRuntimePackage`。
- **标准化 ACP + MCP 生成与迁移管线（`@quajs/generative`）**：不自研私有 Agent Harness，基于标准 ACP JSON-RPC 2.0 + QuaEngine MCP Server（`qua_inspect_context`、`qua_validate_draft`、`qua_generate_asset`、`qua_finalize_package`）；玩家侧零源码披露依赖构建期 `.d.ts` 专用 `host-sdk.json`（`buildHostSdkArtifact`）与受限 `fs/*` 沙盒门卫；提供 5 阶段内存 Dry-Run（含 wgpu 投影校验）、双模式 P-384 签名与拓扑 DAG 迁移（`migratePackageGraph` 先迁 `A@1->2` 再向 `B@1->2` 注入更新后的 `contract.d.ts`）。

## 审查清单

- 所有权威状态变更是否都通过引擎/状态库 API 执行？
- 所有运行时创建的投影是否都携带 `contentPackageId` 或合并了 `requiredRuntimePackages`？
- 存读档是否捕获了视图级别的包依赖，而不仅是剧情点依赖？
- 包 B 续写包 A 的场景时，是否不会破坏已读进度或卸载清理？
- 默认卸载是否拒绝卸载仍存在活跃依赖的资源包？
- 强制卸载是否在移除资源前先清理了运行时投影？
- 状态库迁移是否是声明式、幂等且非破坏性的？
- 玩家已解锁、已保存或可回退到的内容，是否会在没有显式操作的情况下消失？
- 动态 JS/插件模块是否通过注入加载器加载并经过信任策略校验？
- 渲染器状态是否依然保持瞬态且可替换？
