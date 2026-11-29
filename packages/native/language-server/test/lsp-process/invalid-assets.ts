import type { CodeActionLike } from '../lsp-process-harness'
import process from 'node:process'
import { describe, expect, it } from 'vitest'
import { applyTextEdits, rangeAtOffset } from '../lsp-process-harness'
import { createClient } from './setup'

describe('@quajs/native-language-server process invalid asset fixes', () => {
  it('applies a local quick fix and a full-document fix from a range-limited request', async () => {
    const uri = 'file:///project/ui/invalid-assets.qss'
    const source = [
      'Panel {',
      '  background-image: asset("../escape.png");',
      '  opacity: bad;',
      '  border-image-source: asset(',
      '    "assets/native.dll"',
      '  )',
      '}',
    ].join('\n')
    const client = createClient()
    await client.request('initialize', { capabilities: {}, processId: process.pid, rootUri: 'file:///project' })
    client.notify('initialized', {})
    client.notify('textDocument/didOpen', { textDocument: { languageId: 'qua-style', text: source, uri, version: 1 } })
    const diagnostics = await client.waitForDiagnostics(uri)
    expect(diagnostics).toHaveLength(3)
    const request = {
      context: { diagnostics: diagnostics.slice(0, 1) },
      range: rangeAtOffset(source, source.indexOf('../escape.png'), '../escape.png'.length),
      textDocument: { uri },
    }
    const quick = await client.request<CodeActionLike[]>('textDocument/codeAction', { ...request, context: { ...request.context, only: ['quickfix'] } })
    expect(quick.map(action => action.title)).toEqual(['Remove invalid native UI asset reference'])
    expect(applyTextEdits(source, quick[0].edit!.changes![uri])).toBe(source.replace('  background-image: asset("../escape.png");\n', ''))
    const all = await client.request<CodeActionLike[]>('textDocument/codeAction', { ...request, context: { diagnostics: [], only: ['source.fixAll.quaNativeAssets'] } })
    expect(all.map(action => action.kind)).toEqual(['source.fixAll.quaNativeAssets'])
    expect(applyTextEdits(source, all[0].edit!.changes![uri])).toBe('Panel {\n  opacity: bad;\n}')
  }, 30_000)
})
