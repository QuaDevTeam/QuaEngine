# 全局 API 参考

全局 API 让你无需手动管理引擎实例即可直接操作 QuaEngine。所有全局函数都作用于同一个引擎单例，调用前必须先完成初始化。

## 初始化

### `initEngine(config?: EngineConfig): Promise<void>`

使用引擎配置初始化全局 QuaEngine 实例。

**参数：**

- `config`（可选）：引擎配置对象 `EngineConfig`（首次初始化时必须提供 `assets`）

**返回值：** 初始化完成后 resolve 的 Promise

**示例：**

```typescript
import { initEngine } from '@quajs/engine'

await initEngine({
  assets: { adapter },
})
```

## 场景管理

### `loadScene(scene: Scene, transition?: SceneTransitionOptions, enterContext?: SceneEnterContext): Promise<void>`

加载并激活一个新场景。

**参数：**

- `scene`：包含场景数据与配置的场景对象
- `transition`（可选）：场景切换意图。设置 `waitForRenderer: true` 时，会在运行场景前等待渲染器返回 `scene/ready` 确认。
- `enterContext`（可选）：传递给 `scene.init(ctx)` 和 `scene.run(ctx)` 的进入上下文元数据。

**返回值：** 场景加载完成后 resolve 的 Promise

**示例：**

```typescript
import { loadScene, Scene } from '@quajs/engine'

class OpeningScene extends Scene {
  readonly name = 'opening'

  init(): void {}

  async run(): Promise<void> {
    // 在此处执行场景对话与演出编排。
  }
}

await loadScene(new OpeningScene())
```

### `getCurrentSceneName(): string | undefined`

获取当前激活场景的名称。

**返回值：** 当前场景名称；若尚未加载场景则返回 `undefined`

## 对话系统

### `dialogue(steps: GameStep[] | GameStepFactory<TScope>, scope?: TScope): Promise<void>`

执行一组对话步骤、步骤工厂函数或导入的 `.qs` 模块。

**参数：**

- `steps`：`GameStep` 对象数组或 `GameStepFactory`（例如导入的 `.qs` 场景）
- `scope`（可选）：传入 `GameStepFactory` 的作用域数据

**返回值：** 对话序列执行完成后 resolve 的 Promise

**示例：**

```typescript
import { dialogue } from '@quajs/engine'
import opening from './scenes/opening.qs'

await dialogue(opening, { playerName: 'Player' })

// 或直接传入显式的 GameStep 对象数组：
await dialogue([
  {
    uuid: 'step-1',
    run: async (ctx) => {
      await ctx.engine.showDialogue({
        characterId: 'protagonist',
        characterName: 'Protagonist',
        text: 'Hello world!',
      })
    },
  },
])
```

### `rewind(stepUUID: string): Promise<void>`

将游戏状态回退到指定步骤。

**参数：**

- `stepUUID`：目标步骤的唯一标识符

**返回值：** 回退完成后 resolve 的 Promise

### `getCurrentStepId(): string | undefined`

获取当前对话步骤的 ID。

**返回值：** 当前步骤 ID；若没有活动步骤则返回 `undefined`

## 流程控制

流程控制属于引擎持有的叙事执行行为。渲染器可以通过 `@quajs/pipeline` 请求切换模式，但跳过、快进和自动推进的实际判定始终由引擎状态决定。

### `setFlowControlMode(mode: 'normal' | 'auto' | 'skip' | 'fast-forward'): Promise<void>`

设置当前流程控制模式。仅当当前流程策略允许时，`skip`、`fast-forward` 和 `auto` 才会合成触发 `user/advance`。

### `setFlowControlPolicy(policy: FlowControlPolicy): Promise<void>`

设置当前段落的流程控制策略。

```typescript
await setFlowControlPolicy({
  skippable: false,
  fastForwardable: false,
})
```

### `setFlowControlOptions(options: FlowControlRuntimeOptions): Promise<void>`

设置引擎级流程控制选项，例如 `skipMode` 和自动推进间隔。`skipMode: 'read'` 仅跳过已经推进过的剧情节点；`skipMode: 'all'` 会跳过所有允许跳过的段落。

QuaScript 支持以下流程控制装饰器：

```typescript
qs`
@Skippable(false)
@NoSkip
@Forwardable(false)
@NoForward
Alice: This line cannot be skipped or fast-forwarded.

@ResetFlowControlPolicy
Alice: Flow control policy resets here.
`
```

## 音频插件

音频播放已不再属于引擎核心 API。引擎状态仅通过 `view.plugins.audio` 维护插件投影数据，实际的 Web 解码与播放由 `@quajs/renderer-web/audio` 以及框架适配器（如 `@quajs/renderer-vue/plugins/audio`、`@quajs/renderer-react/plugins/audio`、`@quajs/renderer-svelte/plugins/audio`）负责。

如需按章节管理 BGM、语音、音效、环境音、空间化定位、房间声学与实时音效，请使用 `@quajs/plugin-audio` 提供的装饰器与辅助函数，例如 `@AudioChapter`、`@PlayVoice`、`@PlayBGM`、`@PlaySFX`、`@PlayAmbient`、`@SetAudioGain`、`@SetAudioEq`、`@SetAudioPlaybackRate`、`@SetAudioAutomation`、`@SetAudioSpatial`、`@SetAudioListener`、`@SetAudioRoom`、`@SetAudioEffect` 和 `@ClearAudioEffect`。

**示例：**

```typescript
import { AudioPlugin, playBGMWithEngine } from '@quajs/plugin-audio'

const audio = new AudioPlugin()
engine.use(audio)
await engine.init()

await playBGMWithEngine(engine, 'bgm/theme.ogg', { loop: true, fadeInMs: 500 })
```

## 剧情图与章节选择

剧情图能力由 `@quajs/plugin-story-graph` 提供，不属于引擎核心。它负责路线/分支线/时间线元数据、剧情事件、跳转解析、节点解锁状态以及章节选择投影。

```typescript
import {
  StoryGraphPlugin,
} from '@quajs/plugin-story-graph'

const storyGraph = new StoryGraphPlugin()
engine.use(storyGraph)
await engine.init()

const chapterSelect = storyGraph.getChapterSelectProjection()
await storyGraph.jumpToChapterSelectNode('opening')
```

章节选择数据由带有 `chapterSelect` 标记的图节点结合 `unlockedNodes` 推导生成，而非引擎核心内置 UI。防剧透的未解锁状态投影和入口锁定逻辑均由剧情图插件负责，渲染器只需展示投影出的章节选择节点。

## 物品栏插件

物品栏功能由 `@quajs/plugin-inventory` 提供，不属于引擎核心。道具定义保存在插件运行时状态中，玩家档案对应的持有数量保存在 `QuaStore` 档案快照里，不会随剧情存档一起回退。

```typescript
import {
  InventoryPlugin,
} from '@quajs/plugin-inventory'

const inventory = new InventoryPlugin()
engine.use(inventory)
await engine.init()

await inventory.registerItem({ id: 'old-key', title: 'Old Key' })
await inventory.grantItem('old-key')
```

## 存档系统

### `saveToSlot(slotId: string, metadata?: SlotMetadata, options?: SaveToSlotOptions): Promise<void>`

将当前游戏状态保存到指定的存档槽。

**参数：**

- `slotId`：存档槽的唯一标识符
- `metadata`（可选）：存档元数据（`SlotMetadata`），包含：
  - `name?: string` - 存档显示名称
  - `sceneName?: string` - 当前场景名称
  - `stepId?: string` - 当前步骤 ID
  - `playtime?: number` - 累计游玩时长（毫秒）
  - `[key: string]: unknown` - 其他自定义元数据
- `options`（可选）：存档行为覆盖选项（`SaveToSlotOptions`），包含：
  - `reason?: 'save' | 'quickSave' | 'autoSave'`
  - `preview?: { mode?: 'disabled' | 'provided' | 'renderer-capture'; transaction?: 'sync' | 'async-clone'; policy?: { uiMode?: 'full' | 'hide-overlays' | 'scene-only' | 'custom'; format?: 'image/webp' | 'image/png' | 'image/jpeg'; quality?: number; maxWidth?: number; maxHeight?: number; pixelRatio?: number; background?: string | null; timeoutMs?: number }; image?: { kind: 'bytes' | 'data-url'; ... } }`

**返回值：** 保存完成后 resolve 的 Promise

**示例：**

```typescript
import { saveToSlot } from '@quajs/engine'

await saveToSlot('slot1', {
  name: 'Chapter 1 Complete',
  playtime: 3600000, // 1 小时
  sceneName: 'ending_scene',
}, {
  preview: {
    mode: 'renderer-capture',
    transaction: 'sync',
    policy: {
      uiMode: 'hide-overlays',
      format: 'image/webp',
      maxWidth: 480,
    },
  },
})
```

### `loadFromSlot(slotId: string, options?: LoadSlotOptions): Promise<void>`

从指定存档槽读取并恢复游戏状态。

**参数：**

- `slotId`：要加载的存档槽唯一标识符
- `options`（可选）：加载选项（`LoadSlotOptions`）
  - `force?: boolean` - 校验失败时是否强制加载
  - `reason?: string` - 可选的原因标记，供加载生命周期监听方记录

**返回值：** 加载完成后 resolve 的 Promise

**示例：**

```typescript
import { loadFromSlot } from '@quajs/engine'

await loadFromSlot('slot1', { force: false })
```

`@quajs/engine` 还导出了其他全局存档辅助函数：`quickSave`、`quickLoad`、`autoSave`、`listSaveSlots` 和 `deleteSaveSlot`。

## 其他全局 API 分组

`@quajs/engine` 还为以下能力导出了全局单例快捷函数：

- **场景与脚本模块**：`registerScene`、`registerScriptModule`、`runScriptModule`、`runScriptModuleFrom`
- **Runtime QPK 资源包**：`loadRuntimePackage`、`activateRuntimePackage`、`unloadRuntimePackage`、`getRuntimePackages`（`QuaEngine` 实例还提供 `loadRuntimePackageFromBytes`、`upgradeRuntimePackage`、`wakeRuntimePackage`、`evictDormantPackages`、`disableRuntimeTarget`、`enableRuntimeTarget`、`isRuntimeTargetDisabled`、`getDisabledTargets`、`quarantineRuntimePackage`、`recoverFromFaultedPackage`、`getRuntimePackageFaults`）
- **作用域状态、计时器与扩展动作**：`QuaEngine` 实例提供 `defineScope` / `getScopeState` / `getScopeValue` / `setScopeState` / `patchScopeState` / `appendScopeEntry` / `onScopeChange` / `getScopeDescriptors`、`timers`（`setTimeout`/`setInterval`/`clearByOwner`/`advance`）、`createScopedRandom`、`registerHostAction` / `requestHostAction`、`registerPackageApi` / `callPackageApi` 与 `registerLifecycleHooks`
- **剧情节点、检查点与跳转**：`getStoryPoint`、`setStoryPoint`、`createCheckpoint`、`getCheckpoint`、`jumpTo`、`jumpToChoice`、`resolveStoryTarget`、`registerStoryTargetResolver`、`resolveStoryAssetRef`
- **回退（Rollback）**：`getRollbackConfig`、`setRollbackConfig`、`getRollbackTargets`、`canRollback`、`canRollForward`、`rollback`、`rollForward`、`createRollbackAnchor`、`markRollbackBoundary`、`fixRollback`、`registerRollbackStore`、`unregisterRollbackStore`
- **对话、选项与流程控制**：`showDialogue`、`hideDialogue`、`showChoices`、`clearChoices`、`setDialogueOptions`、`getFlowControlState`、`resetFlowControlPolicy`、`startAuto`/`stopAuto`、`startSkip`/`stopSkip`、`startFastForward`/`stopFastForward`
- **本地化与运行时访问器**：`getLocale`、`setLocale`、`ensureLocalePacks`、`translate`、`t`、`getAssets`、`getPipeline`、`getViewState`、`setLayoutProjection`、`setRendererOptions`、`getPluginProjection`、`setPluginProjection`、`waitFor`、`reportError`

## 资源管理

### `getAssetMetadata(type: AssetType, assetName: string): Promise<any>`

获取指定资源的元数据。

**参数：**

- `type`：资源类型（`'audio' | 'images' | 'characters' | 'video' | 'fonts' | 'scripts' | 'data'`）
- `assetName`：资源名称

**返回值：** resolve 为资源元数据的 Promise

**示例：**

```typescript
import { getAssetMetadata } from '@quajs/engine'

const audioMeta = await getAssetMetadata('audio', 'bgm_theme')
const imageMeta = await getAssetMetadata('images', 'character_portrait')
```

## 状态管理

### `getStore()`

获取引擎内部的 Store 实例，用于直接读取状态。

**返回值：** Store 实例

**示例：**

```typescript
import { getStore } from '@quajs/engine'

const store = getStore()
const currentState = store.getState()
```

## 错误处理

如果引擎尚未初始化，所有全局 API 函数都会抛出错误。调用其他全局 API 前，请务必先调用 `initEngine()`。

```typescript
import { initEngine, loadScene } from '@quajs/engine'

try {
  await initEngine({ assets: { adapter } })
  await loadScene(myScene)
}
catch (error) {
  console.error('Engine error:', error)
}
```

## 类型定义

全局 API 涉及以下 TypeScript 类型与功能约定：

- `Scene`：场景配置对象
- `GameStep`：单条对话或游戏执行步骤
- `ViewPluginProjectionMap`：由插件持有的视图投影映射表
- `Audio` 行为：使用 `@quajs/plugin-audio`
- `Story graph` 行为：使用 `@quajs/plugin-story-graph`
- `Inventory` 行为：使用 `@quajs/plugin-inventory`
- `UI Surface` 行为：使用 `@quajs/plugin-ui-surface` 与 QuaUI TSX/QSS 表面投影

这些类型均从引擎核心类型模块导出。
