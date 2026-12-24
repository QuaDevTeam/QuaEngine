import type { QuaTargetBootstrap } from '../target/bootstrap'
import type { TargetBundleManifest } from './index'

export interface TargetBundleNativeRuntimeInfo {
  jsEngineVersion: string
  nativeRuntimeVersion: string
  assetAdapterVersion: string
  storeAdapterVersion: string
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
  'jsEngineVersion',
  'nativeRuntimeVersion',
  'assetAdapterVersion',
  'storeAdapterVersion',
] as const satisfies readonly (keyof TargetBundleNativeRuntimeInfo)[]

export const UNSUPPORTED_NATIVE_JS_ENGINE_VERSION = 'unsupported'
export const NATIVE_HERMES_AOT_PROVIDER_PREFIX = 'hermes-static-'
export const NATIVE_HERMES_AOT_BRIDGE_ABI_PREFIX = 'hermes-aot-c-api-'
export const NATIVE_HERMES_HBC_TAG_PREFIX = 'hbc-'

/**
 * Extracts the pinned Hermes Bytecode version (e.g. `100`) from a Hermes
 * AOT runtime descriptor (`"hermes-static-<commit>;hermes-aot-c-api-4;hbc-100"`).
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
      message: 'Native target bundle manifest must include native runtime, JavaScript engine, asset adapter, and store adapter version metadata.',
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
  return diagnostics
}
