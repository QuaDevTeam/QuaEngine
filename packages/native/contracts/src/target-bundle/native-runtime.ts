import type { QuaNativeRuntimeInfo } from '../host/capabilities'
import type { TargetBundleNativeRuntimeInfo } from './native-runtime-validation'

export interface CreateTargetBundleNativeRuntimeInfoInput {
  jsEngineVersion: string
  nativeRuntimeVersion: string
  assetAdapterVersion: string
  storeAdapterVersion: string
}

export function createTargetBundleNativeRuntimeInfo(
  input: CreateTargetBundleNativeRuntimeInfoInput | QuaNativeRuntimeInfo,
): TargetBundleNativeRuntimeInfo {
  return {
    jsEngineVersion: input.jsEngineVersion,
    nativeRuntimeVersion: input.nativeRuntimeVersion,
    assetAdapterVersion: input.assetAdapterVersion,
    storeAdapterVersion: input.storeAdapterVersion,
  }
}
