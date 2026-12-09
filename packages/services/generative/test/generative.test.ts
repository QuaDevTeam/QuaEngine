import type { AcpStreamTransport, JsonRpcMessage } from '../src'
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { createMemoryAssetsAdapter } from '@quajs/assets-memory'
import { QuaEngine } from '@quajs/engine'
import { buildHostSdkArtifact, buildRuntimePackageBuffer, generateP384KeyPair, verifyQpkBuffer } from '@quajs/quack'
import { describe, expect, it } from 'vitest'
import {
  createAcpGenerativeOrchestrator,
  createLocalDeviceP384Signer,
  createRemoteAttestationSigner,
  createScopedWorkspaceFsGatekeeper,
  extractGenerativeContext,
  QuaGenerativeMcpServer,
  validateUiSurfaceForWgpu,
  verifyDraftInMemory,
} from '../src'

/**
 * In-memory ACP JSON-RPC 2.0 loopback agent for deterministic E2E testing.
 */
function createLoopbackAcpAgent(
  onPrompt: (input: {
    sessionId: string
    promptText: string
    callClient: (method: string, params?: unknown) => Promise<unknown>
    notifyUpdate: (update: Record<string, unknown>) => void
  }) => Promise<void>,
): AcpStreamTransport {
  const clientToAgent = new PassThrough()
  const agentToClient = new PassThrough()
  let buf = ''
  let nextReverseId = 1000
  const reversePending = new Map<number | string, { resolve: (v: unknown) => void, reject: (e: Error) => void }>()

  const sendToClient = (msg: JsonRpcMessage) => {
    agentToClient.write(`${JSON.stringify(msg)}\n`)
  }

  const callClient = (method: string, params?: unknown) => {
    const id = nextReverseId++
    return new Promise<unknown>((resolve, reject) => {
      reversePending.set(id, { resolve, reject })
      sendToClient({ jsonrpc: '2.0', id, method, params })
    })
  }

  clientToAgent.setEncoding('utf8')
  clientToAgent.on('data', (chunk: string) => {
    buf += chunk
    let idx = buf.indexOf('\n')
    while (idx !== -1) {
      const line = buf.slice(0, idx).trim()
      buf = buf.slice(idx + 1)
      if (line) {
        const msg = JSON.parse(line) as any
        if ('id' in msg && !('method' in msg)) {
          const entry = reversePending.get(msg.id)
          if (entry) {
            reversePending.delete(msg.id)
            if (msg.error)
              entry.reject(new Error(msg.error.message))
            else entry.resolve(msg.result)
          }
        }
        else if (msg.method === 'initialize') {
          sendToClient({
            jsonrpc: '2.0',
            id: msg.id,
            result: { protocolVersion: 1, agentInfo: { name: 'loopback-acp', version: '1.0.0' } },
          })
        }
        else if (msg.method === 'session/new') {
          sendToClient({
            jsonrpc: '2.0',
            id: msg.id,
            result: { sessionId: 'acp-sess-1' },
          })
        }
        else if (msg.method === 'session/prompt') {
          const sessionId = String(msg.params?.sessionId || 'acp-sess-1')
          const promptText = (msg.params?.prompt || []).map((b: any) => b.text || '').join('\n')
          void onPrompt({
            sessionId,
            promptText,
            callClient,
            notifyUpdate(update) {
              sendToClient({
                jsonrpc: '2.0',
                method: 'session/update',
                params: { sessionId, update },
              })
            },
          }).then(
            () => sendToClient({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } }),
            error => sendToClient({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: error instanceof Error ? error.message : String(error) } }),
          )
        }
      }
      idx = buf.indexOf('\n')
    }
  })

  return {
    input: agentToClient,
    output: clientToAgent,
    close() {
      clientToAgent.end()
      agentToClient.end()
    },
  }
}

describe('@quajs/generative ACP + MCP pipeline', () => {
  it('enforces player-safe zero-source-disclosure context extraction and scoped fs/* gatekeeper', async () => {
    const engine = new QuaEngine({
      isolated: true,
      assets: { adapter: createMemoryAssetsAdapter() },
      appVersion: '1.2.0',
      contracts: {
        engineContractVersion: '1.0.0',
        hostContractVersion: '1.0.0',
      },
    })
    await engine.init()
    engine.defineScope('core/public-world', { initialState: { day: 3 }, externalAccess: 'read' })
    engine.defineScope('core/secret-plot', { initialState: { culprit: 'Alice' }, externalAccess: 'private' })

    const hostSdk = await buildHostSdkArtifact({
      gameId: 'mystery-harbor',
      gameVersion: '1.2.0',
      declarations: { 'game.d.ts': 'export interface WorldInfo { day: number }' },
      assetCatalog: [{ assetId: 'images/dock.png', type: 'images', tags: ['dock'] }],
      scopes: [{ scopeId: 'core/public-world', schemaVersion: 1, externalAccess: 'read' }],
    })

    const safeCtx = await extractGenerativeContext(engine, {
      disclosurePolicy: 'player-safe',
      hostSdk,
      visitedStoryNodeIds: ['node.intro'],
      contributors: [{
        id: 'tone',
        contributeContext: (_eng, policy) => ({ policy, genre: 'cozy-mystery' }),
      }],
    })

    expect(safeCtx.disclosurePolicy).toBe('player-safe')
    expect(safeCtx.activeScopes.map(s => s.descriptor.id)).toEqual(['core/public-world'])
    expect(safeCtx.activeScopes.some(s => s.descriptor.id === 'core/secret-plot')).toBe(false)
    expect(safeCtx.playerProgressFrontier.visitedStoryNodeIds).toContain('node.intro')
    expect(safeCtx.projectContext.tone).toEqual({ policy: 'player-safe', genre: 'cozy-mystery' })

    // Verify fs/* gatekeeper blocks traversal, absolute escape, and symlink escape
    const workDir = await mkdtemp(join(tmpdir(), 'qua-fs-guard-'))
    const outsideDir = await mkdtemp(join(tmpdir(), 'qua-fs-outside-'))
    try {
      await writeFile(join(outsideDir, 'secret.ts'), 'export const SECRET = 42', 'utf8')
      await symlink(join(outsideDir, 'secret.ts'), join(workDir, 'escape-link.ts'))
      const guard = createScopedWorkspaceFsGatekeeper(workDir)
      await guard.writeTextFile('ui/ok.tsx', 'export const ok = true')
      expect(await guard.readTextFile('ui/ok.tsx')).toBe('export const ok = true')
      await expect(guard.readTextFile('../secret.ts')).rejects.toThrow(/blocked path escape/)
      await expect(guard.readTextFile(join(outsideDir, 'secret.ts'))).rejects.toThrow(/blocked path escape/)
      await expect(guard.readTextFile('escape-link.ts')).rejects.toThrow(/blocked symlink escape/)
    }
    finally {
      await rm(workDir, { recursive: true, force: true })
      await rm(outsideDir, { recursive: true, force: true })
    }
  })

  it('generates incremental package B on top of package A via ACP repair loop, Dry-Run, and P-384 signing', async () => {
    const keys = generateP384KeyPair()
    const hostSdk = await buildHostSdkArtifact({
      gameId: 'harbor-life',
      gameVersion: '1.0.0',
      declarations: { 'harbor.d.ts': 'export interface HarborMeta { season: string }' },
      uiSlots: [{ slotName: 'pkg-a.toolbar' }],
    })

    // Build upstream Package A first
    const pkgA = await buildRuntimePackageBuffer({
      packageId: 'gen.pkg-a',
      version: '1.0.0',
      contentMode: 'additive',
      contract: {
        contractVersion: '1.0.0',
        exports: {
          scopes: [{ scopeId: 'gen.pkg-a/economy', schemaVersion: 1, access: 'read' }],
          apis: [{ apiName: 'addCoins', version: '1.0.0', signature: '(delta: number) => number' }],
          uiSlots: [{ slotName: 'pkg-a.toolbar' }],
        },
      },
      plugins: [{ id: 'pkg-a-plugin', kind: 'engine', assetName: 'plugins/economy.ts' }],
      uiSurfaces: [{ id: 'economy-hud', assetName: 'ui/economy-hud.tsx', openOnActivate: false }],
      files: {
        'plugins/economy.ts': `
          import { BaseEnginePlugin } from '@quajs/engine'
          export interface EconomyState { coins: number }
          export default class EconomyPlugin extends BaseEnginePlugin {
            readonly name = 'pkg-a-plugin'
            async init(ctx: any) {
              ctx.engine.defineScope('gen.pkg-a/economy', { initialState: { coins: 100 }, externalAccess: 'read' })
              ctx.engine.registerPackageApi('gen.pkg-a', 'addCoins', (delta: number) => {
                const cur = ctx.engine.getScopeState('gen.pkg-a/economy') || { coins: 0 }
                const next = Number(cur.coins || 0) + Number(delta || 0)
                ctx.engine.setScopeState('gen.pkg-a/economy', { coins: next })
                return next
              })
            }
          }
        `,
        'ui/economy-hud.tsx': `
          import { Panel, Text } from '@quajs/quaui'
          import { defineUiSurface, UiSlot } from '@quajs/plugin-ui-surface'
          export default defineUiSurface({
            id: 'economy-hud',
            watchScopes: ['gen.pkg-a/economy'],
            render(ctx) {
              const eco = ctx.engine.getScopeState('gen.pkg-a/economy') || { coins: 0 }
              return (
                <Panel id="eco-panel">
                  <Text id="coins">Coins: {eco.coins}</Text>
                  <UiSlot name="pkg-a.toolbar" />
                </Panel>
              )
            },
          })
        `,
      },
    })

    let attempt = 0
    const seenUpdates: unknown[] = []
    const orchestrator = createAcpGenerativeOrchestrator({
      disclosurePolicy: 'player-safe',
      hostSdk,
      signer: createLocalDeviceP384Signer({
        keyId: 'local-device-p384',
        privateKey: keys.privateKeyPem,
      }),
      maxRepairIterations: 3,
      onSessionUpdate: note => seenUpdates.push(note.update),
      createAcpTransport: () => createLoopbackAcpAgent(async ({ callClient, notifyUpdate }) => {
        attempt += 1
        notifyUpdate({ kind: 'progress', attempt })
        // Verify agent can read upstream A's contract.d.ts from scoped `.qua/upstream/`
        const upstreamDts = await callClient('fs/read_text_file', { path: '.qua/upstream/gen.pkg-a/contract.d.ts' }) as { content: string }
        expect(upstreamDts.content).toContain('EconomyState')

        // Attempt 1 intentionally writes invalid colon UI surface id to exercise repair loop
        if (attempt === 1) {
          await callClient('fs/write_text_file', {
            path: 'draft-manifest.json',
            content: JSON.stringify({
              dependencies: ['gen.pkg-a'],
              uiSurfaces: [{ id: 'bad:colon-button', assetName: 'ui/bonus-btn.tsx', slotTarget: 'pkg-a.toolbar' }],
            }),
          })
          await callClient('fs/write_text_file', {
            path: 'ui/bonus-btn.tsx',
            content: `
              import { Button } from '@quajs/quaui'
              import { defineUiSurface } from '@quajs/plugin-ui-surface'
              export default defineUiSurface({
                id: 'bad:colon-button',
                slotTarget: 'pkg-a.toolbar',
                render: () => <Button id="bonus-btn">Bonus</Button>,
              })
            `,
          })
          return
        }

        // Attempt 2 fixes the surface ID and adds real interactive TSX callback calling A's API
        await callClient('fs/write_text_file', {
          path: 'draft-manifest.json',
          content: JSON.stringify({
            dependencies: ['gen.pkg-a'],
            uiSurfaces: [{ id: 'bonus-button', assetName: 'ui/bonus-btn.tsx', slotTarget: 'pkg-a.toolbar' }],
            contract: {
              contractVersion: '1.0.0',
              consumes: [{ packageId: 'gen.pkg-a', contractVersionRange: '^1.0.0', apis: ['addCoins'], uiSlots: ['pkg-a.toolbar'] }],
            },
          }),
        })
        await callClient('fs/write_text_file', {
          path: 'ui/bonus-btn.tsx',
          content: `
            import { Button } from '@quajs/quaui'
            import { defineUiSurface } from '@quajs/plugin-ui-surface'
            export default defineUiSurface({
              id: 'bonus-button',
              slotTarget: 'pkg-a.toolbar',
              render(ctx) {
                return (
                  <Button
                    id="bonus-btn"
                    onClick={async () => {
                      await ctx.engine.callPackageApi('gen.pkg-a', 'addCoins', 25)
                    }}
                  >
                    +25 Coins
                  </Button>
                )
              },
            })
          `,
        })
      }),
    })

    const result = await orchestrator.generatePackage({
      packageId: 'gen.pkg-b',
      version: '1.0.0',
      goal: 'Add a +25 Coins bonus button inside pkg-a.toolbar',
      dependencies: ['gen.pkg-a'],
      upstreamQpkBuffers: [{
        packageId: 'gen.pkg-a',
        buffer: pkgA.buffer,
        typesDts: pkgA.contractDts,
      }],
    })

    expect(result.ok, JSON.stringify(result.diagnostics, null, 2)).toBe(true)
    expect(result.iterations).toBe(2)
    expect(seenUpdates).toHaveLength(2)
    expect(result.verification?.surfacesTested).toEqual(['bonus-button'])
    expect(result.verification?.callbacksProbed).toBeGreaterThanOrEqual(1)
    expect(result.verification?.saveLoadVerified).toBe(true)
    expect(result.verification?.rollbackVerified).toBe(true)
    expect(result.buffer).toBeDefined()

    // Verify final QPK carries valid ECDSA P-384 signature
    const sigCheck = await verifyQpkBuffer(result.buffer!, {
      expectedKeyId: 'local-device-p384',
      publicKey: keys.publicKeyPem,
      requireSignature: true,
    })
    expect(sigCheck).toEqual({ valid: true, errors: [] })
  })

  it('migrates a dependent package graph in order while preserving player scopes and existing media', async () => {
    const keys = generateP384KeyPair()

    const pkgAv1 = await buildRuntimePackageBuffer({
      packageId: 'gen.craft-core',
      version: '1.0.0',
      compatibility: { minGameVersion: '1.0.0', maxGameVersion: '1.99.99' },
      plugins: [{ id: 'craft-plugin', kind: 'engine', assetName: 'plugins/craft.ts' }],
      files: {
        'images/crest.png': Uint8Array.of(0, 127, 255),
        'images/badge.svg': '<svg/>',
        'plugins/craft.ts': `
          import { BaseEnginePlugin } from '@quajs/engine'
          export interface CraftStateV1 { level: number; recipes: string[] }
          export default class CraftPlugin extends BaseEnginePlugin {
            readonly name = 'craft-plugin'
            async init(ctx: any) {
              ctx.engine.defineScope('gen.craft-core/progress', {
                initialState: { level: 1, recipes: ['tea'] },
                externalAccess: 'read',
              })
            }
          }
        `,
      },
    })

    const pkgBv1 = await buildRuntimePackageBuffer({
      packageId: 'gen.craft-ui',
      version: '1.0.0',
      dependencies: ['gen.craft-core'],
      compatibility: { minGameVersion: '1.0.0', maxGameVersion: '1.99.99' },
      uiSurfaces: [{ id: 'craft-panel', assetName: 'ui/craft-panel.tsx' }],
      files: {
        'ui/craft-panel.tsx': `
          import { Panel, Text } from '@quajs/quaui'
          import { defineUiSurface } from '@quajs/plugin-ui-surface'
          export default defineUiSurface({
            id: 'craft-panel',
            render(ctx) {
              const p = ctx.engine.getScopeState('gen.craft-core/progress') || { level: 1 }
              return <Panel id="craft"><Text>Level {p.level}</Text></Panel>
            },
          })
        `,
      },
    })

    const targetHostSdk = await buildHostSdkArtifact({
      gameId: 'harbor-life',
      gameVersion: '2.0.0',
      declarations: { 'v2.d.ts': 'export interface GameV2 { engineV2: true }' },
    })

    const migrationLog: string[] = []
    const orchestrator = createAcpGenerativeOrchestrator({
      hostSdk: targetHostSdk,
      signer: createLocalDeviceP384Signer({ keyId: 'migrate-p384', privateKey: keys.privateKeyPem }),
      createAcpTransport: () => createLoopbackAcpAgent(async ({ promptText, callClient }) => {
        if (promptText.includes('gen.craft-core')) {
          migrationLog.push('gen.craft-core')
          const ctxRes = await callClient('fs/read_text_file', { path: '.qua/context.json' }) as { content: string }
          const parsedCtx = JSON.parse(ctxRes.content)
          expect(parsedCtx.projectContext.migrationSource.previousVersion).toBe('1.0.0')
          expect(parsedCtx.projectContext.migrationSource.sourceSnapshot.files['plugins/craft.ts']).toContain('CraftStateV1')
          expect(parsedCtx.projectContext.migrationSource.mediaPaths).toContain('images/crest.png')
          await callClient('fs/write_text_file', { path: 'badge.svg', content: '<svg id="updated"/>' })

          await callClient('fs/write_text_file', {
            path: 'draft-manifest.json',
            content: JSON.stringify({
              plugins: [{ id: 'craft-plugin', kind: 'engine', assetName: 'plugins/craft.ts' }],
            }),
          })
          await callClient('fs/write_text_file', {
            path: 'plugins/craft.ts',
            content: `
              import { BaseEnginePlugin } from '@quajs/engine'
              export interface CraftStateV2 { level: number; recipes: string[]; mastery: number }
              export default class CraftPlugin extends BaseEnginePlugin {
                readonly name = 'craft-plugin'
                async init(ctx: any) {
                  ctx.engine.defineScope('gen.craft-core/progress', {
                    initialState: { level: 1, recipes: ['tea'], mastery: 0 },
                    externalAccess: 'read',
                  })
                }
              }
            `,
          })
        }
        else if (promptText.includes('gen.craft-ui')) {
          migrationLog.push('gen.craft-ui')
          // Downstream B MUST receive newly migrated A@2.0.0's updated contract.d.ts!
          const aV2Dts = await callClient('fs/read_text_file', { path: '.qua/upstream/gen.craft-core/contract.d.ts' }) as { content: string }
          expect(aV2Dts.content).toContain('CraftStateV2')

          await callClient('fs/write_text_file', {
            path: 'draft-manifest.json',
            content: JSON.stringify({
              dependencies: ['gen.craft-core'],
              uiSurfaces: [{ id: 'craft-panel', assetName: 'ui/craft-panel.tsx' }],
            }),
          })
          await callClient('fs/write_text_file', {
            path: 'ui/craft-panel.tsx',
            content: `
              import { Panel, Text } from '@quajs/quaui'
              import { defineUiSurface } from '@quajs/plugin-ui-surface'
              export default defineUiSurface({
                id: 'craft-panel',
                render(ctx) {
                  const p = ctx.engine.getScopeState('gen.craft-core/progress') || { level: 1, mastery: 0 }
                  return <Panel id="craft"><Text>Level {p.level} (V2)</Text></Panel>
                },
              })
            `,
          })
        }
      }),
    })

    // Pass B before A deliberately to verify topological DAG ordering!
    const graphResult = await orchestrator.migratePackageGraph([
      {
        packageId: 'gen.craft-ui',
        previousQpkBuffer: pkgBv1.buffer,
        targetVersion: '2.0.0',
      },
      {
        packageId: 'gen.craft-core',
        previousQpkBuffer: pkgAv1.buffer,
        targetVersion: '2.0.0',
        seedScopes: {
          'gen.craft-core/progress': { level: 9, recipes: ['tea', 'elixir'] },
        },
        verifyScopes(scopes) {
          const progress = scopes['gen.craft-core/progress'] as any
          if (!progress || progress.level !== 9) {
            return [`Expected migrated level 9, received ${JSON.stringify(progress)}`]
          }
          return []
        },
      },
    ], {
      targetHostSdk,
      oldGameVersion: '1.0.0',
      breakingChangesSummary: 'Migrating from Game v1 to Game v2.',
    })

    expect(graphResult.ok, JSON.stringify(Object.fromEntries(Object.entries(graphResult.results).map(([k, v]) => [k, v.diagnostics])), null, 2)).toBe(true)
    expect(graphResult.order).toEqual(['gen.craft-core', 'gen.craft-ui'])
    expect(migrationLog).toEqual(['gen.craft-core', 'gen.craft-ui'])
    expect(graphResult.results['gen.craft-core'].verification?.upgradeVerified).toBe(true)
    const migrated = await import('@quajs/quack').then(m => m.readQpkBuffer(graphResult.results['gen.craft-core'].buffer!))
    expect(migrated.assets.get('assets/images/crest.png')).toEqual(Buffer.from([0, 127, 255]))
    expect(migrated.assets.get('assets/images/badge.svg')?.toString()).toBe('<svg id="updated"/>')
    expect(graphResult.results['gen.craft-core'].runtimePackage?.migrationLineage?.migratedFromVersion).toBe('1.0.0')
    expect(graphResult.results['gen.craft-ui'].runtimePackage?.migrationLineage?.migratedFromVersion).toBe('1.0.0')
  })

  it('serves standard MCP JSON-RPC tools over streams and validates remote attestation signer', async () => {
    const keys = generateP384KeyPair()
    const localSigner = createLocalDeviceP384Signer({ keyId: 'remote-attest', privateKey: keys.privateKeyPem })
    const remoteSigner = createRemoteAttestationSigner({
      keyId: 'remote-attest',
      attestAndSign: async ({ manifest }) => await localSigner.signManifest(manifest),
    })

    const server = new QuaGenerativeMcpServer({
      getContext: () => ({
        schemaVersion: 1,
        extractedAt: new Date().toISOString(),
        disclosurePolicy: 'player-safe',
        playerProgressFrontier: { visitedStoryNodeIds: ['intro'], locale: 'en' },
        activeScopes: [],
        mountedPackages: [],
        disabledTargets: [],
        faultedPackages: [],
        projectContext: {},
      }),
      assetGenerator: {
        generateAsset: async req => ({
          assetPath: req.assetPath,
          data: '{"generated":true}',
          mimeType: 'application/json',
        }),
      },
      signer: remoteSigner,
    })

    const initResp = await server.handleRequest({ jsonrpc: '2.0', id: 1, method: 'initialize' })
    expect((initResp?.result as any)?.serverInfo?.name).toBe('@quajs/generative-mcp')

    const listResp = await server.handleRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
    expect(((listResp?.result as any)?.tools || []).map((t: any) => t.name)).toEqual([
      'qua_inspect_context',
      'qua_validate_draft',
      'qua_generate_asset',
      'qua_finalize_package',
    ])

    const assetResp = await server.handleRequest({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'qua_generate_asset',
        arguments: { kind: 'data', assetPath: 'data/loot.json', prompt: 'harbor loot table' },
      },
    })
    expect((assetResp?.result as any)?.structuredContent?.assetPath).toBe('data/loot.json')

    const finalizeResp = await server.handleRequest({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'qua_finalize_package',
        arguments: {
          draft: {
            packageId: 'gen.mcp-demo',
            version: '1.0.0',
            uiSurfaces: [{ id: 'badge', assetName: 'ui/badge.tsx' }],
            files: {
              'ui/badge.tsx': `
                import { Panel, Text } from '@quajs/quaui'
                import { defineUiSurface } from '@quajs/plugin-ui-surface'
                export default defineUiSurface({
                  id: 'badge',
                  render: () => <Panel id="badge"><Text>MCP OK</Text></Panel>,
                })
              `,
            },
          },
        },
      },
    })
    expect((finalizeResp?.result as any)?.structuredContent?.ok).toBe(true)
    expect((finalizeResp?.result as any)?.structuredContent?.signed).toBe(true)
    const finalized = server.getLastFinalizedPackage()
    expect(finalized?.buffer).toBeDefined()
    expect(await verifyQpkBuffer(finalized!.buffer, {
      expectedKeyId: 'remote-attest',
      publicKey: keys.publicKeyPem,
      requireSignature: true,
    })).toEqual({ valid: true, errors: [] })

    // Direct verifyDraftInMemory catches TypeScript syntax errors cleanly
    const broken = await verifyDraftInMemory({
      packageId: 'gen.broken',
      version: '1.0.0',
      files: {
        'ui/bad.tsx': 'export const broken: number = "not a number"',
      },
    })
    expect(broken.ok).toBe(false)
    expect(broken.diagnostics.some(d => d.stage === 'static-ts')).toBe(true)

    // Stage 2 QSS diagnostics catch invalid QSS even though analyzeQssSource does not throw
    const badQss = await verifyDraftInMemory({
      packageId: 'gen.bad-qss',
      version: '1.0.0',
      files: {
        'styles/broken.qss': '#hud { width: 100px',
      },
    })
    expect(badQss.ok).toBe(false)
    expect(badQss.diagnostics.some(d => d.stage === 'static-qss' && d.severity === 'error')).toBe(true)
  })

  it('checks duplicate native node identifiers, dispatch actions and node bounds before signing', () => {
    const root = { id: 'hud', kind: 'Box' as const, bounds: { x: 0, y: 0, width: 120, height: 80 } }
    const child = { ...root, bounds: { ...root.bounds, width: -1 }, intent: { event: 'ui' as const, action: 'choice:accept' } }
    const diagnostics = validateUiSurfaceForWgpu({ root: { ...root, children: [child] } }, 'runtime/game/hud')
    expect(diagnostics.map(issue => issue.code)).toEqual(['duplicate-node-id', 'invalid-node-bounds'])
  })

  it('runs Dry-Run alongside an active singleton QuaEngine and preserves binary assets generated via MCP', async () => {
    const liveSingleton = new QuaEngine({
      assets: { adapter: createMemoryAssetsAdapter() },
      appVersion: '1.0.0',
    })
    await liveSingleton.init()
    const pngBytes = Uint8Array.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0xFF])

    try {
      const orchestrator = createAcpGenerativeOrchestrator({
        assetGenerator: {
          generateAsset: async req => ({
            assetPath: req.assetPath,
            data: pngBytes,
            mimeType: 'image/png',
          }),
        },
        createAcpTransport: () => createLoopbackAcpAgent(async ({ callClient }) => {
          await callClient('mcp/call_tool', {
            name: 'qua_generate_asset',
            arguments: { kind: 'image', assetPath: 'images/crest.png', prompt: 'harbor crest' },
          })
          await callClient('fs/write_text_file', {
            path: 'draft-manifest.json',
            content: JSON.stringify({
              uiSurfaces: [{ id: 'crest-badge', assetName: 'ui/crest.tsx' }],
            }),
          })
          await callClient('fs/write_text_file', {
            path: 'ui/crest.tsx',
            content: `
              import { Panel, Text } from '@quajs/quaui'
              import { defineUiSurface } from '@quajs/plugin-ui-surface'
              export default defineUiSurface({
                id: 'crest-badge',
                render() {
                  if (['process', 'require', 'fetch'].some(name => name in globalThis))
                    throw new Error('Unexpected ambient host capability in the draft VM')
                  return <Panel id="crest"><Text>Binary OK</Text></Panel>
                },
              })
            `,
          })
        }),
      })

      const res = await orchestrator.generatePackage({
        packageId: 'gen.binary-ok',
        version: '1.0.0',
        goal: 'Generate a badge with a binary PNG asset while singleton QuaEngine is active',
      })
      expect(res.ok, JSON.stringify(res.diagnostics, null, 2)).toBe(true)
      expect(res.buffer).toBeDefined()
      const decoded = await import('@quajs/quack').then(m => m.readQpkBuffer(res.buffer!))
      const storedPng = decoded.assets.get('assets/images/crest.png')
      expect(storedPng).toBeDefined()
      expect(Uint8Array.from(storedPng!)).toEqual(pngBytes)
    }
    finally {
      await liveSingleton.destroy()
      QuaEngine.resetInstance()
    }
  })
})
