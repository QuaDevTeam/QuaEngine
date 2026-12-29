---
title: "平台适配器与 Native API"
description: "资源、存储、安全适配器，共享 SceneHost 与 scene-runtime，Cocos/Godot/Unity 宿主，以及 Native 栈与 C ABI 1 接口参考。"
order: 4
---

QuaEngine 将宿主平台能力（文件系统、网络请求、IndexedDB、加密验签、原生渲染节点、音频句柄与移动端存储）隔离在平台适配器与宿主包中，使核心引擎本身不依赖具体运行平台。

---

## 资源适配器

所有资源适配器均产出符合 `@quajs/assets` `AssetRuntimeAdapter` 契约的运行时对象：

| 包名 | 子路径 | 核心导出 | 适用环境 |
| --- | --- | --- | --- |
| `@quajs/assets-web` | `.`、`./vite` | 根入口：`createWebAssetStorage`、`createWebAssetsAdapter`、`createWebAssets`、`createWebAssetRuntime`、`createViteDevAssetRuntime`、`getBlob`、`getBlobURL`、`assetDataToBlob`、`createObjectURL`、`createObjectURLHandle`、`revokeObjectURL`、`DevVfsAssetProvider`、`createDevVfsProvider`；`./vite`：`createDevAssetRecord`、`createDevVfsMiddleware`、`createDevVfsUpdate`、`inferDevAssetInfo` | 浏览器生产包（Fetch + IndexedDB + WebCrypto）与 Vite 开发期 VFS |
| `@quajs/assets-node` | `.` | `createNodeAssetsAdapter`、`createNodeAssets`、`FileSystemAssetStorage` | Node.js 工具链、SSR/CLI 校验与自动化测试 |
| `@quajs/assets-memory` | `.` | `createMemoryAssetsAdapter`、`createMemoryAssets` | 单元测试、无持久化嵌入式沙箱 |
| `@quajs/assets-cocos` | `.` | `createCocosAssetsAdapter`、`createCocosAssets`、`createCocosStaticAssets`、`getCocosHybridAssetManifest`、`shouldUseCocosNativeAsset`、`CocosAssetStorage`、`CocosAssetMaterializer` | Cocos Creator 静态/混合资源加载 |
| `@quajs/assets-native` | `.` | `createNativeAssetsAdapter`、`createNativeAssets`、`NativeHostAssetStorage`、`createNativeResidentAssetsAdapter`、`NativeResidentAssetStorage` | Rust + Hermes Native 宿主 |

---

## 存储后端

所有存储后端均实现 `@quajs/store` 的 `StorageBackend` 接口，用于存档槽、快照与预览数据持久化：

| 包名 | 核心导出 | 持久化机制 |
| --- | --- | --- |
| `@quajs/store-web` | `IndexedDBBackend`、`createWebStoreStorage` | 浏览器 IndexedDB |
| `@quajs/store-node` | `QUASTORE_FILE_EXTENSION`、`QUASTORE_KEY_ENV`、`QuastoreFileBackend`、`createNodeStoreStorage`、`createQuastoreFileStorage` | 本地文件系统（支持可选加密信封与密钥派生） |
| `@quajs/store-cocos` | `CocosFileStoreBackend`、`createCocosStoreStorage` | Cocos 宿主文件目录与事务写回 |
| `@quajs/store-native` | `NativeStoreBackend`、`createNativeStorageConfig`、`createNativeStoreNamespace`、`resolveNativeProductStorage` | Native 桌面/移动应用私有数据目录（按项目与命名空间隔离） |

---

## 安全与信任策略

生产环境启用 Runtime QPK 或静态包完整性校验时，应向引擎注入对应平台的安全策略与模块加载器：

### `@quajs/security-web`

- **算法常量**：`QUA_RUNTIME_SIGNATURE_ALGORITHM`（`ecdsa-p384-sha384`）、`QUA_RUNTIME_SIGNATURE_RAW_BYTES`（96 字节）、`QUA_RUNTIME_SIGNATURE_SCHEMA`。
- **验签、密钥生成与信任策略**：`createWebRuntimeTrustPolicy(options)`、`generateWebP384KeyPair`、`signRuntimePackageManifestWeb`、`verifyRuntimePackageSignature`、`createRuntimePackageSignaturePayload`、`stripRuntimePackageSignature`、`canonicalJson`（每把公钥支持 `trustLevel: 'trusted' | 'sandboxed'`、`contentPolicy`、`writableExternalScopes` 与 `sideEffectLimits`）。
- **动态模块加载**：`createWebRuntimeModuleLoader(options)`、`createWebRuntimeRendererPluginLoader(options)`（封装浏览器 `Blob` / Object URL / 动态 `import()` 细节；支持 `sharedModules` 暴露宿主单例给 `direct` 包，以及 `sandboxEvaluator` 隔离执行 `sandboxed` 包）。
- **CSP 策略生成**：`createQuaCspPolicy(options)`、`serializeCspPolicy(policy)`。使用[实时音效](/docs/security/web-security#实时音效)的游戏需设置 `allowWebAssembly`。

### 静态包目标信任策略

- **`@quajs/security-cocos`**：`createCocosStaticOnlyTrustPolicy`、`createUnsupportedCocosRuntimeModuleLoader`、`verifyCocosBundleIntegrity`。
- **`@quajs/scene-runtime/security`**：导出 `createSceneStaticOnlyTrustPolicy`、`createUnsupportedSceneRuntimeModuleLoader`、`verifySceneBundleIntegrity`（静态 QPK 字节哈希校验，明确拒绝动态可执行脚本包）；`@quajs/godot-host/security` 与 `@quajs/unity-host/security` 分别以 `createGodot*` / `verifyGodotBundleIntegrity` 和 `createUnity*` / `verifyUnityBundleIntegrity` 命名重导出。

---

## 共享场景宿主契约与运行时

Cocos、Godot 与 Unity 共用一套平台中立宿主契约（`@quajs/scene-host`）与轻量桥接运行时（`@quajs/scene-runtime`）：

### `@quajs/scene-host`

纯 TypeScript 契约包（零运行时依赖）。顶层组合接口 `SceneHost`（别名 `SceneRuntimeHostBundle`）包含 13 个子宿主域：

| 字段 | 接口名 | 职责 |
| --- | --- | --- |
| `runtime` | `SceneRuntimeHost` | `now()`、`setTargetFrameRate?`、`warn?`、`error?` |
| `nodes` | `SceneNodeHost` | 节点增删改显隐、逻辑坐标变换（`setNodeTransform`）、文本/富文本度量与设置、精灵与九宫格（`setNodeSprite`）、控件（`setNodeControl?`）、盒模型样式、元数据、命中测试（`hitTest?`）、容器尺寸与安全区监听 |
| `assets` | `SceneAssetHost` | 字节读写删列、资源创建/加载/引用计数释放（`createResource`、`retainResource?`、`releaseResource`） |
| `audio` | `SceneAudioHost` | `createAudioHandle`（播放/暂停/停止/淡入淡出/倍速/seek、空间与房间声学定位、`setEffects?`）、`setListener?`、`setBusVolume?`、`setBusEq?` |
| `fonts?` | `SceneFontHost` | `registerFontFace`、`unregisterFontFace`（可选） |
| `storage` | `SceneStorageHost` | 文本与二进制文件读写、删除、目录创建与原子移动（`move?`） |
| `input` | `SceneInputHost` | `onInput(listener)` 订阅指针、滚轮、触摸、键盘与控制输入 |
| `capture?` | `SceneCaptureHost` | `captureBackdrop?`、`captureNode`（可选，用于存档缩略图） |
| `live2d?` | `SceneLive2DHost` | 可选的 Live2D 模型挂载、动作/表情播放与参数更新 |
| `spine?` | `SceneSpineHost` | 可选的 Spine 骨骼模型挂载、动画轨道播放与皮肤切换 |
| `embed?` | `SceneEmbedHost` | 可选的 `<Embed>` 宿主插槽绑定、布局矩形同步与事件回传 |
| `scheduler` | `SceneSchedulerHost` | `requestFrame`、`cancelFrame`、`setTimeout`、`clearTimeout` |
| `capabilities?` | `SceneHostCapabilities` | 声明宿主支持的可选能力，缺失时由渲染器自动回退或告警并忽略 |

### `@quajs/scene-runtime`

- **子路径导出**：`.`、`./bridge`、`./assets`、`./store`、`./security`、`./globals`
- **核心导出**：
  - `.`：`createSceneScriptHost(options)` 返回 `SceneHost & { destroy(): void }`
  - `./bridge`：`nativeBridge()`、`callSceneHost<T>(bridge, method, payload?)`、`resolveSceneResourcePath(path, prefix, name?)`
  - `./assets`：`createSceneAssetsAdapter(bridge, resourcePath)`
  - `./store`：`SceneFileStoreBackend`、`createSceneStoreStorage`
  - `./security`：`createSceneStaticOnlyTrustPolicy`、`createUnsupportedSceneRuntimeModuleLoader`、`verifySceneBundleIntegrity`
  - `./globals`：`installSceneGlobals()`、`onSceneTick(listener)`
- **内置 Rust crate（`native/`，`quajs_scene_vm`）**：供 Godot 与 Unity 宿主共用的 Hermes 字节码与 QuickJS 虚拟机封装，在每帧 4 ms 预算内逐个推进微任务（`drainMicrotasks(1)` / `JS_ExecutePendingJob`）。

### 各目标宿主包

| 包名 | 子路径导出 | 主要导出 |
| --- | --- | --- |
| `@quajs/cocos-host` | `.`、`./creator`、`./creator-runtime`、`./testing`、`./creator-effect`、`./creator-preview-storage`、`./creator-native-products` | `CocosHost` 类型别名、`createCocosCreatorHost`、`createCocosCreatorRuntimeHost`、`FakeCocosHost` / `createFakeCocosHost`（单测与回放夹具）、`CREATOR_PROJECTION_EFFECT` |
| `@quajs/godot-host` | `.`、`./assets`、`./store`、`./security`、`./globals`、`./package.json` | `GodotHost` 类型别名、`createGodotHost`、`GodotNativeBridge`、`createGodotAssetsAdapter`、`createGodotAssets`、`GodotFileStoreBackend`、`createGodotStoreStorage`、`createGodotStaticOnlyTrustPolicy`、`createUnsupportedGodotRuntimeModuleLoader`、`verifyGodotBundleIntegrity`、`installGodotGlobals`、`onGodotTick` |
| `@quajs/unity-host` | `.`、`./assets`、`./store`、`./security`、`./globals`、`./package.json` | `UnityHost` 类型别名、`createUnityHost`、`UnityNativeBridge`、`createUnityAssetsAdapter`、`createUnityAssets`、`UnityFileStoreBackend`、`createUnityStoreStorage`、`createUnityStaticOnlyTrustPolicy`、`createUnsupportedUnityRuntimeModuleLoader`、`verifyUnityBundleIntegrity`、`installUnityGlobals`、`onUnityTick` |

发布的 `@quajs/godot-host` 与 `@quajs/unity-host` npm 包均在 `dist/runtime` 下内置自包含的 Rust 运行时桥接与依赖 crate 源码（含 `Cargo.lock`），使单仓外部的独立项目可直接编译原生插件。

---

## Native 栈与 C ABI 1

Native 目标基于 Rust + Hermes + wgpu + QuaUI（`packages/quaui` 子模块），配套以下 TypeScript 契约与运行时包：

### `@quajs/native-contracts`

- **子路径导出**：`.`、`./ui`
- **主要导出**：
  - 兼容性与能力哈希：`checkNativeCompatibility`、`createNativeUiSurfaceCompatibility`、`isCapabilityCompatible`、`createNativeCapabilityManifestPayload`、`createNativeCapabilityManifestHash`。
  - 宿主与产品桥接：`QuaNativeHostApi`、`QuaNativeHostInfo`、`createNativeRendererIntent`、`parseNativeRendererIntentPayload`、`QuaNativeProductBridge`、`createNativeProductBridgeFromBridge`、`createNativeProductBridgeProjectionFrameRequest`。
  - 脚本桥接协议：`DEFAULT_NATIVE_JS_SANDBOX_LIMITS`、`NATIVE_JS_GAME_STEP_ENGINE_COMMAND_METHODS`、`createNativeJs*Request`、`assertNativeJs*Response`、`validateNativeJsEvaluationRequest`。
  - 目标打包隔离校验：`checkNativeRuntimePackageGuard`、`assertNativeRuntimePackageGuard`、`validateTargetBundleManifest`、`assertTargetBundleManifest`、`validateTargetBootstrap`、`validateExclusiveTargetBootstrap`、`validateOrdinaryPluginListTargetIsolation`、`validateTargetPluginManifest`。
  - `./ui`：`createNativeUiSurfaceCompatibilityFromDocuments`、`createNativeUiSurfaceCompatibilityFromProjection`。

### `@quajs/engine-native`

- **子路径导出**：`.`
- **主要导出**：
  - 启动引导与适配器：`createNativeEngineBootstrap`、`createNativeRuntimeAdapters`、`createNativeRuntimeTrustPolicy`、`resolveNativeResidentHost`、`createNativeResidentRuntimeAdapters`、`NativeHostPlugin`、`readNativeHostInfo`。
  - 清单与兼容性断言：`assertNativeTargetBootstrap`、`assertNativeTargetBundleManifest`、`checkNativeAppManifestCompatibility`、`checkNativeRendererManifestCompatibility`、`checkNativeRuntimeManifestCompatibility`、`assertNativeRuntimePackageCompatibility`。
  - 帧投影与输入桥接：`createNativeRendererViewProjection`、`createNativeRendererJsonFrameInput`、`createNativeAssetPreloadProjection`、`installNativeProductInput`、`installNativeRendererIntentBridge`、`drainNativeRendererIntentsToPipeline`、`emitNativeRendererIntentToPipeline`、`installNativeSavePreviewCaptureResponder`。
  - 脚本桥接与动态模块：`createNativeRuntimeModuleLoader`、`createNativeHostJsModuleEvaluator`、`createNativeResidentBytecodeEvaluator`、`installNativeJsPipelineBridge`、`resolveNativeJsPipelineBridge`、`installNativeJsRendererIntentBridge`、`resolveNativeJsRendererIntentBridge`、`callNativeJs*`、`executeNativeJs*`、`releaseNativeJs*`。

### `@quajs/vite-plugin-native-ui` 与 Native C ABI 1

- **`@quajs/vite-plugin-native-ui`**：导出 `qssScssPlugin(options?: QssScssPluginOptions)`，用于在构建期将 QSS/SCSS 样式接入 Native UI 资源管线。
- **Native C ABI 1（`qua_native.h`）**：面向父应用嵌入的 C 动态库 / 静态库接口（macOS 通过父级 `CAMetalLayer` 驱动 `tick` / `poll`，支持指针、滚轮、主触控、键盘、文本、标准手柄按钮、推进与焦点输入）。完整 C 头文件与集成方式见[Native C ABI 1 SDK 参考](/docs/reference/native-sdk)与[Native 架构与移动端说明](/docs/reference/native-stack)。

### 独立 Rust 音频 DSP Crate（crates.io）

- **[`quajs_audio_effects`](https://crates.io/crates/quajs_audio_effects)**：`Chain`、`EffectRack`、`EffectSpec`、`StepSpec`、`Value`、`STEPS`（面向单声道与多声道 PCM 缓冲区的实时零分配音效处理链，可脱离引擎宿主独立使用）。
- **[`quajs_audio_hrtf`](https://crates.io/crates/quajs_audio_hrtf)**：`HrtfProcessor`、`SpatialParams`、`ListenerParams`、`RoomParams`、`PanningModel`、`DistanceModel`、`render_binaural_f32`、`encode_stereo_wav_pcm16`（结构化 3D HRTF 双耳空间定位与房间反射/混响处理器）。
