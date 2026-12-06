import type { EditorPluginIndexContext, EditorProjectIndexer } from '@quajs/editor-core'

export interface SpineIndexedAtlasRegion {
  name: string
  x: number
  y: number
  width: number
  height: number
  rotate: number
}

export interface SpineIndexedAtlasPage {
  name: string
  path: string
  exists: boolean
  width?: number
  height?: number
  pma: boolean
  regions: SpineIndexedAtlasRegion[]
}

export interface SpineIndexedAnimation {
  name: string
  duration: number
}

export interface SpineIndexedSkeleton {
  id: string
  name: string
  atlasPath: string
  skeletonPath?: string
  skeletonFormat?: 'json' | 'skel'
  directory: string
  spineVersion?: string
  width?: number
  height?: number
  fps?: number
  bonesCount?: number
  slotsCount?: number
  pages: SpineIndexedAtlasPage[]
  skins: string[]
  animations: SpineIndexedAnimation[]
}

export interface SpineIndexedUsage {
  path: string
  line: number
  column: number
  symbol: string
  excerpt: string
}

export interface SpineEditorIndex {
  version: 1
  skeletons: SpineIndexedSkeleton[]
  usages: SpineIndexedUsage[]
  truncated: boolean
}

const MAX_SKELETONS = 128
const MAX_TOTAL_BYTES = 8 * 1024 * 1024
const MAX_USAGES = 200
const USAGE_PATTERN = /@(?:ShowSpine|UpdateSpine|BindCharacterSpine|PlaySpineAnimation|SetSpineSkin)\b|\b(?:showSpine(?:WithEngine)?|bindCharacterSpine(?:WithEngine)?|playSpineAnimation(?:WithEngine)?|setSpineSkin(?:WithEngine)?)\s*\(/g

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

function stripExt(filePath: string): string {
  const dot = filePath.lastIndexOf('.')
  return dot >= 0 ? filePath.slice(0, dot) : filePath
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function parseIntList(value: string): number[] {
  return value
    .split(',')
    .map(part => Number.parseInt(part.trim(), 10))
    .filter(num => Number.isFinite(num))
}

function parseRotate(value: string): number {
  const trimmed = value.trim().toLowerCase()
  if (trimmed === 'true')
    return 90
  if (trimmed === 'false')
    return 0
  const parsed = Number.parseInt(trimmed, 10)
  return Number.isFinite(parsed) ? parsed : 0
}

export function parseSpineAtlasText(
  text: string,
  atlasDirectory: string,
  entryPaths: ReadonlySet<string>,
): SpineIndexedAtlasPage[] {
  const lines = text.split(/\r?\n/)
  const pages: SpineIndexedAtlasPage[] = []
  let currentPage: SpineIndexedAtlasPage | undefined
  let currentRegion: SpineIndexedAtlasRegion | undefined
  let readingPageHeader = false

  const flushRegion = () => {
    if (currentPage && currentRegion) {
      currentPage.regions.push(currentRegion)
      currentRegion = undefined
    }
  }

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i] ?? ''
    const trimmed = rawLine.trim()
    if (!trimmed) {
      flushRegion()
      currentPage = undefined
      readingPageHeader = false
      continue
    }

    const indented = /^\s+/.test(rawLine)
    if (!indented) {
      const colon = trimmed.indexOf(':')
      const hasKV = colon > 0 && !trimmed.includes('/') && /\.(?:png|webp|jpg|jpeg)$/i.test(trimmed) === false
      if (!currentPage && !hasKV) {
        const resolved = normalizeProjectPath(atlasDirectory, trimmed)
        currentPage = {
          name: trimmed,
          path: resolved,
          exists: entryPaths.has(resolved),
          pma: false,
          regions: [],
        }
        pages.push(currentPage)
        readingPageHeader = true
        continue
      }
      if (currentPage && readingPageHeader && hasKV) {
        const key = trimmed.slice(0, colon).trim().toLowerCase()
        const value = trimmed.slice(colon + 1).trim()
        if (key === 'size') {
          const [w, h] = parseIntList(value)
          if (w !== undefined)
            currentPage.width = w
          if (h !== undefined)
            currentPage.height = h
        }
        else if (key === 'pma') {
          currentPage.pma = value.toLowerCase() === 'true'
        }
        continue
      }
      if (currentPage) {
        flushRegion()
        readingPageHeader = false
        currentRegion = {
          name: trimmed,
          x: 0,
          y: 0,
          width: 0,
          height: 0,
          rotate: 0,
        }
        continue
      }
    }

    if (currentRegion) {
      const colon = trimmed.indexOf(':')
      if (colon > 0) {
        const key = trimmed.slice(0, colon).trim().toLowerCase()
        const value = trimmed.slice(colon + 1).trim()
        if (key === 'bounds') {
          const [x, y, w, h] = parseIntList(value)
          if (x !== undefined)
            currentRegion.x = x
          if (y !== undefined)
            currentRegion.y = y
          if (w !== undefined)
            currentRegion.width = w
          if (h !== undefined)
            currentRegion.height = h
        }
        else if (key === 'xy') {
          const [x, y] = parseIntList(value)
          if (x !== undefined)
            currentRegion.x = x
          if (y !== undefined)
            currentRegion.y = y
        }
        else if (key === 'size') {
          const [w, h] = parseIntList(value)
          if (w !== undefined)
            currentRegion.width = w
          if (h !== undefined)
            currentRegion.height = h
        }
        else if (key === 'rotate') {
          currentRegion.rotate = parseRotate(value)
        }
      }
    }
  }

  flushRegion()
  return pages
}

function estimateAnimationDuration(node: unknown, depth = 0): number {
  if (depth > 8 || node === null || typeof node !== 'object')
    return 0
  if (Array.isArray(node)) {
    let maxTime = 0
    for (const item of node) {
      const record = asRecord(item)
      if (record && typeof record.time === 'number' && record.time > maxTime)
        maxTime = record.time
    }
    return maxTime
  }
  let maxTime = 0
  for (const value of Object.values(node)) {
    const childMax = estimateAnimationDuration(value, depth + 1)
    if (childMax > maxTime)
      maxTime = childMax
  }
  return maxTime
}

function isScriptFile(path: string): boolean {
  if (/^(?:node_modules|dist|build|\.git)\//.test(path) || path.includes('/node_modules/'))
    return false
  return /\.(?:qs|ts|tsx|mts|js|mjs)$/i.test(path)
}

function collectUsages(path: string, text: string, target: SpineIndexedUsage[]): void {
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

export const spineEditorIndexer: EditorProjectIndexer = {
  id: 'qua.spine.runtime',
  apiVersion: 1,
  async index(context: EditorPluginIndexContext): Promise<SpineEditorIndex> {
    const entryPaths = new Set(context.entries.map(entry => entry.path))
    const atlasEntries = context.entries
      .filter(entry => /\.atlas$/i.test(entry.path))
      .sort((a, b) => a.path.localeCompare(b.path))
    const skeletons: SpineIndexedSkeleton[] = []
    const usages: SpineIndexedUsage[] = []
    let bytesRead = 0
    let truncated = atlasEntries.length > MAX_SKELETONS

    for (const atlasEntry of atlasEntries.slice(0, MAX_SKELETONS)) {
      if (bytesRead + atlasEntry.size > MAX_TOTAL_BYTES) {
        truncated = true
        break
      }
      bytesRead += atlasEntry.size
      const directory = parentDirectory(atlasEntry.path)
      const stem = stripExt(atlasEntry.path)
      const name = (stem.split('/').pop() ?? atlasEntry.path).replace(/-pma$|-ess$|-pro$/i, '') || stem
      const baseStem = stem.replace(/(?:-pma|-ess|-pro)$/i, '')
      const jsonCandidates = [`${stem}.json`, `${baseStem}.json`, `${stem}-pro.json`, `${baseStem}-pro.json`]
      const skelCandidates = [`${stem}.skel`, `${baseStem}.skel`, `${stem}-pro.skel`, `${baseStem}-pro.skel`]
      const jsonPath = jsonCandidates.find(candidate => entryPaths.has(candidate))
      const skelPath = skelCandidates.find(candidate => entryPaths.has(candidate))
      const skeletonPath = jsonPath ?? skelPath
      const skeletonFormat: 'json' | 'skel' | undefined = jsonPath ? 'json' : skelPath ? 'skel' : undefined

      let pages: SpineIndexedAtlasPage[] = []
      try {
        const atlasDoc = await context.readDocument(atlasEntry.path)
        pages = parseSpineAtlasText(atlasDoc.text, directory, entryPaths)
      }
      catch {
        pages = []
      }

      let spineVersion: string | undefined
      let width: number | undefined
      let height: number | undefined
      let fps: number | undefined
      let bonesCount: number | undefined
      let slotsCount: number | undefined
      let skins: string[] = []
      let animations: SpineIndexedAnimation[] = []

      if (jsonPath) {
        const jsonEntry = context.entries.find(item => item.path === jsonPath)
        if (jsonEntry && bytesRead + jsonEntry.size <= MAX_TOTAL_BYTES) {
          bytesRead += jsonEntry.size
          try {
            const jsonDoc = await context.readDocument(jsonPath)
            const parsed = asRecord(JSON.parse(jsonDoc.text))
            const header = asRecord(parsed?.skeleton)
            if (typeof header?.spine === 'string')
              spineVersion = header.spine
            if (typeof header?.width === 'number')
              width = header.width
            if (typeof header?.height === 'number')
              height = header.height
            if (typeof header?.fps === 'number')
              fps = header.fps
            if (Array.isArray(parsed?.bones))
              bonesCount = parsed.bones.length
            if (Array.isArray(parsed?.slots))
              slotsCount = parsed.slots.length
            if (Array.isArray(parsed?.skins)) {
              skins = parsed.skins
                .map(item => asRecord(item)?.name)
                .filter((skin): skin is string => typeof skin === 'string')
            }
            else {
              const skinRecord = asRecord(parsed?.skins)
              if (skinRecord)
                skins = Object.keys(skinRecord)
            }
            const animRecord = asRecord(parsed?.animations)
            if (animRecord) {
              animations = Object.entries(animRecord).map(([animName, body]) => ({
                name: animName,
                duration: Number(estimateAnimationDuration(body).toFixed(3)),
              }))
            }
          }
          catch {
            // Ignore malformed skeleton JSON while retaining atlas page metadata
          }
        }
      }

      skeletons.push({
        id: skeletonPath ?? atlasEntry.path,
        name,
        atlasPath: atlasEntry.path,
        skeletonPath,
        skeletonFormat,
        directory,
        spineVersion,
        width,
        height,
        fps,
        bonesCount,
        slotsCount,
        pages,
        skins,
        animations,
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
      skeletons,
      usages,
      truncated,
    }
  },
}

export default spineEditorIndexer
