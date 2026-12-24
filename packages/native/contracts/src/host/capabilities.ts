import type {
  NativeJscEvaluationRequest,
  NativeJscEvaluationResponse,
  NativeJscGameStepFactoryCallRequest,
  NativeJscGameStepFactoryCallResponse,
  NativeJscGameStepResumeRequest,
  NativeJscGameStepRunRequest,
  NativeJscGameStepRunResponse,
  NativeJscModuleExportCallRequest,
  NativeJscModuleExportCallResponse,
  NativeJscModuleNamespaceRecord,
  NativeJscModuleNamespaceSummary,
  NativeJscPipelineListenerDispatchRequest,
  NativeJscPipelineListenerDispatchResponse,
  NativeJscReleaseNamespaceRequest,
  NativeJscReleasePackageRequest,
} from './jsc'

export {
  createNativeHostApiFromBridge,
  createNativeHostApiRequest,
  createNativeSignatureVerifyWireRequest,
  nativeBytesToWire,
  nativeWireBytesToUint8Array,
} from './bridge'

export type QuaRendererTarget = 'web' | 'cocos' | 'native' | 'godot' | 'unity'

export type QuaNativePlatform = 'macos' | 'windows' | 'linux' | 'ios' | 'android'

export type QuaNativeProfile = 'debug' | 'release'

export type RendererCapabilityFallback = 'render-empty' | 'warn-once' | 'reject-package' | 'no-op'

export interface RendererTargetCapability {
  id: string
  target: QuaRendererTarget
  version: string
  ownerPackage: string
  projectionKeys: readonly string[]
  intentEvents?: readonly string[]
  assetKinds?: readonly string[]
  qssFeatures?: readonly string[]
  quiComponents?: readonly string[]
  fallback: RendererCapabilityFallback
}

export interface QuaNativeAppInfo {
  name: string
  bundleId: string
  version: string
  buildNumber: string
  profile: QuaNativeProfile
  platform: QuaNativePlatform
  arch: string
}

export interface QuaNativeRendererInfo {
  packageName: '@quajs/native-renderer'
  version: string
  backend: 'wgpu'
  backendVersion?: string
  capabilityManifestHash: string
  capabilities: readonly RendererTargetCapability[]
}

export type QuaNativeJsExecutionMode = 'aot' | 'jit'

export interface QuaNativeRuntimeInfo {
  jscVersion: string
  nativeRuntimeVersion: string
  assetAdapterVersion: string
  storeAdapterVersion: string
  executionMode?: QuaNativeJsExecutionMode
}

export interface QuaNativeHostInfo {
  app: QuaNativeAppInfo
  renderer: QuaNativeRendererInfo
  runtime: QuaNativeRuntimeInfo
}

export interface NativeMountedBundleInfo {
  name: string
  logicalName?: string
  version?: number
  hash?: string
  runtimePackageId?: string
}

export interface NativeAssetReadRequest {
  url: string
  bundleName?: string
  assetId?: string
}

export interface NativeSignatureVerifyRequest {
  bytes: Uint8Array
  signature: Uint8Array
  keyId?: string
  algorithm?: string
}

export interface NativeSignatureVerifyWireRequest {
  bytes: number[]
  signature: number[]
  keyId?: string
  algorithm?: string
}

export interface NativeRendererIntent {
  type: string
  payloadJson?: string
}

export interface NativeRendererIntentInput {
  type: string
  payload?: unknown
  payloadJson?: string
}

export type NativeHostApiRequest
  = | { method: 'getHostInfo' }
    | { method: 'readAssetBytes', params: NativeAssetReadRequest }
    | { method: 'listMountedBundles' }
    | { method: 'readStorage', params: NativeHostApiStorageKeyRequest }
    | { method: 'writeStorage', params: NativeHostApiWriteStorageRequest }
    | { method: 'deleteStorage', params: NativeHostApiStorageKeyRequest }
    | { method: 'listStorageKeys', params: NativeHostApiListStorageKeysRequest }
    | { method: 'hashBytes', params: NativeHostApiHashBytesRequest }
    | { method: 'verifySignature', params: NativeSignatureVerifyWireRequest }
    | { method: 'evaluateJscModule', params: NativeJscEvaluationRequest }
    | { method: 'callJscModuleExport', params: NativeJscModuleExportCallRequest }
    | { method: 'callJscGameStepFactory', params: NativeJscGameStepFactoryCallRequest }
    | { method: 'callJscGameStepRun', params: NativeJscGameStepRunRequest }
    | { method: 'resumeJscGameStepRun', params: NativeJscGameStepResumeRequest }
    | { method: 'dispatchJscPipelineListener', params: NativeJscPipelineListenerDispatchRequest }
    | { method: 'releaseJscModuleNamespace', params: NativeJscReleaseNamespaceRequest }
    | { method: 'releaseJscPackageNamespaces', params: NativeJscReleasePackageRequest }
    | { method: 'getJscNamespaceSummary' }
    | { method: 'getJscPackageNamespaceSummary', params: NativeJscReleasePackageRequest }
    | { method: 'emitRendererIntent', params: NativeRendererIntent }
    | { method: 'drainRendererIntents' }

export interface NativeHostApiStorageKeyRequest {
  key: string
}

export interface NativeHostApiWriteStorageRequest {
  key: string
  value: number[]
}

export interface NativeHostApiListStorageKeysRequest {
  prefix: string
}

export interface NativeHostApiHashBytesRequest {
  bytes: number[]
  algorithm: string
}

export interface NativeHostApiErrorInfo {
  code: 'assetNotFound' | 'storageKeyNotFound' | 'unsupportedOperation' | 'invalidRequest'
  message: string
  assetUrl?: string
  storageKey?: string
  detail?: string
}

export interface NativeHostApiResponseValueByType {
  hostInfo: QuaNativeHostInfo
  assetBytes: number[]
  mountedBundles: NativeMountedBundleInfo[]
  storageBytes: number[] | null | undefined
  storageKeys: string[]
  hash: string
  signatureValid: boolean
  jscEvaluation: NativeJscEvaluationResponse
  jscExportCall: NativeJscModuleExportCallResponse
  jscGameStepFactoryCall: NativeJscGameStepFactoryCallResponse
  jscGameStepRun: NativeJscGameStepRunResponse
  jscPipelineListenerDispatch: NativeJscPipelineListenerDispatchResponse
  jscNamespace: NativeJscModuleNamespaceRecord | null | undefined
  jscNamespaces: NativeJscModuleNamespaceRecord[]
  jscNamespaceSummary: NativeJscModuleNamespaceSummary
  rendererIntents: NativeRendererIntent[]
}

export type NativeHostApiResponsePayload = {
  [TType in keyof NativeHostApiResponseValueByType]: {
    type: TType
    value: NativeHostApiResponseValueByType[TType]
  }
}[keyof NativeHostApiResponseValueByType]

export interface NativeHostApiResponse {
  ok: boolean
  payload?: NativeHostApiResponsePayload
  error?: NativeHostApiErrorInfo
}

export type NativeHostBridgeDispatch = (request: NativeHostApiRequest) => NativeHostApiResponse | Promise<NativeHostApiResponse>

export interface QuaNativeHostApi {
  getHostInfo: () => QuaNativeHostInfo | Promise<QuaNativeHostInfo>
  readAssetBytes: (request: NativeAssetReadRequest) => Promise<Uint8Array>
  listMountedBundles?: () => Promise<NativeMountedBundleInfo[]>
  readStorage: (key: string) => Promise<Uint8Array | undefined>
  writeStorage: (key: string, value: Uint8Array) => Promise<void>
  deleteStorage: (key: string) => Promise<void>
  listStorageKeys?: (prefix: string) => Promise<string[]>
  hashBytes: (bytes: Uint8Array, algorithm: 'sha256') => Promise<string>
  verifySignature?: (request: NativeSignatureVerifyRequest) => Promise<boolean>
  evaluateJscModule?: (request: NativeJscEvaluationRequest) => Promise<NativeJscEvaluationResponse>
  callJscModuleExport?: (request: NativeJscModuleExportCallRequest) => Promise<NativeJscModuleExportCallResponse>
  callJscGameStepFactory?: (request: NativeJscGameStepFactoryCallRequest) => Promise<NativeJscGameStepFactoryCallResponse>
  callJscGameStepRun?: (request: NativeJscGameStepRunRequest) => Promise<NativeJscGameStepRunResponse>
  resumeJscGameStepRun?: (request: NativeJscGameStepResumeRequest) => Promise<NativeJscGameStepRunResponse>
  dispatchJscPipelineListener?: (request: NativeJscPipelineListenerDispatchRequest) => Promise<NativeJscPipelineListenerDispatchResponse>
  releaseJscModuleNamespace?: (moduleNamespaceId: string) => Promise<NativeJscModuleNamespaceRecord | undefined>
  releaseJscPackageNamespaces?: (packageId: string) => Promise<NativeJscModuleNamespaceRecord[]>
  getJscNamespaceSummary?: () => Promise<NativeJscModuleNamespaceSummary>
  getJscPackageNamespaceSummary?: (packageId: string) => Promise<NativeJscModuleNamespaceSummary>
  emitRendererIntent?: (event: NativeRendererIntent) => void
  drainRendererIntents?: () => Promise<NativeRendererIntent[]>
}

export interface NativeRuntimeBundleAsset {
  /** Package-relative path, such as `assets/images/event.png`. */
  path: string
  data: Uint8Array
}

export interface NativeRuntimeBundleMount {
  bundle: NativeMountedBundleInfo & { runtimePackageId: string }
  textureFormat?: 'astc' | 'bc7'
  assets: Iterable<NativeRuntimeBundleAsset>
}

export interface NativeDownloadOptions {
  /** The file is a package, which `keepDownload` may store. */
  package?: boolean
  /** Milliseconds without new data before the download fails. */
  timeout?: number
  /** An `AbortSignal`, or any object with `aborted`. */
  signal?: unknown
  /** `total` is 0 when the server does not announce a size. */
  onProgress?: (loaded: number, total: number) => void
}

/**
 * Host services of a packaged Hermes app, whose JavaScript runs in the app process.
 * Every call except `download` completes synchronously.
 */
export interface QuaNativeResidentHost {
  getHostInfo: () => QuaNativeHostInfo
  /** Returns the SHA-256 digest as lowercase hex. */
  hashBytes: (bytes: Uint8Array) => string
  verifySignature: (request: NativeSignatureVerifyRequest) => boolean
  /** Lets the renderer read a runtime package. The assets replace an earlier mount of the same name. */
  mountRuntimeBundle: (mount: NativeRuntimeBundleMount) => void
  unmountRuntimeBundle: (name: string) => void
  /** Names of the `.qpk` files in the app's `qua-packages` data folder. */
  listInstalledPackages: () => string[]
  readInstalledPackage: (name: string) => Uint8Array
  /** Downloads from a server listed in `targets.native.distribution.downloadOrigins`. */
  download: (url: string, options?: NativeDownloadOptions) => Promise<Uint8Array>
  /** Stores the downloaded package with this SHA-256 for later starts. Call it once the signature is verified. */
  keepDownload: (hash: string) => void
  readDownloadedPackage: (url: string) => Uint8Array | undefined
  removeDownloadedPackage: (url: string) => void
}

export function createNativeRendererIntent(input: NativeRendererIntentInput): NativeRendererIntent {
  if (input.payloadJson !== undefined) {
    return {
      type: input.type,
      payloadJson: input.payloadJson,
    }
  }

  if (!Object.prototype.hasOwnProperty.call(input, 'payload')) {
    return {
      type: input.type,
    }
  }

  const payloadJson = JSON.stringify(input.payload)
  return payloadJson === undefined
    ? { type: input.type }
    : { type: input.type, payloadJson }
}

export function parseNativeRendererIntentPayload<TPayload = unknown>(
  event: NativeRendererIntent,
): TPayload | undefined {
  if (event.payloadJson === undefined)
    return undefined
  return JSON.parse(event.payloadJson) as TPayload
}

export function getCapabilityMajorVersion(capability: string): number | undefined {
  const version = capability.split('@')[1]
  if (!version)
    return undefined
  const major = Number.parseInt(version.split('.')[0] || '', 10)
  return Number.isFinite(major) ? major : undefined
}

export function getCapabilityName(capability: string): string {
  return capability.split('@')[0] || capability
}

export function isCapabilityCompatible(required: string, available: string): boolean {
  if (getCapabilityName(required) !== getCapabilityName(available))
    return false
  const requiredMajor = getCapabilityMajorVersion(required)
  const availableMajor = getCapabilityMajorVersion(available)
  return requiredMajor === undefined || availableMajor === undefined || requiredMajor === availableMajor
}
