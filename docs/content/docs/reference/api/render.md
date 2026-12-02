---
title: "渲染契约与渲染器 API"
description: "@quajs/render-core 事件枚举、逻辑舞台布局、@quajs/renderer-web、Vue/React/Svelte 及共享场景渲染器 API 参考。"
order: 2
---

QuaEngine 的渲染层按「中立契约 → Web/共享场景运行时 → 框架/引擎薄适配层」三层组织。渲染器本身不持有游戏状态，只消费 `@quajs/render-core` 定义的只读视图投影与事件契约。

---

## `@quajs/render-core`

- **子路径导出**：`.`

### 逻辑层 → 渲染层事件（`LogicToRenderEvents`）

| 分类           | 枚举成员                                                                                                                                                                   | 典型用途                                             |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| **场景与全局** | `SCENE_INIT`、`SCENE_CHANGE`、`SCENE_DESTROY`、`GAME_OVER`、`VIEW_UPDATE`                                                                                                  | 场景切换生命周期、整帧视图投影广播与终局通知         |
| **背景与对白** | `BACKGROUND_SET`、`BACKGROUND_PREPARE`、`BACKGROUND_CLEAR`、`DIALOGUE_SHOW`、`DIALOGUE_HIDE`、`DIALOGUE_UPDATE`、`DIALOGUE_CHOICE`                                         | 背景预备/切换、对白展示更新与选项弹出                |
| **角色与 UI**  | `CHARACTER_SHOW`、`CHARACTER_HIDE`、`CHARACTER_MOVE`、`CHARACTER_EXPRESSION`、`CHARACTER_SPRITE`、`UI_SHOW`、`UI_HIDE`、`UI_UPDATE`                                        | 立绘出场/退场/移动/换装与覆盖层显隐                  |
| **特效与存档** | `EFFECT_FADE_IN`、`EFFECT_FADE_OUT`、`EFFECT_SHAKE`、`EFFECT_FLASH`、`GAME_SAVE`、`SLOT_UPDATED`、`SAVE_PREVIEW_CAPTURE_REQUEST`、`GAME_LOAD`、`GAME_PAUSE`、`GAME_RESUME` | 全屏过渡特效、存档通知、存档缩略图抓取请求与暂停恢复 |
| **资源与系统** | `ASSET_CHANGED`、`RUNTIME_PACKAGE_PLUGIN`、`RUNTIME_PACKAGE_UNLOAD`、`SYSTEM_MESSAGE`、`SYSTEM_ERROR`                                                                      | 开发期热更新、动态 QPK 渲染插件加载/卸载与错误广播   |

### 渲染层 → 逻辑层事件（`RenderToLogicEvents`）

| 分类               | 枚举成员                                                                                                                                                                                                                                                       | 典型用途                                                        |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| **玩家输入与推进** | `USER_CLICK`、`USER_KEY_PRESS`、`USER_INPUT_COMMAND`、`USER_TEXT_INPUT`、`USER_ADVANCE`、`USER_CHOICE_SELECT`                                                                                                                                                  | 上报点击、按键、手柄/抽象输入指令、文本输入、推进剧情与选择分支 |
| **流控请求**       | `FLOW_CONTROL_SET_MODE_REQUEST`、`FLOW_CONTROL_START_AUTO_REQUEST`、`FLOW_CONTROL_STOP_AUTO_REQUEST`、`FLOW_CONTROL_START_SKIP_REQUEST`、`FLOW_CONTROL_STOP_SKIP_REQUEST`、`FLOW_CONTROL_START_FAST_FORWARD_REQUEST`、`FLOW_CONTROL_STOP_FAST_FORWARD_REQUEST` | 由 HUD / 快捷键触发自动播放、跳过与快进模式切换                 |
| **存档与 UI 意图** | `GAME_SAVE_REQUEST`、`SAVE_PREVIEW_CAPTURE_RESULT`、`SAVE_PREVIEW_CAPTURE_ERROR`、`GAME_LOAD_REQUEST`、`UI_INTENT`、`UI_REQUEST_OPEN`、`UI_REQUEST_CLOSE`、`UI_REQUEST_UPDATE`                                                                                 | 请求存读档、回传抓取的预览图字节以及覆盖层交互意图              |
| **窗口与就绪回执** | `WINDOW_FOCUS`、`WINDOW_BLUR`、`ASSET_LOADED`、`ASSET_ERROR`、`RENDER_ERROR`、`RENDER_READY`、`RENDER_DESTROYED`、`SCENE_READY`、`VIDEO_RESULT`、`BACKGROUND_READY`                                                                                            | 窗口焦点切换、背景/视频/场景就绪回执与渲染异常上报              |

### 类型安全管线辅助函数

```ts
import {
  emitLogicToRender,
  emitRenderToLogic,
  LogicToRenderEvents,
  onLogicToRender,
  onRenderToLogic,
  RenderToLogicEvents,
  waitForPipelineEvent
} from '@quajs/render-core'

const dispose = onLogicToRender(pipeline, LogicToRenderEvents.VIEW_UPDATE, (payload) => {
  console.log(payload.view.dialogue?.text)
})

await emitRenderToLogic(pipeline, RenderToLogicEvents.USER_ADVANCE, { source: 'pointer' })
const ready = await waitForPipelineEvent(pipeline, RenderToLogicEvents.RENDER_READY, undefined, { timeout: 5000 })
dispose()
```

### 逻辑舞台布局与坐标换算

所有渲染器共用同一套等比缩放与黑边适配算法（绝不裁切舞台或改变逻辑宽度）：

| 符号                                                       | 签名 / 常量值                                       | 说明                                                                      |
| ---------------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------- |
| `QUA_LANDSCAPE_LAYOUT`                                     | `1920 × 1080`（`16:9`）                             | 官方横屏逻辑舞台预设                                                      |
| `QUA_PORTRAIT_LAYOUT`                                      | `1080 × 2340`（`9:19.5`）                           | 官方竖屏移动端逻辑舞台预设                                                |
| `QUA_LAYOUT_PRESETS`                                       | `{ landscape, portrait }`                           | 预设映射表                                                                |
| `createViewLayoutProjection(input?)`                       | `(input?: ViewLayoutInput) => ViewLayoutProjection` | 根据预设或自定义宽高比生成引擎布局投影                                    |
| `resolveStageLayout(layout, container?)`                   | `(layout, container?) => ResolvedStageLayout`       | 按 `scale = min(w / logicalW, h / logicalH)` 计算视口偏移、缩放比与安全区 |
| `clientPointToStageLogical(layout, point, containerRect?)` | `(...) => StageHitTestPoint`                        | 屏幕/客户端坐标转逻辑舞台坐标（命中测试用）                               |
| `stageLogicalToClientPoint(layout, point, containerRect?)` | `(...) => StageClientPoint`                         | 逻辑舞台坐标转客户端坐标                                                  |

### 视图投影、动画求值、叠加层与皮肤工具

- **核心视图类型**：`QuaViewProjection`（聚合 `layout`、`background`、`characters`、`dialogue`、`choices`、`ui`、`effects`、`animations`、`flowControl`、`plugins`）。
- **渲染器动作与插件宿主**：`createRendererActions(getPipeline, options?)`、`RendererPluginHost`、`createNoopSavePreviewCaptureResponder`、`createTestSavePreviewCaptureResponder`。
- **帧投影求值**：`projectBackground`、`projectCharacter`、`projectCharacters`、`projectDialogue`、`projectChoices`、`projectEffect`、`projectAudioProjection`、`projectLayerShaders`、`projectMotionTarget`、`projectRichText`、`projectStageMotion`、`projectUiOverlay`、`resolveBackgroundLayers`、`applyTrackValues`、`collectTrackValues`、`easeProgress`。
- **叠加层与默认 Chrome 控制**：`DEFAULT_OVERLAY_STACK_PRIORITIES`、`DEFAULT_UI_OVERLAY_Z_INDEXES`、`OVERLAY_STACK_Z_INDEX_STRIDE`、`resolveActiveUiSceneProjection`、`resolveOverlayStackPlacement`、`resolveUiOverlayStackPlacement`、`compareOverlayStackPlacement`、`uiSceneAllowsDefaultChrome`、`uiSceneAllowsDialogueChrome`、`uiSceneAllowsHudChrome`、`viewAllowsDefaultChrome`、`viewAllowsDialogueChrome`、`viewAllowsHudChrome`。
- **富文本与错误处理**：`isRichTextDocument`、`richTextToPlainText`、`normalizeQuaError`、`createQuaErrorPayload`。
- **UI 九宫格皮肤解析**：`getUiSkinDefaults`、`getUiSkinProjection`、`resolveSpriteSkin`、`resolveUiSkinReference`、`resolveUiChoiceSkinReference`、`resolveUiControlSkinReference`、`resolveUiOverlaySkinReference`、`resolveUiSkinState`、`resolveUiThemeId`。

---

## `@quajs/renderer-web`

- **子路径导出**：`.`、`./audio`、`./devtools`、`./dom`、`./framework-host`、`./input`、`./qui`、`./react`、`./save-preview`、`./save-preview-capture`、`./skin`，以及 24 个 `./plugins/*` 子入口。
- **补充阅读**：[Web 渲染器 README](/docs/reference/renderer-web)

### 根入口核心控制器与宿主

```ts
import { createQuaWebDomRenderer } from '@quajs/renderer-web'
import { createVisualNovelWebRendererPlugins } from '@quajs/renderer-web/plugins/preset'

const renderer = createQuaWebDomRenderer({
  engine,
  plugins: createVisualNovelWebRendererPlugins()
})
renderer.mount(document.getElementById('app')!)
```

| 符号                                                                   | 核心方法 / 用途                                                                                                                                                                                                                                                               |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `QuaWebRendererController` / `createQuaWebRendererController(options)` | 框架无关状态订阅控制器：`start()`、`destroy()`、`getSnapshot()`、`subscribe(listener)`（可直接接入 React `useSyncExternalStore`）、`getPipeline()`、`setPipeline()`、`getAssets()`、`getViewState()`、`registerAdvanceInterceptor()`、`actions`、`refresh()`、`reportError()` |
| `QuaWebDomRenderer` / `createQuaWebDomRenderer(options)`               | 原生 DOM 舞台渲染器：`mount(container)`、`unmount()`、`render()`、`controller`                                                                                                                                                                                                |
| `QuaWebDomRendererHost` / `createQuaWebDomRendererHost(options)`       | 供 Vue / React / Svelte 适配层复用的 DOM 宿主封装                                                                                                                                                                                                                             |
| `createRendererInputController` & 默认绑定                             | `createDefaultRendererInputBindings`、`createDefaultKeyboardInputBindings`、`createDefaultPointerInputBindings`、`createDefaultGamepadInputBindings`                                                                                                                          |
| 舞台 CSS 与视口监听                                                    | `observeStageViewportEnvironment`、`readCssSafeAreaInsets`、`readDevicePixelRatio`、`rendererRootStyle`、`stageFrameStyle`、`stageViewportStyle`、`stageContentStyle`、`stageSceneStyle`、`stagePlaneStyle`、`stageSafeAreaStyle`                                             |
| 资源与对象 URL 管理                                                    | `WebAssetUrlHandle`、`getAssetWithTargetPackages`、`getJSONWithTargetPackages`、`getWebAssetMemoryEntries`、`getWebAssetMemoryStats`、`runtimePackageCandidatesFromMetadata`                                                                                                  |
| 演出运行辅助                                                           | `DialogueTypewriterRuntime`、`sliceRichTextContent`、`DialoguePresenceRuntime`、`SceneTransitionStore`、`createSceneTransitionStore`                                                                                                                                          |
| 平台守卫与 PWA                                                         | `createPlatformGuardWebRendererPlugin`、`classifyWebDevice`、`evaluateWebPlatformSupport`、`mountUnsupportedPlatformUi`、`createPwaWebRendererPlugin` / `pwaWebRendererPlugin`                                                                                                |

### 独立功能子入口

| 子路径                                     | 主要导出                                                                           | 用途                                                                                                                                                                                                                                                                   |
| ------------------------------------------ | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@quajs/renderer-web/audio`                | `WebAudioRendererController`、`WebAudioAudioRuntime`、`getWebAudioPlaybackEntries` | WebAudio 多总线、淡入淡出、EQ 与自动播放解锁处理                                                                                                                                                                                                                       |
| `@quajs/renderer-web/qui`                  | `createQuiWebOverlayHost`、`createQuiWebSurface`                                   | 在 Web 舞台中投影 QuaUI（TSX/QSS）界面表面，支持 `embeds`、`resolveEmbed` 与运行时 `setEmbed` / `clearEmbeds` 动态槽位切换                                                                                                                                             |
| `@quajs/renderer-web/save-preview`         | `WebSaveSlotPreviewCache`                                                          | 存档槽缩略图的对象 URL 缓存与生命周期回收                                                                                                                                                                                                                              |
| `@quajs/renderer-web/save-preview-capture` | `createWebSavePreviewCapturePlugin`                                                | 响应引擎 `SAVE_PREVIEW_CAPTURE_REQUEST` 截取当前舞台画面                                                                                                                                                                                                               |
| `@quajs/renderer-web/skin`                 | `spriteSkinStyle`、`applySpriteSkinStyle`、`resolveSpriteSkin` 等                  | 九宫格 UI 皮肤样式投影                                                                                                                                                                                                                                                 |
| `@quajs/renderer-web/devtools`             | `mountWebPreviewDevtools`                                                          | 供编辑器预览与调试页挂载检查器桥接                                                                                                                                                                                                                                     |
| `@quajs/renderer-web/react`                | `createReactRendererStoreAdapter`                                                  | `useSyncExternalStore` 兼容桥接                                                                                                                                                                                                                                        |
| `@quajs/renderer-web/plugins/preset`       | `createVisualNovelWebRendererPlugins(options?)`                                    | 一键组装标准视觉小说 DOM 渲染插件集                                                                                                                                                                                                                                    |
| `@quajs/renderer-web/plugins/core`         | `defineWebRendererPlugin`、图层与插件类型                                          | 编写自定义 Web 渲染插件                                                                                                                                                                                                                                                |
| `@quajs/renderer-web/plugins/<feature>`    | `create<Feature>WebRendererPlugin` & `<feature>WebRendererPlugin`                  | 按需引入独立特性插件：`achievement`、`asset-loading`、`audio`、`background`、`backlog`、`character`、`choices`、`dialogue`、`effects`、`embed`、`fonts`、`gallery`、`input`、`live2d`、`platform-guard`、`pwa`、`scene`、`settings`、`shared`、`spine`、`sprite`、`ui` |

---

## 框架适配层（Vue / React / Svelte）

三大框架包均为 `@quajs/renderer-web` 之上的薄适配层，不重复实现 Web 生命周期、对象 URL 或布局算法，也不自动导入视觉 CSS：

| 包名                     | 核心组件 / Hooks / Action                                                                                                                                                                                                                                                                                                                                                                                                      | 可选样式与插件子入口                                                                                             |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `@quajs/renderer-vue`    | 组件：`QuaRenderer`、`QuaStage`；18 个只读 Composables：`useQuaRenderer`、`useQuaPipeline`、`useQuaView`、`useLayout`、`useBackground`、`useCharacters`、`useDialogue`、`useChoices`、`useFlowControl`、`usePluginProjection`、`useAudio`、`useEffects`、`useAnimations`、`useAnimationClock`、`useRendererActions`、`useAssetUrl`、`useAudioAsset`、`useUiControlSkin`；插件：`defineVueRendererPlugin`、`sortRendererLayers` | `./save-preview`、`./styles/base.scss`、`./styles/default.scss`、`./styles/story-tree.scss`、22 个 `./plugins/*` |
| `@quajs/renderer-react`  | 组件：`QuaRenderer`；Context：`QuaRendererContext`；Hooks：`useQuaRenderer`、`useQuaRendererSnapshot`、`useQuaView`、`useRendererActions`；插件：`defineReactRendererPlugin`、`sortRendererLayers`                                                                                                                                                                                                                             | `./save-preview`、22 个 `./plugins/*`                                                                            |
| `@quajs/renderer-svelte` | Action：`quaRenderer`；宿主与 Store：`createQuaRendererHost`、`createQuaRendererStore`、`createQuaRendererSnapshotStore`；插件：`defineSvelteRendererPlugin`、`sortRendererLayers`                                                                                                                                                                                                                                             | `./save-preview`、22 个 `./plugins/*`                                                                            |

---

## 跨宿主共享场景渲染器

Cocos Creator、Godot 与 Unity 共享 `@quajs/renderer-scene`，并通过各自的目标包装包暴露命名一致的导出，避免跨目标依赖污染：

### `@quajs/renderer-scene`

- **子路径导出**：`.`、`./controller`、`./defaults`、`./dialogue-typewriter`、`./overlay-placement`、`./projection`、`./qui`、`./types`、`./ui-skin`、`./utils`，以及 23 个 `./plugins/*`。
- **核心导出**：
  - `QuaSceneRendererController`：`start()`、`destroy()`、`getSnapshot()`、`subscribe()`、`getPipeline()`、`getAssets()`、`getViewState()`、`registerAdvanceInterceptor()`、`setView()`、`setAssets()`、`refresh()`、`reportError()`。
  - `createSceneRendererActions`、`clientInputToStagePoint`、`emptySceneView`、`defineSceneRendererPlugin`。
  - `createVisualNovelSceneRendererPlugins`、`createFontsSceneRendererPlugin` / `fontsSceneRendererPlugin`、`createSavePreviewSceneRendererPlugin` / `savePreviewSceneRendererPlugin`。
  - 分层投影函数：`renderSceneAudio`、`renderSceneBackground`、`renderSceneCharacters`、`renderSceneChoices`、`renderSceneDialogue`、`renderSceneEffects`、`renderSceneUi`、`applySceneUiControlSkin`、`runtimePackageCandidatesFromMetadata`。

### 目标专属薄封装包

| 包名                    | 对应宿主契约        | 子路径导出                                                                                                          |
| ----------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `@quajs/renderer-cocos` | `@quajs/cocos-host` | `.`、`./qui`、`./plugins/*`（21 项），导出 `QuaCocosRendererController`、`createVisualNovelCocosRendererPlugins` 等 |
| `@quajs/renderer-godot` | `@quajs/godot-host` | `.`、`./qui`、`./plugins/*`（21 项），导出 `QuaGodotRendererController`、`createVisualNovelGodotRendererPlugins` 等 |
| `@quajs/renderer-unity` | `@quajs/unity-host` | `.`、`./qui`、`./plugins/*`（21 项），导出 `QuaUnityRendererController`、`createVisualNovelUnityRendererPlugins` 等 |
