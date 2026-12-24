export { isAssetAffectedByChange } from './asset-change'
export { AssetManager } from './asset-manager'

export {
  compareStoredBundles,
  createBundleVersionKey,
  getBundleLogicalName,
  getBundleStorageKey,
  isBundleIdentityMatch,
  selectBestStoredBundle,
} from './bundle-identity'

export { BundleLoader } from './bundle-loader'
export {
  assertCompatibleGameVersion,
  assertValidAppVersion,
  assertValidCompatibility,
  evaluateCompatibility,
  getCompatibilityErrors,
  isCompatibleWithGameVersion,
  isValidSemverConstraint,
  satisfiesSemverConstraint,
} from './compatibility'
// Core components
export { MemoryAssetStorage, QuaAssetsDatabase } from './database'
export {
  DEFAULT_I18N_LOCALE,
  DEFAULT_I18N_NAMESPACE,
  formatI18nMessage,
  i18nCatalogAssetName,
  mergeI18nCatalogs,
  normalizeI18nCatalog,
  normalizeTranslateOptions,
} from './i18n'
export type {
  I18nCatalog,
  I18nCatalogOptions,
  I18nMessages,
  I18nMessageValue,
  I18nMessageValues,
  TranslateInput,
  TranslateOptions,
} from './i18n'
export { PatchManager } from './patch-manager'
// Built-in plugins
export {
  CacheWarmingPlugin,
  XORDecryptionPlugin,
} from './plugins/index'
export {
  createLocaleFallbackChain,
  findBestAssetRecord,
  findBestRankedAssetRecord,
  findBestTargetRankedAssetRecord,
  normalizeLocale,
} from './providers'
// Main QuaAssets class
export { QuaAssets } from './qua-assets'

export {
  base64UrlDecode,
  base64UrlEncode,
  canonicalJson,
  createRuntimePackageSignatureBytes,
  createRuntimePackageSignaturePayload,
  createRuntimeSurfaceKey,
  detectAdditiveAssetCollisions,
  hasExecutableRuntimeEntrypoints,
  isValidRuntimeSurfaceKey,
  QUA_RUNTIME_SIGNATURE_ALGORITHM,
  QUA_RUNTIME_SIGNATURE_RAW_BYTES,
  QUA_RUNTIME_SIGNATURE_SCHEMA,
  stripRuntimePackageSignature,
} from './runtime-signature'

export type {
  AdditiveAssetCollision,
  RuntimePackageSignaturePayload,
} from './runtime-signature'
// Types and interfaces
export type {
  AssetBundleTargetManifest,
  AssetCacheStats,
  AssetChange,
  AssetChangeListener,
  AssetChangeTarget,
  AssetChangeType,
  AssetCodec,
  AssetCrypto,
  AssetData,
  AssetDiff,
  AssetFetcher,
  AssetFetchResult,
  AssetFindCriteria,
  AssetInfo,
  AssetLocale,
  AssetManifest,
  AssetManifestRecord,
  AssetNotFoundError,
  AssetPipelineDomain,
  AssetPipelineResult,
  AssetProcessingPlugin,
  AssetProvider,
  AssetQueryResult,
  AssetRuntimeAdapter,
  AssetStorage,
  // Core types
  AssetType,
  AssetUpdateInfo,

  AssetVariantInfo,
  BundleFormat,
  BundleIdentity,
  BundleIndex,
  BundleIndexRecord,
  BundleInfo,
  BundleLoadError,
  BundleLoadProgress,
  BundleManifest,
  // Results and status
  BundleStatus,
  CocosAssetTargetManifestMetadata,
  CocosBuildPlatform,
  CocosHybridAssetConfig,
  CocosHybridAssetManifest,
  CocosHybridAssetPlacement,
  CompatibilityEvaluation,
  CompatibilityFailure,
  CompatibilityFailureReason,

  DecompressionPlugin,
  DecryptionPlugin,
  DynamicBundleRecord,
  IntegrityError,

  LoadAssetOptions,
  LoadBundleOptions,
  LoadDynamicBundleOptions,
  LoadingState,

  LoadWorkspaceBundlesOptions,
  PatchOperation,
  // Configuration
  QuaAssetsConfig,
  // Errors
  QuaAssetsError,

  // Events
  QuaAssetsEvents,

  // Plugin interfaces
  QuaAssetsPlugin,
  RuntimeCompatibilityContext,
  RuntimeLocalePackManifest,
  RuntimeLocalePackTargetManifest,
  RuntimePackageActivationMode,
  RuntimePackageApiContractManifest,
  RuntimePackageContentMode,
  RuntimePackageContractConsumerManifest,
  RuntimePackageContractExportsManifest,
  RuntimePackageContractManifest,
  RuntimePackageDisableDirective,
  RuntimePackageDisableTargetKind,
  RuntimePackageEnableDirective,
  RuntimePackageEventContractManifest,
  RuntimePackageIntegrityManifest,
  RuntimePackageManifest,
  RuntimePackageMigrationLineage,
  RuntimePackagePluginKind,
  RuntimePackagePluginManifest,
  RuntimePackageSceneManifest,
  RuntimePackageScopeContractManifest,
  RuntimePackageScriptManifest,
  RuntimePackageScriptVariantManifest,
  RuntimePackageSignatureManifest,
  RuntimePackageStoreMigrationManifest,
  RuntimePackageStoryGraphDeltaManifest,
  RuntimePackageUiSlotContractManifest,
  RuntimePackageUiSurfaceManifest,
  ScopeExternalAccess,
  // Data structures
  StoredAsset,
  StoredBundle,
  VersionCompatibility,
  WorkspaceBundleIndex,
} from './types'
