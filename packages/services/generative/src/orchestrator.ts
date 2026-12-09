import type {
  BundleManifest,
  RuntimePackageManifest,
  RuntimePackageMigrationLineage,
  VersionCompatibility,
} from '@quajs/assets'
import type { QuaEngineInterface } from '@quajs/engine'
import type { HostSdkArtifact } from '@quajs/quack'
import type { AcpStreamTransport } from './acp-client'
import type {
  DisclosurePolicy,
  DraftDiagnostic,
  DryRunMigrationTestInput,
  DryRunVerificationResult,
  GenerativeContextSnapshot,
  PackageSigner,
  ProjectAssetGenerator,
  ProjectContextContributor,
  ProjectValidationHook,
  RuntimePackageDraft,
} from './types'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { QPKBundler, readQpkBuffer, resolveRuntimeAssetPath } from '@quajs/quack'
import { AcpJsonRpcClient, createScopedWorkspaceFsGatekeeper } from './acp-client'
import { extractGenerativeContext } from './context-extractor'
import { QuaGenerativeMcpServer } from './mcp-server'
import { verifyDraftInMemory } from './verifier'

export interface AcpGenerativeOrchestratorOptions {
  /** Factory that opens an ACP JSON-RPC ndjson transport (e.g. spawning an ACP agent CLI or loopback stream). */
  createAcpTransport: (input: {
    workspaceRoot: string
    mcpServer: QuaGenerativeMcpServer
  }) => Promise<AcpStreamTransport> | AcpStreamTransport
  disclosurePolicy?: DisclosurePolicy
  hostSdk?: HostSdkArtifact
  contributors?: readonly ProjectContextContributor[]
  validationHooks?: readonly ProjectValidationHook[]
  assetGenerator?: ProjectAssetGenerator
  signer?: PackageSigner
  maxRepairIterations?: number
  keepWorkspaceDir?: boolean
  onSessionUpdate?: (update: { sessionId: string, update: Record<string, unknown> }) => void
}

export interface GeneratePackageRequest {
  engine?: QuaEngineInterface
  context?: GenerativeContextSnapshot
  packageId: string
  version: string
  bundleVersion?: number
  goal: string
  contentMode?: RuntimePackageDraft['contentMode']
  activationMode?: RuntimePackageDraft['activationMode']
  dependencies?: string[]
  compatibility?: VersionCompatibility
  upstreamQpkBuffers?: ReadonlyArray<{
    packageId: string
    buffer: Uint8Array
    typesDts?: string
  }>
  baseAssetPaths?: readonly string[] | ReadonlySet<string>
  migrationTest?: DryRunMigrationTestInput
  migrationLineage?: RuntimePackageMigrationLineage
  /** Extra prompt instructions or migration diff notes passed to the ACP agent. */
  extraPrompt?: string
}

export interface GeneratePackageResult {
  ok: boolean
  sessionId?: string
  iterations: number
  diagnostics: DraftDiagnostic[]
  buffer?: Buffer
  manifest?: BundleManifest
  runtimePackage?: RuntimePackageManifest
  contractDts?: string
  verification?: DryRunVerificationResult
}

export interface MigrateRuntimePackageInput {
  engine?: QuaEngineInterface
  packageId: string
  previousQpkBuffer: Uint8Array
  targetVersion: string
  targetHostSdk: HostSdkArtifact
  oldGameVersion?: string
  targetCompatibility?: VersionCompatibility
  upstreamQpkBuffers?: ReadonlyArray<{
    packageId: string
    buffer: Uint8Array
    typesDts?: string
  }>
  seedScopes?: Record<string, Record<string, unknown>>
  verifyScopes?: (scopes: Record<string, unknown>) => string[] | Promise<string[]>
  breakingChangesSummary?: string
}

export interface MigratePackageGraphNode {
  packageId: string
  previousQpkBuffer: Uint8Array
  targetVersion: string
  dependencies?: string[]
  seedScopes?: Record<string, Record<string, unknown>>
  verifyScopes?: (scopes: Record<string, unknown>) => string[] | Promise<string[]>
}

export interface MigratePackageGraphResult {
  ok: boolean
  order: string[]
  results: Record<string, GeneratePackageResult>
  failedPackageId?: string
}

export interface AcpGenerativeOrchestrator {
  generatePackage: (request: GeneratePackageRequest) => Promise<GeneratePackageResult>
  migrateRuntimePackage: (input: MigrateRuntimePackageInput) => Promise<GeneratePackageResult>
  migratePackageGraph: (
    nodes: readonly MigratePackageGraphNode[],
    options: {
      engine?: QuaEngineInterface
      targetHostSdk: HostSdkArtifact
      oldGameVersion?: string
      targetCompatibility?: VersionCompatibility
      breakingChangesSummary?: string
    },
  ) => Promise<MigratePackageGraphResult>
}

const DRAFT_MANIFEST_FILE = 'draft-manifest.json'

/**
 * Standardized ACP + MCP Orchestrator for generative runtime QPK creation and base-game upgrade migration.
 *
 * - Never implements a proprietary LLM harness: delegates all reasoning/coding to any standard ACP agent.
 * - Strictly isolates the ACP agent inside a scoped ephemeral workspace containing ONLY `context.json`,
 *   `host-sdk.json` (zero source code), upstream `.d.ts` contracts, and the draft package files.
 * - Enforces structured multi-stage Dry-Run verification + repair loop before P-384 signing.
 */
export function createAcpGenerativeOrchestrator(
  options: AcpGenerativeOrchestratorOptions,
): AcpGenerativeOrchestrator {
  const disclosurePolicy: DisclosurePolicy = options.disclosurePolicy ?? 'player-safe'
  const maxRepairIterations = Math.max(1, options.maxRepairIterations ?? 3)

  const generatePackage = async (request: GeneratePackageRequest, previousMedia = new Map<string, Uint8Array>()): Promise<GeneratePackageResult> => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'qua-gen-'))
    let acpClient: AcpJsonRpcClient | undefined
    try {
      const fsGatekeeper = createScopedWorkspaceFsGatekeeper(workspaceRoot)

      let context: GenerativeContextSnapshot
      if (request.context) {
        context = request.context
      }
      else if (request.engine) {
        context = await extractGenerativeContext(request.engine, {
          disclosurePolicy,
          hostSdk: options.hostSdk,
          contributors: options.contributors,
        })
      }
      else {
        context = {
          schemaVersion: 1,
          extractedAt: new Date().toISOString(),
          disclosurePolicy,
          gameVersion: options.hostSdk?.gameVersion,
          engineContractVersion: options.hostSdk?.engineContractVersion,
          hostContractVersion: options.hostSdk?.hostContractVersion,
          hostSdk: options.hostSdk,
          playerProgressFrontier: { visitedStoryNodeIds: [], locale: 'default' },
          activeScopes: [],
          mountedPackages: [],
          disabledTargets: [],
          faultedPackages: [],
          projectContext: {},
        }
      }

      // Populate scoped ephemeral workspace with ONLY permitted context (never host game source).
      await fsGatekeeper.writeTextFile('.qua/context.json', JSON.stringify(context, null, 2))
      if (context.hostSdk) {
        await fsGatekeeper.writeTextFile('.qua/host-sdk.json', JSON.stringify(context.hostSdk, null, 2))
        for (const [declPath, dtsContent] of Object.entries(context.hostSdk.declarations || {})) {
          await fsGatekeeper.writeTextFile(`.qua/sdk/${declPath.replace(/^\/+/, '')}`, dtsContent)
        }
      }
      for (const pkg of context.mountedPackages) {
        if (pkg.typesDts) {
          await fsGatekeeper.writeTextFile(`.qua/upstream/${pkg.packageId}/contract.d.ts`, pkg.typesDts)
        }
      }
      for (const upstream of request.upstreamQpkBuffers || []) {
        if (upstream.typesDts) {
          await fsGatekeeper.writeTextFile(`.qua/upstream/${upstream.packageId}/contract.d.ts`, upstream.typesDts)
        }
      }

      const verifyOptions = {
        hostSdk: context.hostSdk ?? options.hostSdk,
        context,
        upstreamQpkBuffers: request.upstreamQpkBuffers,
        baseAssetPaths: request.baseAssetPaths,
        validationHooks: options.validationHooks,
        migrationTest: request.migrationTest,
      }

      const prepareDraft = (draft: RuntimePackageDraft): RuntimePackageDraft => {
        if (previousMedia.size === 0)
          return constrainDraft(draft, request)
        const files = { ...draft.files }
        const replacements = new Set(Object.keys(files).map((path) => {
          const { type, name } = resolveRuntimeAssetPath(path)
          return `${type}/${name}`
        }))
        for (const [path, bytes] of previousMedia) {
          if (!replacements.has(path))
            files[path] = bytes
        }
        return constrainDraft({ ...draft, files }, request)
      }
      const mcpServer = new QuaGenerativeMcpServer({
        getContext: () => context,
        verifyOptions,
        assetGenerator: options.assetGenerator,
        signer: options.signer,
        fsGatekeeper,
        expectedPackageId: request.packageId,
        prepareDraft,
      })

      const transport = await options.createAcpTransport({ workspaceRoot, mcpServer })
      acpClient = new AcpJsonRpcClient({
        transport,
        fsGatekeeper,
        onSessionUpdate: options.onSessionUpdate,
        reverseHandlers: {
          'mcp/call_tool': async (params: { name: string, arguments?: Record<string, unknown> }) => {
            return await mcpServer.callTool(String(params?.name || ''), params?.arguments || {})
          },
        },
      })

      let lastDiagnostics: DraftDiagnostic[] = []
      let lastVerification: DryRunVerificationResult | undefined

      await acpClient.initialize()
      const session = await acpClient.newSession({
        cwd: workspaceRoot,
        metadata: {
          packageId: request.packageId,
          version: request.version,
          disclosurePolicy,
        },
      })
      const sessionId = session.sessionId

      let currentPrompt = buildInitialPrompt(request, context)
      for (let iteration = 1; iteration <= maxRepairIterations; iteration++) {
        const turn = await acpClient.prompt(sessionId, [{ type: 'text', text: currentPrompt }])
        if (turn.stopReason !== 'end_turn')
          return { ok: false, sessionId, iterations: iteration, diagnostics: [{ stage: 'build', severity: 'error', code: 'agent-stopped', message: turn.stopReason }] }

        // Check if the ACP agent finalized directly via MCP `qua_finalize_package`
        const finalizedByMcp = mcpServer.getLastFinalizedPackage()
        if (
          finalizedByMcp
          && finalizedByMcp.verification.ok
          && finalizedByMcp.runtimePackage.id === request.packageId
        ) {
          return {
            ok: true,
            sessionId,
            iterations: iteration,
            diagnostics: finalizedByMcp.verification.diagnostics,
            buffer: finalizedByMcp.buffer,
            manifest: finalizedByMcp.manifest,
            runtimePackage: finalizedByMcp.runtimePackage,
            contractDts: finalizedByMcp.verification.built?.contractDts,
            verification: finalizedByMcp.verification,
          }
        }

        // Otherwise read draft files written via `fs/write_text_file` in the scoped workspace
        let draft: RuntimePackageDraft
        try {
          draft = prepareDraft(await readWorkspaceDraft(fsGatekeeper))
        }
        catch (error) {
          lastDiagnostics = [{ stage: 'build', severity: 'error', code: 'invalid-draft', message: error instanceof Error ? error.message : String(error) }]
          currentPrompt = buildRepairPrompt(request, iteration, lastDiagnostics)
          continue
        }
        const verification = await verifyDraftInMemory(draft, verifyOptions)
        lastDiagnostics = verification.diagnostics
        lastVerification = verification

        if (verification.ok && verification.built) {
          let manifest = verification.built.manifest
          let runtimePackage = verification.built.runtimePackage
          let buffer = verification.built.buffer

          if (options.signer) {
            const signature = await options.signer.signManifest(manifest as any)
            runtimePackage = {
              ...runtimePackage,
              signature,
            }
            manifest = {
              ...manifest,
              runtimePackage,
            }
            const bundler = new QPKBundler()
            buffer = await bundler.createBundleBuffer(verification.built.assets, manifest, {
              compress: manifest.compression.algorithm !== 'none',
              encrypt: false,
            })
          }

          return {
            ok: true,
            sessionId,
            iterations: iteration,
            diagnostics: verification.diagnostics,
            buffer,
            manifest: manifest as unknown as BundleManifest,
            runtimePackage: runtimePackage as unknown as RuntimePackageManifest,
            contractDts: verification.built.contractDts,
            verification,
          }
        }

        currentPrompt = buildRepairPrompt(request, iteration, verification.diagnostics)
      }

      return {
        ok: false,
        sessionId,
        iterations: maxRepairIterations,
        diagnostics: lastDiagnostics,
        verification: lastVerification,
      }
    }
    finally {
      try {
        await acpClient?.close()
      }
      finally {
        if (!options.keepWorkspaceDir)
          await rm(workspaceRoot, { recursive: true, force: true })
      }
    }
  }

  const migrateRuntimePackage = async (
    input: MigrateRuntimePackageInput,
  ): Promise<GeneratePackageResult> => {
    const decoded = await readQpkBuffer(input.previousQpkBuffer)
    const prevManifest = decoded.manifest.runtimePackage
    if (!prevManifest) {
      throw new Error(`Previous QPK for "${input.packageId}" does not contain runtimePackage metadata.`)
    }

    // Authored text is in the snapshot. Media bytes stay in their original QPK entries.
    let snapshotJson: Record<string, unknown> | undefined
    if (prevManifest.id !== input.packageId)
      throw new Error(`Migration expected "${input.packageId}", received "${prevManifest.id}".`)
    const snapshotName = prevManifest.sourceSnapshotAssetName || 'source-snapshot.json'
    const snapshotEntry = decoded.assets.get(`assets/data/${snapshotName}`) || decoded.assets.get(snapshotName)
    if (snapshotEntry) {
      snapshotJson = JSON.parse(snapshotEntry.toString('utf8')) as Record<string, unknown>
    }
    const previousMedia = new Map<string, Uint8Array>()
    for (const [entry, bytes] of decoded.assets) {
      if (/^assets\/(?:images|characters|audio|video|fonts)\//.test(entry) && !/\.(?:[cm]?js|tsx?|qs|qss)$/i.test(entry))
        previousMedia.set(entry.slice('assets/'.length), bytes)
    }

    const migrationLineage: RuntimePackageMigrationLineage = {
      migratedFromVersion: prevManifest.version,
      migratedFromGameVersion: input.oldGameVersion || prevManifest.compatibility?.minGameVersion,
      migratedAt: new Date().toISOString(),
      reason: input.breakingChangesSummary || 'auto-acp-migration',
    }

    const baseContext: GenerativeContextSnapshot = input.engine
      ? await extractGenerativeContext(input.engine, {
          disclosurePolicy,
          hostSdk: input.targetHostSdk,
          contributors: options.contributors,
        })
      : {
          schemaVersion: 1,
          extractedAt: new Date().toISOString(),
          disclosurePolicy,
          gameVersion: input.targetHostSdk.gameVersion,
          engineContractVersion: input.targetHostSdk.engineContractVersion,
          hostContractVersion: input.targetHostSdk.hostContractVersion,
          hostSdk: input.targetHostSdk,
          playerProgressFrontier: { visitedStoryNodeIds: [], locale: 'default' },
          activeScopes: [],
          mountedPackages: [],
          disabledTargets: [],
          faultedPackages: [],
          projectContext: {},
        }

    baseContext.projectContext = {
      ...baseContext.projectContext,
      migrationSource: {
        packageId: input.packageId,
        previousVersion: prevManifest.version,
        targetVersion: input.targetVersion,
        previousManifest: prevManifest,
        sourceSnapshot: snapshotJson,
        mediaPaths: [...previousMedia.keys()],
        breakingChangesSummary: input.breakingChangesSummary,
        compatibilityShims: input.targetHostSdk.compatibilityShims,
      },
    }

    return await generatePackage({
      context: baseContext,
      packageId: input.packageId,
      version: input.targetVersion,
      bundleVersion: (decoded.manifest.bundleVersion || 1) + 1,
      goal: `Migrate runtime package "${input.packageId}" from v${prevManifest.version} to v${input.targetVersion} for game v${input.targetHostSdk.gameVersion}, preserving all player scope state and contracts.`,
      contentMode: prevManifest.contentMode,
      activationMode: prevManifest.activationMode,
      dependencies: prevManifest.dependencies,
      compatibility: input.targetCompatibility || {
        minGameVersion: input.targetHostSdk.gameVersion,
        engineContractVersion: input.targetHostSdk.engineContractVersion,
        hostContractVersion: input.targetHostSdk.hostContractVersion,
      },
      upstreamQpkBuffers: input.upstreamQpkBuffers,
      migrationLineage,
      migrationTest: {
        previousQpkBuffer: input.previousQpkBuffer,
        seedScopes: input.seedScopes,
        verifyScopes: input.verifyScopes,
      },
      extraPrompt: input.breakingChangesSummary,
    }, previousMedia)
  }

  const migratePackageGraph = async (
    nodes: readonly MigratePackageGraphNode[],
    graphOptions: {
      engine?: QuaEngineInterface
      targetHostSdk: HostSdkArtifact
      oldGameVersion?: string
      targetCompatibility?: VersionCompatibility
      breakingChangesSummary?: string
    },
  ): Promise<MigratePackageGraphResult> => {
    // 1. Discover dependencies from each QPK manifest if not explicitly provided
    const nodeMap = new Map<string, MigratePackageGraphNode & { resolvedDeps: string[] }>()
    for (const node of nodes) {
      if (nodeMap.has(node.packageId))
        throw new Error(`Duplicate migration package ${node.packageId}.`)
      let deps = node.dependencies
      if (!deps) {
        const decoded = await readQpkBuffer(node.previousQpkBuffer)
        deps = [...(decoded.manifest.runtimePackage?.dependencies || [])]
      }
      nodeMap.set(node.packageId, { ...node, resolvedDeps: deps })
    }

    // 2. Topological sort (Kahn's algorithm; upstream migrated before downstream)
    const order = topologicalSortPackageNodes(nodeMap)
    const results: Record<string, GeneratePackageResult> = {}
    const migratedUpstreams = new Map<string, { packageId: string, buffer: Uint8Array, typesDts?: string }>()

    const ancestors = new Map<string, Set<string>>()
    for (const packageId of order) {
      const node = nodeMap.get(packageId)!
      const required = new Set(node.resolvedDeps.flatMap(id => [id, ...(ancestors.get(id) || [])]))
      ancestors.set(packageId, required)
      const upstreamQpkBuffers = [...migratedUpstreams.values()].filter(pkg => required.has(pkg.packageId))

      const res = await migrateRuntimePackage({
        engine: graphOptions.engine,
        packageId: node.packageId,
        previousQpkBuffer: node.previousQpkBuffer,
        targetVersion: node.targetVersion,
        targetHostSdk: graphOptions.targetHostSdk,
        oldGameVersion: graphOptions.oldGameVersion,
        targetCompatibility: graphOptions.targetCompatibility,
        breakingChangesSummary: graphOptions.breakingChangesSummary,
        upstreamQpkBuffers,
        seedScopes: node.seedScopes,
        verifyScopes: node.verifyScopes,
      })

      results[packageId] = res
      if (!res.ok || !res.buffer) {
        return {
          ok: false,
          order,
          results,
          failedPackageId: packageId,
        }
      }

      // Feed newly migrated A@2's updated contract.d.ts and QPK buffer to downstream B!
      migratedUpstreams.set(packageId, {
        packageId,
        buffer: res.buffer,
        typesDts: res.contractDts,
      })
    }

    return {
      ok: true,
      order,
      results,
    }
  }

  return {
    generatePackage,
    migrateRuntimePackage,
    migratePackageGraph,
  }
}

function topologicalSortPackageNodes(
  nodeMap: Map<string, MigratePackageGraphNode & { resolvedDeps: string[] }>,
): string[] {
  const inDegree = new Map<string, number>()
  const dependents = new Map<string, string[]>()
  for (const id of nodeMap.keys()) {
    inDegree.set(id, 0)
    dependents.set(id, [])
  }
  for (const [id, node] of nodeMap.entries()) {
    for (const dep of node.resolvedDeps) {
      if (!nodeMap.has(dep))
        continue
      inDegree.set(id, (inDegree.get(id) || 0) + 1)
      dependents.get(dep)!.push(id)
    }
  }
  const queue = Array.from(inDegree.entries())
    .filter(([, deg]) => deg === 0)
    .map(([id]) => id)
    .sort()
  const order: string[] = []
  while (queue.length > 0) {
    const current = queue.shift()!
    order.push(current)
    for (const next of dependents.get(current) || []) {
      const remaining = (inDegree.get(next) || 0) - 1
      inDegree.set(next, remaining)
      if (remaining === 0) {
        queue.push(next)
        queue.sort()
      }
    }
  }
  if (order.length !== nodeMap.size) {
    const stuck = Array.from(nodeMap.keys()).filter(id => !order.includes(id))
    throw new Error(`Cyclic runtime package dependency detected during migration: ${stuck.join(', ')}`)
  }
  return order
}

async function readWorkspaceDraft(
  fsGatekeeper: ReturnType<typeof createScopedWorkspaceFsGatekeeper>,
): Promise<RuntimePackageDraft> {
  const allFiles = await fsGatekeeper.collectAllEntries()
  const rawManifest = allFiles[DRAFT_MANIFEST_FILE]
  if (rawManifest === undefined)
    throw new Error('Missing draft-manifest.json.')
  const manifestText = typeof rawManifest === 'string' ? rawManifest : new TextDecoder().decode(rawManifest)
  const manifestMeta = JSON.parse(manifestText) as Partial<RuntimePackageDraft>

  const packageFiles: Record<string, string | Uint8Array> = {}
  for (const [filePath, content] of Object.entries(allFiles)) {
    if (filePath.startsWith('.qua/') || filePath === DRAFT_MANIFEST_FILE) {
      continue
    }
    packageFiles[filePath] = content
  }

  return { ...manifestMeta, files: { ...manifestMeta.files, ...packageFiles } } as RuntimePackageDraft
}

function constrainDraft(draft: RuntimePackageDraft, request: GeneratePackageRequest): RuntimePackageDraft {
  return {
    ...draft,
    packageId: request.packageId,
    version: request.version,
    bundleVersion: request.bundleVersion ?? draft.bundleVersion,
    contentMode: request.contentMode ?? 'additive',
    activationMode: request.activationMode ?? 'on-demand',
    dependencies: request.dependencies ?? draft.dependencies,
    compatibility: request.compatibility ?? draft.compatibility,
    migrationLineage: request.migrationLineage,
  }
}

function buildInitialPrompt(request: GeneratePackageRequest, context: GenerativeContextSnapshot): string {
  return [
    `Generate QuaEngine Runtime QPK package "${request.packageId}@${request.version}".`,
    `Goal: ${request.goal}`,
    `Disclosure Policy: ${context.disclosurePolicy}.`,
    'Workspace files available under `.qua/`: `.qua/context.json`, `.qua/host-sdk.json`, `.qua/sdk/**/*.d.ts`, `.qua/upstream/*/contract.d.ts`.',
    `Write package files into the workspace root and declare manifest entries in "${DRAFT_MANIFEST_FILE}" (scripts, scenes, plugins, uiSurfaces, storyGraphDeltas, disables, enables, contract), or call MCP tools qua_inspect_context / qua_validate_draft / qua_finalize_package.`,
    'Invariants: keep renderers stateless, emit UI surfaces via @quajs/plugin-ui-surface with slash keys (no colons), use state.engine.scopes for persistent package data, and preserve save/load/rollback.',
    ...(request.extraPrompt ? [`Additional guidance: ${request.extraPrompt}`] : []),
  ].join('\n')
}

function buildRepairPrompt(
  request: GeneratePackageRequest,
  iteration: number,
  diagnostics: readonly DraftDiagnostic[],
): string {
  const summary = diagnostics
    .map(d => `- [${d.stage}/${d.code}]${d.file ? ` (${d.file}${d.line ? `:${d.line}` : ''})` : ''}: ${d.message}`)
    .join('\n')
  return [
    `Draft verification failed on attempt ${iteration} for "${request.packageId}@${request.version}".`,
    'Fix all diagnostics below and update the workspace files:',
    summary,
  ].join('\n')
}
