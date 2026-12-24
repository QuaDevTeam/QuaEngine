import type { AcpGenerativeOrchestratorOptions, AcpPermissionRequest } from '../src'
import { access, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildHostSdkArtifact, buildRuntimePackageBuffer, readQpkBuffer } from '@quajs/quack'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAcpGenerativeOrchestrator, createScopedWorkspaceFsGatekeeper } from '../src'
import { createLoopbackAcpAgent } from './loopback-agent'

type AgentTurn = Parameters<typeof createLoopbackAcpAgent>[0]
type CallClient = Parameters<AgentTurn>[0]['callClient']

const BADGE = `
  import { Panel, Text } from '@quajs/quaui'
  import { defineUiSurface } from '@quajs/plugin-ui-surface'
  export default defineUiSurface({
    id: 'badge',
    render: () => <Panel id="badge"><Text>Ready</Text></Panel>,
  })
`
const DRAFT = { uiSurfaces: [{ id: 'badge', assetName: 'ui/badge.tsx' }] }
const REQUEST = { packageId: 'gen.badge', version: '1.0.0', goal: 'Show a badge.' }

const exists = (path: string) => access(path).then(() => true, () => false)

async function writeDraft(callClient: CallClient, manifest: Record<string, unknown> = DRAFT) {
  await callClient('fs/write_text_file', { path: 'draft-manifest.json', content: JSON.stringify(manifest) })
  await callClient('fs/write_text_file', { path: 'ui/badge.tsx', content: BADGE })
}

/** Runs one generation and records where the agent worked. */
async function generate(
  turn: AgentTurn,
  options: Partial<AcpGenerativeOrchestratorOptions> = {},
  agentOptions: Parameters<typeof createLoopbackAcpAgent>[1] = {},
  request: Partial<Parameters<ReturnType<typeof createAcpGenerativeOrchestrator>['generatePackage']>[0]> = {},
) {
  let workspace = ''
  const result = await createAcpGenerativeOrchestrator({
    ...options,
    createAcpTransport: ({ workspaceRoot }) => {
      workspace = workspaceRoot
      return createLoopbackAcpAgent(turn, agentOptions)
    },
  }).generatePackage({ ...REQUEST, ...request })
  return { result, workspace }
}

/** Runs `action` with timers that pass at once. */
async function skipWaiting<T>(action: () => Promise<T>): Promise<T> {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const state = { pending: true }
  const outcome = action().finally(() => {
    state.pending = false
  })
  outcome.catch(() => {})
  while (state.pending) {
    await vi.advanceTimersByTimeAsync(1000)
    await new Promise(resolve => setImmediate(resolve))
  }
  return await outcome
}

afterEach(() => {
  vi.useRealTimers()
})

describe('agent sessions', () => {
  it('lets a turn run longer than two minutes', async () => {
    const { result } = await skipWaiting(() => generate(async () => {
      await new Promise(resolve => setTimeout(resolve, 10 * 60_000))
      return 'refusal'
    }))
    expect(result.diagnostics.map(item => item.code)).toEqual(['agent-stopped'])
  })

  it('cancels a turn at the time limit and reports it', async () => {
    let wasCancelled = false
    const { result, workspace } = await generate(async ({ cancelled }) => {
      await cancelled
      wasCancelled = true
      return 'cancelled'
    }, { turnTimeoutMs: 30 })

    expect(wasCancelled).toBe(true)
    expect(result).toMatchObject({ ok: false, iterations: 1, sessionId: 'acp-sess-1' })
    expect(result.diagnostics).toEqual([expect.objectContaining({ stage: 'agent', severity: 'error', code: 'agent-timeout' })])
    expect(result.workspaceRoot).toBeUndefined()
    expect(await exists(workspace)).toBe(false)
  })

  it('uses the draft of an agent that finishes while it is being cancelled', async () => {
    const { result } = await generate(async ({ callClient, cancelled }) => {
      await writeDraft(callClient)
      await cancelled
    }, { turnTimeoutMs: 100 })
    expect(result.ok, JSON.stringify(result.diagnostics)).toBe(true)
  })

  it('keeps the workspace while the agent may still be writing to it', async () => {
    const { result, workspace } = await skipWaiting(() => generate(
      () => new Promise(() => {}),
      { turnTimeoutMs: 1000 },
      { close: () => {} },
    ))
    try {
      expect(result.ok).toBe(false)
      expect(result.diagnostics.map(item => [item.code, item.severity])).toEqual([['agent-timeout', 'error'], ['workspace-kept', 'warning']])
      expect(result.workspaceRoot).toBe(workspace)
      expect(await exists(workspace)).toBe(true)
    }
    finally {
      await rm(workspace, { recursive: true, force: true })
    }
  })

  it('deletes the workspace of an agent that ignored the cancellation but has exited', async () => {
    const { result, workspace } = await skipWaiting(() => generate(() => new Promise(() => {}), { turnTimeoutMs: 1000 }))
    expect(result.diagnostics.map(item => item.code)).toEqual(['agent-timeout'])
    expect(await exists(workspace)).toBe(false)
  })

  it('reports an agent that exits, refuses the session or stops early', async () => {
    const exited = await generate(async ({ exit }) => {
      exit()
      await new Promise(() => {})
    })
    expect(exited.result).toMatchObject({ ok: false, diagnostics: [{ stage: 'agent', code: 'agent-failed' }] })
    expect(await exists(exited.workspace)).toBe(false)

    const refused = await generate(async () => {}, {}, { sessionError: 'Authentication required' })
    expect(refused.result).toMatchObject({ ok: false, iterations: 0, diagnostics: [{ code: 'agent-failed', message: expect.stringContaining('Authentication required') }] })

    const stopped = await generate(async () => 'max_tokens')
    expect(stopped.result).toMatchObject({ ok: false, diagnostics: [{ code: 'agent-stopped', message: expect.stringContaining('max_tokens') }] })
  })

  it('returns the finished result when closing the agent fails', async () => {
    const { result } = await generate(async ({ callClient }) => await writeDraft(callClient), {}, {
      close: () => Promise.reject(new Error('kill EPERM')),
    })
    expect(result.ok, JSON.stringify(result.diagnostics)).toBe(true)
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: 'agent-close-failed', severity: 'warning', message: 'kill EPERM' }))
  })

  it('refuses writes once the session has ended', async () => {
    const root = await mkdtemp(join(tmpdir(), 'qua-gen-close-'))
    try {
      const gatekeeper = createScopedWorkspaceFsGatekeeper(root)
      const running = gatekeeper.writeTextFile('first.txt', 'one')
      await gatekeeper.close()
      expect(await gatekeeper.readTextFile('first.txt')).toBe('one')
      await running
      await expect(gatekeeper.writeTextFile('second.txt', 'two')).rejects.toThrow(/session has ended/)
      expect(await gatekeeper.readBinaryFile('second.txt')).toBeUndefined()
    }
    finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('keeps a package finalized before the agent ran out of tokens, with the assets it generated', async () => {
    const png = Uint8Array.of(0x89, 0x50, 0x4E, 0x47, 0, 0xFF)
    const { result } = await generate(async ({ callClient }) => {
      await callClient('mcp/call_tool', { name: 'qua_generate_asset', arguments: { kind: 'image', assetPath: 'images/crest.png', prompt: 'crest' } })
      const finalized = await callClient('mcp/call_tool', {
        name: 'qua_finalize_package',
        arguments: { draft: { packageId: 'gen.badge', version: '1.0.0', ...DRAFT, files: { 'ui/badge.tsx': BADGE } } },
      })
      expect(finalized, JSON.stringify(finalized)).toMatchObject({ ok: true })
      return 'max_tokens'
    }, { assetGenerator: { generateAsset: async request => ({ assetPath: request.assetPath, data: png }) } })

    expect(result.ok, JSON.stringify(result.diagnostics)).toBe(true)
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: 'agent-stopped', severity: 'warning' }))
    expect((await readQpkBuffer(Buffer.from(result.buffer!))).assets.get('assets/images/crest.png')).toEqual(Buffer.from(png))
  })

  it('takes the identity and load order of a package from the host, not from the agent', async () => {
    const { result } = await generate(async ({ callClient }) => {
      await writeDraft(callClient, { ...DRAFT, bundleName: 'main', bundleVersion: 99, buildNumber: 'agent', sequence: 7, priority: 9999, embedSourceSnapshot: false })
    }, {}, {}, { priority: 5 })
    expect(result.ok, JSON.stringify(result.diagnostics)).toBe(true)
    expect(result.manifest?.name).toBe('gen.badge')
    expect(result.manifest?.bundleVersion).not.toBe(99)
    expect(result.manifest?.buildNumber).not.toBe('agent')
    expect(result.runtimePackage?.priority).toBe(5)
    expect(result.runtimePackage?.sourceSnapshotAssetName).toBeTruthy()
  })

  it('answers permission requests, declining them unless the host decides otherwise', async () => {
    const answers: unknown[] = []
    const requests: AcpPermissionRequest[] = []
    const ask = (options: unknown[]): AgentTurn => async ({ callClient }) => {
      answers.push(await callClient('session/request_permission', { sessionId: 'acp-sess-1', toolCall: { title: 'Run a command' }, options }))
      return 'refusal'
    }
    const options = [
      { optionId: 'yes', name: 'Allow', kind: 'allow_once' },
      { optionId: 'no', name: 'Reject', kind: 'reject_once' },
    ]
    await generate(ask(options))
    await generate(ask([options[0]]))
    await generate(ask(options), {
      onPermissionRequest: (request) => {
        requests.push(request)
        return 'yes'
      },
    })
    await generate(ask(options), { onPermissionRequest: () => 'unknown' })

    expect(answers).toEqual([
      { outcome: { outcome: 'selected', optionId: 'no' } },
      { outcome: { outcome: 'cancelled' } },
      { outcome: { outcome: 'selected', optionId: 'yes' } },
      { outcome: { outcome: 'selected', optionId: 'no' } },
    ])
    expect(requests).toEqual([{ sessionId: 'acp-sess-1', toolCall: { title: 'Run a command' }, options }])
  })

  it('migrates every asset that is not code and keeps how the package behaves', async () => {
    const previous = await buildRuntimePackageBuffer({
      packageId: 'gen.badge',
      version: '1.0.0',
      priority: 3,
      files: {
        'ui/badge.tsx': BADGE,
        'ui/badge.qss': '.badge { color: red; }',
        'data/loot.json': '{"gold":3}',
        'data/table.csv': 'id,gold\n1,3\n',
        'data/map.bin': Uint8Array.of(0, 255, 128),
        'images/crest.png': Uint8Array.of(1, 2, 3),
      },
      ...DRAFT,
    })
    let retained: string[] = []
    const result = await createAcpGenerativeOrchestrator({
      createAcpTransport: () => createLoopbackAcpAgent(async ({ callClient }) => {
        const context = await callClient('fs/read_text_file', { path: '.qua/context.json' }) as { content: string }
        retained = JSON.parse(context.content).projectContext.migrationSource.retainedAssetPaths
        await writeDraft(callClient)
        await callClient('fs/write_text_file', { path: 'data/loot.json', content: '{"gold":4}' })
      }),
    }).migrateRuntimePackage({
      packageId: 'gen.badge',
      previousQpkBuffer: previous.buffer,
      targetVersion: '2.0.0',
      targetHostSdk: await buildHostSdkArtifact({ gameId: 'harbor-life', gameVersion: '2.0.0', declarations: {} }),
    })

    expect(result.ok, JSON.stringify(result.diagnostics)).toBe(true)
    expect([...retained].sort()).toEqual(['data/loot.json', 'data/map.bin', 'data/table.csv', 'images/crest.png'])
    const { assets } = await readQpkBuffer(Buffer.from(result.buffer!))
    expect(assets.get('assets/data/map.bin')).toEqual(Buffer.from([0, 255, 128]))
    expect(assets.get('assets/data/table.csv')?.toString()).toBe('id,gold\n1,3\n')
    expect(assets.get('assets/data/loot.json')?.toString()).toBe('{"gold":4}')
    expect(assets.get('assets/images/crest.png')).toEqual(Buffer.from([1, 2, 3]))
    expect([...assets.keys()].filter(name => name.includes('.qss'))).toEqual([])
    expect(result.runtimePackage).toMatchObject({ priority: 3 })
    expect(result.runtimePackage?.contentMode ?? 'unrestricted').toBe(previous.runtimePackage.contentMode ?? 'unrestricted')
    expect(result.runtimePackage?.activationMode ?? 'eager').toBe(previous.runtimePackage.activationMode ?? 'eager')
  })
})
