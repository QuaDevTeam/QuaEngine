import type { BuildRuntimePackageResult, HostSdkArtifact } from '@quajs/quack'
import type { DryRunStoryInputs, DryRunVerificationResult } from './types'

/** Modules with a real implementation inside the dry-run VM. */
export const GUEST_MODULE_NAMES = [
  '@quajs/character',
  '@quajs/engine',
  '@quajs/plugin-story-graph',
  '@quajs/plugin-ui-surface',
  '@quajs/quaui',
  '@quajs/quaui/jsx-runtime',
  '@quajs/quaui/runtime',
] as const

export type GuestModuleName = typeof GUEST_MODULE_NAMES[number]

export interface DryRunGuestInput {
  manifest: BuildRuntimePackageResult['runtimePackage']
  hostSdk?: Pick<HostSdkArtifact, 'gameVersion' | 'engineContractVersion' | 'hostContractVersion' | 'pluginContracts'>
  /** Host modules without an implementation in the VM, with the export names the draft may use. */
  hostModules?: Record<string, string[]>
  probeCallbacks?: boolean
  storyInputs?: DryRunStoryInputs
  /** Ids of the upstream packages, in the order of `DryRunPackageBytes.upstream`. */
  upstreamPackageIds?: string[]
  migrationTest?: { seedScopes?: Record<string, Record<string, unknown>> }
}

/** QPK bytes enter the VM as array buffers, outside the JSON input. */
export interface DryRunPackageBytes<TBytes = Uint8Array> {
  draft: TBytes
  upstream: TBytes[]
  previous?: TBytes
}

export interface DryRunGuestResult extends Omit<DryRunVerificationResult, 'built'> {
  migrationScopes: Record<string, unknown>
}
