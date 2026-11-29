import type { NativeQssDeclaration } from '@quajs/quaui/compiler'
import type { CodeAction, Diagnostic, Position, Range, TextEdit } from 'vscode-languageserver/node.js'
import { analyzeQssSource } from '@quajs/quaui/compiler'
import { CodeActionKind } from 'vscode-languageserver/node.js'
import { isQssAssetProperty } from '../project/assets'
import { offsetAtPosition, rangeFromOffsets } from '../shared/source-ranges.js'

export interface NativeUiAssetCodeActionOptions {
  diagnostics: readonly Diagnostic[]
  range: Range
  source: string
  uri: string
}

export function createNativeUiAssetCodeActions(options: NativeUiAssetCodeActionOptions): CodeAction[] {
  if (!options.diagnostics.length)
    return []
  const { source, uri } = options
  const document = analyzeQssSource(source)
  const diagnostics = options.diagnostics.filter((diagnostic) => {
    if (diagnostic.source === 'native-ui' && diagnostic.code === 'NATIVE_UI_ASSET_MISSING')
      return true
    if (diagnostic.source !== 'qss' || (diagnostic.code !== 'QSS_INVALID_VALUE' && diagnostic.code !== 'QSS_UNSUPPORTED_VALUE'))
      return false
    return document.diagnostics.some(current => current.code === diagnostic.code && current.range
      && comparePosition(current.range.start, diagnostic.range.start) === 0
      && comparePosition(current.range.end, diagnostic.range.end) === 0)
  })
  const actions: CodeAction[] = []
  const allEdits: TextEdit[] = []
  const allDiagnostics: Diagnostic[] = []
  for (const declaration of document.rules.flatMap(rule => rule.declarations)) {
    if (!isQssAssetProperty(declaration.name) || !/^(?:asset|url)\s*\(/i.test(declaration.value))
      continue
    const matches = diagnostics.filter(({ range }) =>
      comparePosition(declaration.valueRange.start, range.start) <= 0 && comparePosition(range.end, declaration.valueRange.end) <= 0)
    if (!matches.length)
      continue
    const edit = removeDeclaration(source, declaration)
    allEdits.push(edit)
    allDiagnostics.push(...matches)
    if (matches.some(issue => rangesIntersect(issue.range, options.range))) {
      actions.push({
        title: matches[0].code === 'NATIVE_UI_ASSET_MISSING' ? 'Remove missing native UI asset reference' : 'Remove invalid native UI asset reference',
        kind: CodeActionKind.QuickFix,
        diagnostics: matches,
        edit: { changes: { [uri]: [edit] } },
      })
    }
  }
  if (allEdits.length) {
    actions.push({
      title: 'Remove all invalid native UI asset references',
      kind: `${CodeActionKind.SourceFixAll}.quaNativeAssets`,
      diagnostics: allDiagnostics,
      edit: { changes: { [uri]: allEdits } },
    })
  }
  return actions
}

function removeDeclaration(source: string, declaration: NativeQssDeclaration): TextEdit {
  const start = offsetAtPosition(source, declaration.range.start)
  const rangeEnd = offsetAtPosition(source, declaration.range.end)
  const end = source[rangeEnd - 1] === ';' ? rangeEnd : offsetAtPosition(source, declaration.valueRange.end)
  const lineStart = source.lastIndexOf('\n', start - 1) + 1
  const suffix = source.slice(end)
  const restOfLine = /^[\t ]*(?:\r?\n|$)/.exec(suffix)
  if (restOfLine && /^[\t ]*$/.test(source.slice(lineStart, start)))
    return { newText: '', range: rangeFromOffsets(source, lineStart, end + restOfLine[0].length) }

  const spaces = suffix.length - suffix.replace(/^[\t ]+/, '').length
  return { newText: '', range: rangeFromOffsets(source, start, end + spaces) }
}

function rangesIntersect(left: Range, right: Range): boolean {
  return comparePosition(left.end, right.start) >= 0
    && comparePosition(right.end, left.start) >= 0
}

function comparePosition(left: Position, right: Position): number {
  return left.line - right.line || left.character - right.character
}
