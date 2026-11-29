import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { NativeLanguageServerSession } from '../src/lsp/session'

describe('@quajs/native-language-server session', () => {
  it('normalizes initialization and workspace settings for document options', () => {
    const session = new NativeLanguageServerSession()
    const filePath = resolve('project/ui/menu.qss')
    const document = nativeDocument(pathToFileURL(filePath).href, 'Panel {}')

    session.setInitializationOptions({
      settings: {
        format: {
          indentSize: 4,
        },
        lint: {
          strictComponents: true,
        },
      },
    })

    expect(session.documentOptions(document)).toEqual(expect.objectContaining({
      filePath,
      format: {
        indentSize: 4,
      },
      lint: {
        strictComponents: true,
      },
    }))

    session.setWorkspaceConfiguration({
      quaNative: {
        lint: {
          maxSelectorDepth: 2,
        },
      },
    })

    expect(session.documentOptions(document)).toEqual(expect.objectContaining({
      lint: {
        maxSelectorDepth: 2,
      },
    }))
  })

  it('combines compiler diagnostics with missing native asset diagnostics', () => {
    const session = new NativeLanguageServerSession({
      resolveDocumentLink: link => link.path === 'assets/external.png'
        ? {
            ...link,
            resolved: true,
            targetUri: link.candidateUri,
          }
        : link,
    })
    const source = [
      'Text { width: 2em; }',
      'Image { background-image: asset("assets/missing.png"); }',
      'Image { background-image: asset("assets/present.png"); }',
      'Image { background-image: asset("assets/external.png"); }',
    ].join('\n')
    const document = nativeDocument('file:///project/ui/menu.qss', source)
    const index = session.projectIndex([
      document,
      nativeDocument('file:///project/ui/assets/present.png', '', 'plaintext'),
    ])

    expect(session.diagnosticsForDocument(index, document.uri))
      .toEqual(expect.arrayContaining([
        expect.objectContaining({
          code: 'QSS_UNSUPPORTED_UNIT',
          source: 'qss',
        }),
        expect.objectContaining({
          code: 'NATIVE_UI_ASSET_MISSING',
          message: 'Native UI asset "assets/missing.png" could not be resolved.',
          source: 'native-ui',
        }),
      ]))
    expect(session.diagnosticsForDocument(index, document.uri)
      .filter(diagnostic => diagnostic.code === 'NATIVE_UI_ASSET_MISSING'))
      .toHaveLength(1)
  })

  it('finds the indexed reference under an LSP position', () => {
    const session = new NativeLanguageServerSession()
    const source = 'Panel.dialog Button.primary { color: red; }'
    const document = nativeDocument('file:///project/ui/menu.qss', source)
    const index = session.projectIndex([document])

    expect(session.findReferenceAtPosition(index, {
      position: {
        character: source.indexOf('primary') + 1,
        line: 0,
      },
      textDocument: {
        uri: document.uri,
      },
    })).toEqual(expect.objectContaining({
      kind: 'class',
      name: 'primary',
      uri: document.uri,
    }))
    expect(session.findReferenceAtPosition(index, {
      position: { line: 0, character: source.indexOf('primary') + 'primary'.length },
      textDocument: { uri: document.uri },
    })).toBeUndefined()
  })
})

function nativeDocument(uri: string, source: string, languageId = 'qua-style') {
  return {
    getText: () => source,
    languageId,
    uri,
    version: 1,
  }
}
