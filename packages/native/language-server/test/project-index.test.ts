import { describe, expect, it } from 'vitest'
import {
  buildNativeUiProjectIndex,
  createNativeUiProjectRenameEdits,
  findNativeUiProjectDefinitions,
  findNativeUiProjectReferences,
  getNativeUiProjectDocumentLinks,
  updateNativeUiProjectIndex,
} from '../src'
import { rangeOf } from './language-server-test-utils'

const menuUri = 'file:///project/menu.qss'
const themeUri = 'file:///project/theme.qss'
const menu = 'Panel.dialog#main-panel > Button.primary { color: red; }'
const theme = '#main-panel .primary:hover { color: blue; }'
const styles = [{ uri: menuUri, source: menu }, { uri: themeUri, source: theme }]

describe('@quajs/native-language-server project index', () => {
  it('counts distinct QSS selectors across files and leaves component sources to their language services', () => {
    const index = buildNativeUiProjectIndex([...styles, { uri: 'file:///project/menu.tsx', source: '<Panel class="dialog" />' }, { uri: 'file:///project/menu.rs', source: 'fn main() {}' }, { uri: 'file:///project/old.qui', source: 'Panel.dialog {}' }])
    expect(index.summary).toEqual({
      assetReferences: 0,
      classes: 2,
      components: 2,
      ids: 1,
      diagnostics: 0,
      documentBytes: Buffer.byteLength(menu + theme),
      documentCount: 2,
      qssDeclarations: 2,
      qssDocumentCount: 2,
      qssRules: 2,
      skippedDocumentCount: 3,
      componentImports: 0,
      quiDocumentCount: 0,
      styleImports: 0,
      tokenImports: 0,
    })
    expect(index.skippedDocuments).toEqual(['file:///project/menu.rs', 'file:///project/menu.tsx', 'file:///project/old.qui'])
  })

  it('indexes selector tokens without treating attribute values, pseudo arguments or comments as references', () => {
    const source = 'Panel.dialog[role=".phantom"]::part(header) /* #ghost Button */ > Text.primary { color: red; }'
    const document = buildNativeUiProjectIndex([{ uri: menuUri, source }]).documents[0]
    expect(document.components).toEqual(['Panel', 'Text'])
    expect(document.classes).toEqual(['dialog', 'primary'])
    expect(document.ids).toEqual([])
  })

  it('retains exact multiline and UTF-16 source ranges for chained class selectors', () => {
    const source = '/* 🌿 */ Panel.dialog.primary,\r\nButton.cta { color: red; }'
    const index = buildNativeUiProjectIndex([{ uri: menuUri, source }])
    expect(index.documents[0].classReferences).toEqual(['dialog', 'primary', 'cta'].map(name => ({
      name,
      range: rangeOf(source, name),
      source: 'qss-selector',
    })))
  })

  it('finds ID and class references by kind across stylesheet boundaries', () => {
    const index = buildNativeUiProjectIndex(styles)
    const references = findNativeUiProjectReferences(index, { kind: 'id', name: 'main-panel' })
    expect(references.map(({ uri, range }) => ({ uri, range }))).toEqual(styles.map(({ uri, source }) => ({ uri, range: rangeOf(source, 'main-panel') })))
    expect(findNativeUiProjectReferences(index, { kind: 'class', name: 'main-panel' })).toEqual([])
    expect(findNativeUiProjectReferences(index, { kind: 'class', uri: themeUri }).map(ref => ref.name)).toEqual(['primary'])
  })

  it('renames only matching selector ranges and validates the replacement identifier', () => {
    const index = buildNativeUiProjectIndex(styles)
    for (const [kind, name, newName] of [['class', 'primary', 'secondary'], ['id', 'main-panel', 'settings-panel']] as const) {
      expect(createNativeUiProjectRenameEdits(index, { kind, name, newName })).toEqual(styles.map(file => ({
        newText: newName,
        range: rangeOf(file.source, name),
        uri: file.uri,
      })))
      expect(createNativeUiProjectRenameEdits(index, { kind, name, newName: 'two words' })).toEqual([])
    }
  })

  it('returns stylesheet locations for selector queries without a component declaration', () => {
    const index = buildNativeUiProjectIndex(styles)
    const definitions = findNativeUiProjectDefinitions(index, { kind: 'class', name: 'primary' })
    expect(definitions.map(({ uri, range }) => ({ uri, range }))).toEqual(styles.map(file => ({
      range: rangeOf(file.source, 'primary'),
      uri: file.uri,
    })))
  })

  it('updates one virtual stylesheet while preserving its identity and removing deleted references', () => {
    const virtual = 'untitled:menu'
    const original = buildNativeUiProjectIndex([{ uri: virtual, source: menu, version: 1 }, styles[1]], { language: { languageId: 'qua-style' } })
    const next = updateNativeUiProjectIndex(original, [{ uri: virtual, source: 'Row.fresh { opacity: 1; }', version: 2 }])
    expect(next.documents.find(doc => doc.uri === themeUri)).toBe(original.documents.find(doc => doc.uri === themeUri))
    expect(next.documents.find(doc => doc.uri === virtual)).toMatchObject({ classes: ['fresh'], components: ['Row'], version: 2 })
    expect(findNativeUiProjectReferences(original, { name: 'dialog' })).toHaveLength(1)
    expect(findNativeUiProjectReferences(next, { name: 'dialog' })).toEqual([])
    const removed = updateNativeUiProjectIndex(next, [{ uri: virtual, deleted: true }])
    expect(removed.summary.documentCount).toBe(1)
    expect(findNativeUiProjectReferences(removed, { name: 'fresh' })).toEqual([])
  })

  it('updates package-relative asset links as their target enters and leaves the index', () => {
    const asset = 'file:///project/ui/frame.png'
    const source = 'Panel { background-image: asset("ui/frame.png"); }'
    const index = buildNativeUiProjectIndex([{ uri: menuUri, source }])
    expect(getNativeUiProjectDocumentLinks(index, menuUri)).toEqual([expect.objectContaining({
      candidateUri: asset,
      pathRange: rangeOf(source, 'ui/frame.png'),
      resolved: false,
    })])
    const mounted = updateNativeUiProjectIndex(index, [{ uri: asset, source: '' }])
    expect(getNativeUiProjectDocumentLinks(mounted, menuUri)[0]).toMatchObject({ resolved: true, targetUri: asset })
    expect(getNativeUiProjectDocumentLinks(updateNativeUiProjectIndex(mounted, [{ uri: asset, deleted: true }]))[0].resolved).toBe(false)
  })
})
