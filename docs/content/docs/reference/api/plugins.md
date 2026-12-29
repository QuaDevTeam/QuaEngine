---
title: "功能插件与 QuaScript 装饰器 API"
description: "16 个官方功能插件、@quajs/character 角色运行时与 QuaScript 装饰器的参数、事件及投影参考。"
order: 3
---

QuaEngine 将非内核叙事功能拆分为独立的官方插件。基于 `BaseEnginePlugin` 的插件采用统一的接入方式：

- 通过 `engine.use(new SomePlugin(options))` 注册；
- 通过 `engine.getPluginById<SomePlugin>(PLUGIN_ID)` 获取实例，或直接调用插件导出的 `*WithEngine(engine, ...)` 辅助函数；
- 渲染器从 `engine.getViewState().plugins[pluginId]` 读取只读投影（`AnimationPlugin` 写入 `view.animations`，`BackgroundPlugin` 写入 `view.background`）。

---

## QuaScript 装饰器总表

| 所属包                      | 装饰器                                                                                                                                      | 参数签名                                                                                                   | 作用                                                         |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `@quajs/engine`             | `@FlowControl` / `@FlowControlPolicy` / `@ResetFlowControlPolicy`                                                                           | `(mode\|options)` / `(policy)` / `()`                                                                      | 调整流控模式与段落级流控策略                                 |
| `@quajs/engine`             | `@Skippable` / `@NoSkip` / `@Forwardable` / `@NoForward` / `@AutoAdvanceable` / `@NoAutoAdvance`                                            | `()`                                                                                                       | 开关跳过、快进与自动推进权限                                 |
| `@quajs/engine`             | `@RollbackAnchor` / `@RollbackBoundary` / `@FixRollback` / `@NoRollback`                                                                    | `(reason?, metadata?)` / `(metadata?)`                                                                     | 插入回滚锚点、不可逆边界或锁定回滚点                         |
| `@quajs/engine`             | `@Choice` / `@SaveToSlot` / `@LoadFromSlot` / `@QuickSave` / `@QuickLoad` / `@AutoSave`                                                     | `(text, target?, options?)` / `(slotId, metadata?, options?)` / `(slotId)` / `()`                          | 声明分支选项或触发槽位存档、读档、快速存读档与自动存档       |
| `@quajs/engine`             | `@PushScene` / `@PopScene` / `@GotoScene`                                                                                                   | `(scene(id), options?)` / `()` / `(scene(id), beforeReveal?)`                                              | 剧本内可恢复的场景压栈、退栈与切换                           |
| `@quajs/character`          | `@Speaker` / `@SpeakerName` / `@SpeakerStyle`                                                                                               | `(character)` / `(speaker)` / `(style)`                                                                    | 解析当前对白行说话人档案，或单行覆写说话人显示名与富文本样式 |
| `@quajs/character`          | `@ShowCharacter` / `@HideCharacter` / `@HideAllCharacters` / `@MoveCharacter` / `@SetSprite` / `@SetExpression`                             | `([character,] options?)` / `(character?)` / `()` / `(character?, x?, y?, scale?, rotation?, anchor?)` / `(asset, character?)` / `(expression?, character?)` | 角色立绘出场、退场、全场隐藏、逻辑舞台站位、立绘与表情切换   |
| `@quajs/character`          | `@CharacterFade` / `@CharacterEnter` / `@CharacterExit`                                                                                     | `(character, from, to, duration?, optionsOrWait?)` / `(character, direction, duration?, optionsOrWait?, wait?)` | 通过 `@quajs/plugin-animation` 驱动角色透明度渐变与进退场动画 |
| `@quajs/plugin-achievement` | `@UnlockAchievement` / `@OpenAchievementBoard`                                                                                              | `(idOrIds, options?)` / `(options?)`                                                                       | 解锁成就或打开成就面板场景                                   |
| `@quajs/plugin-animation`   | `@DefineAnimation` / `@AnimationTimeline` / `@Key` / `@PlayAnimation`                                                                       | `(id, duration)` / `(duration, wait?)` / `([target,] prop, at, val, easing?)` / `(id, ...bindings, wait?)` | 定义动画、编写关键帧并播放逻辑舞台或着色器动画               |
| `@quajs/plugin-audio`       | `@AudioChapter` / `@LineId`                                                                                                                 | `(chapterId, options?)` / `(lineId)`                                                                       | 配置章节默认音轨/配音映射并绑定台词配音 ID                   |
| `@quajs/plugin-audio`       | `@PlayVoice` / `@PlayBGM` / `@PlaySFX` / `@PlayAmbient`                                                                                     | `(assetKey \| null?, options?)` / `(assetKey, options?)`                                                   | 在对应总线播放配音（传 `null` 静默无配音分支）、BGM、音效或环境音 |
| `@quajs/plugin-audio`       | `@SetAudioGain` / `@SetAudioPlaybackRate` / `@SetAudioEq` / `@SetAudioAutomation`                                                           | `(target, gainOrCurve, options?)` / `(target, rate)` / `(target, bands, options?)` / `(target, propertyPath, curve, options?)` | 调整总线/音轨增益、倍速（`0.25..4`）、均衡器与自动化曲线     |
| `@quajs/plugin-audio`       | `@SetAudioSpatial` / `@SetAudioListener` / `@SetAudioRoom`                                                                                  | `(target, spatial?, options?)` / `(listener?, options?)` / `(room?)`                                       | 设置音轨方位、听者位置与当前场所的房间混响                   |
| `@quajs/plugin-audio`       | `@SetAudioEffect` / `@ClearAudioEffect`                                                                                                     | `(target, effect, params?, { durationMs }?)` / `(target, effect?)`                                         | 为正在播放的音轨运行实时音效、改变其参数或将其移除           |
| `@quajs/plugin-audio`       | `@StopAudio` / `@PauseAudio` / `@ResumeAudio` / `@SeekAudio` / `@StopVoice` / `@StopBGM` / `@StopSFX` / `@StopAmbient`                      | `(target?, options?)` / `(target, positionMs, options?)` / `(options?)`                                    | 停止、暂停、恢复与定位音频播放（后四个通道别名仅接收 `(options?)`） |
| `@quajs/plugin-background`  | `@SetBackground` / `@ClearBackground` / `@VideoBackground`                                                                                  | `(asset, options?)` / `()` / `(asset, options?)`                                                           | 设置静图/视频背景或清空背景                                  |
| `@quajs/plugin-background`  | `@SetLayeredBackground` / `@BackgroundLayer` / `@RemoveBackgroundLayer` / `@ClearBackgroundLayers`                                          | `(options?)` / `(layerId, asset, options?)` / `(layerId)` / `()`                                           | 管理多层合成背景                                             |
| `@quajs/plugin-background`  | `@BackgroundTransition` / `@BackgroundLayerTransition` / `@ShowCgOverlay` / `@HideCgOverlay`                                                | `(typeOrIntent, duration?, easing?)` / `(layerId, type?, duration?, easing?)` / `(asset, options?)` / `(options?)` | 触发背景/图层转场及显示或隐藏全屏 CG 覆盖层                  |
| `@quajs/plugin-backlog`     | `@Backlog` / `@NoBacklog`                                                                                                                   | `(policy?)` / `()`                                                                                         | 控制下一句台词或选项是否进入回看、是否可回溯与重播语音       |
| `@quajs/plugin-gallery`     | `@UnlockGallery` / `@OpenGalleryScene`                                                                                                      | `(entryIdOrIds, options?)` / `(options?)`                                                                  | 解锁图库条目或进入图库鉴赏场景                               |
| `@quajs/plugin-inventory`   | `@GrantInventoryItem` / `@ConsumeInventoryItem` / `@SetInventoryItemQuantity`                                                               | `(itemId, qtyOrOptions?)` / `(itemId, quantity, options?)`                                                 | 增减（`qtyOrOptions?`）或设置（`quantity, options?`）背包物品数量 |
| `@quajs/plugin-live2d`      | `@ShowLive2D` / `@UpdateLive2D` / `@HideLive2D` / `@RemoveLive2D` / `@ClearLive2D`                                                          | `(id, modelOrOptions, options?)` / `(id, patch)` / `(id)` / `()`                                           | 控制独立 Live2D 模型实例的显示、更新与清理                   |
| `@quajs/plugin-live2d`      | `@BindCharacterLive2D` / `@UnbindCharacterLive2D` / `@PlayLive2DMotion` / `@SetLive2DExpression` / `@SetLive2DParams` / `@SetLive2DLipSync` | `(target?, ...args)`                                                                                       | 绑定角色 Live2D 模型、播放动作、切换表情、覆写参数与口型同步 |
| `@quajs/plugin-spine`       | `@ShowSpine` / `@UpdateSpine` / `@HideSpine` / `@RemoveSpine` / `@ClearSpine`                                                               | `(id, skeletonOrOptions, options?)` / `(id, patch)` / `(id)` / `()`                                        | 控制独立 Spine 骨骼实例的显示、更新与清理                    |
| `@quajs/plugin-spine`       | `@BindCharacterSpine` / `@UnbindCharacterSpine` / `@PlaySpineAnimation` / `@ClearSpineTrack` / `@SetSpineSkin` / `@SetSpineLipSync`         | `(target?, ...args)`                                                                                       | 绑定角色 Spine 骨骼、控制多轨道动画、切换皮肤与口型同步      |
| `@quajs/plugin-story-graph` | `@Chapter` / `@Scene` / `@Entry` / `@Node` / `@Interaction` / `@Label` / `@Lane` / `@Route` / `@StoryTimeline` / `@Protagonist`             | `(id, metadata?)`                                                                                          | 标记当前故事点元数据并注册到故事图                           |
| `@quajs/plugin-story-graph` | `@EmitStoryEvent` / `@ChapterSelect`                                                                                                        | `(type, payload?)` / `(options?)`                                                                          | 记录故事事件或将当前节点暴露到章节选择                       |
| `@quajs/plugin-ui-surface`  | `@OpenUiSurface` / `@UpdateUiSurface` / `@CloseUiSurface`                                                                                   | `(surfaceId, props?)` / `(surfaceId, propsPatch)` / `(surfaceId)`                                          | 打开、更新或关闭逻辑层 QuaUI TSX/QSS 界面                    |

---

## `@quajs/character`

- **子路径导出**：`.`、`./animation`、`./script-compiler`
- **补充阅读**：[角色注册与立绘编排](/docs/reference/character)
- **职责**：角色定义、注册表、对白/旁白与舞台站位辅助函数。

### 核心 API

- **运行时配置与注册**：`configureCharacterRuntime(options)`、`clearCharacterRuntime()`、`createCharacter(name, options?)`、`registerCharacter(profile)`、`registerCharacters(profiles)`、`clearCharacterRegistry()`、`getCharacterProfiles()`、`resolveCharacterRef(ref)`、`resolveCharacterId(ref)`、`useCharacter(...names)`。档案注册表按 `(contentPackageId, id)`（读取 `profile.metadata?.contentPackageId`）隔离存储，解析时按「调用方运行时包 → 宿主 → 其他最新注册包」顺序匹配。
- **`QuaCharacter` 实例方法**：`id`、`name`、`configure(defaults)`、`getDefaults()`、`speak(text, options?)`、`show(options?)`、`hide()`、`move(position)`、`expression(nextExpression?)`、`sprite(nextSprite?)`、`getSpriteAssets(options?)`。
- **动作函数（全局单例版与 `*WithEngine(engine, ...)` 版）**：`speak`、`narrate`、`show`、`hide`、`hideAllCharacters`、`move`、`stageCharacters`、`expression`、`sprite`；另提供仅限单例运行时的 `setCurrentSprite(spriteAsset, character?)`（省略 `character` 时回退到当前对白说话人，无 `*WithEngine` 版本）。
- **`./animation` 动作预设与播放助手**：`createCharacterMotionTimeline`、`playCharacterMotionWithEngine`、`playCharacterFadeWithEngine`、`playCharacterEnterWithEngine`、`playCharacterExitWithEngine`、`fadeInCharacter`、`fadeOutCharacter`、`enterCharacter`、`exitCharacter`、`enterCharacterFromLeft/Right/Top/Bottom`、`exitCharacterToLeft/Right/Top/Bottom`、`characterMotionPresets`。
- **QuaScript 装饰器（共 12 个）**：`@Speaker`、`@SpeakerName`、`@SpeakerStyle`、`@SetSprite`、`@ShowCharacter`、`@HideCharacter`、`@HideAllCharacters`、`@MoveCharacter`、`@SetExpression`、`@CharacterFade`、`@CharacterEnter`、`@CharacterExit`。

---

## `@quajs/plugin-achievement`

- **子路径导出**：`.`、`./contracts`、`./surface`、`./script-compiler`
- **插件标识**：`AchievementPlugin`（别名 `Plugin`），`id = 'achievement'`（`ACHIEVEMENT_PLUGIN_ID`），面板场景 ID：`@quajs/plugin-achievement/scene`。
- **配置项 `AchievementPluginOptions`**：
  - `profileId?: string`（默认 `'default'`）
  - `notifications?: { mode?: 'none' | 'toast' | 'board', durationMs?: number, overlayStack?, stackPriority?, zIndex? }`（默认 `mode = 'toast'`、`durationMs = 3200`）
- **核心方法（及 `*WithEngine` 助手）**：`getProjection`、`getProfile`、`registerGroup`、`registerAchievement`、`registerDefinitions`、`clearRuntimePackage`（对应 `removeRuntimePackageAchievementContentWithEngine`）、`openBoard`、`closeBoard`、`unlockAchievement`、`unlockAchievements`、`setProgress`、`incrementProgress`、`setCounter`、`incrementCounter`、`hasAchievement`、`evaluateCondition`、`evaluateDefinitions`、`setNotificationMode`、`registerRewardHandler`、`resetProfile`。
- **构造器、设置作用域与监听**：`defineAchievement`、`defineAchievementGroup`、`onAchievementUnlocked`、`achievementCondition`（`all`、`any`、`not`、`achievementUnlocked`、`galleryUnlocked`、`progressAtLeast`、`counterAtLeast`、`runtimePackageActive`、`storyPoint`、`storyMetadata`）、`achievementReward`（`unlockGalleryEntries`、`unlockAchievements`、`openBoard`、`custom`）；设置作用域 `ACHIEVEMENT_SETTINGS_SCOPE = '@quajs/plugin-achievement'`；QuaUI 界面工厂 `createAchievementUiSurfaceFeature()`（`./surface`）。
- **管线事件（监听）**：`achievement/open_board_request`、`achievement/close_board_request`、`achievement/select_group_request`、`achievement/select_achievement_request`、`achievement/update_filter_request`、`achievement/dismiss_notification_request`。
- **投影与持久化**：`view.plugins.achievement`（`AchievementProjection`）；跨存档档案快照键 `@quajs/plugin-achievement:profile:<profileId>`。

---

## `@quajs/plugin-animation`

- **子路径导出**：`.`、`./script-compiler`
- **插件标识**：`AnimationPlugin`（别名 `Plugin`），`id = 'animation'`。
- **配置项 `AnimationPluginOptions`**：`strictAdapters?: boolean`（默认 `false`，缺失适配器或目标时告警一次而非抛错）。
- **核心方法（及 `*WithEngine` 助手）**：
  - 定义与注册：`defineAnimation`、`defineLayerShaderAnimation(shader, timing)`、`defineAnimationKeyframe`、`registerAnimation`。
  - 播放与控制：`playAnimation(definitionId, options?)`、`playTimeline(timeline, options?)`、`playLayerShader(shader, timing, options?)`、`pause(playbackId)`、`resume(playbackId)`、`stop(playbackIdOrTarget?, definitionId?)`、`seek(playbackId, time)`、`wait(playbackIdOrTarget?, definitionId?)`。
  - 扩展目标适配器：`registerAnimationTargetAdapter(kind, adapter)`；内置目标类型：`character`、`background`、`shader`、`backgroundTransition`、`backgroundLayer`、`stage`、`camera`、`dialogue`、`richText`、`richTextBlock`、`richTextSpan`、`choices`、`choice`、`ui`、`audioBus`、`audioTrack`、`effect`。
  - 视觉小说常用预设（`visualNovelMotionPresets`）：`characterEnter`、`characterExit`、`characterHop`、`characterBreath`、`characterBlink`、`stageShake`、`stageFlash`、`stageFade`、`dialogueTransition`、`choicesStagger`、`backgroundCrossfade`。
- **时间轴默认值**：`delay = 0`、`playbackRate = 1`、`fill = 'forwards'`、`direction = 'normal'`、`commit = 'final'`。
- **投影位置**：直接写入核心视图 `view.animations`（`ActiveAnimationProjection[]`），结束提交时可回写对应目标投影。

---

## `@quajs/plugin-asset-loading`

- **子路径导出**：`.`、`./contracts`、`./surface`
- **插件标识**：`AssetLoadingPlugin`（别名 `Plugin`），`id = 'asset-loading'`（`ASSET_LOADING_PLUGIN_ID`）。
- **配置项 `AssetLoadingPluginOptions`**：`nativeStartup?: 'skip' | NativeStartupOptions`（支持 `revealAfterMs`、`minVisibleMs`、`handoffGraceMs`，以及同步返回 `'show' | 'skip' | { waitMs: number }` 的 `strategy(context)`），控制独立 Native 桌面冷启动显示时机。
- **启动引导工厂**：`defineBootstrap(options: BootstrapOptions)` 返回 `{ surface, start(engine) }`：
  - `entry`: 入口场景 `SceneChoiceTarget` 或解析函数
  - `title?: string`（默认 `'Loading'`）
  - `loadingSurface?`: 自定义 QuaUI 加载界面渲染函数
  - `prepare?: (report, engine) => Promise<void>`
- **实例方法**：`getProjection()`、`run<T>(title, task, beforeReveal?)`（失败自动进入 `state: 'error'` 并等待重试事件；可选的 `beforeReveal(result)` 可返回一个在隐藏加载页后调用的 `() => void` 释放回调）、`prepareRenderer(title, images, onPrepared?)`（单次最多预热 12 张不重复的本地图片，向 `onPrepared` 传入 `{ presented: boolean }`）。`onBeforeJump()`、`onBeforeRollback()`、`onBeforeLoad()` 与 `destroy()` 会自动取消进行中的加载等待。
- **界面工厂（`./surface`）**：`createAssetLoadingUiSurfaceFeature(options?)`（默认色板 `#171c22` / `#e7e3d8` / `#b49b71`）。
- **管线事件与中间件**：监听 `asset-loading/retry`、`asset-loading/renderer-progress` 和可选的 `asset-loading/startup-check`。加载画面可见期间中间件阻断 `user/*`、`ui/intent`（放行 `action === 'asset-loading-retry'`）与 `choice/select`。
- **投影位置**：`view.plugins['asset-loading']`（`AssetLoadingProjection`）。

---

## `@quajs/plugin-audio`

- **子路径导出**：`.`、`./contracts`、`./animation`、`./script-compiler`
- **插件标识**：`AudioPlugin`，`id = 'audio'`（`AUDIO_PLUGIN_ID`）。
- **配置项 `AudioPluginOptions`**：
  - `defaultProjection?: Partial<AudioViewProjection>`（默认初始化 `master`、`bgm`、`voice`、`sfx`、`ambient` 五条总线，`gainDb = 0`）
  - `defaultSpatial?: Partial<Record<AudioChannel, AudioSpatialProjection>>`：为未指定方位的同类音轨提供默认方位，例如让配音跟随说话人
  - `rooms?: Record<string, AudioRoomProjection>`：按名称定义游戏自己的房间，供 `setRoom` 与 `@SetAudioRoom` 使用
  - `effects?: Record<string, AudioLiveEffect>`：按名称定义游戏自己的实时音效，供 `effect`、`setEffect` 与 `@SetAudioEffect` 使用
  - `maxConcurrentSfx?: number`（默认 `16`）与 `maxConcurrentSfxPerAsset?: number`（默认 `4`）
  - `voiceInterruptFadeOutMs?: number`（默认 `100`，可打断配音被推进、快进/跳过或替换时的淡出毫秒数）
- **核心方法（及 `*WithEngine` 助手）**：`getProjection`、`configureChapter`、`playVoice`（支持传入 `null` 或 `@PlayVoice(null)` 在启用章节 `voiceMap` 时静默无配音分支并清除上一句重放目标）、`playBGM`、`playSFX`、`playAmbient`、`setGain`、`setPlaybackRate`（限制在 `0.25..4`）、`setEq`、`setSpatial`、`setListener`、`setRoom`、`setEffect`、`clearEffect`、`setAutomation`、`stop`、`pause`、`resume`、`seek`、`stopVoice`、`stopBGM`、`stopSFX`、`stopAmbient`、`stopRuntimePackage`、`clearRuntimePackage`；辅助导出 `dbToGain`、`createInitialAudioProjection`、`cloneAudioProjection`。
- **房间**：`small-room`、`studio`、`corridor`、`hall`、`tunnel`、`outdoors`，`rooms` 中的名称，或 `{ sizeMeters, decayMs, damping, level }`。房间会保持到下一次 `setRoom` 并随存档保存，只作用于带方位的音轨。Web、Native、Godot 与 Unity 支持房间；Cocos 提示一次后按无房间播放。详见[声源位置与房间](/docs/plugins/audio#声源位置与房间)。
- **实时音效**：`phone`、`radio`、`walkie-talkie`、`tape`、`behind-door`、`loudspeaker`，或 `effects` 中的名称。播放选项接受 `effect: name | { name, params }`；`setAutomation` 接受路径 `effects.<name>.<parameter>`。运行时内容包使用 `defineAudioEffectsWithEngine(engine, packageId, effects)`。Web、Native、Godot 与 Unity 支持；Cocos 提示一次后播放原声。详见[实时音效](/docs/plugins/audio#实时音效)。
- **动画联动（`./animation`）**：`audioBusTarget`、`audioTrackTarget`、`bgmAudioTrackTarget`、`createAudioGainTimeline`、`playAudioGainTimelineWithEngine`、`fadeAudioGain`、`fadeBgmIn`、`fadeBgmOut`、`createAudioSpatialTimeline`、`createAudioOrbitTimeline`。
- **设置作用域**：`AUDIO_SETTINGS_SCOPE = '@quajs/plugin-audio'`（自动向 `@quajs/plugin-settings` 暴露 5 条总线音量滑块 `-80..12 dB` 以及空间音频输出配置 `spatialOutputProfile`：`'headphones' | 'speakers' | 'off'`）。
- **管线事件（监听 `AudioRenderToLogicEvents`）**：`audio/ended`、`audio/interrupted`、`audio/unlocked`、`audio/error`。
- **投影位置**：`view.plugins.audio`（`AudioViewProjection`）。

---

## `@quajs/plugin-background`

- **子路径导出**：`.`、`./animation`、`./script-compiler`
- **插件标识**：`BackgroundPlugin`（别名 `Plugin`），`id = 'background'`。无构造参数。
- **核心方法（及 `*WithEngine` 助手）**：`setBackground`（默认 `crossfade` 300ms）、`clearBackground`、`clearRuntimePackage`、`setVideoBackground`、`setLayeredBackground`、`addLayer`、`updateLayer`、`removeLayer`、`clearLayers`、`showCgOverlay`（默认 `id = 'cg-overlay'`、`duration = 420`、`zIndex = 900`）、`hideCgOverlay`（默认 `duration = 360`）、`transitionBackground`、`transitionLayer`、`defineBackgroundTransition`（校验数值轨道或不超过 64 KiB 的 WGSL/GLSL 着色器与 4 元 `params`）。
- **动画预设（`./animation`）**：`createBackgroundMotionTimeline`、`playBackgroundMotionWithEngine`、`zoomIn`、`zoomOut`、`pan`、`kenBurns`、`layerDrift`、`fadeZoom`、`backgroundMotionPresets`。
- **管线事件**：若存在渲染器监听器，先发送 `LogicToRenderEvents.BACKGROUND_PREPARE` 并等待 `RenderToLogicEvents.BACKGROUND_READY`（30 秒超时）后再执行整图交叉淡入转场。
- **投影位置**：写入核心视图 `view.background`（`ViewBackgroundProjection`）。

---

## `@quajs/plugin-backlog`

- **子路径导出**：`.`、`./contracts`、`./surface`、`./script-compiler`
- **插件标识**：`BacklogPlugin`，`id = 'backlog'`（`BACKLOG_PLUGIN_ID`）。
- **配置项 `BacklogPluginOptions`**：
  - `retention?: { scope?: 'chapter' | 'route' | 'timeline' | 'global', maxEntries?: number }`（默认 `'chapter'`、`200`）
  - `defaultPolicy?: { include?: boolean, rewindable?: boolean, voiceReplay?: boolean, tags?: readonly string[] }`（默认 `include: true`、`rewindable: false`、`voiceReplay: true`）
  - `filter?: (entry, ctx) => boolean`
- **核心方法与设置作用域**：`getProjection` / `getBacklogProjection`、`createInitialBacklogProjection(options?)`、`setPolicy` / `setBacklogPolicyWithEngine`（作用于下一条记录的一次性策略）、`setVisible` / `setBacklogVisibleWithEngine`（关闭回看时自动停止仍在播放的回看语音重播轨）、`clearRuntimePackage`；开发者设置作用域 `BACKLOG_SETTINGS_SCOPE = '@quajs/plugin-backlog'`；界面工厂 `createBacklogUiSurfaceFeature(options?: BacklogUiSurfaceOptions)`（`./surface`，支持 `density` 与 `resolvePanelBounds`）。
- **管线事件（监听）**：核心 `DIALOGUE_SHOW` / `DIALOGUE_CHOICE`，以及 `backlog/open_request`、`backlog/close_request`、`backlog/jump_request`、`backlog/replay_voice_request`（可选联动 `@quajs/plugin-audio` 重播语音）。
- **投影位置**：`view.plugins.backlog`（`BacklogProjection`）。

---

## `@quajs/plugin-embedded`

- **子路径导出**：`.`、`./protocol`、`./session`、`./web`、`./package.json`
- **插件标识**：`EmbeddedSessionPlugin`，`id = '@quajs/plugin-embedded'`（`EMBEDDED_PLUGIN_ID`）。
- **构造函数**：`new EmbeddedSessionPlugin(request: EmbeddedOpen, hooks?: { beforeResult?, onResult? })`。
- **会话与协议工具**：
  - `./session`：`createEmbeddedSession(request, emit)` 返回 `{ request, context, attach(engine, hooks?), ready(), receive(value), beforeClose(), failStartup(error), closed(error?) }`。
  - `./protocol`：`EMBEDDED_PROTOCOL = 'qua-embedded'`、`EMBEDDED_VERSION = 1`、`cloneEmbeddedJson`、`parseEmbeddedOpen`、`createEmbeddedOpen`、`parseEmbeddedCancel`、`parseEmbeddedMessage`、`embeddedMessage`。
  - `./web`：子页面 `installEmbeddedWebModule({ allowedParentOrigins, mount })` 与父页面 `mountEmbeddedFrame({ container, url, sessionId, storageNamespace, parameters, timeoutMs?, onMessage? })`。
- **实例方法**：`getProjection()`、`complete(value)`、`cancel(reason?)`、`fail(error)`。
- **管线事件与生命周期**：导出常量 `EmbeddedEvents`（`complete`、`cancel`、`result`、`ready`）；监听 `embedded/complete`、`embedded/cancel` 与 `GAME_LOAD`，并在 `onAfterJump` / `onAfterRollback` 时将当前活跃会话租约重新绑定到宿主 `sessionId`，发出 `embedded/result`。
- **投影位置**：`view.plugins['@quajs/plugin-embedded']`（`EmbeddedProjection`）。

---

## `@quajs/plugin-fonts`

- **子路径导出**：`.`、`./contracts`
- **插件标识**：`FontsPlugin`（别名 `Plugin`），`id = 'fonts'`（`FONTS_PLUGIN_ID`）。无构造参数。
- **核心方法（及 `*WithEngine` 助手）**：`getProjection`、`registerFont(family, assetName, options?)`、`registerFonts(faces)`、`unregisterFont(idOrFamily)`、`clearFonts()`、`clearRuntimePackage(packageId)`。
- **契约工具**：`createInitialFontsProjection`、`cloneFontsProjection`、`cloneFontFaceProjection`、`fontFaceProjectionIdentity`、`fontFaceProjectionSignature`。
- **投影位置**：`view.plugins.fonts`（`FontsProjection`，包含 `faces: FontFaceProjection[]`、`requiredRuntimePackages` 与 `shadowedFaces`；当运行时包覆盖了同名/同标识键字体定义时，停用或卸载该包会从 `shadowedFaces` 栈自动恢复原有字体定义）。

---

## `@quajs/plugin-gallery`

- **子路径导出**：`.`、`./contracts`、`./surface`、`./script-compiler`
- **插件标识**：`GalleryPlugin`（别名 `Plugin`），`id = 'gallery'`（`GALLERY_PLUGIN_ID`），鉴赏场景 ID：`@quajs/plugin-gallery/scene`。
- **配置项 `GalleryPluginOptions`**：`profileId?: string`（默认 `'default'`）。
- **核心方法（及 `*WithEngine` 助手）**：`getProjection`、`getProfile`、`registerCatalog`、`registerEntry`、`registerEntries`、`clearRuntimePackage`（对应 `removeRuntimePackageGalleryContentWithEngine`）、`openScene`、`closeScene`、`unlockEntry`、`unlockEntries`、`resetProfile`；开发者设置作用域 `GALLERY_SETTINGS_SCOPE = '@quajs/plugin-gallery'`；界面工厂 `createGalleryUiSurfaceFeature(options?)`（`./surface`，支持 `layout: 'grid' | 'split'`）。
- **管线事件（监听 `GalleryRenderToLogicEvents`）**：`gallery/close_request`、`gallery/select_catalog_request`、`gallery/select_entry_request`、`gallery/select_content_request`、`gallery/update_filter_request`。
- **投影与持久化**：`view.plugins.gallery`（`GalleryProjection`，仅在 `sceneActive === true` 时填充目录与条目）；档案快照键 `@quajs/plugin-gallery:profile:<profileId>`。

---

## `@quajs/plugin-inventory`

- **子路径导出**：`.`、`./contracts`、`./script-compiler`
- **插件标识**：`InventoryPlugin`（别名 `Plugin`），`id = 'inventory'`（`INVENTORY_PLUGIN_ID`）。
- **配置项 `InventoryPluginOptions`**：`profileId?: string`（默认 `'default'`）。
- **核心方法（及 `*WithEngine` 助手）**：`defineInventoryCategory`、`defineInventoryItem`、`getProjection`、`getProfile`、`registerCategory`、`registerItem`、`registerItems`、`clearRuntimePackage`（对应 `removeRuntimePackageInventoryContentWithEngine`）、`grantItem`、`consumeItem`、`setItemQuantity`、`clearItem`、`hasItem`、`getItemQuantity`、`resetProfile`；开发者设置作用域 `INVENTORY_SETTINGS_SCOPE = '@quajs/plugin-inventory'`。
- **管线事件（发出 `InventoryLogicEvents`）**：`inventory/item_changed`、`inventory/profile_reset`。
- **投影与持久化**：`view.plugins.inventory` 仅保存轻量 `{ revision, profileId }`；调用 `getInventoryProjection(engine)` 获取完整 `InventoryProjection`。档案快照键 `@quajs/plugin-inventory:profile:<profileId>`。

---

## `@quajs/plugin-live2d`

- **子路径导出**：`.`、`./contracts`、`./animation`、`./script-compiler`、`./editor`、`./indexer`、`./editor.css`
- **补充阅读**：[Live2D 模型插件](/docs/plugins/live2d)
- **插件标识**：`Live2DPlugin`（别名 `Plugin`），`id = 'live2d'`（`LIVE2D_PLUGIN_ID`）。
- **配置项 `Live2DPluginOptions`**：`defaultAutoBlink?: boolean`、`defaultAutoBreath?: boolean`、`defaultPhysics?: boolean`、`defaultLipSync?: boolean`；开发者设置作用域 `LIVE2D_SETTINGS_SCOPE = '@quajs/plugin-live2d'`。
- **实例方法**：`getProjection`、`showInstance`、`updateInstance`、`hideInstance`、`removeInstance`、`clear`、`bindCharacter`、`unbindCharacter`、`playMotion`、`setExpression`、`setParams`、`setLipSync`、`removeRuntimePackage`。
- **引擎辅助函数（及单例包装）**：`getLive2DProjection`、`showLive2DWithEngine`、`updateLive2DWithEngine`、`hideLive2DWithEngine`、`removeLive2DWithEngine`、`clearLive2DWithEngine`、`bindCharacterLive2DWithEngine`、`unbindCharacterLive2DWithEngine`、`playLive2DMotionWithEngine`、`setLive2DExpressionWithEngine`、`setLive2DParamsWithEngine`、`setLive2DLipSyncWithEngine`、`removeRuntimePackageLive2DWithEngine`（以及对应的 `showLive2D` 等单例函数）；动画适配器（`./animation`）：`live2dInstanceTarget`、`registerLive2DAnimationAdapter`、`projectLive2DInstance`；编辑器与索引器（`./editor`、`./indexer`）：`live2dEditorPlugin`、`live2dEditorIndexer`。
- **管线事件（监听 `Live2DRenderToLogicEvents`）**：`live2d/motion-ended`、`live2d/error`。
- **投影与关联**：`view.plugins.live2d`（`Live2DViewProjection`，含独立舞台实例 `instances` 与角色绑定 `characters`）；在支持 `<Embed>` 槽位的渲染目标上可结合 `Live2DEmbed`（`view.embedLayers` / `character.metadata`）合成上屏。

---

## `@quajs/plugin-settings`

- **子路径导出**：`.`、`./builtin`、`./contracts`、`./form`、`./surface`、`./schema`、`./storage`
- **插件标识**：`SettingsPlugin`（别名 `Plugin`），`id = 'settings'`（`SETTINGS_PLUGIN_ID`）。
- **配置项 `SettingsPluginOptions`**：
  - `profileId?: string`（默认 `'default'`）
  - `storage?: SettingsStorageAdapter`（默认 `createMemorySettingsStorage()`）
  - `builtin?: boolean | BaseSettingsScopeOptions`（默认 `true`，注册 `@quajs/plugin-settings` 基础作用域：`locale`、`textSpeedCps`、`autoAdvanceDelayMs`、`skipMode`、`confirmBeforeQuit`、`frameRateLimit`）
  - `onError?: (error, context) => void`
- **核心方法（及 `*WithEngine` / 注册表助手）**：`registerScope` / `registerSettingsScope`、`getProjection` / `getSettingsProjection`、`getDeveloperValues` / `getSettingsDeveloperValues`、`getPlayerValues` / `getSettingsPlayerValues`、`updatePlayerSettings` / `updatePlayerSettingsWithEngine`、`resetPlayerSettings` / `resetPlayerSettingsWithEngine`、`resetAllPlayerSettings` / `resetAllPlayerSettingsWithEngine`、`getSettingsBridge`、`getSettingsScopeRegistry`。
- **表单与 Schema 工具（`./schema`、`./form`、`./surface`）**：`createSettingsScopeProjection`、`validateSettingsPatch`、`createSettingsFormProjection`、`createSettingsValuePatch`、`parseSettingsControlValue`、`createSettingsUiSurfaceFeature({ resolvePanelBounds? })`。
- **管线事件（监听 `SettingsRenderToLogicEvents`）**：`settings/update_request`、`settings/reset_scope_request`、`settings/reset_all_request`；变更后发出 `LogicToRenderEvents.VIEW_UPDATE`。
- **投影位置**：`view.plugins.settings`（`SettingsProjection`，仅包含面向玩家的可见字段）。

---

## `@quajs/plugin-spine`

- **子路径导出**：`.`、`./contracts`、`./animation`、`./script-compiler`、`./editor`、`./indexer`、`./editor.css`
- **补充阅读**：[Spine 骨骼插件](/docs/plugins/spine)
- **插件标识**：`SpinePlugin`（别名 `Plugin`），`id = 'spine'`（`SPINE_PLUGIN_ID`）。
- **配置项 `SpinePluginOptions`**：`defaultMix?: number`、`defaultTimeScale?: number`、`defaultPremultipliedAlpha?: boolean`、`defaultLipSync?: boolean`；开发者设置作用域 `SPINE_SETTINGS_SCOPE = '@quajs/plugin-spine'`。
- **实例方法**：`getProjection`、`showInstance`、`updateInstance`、`hideInstance`、`removeInstance`、`clear`、`bindCharacter`、`unbindCharacter`、`playAnimation`、`clearTrack`、`setSkin`、`setLipSync`、`removeRuntimePackage`。
- **引擎辅助函数（及单例包装）**：`getSpineProjection`、`showSpineWithEngine`、`updateSpineWithEngine`、`hideSpineWithEngine`、`removeSpineWithEngine`、`clearSpineWithEngine`、`bindCharacterSpineWithEngine`、`unbindCharacterSpineWithEngine`、`playSpineAnimationWithEngine`、`clearSpineTrackWithEngine`、`setSpineSkinWithEngine`、`setSpineLipSyncWithEngine`、`removeRuntimePackageSpineWithEngine`（以及对应的 `showSpine` 等单例函数）；动画适配器（`./animation`）：`spineInstanceTarget`、`registerSpineAnimationAdapter`、`projectSpineInstance`；编辑器与索引器（`./editor`、`./indexer`）：`spineEditorPlugin`、`spineEditorIndexer`、`parseSpineAtlasText`。
- **管线事件（监听 `SpineRenderToLogicEvents`）**：`spine/animation-ended`、`spine/error`。
- **投影与关联**：`view.plugins.spine`（`SpineViewProjection`，含独立舞台实例 `instances` 与角色绑定 `characters`）；在支持 `<Embed>` 槽位的渲染目标上可结合 `SpineEmbed`（`view.embedLayers` / `character.metadata`）合成上屏。

---

## `@quajs/plugin-sprite`

- **子路径导出**：`.`、`./contracts`、`./build`、`./vite`
- **定位**：构建与契约包（非 `BaseEnginePlugin`），负责 PSD/PSB 立绘差分提取，以及 `sprite.manifest.json` 和 `ui-skin.manifest.json` 九宫格皮肤解析。
- **构建与开发插件**：
  - `SpriteQuackPlugin` / `createSpriteQuackPlugin({ generateMissingManifests?: boolean })`（`./build`）
  - `createSpriteVitePlugin({ enabled?, source?, devVfsBase? })`（`./vite`，监听文件改动并推送 Vite `qua-assets:update` 热更新事件）
- **契约解析函数（`./contracts` & `.`）**：路径与类型判定 `normalizeSpritePath`、`stripCharactersRoot`、`isSpriteManifestPath`、`isSpriteImagePath`；立绘清单 `resolveSpriteReference`、`resolveSpriteFamily`、`getSpriteManifestPath`、`resolveSpriteAssetPath`、`normalizeSpriteManifest`、`serializeSpriteManifest`、`createSpriteManifestFromAssets`、`resolveSpriteProjection(manifest, sprite?, expression?)`；九宫格皮肤 `resolveSpriteSkinReference`、`getSpriteSkinManifestPath`、`normalizeSpriteSkinManifest`、`serializeSpriteSkinManifest`、`resolveSpriteSkinProjection(manifest, skin?, state?)`、`isSpriteSkinStateName`。

---

## `@quajs/plugin-story-graph`

- **子路径导出**：`.`、`./script-compiler`
- **插件标识**：`StoryGraphPlugin`，`id = 'storyGraph'`（`STORY_GRAPH_PLUGIN_ID`）。
- **配置项 `StoryGraphPluginOptions`**：`defaultCursorId?: string`（默认 `'main'`）。
- **核心方法（及 `*WithEngine` 助手）**：`getProjection`、`registerGraph`、`registerDelta`、`clearRuntimePackage`（对应 `removeRuntimePackageStoryGraphContentWithEngine`）、`enterPoint`、`jumpToPoint`、`emitEvent`、`unlockNode`、`lockNode`、`isNodeUnlocked`、`setChapterSelect`、`getChapterSelectProjection`、`jumpToChapterSelectNode`、`recordChoiceEdge`、`recordChoiceEdges`、`resolveTarget`（自动注册到引擎 `registerStoryTargetResolver`）、`setMetadata`（支持 `@Chapter`、`@Scene`、`@Entry`、`@Node`、`@Interaction`、`@Label`、`@Lane`、`@Route`、`@StoryTimeline`、`@Protagonist`）、`createInitialStoryGraphProjection`。
- **管线事件（监听）**：核心 `DIALOGUE_CHOICE` 与 `USER_CHOICE_SELECT`（自动记录玩家选项边与路径解锁）。
- **投影位置**：`view.plugins.storyGraph`（`StoryGraphProjection`，含 `graphs`、记录运行期步骤变更的 `recorded`、`cursors`、`unlockedNodes`、`events` 与 `chapterSelect.nodes`）。

---

## `@quajs/plugin-ui-surface`

- **子路径导出**：`.`
- **补充阅读**：[QuaUI 界面插件](/docs/plugins/ui-surface)
- **插件标识**：`UiSurfacePlugin`，`id = 'ui-surface'`（`UI_SURFACE_PLUGIN_ID`）。
- **核心导出与方法（及 `*WithEngine` 助手）**：
  - 声明与组合：`defineUiSurface(definition)`、`<UiSlot id="..." />`（兼容 `name="..."`）
  - 界面管理：`registerSurface(definition)`、`getRegisteredSurfaces()`、`openSurface(surfaceId, props?)`、`updateSurface(surfaceId, propsPatch)`、`closeSurface(surfaceId)`、`projectSurface(surfaceId)`、`syncWithProjectionState()`、`getProjection()`
  - 跨包槽位：`registerSlotContribution(slotId, contribution)`、`getSlotContributions(slotId)`
  - 运行期包集成：`activatePackageSurfaces(...)`、`deactivatePackageSurfaces(packageId)`、`clearRuntimePackage(packageId)`
  - 引擎辅助函数：`openUiSurfaceWithEngine`、`updateUiSurfaceWithEngine`、`closeUiSurfaceWithEngine`
- **管线事件与生命周期**：监听 `RenderToLogicEvents.UI_INTENT` 并按界面动作绑定表派发回逻辑层回调；实现 `onRuntimePackageDisable`、`onRuntimePackageEnable`、`onAfterLoad`、`onAfterRollback`、`onAfterJump` 与自动故障隔离边界（Fault Boundary）。
- **投影位置**：界面打开状态与 `props` 持久化在 `view.plugins['ui-surface']`（`UiSurfacePluginProjection`），编译后的 `NativeUiSurfaceProjection` 写入 `view.ui.overlays[openRecord.overlayId]`。
