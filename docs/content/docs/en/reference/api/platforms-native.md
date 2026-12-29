---
title: "Platform Adapters and Native API"
description: "Asset, storage, and security adapters, shared SceneHost and scene-runtime contracts, Cocos/Godot/Unity hosts, and the Native stack with C ABI 1."
order: 4
---

QuaEngine isolates host platform capabilities—file I/O, network fetches, IndexedDB, signature verification, native render nodes, audio handles, and mobile storage—inside platform adapters and host packages so core engine packages stay platform-neutral.

---

## Asset Adapters

Each asset adapter produces a runtime matching the `@quajs/assets` `AssetRuntimeAdapter` contract:

| Package | Subpaths | Key exports | Target environment |
| --- | --- | --- | --- |
| `@quajs/assets-web` | `.`, `./vite` | Root: `createWebAssetStorage`, `createWebAssetsAdapter`, `createWebAssets`, `createWebAssetRuntime`, `createViteDevAssetRuntime`, `getBlob`, `getBlobURL`, `assetDataToBlob`, `createObjectURL`, `createObjectURLHandle`, `revokeObjectURL`, `DevVfsAssetProvider`, `createDevVfsProvider`; `./vite`: `createDevAssetRecord`, `createDevVfsMiddleware`, `createDevVfsUpdate`, `inferDevAssetInfo` | Browser production builds (Fetch + IndexedDB + WebCrypto) and Vite dev VFS |
| `@quajs/assets-node` | `.` | `createNodeAssetsAdapter`, `createNodeAssets`, `FileSystemAssetStorage` | Node.js tooling, SSR/CLI validation, and automated tests |
| `@quajs/assets-memory` | `.` | `createMemoryAssetsAdapter`, `createMemoryAssets` | Unit tests and in-memory embedded sandboxes |
| `@quajs/assets-cocos` | `.` | `createCocosAssetsAdapter`, `createCocosAssets`, `createCocosStaticAssets`, `getCocosHybridAssetManifest`, `shouldUseCocosNativeAsset`, `CocosAssetStorage`, `CocosAssetMaterializer` | Cocos Creator static and hybrid asset loading |
| `@quajs/assets-native` | `.` | `createNativeAssetsAdapter`, `createNativeAssets`, `NativeHostAssetStorage`, `createNativeResidentAssetsAdapter`, `NativeResidentAssetStorage` | Rust + Hermes Native host |

---

## Store Backends

Each store backend implements the `@quajs/store` `StorageBackend` interface for save slots, snapshots, and preview persistence:

| Package | Key exports | Persistence mechanism |
| --- | --- | --- |
| `@quajs/store-web` | `IndexedDBBackend`, `createWebStoreStorage` | Browser IndexedDB |
| `@quajs/store-node` | `QUASTORE_FILE_EXTENSION`, `QUASTORE_KEY_ENV`, `QuastoreFileBackend`, `createNodeStoreStorage`, `createQuastoreFileStorage` | Local filesystem (with optional encrypted envelopes and key derivation) |
| `@quajs/store-cocos` | `CocosFileStoreBackend`, `createCocosStoreStorage` | Cocos host file directory with transactional writes |
| `@quajs/store-native` | `NativeStoreBackend`, `createNativeStorageConfig`, `createNativeStoreNamespace`, `resolveNativeProductStorage` | Native desktop/mobile private app storage (isolated per project and namespace) |

---

## Security and Trust Policies

When enabling Runtime QPK verification or static bundle integrity checks in production, inject the matching platform trust policy and module loader into the engine:

### `@quajs/security-web`

- **Algorithm constants**: `QUA_RUNTIME_SIGNATURE_ALGORITHM` (`ecdsa-p384-sha384`), `QUA_RUNTIME_SIGNATURE_RAW_BYTES` (96 bytes), `QUA_RUNTIME_SIGNATURE_SCHEMA`.
- **Signature verification, key generation, and trust policy**: `createWebRuntimeTrustPolicy(options)`, `generateWebP384KeyPair`, `signRuntimePackageManifestWeb`, `verifyRuntimePackageSignature`, `createRuntimePackageSignaturePayload`, `stripRuntimePackageSignature`, `canonicalJson` (each key supports `trustLevel: 'trusted' | 'sandboxed'`, `contentPolicy`, `writableExternalScopes`, and `sideEffectLimits`).
- **Dynamic module loading**: `createWebRuntimeModuleLoader(options)`, `createWebRuntimeRendererPluginLoader(options)` (encapsulates browser `Blob`, Object URL, and dynamic `import()` handling; supports `sharedModules` for `direct` packages and `sandboxEvaluator` for isolated `sandboxed` packages).
- **CSP generation**: `createQuaCspPolicy(options)`, `serializeCspPolicy(policy)`. Set `allowWebAssembly` for games with [live audio effects](/docs/en/security/web-security#live-audio-effects).

### Static-Bundle Target Trust Policies

- **`@quajs/security-cocos`**: `createCocosStaticOnlyTrustPolicy`, `createUnsupportedCocosRuntimeModuleLoader`, `verifyCocosBundleIntegrity`.
- **`@quajs/scene-runtime/security`**: `createSceneStaticOnlyTrustPolicy`, `createUnsupportedSceneRuntimeModuleLoader`, `verifySceneBundleIntegrity` (verifies static QPK byte hashes and explicitly rejects dynamic executable script packages); re-exported under target-prefixed names by `@quajs/godot-host/security` (`createGodot*`, `verifyGodotBundleIntegrity`) and `@quajs/unity-host/security` (`createUnity*`, `verifyUnityBundleIntegrity`).

---

## Shared Scene Host Contracts and Runtime

Cocos, Godot, and Unity share a platform-neutral host contract (`@quajs/scene-host`) and lightweight bridge runtime (`@quajs/scene-runtime`):

### `@quajs/scene-host`

A TypeScript-only contract package with zero runtime dependencies. The top-level `SceneHost` interface (alias `SceneRuntimeHostBundle`) composes 13 sub-host domains:

| Field | Interface | Responsibility |
| --- | --- | --- |
| `runtime` | `SceneRuntimeHost` | `now()`, `setTargetFrameRate?`, `warn?`, `error?` |
| `nodes` | `SceneNodeHost` | Node lifecycle and visibility, logical transforms (`setNodeTransform`), text/rich-text layout and measurement, sprites and nine-slice (`setNodeSprite`), controls (`setNodeControl?`), box styles, metadata, hit testing (`hitTest?`), and container size / safe-area subscriptions |
| `assets` | `SceneAssetHost` | Byte read/write/delete/list, plus resource creation, loading, and ref-counted release (`createResource`, `retainResource?`, `releaseResource`) |
| `audio` | `SceneAudioHost` | `createAudioHandle` (play, pause, stop, fade, playback rate, seek, spatial/room placement, `setEffects?`), `setListener?`, `setBusVolume?`, `setBusEq?` |
| `fonts?` | `SceneFontHost` | `registerFontFace`, `unregisterFontFace` (optional) |
| `storage` | `SceneStorageHost` | Text and binary file read/write, delete, directory creation, and atomic move (`move?`) |
| `input` | `SceneInputHost` | `onInput(listener)` for pointer, wheel, touch, keyboard, and control events |
| `capture?` | `SceneCaptureHost` | `captureBackdrop?`, `captureNode` (optional, for save thumbnails) |
| `live2d?` | `SceneLive2DHost` | Optional Live2D model lifecycle, motion/expression playback, and parameter updates |
| `spine?` | `SceneSpineHost` | Optional Spine skeleton lifecycle, animation track playback, and skin switches |
| `embed?` | `SceneEmbedHost` | Optional host-mounted `<Embed>` slot binding, bounds updates, and event forwarding |
| `scheduler` | `SceneSchedulerHost` | `requestFrame`, `cancelFrame`, `setTimeout`, `clearTimeout` |
| `capabilities?` | `SceneHostCapabilities` | Declares optional host capabilities; missing ones fall back or warn and no-op in the renderer |

### `@quajs/scene-runtime`

- **Subpath exports**: `.`, `./bridge`, `./assets`, `./store`, `./security`, `./globals`
- **Key exports**:
  - `.`: `createSceneScriptHost(options)` returns `SceneHost & { destroy(): void }`
  - `./bridge`: `nativeBridge()`, `callSceneHost<T>(bridge, method, payload?)`, `resolveSceneResourcePath(path, prefix, name?)`
  - `./assets`: `createSceneAssetsAdapter(bridge, resourcePath)`
  - `./store`: `SceneFileStoreBackend`, `createSceneStoreStorage`
  - `./security`: `createSceneStaticOnlyTrustPolicy`, `createUnsupportedSceneRuntimeModuleLoader`, `verifySceneBundleIntegrity`
  - `./globals`: `installSceneGlobals()`, `onSceneTick(listener)`
- **Bundled Rust crate (`native/`, `quajs_scene_vm`)**: shared Hermes bytecode and QuickJS VM wrapper for Godot and Unity hosts, stepping one microtask per turn (`drainMicrotasks(1)` / `JS_ExecutePendingJob`) within the 4 ms per-frame job budget.

### Per-Target Host Packages

| Package | Subpath exports | Key exports |
| --- | --- | --- |
| `@quajs/cocos-host` | `.`, `./creator`, `./creator-runtime`, `./testing`, `./creator-effect`, `./creator-preview-storage`, `./creator-native-products` | `CocosHost` type alias, `createCocosCreatorHost`, `createCocosCreatorRuntimeHost`, `FakeCocosHost` / `createFakeCocosHost` (unit-test and replay fixtures), `CREATOR_PROJECTION_EFFECT` |
| `@quajs/godot-host` | `.`, `./assets`, `./store`, `./security`, `./globals`, `./package.json` | `GodotHost` type alias, `createGodotHost`, `GodotNativeBridge`, `createGodotAssetsAdapter`, `createGodotAssets`, `GodotFileStoreBackend`, `createGodotStoreStorage`, `createGodotStaticOnlyTrustPolicy`, `createUnsupportedGodotRuntimeModuleLoader`, `verifyGodotBundleIntegrity`, `installGodotGlobals`, `onGodotTick` |
| `@quajs/unity-host` | `.`, `./assets`, `./store`, `./security`, `./globals`, `./package.json` | `UnityHost` type alias, `createUnityHost`, `UnityNativeBridge`, `createUnityAssetsAdapter`, `createUnityAssets`, `UnityFileStoreBackend`, `createUnityStoreStorage`, `createUnityStaticOnlyTrustPolicy`, `createUnsupportedUnityRuntimeModuleLoader`, `verifyUnityBundleIntegrity`, `installUnityGlobals`, `onUnityTick` |

Published `@quajs/godot-host` and `@quajs/unity-host` npm archives bundle self-contained Rust runtime bridge and vendor crate sources (with `Cargo.lock`) under `dist/runtime` so generated projects compile standalone outside the monorepo.

---

## Native Stack and C ABI 1

The Native target runs on Rust + Hermes + wgpu + QuaUI (the `packages/quaui` submodule), paired with the following TypeScript contract and runtime packages:

### `@quajs/native-contracts`

- **Subpath exports**: `.`, `./ui`
- **Key exports**:
  - Compatibility and capability hashing: `checkNativeCompatibility`, `createNativeUiSurfaceCompatibility`, `isCapabilityCompatible`, `createNativeCapabilityManifestPayload`, `createNativeCapabilityManifestHash`.
  - Host and product bridges: `QuaNativeHostApi`, `QuaNativeHostInfo`, `createNativeRendererIntent`, `parseNativeRendererIntentPayload`, `QuaNativeProductBridge`, `createNativeProductBridgeFromBridge`, `createNativeProductBridgeProjectionFrameRequest`.
  - Script bridge protocol: `DEFAULT_NATIVE_JS_SANDBOX_LIMITS`, `NATIVE_JS_GAME_STEP_ENGINE_COMMAND_METHODS`, `createNativeJs*Request`, `assertNativeJs*Response`, `validateNativeJsEvaluationRequest`.
  - Target packaging isolation checks: `checkNativeRuntimePackageGuard`, `assertNativeRuntimePackageGuard`, `validateTargetBundleManifest`, `assertTargetBundleManifest`, `validateTargetBootstrap`, `validateExclusiveTargetBootstrap`, `validateOrdinaryPluginListTargetIsolation`, `validateTargetPluginManifest`.
  - `./ui`: `createNativeUiSurfaceCompatibilityFromDocuments`, `createNativeUiSurfaceCompatibilityFromProjection`.

### `@quajs/engine-native`

- **Subpath exports**: `.`
- **Key exports**:
  - Bootstrap and adapters: `createNativeEngineBootstrap`, `createNativeRuntimeAdapters`, `createNativeRuntimeTrustPolicy`, `resolveNativeResidentHost`, `createNativeResidentRuntimeAdapters`, `NativeHostPlugin`, `readNativeHostInfo`.
  - Manifest and compatibility assertions: `assertNativeTargetBootstrap`, `assertNativeTargetBundleManifest`, `checkNativeAppManifestCompatibility`, `checkNativeRendererManifestCompatibility`, `checkNativeRuntimeManifestCompatibility`, `assertNativeRuntimePackageCompatibility`.
  - Frame projection and input bridge: `createNativeRendererViewProjection`, `createNativeRendererJsonFrameInput`, `createNativeAssetPreloadProjection`, `installNativeProductInput`, `installNativeRendererIntentBridge`, `drainNativeRendererIntentsToPipeline`, `emitNativeRendererIntentToPipeline`, `installNativeSavePreviewCaptureResponder`.
  - Script bridge and dynamic modules: `createNativeRuntimeModuleLoader`, `createNativeHostJsModuleEvaluator`, `createNativeResidentBytecodeEvaluator`, `installNativeJsPipelineBridge`, `resolveNativeJsPipelineBridge`, `installNativeJsRendererIntentBridge`, `resolveNativeJsRendererIntentBridge`, `callNativeJs*`, `executeNativeJs*`, `releaseNativeJs*`.

### `@quajs/vite-plugin-native-ui` and Native C ABI 1

- **`@quajs/vite-plugin-native-ui`**: Exports `qssScssPlugin(options?: QssScssPluginOptions)` to wire QSS/SCSS stylesheets into the Native UI asset pipeline at build time.
- **Native C ABI 1 (`qua_native.h`)**: Shared/static C library interface for embedding QuaEngine in host apps (on macOS, a parent `CAMetalLayer` drives `tick` and `poll` with pointer, wheel, primary touch, keyboard, text, standard gamepad buttons, advance, and focus input). See the [Native C ABI 1 SDK reference](/docs/en/reference/native-sdk) and [Native runtime and mobile stack](/docs/en/reference/native-stack) for the full header and host integration details.

### Standalone Rust Audio Crates (crates.io)

- **[`quajs_audio_effects`](https://crates.io/crates/quajs_audio_effects)**: `Chain`, `EffectRack`, `EffectSpec`, `StepSpec`, `Value`, `STEPS` (real-time zero-allocation mono/multichannel PCM effect chains usable standalone without an engine host).
- **[`quajs_audio_hrtf`](https://crates.io/crates/quajs_audio_hrtf)**: `HrtfProcessor`, `SpatialParams`, `ListenerParams`, `RoomParams`, `PanningModel`, `DistanceModel`, `render_binaural_f32`, `encode_stereo_wav_pcm16` (structural binaural 3D HRTF spatializer and room reflection/reverb processor).
