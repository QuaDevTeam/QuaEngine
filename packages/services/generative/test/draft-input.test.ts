import type { GenerativeContextSnapshot, RuntimePackageDraft } from '../src'
import type { FinalizedMcpPackageResult } from '../src/mcp-server'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readQpkBuffer } from '@quajs/quack'
import { describe, expect, it } from 'vitest'
import { createScopedWorkspaceFsGatekeeper, QuaGenerativeMcpServer, verifyDraftInMemory } from '../src'

const CONTEXT = { schemaVersion: 1, disclosurePolicy: 'player-safe' } as unknown as GenerativeContextSnapshot

function badgeDraft(packageId: string, files: RuntimePackageDraft['files'] = {}): RuntimePackageDraft {
  return {
    packageId,
    version: '1.0.0',
    uiSurfaces: [{ id: 'badge', assetName: 'ui/badge.tsx' }],
    files: {
      'ui/badge.tsx': `
        import { Panel, Text } from '@quajs/quaui'
        import { defineUiSurface } from '@quajs/plugin-ui-surface'
        export default defineUiSurface({ id: 'badge', render: () => <Panel id="badge"><Text>Ready</Text></Panel> })
      `,
      ...files,
    },
  } as RuntimePackageDraft
}

function createServer(options: Partial<ConstructorParameters<typeof QuaGenerativeMcpServer>[0]> = {}) {
  const finalized: FinalizedMcpPackageResult[] = []
  const server = new QuaGenerativeMcpServer({
    getContext: () => CONTEXT,
    assetGenerator: { generateAsset: async request => ({ assetPath: request.assetPath, data: new TextEncoder().encode(request.prompt) }) },
    onFinalizedPackage: result => finalized.push(result),
    ...options,
  })
  return {
    server,
    generate: (assetPath: string, prompt: string) => server.callTool('qua_generate_asset', { kind: 'image', assetPath, prompt }),
    /** Names and contents of the images in the finalized package. */
    async finalize(draft: RuntimePackageDraft) {
      const result = await server.callTool('qua_finalize_package', { draft })
      expect(result.ok, JSON.stringify(result.diagnostics)).toBe(true)
      const { assets } = await readQpkBuffer(finalized.at(-1)!.buffer)
      return Object.fromEntries([...assets]
        .filter(([name]) => name.startsWith('assets/images/'))
        .map(([name, bytes]) => [name.slice('assets/images/'.length), bytes.toString()]))
    },
  }
}

describe('generated assets', () => {
  it('puts generated assets in the package unless the draft replaces them', { timeout: 15_000 }, async () => {
    const { generate, finalize } = createServer()
    await generate('images/crest.png', 'crest')
    await generate('images/flag.png', 'flag')
    expect(await finalize(badgeDraft('gen.badge', { 'flag.png': 'own flag' }))).toEqual({ 'crest.png': 'crest', 'flag.png': 'own flag' })
    // Finalizing a corrected draft keeps them.
    expect(await finalize(badgeDraft('gen.badge'))).toEqual({ 'crest.png': 'crest', 'flag.png': 'flag' })
  })

  it('keeps the assets of one package out of the next', { timeout: 15_000 }, async () => {
    const { generate, finalize } = createServer()
    await generate('images/crest.png', 'crest')
    await finalize(badgeDraft('gen.first'))
    await generate('images/flag.png', 'flag')
    expect(await finalize(badgeDraft('gen.second'))).toEqual({ 'flag.png': 'flag' })
  })

  it('packages the workspace file as the agent left it', async () => {
    const root = await mkdtemp(join(tmpdir(), 'qua-gen-assets-'))
    try {
      const fsGatekeeper = createScopedWorkspaceFsGatekeeper(root)
      const { generate, finalize } = createServer({ fsGatekeeper })
      await generate('images/crest.png', 'crest')
      await generate('images/flag.png', 'flag')
      await fsGatekeeper.writeTextFile('images/crest.png', 'edited crest')
      await rm(join(root, 'images/flag.png'))
      expect(await finalize(badgeDraft('gen.badge'))).toEqual({ 'crest.png': 'edited crest' })
    }
    finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('rejects a path no package can contain before generating anything', async () => {
    let generated = 0
    const { generate } = createServer({
      assetGenerator: {
        generateAsset: async (request) => {
          generated += 1
          return { assetPath: request.assetPath, data: '' }
        },
      },
    })
    await expect(generate('../crest.png', 'crest')).rejects.toThrow(/Invalid package-relative path/)
    expect(generated).toBe(0)
  })
})

describe('mcp protocol', () => {
  it('answers pings and stays silent on notifications', async () => {
    const { server } = createServer()
    expect(await server.handleRequest({ jsonrpc: '2.0', id: 'p', method: 'ping' })).toEqual({ jsonrpc: '2.0', id: 'p', result: {} })
    expect(await server.handleRequest({ jsonrpc: '2.0', method: 'notifications/cancelled' } as never)).toBeUndefined()
  })
})

describe('draft files', () => {
  it('reports content that is neither text nor bytes', async () => {
    const result = await verifyDraftInMemory(badgeDraft('gen.badge', { 'data/loot.json': { gold: 3 }, 'ui/badge.qss': 123 } as never))
    expect(result.ok).toBe(false)
    expect(result.diagnostics.map(item => [item.code, item.file])).toEqual([['invalid-draft', 'data/loot.json'], ['invalid-draft', 'ui/badge.qss']])

    const list = await verifyDraftInMemory({ ...badgeDraft('gen.badge'), files: ['ui/badge.tsx'] } as never)
    expect(list.diagnostics).toEqual([expect.objectContaining({ code: 'invalid-draft', message: expect.stringContaining('"files" must be an object') })])
  })
})

describe('callback probes', () => {
  const formDraft = (body: string) => badgeDraft('gen.form', {
    'ui/badge.tsx': `
      import { Button, Checkbox, Panel, Radio, Select, Slider, TextField } from '@quajs/quaui'
      import { defineUiSurface } from '@quajs/plugin-ui-surface'
      const need = (ok, what) => { if (!ok) throw new Error('missing ' + what) }
      export default defineUiSurface({ id: 'badge', render: () => <Panel id="form">${body}</Panel> })
    `,
  })

  it('sends callbacks the data a renderer sends', async () => {
    const result = await verifyDraftInMemory(formDraft(`
      <TextField id="name" value="Mika" maxLength={3}
        onChange={(intent) => need(intent.metadata.value.toUpperCase() === 'MIK', 'value')}
        onSubmit={(intent) => need(intent.metadata.value.trim(), 'submitted value')} />
      <Checkbox id="agree" checked={true} onChange={(intent) => need(intent.metadata.checked === false, 'checked')} />
      <Radio id="easy" name="mode" checked={false} onChange={(intent) => need(intent.metadata.checked === true, 'radio')} />
      <Button id="ok" onClick={(intent) => need(intent.surfaceKey === 'runtime/gen.form/badge', 'surfaceKey')}
        onKeyDown={(intent) => need(intent.metadata.key.length > 0, 'key')}
        onPointerDown={(intent) => need(intent.metadata.x.toFixed(0) && intent.metadata.button === 0, 'pointer')}>OK</Button>
    `), { skipStaticTypecheck: true })
    expect(result.diagnostics.filter(item => item.severity === 'error')).toEqual([])
    expect(result.callbacksProbed).toBe(7)
  })

  it('gives numeric controls numbers, and leaves read-only fields alone', async () => {
    const result = await verifyDraftInMemory(formDraft(`
      <Slider id="volume" value={20} min={0} max={95} step={10}
        onChange={(intent) => need(intent.metadata.value === 90, 'value')}
        onCommit={(intent) => need(intent.metadata.value === 90, 'resting value')} />
      <TextField id="amount" type="number" value="" onChange={(intent) => need(Number(intent.metadata.value) > 0, 'number')} />
      <TextField id="serial" readOnly value="QUA" onChange={() => { throw new Error('unreachable') }} />
    `), { skipStaticTypecheck: true })
    expect(result.diagnostics.filter(item => item.severity === 'error')).toEqual([])
    expect(result.callbacksProbed).toBe(3)
  })

  it('still reports a callback that fails, but not one a player cannot reach', async () => {
    const broken = await verifyDraftInMemory(formDraft(`
      <Button id="ok" onClick={() => { throw new Error('broken button') }}>OK</Button>
    `), { skipStaticTypecheck: true })
    expect(broken.ok).toBe(false)
    expect(broken.diagnostics.map(item => item.message).join('\n')).toContain('broken button')

    const disabled = await verifyDraftInMemory(formDraft(`
      <Button id="ok" disabled onClick={() => { throw new Error('unreachable') }}>OK</Button>
    `), { skipStaticTypecheck: true })
    expect(disabled.ok, JSON.stringify(disabled.diagnostics)).toBe(true)
    expect(disabled.callbacksProbed).toBe(0)
  })
})
