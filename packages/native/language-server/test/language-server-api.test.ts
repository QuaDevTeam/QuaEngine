import { describe, expect, it } from 'vitest'
import {
  formatNativeUiDocumentEdits,
  getNativeUiAssetCodeActions,
  getNativeUiLanguageCompletions,
  getNativeUiLanguageHover,
  lintNativeUiDocument,
} from '../src'
import { rangeOf } from './language-server-test-utils'
import { applyTextEdits } from './lsp-process-harness'

describe('@quajs/native-language-server public API', () => {
  it('reports unsupported properties and units at their QSS source ranges', () => {
    const source = 'Panel { missing-property: 1; width: 2em; height: 2pt; }'
    expect(lintNativeUiDocument(source, { filePath: 'menu.qss' }).diagnostics).toEqual([
      expect.objectContaining({ code: 'QSS_UNSUPPORTED_PROPERTY', source: 'qss', range: rangeOf(source, 'missing-property') }),
      expect.objectContaining({ code: 'QSS_UNSUPPORTED_UNIT', source: 'qss', range: rangeOf(source, '2pt') }),
    ])
  })

  it('formats and lints standalone QSS snippets without a file name', () => {
    expect(lintNativeUiDocument('Button { opacity: 0.5; }').diagnostics).toEqual([])
    expect(formatNativeUiDocumentEdits('Button{color:red;}')[0]?.newText).toBe('Button {\n  color: red;\n}\n')
  })

  it.each(['menu.qui', 'view.tsx', 'view.rs'])('leaves %s to its own language tooling', (filePath) => {
    const source = 'Panel{background-image:asset("../bad.png");}'
    const position = { line: 0, character: 7 }
    expect(lintNativeUiDocument(source, { filePath }).diagnostics).toEqual([])
    expect(formatNativeUiDocumentEdits(source, { filePath })).toEqual([])
    expect(getNativeUiLanguageCompletions(source, position, { filePath })).toEqual([])
    expect(getNativeUiLanguageHover(source, position, { filePath })).toBeUndefined()
    const diagnostics = lintNativeUiDocument(source).diagnostics
    expect(diagnostics).toHaveLength(1)
    expect(getNativeUiAssetCodeActions({ diagnostics, source, range: diagnostics[0].range!, uri: `file:///project/${filePath}` })).toEqual([])
  })

  it('formats QSS with full document edits', () => {
    const edits = formatNativeUiDocumentEdits('Button{color:#fff;}', {
      filePath: 'menu.qss',
    })

    expect(edits).toEqual([
      expect.objectContaining({
        newText: 'Button {\n  color: #fff;\n}\n',
      }),
    ])
  })

  it('returns native registry completions and hovers without target runtime imports', () => {
    const source = 'Panel { color: red; }'
    const position = { line: 0, character: source.indexOf('color') + 1 }
    const completions = getNativeUiLanguageCompletions(source, position, { filePath: 'menu.qss' })
    const hover = getNativeUiLanguageHover(source, position, { filePath: 'menu.qss' })
    expect(completions.some(item => item.label === 'color')).toBe(true)
    expect(hover?.contents).toContain('Text foreground color')
  })

  it('adapts QSS property value completions and hovers from the compiler registry', () => {
    const source = 'Panel { background-position:  }'
    const completions = getNativeUiLanguageCompletions(source, { line: 0, character: source.indexOf(' }') }, {
      filePath: 'menu.qss',
    })
    const hoverSource = 'Panel { background-position: right bottom; }'
    const hover = getNativeUiLanguageHover(hoverSource, { line: 0, character: hoverSource.indexOf('right') + 1 }, {
      filePath: 'menu.qss',
    })

    expect(completions.map(item => item.label)).toEqual(expect.arrayContaining(['left top', 'center', 'right bottom']))
    expect(hover?.contents).toContain('right')
    expect(hover?.contents).toContain('background-position')
  })

  it('returns native asset quickfix and fixAll code actions through the public tooling API', () => {
    const source = ['Panel {', '  color: bogus;', '  background-image: asset("../escape.png");', '  border-image-source: url("https://assets.invalid/frame.png");', '}'].join('\r\n')
    const diagnostics = lintNativeUiDocument(source, { filePath: 'menu.qss' }).diagnostics
    const actions = getNativeUiAssetCodeActions({ diagnostics, range: rangeOf(source, '../escape.png'), source, uri: 'file:///project/menu.qss' })
    expect(actions.map(action => action.kind)).toEqual(['quickfix', 'source.fixAll.quaNativeAssets'])
    expect(actions[0].diagnostics).toEqual([expect.objectContaining({ code: 'QSS_INVALID_VALUE' })])
    expect(applyTextEdits(source, actions[0].edits)).toContain('  color: bogus;\r\n  border-image-source:')
    expect(applyTextEdits(source, actions[1].edits)).toBe('Panel {\r\n  color: bogus;\r\n}')
  })

  it('preserves adjacent styles and a valid replacement when diagnostics are stale', () => {
    const source = 'Panel { background-image: asset("../x.png"); color: red; }'
    const options = { filePath: 'menu.qss' }
    const diagnostics = lintNativeUiDocument(source, options).diagnostics
    const range = rangeOf(source, '../x.png')
    const actions = getNativeUiAssetCodeActions({ diagnostics, source, range })
    expect(applyTextEdits(source, actions[0].edits)).toBe('Panel { color: red; }')
    expect(getNativeUiAssetCodeActions({ diagnostics, source: source.replace('../x.png', 'ui/x.png'), range })).toEqual([])
  })
})
