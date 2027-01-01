---
title: "Feature Plugins and QuaScript Decorators API"
description: "API reference for the 16 official feature plugins, @quajs/character, and QuaScript decorators covering options, events, and view projections."
order: 3
---

QuaEngine splits non-core narrative features into standalone official plugins. Every `BaseEnginePlugin` implementation uses the same wiring pattern:

- Register with `engine.use(new SomePlugin(options))`.
- Access the instance with `engine.getPluginById<SomePlugin>(PLUGIN_ID)`, or call the plugin's exported `*WithEngine(engine, ...)` helpers directly.
- Renderers read readonly projections from `engine.getViewState().plugins[pluginId]` (`AnimationPlugin` writes to `view.animations`; `BackgroundPlugin` writes to `view.background`).

---

## QuaScript Decorators Reference

| Package | Decorators | Parameters | Purpose |
| --- | --- | --- | --- |
| `@quajs/engine` | `@FlowControl` / `@FlowControlPolicy` / `@ResetFlowControlPolicy` | `(mode\|options)` / `(policy)` / `()` | Set flow-control mode and section-level flow policy |
| `@quajs/engine` | `@Skippable` / `@NoSkip` / `@Forwardable` / `@NoForward` / `@AutoAdvanceable` / `@NoAutoAdvance` | `()` | Toggle skip, fast-forward, and auto-advance permissions |
| `@quajs/engine` | `@RollbackAnchor` / `@RollbackBoundary` / `@FixRollback` / `@NoRollback` | `(reason?, metadata?)` / `(metadata?)` | Insert rollback anchors, irreversible boundaries, or rollback locks |
| `@quajs/engine` | `@Choice` / `@SaveToSlot` / `@LoadFromSlot` / `@QuickSave` / `@QuickLoad` / `@AutoSave` | `(text, target?, options?)` / `(slotId, metadata?, options?)` / `(slotId)` / `()` | Declare choices or trigger slot save/load, quick save/load, and auto-save |
| `@quajs/engine` | `@PushScene` / `@PopScene` / `@GotoScene` | `(scene(id), options?)` / `()` / `(scene(id), beforeReveal?)` | Resumable scene push, pop, and transition inside scripts |
| `@quajs/character` | `@Speaker` / `@SpeakerName` / `@SpeakerStyle` | `(character)` / `(speaker)` / `(style)` | Resolve the dialogue speaker profile, or override speaker name and style for one line |
| `@quajs/character` | `@ShowCharacter` / `@HideCharacter` / `@HideAllCharacters` / `@MoveCharacter` / `@SetSprite` / `@SetExpression` | `([character,] options?)` / `(character?)` / `()` / `(character?, x?, y?, scale?, rotation?, anchor?)` / `(asset, character?)` / `(expression?, character?)` | Show, hide, clear the visible cast, position, and switch character sprites and expressions |
| `@quajs/character` | `@CharacterFade` / `@CharacterEnter` / `@CharacterExit` | `(character, from, to, duration?, optionsOrWait?)` / `(character, direction, duration?, optionsOrWait?, wait?)` | Animate character opacity, entry, and exit via `@quajs/plugin-animation` |
| `@quajs/plugin-achievement` | `@UnlockAchievement` / `@OpenAchievementBoard` | `(idOrIds, options?)` / `(options?)` | Unlock achievements or open the achievement board scene |
| `@quajs/plugin-animation` | `@DefineAnimation` / `@AnimationTimeline` / `@Key` / `@PlayAnimation` | `(id, duration)` / `(duration, wait?)` / `([target,] prop, at, val, easing?)` / `(id, ...bindings, wait?)` | Define animations, author keyframes, and play stage or shader animations |
| `@quajs/plugin-audio` | `@AudioChapter` / `@LineId` | `(chapterId, options?)` / `(lineId)` | Configure default chapter tracks/voice maps and bind dialogue line voice IDs |
| `@quajs/plugin-audio` | `@PlayVoice` / `@PlayBGM` / `@PlaySFX` / `@PlayAmbient` | `(assetKey \| null?, options?)` / `(assetKey, options?)` | Play voice (`null` silences an unvoiced branch), BGM, SFX, or ambient audio on the matching bus |
| `@quajs/plugin-audio` | `@SetAudioGain` / `@SetAudioPlaybackRate` / `@SetAudioEq` / `@SetAudioAutomation` | `(target, gainOrCurve, options?)` / `(target, rate)` / `(target, bands, options?)` / `(target, propertyPath, curve, options?)` | Set bus/track gain, playback rate (`0.25..4`), EQ, and automation curves |
| `@quajs/plugin-audio` | `@SetAudioSpatial` / `@SetAudioListener` / `@SetAudioRoom` | `(target, spatial?, options?)` / `(listener?, options?)` / `(room?)` | Place a track around the listener, move the listener, and set the acoustics of the current place |
| `@quajs/plugin-audio` | `@SetAudioEffect` / `@ClearAudioEffect` | `(target, effect, params?, { durationMs }?)` / `(target, effect?)` | Run a live effect on playing tracks, move its parameters, and remove it |
| `@quajs/plugin-audio` | `@StopAudio` / `@PauseAudio` / `@ResumeAudio` / `@SeekAudio` / `@StopVoice` / `@StopBGM` / `@StopSFX` / `@StopAmbient` | `(target?, options?)` / `(target, positionMs, options?)` / `(options?)` | Stop, pause, resume, and seek audio playback (the four channel-specific stop aliases take `(options?)`) |
| `@quajs/plugin-background` | `@SetBackground` / `@ClearBackground` / `@VideoBackground` | `(asset, options?)` / `()` / `(asset, options?)` | Set an image or video background, or clear the background |
| `@quajs/plugin-background` | `@SetLayeredBackground` / `@BackgroundLayer` / `@RemoveBackgroundLayer` / `@ClearBackgroundLayers` | `(options?)` / `(layerId, asset, options?)` / `(layerId)` / `()` | Manage multi-layer composite backgrounds |
| `@quajs/plugin-background` | `@BackgroundTransition` / `@BackgroundLayerTransition` / `@ShowCgOverlay` / `@HideCgOverlay` | `(typeOrIntent, duration?, easing?)` / `(layerId, type?, duration?, easing?)` / `(asset, options?)` / `(options?)` | Trigger background/layer transitions and show or hide fullscreen CG overlays |
| `@quajs/plugin-backlog` | `@Backlog` / `@NoBacklog` | `(policy?)` / `()` | Control whether the next line or choice enters backlog, allows rewind, or replays voice |
| `@quajs/plugin-gallery` | `@UnlockGallery` / `@OpenGalleryScene` | `(entryIdOrIds, options?)` / `(options?)` | Unlock gallery entries or open the gallery viewer scene |
| `@quajs/plugin-inventory` | `@GrantInventoryItem` / `@ConsumeInventoryItem` / `@SetInventoryItemQuantity` | `(itemId, qtyOrOptions?)` / `(itemId, quantity, options?)` | Add or consume (`qtyOrOptions?`) or set (`quantity, options?`) player inventory item quantities |
| `@quajs/plugin-live2d` | `@ShowLive2D` / `@UpdateLive2D` / `@HideLive2D` / `@RemoveLive2D` / `@ClearLive2D` | `(id, modelOrOptions, options?)` / `(id, patch)` / `(id)` / `()` | Show, update, hide, remove, or clear standalone Live2D model instances |
| `@quajs/plugin-live2d` | `@BindCharacterLive2D` / `@UnbindCharacterLive2D` / `@PlayLive2DMotion` / `@SetLive2DExpression` / `@SetLive2DParams` / `@SetLive2DLipSync` | `(target?, ...args)` | Bind character Live2D models, play motions, switch expressions, override parameters, and drive lip sync |
| `@quajs/plugin-spine` | `@ShowSpine` / `@UpdateSpine` / `@HideSpine` / `@RemoveSpine` / `@ClearSpine` | `(id, skeletonOrOptions, options?)` / `(id, patch)` / `(id)` / `()` | Show, update, hide, remove, or clear standalone Spine skeleton instances |
| `@quajs/plugin-spine` | `@BindCharacterSpine` / `@UnbindCharacterSpine` / `@PlaySpineAnimation` / `@ClearSpineTrack` / `@SetSpineSkin` / `@SetSpineLipSync` | `(target?, ...args)` | Bind character Spine skeletons, control multi-track animations, switch skins, and drive lip sync |
| `@quajs/plugin-story-graph` | `@Chapter` / `@Scene` / `@Entry` / `@Node` / `@Interaction` / `@Label` / `@Lane` / `@Route` / `@StoryTimeline` / `@Protagonist` | `(id, metadata?)` | Tag current story-point metadata and register it in the story graph |
| `@quajs/plugin-story-graph` | `@EmitStoryEvent` / `@ChapterSelect` | `(type, payload?)` / `(options?)` | Record a story event or expose the current node to chapter select |
| `@quajs/plugin-ui-surface` | `@OpenUiSurface` / `@UpdateUiSurface` / `@CloseUiSurface` | `(surfaceId, props?)` / `(surfaceId, propsPatch)` / `(surfaceId)` | Open, patch, or close logic-layer QuaUI TSX/QSS surfaces |

---

## `@quajs/character`

- **Subpath exports**: `.`, `./animation`, `./script-compiler`
- **See also**: [Character profiles and staging](/docs/en/reference/character)
- **Role**: Character definitions, registry, dialogue/narration, and stage positioning helpers.

### Core API

- **Runtime configuration and registration**: `configureCharacterRuntime(options)`, `clearCharacterRuntime()`, `createCharacter(name, options?)`, `registerCharacter(profile)`, `registerCharacters(profiles)`, `clearCharacterRegistry()`, `getCharacterProfiles()`, `resolveCharacterRef(ref)`, `resolveCharacterId(ref)`, `useCharacter(...names)`. The registry stores profiles by `(contentPackageId, id)` (from `profile.metadata?.contentPackageId`) and resolves references in order: active runtime package, host, then newest other package.
- **`QuaCharacter` instance methods**: `id`, `name`, `configure(defaults)`, `getDefaults()`, `speak(text, options?)`, `show(options?)`, `hide()`, `move(position)`, `expression(nextExpression?)`, `sprite(nextSprite?)`, `getSpriteAssets(options?)`.
- **Action helpers (global singleton and `*WithEngine(engine, ...)` variants)**: `speak`, `narrate`, `show`, `hide`, `hideAllCharacters`, `move`, `stageCharacters`, `expression`, `sprite`; plus singleton-only `setCurrentSprite(spriteAsset, character?)` (falls back to the active dialogue speaker when `character` is omitted; has no `*WithEngine` variant).
- **`./animation` motion presets and playback helpers**: `createCharacterMotionTimeline`, `playCharacterMotionWithEngine`, `playCharacterFadeWithEngine`, `playCharacterEnterWithEngine`, `playCharacterExitWithEngine`, `fadeInCharacter`, `fadeOutCharacter`, `enterCharacter`, `exitCharacter`, `enterCharacterFromLeft/Right/Top/Bottom`, `exitCharacterToLeft/Right/Top/Bottom`, `characterMotionPresets`.
- **QuaScript decorators (12)**: `@Speaker`, `@SpeakerName`, `@SpeakerStyle`, `@SetSprite`, `@ShowCharacter`, `@HideCharacter`, `@HideAllCharacters`, `@MoveCharacter`, `@SetExpression`, `@CharacterFade`, `@CharacterEnter`, `@CharacterExit`.

---

## `@quajs/plugin-achievement`

- **Subpath exports**: `.`, `./contracts`, `./surface`, `./script-compiler`
- **Plugin identifier**: `AchievementPlugin` (alias `Plugin`), `id = 'achievement'` (`ACHIEVEMENT_PLUGIN_ID`), board scene ID: `@quajs/plugin-achievement/scene`.
- **Options (`AchievementPluginOptions`)**:
  - `profileId?: string` (default `'default'`)
  - `notifications?: { mode?: 'none' | 'toast' | 'board', durationMs?: number, overlayStack?, stackPriority?, zIndex? }` (default `mode = 'toast'`, `durationMs = 3200`)
- **Core methods (and `*WithEngine` helpers)**: `getProjection`, `getProfile`, `registerGroup`, `registerAchievement`, `registerDefinitions`, `clearRuntimePackage` (via `removeRuntimePackageAchievementContentWithEngine`), `openBoard`, `closeBoard`, `unlockAchievement`, `unlockAchievements`, `setProgress`, `incrementProgress`, `setCounter`, `incrementCounter`, `hasAchievement`, `evaluateCondition`, `evaluateDefinitions`, `setNotificationMode`, `registerRewardHandler`, `resetProfile`.
- **Builders, settings scope, and listeners**: `defineAchievement`, `defineAchievementGroup`, `onAchievementUnlocked`, `achievementCondition` (`all`, `any`, `not`, `achievementUnlocked`, `galleryUnlocked`, `progressAtLeast`, `counterAtLeast`, `runtimePackageActive`, `storyPoint`, `storyMetadata`), `achievementReward` (`unlockGalleryEntries`, `unlockAchievements`, `openBoard`, `custom`); settings scope `ACHIEVEMENT_SETTINGS_SCOPE = '@quajs/plugin-achievement'`; QuaUI surface factory `createAchievementUiSurfaceFeature()` (`./surface`).
- **Pipeline events (listened)**: `achievement/open_board_request`, `achievement/close_board_request`, `achievement/select_group_request`, `achievement/select_achievement_request`, `achievement/update_filter_request`, `achievement/dismiss_notification_request`.
- **Projection and persistence**: `view.plugins.achievement` (`AchievementProjection`); cross-save profile snapshot key `@quajs/plugin-achievement:profile:<profileId>`.

---

## `@quajs/plugin-animation`

- **Subpath exports**: `.`, `./script-compiler`
- **Plugin identifier**: `AnimationPlugin` (alias `Plugin`), `id = 'animation'`.
- **Options (`AnimationPluginOptions`)**: `strictAdapters?: boolean` (default `false`; warns once instead of throwing when an adapter or target is missing).
- **Core methods (and `*WithEngine` helpers)**:
  - Definition and registration: `defineAnimation`, `defineLayerShaderAnimation(shader, timing)`, `defineAnimationKeyframe`, `registerAnimation`.
  - Playback and control: `playAnimation(definitionId, options?)`, `playTimeline(timeline, options?)`, `playLayerShader(shader, timing, options?)`, `pause(playbackId)`, `resume(playbackId)`, `stop(playbackIdOrTarget?, definitionId?)`, `seek(playbackId, time)`, `wait(playbackIdOrTarget?, definitionId?)`.
  - Target adapters: `registerAnimationTargetAdapter(kind, adapter)`; built-in target kinds: `character`, `background`, `shader`, `backgroundTransition`, `backgroundLayer`, `stage`, `camera`, `dialogue`, `richText`, `richTextBlock`, `richTextSpan`, `choices`, `choice`, `ui`, `audioBus`, `audioTrack`, `effect`.
  - Visual novel motion presets (`visualNovelMotionPresets`): `characterEnter`, `characterExit`, `characterHop`, `characterBreath`, `characterBlink`, `stageShake`, `stageFlash`, `stageFade`, `dialogueTransition`, `choicesStagger`, `backgroundCrossfade`.
- **Timeline defaults**: `delay = 0`, `playbackRate = 1`, `fill = 'forwards'`, `direction = 'normal'`, `commit = 'final'`.
- **Projection location**: Writes directly to core `view.animations` (`ActiveAnimationProjection[]`), and can commit final values back to the target projection on completion.

---

## `@quajs/plugin-asset-loading`

- **Subpath exports**: `.`, `./contracts`, `./surface`
- **Plugin identifier**: `AssetLoadingPlugin` (alias `Plugin`), `id = 'asset-loading'` (`ASSET_LOADING_PLUGIN_ID`).
- **Options (`AssetLoadingPluginOptions`)**: `nativeStartup?: 'skip' | NativeStartupOptions` (`revealAfterMs`, `minVisibleMs`, `handoffGraceMs`, and synchronous `strategy(context)` returning `'show' | 'skip' | { waitMs: number }`).
- **Startup bootstrap factory**: `defineBootstrap(options: BootstrapOptions)` returns `{ surface, start(engine) }`:
  - `entry`: Entry scene `SceneChoiceTarget` or resolver function
  - `title?: string` (default `'Loading'`)
  - `loadingSurface?`: Custom QuaUI loading screen render function
  - `prepare?: (report, engine) => Promise<void>`
- **Instance methods**: `getProjection()`, `run<T>(title, task, beforeReveal?)` (transitions to `state: 'error'` on failure and waits for a retry event; `beforeReveal(result)` may return an optional `() => void` release callback invoked after hiding the loading view), `prepareRenderer(title, images, onPrepared?)` (prewarms up to 12 unique local images per batch and passes `{ presented: boolean }` to `onPrepared`). `onBeforeJump()`, `onBeforeRollback()`, `onBeforeLoad()`, and `destroy()` cancel pending loading waits automatically.
- **Surface factory (`./surface`)**: `createAssetLoadingUiSurfaceFeature(options?)` (default palette `#171c22` / `#e7e3d8` / `#b49b71`).
- **Pipeline events and middleware**: The plugin listens for `asset-loading/retry`, `asset-loading/renderer-progress` and optional `asset-loading/startup-check` events. During loading its middleware blocks `user/*`, `ui/intent` (allowing `action === 'asset-loading-retry'`), and `choice/select`.
- **Projection location**: `view.plugins['asset-loading']` (`AssetLoadingProjection`).

---

## `@quajs/plugin-audio`

- **Subpath exports**: `.`, `./contracts`, `./animation`, `./script-compiler`
- **Plugin identifier**: `AudioPlugin`, `id = 'audio'` (`AUDIO_PLUGIN_ID`).
- **Options (`AudioPluginOptions`)**:
  - `defaultProjection?: Partial<AudioViewProjection>` (initializes five buses by default: `master`, `bgm`, `voice`, `sfx`, and `ambient`, with `gainDb = 0`)
  - `defaultSpatial?: Partial<Record<AudioChannel, AudioSpatialProjection>>`: placement for tracks of a kind that name none themselves, such as voices that follow their speaker
  - `rooms?: Record<string, AudioRoomProjection>`: rooms of your game by name, for `setRoom` and `@SetAudioRoom`
  - `effects?: Record<string, AudioLiveEffect>`: live effects of your game by name, for `effect`, `setEffect`, and `@SetAudioEffect`
  - `maxConcurrentSfx?: number` (default `16`) and `maxConcurrentSfxPerAsset?: number` (default `4`)
  - `voiceInterruptFadeOutMs?: number` (default `100`; fade-out duration in milliseconds when an interruptible voice line is advanced past, skipped/fast-forwarded, or replaced)
- **Core methods (and `*WithEngine` helpers)**: `getProjection`, `configureChapter`, `playVoice` (pass `null` or `@PlayVoice(null)` to silence an unvoiced branch under a chapter `voiceMap` and clear the replay target), `playBGM`, `playSFX`, `playAmbient`, `setGain`, `setPlaybackRate` (clamped to `0.25..4`), `setEq`, `setSpatial`, `setListener`, `setRoom`, `setEffect`, `clearEffect`, `setAutomation`, `stop`, `pause`, `resume`, `seek`, `stopVoice`, `stopBGM`, `stopSFX`, `stopAmbient`, `stopRuntimePackage`, `clearRuntimePackage`; helper exports `dbToGain`, `createInitialAudioProjection`, `cloneAudioProjection`.
- **Rooms**: `small-room`, `studio`, `corridor`, `hall`, `tunnel`, `outdoors`, a name from `rooms`, or `{ sizeMeters, decayMs, damping, level }`. A room lasts until the next `setRoom`, is saved with the game, and is heard only by tracks with a placement. Web, Native, Godot, and Unity render rooms; Cocos warns once and plays without them. See [Space and rooms](/docs/en/plugins/audio#space-and-rooms).
- **Live effects**: `phone`, `radio`, `walkie-talkie`, `tape`, `behind-door`, `loudspeaker`, or a name from `effects`. Play options take `effect: name | { name, params }`; `setAutomation` accepts the path `effects.<name>.<parameter>`. Runtime packages use `defineAudioEffectsWithEngine(engine, packageId, effects)`. Web, Native, Godot, and Unity run them; Cocos warns once and plays the clean sound. See [Live effects](/docs/en/plugins/audio#live-effects).
- **Animation helpers (`./animation`)**: `audioBusTarget`, `audioTrackTarget`, `bgmAudioTrackTarget`, `createAudioGainTimeline`, `playAudioGainTimelineWithEngine`, `fadeAudioGain`, `fadeBgmIn`, `fadeBgmOut`, `createAudioSpatialTimeline`, `createAudioOrbitTimeline`.
- **Settings scope**: `AUDIO_SETTINGS_SCOPE = '@quajs/plugin-audio'` (automatically registers five bus volume sliders from `-80..12 dB` plus `spatialOutputProfile`: `'headphones' | 'speakers' | 'off'` with `@quajs/plugin-settings`).
- **Pipeline events (listens to `AudioRenderToLogicEvents`)**: `audio/ended`, `audio/interrupted`, `audio/unlocked`, `audio/error`.
- **Projection location**: `view.plugins.audio` (`AudioViewProjection`).

---

## `@quajs/plugin-background`

- **Subpath exports**: `.`, `./animation`, `./script-compiler`
- **Plugin identifier**: `BackgroundPlugin` (alias `Plugin`), `id = 'background'`. Takes no constructor options.
- **Core methods (and `*WithEngine` helpers)**: `setBackground` (default `crossfade` 300ms), `clearBackground`, `clearRuntimePackage`, `setVideoBackground`, `setLayeredBackground`, `addLayer`, `updateLayer`, `removeLayer`, `clearLayers`, `showCgOverlay` (default `id = 'cg-overlay'`, `duration = 420`, `zIndex = 900`), `hideCgOverlay` (default `duration = 360`), `transitionBackground`, `transitionLayer`, `defineBackgroundTransition` (validates numeric tracks or WGSL/GLSL shaders up to 64 KiB with 4-element `params`).
- **Animation presets (`./animation`)**: `createBackgroundMotionTimeline`, `playBackgroundMotionWithEngine`, `zoomIn`, `zoomOut`, `pan`, `kenBurns`, `layerDrift`, `fadeZoom`, `backgroundMotionPresets`.
- **Pipeline events**: When a renderer listener is attached, emits `LogicToRenderEvents.BACKGROUND_PREPARE` and waits for `RenderToLogicEvents.BACKGROUND_READY` (30-second timeout) before running a full-image crossfade transition.
- **Projection location**: Writes to core `view.background` (`ViewBackgroundProjection`).

---

## `@quajs/plugin-backlog`

- **Subpath exports**: `.`, `./contracts`, `./surface`, `./script-compiler`
- **Plugin identifier**: `BacklogPlugin`, `id = 'backlog'` (`BACKLOG_PLUGIN_ID`).
- **Options (`BacklogPluginOptions`)**:
  - `retention?: { scope?: 'chapter' | 'route' | 'timeline' | 'global', maxEntries?: number }` (default `'chapter'`, `200`)
  - `defaultPolicy?: { include?: boolean, rewindable?: boolean, voiceReplay?: boolean, tags?: readonly string[] }` (default `include: true`, `rewindable: false`, `voiceReplay: true`)
  - `filter?: (entry, ctx) => boolean`
- **Core methods and settings scope**: `getProjection` / `getBacklogProjection`, `createInitialBacklogProjection(options?)`, `setPolicy` / `setBacklogPolicyWithEngine` (one-shot policy applied to the next recorded entry), `setVisible` / `setBacklogVisibleWithEngine` (closing the backlog stops any active backlog voice replay track), `clearRuntimePackage`; developer settings scope `BACKLOG_SETTINGS_SCOPE = '@quajs/plugin-backlog'`; surface factory `createBacklogUiSurfaceFeature(options?: BacklogUiSurfaceOptions)` (`./surface`, supporting `density` and `resolvePanelBounds`).
- **Pipeline events (listened)**: Core `DIALOGUE_SHOW` / `DIALOGUE_CHOICE`, plus `backlog/open_request`, `backlog/close_request`, `backlog/jump_request`, `backlog/replay_voice_request` (optionally coordinates with `@quajs/plugin-audio` to replay voice lines).
- **Projection location**: `view.plugins.backlog` (`BacklogProjection`).

---

## `@quajs/plugin-embedded`

- **Subpath exports**: `.`, `./protocol`, `./session`, `./web`, `./package.json`
- **Plugin identifier**: `EmbeddedSessionPlugin`, `id = '@quajs/plugin-embedded'` (`EMBEDDED_PLUGIN_ID`).
- **Constructor**: `new EmbeddedSessionPlugin(request: EmbeddedOpen, hooks?: { beforeResult?, onResult? })`.
- **Session and protocol helpers**:
  - `./session`: `createEmbeddedSession(request, emit)` returns `{ request, context, attach(engine, hooks?), ready(), receive(value), beforeClose(), failStartup(error), closed(error?) }`.
  - `./protocol`: `EMBEDDED_PROTOCOL = 'qua-embedded'`, `EMBEDDED_VERSION = 1`, `cloneEmbeddedJson`, `parseEmbeddedOpen`, `createEmbeddedOpen`, `parseEmbeddedCancel`, `parseEmbeddedMessage`, `embeddedMessage`.
  - `./web`: Child-frame `installEmbeddedWebModule({ allowedParentOrigins, mount })` and host-page `mountEmbeddedFrame({ container, url, sessionId, storageNamespace, parameters, timeoutMs?, onMessage? })`.
- **Instance methods**: `getProjection()`, `complete(value)`, `cancel(reason?)`, `fail(error)`.
- **Pipeline events and lifecycle**: Exports `EmbeddedEvents` (`complete`, `cancel`, `result`, `ready`); listens to `embedded/complete`, `embedded/cancel`, and `GAME_LOAD`, rebinds the active host `sessionId` lease on `onAfterJump` and `onAfterRollback`, and emits `embedded/result`.
- **Projection location**: `view.plugins['@quajs/plugin-embedded']` (`EmbeddedProjection`).

---

## `@quajs/plugin-fonts`

- **Subpath exports**: `.`, `./contracts`
- **Plugin identifier**: `FontsPlugin` (alias `Plugin`), `id = 'fonts'` (`FONTS_PLUGIN_ID`). Takes no constructor options.
- **Core methods (and `*WithEngine` helpers)**: `getProjection`, `registerFont(family, assetName, options?)`, `registerFonts(faces)`, `unregisterFont(idOrFamily)`, `clearFonts()`, `clearRuntimePackage(packageId)`.
- **Contract helpers**: `createInitialFontsProjection`, `cloneFontsProjection`, `cloneFontFaceProjection`, `fontFaceProjectionIdentity`, `fontFaceProjectionSignature`.
- **Projection location**: `view.plugins.fonts` (`FontsProjection`, containing `faces: FontFaceProjection[]`, `requiredRuntimePackages`, and `shadowedFaces`; when a runtime package overrides an existing face identity, deactivating or unloading that package restores the previous face from `shadowedFaces`).

---

## `@quajs/plugin-gallery`

- **Subpath exports**: `.`, `./contracts`, `./surface`, `./script-compiler`
- **Plugin identifier**: `GalleryPlugin` (alias `Plugin`), `id = 'gallery'` (`GALLERY_PLUGIN_ID`), viewer scene ID: `@quajs/plugin-gallery/scene`.
- **Options (`GalleryPluginOptions`)**: `profileId?: string` (default `'default'`).
- **Core methods (and `*WithEngine` helpers)**: `getProjection`, `getProfile`, `registerCatalog`, `registerEntry`, `registerEntries`, `clearRuntimePackage` (via `removeRuntimePackageGalleryContentWithEngine`), `openScene`, `closeScene`, `unlockEntry`, `unlockEntries`, `resetProfile`; developer settings scope `GALLERY_SETTINGS_SCOPE = '@quajs/plugin-gallery'`; surface factory `createGalleryUiSurfaceFeature(options?)` (`./surface`, supports `layout: 'grid' | 'split'`).
- **Pipeline events (listens to `GalleryRenderToLogicEvents`)**: `gallery/close_request`, `gallery/select_catalog_request`, `gallery/select_entry_request`, `gallery/select_content_request`, `gallery/update_filter_request`.
- **Projection and persistence**: `view.plugins.gallery` (`GalleryProjection`, populated with catalogs and entries only while `sceneActive === true`); profile snapshot key `@quajs/plugin-gallery:profile:<profileId>`.

---

## `@quajs/plugin-inventory`

- **Subpath exports**: `.`, `./contracts`, `./script-compiler`
- **Plugin identifier**: `InventoryPlugin` (alias `Plugin`), `id = 'inventory'` (`INVENTORY_PLUGIN_ID`).
- **Options (`InventoryPluginOptions`)**: `profileId?: string` (default `'default'`).
- **Core methods (and `*WithEngine` helpers)**: `defineInventoryCategory`, `defineInventoryItem`, `getProjection`, `getProfile`, `registerCategory`, `registerItem`, `registerItems`, `clearRuntimePackage` (via `removeRuntimePackageInventoryContentWithEngine`), `grantItem`, `consumeItem`, `setItemQuantity`, `clearItem`, `hasItem`, `getItemQuantity`, `resetProfile`; developer settings scope `INVENTORY_SETTINGS_SCOPE = '@quajs/plugin-inventory'`.
- **Pipeline events (emits `InventoryLogicEvents`)**: `inventory/item_changed`, `inventory/profile_reset`.
- **Projection and persistence**: `view.plugins.inventory` stores only lightweight `{ revision, profileId }`; call `getInventoryProjection(engine)` for the full `InventoryProjection`. Profile snapshot key `@quajs/plugin-inventory:profile:<profileId>`.

---

## `@quajs/plugin-live2d`

- **Subpath exports**: `.`, `./contracts`, `./animation`, `./script-compiler`, `./editor`, `./indexer`, `./editor.css`
- **See also**: [Live2D model plugin](/docs/en/plugins/live2d)
- **Plugin identifier**: `Live2DPlugin` (alias `Plugin`), `id = 'live2d'` (`LIVE2D_PLUGIN_ID`).
- **Options (`Live2DPluginOptions`)**: `defaultAutoBlink?: boolean`, `defaultAutoBreath?: boolean`, `defaultPhysics?: boolean`, `defaultLipSync?: boolean`; developer settings scope `LIVE2D_SETTINGS_SCOPE = '@quajs/plugin-live2d'`.
- **Instance methods**: `getProjection`, `showInstance`, `updateInstance`, `hideInstance`, `removeInstance`, `clear`, `bindCharacter`, `unbindCharacter`, `playMotion`, `setExpression`, `setParams`, `setLipSync`, `removeRuntimePackage`.
- **Engine helpers (and singleton wrappers)**: `getLive2DProjection`, `showLive2DWithEngine`, `updateLive2DWithEngine`, `hideLive2DWithEngine`, `removeLive2DWithEngine`, `clearLive2DWithEngine`, `bindCharacterLive2DWithEngine`, `unbindCharacterLive2DWithEngine`, `playLive2DMotionWithEngine`, `setLive2DExpressionWithEngine`, `setLive2DParamsWithEngine`, `setLive2DLipSyncWithEngine`, `removeRuntimePackageLive2DWithEngine` (alongside `showLive2D`, etc. singleton wrappers); animation adapter (`./animation`): `live2dInstanceTarget`, `registerLive2DAnimationAdapter`, `projectLive2DInstance`; Editor and indexer (`./editor`, `./indexer`): `live2dEditorPlugin`, `live2dEditorIndexer`.
- **Pipeline events (listens to `Live2DRenderToLogicEvents`)**: `live2d/motion-ended`, `live2d/error`.
- **Projection and compositing**: `view.plugins.live2d` (`Live2DViewProjection`, with standalone stage `instances` and character bindings in `characters`); on render targets supporting `<Embed>` slots, pairs with `Live2DEmbed` (`view.embedLayers` / `character.metadata`).

---

## `@quajs/plugin-settings`

- **Subpath exports**: `.`, `./builtin`, `./contracts`, `./form`, `./surface`, `./schema`, `./storage`
- **Plugin identifier**: `SettingsPlugin` (alias `Plugin`), `id = 'settings'` (`SETTINGS_PLUGIN_ID`).
- **Options (`SettingsPluginOptions`)**:
  - `profileId?: string` (default `'default'`)
  - `storage?: SettingsStorageAdapter` (default `createMemorySettingsStorage()`)
  - `builtin?: boolean | BaseSettingsScopeOptions` (default `true`; registers the `@quajs/plugin-settings` base scope: `locale`, `textSpeedCps`, `autoAdvanceDelayMs`, `skipMode`, `confirmBeforeQuit`, `frameRateLimit`)
  - `onError?: (error, context) => void`
- **Core methods (and `*WithEngine` / registry helpers)**: `registerScope` / `registerSettingsScope`, `getProjection` / `getSettingsProjection`, `getDeveloperValues` / `getSettingsDeveloperValues`, `getPlayerValues` / `getSettingsPlayerValues`, `updatePlayerSettings` / `updatePlayerSettingsWithEngine`, `resetPlayerSettings` / `resetPlayerSettingsWithEngine`, `resetAllPlayerSettings` / `resetAllPlayerSettingsWithEngine`, `getSettingsBridge`, `getSettingsScopeRegistry`.
- **Form and schema helpers (`./schema`, `./form`, `./surface`)**: `createSettingsScopeProjection`, `validateSettingsPatch`, `createSettingsFormProjection`, `createSettingsValuePatch`, `parseSettingsControlValue`, `createSettingsUiSurfaceFeature({ resolvePanelBounds? })`.
- **Pipeline events (listens to `SettingsRenderToLogicEvents`)**: `settings/update_request`, `settings/reset_scope_request`, `settings/reset_all_request`; emits `LogicToRenderEvents.VIEW_UPDATE` on change.
- **Projection location**: `view.plugins.settings` (`SettingsProjection`, containing player-visible fields only).

---

## `@quajs/plugin-spine`

- **Subpath exports**: `.`, `./contracts`, `./animation`, `./script-compiler`, `./editor`, `./indexer`, `./editor.css`
- **See also**: [Spine skeleton plugin](/docs/en/plugins/spine)
- **Plugin identifier**: `SpinePlugin` (alias `Plugin`), `id = 'spine'` (`SPINE_PLUGIN_ID`).
- **Options (`SpinePluginOptions`)**: `defaultMix?: number`, `defaultTimeScale?: number`, `defaultPremultipliedAlpha?: boolean`, `defaultLipSync?: boolean`; developer settings scope `SPINE_SETTINGS_SCOPE = '@quajs/plugin-spine'`.
- **Instance methods**: `getProjection`, `showInstance`, `updateInstance`, `hideInstance`, `removeInstance`, `clear`, `bindCharacter`, `unbindCharacter`, `playAnimation`, `clearTrack`, `setSkin`, `setLipSync`, `removeRuntimePackage`.
- **Engine helpers (and singleton wrappers)**: `getSpineProjection`, `showSpineWithEngine`, `updateSpineWithEngine`, `hideSpineWithEngine`, `removeSpineWithEngine`, `clearSpineWithEngine`, `bindCharacterSpineWithEngine`, `unbindCharacterSpineWithEngine`, `playSpineAnimationWithEngine`, `clearSpineTrackWithEngine`, `setSpineSkinWithEngine`, `setSpineLipSyncWithEngine`, `removeRuntimePackageSpineWithEngine` (alongside `showSpine`, etc. singleton wrappers); animation adapter (`./animation`): `spineInstanceTarget`, `registerSpineAnimationAdapter`, `projectSpineInstance`; Editor and indexer (`./editor`, `./indexer`): `spineEditorPlugin`, `spineEditorIndexer`, `parseSpineAtlasText`.
- **Pipeline events (listens to `SpineRenderToLogicEvents`)**: `spine/animation-ended`, `spine/error`.
- **Projection and compositing**: `view.plugins.spine` (`SpineViewProjection`, with standalone stage `instances` and character bindings in `characters`); on render targets supporting `<Embed>` slots, pairs with `SpineEmbed` (`view.embedLayers` / `character.metadata`).

---

## `@quajs/plugin-sprite`

- **Subpath exports**: `.`, `./contracts`, `./build`, `./vite`
- **Role**: Build and contract package (not a `BaseEnginePlugin`) handling PSD/PSB sprite layer extraction, `sprite.manifest.json`, and nine-slice `ui-skin.manifest.json` resolution.
- **Build and dev plugins**:
  - `SpriteQuackPlugin` / `createSpriteQuackPlugin({ generateMissingManifests?: boolean })` (`./build`)
  - `createSpriteVitePlugin({ enabled?, source?, devVfsBase? })` (`./vite`; watches file edits and emits Vite `qua-assets:update` HMR events)
- **Contract resolvers (`./contracts` & `.`)**: path and predicate helpers `normalizeSpritePath`, `stripCharactersRoot`, `isSpriteManifestPath`, `isSpriteImagePath`; sprite manifests `resolveSpriteReference`, `resolveSpriteFamily`, `getSpriteManifestPath`, `resolveSpriteAssetPath`, `normalizeSpriteManifest`, `serializeSpriteManifest`, `createSpriteManifestFromAssets`, `resolveSpriteProjection(manifest, sprite?, expression?)`; nine-slice UI skins `resolveSpriteSkinReference`, `getSpriteSkinManifestPath`, `normalizeSpriteSkinManifest`, `serializeSpriteSkinManifest`, `resolveSpriteSkinProjection(manifest, skin?, state?)`, `isSpriteSkinStateName`.

---

## `@quajs/plugin-story-graph`

- **Subpath exports**: `.`, `./script-compiler`
- **Plugin identifier**: `StoryGraphPlugin`, `id = 'storyGraph'` (`STORY_GRAPH_PLUGIN_ID`).
- **Options (`StoryGraphPluginOptions`)**: `defaultCursorId?: string` (default `'main'`).
- **Core methods (and `*WithEngine` helpers)**: `getProjection`, `registerGraph`, `registerDelta`, `clearRuntimePackage` (via `removeRuntimePackageStoryGraphContentWithEngine`), `enterPoint`, `jumpToPoint`, `emitEvent`, `unlockNode`, `lockNode`, `isNodeUnlocked`, `setChapterSelect`, `getChapterSelectProjection`, `jumpToChapterSelectNode`, `recordChoiceEdge`, `recordChoiceEdges`, `resolveTarget` (automatically registered via `registerStoryTargetResolver`), `setMetadata` (backs `@Chapter`, `@Scene`, `@Entry`, `@Node`, `@Interaction`, `@Label`, `@Lane`, `@Route`, `@StoryTimeline`, and `@Protagonist`), `createInitialStoryGraphProjection`.
- **Pipeline events (listened)**: Core `DIALOGUE_CHOICE` and `USER_CHOICE_SELECT` (automatically records player choice edges and path unlocks).
- **Projection location**: `view.plugins.storyGraph` (`StoryGraphProjection`, containing `graphs`, `recorded` runtime step mutations, `cursors`, `unlockedNodes`, `events`, and `chapterSelect.nodes`).

---

## `@quajs/plugin-ui-surface`

- **Subpath exports**: `.`
- **See also**: [QuaUI surface plugin](/docs/en/plugins/ui-surface)
- **Plugin identifier**: `UiSurfacePlugin`, `id = 'ui-surface'` (`UI_SURFACE_PLUGIN_ID`).
- **Core exports and methods (and `*WithEngine` helpers)**:
  - Authoring and composition: `defineUiSurface(definition)`, `<UiSlot id="..." />` (alias `name="..."`)
  - Surface management: `registerSurface(definition)`, `getRegisteredSurfaces()`, `openSurface(surfaceId, props?)`, `updateSurface(surfaceId, propsPatch)`, `closeSurface(surfaceId)`, `projectSurface(surfaceId)`, `syncWithProjectionState()`, `getProjection()`
  - Cross-package slots: `registerSlotContribution(slotId, contribution)`, `getSlotContributions(slotId)`
  - Runtime QPK integration: `activatePackageSurfaces(...)`, `deactivatePackageSurfaces(packageId)`, `clearRuntimePackage(packageId)`
  - Helpers: `openUiSurfaceWithEngine`, `updateUiSurfaceWithEngine`, `closeUiSurfaceWithEngine`
- **Pipeline events and lifecycle**: Subscribes to `RenderToLogicEvents.UI_INTENT` and dispatches bound callbacks in the logic layer; implements `onRuntimePackageDisable`, `onRuntimePackageEnable`, `onAfterLoad`, `onAfterRollback`, `onAfterJump`, and Fault Boundary isolation.
- **Projection location**: Open surface records and `props` live in `view.plugins['ui-surface']` (`UiSurfacePluginProjection`); each compiled node tree is written to `view.ui.overlays[openRecord.overlayId].surface.root`, where every renderer reads it.
