---
title: "追加章节与 Runtime QPK"
description: "用 ECDSA P-384 签名的并列 QPK 包交付新章节、生成式玩法、QuaUI 界面、可逆禁用、热升级与 ACP/MCP 生成管线。"
order: 3
---

## 适用场景

追加后续章节、替换运行期剧情能力，或向运行中的游戏持续推送 AI 生成的剧情、自定义玩法、QuaUI 界面与素材，都应通过 Quack 打成 QPK Runtime Package。运行期包与基础包并列挂载，不需要每次重新打包基础大包，也不引入绕过包体系的零散资源推送路径。

## 生命周期与驻留模型

1. 用 Quack（`QuackBundler` 或纯内存 `buildRuntimePackageBuffer`）构建包，生成 `runtimePackage` 清单与合约声明。声明兼容 Native 目标的包还会自动为各脚本及其语言变体编译 Hermes 字节码，并一并纳入签名（构建机需预先准备 [Hermes SDK](/docs/platforms/native)）；也可显式传入 `hermesAot: false` 跳过字节码编译，或传入 `hermesAot: true` 强制生成字节码。
2. QuaAssets 读取包字节，经 O(1) 资源路由索引注册并校验包身份、哈希与 `ecdsa-p384-sha384` 签名。
3. 引擎的 `RuntimeContentManager` 按信任级别路由执行模式，解析依赖与版本兼容约束，激活脚本、场景、引擎插件、QuaUI 表面（`@quajs/plugin-ui-surface`）以及故事图增量。
4. 只执行清单中声明过的幂等数据迁移，不覆写玩家当前进度。
5. 当前视图投影、故事点与存档同步记录所依赖的运行期包。
6. 为支持大量增量包长期挂载，引擎采用四级驻留状态（`indexed` → `dormant` → `loaded` / `active`）：默认先建轻量索引，首次进入或调用 `wakeRuntimePackage` 时才加载模块；可用 `evictDormantPackages` 主动释放不活跃包的模块内存并保留索引和作用域状态。

只有清单条目的 `variants` 中列出某种语言，脚本才会随玩家切换到该语言。Quack 会为 `.qs` 脚本自动添加。普通 `.js` 脚本需要自行在 `variants` 中列出每个翻译文件。

引擎暴露 `loadRuntimePackage`、`activateRuntimePackage`、`upgradeRuntimePackage`、`wakeRuntimePackage`、`evictDormantPackages`、`unloadRuntimePackage`、`getRuntimePackages`、`registerScriptModule` 与 `runScriptModule`。完整 manifest 与扩展字段见[动态 Runtime QPK](/docs/design/dynamic-runtime-qpk)。

## 扩展动作、UI 与作用域状态

- **保持事件驱动架构**：所有视觉状态仍归属引擎与 `@quajs/store`，逻辑到渲染与用户意图回传只走 `@quajs/pipeline`。
- **自定义 QuaUI 界面**：动态包通过 `@quajs/plugin-ui-surface` 在逻辑层编写 TSX 与 QSS，由插件编译为 `NativeUiSurfaceProjection` 写入 `view.ui.overlays`，跨 Web、Native（wgpu）、Cocos、Godot 与 Unity 统一绘制；包与包之间通过 `<UiSlot id="..." />` 和 `slotTarget` 组合界面。
- **跨包数据与扩展动作**：
  - 通过 `engine.defineScope` 声明带版本和 `externalAccess`（`private` / `read-only` / `read-write`）的作用域状态，增量包 B 可在契约允许下读取或扩展增量包 A 的数据；
  - 宿主通过 `registerHostAction` 暴露受控领域动作，包内代码经 `requestHostAction` 调用；
  - 上游包通过 `registerPackageApi` 暴露版本化 API 并在 `contract.d.ts` 中发布类型，下游包通过 `callPackageApi` 安全调用。

## 可逆禁用（`disable ≠ unload`）与 Fault Boundary

在生成式与持续运营场景中，需要下线某个旧玩法、旧界面或剧情分支时，推荐使用**可逆禁用**而不是物理卸载，以保持增量演进并保留历史存档依赖：

- 可在后续包的清单中声明 `disables` / `enables`，或直接调用 `engine.disableRuntimeTarget` / `engine.enableRuntimeTarget`（支持 `package`、`story-node`、`script`、`scene`、`plugin`、`ui-surface`、`slot-contribution` 七类目标）。
- 禁用记录保存在引擎状态与存档中，不会删除包字节或作用域历史；一旦重新启用即可恢复。
- **四层 Fault Boundary**：运行期包的步骤执行、插件生命周期、QuaUI 渲染与交互回调、定时器与跨包 API 均被故障边界包裹。任意一个包抛出未捕获异常时，引擎自动调用 `quarantineRuntimePackage` 隔离该包（关闭其界面、停止其音频与动画、清理其定时器、标记故障记录）而不影响主线或其余已挂载包；必要时可用 `recoverFromFaultedPackage` 恢复。

## 信任分级、签名与平台边界

- 签名载荷 v2 在挂载前验证资源名、对应的内容哈希和运行时清单。使用 v1 载荷签名的包需要重新签名。沙箱模式的可执行模块需要宿主注入隔离的 `sandboxEvaluator`（Native 启动配置中为 `sandboxModuleEvaluator`）；未提供时，Web 与 Native 都会拒绝沙箱包。
- 生产环境统一使用 **ECDSA P-384 + SHA-384**（`ecdsa-p384-sha384`，96 字节原始 R‖S 签名）验签。
- 信任策略（`RuntimeTrustPolicy`）根据签名密钥的 `trustLevel` 自动决定执行模式：
  - `trusted` → `executionMode: 'direct'`（直接运行在常驻 JS 域，复用宿主共享模块）；
  - `sandboxed` → `executionMode: 'sandboxed'`（交由 `sandboxEvaluator` 隔离执行），配合 `contentPolicy: 'additive'` 与 `sideEffectLimits` 限制副作用，默认不设硬性执行时长上限，以免打断正常交互。
- 浏览器里的 `Blob`、对象 URL、动态 `import()` 和 WebCrypto 细节集中在 `@quajs/security-web` 与 Web 适配器中；引擎核心只接收注入的 `runtimeModuleLoader` 和 `trustPolicy`。
- 使用严格 CSP 时，清单条目可以用同源的 `module` URL 代替 Blob 模块。只有该文件及其相对导入的每个文件都与已校验资源包内的文件一致时，加载器才会运行它。每个包版本应使用各自的 URL。
- 一个包可以在元数据里声明多个平台的兼容性，但激活时只校验当前构建目标对应的配置块；运行期包不能跨平台安装其他目标的 core，也不能篡改 Native 宿主的运行时能力声明。
- 打包后的 Native 应用通过 `resolveNativeResidentHost`、`createNativeResidentAssetsAdapter` 和 `createNativeResidentRuntimeAdapters`，按文件名从数据目录下的 `qua-packages` 加载已签名的包，或按 URL 从服务器下载。每个服务器都要列在 `targets.native.distribution.downloadOrigins` 中。参见[原生字节码运行时](/docs/design/native-aot-runtime)。
- [Godot](/docs/platforms/godot) 与 [Unity](/docs/platforms/unity) 目标目前只支持构建时静态 QPK，会拒绝动态 Runtime Package 和可执行模块；更新剧情或素材后需要重新生成项目。

## 游戏本体升级与原地热迁移

当游戏本体或引擎合约版本升级后，旧的个性化小包可能与新版接口不再兼容：

- 加载旧包时传入 `{ suspendIfIncompatible: true }`，不兼容的包会进入 `incompatible-suspended` 挂起状态而不阻断启动。
- 宿主可在 `EngineConfig.compatibilityShims` 中提供轻量兼容垫片（`assetAliases`、`scopeAdapters`、`apiShims`、`slotAliases`）。
- 若需对旧包做结构升级，可将包内打包的 `sourceSnapshot`（`data/<pkg>/source-snapshot.json`）交给 [`@quajs/generative`](/docs/reference/generative) 的 `migrateRuntimePackage` / `migratePackageGraph` 生成新版 QPK，再调用 `engine.upgradeRuntimePackage(packageId, nextBuffer)` 原地原子替换。QuaAssets 按包名、`bundleVersion` 与 `buildNumber` 识别不同版本（`buildRuntimePackageBuffer` 会按内容自动推导 `buildNumber`，请勿在多个版本间硬编码同一构建号）；退役旧版本时会保持新包的挂载状态与资源路由不受影响，回滚时也只会提升同一逻辑包的缓存版本，同时完整保留作用域数据和原有 `packageId` 依赖。

## 标准化生成管线（ACP + MCP）与零源码披露

[`@quajs/generative`](/docs/reference/generative) 提供基于 **ACP + MCP** 的标准化生成与迁移编排（不自建 Agent Harness），允许项目注入自定义上下文提供者、素材生成器和验证钩子：

- 使用 `@quajs/quack` 的 `buildHostSdkArtifact` 在构建期生成公开的 `host-sdk.json`（只包含公共 `.d.ts`、Host Actions、公开作用域 Schema、UI Slot 与非剧透素材目录）。
- 玩家侧本地生成时启用 `disclosurePolicy: 'player-safe'`，仅向外部 Agent 暴露 `host-sdk.json` 与玩家已到达的进度前沿，不披露游戏源码或未解锁剧情；签名可按需选择本地设备 P-384 密钥或远程证明签发服务。

## 资源包变化时玩家看到的效果

- 挂载、升级或卸载资源包时，只重新加载受影响的资源，无关的背景、音轨和文字保持原样。
- 选项会先准备好目标，再结束当前场景。对应的资源包无法加载时，选项保留在屏幕上，玩家可以重新选择。
- 资源包脚本受所属包的限制约束；资源包停止时，其定时器和监听器随之结束。
- 激活、升级和卸载都会保留回退历史与解锁记录。
- 在某个版本中保存的进度可以在下一个版本中继续。步骤通过自身文本识别，因此可以新增或移动其他台词。修改台词会使其成为新的步骤，停在旧台词上的存档将无法打开。发布时就带有 `@LineId` 的台词可以自由修改；事后再添加也算一次修改。
- 卸载替换过背景的资源包后，会恢复之前的背景。

## 保存与卸载

存档时会自动记下当前用到的动态包依赖、作用域快照与禁用记录，读档前引擎先确认所需包可用；如需为自定义玩法定制存读档或回退行为，见[自定义存档、读档与回退](/docs/guides/custom-lifecycle)。

默认的 `unloadRuntimePackage` 会拒绝卸载仍被当前剧情、检查点、活跃投影或其他包引用的包；`{ force: true }` 只用于销毁、回滚或明确的状态清理场景，不要在普通切章时绕过依赖检查。
