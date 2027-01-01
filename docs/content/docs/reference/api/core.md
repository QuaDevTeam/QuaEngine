---
title: "核心运行时 API"
description: "@quajs/engine、@quajs/store、@quajs/pipeline、@quajs/assets 与 @quajs/plugin-discovery 的公开接口参考。"
order: 1
---

本页列出逻辑层五个核心包的公开 TypeScript API：`@quajs/engine`、`@quajs/store`、`@quajs/pipeline`、`@quajs/assets` 与 `@quajs/plugin-discovery`。

---

## `@quajs/engine`

- **子路径导出**：`.`、`./script-compiler`
- **补充阅读**：[Engine 全局 API](/docs/reference/engine) · [引擎插件开发](/docs/reference/plugin-system)

### 引擎实例化与生命周期

`QuaEngine` 支持单例模式，也支持直接通过构造函数创建独立实例；多实例嵌入、单元测试和需要避免全局状态时建议使用独立实例：

```ts
import { QuaEngine, initEngine } from '@quajs/engine';

// 独立隔离实例模式（不写入全局单例）
const engine = new QuaEngine({
  isolated: true,
  assets: { adapter },
  store: { storage: myStorageConfig },
  layout: { orientation: 'landscape' },
  appVersion: '0.3.0',
  project: { id: 'my-story', name: 'My Story' }
});
await engine.init();

// 单例模式（配合全局 API）
await initEngine({ assets: { adapter } });
const singleton = QuaEngine.getInstance();
```

| 方法 / 静态成员 | 签名 | 说明 |
| --- | --- | --- |
| `new QuaEngine(config?)` | `(config?: EngineConfig) => QuaEngine` | 创建引擎实例；`EngineConfig` 支持 `isolated`、`assets`、`store`（`{ instance?, storage?, serializer? }`）、`pipeline`、`layout`、`plugins`、`lifecycle`、`locale`、`runtimeModuleLoader`、`trustPolicy`、`project`、`appVersion` 等 |
| `QuaEngine.getInstance` | `(config?: EngineConfig) => QuaEngine` | 获取或创建全局单例 |
| `QuaEngine.peekInstance` | `() => QuaEngine \| null` | 查看当前全局单例而不触发创建 |
| `QuaEngine.resetInstance` | `() => void` | 重置全局单例引用（嵌入卸载与测试隔离常用） |
| `init()` | `() => Promise<void>` | 初始化存储、资源管理器、内置与已注册插件及事件监听 |
| `destroy()` | `() => Promise<void>` | 销毁当前场景、所有插件、Runtime QPK 资源与事件订阅 |
| `hasBeenDestroyed()` | `() => boolean` | 判断当前引擎实例是否已完成销毁 |
| `use(plugin)` | `<T extends EnginePlugin>(plugin: T) => this` | 在初始化前或运行期注册引擎插件 |
| `useRuntimePlugin(plugin)` | `(plugin: EnginePlugin) => Promise<boolean>` | 在引擎已初始化后动态安装并启动插件 |
| `unuse(pluginName)` | `(pluginName: string) => Promise<void>` | 卸载并销毁指定名称的插件 |
| `getPlugin(name)` | `<T>(name: string) => T \| undefined` | 按插件 `name` 获取实例 |
| `getPluginById(id)` | `<T>(id: string) => T \| undefined` | 按插件稳定 `id` 获取实例（如 `'audio'`、`'background'`） |
| `getAllPlugins()` / `hasPlugin(name)` | `() => Map<string, EnginePlugin>` / `(name: string) => boolean` | 查询已注册插件集合 |

### 场景与可恢复导航

| 方法 | 签名 | 说明 |
| --- | --- | --- |
| `registerScene(sceneId, factory)` | `(sceneId: string, factory: SceneFactory) => () => void` | 注册命名场景工厂并返回注销函数 |
| `hasScene(sceneId)` | `(sceneId: string) => boolean` | 判断命名场景是否已注册 |
| `loadScene(scene, transition?, enterContext?)` | `(scene: Scene, transition?: SceneTransitionOptions, enterContext?: SceneEnterContext) => Promise<void>` | 销毁旧场景并初始化、运行新 `Scene` 实例 |
| `gotoScene(target, onReady?)` | `(target: SceneChoiceTarget, onReady?: () => Promise<void>) => Promise<void>` | 切换到已注册场景（替换当前场景栈顶） |
| `pushScene(target, options?)` | `(target: SceneChoiceTarget, options?: ScenePushOptions) => Promise<void>` | 挂起当前场景并压入子场景（如菜单、小游戏、过场） |
| `popScene()` | `() => Promise<void>` | 关闭当前压栈场景并恢复上一层被挂起场景 |
| `resetTo(target)` | `(target: SceneChoiceTarget) => Promise<void>` | 清空场景栈并回到指定入口场景 |
| `getCurrentSceneName()` | `() => string \| undefined` | 返回当前场景名 |
| `getCurrentStepId()` | `() => string \| undefined` | 返回当前执行步骤 UUID |

`Scene` 抽象基类定义：

```ts
export abstract class Scene {
  abstract readonly name: string;
  readonly rollbackPolicy?: 'allow' | 'block' | 'custom';
  abstract init(ctx?: SceneEnterContext): void | Promise<void>;
  captureState?(): JsonSerializableRecord;
  abstract run(ctx?: SceneEnterContext): void | Promise<void>;
  onRollback?(ctx: RollbackResolveContext): RollbackResolution | void | Promise<RollbackResolution | void>;
  onBeforeSave?(ctx: SaveLifecycleContext): SaveResolution | void | Promise<SaveResolution | void>;
  onAfterSave?(ctx: SaveLifecycleContext): void | Promise<void>;
  onBeforeLoad?(ctx: LoadLifecycleContext): LoadResolution | void | Promise<LoadResolution | void>;
  onRestore?(ctx: LoadLifecycleContext): void | Promise<void>;
  destroy?(): void | Promise<void>;
}
```

> `SceneManager` 负责引擎内部的场景生命周期与历史栈；`GameManager` 为高层门面，代理场景、对白与存读档调用。

### 对白、步骤与视图投影写入

| 方法 | 签名 | 说明 |
| --- | --- | --- |
| `dialogue(steps, scope?)` | `(steps: GameStep[] \| GameStepFactory<TScope>, scope?: TScope) => Promise<void>` | 顺序执行步骤数组或 QuaScript 编译生成的步骤工厂 |
| `executeStep(step, options?)` | `(step: GameStep, options?: ExecuteStepOptions) => Promise<void>` | 执行单个 `GameStep` |
| `rewind(stepUUID)` | `(stepUUID: string) => Promise<void>` | 按步骤 UUID 回退执行点 |
| `showDialogue(payload)` / `hideDialogue()` | `(payload: DialogueIntent) => Promise<void>` / `() => Promise<void>` | 写入对白投影（`characterId`、`characterName`、`speaker`、`text`、`avatar`、`mode`、`typewriter`）或隐藏对白框 |
| `showChoices(choices)` / `clearChoices()` | `(choices: ChoiceIntent[]) => Promise<void>` / `() => Promise<void>` | 展示或清空选项投影 |
| `setDialogueOptions(options)` | `(options: DialogueOptions) => Promise<void>` | 配置对白展示与打字机默认参数 |
| `showCharacter` / `hideCharacter` / `moveCharacter` | `(payload: CharacterIntent)` / `(id: string)` / `(id, position)` | 更新角色立绘投影状态 |
| `setCharacterExpression` / `setCharacterSprite` | `(id: string, value?: string) => Promise<void>` | 更新角色表情或差分键 |
| `setBackgroundProjection(background?)` | `(background?: BackgroundIntent) => Promise<void>` | 引擎底层背景投影写入口（通常由 `@quajs/plugin-background` 调用） |
| `setAnimationProjection` / `removeAnimationProjection` / `clearAnimationProjections` | `(animation: ActiveAnimationProjection)` / `(id: string)` / `()` | 更新活动动画投影（通常由 `@quajs/plugin-animation` 调用） |
| `showUI` / `hideUI` / `updateUI` / `setUiVisible` | `(elementId, config?)` / `(visible: boolean)` | 管理覆盖层与整体 UI 可见性 |
| `applyEffect(effect)` / `clearEffect(id)` | `(effect: EffectIntent)` / `(id: string)` | 写入或清除全屏演出效果（淡入淡出、震动、闪白等） |
| `setLayoutProjection(layout)` | `(layout: ViewLayoutInput) => Promise<void>` | 设置引擎持有的逻辑舞台布局（`'landscape'`、`'portrait'` 或自定义宽高比/安全区）。已打开的 `@quajs/plugin-ui-surface` 界面会按新舞台重新编译 |
| `setRendererOptions(options)` | `(options: { targetFrameRate?: number }) => Promise<void>` | 下发渲染器帧率上限等运行提示 |
| `getPluginProjection<T>(pluginId)` / `setPluginProjection<T>(pluginId, projection?)` | 读写 `view.plugins[pluginId]` | 功能插件读写自有投影的标准接口 |

### 流控、故事点、检查点与跳转

| 分组 | 方法 | 说明 |
| --- | --- | --- |
| **流控** | `getFlowControlState()`、`setFlowControlOptions(options)`、`setFlowControlMode(mode)`、`setFlowControlPolicy(policy)`、`resetFlowControlPolicy()` | 查询与设置自动播放、快进、跳过模式及策略约束 |
| **流控快捷开关** | `startAuto()` / `stopAuto()`、`startSkip()` / `stopSkip()`、`startFastForward()` / `stopFastForward()` | 启停自动阅读、已读/全部跳过与快进 |
| **故事点与检查点** | `getStoryPoint()`、`setStoryPoint(point)`、`createCheckpoint(options?)`、`getCheckpoint(id)` | 读写当前 `StoryPoint` 与命名检查点 `EngineCheckpoint` |
| **跳转与目标解析** | `jumpTo(target, options?)`、`jumpToChoice(choiceId, options?)`、`resolveStoryTarget(target, context?)`、`registerStoryTargetResolver(resolver)` | 按节点、标签、场景、脚本模块、检查点或包内节点执行跳转 |

目标构造辅助函数（直接从 `@quajs/engine` 导出）：

```ts
import { node, label, scene, script, checkpoint, packageNode, image, defineChoice } from '@quajs/engine';

const choices = [
  defineChoice('前往海边', node('seaside')),
  defineChoice('进入分支脚本', script('chapters/ending-a')),
  defineChoice('跳转到 DLC 节点', packageNode('dlc-winter', 'snow-intro')),
  defineChoice('切换独立场景', scene('title'))
];
```

- `node(id, options?)`、`label(id, options?)`、`scene(sceneId, options?)`、`script(moduleId, options?)`、`checkpoint(id)`、`packageNode(packageId, nodeId, options?)`、`isChoiceTarget(value)`
- `image(name, options?)`（构造资源引用）、`resolveQuaText(text, ...)`、`assertSerializableSceneState(value, path?)`、`collectUpcomingAssetHints(...)`

### 回滚与存档

| 分组 | 方法 | 说明 |
| --- | --- | --- |
| **回滚** | `getRollbackConfig()`、`setRollbackConfig(patch)`、`getRollbackTargets()`、`canRollback()`、`canRollForward()`、`rollback(target?, options?)`、`rollForward(target?, options?)`、`createRollbackAnchor(reason?, metadata?)`、`markRollbackBoundary(reason?, metadata?)`、`fixRollback(metadata?)`、`registerRollbackStore(name, store)`、`unregisterRollbackStore(name)` | 控制回滚窗口、历史锚点、不可逆边界与附带自定义 Store 的回滚同步 |
| **存档槽** | `saveToSlot(slotId, metadata?, options?)`、`loadFromSlot(slotId, options?)`、`quickSave(metadata?, options?)`、`quickLoad()`、`autoSave(metadata?, options?)`、`listSaveSlots()`、`deleteSaveSlot(slotId)` | 写入与恢复存档槽（自动记录所需 `requiredRuntimePackages` 依赖、作用域快照、禁用记录与可选预览图捕获） |
| **自定义生命周期** | `registerLifecycleHooks(hooks: EngineLifecycleHooks)`（及 `EngineConfig.lifecycle`） | 常规与动态包共用的自定义 Save / Load / Rollback 解析钩子，详见[自定义存档、读档与回退](/docs/guides/custom-lifecycle) |
| **作用域、计时器与随机流** | `defineScope`、`getScopeState`、`getScopeValue`、`setScopeState`、`patchScopeState`、`appendScopeEntry`、`onScopeChange`、`getScopeDescriptors`、`timers`、`createScopedRandom` | 带 `externalAccess` 和 `ScopeLifecycleOptions` 的受管作用域、可推进与自动清理的计时器、随存档同步的确定性随机流 |
| **扩展动作与跨包 API** | `registerHostAction`、`requestHostAction`、`registerPackageApi`、`callPackageApi` | 宿主受控动作与上游/下游包版本化跨包 API 调用 |

### Runtime QPK、脚本模块、本地化与系统访问器

| 分组 | 方法 | 说明 |
| --- | --- | --- |
| **Runtime QPK** | `loadRuntimePackage(source, options?)`、`loadRuntimePackageFromBytes(bytes, bundleName?, options?)`、`activateRuntimePackage(packageId)`、`upgradeRuntimePackage(packageId, nextSource, options?)`、`wakeRuntimePackage(packageId)`、`evictDormantPackages(options?)`、`unloadRuntimePackage(packageId, options?)`、`getRuntimePackages()`、`getRuntimePackageManifest(packageId)`、`getPackageSourceSnapshot(packageId)`、`ensureRuntimePackages(packageIds)`、`getCurrentRuntimePackageId()`、`withRuntimePackageContext(packageId, operation)`、`getRuntimeViewRequiredPackageIds()`、`clearRuntimePackageViewState(packageId)`、`getCompatibilityContext()`、`getCompatibilityShims()` | 管理动态 QPK 的信任校验、四级驻留、原地热升级、兼容挂起、依赖归属与受保护卸载（默认拒绝卸载仍被引用的包；仅在明确清理时传入 `{ force: true }`） |
| **可逆禁用与 Fault Boundary** | `disableRuntimeTarget(directive, options?)`、`enableRuntimeTarget(directive, options?)`、`isRuntimeTargetDisabled(kind, id)`、`getDisabledTargets()`、`quarantineRuntimePackage(packageId, phase, error, metadata?)`、`recoverFromFaultedPackage(packageId)`、`getRuntimePackageFaults()` | 按目标粒度可逆禁用/恢复（`disable ≠ unload`），以及运行期包异常隔离与恢复 |
| **脚本模块** | `registerScriptModule(record)`、`runScriptModule(moduleId, scope?, options?)`、`runScriptModuleFrom(moduleId, options?)` | 注册并从指定入口执行编译后的 QuaScript 模块 |
| **本地化（i18n）** | `getLocale()`、`setLocale(locale, options?)`、`ensureLocalePacks(locale, options?)`、`translate(key, options?)` | 切换语言、按需加载语言包并解析翻译文案 |
| **状态与系统** | `getStore()`、`getAssets()`、`getPipeline()`、`getViewState()`、`getRuntimeStateSnapshot()`、`getAppVersion()`、`getProjectInfo()`、`getAssetMetadata(type, assetName)`、`resolveStoryAssetRef(ref)`、`getPlaytimeMs()`、`getPlaytimeState()`、`pausePlaytime(reason?)`、`resumePlaytime(reason?)`、`getGameOverState()`、`endGame(options?)`、`waitFor`、`reportError(error, options?)` | 访问底层子系统、游玩时长、终局状态、事件等待与统一错误上报 |

### 全局快捷函数与内置核心插件

`@quajs/engine` 根入口同时导出面向全局单例的快捷函数：`initEngine`、`loadScene`、`registerScene`、`dialogue`、`rewind`、`showDialogue`、`hideDialogue`、`showChoices`、`clearChoices`、`setDialogueOptions`、`getStoryPoint`、`setStoryPoint`、`createCheckpoint`、`getCheckpoint`、`jumpTo`、`jumpToChoice`、`resolveStoryTarget`、`registerStoryTargetResolver`、`resolveStoryAssetRef`、`saveToSlot`、`loadFromSlot`、`quickSave`、`quickLoad`、`autoSave`、`listSaveSlots`、`deleteSaveSlot`、`getRollbackConfig`、`setRollbackConfig`、`getRollbackTargets`、`canRollback`、`canRollForward`、`rollback`、`rollForward`、`createRollbackAnchor`、`markRollbackBoundary`、`fixRollback`、`registerRollbackStore`、`unregisterRollbackStore`、`getFlowControlState`、`setFlowControlOptions`、`setFlowControlMode`、`setFlowControlPolicy`、`resetFlowControlPolicy`、`startAuto`/`stopAuto`、`startSkip`/`stopSkip`、`startFastForward`/`stopFastForward`、`loadRuntimePackage`、`activateRuntimePackage`、`unloadRuntimePackage`、`getRuntimePackages`、`registerScriptModule`、`runScriptModule`、`runScriptModuleFrom`、`getLocale`、`setLocale`、`ensureLocalePacks`、`translate`、`t`、`getAssets`、`getPipeline`、`getStore`、`getViewState`、`getAssetMetadata`、`setLayoutProjection`、`setRendererOptions`、`getPluginProjection`、`setPluginProjection`、`waitFor`、`reportError`。

内置插件与插件开发基础设施：

- `BaseEnginePlugin`、`PluginFramework`、`PluginAPIRegistry`、`getPluginRegistry`、`PluginDiscovery`、`getPluginDiscovery`、`defineAPIFunction`、`defineDecorator`
- `UiOverlayPlugin`（及 `UI_OVERLAY_HOST_SCENE_ID`、`getUiOverlayHostProjection`、`retainUiOverlayHostWithEngine`、`releaseUiOverlayHostWithEngine`）
- `ScreenshotModePlugin`
- `@quajs/engine/script-compiler`：提供流控装饰器（`@FlowControl`、`@FlowControlPolicy`、`@ResetFlowControlPolicy`、`@Skippable`、`@NoSkip`、`@Forwardable`、`@NoForward`、`@AutoAdvanceable`、`@NoAutoAdvance`）与回滚装饰器（`@RollbackAnchor`、`@RollbackBoundary`、`@FixRollback`、`@NoRollback`）。

---

## `@quajs/store`

- **子路径导出**：`.`
- **补充阅读**：[Store 状态与持久化](/docs/reference/store)

### `QuaStore`

```ts
import { createStore, configureStorage, MemoryBackend } from '@quajs/store';

configureStorage({ backend: MemoryBackend });

const flags = createStore({
  name: 'flags',
  state: { affection: 0, visitedSeaside: false },
  getters: {
    isCloseFriend: (state) => state.affection >= 5
  },
  mutations: {
    addAffection(state, amount: number) {
      state.affection += amount;
    }
  }
});

flags.commit('addAffection', 2);
const snapId = await flags.snapshot();
```

| 类别 | 方法 | 说明 |
| --- | --- | --- |
| **状态与提交** | `state`、`getters`、`commit(key, payload?)`、`dispatch(key, payload?)`、`replaceState(nextState)`、`reset()`、`getName()`、`getState()` | 同步 `mutation`、异步 `action` 与状态整体替换；`getters` 为只读代理 |
| **快照** | `snapshot(id?)`、`restore(snapshotId, options?)`、`restoreIfExists(snapshotId, options?)`、`deleteSnapshot(snapshotId)` | 捕获、恢复（含不存在时返回 `false` 的 `restoreIfExists`）与删除单个 Store 的快照 |
| **存档槽与预览** | `saveToSlot(input)`、`patchSlotPreview(slotId, patch)`、`loadFromSlot(slotId, options?)`、`deleteSlot(slotId)`、`listSlots()`、`getSlot(slotId)`、`getSlotPreview(slotId, options?)`、`getSlotPreviews(slotIds, options?)`、`hasSlot(slotId)` | 读写持久化游戏存档槽及缩略图预览（`Bytes` / `DataUrl`） |
| **序列化** | `exportSaveData(options?)`、`importSaveData(data, options?)`、`serializeState()`、`deserializeState(serialized)`、`restoreSerializedState(serialized)`、`getSerializer()` | 自定义序列化器（默认 `jsonStateSerializer`）与纯数据导入导出 |

### `QuaStoreManager`、`StorageManager` 与全局函数

- **静态管理类 `QuaStoreManager`**：`configureStorage(config)`、`configureSerialization(serializer)`、`createStore(opts)`、`register(name, store)`、`unregister(name)`、`getStore(name)`、`listStores()`、`hasStore(name)`、`getStoreCount()`、`resetStore(name)`、`resetAllStores()`、`snapshot(...)` / `snapshotStore` / `snapshotStores` / `snapshotAll`、`restore(...)` / `restoreStore` / `restoreStores` / `restoreAll`、`getSnapshot`、`listSnapshots`、`deleteSnapshot`、`clearSnapshots`、`clearAllSnapshots`、`getGlobalStorageManager()`、`resetStorageManager()`。
- **快捷函数**：`createStore`、`useStore(name)`、`commit('storeName/mutation', payload?)`、`dispatch('storeName/action', payload?)`、`configureStorage`、`configureSerialization`、`snapshot*`、`restore*`、`jsonStateSerializer`、`assertStateSerializer`。
- **存储层**：`StorageManager`（支持 `transaction(mode, action)`、中间件 `addMiddleware` / `removeMiddleware`、快照与槽位索引/载荷/预览分离存取）与内置内存实现 `MemoryBackend`。

---

## `@quajs/pipeline`

- **子路径导出**：`.`
- **补充阅读**：[Pipeline 事件管线](/docs/reference/pipeline)

```ts
import { Pipeline } from '@quajs/pipeline';

const pipeline = new Pipeline();
pipeline.addMiddleware(async (ctx, next) => {
  // 可在事件分发前拦截、记录日志或阻断
  await next();
});
pipeline.on('user/advance', (ctx) => {
  console.log(ctx.event.type, ctx.event.payload);
});
await pipeline.emit('user/advance', { source: 'keyboard' });
```

| 符号 | 核心方法 / 成员 | 说明 |
| --- | --- | --- |
| `Pipeline` | `setTransport(transport)`、`getTransport()`、`addMiddleware(mw)`、`removeMiddleware(mw)`、`clearMiddlewares()`、`use(plugin)`、`on(type, listener)`、`off(type, listener)`、`removeAllListeners(type?)`、`emit(type, payload)`、`receive(event)`、`getEventTypes()`、`getListenerCount(type)` | 支持 `'*'` 通配符监听、异步中间件链与可插拔 `PipelineTransport`（如跨线程或原生脚本桥接传输） |
| `LocalPipelineTransport` | `name = 'local'` | 默认同进程同步派发传输层 |
| `Middleware<T>` | `constructor(eventTypes?)`、`setup?(pipeline)`、`abstract handle(ctx, next)`、`toFunction()` | 面向对象中间件基类 |
| `Plugin` | `abstract readonly name`、`abstract setup(pipeline)`、`install(pipeline)` | Pipeline 插件基类 |

---

## `@quajs/assets`

- **子路径导出**：`.`（平台中立、字节优先，不依赖浏览器 `Blob` / `fetch` / `IndexedDB` / WebCrypto）
- **补充阅读**：[QuaAssets 资源系统](/docs/reference/assets) · [资源与打包指南](/docs/guides/assets)

```ts
import { QuaAssets } from '@quajs/assets';
import { createMemoryAssetsAdapter } from '@quajs/assets-memory';

const assets = new QuaAssets({
  adapter: createMemoryAssetsAdapter(),
  locale: 'zh-CN'
});
await assets.initialize();
await assets.loadBundle('main');
const bytes = await assets.getBytes('images', 'backgrounds/sunset.png');
```

| 分组 | 方法 | 说明 |
| --- | --- | --- |
| **生命周期** | `initialize()`、`cleanup()` | 初始化存储、适配器与已注册处理插件 |
| **静态与工作区包** | `checkLatest(indexFile?)`、`loadBundle(bundleName, options?)`、`loadWorkspaceBundles(index, names?, options?)`、`getBundleManifest(name)`、`getBundleStatus(name)`、`getAllBundleStatuses()` | 加载并校验标准 QPK/ZIP 资源包及多包工作区索引 |
| **动态 Runtime QPK** | `loadDynamicBundle(bundleNameOrUrl, options?)`、`unloadDynamicBundle(bundleNameOrPackageId, options?)`、`getMountedBundles()`、`setAssetAliases(aliases)`、`addAssetAlias(from, to)`、`getAssetAliases()` | 并列挂载与卸载动态资源包（升级退役旧 `versionKey` 时保留当前活跃新包及资源路由，回滚传入 `{ promotePrevious: true }` 时仅提升同一逻辑包的缓存版本），内置 O(1) 资源路由索引、缓存优先查找与兼容别名映射；重启后动态包保留在缓存中但处于未激活状态 |
| **签名与兼容性工具** | `QUA_RUNTIME_SIGNATURE_ALGORITHM`（`ecdsa-p384-sha384`）、`QUA_RUNTIME_SIGNATURE_RAW_BYTES`（`96`）、`createRuntimePackageSignaturePayload`、`createRuntimePackageSignatureBytes`、`createRuntimeSurfaceKey`、`isValidRuntimeSurfaceKey`、`detectAdditiveAssetCollisions`、`evaluateCompatibility`、`satisfiesSemverConstraint` | 跨目标统一的 P-384 规范载荷构造、斜杠式 `surfaceKey` 校验、`additive` 资产冲突检测与语义化版本兼容性求值 |
| **增量补丁** | `applyPatch(patch, targetBundle, options?)`、`previewPatch(patch, targetBundle)`、`getAvailablePatches(bundle, version?)`、`canApplyPatch(patch, targetBundle)` | 对已有静态包应用差分补丁 |
| **字节与结构化读取** | `getAsset(type, name, options?)`、`getBytes(type, name, options?)`、`getText(type, name, options?)`、`getJSON<T>(type, name, options?)`、`hasAsset(type, name, options?)`、`getMediaMetadata(type, name, options?)`、`getAssetBatch(type, names, options?)`、`getAssetManifestRecord(type, name, options?)`、`preloadAssets(requests)` | 支持按 `contentPackageId` / `requiredRuntimePackages` 精确归属读取 |
| **本地化** | `setLocale(locale)`、`getLocale()`、`getI18nCatalog(namespace?, options?)`、`translate(key, input?)` | 内置语言回退链（`createLocaleFallbackChain`）与目录合并 |
| **提供者与缓存** | `getProvider()`、`setProvider(provider?)`、`checkAssetUpdates()`、`applyAssetUpdate(update)`、`registerPlugin(plugin)`、`clearBundleCache(name)`、`clearAllCache()`、`getCacheStats()`、`on(event, listener)`、`off(event, listener)` | 接管开发期 VFS Provider、解密/解压插件（如 `XORDecryptionPlugin`、`CacheWarmingPlugin`）与热更新通知；`isAssetAffectedByChange(change, type, name)` 用于判断 `asset:changed` 事件是否涉及某个资源 |

关键契约接口：`AssetRuntimeAdapter`（聚合 `AssetStorage`、`AssetFetcher`、`AssetCrypto`、`AssetCodec`）、`AssetProvider`、`AssetData`、`AssetType`、`BundleManifest`、`WorkspaceBundleIndex`、`DynamicBundleRecord`、`RuntimePackageManifest`、`RuntimeLocalePackManifest`、`QuaAssetsError`（子类 `AssetNotFoundError`、`BundleLoadError`、`IntegrityError`）。

---

## `@quajs/plugin-discovery`

- **子路径导出**：`.`
- 供编译器、Vite 插件与语言服务自动发现项目依赖中声明了 `quajs` 字段的官方与第三方插件。

| 函数 | 签名 | 说明 |
| --- | --- | --- |
| `discoverPlugins` / `discoverPluginsSync` | `(projectRoot?: string) => Promise<PluginConfig[]> \| PluginConfig[]` | 扫描项目插件清单并返回标准化配置 |
| `getDiscoveredDecoratorMappings` / `getDiscoveredDecoratorMappingsSync` | `(projectRoot?: string) => Promise<DecoratorMapping> \| DecoratorMapping` | 汇聚所有已发现插件的 QuaScript 装饰器映射 |
| `getDiscoveredLanguageContributions` | `(projectRoot?: string) => Promise<QuaPluginLanguageContribution>` | 收集装饰器参数补全与悬停文档元数据 |
| `loadPlugin` / `getAvailablePlugins` | `(pluginName, projectRoot?)` / `(projectRoot?)` | 按名称加载单个插件配置或列出全部可用插件 |
| `validatePluginConfig` / `mergeDecoratorMappings` | 校验插件元数据与合并多份装饰器映射 | 校验插件元数据并在合并时检查冲突 |
