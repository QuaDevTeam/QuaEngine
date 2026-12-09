import type { BuildRuntimePackageResult, HostSdkArtifact } from '@quajs/quack'
import type { DryRunVerificationResult } from './types'

export interface DryRunGuestInput {
  buffer: string
  manifest: BuildRuntimePackageResult['runtimePackage']
  hostSdk?: Pick<HostSdkArtifact, 'gameVersion' | 'engineContractVersion' | 'hostContractVersion' | 'pluginContracts'>
  probeCallbacks?: boolean
  upstreamQpkBuffers?: { packageId: string, buffer: string }[]
  migrationTest?: { previousQpkBuffer: string, seedScopes?: Record<string, Record<string, unknown>> }
}

export interface DryRunGuestResult extends Omit<DryRunVerificationResult, 'built'> {
  migrationScopes: Record<string, unknown>
}
