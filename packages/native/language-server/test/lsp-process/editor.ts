import type { CompletionItemLike, CompletionListLike, HoverLike, LocationLike, TextEditLike, WorkspaceEditLike } from '../lsp-process-harness'
import process from 'node:process'
import { describe, expect, it } from 'vitest'
import { applyTextEdits, completionItems, hoverText, positionAtOffset, rangeAtOffset } from '../lsp-process-harness'
import { createClient } from './setup'

describe('@quajs/native-language-server process editor features', () => {
  it('negotiates stylesheet features and serves QSS completion, hover and formatting over stdio', async () => {
    const uri = 'file:///project/ui/menu.qss'
    const source = 'Panel.primary{background-position:right bottom;}'
    const client = createClient()
    const initialize = await client.request<{ capabilities: Record<string, unknown> }>('initialize', {
      capabilities: {},
      processId: process.pid,
      rootUri: 'file:///project',
      initializationOptions: { quaNative: { format: { indentSize: 4 } } },
    })
    expect(initialize.capabilities).toMatchObject({
      completionProvider: { triggerCharacters: expect.arrayContaining(['.', '#', ':']) },
      codeActionProvider: { codeActionKinds: ['quickfix', 'source.fixAll.quaNativeAssets'] },
      documentLinkProvider: expect.any(Object),
      hoverProvider: true,
      documentFormattingProvider: true,
    })
    client.notify('initialized', {})
    client.notify('textDocument/didOpen', { textDocument: { languageId: 'qua-style', text: source, uri, version: 1 } })
    expect(await client.waitForDiagnostics(uri)).toEqual([])
    const position = positionAtOffset(source, source.indexOf('right') + 1)
    const params = { position, textDocument: { uri } }
    const items = await client.request<CompletionItemLike[] | CompletionListLike>('textDocument/completion', params)
    expect(completionItems(items).map(item => item.label)).toContain('right bottom')
    expect(hoverText(await client.request<HoverLike>('textDocument/hover', params))).toContain('background-position')
    const edits = await client.request<TextEditLike[]>('textDocument/formatting', { textDocument: { uri }, options: { tabSize: 4, insertSpaces: true } })
    expect(applyTextEdits(source, edits)).toBe('Panel.primary {\n    background-position: right bottom;\n}\n')

    const tsx = 'file:///project/ui/menu.tsx'
    client.notify('textDocument/didOpen', { textDocument: { languageId: 'typescriptreact', text: '<Button onClick="resume">Open</Button>', uri: tsx, version: 1 } })
    expect(await client.waitForDiagnostics(tsx)).toEqual([])
    expect(await client.request('textDocument/formatting', { textDocument: { uri: tsx }, options: { tabSize: 2, insertSpaces: true } })).toEqual([])
  }, 30_000)

  it('resolves and renames matching selectors across open QSS documents over stdio', async () => {
    const client = createClient()
    await client.request('initialize', { capabilities: {}, processId: process.pid, rootUri: 'file:///project' })
    client.notify('initialized', {})
    const files = [
      { uri: 'file:///project/menu.qss', text: 'Panel.primary { color: red; }' },
      { uri: 'file:///project/theme.qss', text: 'Button.primary:hover { color: blue; }' },
    ]
    for (const file of files) {
      client.notify('textDocument/didOpen', { textDocument: { ...file, languageId: 'qua-style', version: 1 } })
      expect(await client.waitForDiagnostics(file.uri)).toEqual([])
    }
    const params = { textDocument: { uri: files[0].uri }, position: positionAtOffset(files[0].text, files[0].text.indexOf('primary')) }
    const expected = files.map(({ text, uri }) => ({ uri, range: rangeAtOffset(text, text.indexOf('primary'), 'primary'.length) }))
    expect(await client.request<LocationLike[]>('textDocument/references', { ...params, context: { includeDeclaration: true } })).toEqual(expected)
    expect(await client.request<LocationLike[]>('textDocument/definition', params)).toEqual(expected)
    const rename = await client.request<WorkspaceEditLike>('textDocument/rename', { ...params, newName: 'accent' })
    for (const { text, uri } of files)
      expect(applyTextEdits(text, rename.changes?.[uri] ?? [])).toBe(text.replace('.primary', '.accent'))
  }, 30_000)
})
