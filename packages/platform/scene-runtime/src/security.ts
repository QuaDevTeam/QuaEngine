export interface SceneRuntimePackageManifest {
  id: string
  integrity?: {
    hash: string
    algorithm?: string
  }
  scripts?: readonly unknown[]
  scenes?: readonly unknown[]
  plugins?: readonly unknown[]
  uiSurfaces?: readonly unknown[]
  storeMigrations?: readonly unknown[]
}

export interface SceneBundleManifest {
  merkleRoot?: string
  runtimePackage?: SceneRuntimePackageManifest
}

export interface SceneDynamicBundleRecord {
  manifest: SceneBundleManifest
  hash?: string
}

export interface SceneRuntimePackageTrustContext {
  package: SceneRuntimePackageManifest
  bundle: SceneDynamicBundleRecord
}

export interface SceneRuntimeTrustPolicy {
  requireSignature?: boolean
  allowUnsignedInDevelopment?: boolean
  verifyPackage?: (ctx: SceneRuntimePackageTrustContext) => boolean | Promise<boolean>
}

export interface SceneRuntimeModuleLoader {
  loadScriptModule?: (...args: unknown[]) => Promise<never>
  loadSceneModule?: (...args: unknown[]) => Promise<never>
  loadEnginePluginModule?: (...args: unknown[]) => Promise<never>
  loadStoreMigrationModule?: (...args: unknown[]) => Promise<never>
  loadUiSurfaceModule?: (...args: unknown[]) => Promise<never>
}

export interface SceneBundleIntegrityInput {
  manifest?: SceneBundleManifest
  merkleRoot?: string
  hash?: string
  expectedHash?: string
  algorithm?: string
}

export interface SceneBundleIntegrityResult {
  valid: boolean
  algorithm: string
  expectedHash?: string
  actualHash?: string
  reason?: string
}

export interface SceneStaticOnlyTrustPolicyOptions {
  requireIntegrity?: boolean
  allowStaticRuntimePackages?: boolean
  /**
   * Verify package bytes/signatures against an application-trusted digest or key.
   * Manifest hash equality alone does not establish integrity.
   */
  verifyIntegrity?: (ctx: SceneRuntimePackageTrustContext) => boolean | Promise<boolean>
}

export function createSceneStaticOnlyTrustPolicy(
  options: SceneStaticOnlyTrustPolicyOptions = {},
): SceneRuntimeTrustPolicy {
  const requireIntegrity = options.requireIntegrity !== false
  const allowStaticRuntimePackages = options.allowStaticRuntimePackages === true
  return {
    requireSignature: false,
    allowUnsignedInDevelopment: false,
    async verifyPackage(ctx: SceneRuntimePackageTrustContext): Promise<boolean> {
      if (!allowStaticRuntimePackages) {
        return false
      }
      if (hasDynamicRuntimeEntrypoints(ctx.package)) {
        return false
      }
      if (!requireIntegrity) {
        return true
      }
      if (!options.verifyIntegrity)
        return false
      return await options.verifyIntegrity(ctx) && verifySceneBundleIntegrity({
        manifest: ctx.bundle.manifest,
        expectedHash: ctx.package.integrity?.hash,
        algorithm: ctx.package.integrity?.algorithm,
      }).valid
    },
  }
}

export function createUnsupportedSceneRuntimeModuleLoader(): SceneRuntimeModuleLoader {
  return {
    loadEnginePluginModule: unsupportedRuntimeModuleLoader('engine plugin'),
    loadSceneModule: unsupportedRuntimeModuleLoader('scene'),
    loadScriptModule: unsupportedRuntimeModuleLoader('script'),
    loadStoreMigrationModule: unsupportedRuntimeModuleLoader('store migration'),
    loadUiSurfaceModule: unsupportedRuntimeModuleLoader('UI surface'),
  }
}

/** Checks manifest metadata consistency only; it does not hash bytes or verify signatures. */
export function verifySceneBundleIntegrity(input: SceneBundleIntegrityInput | SceneDynamicBundleRecord): SceneBundleIntegrityResult {
  const manifest = input.manifest
  const explicit = isIntegrityInput(input) ? input : {}
  const algorithm = explicit.algorithm
    || manifest?.runtimePackage?.integrity?.algorithm
    || 'sha256'
  if (algorithm !== 'sha256') {
    return {
      valid: false,
      algorithm,
      reason: `Unsupported Scene bundle integrity algorithm "${algorithm}".`,
    }
  }

  const expectedHash = explicit.expectedHash
    || manifest?.runtimePackage?.integrity?.hash
    || explicit.merkleRoot
  const actualHash = manifest?.merkleRoot || input.hash || explicit.merkleRoot
  if (!expectedHash) {
    return {
      valid: false,
      algorithm,
      actualHash,
      reason: 'Scene bundle integrity metadata is missing an expected hash.',
    }
  }
  if (!actualHash) {
    return {
      valid: false,
      algorithm,
      expectedHash,
      reason: 'Scene bundle integrity metadata is missing an actual bundle hash.',
    }
  }
  if (expectedHash !== actualHash) {
    return {
      valid: false,
      algorithm,
      expectedHash,
      actualHash,
      reason: 'Scene bundle integrity hash mismatch.',
    }
  }
  return {
    valid: true,
    algorithm,
    expectedHash,
    actualHash,
  }
}

function unsupportedRuntimeModuleLoader(kind: string) {
  return async (): Promise<never> => {
    throw new Error(`Scene static-only runtime does not support dynamic runtime ${kind} modules.`)
  }
}

function hasDynamicRuntimeEntrypoints(runtimePackage: SceneRuntimePackageManifest): boolean {
  return Boolean(
    runtimePackage.scripts?.length
    || runtimePackage.scenes?.length
    || runtimePackage.plugins?.length
    || runtimePackage.uiSurfaces?.length
    || runtimePackage.storeMigrations?.length,
  )
}

function isIntegrityInput(input: SceneBundleIntegrityInput | SceneDynamicBundleRecord): input is SceneBundleIntegrityInput {
  return 'expectedHash' in input || 'merkleRoot' in input || 'algorithm' in input
}
