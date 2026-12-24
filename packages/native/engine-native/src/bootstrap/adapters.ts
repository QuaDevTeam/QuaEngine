import type { BundleManifest } from '@quajs/assets'
import type {
  RuntimeModuleLoader,
  RuntimePackageContentMode,
  RuntimePackageExecutionMode,
  RuntimePackageSideEffectLimits,
  RuntimeTrustPolicy,
  RuntimeTrustVerificationResult,
} from '@quajs/engine'
import type {
  NativeGuardDynamicBundleRecord,
  NativeGuardRuntimePackageManifest,
  QuaNativeHostApi,
  QuaNativeHostInfo,
  QuaNativeResidentHost,
  RuntimePackageNativeRendererCompatibility,
  TargetBundleManifest,
} from '@quajs/native-contracts'
import type { UiFeatureSurfaceEntry } from '@quajs/render-core'
import type { NativeJscRendererIntentBridge } from '../bridge/renderer'
import type { NativeSavePreviewCaptureProvider } from '../renderer/save-preview-capture'
import type { NativeJscHelperCallExecutor, NativeJscHelperModuleRegistry, NativeJscModuleNamespaceResolver, NativeJscPipelineSubscriptionBridge, NativeJscStepContextSerializer, NativeRuntimeModuleEvaluator } from '../runtime/module-loader'
import {
  base64UrlDecode,
  createRuntimePackageSignatureBytes,
  QUA_RUNTIME_SIGNATURE_ALGORITHM,
} from '@quajs/assets'
import { assertNativeRuntimePackageGuard } from '@quajs/native-contracts'
import { assertNativeRuntimePackageCompatibility } from '../runtime/compatibility'
import { createNativeHostJscGameStepModuleNamespaceResolver, createNativeHostJscModuleEvaluator, createNativeJscPipelineSubscriptionBridge, createNativeRuntimeModuleLoader } from '../runtime/module-loader'
import { createNativeResidentBytecodeEvaluator } from '../runtime/resident-bytecode'
import { NativeHostPlugin } from './host-plugin'

declare const TextEncoder: {
  new(): { encode: (input: string) => Uint8Array }
}

export interface NativeRuntimeAdapters {
  host: QuaNativeHostApi
  jscPipelineSubscriptionBridge?: NativeJscPipelineSubscriptionBridge
  runtimeModuleLoader?: RuntimeModuleLoader
  trustPolicy: RuntimeTrustPolicy
}

export interface NativeEngineBootstrap {
  adapters: NativeRuntimeAdapters
  plugin: NativeHostPlugin
}

export interface NativeRuntimeKeyTrustPolicy {
  trustLevel?: 'trusted' | 'sandboxed'
  contentPolicy?: RuntimePackageContentMode
  writableExternalScopes?: readonly string[]
  sideEffectLimits?: RuntimePackageSideEffectLimits
}

export interface NativeRuntimeAdaptersOptions {
  allowUnsignedInDevelopment?: boolean
  captureSavePreview?: NativeSavePreviewCaptureProvider
  defaultContentPolicy?: RuntimePackageContentMode
  defaultExecutionMode?: RuntimePackageExecutionMode
  defaultSideEffectLimits?: RuntimePackageSideEffectLimits
  directModuleEvaluator?: NativeRuntimeModuleEvaluator
  featureSurfaces?: readonly UiFeatureSurfaceEntry[]
  hostInfo?: QuaNativeHostInfo
  keyPolicies?: Readonly<Record<string, NativeRuntimeKeyTrustPolicy>>
  moduleEvaluator?: NativeRuntimeModuleEvaluator
  moduleNamespaceResolver?: NativeJscModuleNamespaceResolver
  jscHelperCallExecutor?: NativeJscHelperCallExecutor
  jscHelperModules?: NativeJscHelperModuleRegistry
  jscPipelineSubscriptionBridge?: NativeJscPipelineSubscriptionBridge
  jscRendererIntentBridge?: NativeJscRendererIntentBridge
  rendererId?: string
  jscStepContextSerializer?: NativeJscStepContextSerializer
  requireSignature?: boolean
  runtimeModuleLoader?: RuntimeModuleLoader
  /**
   * Isolated evaluator for packages whose signing key resolves to `trustLevel: 'sandboxed'`.
   * Those packages fail to load without it; `moduleEvaluator` and the host JSC bridge are never used for them.
   */
  sandboxModuleEvaluator?: NativeRuntimeModuleEvaluator
  targetBootstrapPackages?: readonly string[]
  targetBundleManifest?: TargetBundleManifest
}

export function createNativeRuntimeAdapters(host: QuaNativeHostApi, options: NativeRuntimeAdaptersOptions = {}): NativeRuntimeAdapters {
  const pipelineSubscriptionBridge = options.jscPipelineSubscriptionBridge
    || (host.dispatchJscPipelineListener
      ? createNativeJscPipelineSubscriptionBridge(host)
      : undefined)
  const moduleNamespaceResolver = options.moduleNamespaceResolver
    || (host.evaluateJscModule && host.callJscGameStepFactory && host.callJscGameStepRun && host.resumeJscGameStepRun
      ? createNativeHostJscGameStepModuleNamespaceResolver(host, {
          executeHelperCall: options.jscHelperCallExecutor,
          helperModules: options.jscHelperModules,
          pipelineSubscriptionBridge,
          serializeStepContext: options.jscStepContextSerializer,
        })
      : undefined)
  const moduleEvaluator = options.moduleEvaluator
    || (moduleNamespaceResolver
      ? createNativeHostJscModuleEvaluator(host, moduleNamespaceResolver)
      : undefined)

  return {
    host,
    jscPipelineSubscriptionBridge: pipelineSubscriptionBridge,
    runtimeModuleLoader: options.runtimeModuleLoader || ((moduleEvaluator || options.directModuleEvaluator || options.sandboxModuleEvaluator)
      ? createNativeRuntimeModuleLoader({
          evaluator: moduleEvaluator,
          directEvaluator: options.directModuleEvaluator,
          sandboxEvaluator: options.sandboxModuleEvaluator,
          getHostInfo: () => options.hostInfo || host.getHostInfo(),
          // Only the host's JSON namespace bridge is limited to scripts.
          moduleKinds: options.directModuleEvaluator || moduleNamespaceResolver === options.moduleNamespaceResolver
            ? undefined
            : ['script'],
        })
      : undefined),
    trustPolicy: createNativeRuntimeTrustPolicy(host, options),
  }
}

export function createNativeEngineBootstrap(host: QuaNativeHostApi, options: NativeRuntimeAdaptersOptions = {}): NativeEngineBootstrap {
  const adapters = createNativeRuntimeAdapters(host, options)
  return {
    adapters,
    plugin: new NativeHostPlugin({
      captureSavePreview: options.captureSavePreview,
      featureSurfaces: options.featureSurfaces,
      host,
      info: options.hostInfo,
      jscPipelineSubscriptionBridge: adapters.jscPipelineSubscriptionBridge,
      jscRendererIntentBridge: options.jscRendererIntentBridge,
      rendererId: options.rendererId,
      targetBootstrapPackages: options.targetBootstrapPackages,
      targetBundleManifest: options.targetBundleManifest,
    }),
  }
}

export interface NativeResidentRuntimeAdaptersOptions extends Pick<
  NativeRuntimeAdaptersOptions,
  'defaultContentPolicy' | 'defaultSideEffectLimits' | 'keyPolicies'
> {
  host: QuaNativeResidentHost
  /** Modules that packages import from the app instead of bundling, by import specifier. */
  sharedModules: Readonly<Record<string, unknown>>
}

/**
 * Creates the engine adapters that let a packaged Hermes app load runtime packages. Hermes does
 * not validate bytecode, so packages must be signed with a key the host trusts.
 */
export function createNativeResidentRuntimeAdapters(
  options: NativeResidentRuntimeAdaptersOptions,
): Required<Pick<NativeRuntimeAdapters, 'runtimeModuleLoader' | 'trustPolicy'>> {
  const { host, sharedModules, ...policy } = options
  return {
    runtimeModuleLoader: createNativeRuntimeModuleLoader({
      directEvaluator: createNativeResidentBytecodeEvaluator(sharedModules),
      getHostInfo: host.getHostInfo,
    }),
    trustPolicy: createNativeRuntimeTrustPolicy(
      { getHostInfo: host.getHostInfo, verifySignature: async request => host.verifySignature(request) },
      { ...policy, defaultExecutionMode: 'direct', requireSignature: true },
    ),
  }
}

export function createNativeRuntimeTrustPolicy(
  host: Pick<QuaNativeHostApi, 'getHostInfo' | 'verifySignature'>,
  options: Pick<
    NativeRuntimeAdaptersOptions,
    | 'allowUnsignedInDevelopment'
    | 'defaultContentPolicy'
    | 'defaultExecutionMode'
    | 'defaultSideEffectLimits'
    | 'hostInfo'
    | 'keyPolicies'
    | 'requireSignature'
  > = {},
): RuntimeTrustPolicy {
  let resolvedHostInfo = options.hostInfo
  const getHostInfo = async () => {
    resolvedHostInfo ||= await host.getHostInfo()
    return resolvedHostInfo
  }

  return {
    allowUnsignedInDevelopment: options.allowUnsignedInDevelopment,
    requireSignature: options.requireSignature,
    async verifyPackage(ctx): Promise<boolean | RuntimeTrustVerificationResult> {
      const runtimePackage = ctx.package as unknown as NativeGuardRuntimePackageManifest
      assertNativeRuntimePackageGuard({
        package: runtimePackage,
        bundle: ctx.bundle as unknown as NativeGuardDynamicBundleRecord,
      })
      const nativeCompatibilityBlocks = getRuntimePackageNativeRendererCompatibilityBlocks(runtimePackage)
      if (nativeCompatibilityBlocks.length > 0) {
        const hostInfo = await getHostInfo()
        for (const compatibilityBlock of nativeCompatibilityBlocks) {
          assertNativeRuntimePackageCompatibility(hostInfo, compatibilityBlock)
        }
      }
      if (!ctx.package.signature?.value) {
        return {
          trusted: true,
          trustLevel: 'trusted',
          executionMode: options.defaultExecutionMode ?? 'direct',
          contentPolicy: options.defaultContentPolicy ?? ctx.package.contentMode ?? 'unrestricted',
          sideEffectLimits: options.defaultSideEffectLimits,
        }
      }
      if (ctx.package.signature.algorithm && ctx.package.signature.algorithm !== QUA_RUNTIME_SIGNATURE_ALGORITHM) {
        throw new Error(
          `Runtime package "${ctx.package.id}" uses unsupported signature algorithm "${ctx.package.signature.algorithm}"; QuaEngine requires "${QUA_RUNTIME_SIGNATURE_ALGORITHM}".`,
        )
      }
      if (!host.verifySignature)
        throw new Error(`Runtime package "${ctx.package.id}" is signed but the native host does not provide signature verification.`)
      if (!ctx.package.signature.keyId && options.keyPolicies && Object.keys(options.keyPolicies).length > 0)
        throw new Error(`Runtime package "${ctx.package.id}" must identify its signing key when per-key trust policies are configured.`)
      const signature = decodeSignature(ctx.package.signature.value)
      const manifestToVerify: BundleManifest = {
        ...ctx.bundle.manifest,
        runtimePackage: ctx.package,
      }
      const bytes = createRuntimePackageSignatureBytes(manifestToVerify)
      const verified = await host.verifySignature({
        bytes,
        signature,
        keyId: ctx.package.signature.keyId,
        algorithm: ctx.package.signature.algorithm || QUA_RUNTIME_SIGNATURE_ALGORITHM,
      })
      if (!verified) {
        return false
      }
      const keyPolicy = ctx.package.signature.keyId
        ? options.keyPolicies?.[ctx.package.signature.keyId]
        : undefined
      const trustLevel = keyPolicy?.trustLevel ?? 'trusted'
      return {
        trusted: true,
        keyId: ctx.package.signature.keyId,
        trustLevel,
        executionMode: trustLevel === 'sandboxed'
          ? 'sandboxed'
          : (options.defaultExecutionMode ?? 'direct'),
        contentPolicy: keyPolicy?.contentPolicy ?? options.defaultContentPolicy ?? ctx.package.contentMode ?? 'unrestricted',
        writableExternalScopes: keyPolicy?.writableExternalScopes,
        sideEffectLimits: {
          ...(options.defaultSideEffectLimits || {}),
          ...(keyPolicy?.sideEffectLimits || {}),
        },
      }
    },
  }
}

function getRuntimePackageNativeRendererCompatibilityBlocks(
  runtimePackage: NativeGuardRuntimePackageManifest,
): Array<{
  pluginId: string
  nativeRenderer: RuntimePackageNativeRendererCompatibility
}> {
  const blocks: Array<{
    pluginId: string
    nativeRenderer: RuntimePackageNativeRendererCompatibility
  }> = []
  for (const packageCompatibility of getNativeRendererCompatibilityFromMetadata(runtimePackage.metadata)) {
    blocks.push({
      pluginId: runtimePackage.id,
      nativeRenderer: packageCompatibility,
    })
  }
  for (const plugin of runtimePackage.plugins || []) {
    for (const pluginCompatibility of getNativeRendererCompatibilityFromMetadata(plugin.metadata)) {
      blocks.push({
        pluginId: plugin.id,
        nativeRenderer: pluginCompatibility,
      })
    }
  }
  return blocks
}

function getNativeRendererCompatibilityFromMetadata(
  metadata: NativeGuardRuntimePackageManifest['metadata'],
): RuntimePackageNativeRendererCompatibility[] {
  const blocks: RuntimePackageNativeRendererCompatibility[] = []
  if (!metadata)
    return blocks
  if (isRecord(metadata.nativeRenderer))
    blocks.push(metadata.nativeRenderer as RuntimePackageNativeRendererCompatibility)
  if (isRecord(metadata.renderers) && isRecord(metadata.renderers.native))
    blocks.push(metadata.renderers.native as RuntimePackageNativeRendererCompatibility)
  return blocks
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function decodeSignature(value: string): Uint8Array {
  if (value.startsWith('base64:'))
    return base64ToBytes(value.slice('base64:'.length))
  if (value.startsWith('base64url:'))
    return base64UrlDecode(value.slice('base64url:'.length))
  if (/^[0-9a-f]+$/i.test(value) && value.length % 2 === 0)
    return hexToBytes(value)
  const trimmed = value.trim()
  if (/^[\w-]+={0,2}$/.test(trimmed) && trimmed.replace(/=+$/g, '').length % 4 !== 1)
    return base64UrlDecode(trimmed)
  return new TextEncoder().encode(value)
}

function hexToBytes(value: string): Uint8Array {
  const bytes = new Uint8Array(value.length / 2)
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16)
  }
  return bytes
}

function base64ToBytes(value: string): Uint8Array {
  const normalized = value.replace(/\s+/g, '')
  if (normalized.length % 4 !== 0)
    throw new Error('Invalid native package signature base64 payload.')
  const padding = normalized.endsWith('==') ? 2 : normalized.endsWith('=') ? 1 : 0
  const bytes = new Uint8Array((normalized.length / 4) * 3 - padding)
  let offset = 0
  for (let index = 0; index < normalized.length; index += 4) {
    const first = base64Value(normalized[index])
    const second = base64Value(normalized[index + 1])
    const third = normalized[index + 2] === '=' ? 0 : base64Value(normalized[index + 2])
    const fourth = normalized[index + 3] === '=' ? 0 : base64Value(normalized[index + 3])
    const chunk = (first << 18) | (second << 12) | (third << 6) | fourth
    if (offset < bytes.length)
      bytes[offset++] = (chunk >> 16) & 255
    if (offset < bytes.length)
      bytes[offset++] = (chunk >> 8) & 255
    if (offset < bytes.length)
      bytes[offset++] = chunk & 255
  }
  return bytes
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function base64Value(char: string): number {
  const value = BASE64_ALPHABET.indexOf(char)
  if (value < 0)
    throw new Error('Invalid native package signature base64 character.')
  return value
}
