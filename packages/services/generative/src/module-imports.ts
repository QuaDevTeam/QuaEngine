import type { AssetInfo } from '@quajs/quack'
import type { DraftDiagnostic, RuntimePackageDraft, VerifyDraftOptions } from './types'
import { posix } from 'node:path'
import ts from 'typescript'
import { GUEST_MODULE_NAMES } from './dry-run-contract'

type RuntimePackage = Pick<RuntimePackageDraft, 'scripts' | 'scenes' | 'plugins' | 'uiSurfaces' | 'storeMigrations'>

export interface ModuleImportScan {
  diagnostics: DraftDiagnostic[]
  /** Host modules the draft imports, with every export name it may use. */
  hostModules: Record<string, string[]>
}

/**
 * Follow the imports of every module the engine can load from the package.
 * Imports must point at a package file or at a module the game declares.
 */
export function scanModuleImports(
  manifest: RuntimePackage,
  assets: readonly AssetInfo[],
  draft: RuntimePackageDraft,
  options: VerifyDraftOptions,
): ModuleImportScan {
  const sources = new Map(assets.filter(asset => asset.type === 'scripts' && !asset.name.endsWith('.hbc')).map(asset => [asset.name, asset.content]))
  const declared = collectDeclaredModules(draft, options)
  const imported = new Map<string, Set<string>>()
  const diagnostics: DraftDiagnostic[] = []
  const queue = collectEntryAssets(manifest)
  const visited = new Set<string>()

  while (queue.length > 0) {
    const assetName = queue.shift()!
    const content = sources.get(assetName)
    if (visited.has(assetName) || !content)
      continue
    visited.add(assetName)
    const report = (code: string, message: string) => diagnostics.push({ stage: 'static-guard', severity: 'error', code, file: assetName, message })
    for (const { specifier, names } of readImports(new TextDecoder().decode(content))) {
      if (/^\.\.?\//.test(specifier)) {
        const target = posix.join(posix.dirname(assetName), specifier)
        if (sources.has(target))
          queue.push(target)
        else
          report('missing-relative-import', `"${assetName}" imports "${specifier}", which is not in the package.`)
      }
      else if (!(GUEST_MODULE_NAMES as readonly string[]).includes(specifier)) {
        const exports = findDeclaredExports(declared, specifier)
        if (!exports) {
          report('undeclared-module', `"${assetName}" imports "${specifier}", which the host does not declare. Declare it in the Host SDK (a .d.ts "declare module" block or a QuaScript decorator), or remove the import.`)
          continue
        }
        const used = imported.get(specifier) || new Set<string>()
        for (const name of [...exports, ...names]) used.add(name)
        imported.set(specifier, used)
      }
    }
  }
  return {
    diagnostics,
    hostModules: Object.fromEntries([...imported].map(([name, exports]) => [name, [...exports]])),
  }
}

function collectEntryAssets(manifest: RuntimePackage): string[] {
  return [
    ...(manifest.scripts || []).flatMap(script => [script.assetName, ...Object.values(script.variants || {}).map(variant => variant.assetName)]),
    ...(manifest.scenes || []).map(scene => scene.assetName),
    // Renderer plugins load in the renderer, which shares its own modules.
    ...(manifest.plugins || []).filter(plugin => plugin.kind !== 'renderer').map(plugin => plugin.assetName),
    ...(manifest.uiSurfaces || []).map(surface => surface.assetName),
    ...(manifest.storeMigrations || []).map(migration => migration.assetName),
  ].filter((name): name is string => Boolean(name))
}

function readImports(code: string): { specifier: string, names: string[] }[] {
  const source = ts.createSourceFile('runtime.js', code, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS)
  const imports: { specifier: string, names: string[] }[] = []
  const visit = (node: ts.Node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) {
      const bindings = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : node.exportClause
      imports.push({
        specifier: node.moduleSpecifier.text,
        names: bindings && (ts.isNamedImports(bindings) || ts.isNamedExports(bindings))
          ? bindings.elements.map(element => (element.propertyName ?? element.name).text)
          : [],
      })
    }
    else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) {
      imports.push({ specifier: node.arguments[0].text, names: [] })
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return imports
}

function collectDeclaredModules(draft: RuntimePackageDraft, options: VerifyDraftOptions): Map<string, Set<string>> {
  const modules = new Map<string, Set<string>>()
  const declare = (name: string, exports: readonly string[]) => {
    const known = modules.get(name) || new Set<string>()
    for (const item of exports) known.add(item)
    modules.set(name, known)
  }
  for (const text of [...Object.values(options.hostSdk?.declarations || {}), ...Object.values(options.extraAmbientDts || {})]) {
    const source = ts.createSourceFile('ambient.d.ts', text, ts.ScriptTarget.Latest, false)
    for (const statement of source.statements) {
      if (ts.isModuleDeclaration(statement) && ts.isStringLiteral(statement.name))
        declare(statement.name.text, statement.body && ts.isModuleBlock(statement.body) ? readDeclaredNames(statement.body) : [])
    }
  }
  for (const decorator of options.hostSdk?.quascriptDecorators || [])
    declare(decorator.module, [decorator.helper])
  // Without a Host SDK the caller's decorator mappings are the only statement of what the host shares.
  if (!options.hostSdk) {
    for (const mapping of [draft.baseDecorators, ...(draft.upstreamPackages || []).map(upstream => upstream.decorators)]) {
      for (const decorator of Object.values(mapping || {}))
        declare(decorator.module, [decorator.function])
    }
  }
  return modules
}

function readDeclaredNames(block: ts.ModuleBlock): string[] {
  return block.statements.flatMap((statement) => {
    if (ts.isVariableStatement(statement))
      return statement.declarationList.declarations.flatMap(item => ts.isIdentifier(item.name) ? [item.name.text] : [])
    if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause))
      return statement.exportClause.elements.map(element => element.name.text)
    if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isEnumDeclaration(statement))
      return statement.name ? [statement.name.text] : []
    return []
  })
}

function findDeclaredExports(declared: ReadonlyMap<string, ReadonlySet<string>>, specifier: string): ReadonlySet<string> | undefined {
  const exact = declared.get(specifier)
  if (exact)
    return exact
  // TypeScript allows one wildcard in an ambient module name.
  for (const [name, exports] of declared) {
    const [prefix, suffix] = name.split('*')
    if (suffix !== undefined && specifier.length >= prefix.length + suffix.length && specifier.startsWith(prefix) && specifier.endsWith(suffix))
      return exports
  }
  return undefined
}
