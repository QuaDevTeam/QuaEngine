import type { BundleManifest, RuntimePackageManifest } from '@quajs/assets'
import type { Readable, Writable } from 'node:stream'
import type { JsonRpcRequest, JsonRpcResponse, ScopedWorkspaceFsGatekeeper } from './acp-client'
import type {
  DryRunVerificationResult,
  GenerativeContextSnapshot,
  PackageSigner,
  ProjectAssetGenerator,
  RuntimePackageDraft,
  VerifyDraftOptions,
} from './types'
import { QPKBundler } from '@quajs/quack'
import { canonicalAssetPath, mergeDraftAssets } from './draft-assets'
import { verifyDraftInMemory } from './verifier'

export interface QuaGenerativeMcpServerOptions {
  getContext: () => Promise<GenerativeContextSnapshot> | GenerativeContextSnapshot
  verifyOptions?: VerifyDraftOptions | (() => VerifyDraftOptions)
  assetGenerator?: ProjectAssetGenerator
  signer?: PackageSigner
  fsGatekeeper?: ScopedWorkspaceFsGatekeeper
  prepareDraft?: (draft: RuntimePackageDraft) => RuntimePackageDraft
  expectedPackageId?: string
  onFinalizedPackage?: (result: FinalizedMcpPackageResult) => void
}

export interface FinalizedMcpPackageResult {
  buffer: Buffer
  manifest: BundleManifest
  runtimePackage: RuntimePackageManifest
  verification: DryRunVerificationResult
}

export interface McpToolDefinition {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

export const QUA_MCP_TOOL_DEFINITIONS: readonly McpToolDefinition[] = [
  {
    name: 'qua_inspect_context',
    description: 'Inspect the current QuaEngine generative context (filtered by disclosurePolicy: public Host SDK .d.ts, unlocked player frontier, active scopes, mounted packages & contracts, disabled targets, and faults).',
    inputSchema: {
      type: 'object',
      properties: {
        section: {
          type: 'string',
          enum: ['all', 'hostSdk', 'mountedPackages', 'activeScopes', 'playerProgressFrontier', 'disabledTargets', 'faultedPackages'],
        },
      },
    },
  },
  {
    name: 'qua_validate_draft',
    description: 'Validate a generative runtime QPK draft in memory: static TS typecheck against Host SDK + upstream .d.ts, QSS analysis, Quack additive/native gatekeeper, headless QuaEngine Dry-Run of every UI surface, script step and scene, wgpu surface check, Save/Load, and Rollback.',
    inputSchema: {
      type: 'object',
      required: ['draft'],
      properties: {
        draft: { type: 'object' },
      },
    },
  },
  {
    name: 'qua_generate_asset',
    description: 'Generate a media/data asset through the host project asset generator. The asset is added to the package you validate or finalize next, so do not repeat it in "files". A draft file with the same path replaces it.',
    inputSchema: {
      type: 'object',
      required: ['kind', 'assetPath', 'prompt'],
      properties: {
        kind: { type: 'string', enum: ['image', 'audio', 'character', 'font', 'data'] },
        assetPath: { type: 'string' },
        prompt: { type: 'string' },
        style: { type: 'string' },
        metadata: { type: 'object' },
      },
    },
  },
  {
    name: 'qua_finalize_package',
    description: 'Validate, sign (via configured local P-384 or remote attestation signer), and emit the final verified runtime QPK package.',
    inputSchema: {
      type: 'object',
      required: ['draft'],
      properties: {
        draft: { type: 'object' },
      },
    },
  },
] as const

/**
 * Standard QuaEngine MCP Server (JSON-RPC 2.0) exposing `qua_inspect_context`,
 * `qua_validate_draft`, `qua_generate_asset`, and `qua_finalize_package`.
 * Usable both over stdio ndjson streams and via in-process `handleRequest(...)`.
 */
export class QuaGenerativeMcpServer {
  private readonly options: QuaGenerativeMcpServerOptions
  private lastFinalized?: FinalizedMcpPackageResult
  /** Assets the agent generated. They belong to the package of the first draft that follows. */
  private readonly generatedAssets = new Map<string, { data: string | Uint8Array, packageId?: string }>()

  constructor(options: QuaGenerativeMcpServerOptions) {
    this.options = options
  }

  getLastFinalizedPackage(): FinalizedMcpPackageResult | undefined {
    return this.lastFinalized
  }

  attachStreams(input: Readable, output: Writable): () => void {
    let buffer = ''
    input.setEncoding('utf8')
    const onData = (chunk: string) => {
      buffer += chunk
      let idx = buffer.indexOf('\n')
      while (idx !== -1) {
        const line = buffer.slice(0, idx).trim()
        buffer = buffer.slice(idx + 1)
        if (line.length > 0) {
          void (async () => {
            try {
              const req = JSON.parse(line) as JsonRpcRequest
              const resp = await this.handleRequest(req)
              if (resp) {
                output.write(`${JSON.stringify(resp)}\n`)
              }
            }
            catch (error) {
              output.write(`${JSON.stringify({
                jsonrpc: '2.0',
                id: null,
                error: { code: -32700, message: error instanceof Error ? error.message : String(error) },
              })}\n`)
            }
          })()
        }
        idx = buffer.indexOf('\n')
      }
    }
    input.on('data', onData)
    return () => {
      input.off('data', onData)
    }
  }

  async handleRequest(request: JsonRpcRequest): Promise<JsonRpcResponse | undefined> {
    // A message without an id is a notification, which must not be answered.
    if (request.id === undefined) {
      return undefined
    }
    try {
      if (request.method === 'initialize') {
        return {
          jsonrpc: '2.0',
          id: request.id,
          result: {
            protocolVersion: '2025-03-26',
            capabilities: {
              tools: {},
            },
            serverInfo: {
              name: '@quajs/generative-mcp',
              version: '0.1.0',
            },
          },
        }
      }

      if (request.method === 'ping') {
        return { jsonrpc: '2.0', id: request.id, result: {} }
      }

      if (request.method === 'tools/list') {
        return {
          jsonrpc: '2.0',
          id: request.id,
          result: {
            tools: QUA_MCP_TOOL_DEFINITIONS,
          },
        }
      }

      if (request.method === 'tools/call') {
        const params = (request.params || {}) as { name?: string, arguments?: Record<string, unknown> }
        const toolName = String(params.name || '')
        const args = params.arguments || {}
        const result = await this.callTool(toolName, args)
        return {
          jsonrpc: '2.0',
          id: request.id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify(result),
              },
            ],
            structuredContent: result,
          },
        }
      }

      return {
        jsonrpc: '2.0',
        id: request.id,
        error: {
          code: -32601,
          message: `Unknown MCP method "${request.method}".`,
        },
      }
    }
    catch (error) {
      return {
        jsonrpc: '2.0',
        id: request.id,
        error: {
          code: -32000,
          message: error instanceof Error ? error.message : String(error),
        },
      }
    }
  }

  private async verifyDraft(draft: RuntimePackageDraft): Promise<DryRunVerificationResult> {
    const context = await this.options.getContext()
    const verifyOpts = typeof this.options.verifyOptions === 'function'
      ? this.options.verifyOptions()
      : (this.options.verifyOptions || {})
    const completeDraft = mergeDraftAssets(draft, await this.collectGeneratedAssets(this.options.expectedPackageId ?? draft.packageId))
    return await verifyDraftInMemory(this.options.prepareDraft?.(completeDraft) ?? completeDraft, {
      ...verifyOpts,
      context,
      hostSdk: verifyOpts.hostSdk ?? context.hostSdk,
    })
  }

  private async collectGeneratedAssets(packageId: string): Promise<Map<string, string | Uint8Array>> {
    const assets = new Map<string, string | Uint8Array>()
    for (const [path, asset] of this.generatedAssets) {
      asset.packageId ??= packageId
      if (asset.packageId !== packageId)
        continue
      // The agent may have changed or deleted the file since.
      const data = this.options.fsGatekeeper ? await this.options.fsGatekeeper.readBinaryFile(path) : asset.data
      if (data !== undefined)
        assets.set(path, data)
    }
    return assets
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    switch (name) {
      case 'qua_inspect_context': {
        const context = await this.options.getContext()
        const section = typeof args.section === 'string' ? args.section : 'all'
        if (section === 'all') {
          return { context }
        }
        return { section, data: (context as unknown as Record<string, unknown>)[section] }
      }

      case 'qua_validate_draft': {
        const draft = args.draft as RuntimePackageDraft
        if (!draft || typeof draft !== 'object') {
          throw new Error('qua_validate_draft requires a "draft" object.')
        }
        const verification = await this.verifyDraft(draft)
        return {
          ok: verification.ok,
          diagnostics: verification.diagnostics,
          surfacesTested: verification.surfacesTested,
          scriptsTested: verification.scriptsTested,
          scenesTested: verification.scenesTested,
          callbacksProbed: verification.callbacksProbed,
          saveLoadVerified: verification.saveLoadVerified,
          rollbackVerified: verification.rollbackVerified,
          upgradeVerified: verification.upgradeVerified,
        }
      }

      case 'qua_generate_asset': {
        if (!this.options.assetGenerator) {
          throw new Error('No ProjectAssetGenerator is configured on the QuaEngine MCP server.')
        }
        const assetPath = String(args.assetPath || '')
        canonicalAssetPath(assetPath) // Rejects paths a package cannot contain, before anything is generated.
        const generated = await this.options.assetGenerator.generateAsset({
          kind: args.kind as any,
          assetPath,
          prompt: String(args.prompt || ''),
          style: typeof args.style === 'string' ? args.style : undefined,
          metadata: (args.metadata && typeof args.metadata === 'object') ? args.metadata as Record<string, unknown> : undefined,
        })
        canonicalAssetPath(generated.assetPath)
        if (this.options.fsGatekeeper) {
          if (typeof generated.data === 'string') {
            await this.options.fsGatekeeper.writeTextFile(generated.assetPath, generated.data)
          }
          else {
            await this.options.fsGatekeeper.writeBinaryFile(generated.assetPath, generated.data)
          }
        }
        this.generatedAssets.set(generated.assetPath, { data: generated.data })
        return {
          assetPath: generated.assetPath,
          mimeType: generated.mimeType,
          size: typeof generated.data === 'string' ? Buffer.byteLength(generated.data, 'utf8') : generated.data.byteLength,
          metadata: generated.metadata,
        }
      }

      case 'qua_finalize_package': {
        const draft = args.draft as RuntimePackageDraft
        if (!draft || typeof draft !== 'object') {
          throw new Error('qua_finalize_package requires a "draft" object.')
        }
        if (this.options.expectedPackageId && draft.packageId !== this.options.expectedPackageId) {
          return {
            ok: false,
            diagnostics: [{
              stage: 'static-guard',
              severity: 'error',
              code: 'package-id-mismatch',
              message: `Expected packageId "${this.options.expectedPackageId}", but received "${draft.packageId}".`,
            }],
          }
        }
        const verification = await this.verifyDraft(draft)
        if (!verification.ok || !verification.built) {
          return {
            ok: false,
            diagnostics: verification.diagnostics,
          }
        }
        let manifest = verification.built.manifest
        let runtimePackage = verification.built.runtimePackage
        let buffer = verification.built.buffer

        if (this.options.signer) {
          const signature = await this.options.signer.signManifest(manifest as any)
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

        const finalized: FinalizedMcpPackageResult = {
          buffer,
          manifest: manifest as unknown as BundleManifest,
          runtimePackage: runtimePackage as unknown as RuntimePackageManifest,
          verification,
        }
        this.lastFinalized = finalized
        this.options.onFinalizedPackage?.(finalized)

        return {
          ok: true,
          packageId: runtimePackage.id,
          version: runtimePackage.version,
          merkleRoot: manifest.merkleRoot,
          signed: Boolean(runtimePackage.signature?.value),
          keyId: runtimePackage.signature?.keyId,
          byteLength: buffer.byteLength,
          diagnostics: verification.diagnostics,
        }
      }

      default:
        throw new Error(`Unknown QuaEngine MCP tool "${name}".`)
    }
  }
}
