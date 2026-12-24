import type {
  BundleManifest,
  RuntimePackageManifest,
  RuntimePackageSignatureManifest,
} from '@quajs/assets'
import type {
  DisabledTargetRecord,
  QuaEngineInterface,
  RuntimePackageFaultRecord,
  RuntimePackageState,
  ScopeDescriptor,
} from '@quajs/engine'
import type {
  BuildRuntimePackageInput,
  BuildRuntimePackageResult,
  HostSdkArtifact,
  QpkKeyInput,
} from '@quajs/quack'

export type DisclosurePolicy = 'full' | 'player-safe'

export interface MountedPackageContextSummary {
  packageId: string
  version: string
  state: RuntimePackageState
  dependencies: string[]
  contract?: RuntimePackageManifest['contract']
  typesDts?: string
  contentMode?: RuntimePackageManifest['contentMode']
  activationMode?: RuntimePackageManifest['activationMode']
}

export interface PlayerProgressFrontier {
  currentSceneId?: string
  currentStepId?: string
  visitedStoryNodeIds: string[]
  locale: string
}

export interface GenerativeContextSnapshot {
  schemaVersion: 1
  extractedAt: string
  disclosurePolicy: DisclosurePolicy
  gameVersion?: string
  engineContractVersion?: string
  hostContractVersion?: string
  hostSdk?: HostSdkArtifact
  playerProgressFrontier: PlayerProgressFrontier
  activeScopes: Array<{
    descriptor: ScopeDescriptor
    value?: unknown
  }>
  mountedPackages: MountedPackageContextSummary[]
  disabledTargets: DisabledTargetRecord[]
  faultedPackages: RuntimePackageFaultRecord[]
  projectContext: Record<string, unknown>
}

export interface ProjectContextContributor {
  id: string
  contributeContext: (
    engine: QuaEngineInterface,
    policy: DisclosurePolicy,
  ) => Record<string, unknown> | Promise<Record<string, unknown>>
}

export type DraftDiagnosticStage
  = | 'static-ts'
    | 'static-qss'
    | 'static-guard'
    | 'project-hook'
    | 'build'
    | 'dry-run'
    | 'wgpu-validate'
    | 'migration-upgrade'
    | 'agent'

export interface DraftDiagnostic {
  stage: DraftDiagnosticStage
  severity: 'error' | 'warning'
  code: string
  message: string
  file?: string
  line?: number
  column?: number
}

/** Signing and compiler settings belong to the host, because an agent can write the draft. */
export type RuntimePackageDraft = Omit<BuildRuntimePackageInput, 'signing' | 'validate' | 'hermesAot'>

export interface ProjectValidationHook {
  id: string
  validateDraft: (
    draft: RuntimePackageDraft,
    context?: GenerativeContextSnapshot,
  ) => DraftDiagnostic[] | Promise<DraftDiagnostic[]>
}

export interface ProjectAssetGenerationRequest {
  kind: 'image' | 'audio' | 'character' | 'font' | 'data'
  assetPath: string
  prompt: string
  style?: string
  metadata?: Record<string, unknown>
}

export interface ProjectAssetGenerationResult {
  assetPath: string
  data: Uint8Array | string
  mimeType?: string
  metadata?: Record<string, unknown>
}

export interface ProjectAssetGenerator {
  generateAsset: (request: ProjectAssetGenerationRequest) => Promise<ProjectAssetGenerationResult>
}

export interface PackageSigner {
  readonly mode: 'local-device-p384' | 'remote-attestation'
  readonly keyId: string
  signManifest: (manifest: BundleManifest) => Promise<RuntimePackageSignatureManifest>
}

export interface LocalDeviceP384SignerOptions {
  keyId: string
  privateKey: QpkKeyInput
}

export interface RemoteAttestationSignerOptions {
  keyId: string
  attestAndSign: (input: {
    manifest: BundleManifest
    packageId: string
    version: string
    merkleRoot?: string
  }) => Promise<RuntimePackageSignatureManifest>
}

export interface DryRunMigrationTestInput {
  previousQpkBuffer: Uint8Array
  seedScopes?: Record<string, Record<string, unknown>>
  verifyScopes?: (scopes: Record<string, unknown>) => string[] | Promise<string[]>
}

/** Values the game passes to scripts and scenes that cannot run without them, keyed by manifest id. */
export interface DryRunStoryInputs {
  scripts?: Record<string, unknown>
  scenes?: Record<string, Record<string, unknown>>
}

export interface VerifyDraftOptions {
  hostSdk?: HostSdkArtifact
  context?: GenerativeContextSnapshot
  upstreamQpkBuffers?: ReadonlyArray<{
    packageId: string
    buffer: Uint8Array
    typesDts?: string
  }>
  baseAssetPaths?: readonly string[] | ReadonlySet<string>
  validationHooks?: readonly ProjectValidationHook[]
  probeCallbacks?: boolean
  migrationTest?: DryRunMigrationTestInput
  /** Script scopes and scene states used when the dry run executes the story. */
  storyInputs?: DryRunStoryInputs
  /** Additional ambient module declarations keyed by virtual path. */
  extraAmbientDts?: Record<string, string>
  /** Adds Hermes bytecode to the package. On by default when the draft targets Native. */
  hermesAot?: BuildRuntimePackageInput['hermesAot']
  /** Skip TypeScript semantic checking if caller only wants runtime Dry-Run (default: false). */
  skipStaticTypecheck?: boolean
}

export interface DryRunVerificationResult {
  ok: boolean
  diagnostics: DraftDiagnostic[]
  built?: BuildRuntimePackageResult
  surfacesTested: string[]
  /** Scripts and scenes the dry run executed. Warnings name the parts that depend on the real game. */
  scriptsTested: string[]
  scenesTested: string[]
  callbacksProbed: number
  saveLoadVerified: boolean
  rollbackVerified: boolean
  upgradeVerified: boolean
}
