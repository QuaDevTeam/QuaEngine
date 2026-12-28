import type { EditorBridge, EditorFileEntry } from '@quajs/editor-core'
import { element } from '@quajs/editor-controls'
import { html, render } from 'lit'
import { unsafeHTML } from 'lit/directives/unsafe-html.js'
import { icon } from '../../shared/icons'

interface SpineAtlasRegion {
  name: string
  x: number
  y: number
  width: number
  height: number
  rotate: number
}

interface SpineAtlasPage {
  name: string
  width?: number
  height?: number
  pma: boolean
  regions: SpineAtlasRegion[]
}

function parentDir(path: string): string {
  const index = path.lastIndexOf('/')
  return index >= 0 ? path.slice(0, index) : ''
}

function resolveRelative(baseDir: string, relativePath: string): string {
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

function parseMoc3Header(buffer: ArrayBuffer): { valid: boolean, version?: number, byteLength: number } {
  const view = new Uint8Array(buffer)
  const valid = view.length >= 4 && view[0] === 0x4D && view[1] === 0x4F && view[2] === 0x43 && view[3] === 0x33
  const version = valid && view.length >= 5 ? view[4] : undefined
  return { valid, version, byteLength: view.byteLength }
}

function parseSpineAtlasPages(text: string): SpineAtlasPage[] {
  const pages: SpineAtlasPage[] = []
  let current: SpineAtlasPage | undefined
  let region: SpineAtlasRegion | undefined
  let inHeader = false

  const flushRegion = () => {
    if (current && region) {
      current.regions.push(region)
      region = undefined
    }
  }

  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!trimmed) {
      flushRegion()
      current = undefined
      inHeader = false
      continue
    }
    if (!/^\s+/.test(rawLine)) {
      const colon = trimmed.indexOf(':')
      const isKv = colon > 0 && !/\.(?:png|webp|jpg|jpeg)$/i.test(trimmed)
      if (!current && !isKv) {
        current = { name: trimmed, pma: false, regions: [] }
        pages.push(current)
        inHeader = true
        continue
      }
      if (current && inHeader && isKv) {
        const key = trimmed.slice(0, colon).trim().toLowerCase()
        const value = trimmed.slice(colon + 1).trim()
        if (key === 'size') {
          const [w, h] = value.split(',').map(part => Number.parseInt(part.trim(), 10))
          if (Number.isFinite(w))
            current.width = w
          if (Number.isFinite(h))
            current.height = h
        }
        else if (key === 'pma') {
          current.pma = value.toLowerCase() === 'true'
        }
        continue
      }
      if (current) {
        flushRegion()
        inHeader = false
        region = { name: trimmed, x: 0, y: 0, width: 0, height: 0, rotate: 0 }
        continue
      }
    }
    if (region) {
      const colon = trimmed.indexOf(':')
      if (colon > 0) {
        const key = trimmed.slice(0, colon).trim().toLowerCase()
        const value = trimmed.slice(colon + 1).trim()
        const nums = value.split(',').map(part => Number.parseInt(part.trim(), 10))
        if (key === 'bounds' && nums.length >= 4) {
          region.x = nums[0] || 0
          region.y = nums[1] || 0
          region.width = nums[2] || 0
          region.height = nums[3] || 0
        }
        else if (key === 'xy' && nums.length >= 2) {
          region.x = nums[0] || 0
          region.y = nums[1] || 0
        }
        else if (key === 'size' && nums.length >= 2) {
          region.width = nums[0] || 0
          region.height = nums[1] || 0
        }
        else if (key === 'rotate') {
          region.rotate = value === 'true' ? 90 : Number.parseInt(value, 10) || 0
        }
      }
    }
  }
  flushRegion()
  return pages
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

async function fetchJsonSafely(url: string): Promise<Record<string, unknown> | undefined> {
  const response = await fetch(url)
  if (!response.ok)
    return undefined
  return asRecord(await response.json())
}

function drawAtlasRegionCanvas(
  canvas: HTMLCanvasElement,
  image: HTMLImageElement,
  page: SpineAtlasPage,
  selectedRegion: string,
): void {
  const texW = image.naturalWidth || page.width || 512
  const texH = image.naturalHeight || page.height || 512
  const scale = Math.min(1, 240 / Math.max(texW, texH))
  canvas.width = Math.max(1, Math.round(texW * scale))
  canvas.height = Math.max(1, Math.round(texH * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx)
    return
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
  for (const region of page.regions) {
    const w = region.rotate === 90 || region.rotate === 270 ? region.height : region.width
    const h = region.rotate === 90 || region.rotate === 270 ? region.width : region.height
    const active = region.name === selectedRegion
    ctx.strokeStyle = active ? '#ffb84d' : 'rgba(88, 166, 255, 0.55)'
    ctx.lineWidth = active ? 2 : 1
    ctx.strokeRect(region.x * scale, region.y * scale, w * scale, h * scale)
    if (active) {
      ctx.fillStyle = 'rgba(255, 184, 77, 0.2)'
      ctx.fillRect(region.x * scale, region.y * scale, w * scale, h * scale)
    }
  }
}

export async function mountModelAssetPreview(options: {
  container: HTMLElement
  bridge: EditorBridge
  root: string
  entry: EditorFileEntry
  entries: readonly EditorFileEntry[]
  isActive: () => boolean
  statusSummary: (summary: string) => void
}): Promise<void> {
  const { container, bridge, root, entry, entries, isActive, statusSummary } = options
  const lower = entry.path.toLowerCase()
  const directory = parentDir(entry.path)
  const entrySet = new Set(entries.map(item => item.path))

  function findSibling(extension: '.model3.json' | '.atlas') {
    const stem = entry.path.slice(0, entry.path.lastIndexOf('.'))
    const siblings = entries.filter(item => parentDir(item.path) === directory && item.path.toLowerCase().endsWith(extension))
    return siblings.find(item => item.path.slice(0, -extension.length) === stem) ?? (siblings.length === 1 ? siblings[0] : undefined)
  }

  const renderLive2DModelJson = async (modelPath: string) => {
    const modelUrl = await bridge.assetUrl(root, modelPath, false)
    const json = await fetchJsonSafely(modelUrl)
    if (!isActive() || !json)
      return
    const refs = asRecord(json.FileReferences)
    const textures = (Array.isArray(refs?.Textures) ? refs.Textures : [])
      .filter((item): item is string => typeof item === 'string')
      .map(rel => resolveRelative(parentDir(modelPath), rel))
      .filter(texPath => entrySet.has(texPath))
    const expressions = (Array.isArray(refs?.Expressions) ? refs.Expressions : [])
      .map(item => asRecord(item)?.Name)
      .filter((name): name is string => typeof name === 'string')
    const motions = Object.keys(asRecord(refs?.Motions) ?? {})
    const firstTex = textures[0]
    const texUrl = firstTex ? await bridge.assetUrl(root, firstTex, false).catch(() => undefined) : undefined
    if (!isActive())
      return
    statusSummary(`Live2D v${String(json.Version ?? 3)}，${textures.length} 贴图，${expressions.length} 表情，${motions.length} 动作组`)
    render(html`
      <div class="asset-model-preview">
        ${texUrl ? html`<img src=${texUrl} alt=${entry.path}>` : unsafeHTML(icon('model'))}
        <div class="asset-model-tags">
          <span>Cubism v${String(json.Version ?? 3)}</span>
          <span>${textures.length} 贴图</span>
          <span>${expressions.length} 表情</span>
          <span>${motions.length} 动作组</span>
        </div>
        ${motions.length ? html`<div class="asset-model-chips">${motions.map(m => html`<span>${m}</span>`)}</div>` : ''}
      </div>
    `, container)
  }

  const renderSpineAtlas = async (atlasPath: string, skeletonJson?: Record<string, unknown>) => {
    const atlasUrl = await bridge.assetUrl(root, atlasPath, false)
    const response = await fetch(atlasUrl)
    if (!response.ok || !isActive())
      return
    const pages = parseSpineAtlasPages(await response.text())
    if (!isActive())
      return
    const page = pages[0]
    const pagePath = page ? resolveRelative(parentDir(atlasPath), page.name) : ''
    const totalRegions = pages.reduce((sum, item) => sum + item.regions.length, 0)
    const animNames = Object.keys(asRecord(skeletonJson?.animations) ?? {})
    const header = asRecord(skeletonJson?.skeleton)
    statusSummary(`Spine${typeof header?.spine === 'string' ? ` ${header.spine}` : ''}，${pages.length} 图集页，${totalRegions} 区域`)

    let selectedRegion = ''
    let loadedImage: HTMLImageElement | undefined
    const canvas = element<HTMLCanvasElement>(html`<canvas class="asset-model-canvas"></canvas>`)
    const chipsHost = element<HTMLDivElement>(html`<div class="asset-model-chips"></div>`)
    const renderChips = () => {
      if (!page)
        return
      render(html`${page.regions.slice(0, 18).map(region => html`
        <button type="button" class=${region.name === selectedRegion ? 'is-selected' : ''} @click=${() => {
          selectedRegion = selectedRegion === region.name ? '' : region.name
          renderChips()
          if (loadedImage && page)
            drawAtlasRegionCanvas(canvas, loadedImage, page, selectedRegion)
        }}>${region.name}</button>
      `)}`, chipsHost)
    }

    render(html`
      <div class="asset-model-preview">
        ${page && entrySet.has(pagePath) ? canvas : unsafeHTML(icon('model'))}
        <div class="asset-model-tags">
          ${typeof header?.spine === 'string' ? html`<span>Spine ${header.spine}</span>` : ''}
          <span>${pages.length} 图集页</span>
          <span>${totalRegions} 区域</span>
          ${animNames.length ? html`<span>${animNames.length} 动画</span>` : ''}
        </div>
        ${chipsHost}
      </div>
    `, container)
    renderChips()

    if (page && entrySet.has(pagePath)) {
      const texUrl = await bridge.assetUrl(root, pagePath, false).catch(() => undefined)
      if (!texUrl || !isActive())
        return
      const img = new Image()
      img.onload = () => {
        if (!isActive())
          return
        loadedImage = img
        drawAtlasRegionCanvas(canvas, img, page, selectedRegion)
      }
      img.src = texUrl
    }
  }

  try {
    if (lower.endsWith('.moc3')) {
      const url = await bridge.assetUrl(root, entry.path, false)
      const response = await fetch(url, { headers: { Range: 'bytes=0-63' } })
      if (!response.ok)
        return
      const header = parseMoc3Header(await response.arrayBuffer())
      if (!isActive())
        return
      const sibling = header.valid && findSibling('.model3.json')
      statusSummary(`Live2D MOC3 v${header.version ?? '?'}，${header.valid ? '魔数校验通过' : '无效头'}`)
      if (sibling) {
        await renderLive2DModelJson(sibling.path)
        return
      }
      render(html`<div class="asset-model-preview">${unsafeHTML(icon('model'))}<div class="asset-model-tags"><span>${header.valid ? `MOC3 v${header.version}` : '无效 MOC3'}</span></div></div>`, container)
      return
    }
    if (lower.endsWith('.model3.json')) {
      await renderLive2DModelJson(entry.path)
      return
    }
    if (lower.endsWith('.atlas')) {
      await renderSpineAtlas(entry.path)
      return
    }
    if (lower.endsWith('.skel')) {
      const url = await bridge.assetUrl(root, entry.path, false)
      const res = await fetch(url, { headers: { Range: 'bytes=0-128' } })
      if (!res.ok)
        return
      const bytes = await res.arrayBuffer()
      if (!isActive())
        return
      const siblingAtlas = findSibling('.atlas')
      if (siblingAtlas) {
        await renderSpineAtlas(siblingAtlas.path)
        return
      }
      statusSummary(`Spine Binary (${bytes.byteLength} B 头读取)`)
      render(html`<div class="asset-model-preview">${unsafeHTML(icon('model'))}<div class="asset-model-tags"><span>Spine .skel</span></div></div>`, container)
      return
    }
    if (lower.endsWith('.json')) {
      const siblingAtlas = findSibling('.atlas')
      const url = await bridge.assetUrl(root, entry.path, false)
      const json = await fetchJsonSafely(url)
      if (!isActive())
        return
      if (siblingAtlas && (json?.skeleton || json?.animations)) {
        await renderSpineAtlas(siblingAtlas.path, json)
        return
      }
      statusSummary(`Live2D/Spine JSON (${Object.keys(json ?? {}).length} 个字段)`)
      render(html`<div class="asset-model-preview">${unsafeHTML(icon('model'))}<div class="asset-model-tags"><span>JSON 元数据</span></div></div>`, container)
    }
  }
  catch {
    if (isActive())
      render(unsafeHTML(icon('model')), container)
  }
}

export async function mountStandaloneModelPreview(
  stage: HTMLElement,
  options: { source: string, name: string },
): Promise<boolean> {
  const lower = options.name.toLowerCase()
  const binary = lower.endsWith('.moc3') || lower.endsWith('.skel')
  const response = await fetch(options.source, binary ? { headers: { Range: 'bytes=0-63' } } : undefined)
  if (!response.ok)
    return false
  if (binary) {
    const buffer = await response.arrayBuffer()
    const size = Number(response.headers.get('Content-Range')?.split('/')[1] ?? buffer.byteLength)
    const header = lower.endsWith('.moc3') ? parseMoc3Header(buffer) : undefined
    render(html`
      <div class="asset-model-popout">
        <div class="asset-model-tags">
          <span>${lower.endsWith('.moc3') ? `MOC3${header?.version ? ` v${header.version}` : ''}` : 'Spine .skel'}</span>
          <span>${size.toLocaleString()} bytes</span>
          ${header ? html`<span>${header.valid ? 'MOC3 校验通过' : '非标准头'}</span>` : ''}
        </div>
      </div>
    `, stage)
    return true
  }
  const text = await response.text()
  const lines = lower.endsWith('.atlas')
    ? `${parseSpineAtlasPages(text).length} 个图集页`
    : '模型 JSON'
  render(html`
    <div class="asset-model-popout">
      <div class="asset-model-tags"><span>${options.name}</span><span>${lines}</span></div>
      <pre class="asset-model-pre">${text.slice(0, 16000)}</pre>
    </div>
  `, stage)
  return true
}
