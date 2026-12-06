import type { EditorPluginIndexContext, EditorProjectIndexer } from '@quajs/editor-core'

export interface Live2DIndexedTexture {
  relative: string
  path: string
  exists: boolean
}

export interface Live2DIndexedExpression {
  name: string
  file: string
  path: string
  exists: boolean
}

export interface Live2DIndexedMotionGroup {
  group: string
  count: number
  files: string[]
}

export interface Live2DIndexedGroup {
  name: string
  ids: string[]
}

export interface Live2DIndexedModel {
  id: string
  name: string
  path: string
  directory: string
  version: number
  mocFile?: string
  mocPath?: string
  mocExists: boolean
  physicsPath?: string
  posePath?: string
  displayInfoPath?: string
  textures: Live2DIndexedTexture[]
  expressions: Live2DIndexedExpression[]
  motions: Live2DIndexedMotionGroup[]
  groups: Live2DIndexedGroup[]
}

export interface Live2DIndexedUsage {
  path: string
  line: number
  column: number
  symbol: string
  excerpt: string
}

export interface Live2DEditorIndex {
  version: 1
  models: Live2DIndexedModel[]
  usages: Live2DIndexedUsage[]
  truncated: boolean
}

const MAX_MODELS = 128
const MAX_TOTAL_BYTES = 8 * 1024 * 1024
const MAX_USAGES = 200
const USAGE_PATTERN = /@(?:ShowLive2D|UpdateLive2D|BindCharacterLive2D|PlayLive2DMotion|SetLive2DExpression)\b|\b(?:showLive2D(?:WithEngine)?|bindCharacterLive2D(?:WithEngine)?|playLive2DMotion(?:WithEngine)?|setLive2DExpression(?:WithEngine)?)\s*\(/g

function normalizeProjectPath(baseDir: string, relativePath: string): string {
  const clean = relativePath.trim().replace(/\\/g, '/')
  const parts = [...(baseDir ? baseDir.split('/') : []), ...clean.split('/')]
  const stack: string[] = []
  for (const part of parts) {
    if (!part || part === '.')
      continue
    if (part === '..') {
      if (stack.length > 0)
        stack.pop()
      continue
    }
    stack.push(part)
  }
  return stack.join('/')
}

function parentDirectory(filePath: string): string {
  const index = filePath.lastIndexOf('/')
  return index >= 0 ? filePath.slice(0, index) : ''
}

function deriveModelName(filePath: string): string {
  const base = filePath.split('/').pop() ?? filePath
  return base.replace(/\.model3\.json$/i, '') || base
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function isScriptFile(path: string): boolean {
  if (/^(?:node_modules|dist|build|\.git)\//.test(path) || path.includes('/node_modules/'))
    return false
  return /\.(?:qs|ts|tsx|mts|js|mjs)$/i.test(path)
}

function collectUsages(path: string, text: string, target: Live2DIndexedUsage[]): void {
  const lines = text.split(/\r?\n/)
  for (let index = 0; index < lines.length; index++) {
    if (target.length >= MAX_USAGES)
      return
    const lineText = lines[index] ?? ''
    USAGE_PATTERN.lastIndex = 0
    const match = USAGE_PATTERN.exec(lineText)
    if (!match)
      continue
    const symbol = match[0].replace(/\s*\($/, '')
    target.push({
      path,
      line: index + 1,
      column: match.index + 1,
      symbol,
      excerpt: lineText.trim().slice(0, 120),
    })
  }
}

export const live2dEditorIndexer: EditorProjectIndexer = {
  id: 'qua.live2d.runtime',
  apiVersion: 1,
  async index(context: EditorPluginIndexContext): Promise<Live2DEditorIndex> {
    const entryPaths = new Set(context.entries.map(entry => entry.path))
    const modelEntries = context.entries
      .filter(entry => /\.model3\.json$/i.test(entry.path))
      .sort((a, b) => a.path.localeCompare(b.path))
    const models: Live2DIndexedModel[] = []
    const usages: Live2DIndexedUsage[] = []
    let bytesRead = 0
    let truncated = modelEntries.length > MAX_MODELS

    for (const entry of modelEntries.slice(0, MAX_MODELS)) {
      if (bytesRead + entry.size > MAX_TOTAL_BYTES) {
        truncated = true
        break
      }
      bytesRead += entry.size
      let parsed: Record<string, unknown> | undefined
      try {
        const doc = await context.readDocument(entry.path)
        parsed = asRecord(JSON.parse(doc.text))
      }
      catch {
        parsed = undefined
      }
      const directory = parentDirectory(entry.path)
      const refs = asRecord(parsed?.FileReferences)
      const mocFile = typeof refs?.Moc === 'string' ? refs.Moc : undefined
      const mocPath = mocFile ? normalizeProjectPath(directory, mocFile) : undefined
      const physicsPath = typeof refs?.Physics === 'string' ? normalizeProjectPath(directory, refs.Physics) : undefined
      const posePath = typeof refs?.Pose === 'string' ? normalizeProjectPath(directory, refs.Pose) : undefined
      const displayInfoPath = typeof refs?.DisplayInfo === 'string' ? normalizeProjectPath(directory, refs.DisplayInfo) : undefined

      const rawTextures = Array.isArray(refs?.Textures) ? refs.Textures : []
      const textures: Live2DIndexedTexture[] = rawTextures
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((relative) => {
          const path = normalizeProjectPath(directory, relative)
          return { relative, path, exists: entryPaths.has(path) }
        })

      const rawExpressions = Array.isArray(refs?.Expressions) ? refs.Expressions : []
      const expressions: Live2DIndexedExpression[] = []
      for (const item of rawExpressions) {
        const record = asRecord(item)
        const name = typeof record?.Name === 'string' ? record.Name : undefined
        const file = typeof record?.File === 'string' ? record.File : undefined
        if (!name || !file)
          continue
        const path = normalizeProjectPath(directory, file)
        expressions.push({ name, file, path, exists: entryPaths.has(path) })
      }

      const rawMotions = asRecord(refs?.Motions) ?? {}
      const motions: Live2DIndexedMotionGroup[] = Object.entries(rawMotions).map(([group, value]) => {
        const items = Array.isArray(value) ? value : []
        const files = items
          .map(entryItem => asRecord(entryItem)?.File)
          .filter((file): file is string => typeof file === 'string' && file.trim().length > 0)
          .map(file => normalizeProjectPath(directory, file))
        return { group, count: items.length, files }
      })

      const rawGroups = Array.isArray(parsed?.Groups) ? parsed.Groups : []
      const groups: Live2DIndexedGroup[] = []
      for (const item of rawGroups) {
        const record = asRecord(item)
        const name = typeof record?.Name === 'string' ? record.Name : undefined
        const ids = Array.isArray(record?.Ids)
          ? record.Ids.filter((id): id is string => typeof id === 'string')
          : []
        if (name)
          groups.push({ name, ids })
      }

      models.push({
        id: entry.path,
        name: deriveModelName(entry.path),
        path: entry.path,
        directory,
        version: typeof parsed?.Version === 'number' ? parsed.Version : 3,
        mocFile,
        mocPath,
        mocExists: Boolean(mocPath && entryPaths.has(mocPath)),
        physicsPath,
        posePath,
        displayInfoPath,
        textures,
        expressions,
        motions,
        groups,
      })
    }

    const scriptEntries = context.entries
      .filter(entry => entry.kind === 'document' && isScriptFile(entry.path) && entry.size <= 512 * 1024)
      .slice(0, 256)
    for (const entry of scriptEntries) {
      if (usages.length >= MAX_USAGES || bytesRead + entry.size > MAX_TOTAL_BYTES)
        break
      bytesRead += entry.size
      try {
        const doc = await context.readDocument(entry.path)
        collectUsages(entry.path, doc.text, usages)
      }
      catch {
        // Ignore unreadable script files during background indexing
      }
    }

    return {
      version: 1,
      models,
      usages,
      truncated,
    }
  },
}

export default live2dEditorIndexer
