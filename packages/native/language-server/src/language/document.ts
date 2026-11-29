import type {
  NativeUiCompletionItem,
  NativeUiDiagnostic,
  NativeUiHover,
  NativeUiLanguageOptions,
  NativeUiRange,
} from '@quajs/quaui/compiler'
import { fileURLToPath } from 'node:url'
import {
  analyzeNativeUiDocument,
  detectNativeUiDocumentKind,
  formatNativeUiDocument,
  getNativeUiCompletions,
  getNativeUiHover,
} from '@quajs/quaui/compiler'
import { createNativeUiAssetCodeActions } from '../lsp/code-actions'
import { toLspDiagnostic } from '../lsp/conversion'
import { offsetAtPosition } from '../shared/source-ranges'

export interface NativeUiLintResult {
  diagnostics: NativeUiDiagnostic[]
}

export interface NativeUiPosition {
  character: number
  line: number
}

export interface NativeUiTextEdit {
  newText: string
  range: NativeUiRange
}

export interface NativeUiAssetCodeAction {
  diagnostics: NativeUiDiagnostic[]
  edits: NativeUiTextEdit[]
  kind: 'quickfix' | 'source.fixAll.quaNativeAssets'
  title: string
}

export interface NativeUiAssetCodeActionOptions {
  diagnostics: readonly NativeUiDiagnostic[]
  languageId?: string
  range: NativeUiRange
  source: string
  uri?: string
}

// Calls without a document identity operate on a standalone QSS snippet.
function acceptsStyleDocument(options: NativeUiLanguageOptions): boolean {
  return (!options.filePath && !options.languageId) || detectNativeUiDocumentKind(options) === 'qss'
}

export function lintNativeUiDocument(
  source: string,
  options: NativeUiLanguageOptions = {},
): NativeUiLintResult {
  return {
    diagnostics: acceptsStyleDocument(options) ? analyzeNativeUiDocument(source, options).diagnostics : [],
  }
}

export function formatNativeUiDocumentEdits(
  source: string,
  options: NativeUiLanguageOptions = {},
): NativeUiTextEdit[] {
  if (!acceptsStyleDocument(options))
    return []
  const formatted = formatNativeUiDocument(source, options)
  if (formatted === source)
    return []

  return [{
    newText: formatted,
    range: fullDocumentRange(source),
  }]
}

export function getNativeUiLanguageCompletions(
  source: string,
  position: NativeUiPosition,
  options: NativeUiLanguageOptions = {},
): NativeUiCompletionItem[] {
  if (!acceptsStyleDocument(options))
    return []
  return getNativeUiCompletions(source, offsetAtPosition(source, position), options)
}

export function getNativeUiLanguageHover(
  source: string,
  position: NativeUiPosition,
  options: NativeUiLanguageOptions = {},
): NativeUiHover | undefined {
  if (!acceptsStyleDocument(options))
    return undefined
  return getNativeUiHover(source, offsetAtPosition(source, position), options)
}

export function getNativeUiAssetCodeActions(
  options: NativeUiAssetCodeActionOptions,
): NativeUiAssetCodeAction[] {
  const filePath = options.uri ? uriToFilePath(options.uri) : undefined
  if (!acceptsStyleDocument({ filePath, languageId: options.languageId }))
    return []
  const uri = options.uri ?? 'file:///native-ui-document'
  return createNativeUiAssetCodeActions({
    diagnostics: options.diagnostics.map(toLspDiagnostic),
    range: options.range,
    source: options.source,
    uri,
  }).map(action => ({
    diagnostics: (action.diagnostics ?? []).map(toNativeUiDiagnostic),
    edits: action.edit?.changes?.[uri] ?? [],
    kind: action.kind === 'source.fixAll.quaNativeAssets'
      ? 'source.fixAll.quaNativeAssets'
      : 'quickfix',
    title: action.title,
  }))
}

export function fullDocumentRange(source: string): NativeUiRange {
  return {
    start: {
      line: 0,
      character: 0,
    },
    end: documentEndPosition(source),
  }
}

export function uriToFilePath(uri: string): string | undefined {
  try {
    return fileURLToPath(uri)
  }
  catch {
    return undefined
  }
}

function toNativeUiDiagnostic(diagnostic: {
  code?: number | string
  message: string
  range: NativeUiRange
  severity?: number
  source?: string
}): NativeUiDiagnostic {
  return {
    code: String(diagnostic.code ?? 'UNKNOWN'),
    message: diagnostic.message,
    range: diagnostic.range,
    severity: diagnostic.severity === 1
      ? 'error'
      : diagnostic.severity === 2
        ? 'warning'
        : 'info',
    source: diagnostic.source === 'qui' || diagnostic.source === 'qss' || diagnostic.source === 'native-ui'
      ? diagnostic.source
      : 'native-ui',
  }
}

function documentEndPosition(source: string): NativeUiRange['end'] {
  const lines = source.split(/\r?\n/)
  return {
    line: Math.max(0, lines.length - 1),
    character: lines.length > 0 ? lines[lines.length - 1].length : 0,
  }
}
