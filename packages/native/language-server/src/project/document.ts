import type { NativeQssDocument, NativeUiLanguageOptions } from '@quajs/quaui/compiler'
import type { NativeUiProjectClassReference, NativeUiProjectComponentReference, NativeUiProjectFile, NativeUiProjectIdReference, NativeUiProjectIndexedDocument, NativeUiProjectIndexOptions } from './types'
import { analyzeQssSource, detectNativeUiDocumentKind } from '@quajs/quaui/compiler'
import { uriToFilePath } from '../language/document'
import { rangeFromRelativeOffsets } from '../shared/source-ranges'
import { collectNativeUiProjectAssetReferences } from './assets'

export type NativeUiProjectIndexedFile
  = | { document: NativeUiProjectIndexedDocument, skippedUri?: never }
    | { document?: never, skippedUri: string }

export function indexNativeUiProjectFile(
  file: NativeUiProjectFile,
  options: NativeUiProjectIndexOptions,
): NativeUiProjectIndexedFile {
  const language: NativeUiLanguageOptions = {
    ...options.language,
    filePath: file.filePath ?? uriToFilePath(file.uri) ?? file.uri,
    languageId: file.languageId ?? options.language?.languageId,
  }
  if (detectNativeUiDocumentKind(language) !== 'qss')
    return { skippedUri: file.uri }

  const qss = analyzeQssSource(file.source, language)
  const { classReferences, componentReferences, idReferences } = selectorReferences(qss)
  const names = (items: readonly { name: string }[]) => [...new Set(items.map(item => item.name))].sort()
  const document: NativeUiProjectIndexedDocument = {
    assetReferences: collectNativeUiProjectAssetReferences(qss),
    classes: names(classReferences),
    classReferences,
    components: names(componentReferences),
    componentReferences,
    ids: names(idReferences),
    idReferences,
    diagnostics: qss.diagnostics,
    documentBytes: new TextEncoder().encode(file.source).byteLength,
    filePath: file.filePath,
    kind: qss.kind,
    languageId: language.languageId,
    qssDeclarations: qss.rules.reduce((total, rule) => total + rule.declarations.length, 0),
    qssRules: qss.rules.length,
    componentImports: [],
    imports: [],
    styleImports: [],
    tokenImports: [],
    uri: file.uri,
    version: file.version,
  }
  return { document }
}

function selectorReferences(document: NativeQssDocument) {
  // Consume comments, attribute selectors and pseudo arguments before matching identifiers.
  const tokens = /\/\*[\s\S]*?\*\/|\[(?:"[^"]*"|'[^']*'|[^\]"'])*\]|::?[\w-]+(?:\([^)]*\))?|([.#]?)([a-z_][\w-]*)/gi
  const classReferences: NativeUiProjectClassReference[] = []
  const componentReferences: NativeUiProjectComponentReference[] = []
  const idReferences: NativeUiProjectIdReference[] = []
  for (const rule of document.rules) {
    for (const match of rule.selector.matchAll(tokens)) {
      const [, prefix, name] = match
      if (!name || (!prefix && !/^[A-Z]\w*$/.test(name)))
        continue
      const start = match.index + prefix.length
      const references = prefix === '.' ? classReferences : prefix === '#' ? idReferences : componentReferences
      references.push({
        name,
        source: 'qss-selector',
        range: rangeFromRelativeOffsets(rule.selectorRange.start, rule.selector, start, start + name.length),
      })
    }
  }
  return { classReferences, componentReferences, idReferences }
}
