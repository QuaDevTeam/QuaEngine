import type { EditorPluginIndexContext, EditorProjectIndexer } from '@quajs/editor-core'
import type { VoiceStudioLiveEffect, VoiceStudioProjectData, VoiceStudioRoom } from '../contracts.js'
import ts from 'typescript'
import { VOICE_STUDIO_ID } from '../contracts.js'

export const voiceStudioEditorIndexer: EditorProjectIndexer = {
  id: VOICE_STUDIO_ID,
  apiVersion: 1,
  index: indexAudioPlugin,
}

const AUDIO_PLUGIN = '@quajs/plugin-audio'
const ROOM_FIELDS = ['sizeMeters', 'decayMs', 'damping', 'level'] as const

/** Rooms and live effects in `new AudioPlugin({ rooms, effects })`. Reads the syntax only and never runs project code. */
export async function indexAudioPlugin(context: EditorPluginIndexContext): Promise<VoiceStudioProjectData> {
  const files = new Map<string, Promise<ts.SourceFile | undefined>>()
  const paths = new Set(context.entries.filter(entry => entry.kind === 'document' && /\.[cm]?[jt]sx?$/u.test(entry.path) && !/\.d\.[cm]?ts$/u.test(entry.path)).map(entry => entry.path))
  const read = (path: string) => {
    let file = files.get(path)
    if (!file) {
      file = context.readDocument(path).then(
        document => ts.createSourceFile(path, document.text, ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS),
        () => undefined,
      )
      files.set(path, file)
    }
    return file
  }

  /** Follow names to an object literal, also through imports of other project files. */
  async function resolve(node: ts.Expression | undefined, depth = 0): Promise<ts.ObjectLiteralExpression | undefined> {
    if (!node || depth > 8)
      return undefined
    if (ts.isObjectLiteralExpression(node))
      return node
    if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node))
      return await resolve(node.expression, depth + 1)
    return ts.isIdentifier(node) ? await named(node.getSourceFile(), node.text, depth + 1) : undefined
  }
  async function named(file: ts.SourceFile, name: string, depth: number): Promise<ts.ObjectLiteralExpression | undefined> {
    for (const statement of file.statements) {
      if (ts.isVariableStatement(statement)) {
        const declaration = statement.declarationList.declarations.find(item => ts.isIdentifier(item.name) && item.name.text === name)
        if (declaration)
          return await resolve(declaration.initializer, depth)
      }
      if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || !statement.moduleSpecifier.text.startsWith('.'))
        continue
      const bindings = statement.importClause?.namedBindings
      const binding = bindings && ts.isNamedImports(bindings) ? bindings.elements.find(item => item.name.text === name) : undefined
      const target = binding && projectModule(paths, file.fileName, statement.moduleSpecifier.text)
      const source = target && await read(target)
      if (source)
        return await named(source, (binding.propertyName ?? binding.name).text, depth + 1)
    }
    return undefined
  }
  const property = (object: ts.ObjectLiteralExpression, name: string): ts.Expression | undefined => {
    for (const item of object.properties) {
      if (ts.isPropertyAssignment(item) && propertyName(item.name) === name)
        return item.initializer
      if (ts.isShorthandPropertyAssignment(item) && item.name.text === name)
        return item.name
    }
    return undefined
  }

  /** Named entries of an option of the plugin, with their object when the source spells it out. */
  async function entries(plugin: ts.ObjectLiteralExpression | undefined, option: string): Promise<{ name: string, values?: ts.ObjectLiteralExpression }[]> {
    const declared = plugin && await resolve(property(plugin, option))
    return await Promise.all((declared?.properties ?? []).flatMap((item) => {
      const name = item.name && propertyName(item.name)
      const value = ts.isPropertyAssignment(item) ? item.initializer : ts.isShorthandPropertyAssignment(item) ? item.name : undefined
      return name ? [resolve(value).then(values => ({ name, values }))] : []
    }))
  }

  const rooms = new Map<string, VoiceStudioRoom>()
  const effects = new Map<string, VoiceStudioLiveEffect>()
  for (const path of paths) {
    const document = await context.readDocument(path).catch(() => undefined)
    if (!document?.text.includes(AUDIO_PLUGIN) || !document.text.includes('AudioPlugin'))
      continue
    const file = (await read(path))!
    const options: ts.Expression[] = []
    const visit = (node: ts.Node): void => {
      if (ts.isNewExpression(node) && importedName(file, node.expression) === 'AudioPlugin' && node.arguments?.[0])
        options.push(node.arguments[0])
      ts.forEachChild(node, visit)
    }
    visit(file)
    for (const option of options) {
      const plugin = await resolve(option)
      for (const { name, values } of await entries(plugin, 'rooms')) {
        const room: VoiceStudioRoom = { name }
        const fields = ROOM_FIELDS.map(field => [field, values && property(values, field)] as const).filter(([, value]) => value)
        // Leave out the numbers when some need the program to run; the name is still useful.
        if (values && fields.every(([, value]) => ts.isNumericLiteral(value!)) && fields.length === values.properties.length)
          room.acoustics = Object.fromEntries(fields.map(([field, value]) => [field, Number((value as ts.NumericLiteral).text)]))
        rooms.set(name, room)
      }
      for (const { name, values } of await entries(plugin, 'effects')) {
        const params = values && await resolve(property(values, 'params'))
        effects.set(name, { name, params: params?.properties.flatMap(item => (item.name && propertyName(item.name)) ?? []) ?? [] })
      }
    }
  }
  return { rooms: [...rooms.values()], effects: [...effects.values()] }
}

function importedName(file: ts.SourceFile, node: ts.Expression): string | undefined {
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || statement.moduleSpecifier.text !== AUDIO_PLUGIN)
      continue
    const bindings = statement.importClause?.namedBindings
    if (bindings && ts.isNamespaceImport(bindings) && ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === bindings.name.text)
      return node.name.text
    const binding = bindings && ts.isNamedImports(bindings) && ts.isIdentifier(node) ? bindings.elements.find(item => item.name.text === node.text) : undefined
    if (binding)
      return (binding.propertyName ?? binding.name).text
  }
  return undefined
}

function propertyName(node: ts.PropertyName): string | undefined {
  return ts.isIdentifier(node) || ts.isStringLiteralLike(node) ? node.text : undefined
}

function projectModule(paths: ReadonlySet<string>, from: string, specifier: string): string | undefined {
  const parts = from.split('/').slice(0, -1)
  for (const part of specifier.split('/')) {
    if (part === '..')
      parts.pop()
    else if (part !== '.')
      parts.push(part)
  }
  const path = parts.join('/')
  const base = path.replace(/\.[cm]?jsx?$/u, '')
  return [path, ...['.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs', '/index.ts', '/index.js'].map(suffix => base + suffix)].find(candidate => paths.has(candidate))
}
