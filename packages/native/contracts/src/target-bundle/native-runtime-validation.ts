import type { QuaTargetBootstrap } from '../target/bootstrap'
import type { TargetBundleManifest } from './index'

export interface TargetBundleNativeRuntimeInfo {
  jscVersion: string
  nativeRuntimeVersion: string
  assetAdapterVersion: string
  storeAdapterVersion: string
  executionMode?: 'aot' | 'jit'
}

export interface TargetBundleNativeRuntimeDiagnostic {
  code:
    | 'TARGET_BUNDLE_NATIVE_RUNTIME_MISSING'
    | 'TARGET_BUNDLE_NATIVE_RUNTIME_UNEXPECTED'
    | 'TARGET_BUNDLE_NATIVE_RUNTIME_FIELD_MISSING'
    | 'TARGET_BUNDLE_NATIVE_RUNTIME_FIELD_INVALID'
    | 'TARGET_BUNDLE_NATIVE_RUNTIME_FIELD_EMPTY'
  target: QuaTargetBootstrap
  field?: keyof TargetBundleNativeRuntimeInfo
  value?: string
  message: string
}

const NATIVE_RUNTIME_FIELDS = [
  'jscVersion',
  'nativeRuntimeVersion',
  'assetAdapterVersion',
  'storeAdapterVersion',
] as const satisfies readonly (keyof TargetBundleNativeRuntimeInfo)[]

export const UNSUPPORTED_NATIVE_JSC_VERSION = 'unsupported'
export const NATIVE_JSC_PROVIDER_PREFIX = 'javascriptcore-'
export const NATIVE_JSC_BRIDGE_ABI_PREFIX = 'javascriptcore-c-api-'
export const NATIVE_HERMES_AOT_PROVIDER_PREFIX = 'hermes-static-'
export const NATIVE_HERMES_AOT_BRIDGE_ABI_PREFIX = 'hermes-aot-c-api-'
export const NATIVE_HERMES_HBC_TAG_PREFIX = 'hbc-'

/**
 * Extracts the pinned Hermes Bytecode version (e.g. `100`) from a Static Hermes
 * AOT runtime descriptor (`"hermes-static-<commit>;hermes-aot-c-api-1;hbc-100"`).
 */
export function extractHermesBytecodeVersion(version: string): number | undefined {
  if (!version || version.trim() !== version || /\s/u.test(version))
    return undefined
  const parts = version.split(';')
  if (parts.length !== 3)
    return undefined
  const [provider, abi, hbcTag] = parts
  if (!provider.startsWith(NATIVE_HERMES_AOT_PROVIDER_PREFIX) || provider.length <= NATIVE_HERMES_AOT_PROVIDER_PREFIX.length)
    return undefined
  if (!abi.startsWith(NATIVE_HERMES_AOT_BRIDGE_ABI_PREFIX) || abi.length <= NATIVE_HERMES_AOT_BRIDGE_ABI_PREFIX.length)
    return undefined
  if (!hbcTag.startsWith(NATIVE_HERMES_HBC_TAG_PREFIX))
    return undefined
  const parsed = Number.parseInt(hbcTag.slice(NATIVE_HERMES_HBC_TAG_PREFIX.length), 10)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined
}

export function isHermesAotRuntimeVersion(version: string): boolean {
  return extractHermesBytecodeVersion(version) !== undefined
}

/**
 * Extracts the QuaEngine JavaScriptCore bridge ABI tag (e.g.
 * `"javascriptcore-c-api-1"`) from a `<provider>;<abi>` descriptor.
 * Underlying WebKit / GTK / bun-webkit engine revisions are diagnostic-only.
 */
export function extractNativeJscBridgeAbi(version: string): string | undefined {
  if (!version || version.trim() !== version || /\s/u.test(version))
    return undefined
  const parts = version.split(';')
  if (parts.length !== 2)
    return undefined
  const [provider, abi] = parts
  if (!provider.startsWith(NATIVE_JSC_PROVIDER_PREFIX) || provider.length <= NATIVE_JSC_PROVIDER_PREFIX.length)
    return undefined
  if (!abi.startsWith(NATIVE_JSC_BRIDGE_ABI_PREFIX) || abi.length <= NATIVE_JSC_BRIDGE_ABI_PREFIX.length)
    return undefined
  return abi
}

/**
 * Checks whether a bundle manifest's `nativeRuntime.jscVersion` is compatible
 * with the running native host. Enforces JavaScriptCore availability
 * (`"unsupported"` vs enabled) and the QuaEngine bridge ABI
 * (`javascriptcore-c-api-*`), without pinning the underlying WebKit revision.
 */
export function areNativeJscVersionsCompatible(manifestVersion: string, hostVersion: string): boolean {
  if (
    !manifestVersion
    || !hostVersion
    || manifestVersion.trim() !== manifestVersion
    || hostVersion.trim() !== hostVersion
  ) {
    return false
  }
  if (manifestVersion === UNSUPPORTED_NATIVE_JSC_VERSION || hostVersion === UNSUPPORTED_NATIVE_JSC_VERSION) {
    return manifestVersion === UNSUPPORTED_NATIVE_JSC_VERSION && hostVersion === UNSUPPORTED_NATIVE_JSC_VERSION
  }
  const manifestAbi = extractNativeJscBridgeAbi(manifestVersion)
  const hostAbi = extractNativeJscBridgeAbi(hostVersion)
  if (manifestAbi && hostAbi) {
    return manifestAbi === hostAbi
  }
  return manifestVersion === hostVersion
}

export function checkTargetBundleNativeRuntimeInfo(
  manifest: TargetBundleManifest,
  target: QuaTargetBootstrap = manifest.target,
): TargetBundleNativeRuntimeDiagnostic[] {
  const nativeRuntime = manifest.nativeRuntime
  if (target !== 'native') {
    return nativeRuntime
      ? [{
          code: 'TARGET_BUNDLE_NATIVE_RUNTIME_UNEXPECTED',
          target,
          message: `Target bundle manifest for "${target}" must not include native runtime metadata.`,
        }]
      : []
  }

  if (!nativeRuntime) {
    return [{
      code: 'TARGET_BUNDLE_NATIVE_RUNTIME_MISSING',
      target,
      message: 'Native target bundle manifest must include native runtime, JavaScriptCore, asset adapter, and store adapter version metadata.',
    }]
  }

  const diagnostics: TargetBundleNativeRuntimeDiagnostic[] = []
  for (const field of NATIVE_RUNTIME_FIELDS) {
    const value = (nativeRuntime as unknown as Record<string, unknown>)[field]
    if (value === undefined) {
      diagnostics.push({
        code: 'TARGET_BUNDLE_NATIVE_RUNTIME_FIELD_MISSING',
        target,
        field,
        message: `Native target bundle manifest must include nativeRuntime.${field}.`,
      })
    }
    else if (typeof value !== 'string') {
      diagnostics.push({
        code: 'TARGET_BUNDLE_NATIVE_RUNTIME_FIELD_INVALID',
        target,
        field,
        message: `Native target bundle manifest nativeRuntime.${field} must be a string.`,
      })
    }
    else if (value.trim() === '') {
      diagnostics.push({
        code: 'TARGET_BUNDLE_NATIVE_RUNTIME_FIELD_EMPTY',
        target,
        field,
        value,
        message: `Native target bundle manifest nativeRuntime.${field} must not be empty.`,
      })
    }
  }
  if (nativeRuntime.executionMode !== undefined) {
    if (nativeRuntime.executionMode !== 'aot' && nativeRuntime.executionMode !== 'jit') {
      diagnostics.push({
        code: 'TARGET_BUNDLE_NATIVE_RUNTIME_FIELD_INVALID',
        target,
        field: 'executionMode',
        value: String(nativeRuntime.executionMode),
        message: 'Native target bundle manifest nativeRuntime.executionMode must be "aot" or "jit".',
      })
    }
    else if (manifest.platform === 'ios' && nativeRuntime.executionMode === 'jit') {
      diagnostics.push({
        code: 'TARGET_BUNDLE_NATIVE_RUNTIME_FIELD_INVALID',
        target,
        field: 'executionMode',
        value: nativeRuntime.executionMode,
        message: 'Native iOS target bundle manifest forbids runtime JIT execution; nativeRuntime.executionMode must be "aot".',
      })
    }
    else if (typeof nativeRuntime.jscVersion === 'string' && nativeRuntime.jscVersion.trim() !== '') {
      const hermes = isHermesAotRuntimeVersion(nativeRuntime.jscVersion)
      if (nativeRuntime.executionMode === 'aot' && !hermes) {
        diagnostics.push({
          code: 'TARGET_BUNDLE_NATIVE_RUNTIME_FIELD_INVALID',
          target,
          field: 'executionMode',
          value: nativeRuntime.executionMode,
          message: `Native target bundle manifest nativeRuntime.executionMode "aot" requires a Static Hermes AOT runtime version, not "${nativeRuntime.jscVersion}".`,
        })
      }
      else if (nativeRuntime.executionMode === 'jit' && hermes) {
        diagnostics.push({
          code: 'TARGET_BUNDLE_NATIVE_RUNTIME_FIELD_INVALID',
          target,
          field: 'executionMode',
          value: nativeRuntime.executionMode,
          message: `Native target bundle manifest nativeRuntime.executionMode "jit" cannot pair with Static Hermes AOT runtime "${nativeRuntime.jscVersion}".`,
        })
      }
    }
  }
  return diagnostics
}
