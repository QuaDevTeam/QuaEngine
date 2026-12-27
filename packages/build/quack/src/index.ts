// Core utilities
export { AssetDetector } from './assets/asset-detector'

export { MediaMetadataExtractor } from './assets/media-extractor'

export { MetadataGenerator } from './assets/metadata'

export {
  AUDIO_EFFECTS_CONFIG_FILE,
  type AudioEffectsConfig,
  processAudioEffects,
  type ProcessAudioEffectsOptions,
  type ProcessAudioEffectsResult,
  processAudioFile,
  type ProcessAudioFileOptions,
} from './audio/process'
export { defineAudioProcessor } from './audio/processor'

export { QPKBundler } from './bundlers/qpk-bundler'
// Bundler implementations
export { ZipBundler } from './bundlers/zip-bundler'
// Main bundler class
export { defineConfig, QuackBundler } from './core/bundler'

// Core types
export type {
  AssetBundleTarget,
  AssetBundleTargetManifest,
  AssetCollectionContext,
  AssetContext,
  AssetDiff,
  AssetInfo,
  AssetPipelineDomain,
  AssetPipelineExternalTool,
  AssetPipelineOptions,
  AssetPipelineResult,
  AssetSubType,
  AssetType,
  AssetVariantInfo,
  AudioMetadata,
  AudioPipelineFormat,
  AudioPipelineOptions,
  BuildLog,
  BundleDefinition,
  BundleFormat,
  BundleIndex,
  BundleInfo,
  BundleManifest,
  BundleOptions,
  BundleStats,
  CocosAssetTargetManifestMetadata,
  CocosBuildPlatform,
  CocosHybridAssetConfig,
  CocosHybridAssetManifest,
  CocosHybridAssetPlacement,
  CompressionAlgorithm,
  EncryptionAlgorithm,
  EncryptionContext,
  FontPipelineFormat,
  FontPipelineOptions,
  ImageMetadata,
  ImagePipelineFormat,
  ImagePipelineOptions,
  LocaleInfo,
  MediaMetadata,
  MerkleNode,
  MultiBundlePatchOptions,
  NativeTextureOptions,
  PatchManifest,
  PatchOptions,
  QuaAudioSolidOptions,
  QuackConfig,
  QuackSigningConfig,
  QuaLixVideoOptions,
  RuntimeDisableTargetKind,
  RuntimeLocalePackManifest,
  RuntimeLocalePackTargetManifest,
  RuntimePackageActivationMode,
  RuntimePackageContentMode,
  RuntimePackageContractManifest,
  RuntimePackageDisableDirective,
  RuntimePackageDisableTargetKind,
  RuntimePackageEnableDirective,
  RuntimePackageIntegrityManifest,
  RuntimePackageManifest,
  RuntimePackageMigrationLineage,
  RuntimePackagePluginKind,
  RuntimePackagePluginManifest,
  RuntimePackageSceneManifest,
  RuntimePackageScriptManifest,
  RuntimePackageScriptVariantManifest,
  RuntimePackageSignatureManifest,
  RuntimePackageStoreMigrationManifest,
  RuntimePackageStoryGraphDeltaManifest,
  RuntimePackageUiSurfaceManifest,
  ScopeExternalAccess,
  VersionConfig,
  VideoMetadata,
  VideoPipelineFormat,
  VideoPipelineOptions,
  WorkspaceBundleIndex,
  WorkspaceConfig,
} from './core/types'
// Plugin base classes and types
export { QuackPlugin } from './core/types'
export type { EncryptionPlugin } from './core/types'
export { EncryptionManager } from './crypto/encryption'
export { buildLocalePack } from './i18n/locale-pack'
export type { LocalePackBuildOptions, LocalePackBuildResult } from './i18n/locale-pack'
export {
  assertLoadedQuackPluginTargetIsolation,
  assertQuackPluginReferencesTargetIsolation,
  assertQuackPluginSpecifiersTargetIsolation,
  assertQuackTargetPluginManifestIsolation,
  targetFromAssetPlatform,
} from './isolation/target-plugin-isolation'
export type {
  AssertQuackPluginTargetIsolationOptions,
  AssertQuackTargetPluginManifestIsolationOptions,
  QuackPluginReference,
} from './isolation/target-plugin-isolation'
export { PluginManager } from './managers/plugin-manager'
export {
  AssetPipelinePlugin,
  type AssetPipelinePluginOptions,
  BundleAnalyzerPlugin,
  type ImageOptimizationFormat,
  ImageOptimizationPlugin,
  type ImageOptimizationPluginOptions,
  packAudioAssetsIntoSolidBank,
  packVideoAssetsWithQuaLix,
  type PngquantOptions,
  QLX_MIME_TYPE,
  QUA_AUDIO_SOLID_BANK_NAME,
  QUA_AUDIO_SOLID_BANK_RELATIVE_PATH,
  QuaAudioPlugin,
  type QuaAudioQuackOptions,
  QuaLixPlugin,
  type QuaLixQuackOptions,
  transcodeAudioBufferToQaa,
  transcodeVideoBufferToQlx,
} from './plugins'
export { HermesSdkError } from './production/hermes-bytecode'
export {
  createQuaProjectAssetTargets,
  createQuaProjectNativeArtifactPlans,
  createQuaProjectNativeTargetBundleManifest,
  createQuaProjectWebAssets,
  createQuaProjectWebManifest,
  createQuaProjectWebRuntimeConfig,
  emitQuaProjectNativeTargetBundleManifest,
  emitQuaTargetBundleManifest,
  findQuaProjectConfigFile,
  hasQuaProjectNativeCargoFeature,
  loadQuaProjectConfig,
  mergeQuaProjectAssetTargets,
  normalizeQuaProjectConfig,
  normalizeQuaProjectNativeBuildConfig,
  normalizeQuaProjectNativeCargoFeatures,
  QUA_NATIVE_HERMES_AOT_CARGO_FEATURE,
  QUA_NATIVE_TARGET_BUNDLE_MANIFEST_FILE,
  QUA_PROJECT_CONFIG_CANDIDATES,
  QUA_TARGET_BUNDLE_MANIFEST_FILE,
  syncQuaProjectCocos,
  tryLoadQuaProjectConfig,
  validateQuaProjectConfig,
} from './project'
export type {
  EmitQuaProjectNativeTargetBundleManifestOptions,
  EmitQuaTargetBundleManifestOptions,
  EmittedQuaProjectNativeTargetBundleManifest,
  EmittedQuaTargetBundleManifest,
  LoadQuaProjectConfigOptions,
  NormalizedQuaProjectCocosTarget,
  NormalizedQuaProjectConfig,
  NormalizedQuaProjectNativeTarget,
  NormalizedQuaProjectWebTarget,
  QuaProjectConfigFileName,
  QuaProjectConfigV1,
  QuaProjectDeviceClass,
  QuaProjectHomeConfig,
  QuaProjectIconConfig,
  QuaProjectLayoutInput,
  QuaProjectManifestIconInput,
  QuaProjectNativeArtifactPlan,
  QuaProjectNativeBuildConfig,
  QuaProjectNativeDistribution,
  QuaProjectNativePlatform,
  QuaProjectNativeProfile,
  QuaProjectNativeTargetBundleManifestOptions,
  QuaProjectNativeTargetConfig,
  QuaProjectTargetsConfig,
  QuaProjectWebAsset,
  QuaProjectWebRuntimeConfig,
  QuaProjectWebServiceWorkerMode,
  SyncedQuaProjectCocosBuildConfig,
  SyncQuaProjectCocosOptions,
  SyncQuaProjectCocosResult,
} from './project'
export { readQpkBuffer, readQpkBufferSummary, readQpkBundle, readQpkSummary } from './qpk-reader'
export type {
  QpkAssetSummary,
  QpkHeaderInfo,
  QpkReaderOptions,
  QpkReadSummary,
} from './qpk-reader'
export {
  buildHostSdkArtifact,
  buildRuntimePackageBuffer,
  resolveRuntimeAssetPath,
  validateRuntimePackage,
} from './runtime-package'
export type {
  BuildHostSdkArtifactOptions,
  BuildRuntimePackageInput,
  BuildRuntimePackageResult,
  HostSdkActionContract,
  HostSdkArtifact,
  HostSdkAssetCatalogEntry,
  HostSdkDecoratorContract,
  HostSdkScopeContract,
  HostSdkUiSlotContract,
  RuntimePackageValidationDiagnostic,
  RuntimePackageValidationResult,
  UpstreamPackageBuildContext,
} from './runtime-package'
export type { HermesBytecodeOption } from './runtime-package/bytecode'
export {
  base64UrlDecode,
  base64UrlEncode,
  canonicalJson,
  createRuntimePackageSignaturePayload,
  generateP384KeyPair,
  QUA_RUNTIME_SIGNATURE_ALGORITHM,
  QUA_RUNTIME_SIGNATURE_RAW_BYTES,
  QUA_RUNTIME_SIGNATURE_SCHEMA,
  readKeyFile,
  signQpkFile,
  signRuntimePackageManifest,
  stripRuntimePackageSignature,
  verifyQpkBuffer,
  verifyQpkFile,
  verifyRuntimePackageSignature,
} from './security/signature'
export type { GeneratedP384KeyPair, QpkKeyInput, QpkSignatureOptions, QpkVerifyOptions, QpkVerifyResult, RuntimePackageSignaturePayload } from './security/signature'
export { PatchGenerator } from './workspace/patch-generator'

export { VersionManager } from './workspace/versioning'
// Workspace management
export { WorkspaceManager } from './workspace/workspace'
