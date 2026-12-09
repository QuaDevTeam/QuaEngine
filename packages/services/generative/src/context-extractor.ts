import type { QuaEngineInterface } from '@quajs/engine'
import type { HostSdkArtifact } from '@quajs/quack'
import type {
  DisclosurePolicy,
  GenerativeContextSnapshot,
  MountedPackageContextSummary,
  ProjectContextContributor,
} from './types'

export interface ExtractGenerativeContextOptions {
  disclosurePolicy?: DisclosurePolicy
  hostSdk?: HostSdkArtifact
  contributors?: readonly ProjectContextContributor[]
  /** Optional visited story node IDs override when story-graph plugin is not installed. */
  visitedStoryNodeIds?: readonly string[]
  /** Optional allowlist of packages whose contract `.d.ts` should be included (default: all mounted). */
  includePackageIds?: readonly string[]
}

/**
 * Extract structured context from a live `QuaEngine` instance for ACP generative agents.
 *
 * When `disclosurePolicy === 'player-safe'`:
 * - NEVER exposes raw base-game source files or locked/unvisited story graph nodes.
 * - Filters out `externalAccess === 'private'` scopes completely.
 * - Uses the build-time `HostSdkArtifact` (`host-sdk.json`) for public `.d.ts` contracts,
 *   public asset catalog, QSS tokens, scopes, `<UiSlot>`s, and host actions.
 */
export async function extractGenerativeContext(
  engine: QuaEngineInterface,
  options: ExtractGenerativeContextOptions = {},
): Promise<GenerativeContextSnapshot> {
  const disclosurePolicy: DisclosurePolicy = options.disclosurePolicy ?? 'player-safe'
  const compat = engine.getCompatibilityContext()
  const runtimeState = engine.getRuntimeStateSnapshot()
  const assets = engine.getAssets()

  // 1. Player progress frontier (strictly unlocked / visited nodes only in player-safe mode).
  const visitedStoryNodeIds = new Set<string>(options.visitedStoryNodeIds || [])
  const storyGraphProjection = engine.getPluginProjection<Record<string, unknown>>('storyGraph')
  if (storyGraphProjection && Array.isArray(storyGraphProjection.unlockedNodes)) {
    for (const nodeId of storyGraphProjection.unlockedNodes) {
      if (typeof nodeId === 'string') {
        visitedStoryNodeIds.add(nodeId)
      }
    }
  }
  const currentStoryPoint = engine.getStoryPoint()
  if (currentStoryPoint?.nodeId) {
    visitedStoryNodeIds.add(currentStoryPoint.nodeId)
  }

  // 2. Active scopes (filter out private scopes in player-safe mode).
  const activeScopes: GenerativeContextSnapshot['activeScopes'] = []
  for (const descriptor of engine.getScopeDescriptors()) {
    if (disclosurePolicy === 'player-safe' && descriptor.externalAccess === 'private') {
      continue
    }
    const value = engine.getScopeState(descriptor.id)
    activeScopes.push({
      descriptor: { ...descriptor },
      value: value === undefined ? undefined : structuredCloneSafe(value),
    })
  }

  // 3. Mounted runtime packages & their public contracts + `.d.ts` declarations.
  const packageFilter = options.includePackageIds ? new Set(options.includePackageIds) : undefined
  const mountedPackages: MountedPackageContextSummary[] = []
  for (const record of engine.getRuntimePackages()) {
    if (packageFilter && !packageFilter.has(record.id)) {
      continue
    }
    const manifest = engine.getRuntimePackageManifest(record.id)
    let typesDts: string | undefined
    const typesAssetName = manifest?.contract?.typesAssetName
    if (typesAssetName) {
      try {
        typesDts = await assets.getText('data', typesAssetName, {
          bundleName: record.bundleName,
          targetPackageId: record.id,
          ignoreCompatibility: true,
        })
      }
      catch {
        // Optional `.d.ts` asset may be absent on older packages.
      }
    }
    mountedPackages.push({
      packageId: record.id,
      version: record.version,
      state: record.state,
      dependencies: [...(manifest?.dependencies || [])],
      ...(manifest?.contract ? { contract: manifest.contract } : {}),
      ...(typesDts ? { typesDts } : {}),
      ...(manifest?.contentMode ? { contentMode: manifest.contentMode } : {}),
      ...(manifest?.activationMode ? { activationMode: manifest.activationMode } : {}),
    })
  }

  // 4. Project-specific context contributors (filtered by disclosurePolicy).
  const projectContext: Record<string, unknown> = {}
  for (const contributor of options.contributors || []) {
    const contributed = await contributor.contributeContext(engine, disclosurePolicy)
    if (contributed && typeof contributed === 'object') {
      projectContext[contributor.id] = structuredCloneSafe(contributed)
    }
  }

  return {
    schemaVersion: 1,
    extractedAt: new Date().toISOString(),
    disclosurePolicy,
    gameVersion: compat.appVersion || options.hostSdk?.gameVersion,
    engineContractVersion: compat.engineContractVersion || options.hostSdk?.engineContractVersion,
    hostContractVersion: compat.hostContractVersion || options.hostSdk?.hostContractVersion,
    ...(options.hostSdk ? { hostSdk: options.hostSdk } : {}),
    playerProgressFrontier: {
      currentSceneId: runtimeState.currentScene || currentStoryPoint?.sceneId,
      currentStepId: runtimeState.currentStepId || currentStoryPoint?.stepId,
      visitedStoryNodeIds: Array.from(visitedStoryNodeIds),
      locale: engine.getLocale(),
    },
    activeScopes,
    mountedPackages,
    disabledTargets: engine.getDisabledTargets().map(item => ({ ...item })),
    faultedPackages: engine.getRuntimePackageFaults().map(item => ({ ...item })),
    projectContext,
  }
}

function structuredCloneSafe<T>(value: T): T {
  try {
    return JSON.parse(JSON.stringify(value)) as T
  }
  catch {
    return value
  }
}
