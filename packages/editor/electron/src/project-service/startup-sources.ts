import type { EditorFileEntry, EditorStoryNode } from '@quajs/editor-core'
import ts from 'typescript'
import { readProjectDocument } from './documents.js'
import { MAX_DOCUMENT_BYTES } from './files.js'

const properties = new Map([['entry', '加载后入口'], ['prepare', '启动资源准备'], ['loadingSurface', '自定义加载界面']])

/** Source locations only. Runtime conditions and callbacks determine the actual route. */
export function startupSources(path: string, source: string): EditorStoryNode[] {
  if (!/registerScene|@quajs\/plugin-asset-loading/u.test(source))
    return []
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, /[jt]sx$/iu.test(path) ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const imports = new Map<string, string>()
  for (const node of file.statements) {
    if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier) || !/^@quajs\/plugin-asset-loading(?:\/surface)?$/u.test(node.moduleSpecifier.text))
      continue
    const bindings = node.importClause?.namedBindings
    if (bindings && ts.isNamespaceImport(bindings)) {
      imports.set(bindings.name.text, '*')
    }
    else if (bindings && ts.isNamedImports(bindings)) {
      for (const binding of bindings.elements) imports.set(binding.name.text, (binding.propertyName ?? binding.name).text)
    }
  }
  const nodes: EditorStoryNode[] = []
  function link(node: ts.Node, kind: EditorStoryNode['kind'], id: string, title: string): EditorStoryNode {
    const pos = node.getStart(file)
    const { line, character } = file.getLineAndCharacterOfPosition(pos)
    return { key: `startup:${path}:${pos}`, kind, id, title, filePath: path, line: line + 1, column: character + 1, children: [] }
  }
  function visit(node: ts.Node): void {
    if (ts.isCallExpression(node)) {
      const callee = node.expression
      let name = ts.isIdentifier(callee) ? imports.get(callee.text) : undefined
      if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && imports.get(callee.expression.text) === '*')
        name = callee.name.text
      const first = node.arguments[0]
      if (name === 'defineBootstrap') {
        const item = link(callee, 'bootstrap', name, '启动编排')
        if (first && ts.isObjectLiteralExpression(first)) {
          for (const property of first.properties) {
            const key = property.name
            if (key && (ts.isIdentifier(key) || ts.isStringLiteral(key)) && properties.has(key.text))
              item.children.push(link(key, 'entry', key.text, properties.get(key.text)!))
          }
        }
        nodes.push(item)
      }
      else if (name === 'createAssetLoadingUiSurfaceFeature') {
        nodes.push(link(callee, 'loading', name, '加载界面'))
      }
      else if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'registerScene' && first && ts.isStringLiteralLike(first)) {
        nodes.push(link(first, 'scene', first.text, first.text))
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return nodes
}

interface IndexedSource { modified: number, size: number, nodes: EditorStoryNode[] }

export class StartupSourceIndex {
  private root?: string
  private files = new Map<string, IndexedSource>()

  async read(root: string, entries: EditorFileEntry[]): Promise<EditorStoryNode[]> {
    const previous = this.root === root ? this.files : undefined
    const files = new Map<string, IndexedSource>()
    for (const entry of entries) {
      if (entry.kind !== 'document' || entry.size > MAX_DOCUMENT_BYTES || !/\.[cm]?[jt]sx?$/iu.test(entry.path) || entry.path.endsWith('.d.ts'))
        continue
      const cached = previous?.get(entry.path)
      if (cached && cached.modified === entry.modified && cached.size === entry.size) {
        files.set(entry.path, cached)
        continue
      }
      try {
        const document = await readProjectDocument(root, entry.path)
        files.set(entry.path, { modified: entry.modified, size: entry.size, nodes: startupSources(entry.path, document.text) })
      }
      catch (error) {
        if (!['ENOENT', 'EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? ''))
          throw error
      }
    }
    this.root = root
    this.files = files
    return [...files.values()].flatMap(file => file.nodes)
  }
}
