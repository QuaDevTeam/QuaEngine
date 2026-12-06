import type { ViewBackgroundLayerProjection, ViewBackgroundProjection } from '@quajs/render-core'
import { backgroundFilterValue } from '../../projection'
import { prepareMask, surface } from './mask'

type PictureStyle = Readonly<ViewBackgroundProjection | ViewBackgroundLayerProjection>
type Media = HTMLImageElement | HTMLVideoElement
export type Paint = (ctx: CanvasRenderingContext2D) => void

/** Resolve percentages and transform-origin in the same CSS containing box as the live DOM. */
function measure(style: PictureStyle, width: number, height: number) {
  const parent = document.createElement('div')
  const box = document.createElement('div')
  Object.assign(parent.style, { position: 'fixed', visibility: 'hidden', contain: 'strict', width: `${width}px`, height: `${height}px` })
  const cssSize = (v: string | number | undefined) => typeof v === 'number' ? `${v}px` : v ?? '100%'
  Object.assign(box.style, { position: 'absolute', width: cssSize(style.width), height: cssSize(style.height), transformOrigin: style.origin ?? 'center', filter: backgroundFilterValue(style.composition?.filter) })
  parent.append(box)
  document.documentElement.append(parent)
  try {
    const css = getComputedStyle(box)
    const [ox, oy] = css.transformOrigin.split(' ').map(Number.parseFloat)
    const matrix = new DOMMatrix().translate((style.x ?? 0) + ox!, (style.y ?? 0) + oy!).scale(style.scale ?? 1).rotate(style.rotation ?? 0).translate(-ox!, -oy!)
    return { width: Number.parseFloat(css.width), height: Number.parseFloat(css.height), matrix, filter: css.filter }
  }
  finally { parent.remove() }
}

type Box = ReturnType<typeof measure>
interface Bounds { x: number, y: number, width: number, height: number }
interface Drawable { bounds: Bounds, paint: Paint }

function union(boxes: Bounds[]): Bounds {
  if (!boxes.length)
    return { x: 0, y: 0, width: 0, height: 0 }
  const x = Math.floor(Math.min(...boxes.map(b => b.x)))
  const y = Math.floor(Math.min(...boxes.map(b => b.y)))
  return { x, y, width: Math.ceil(Math.max(...boxes.map(b => b.x + b.width))) - x, height: Math.ceil(Math.max(...boxes.map(b => b.y + b.height))) - y }
}

function transformed(rect: Bounds, matrix: DOMMatrix): Bounds {
  return union([rect.x, rect.x + rect.width].flatMap(x => [rect.y, rect.y + rect.height].map((y) => {
    const p = matrix.transformPoint({ x, y })
    return { x: p.x, y: p.y, width: 0, height: 0 }
  })))
}

function intersect(a: Bounds, b: Bounds): Bounds {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  return { x, y, width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x), height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y) }
}

// CSS filters operate in local units and can paint beyond the element border.
function filterBounds(box: Bounds, filter: string): Bounds {
  const pad = Math.ceil(3 * Number(/blur\(([-.\d]+)px\)/.exec(filter)?.[1] ?? 0))
  const base = { x: box.x - pad, y: box.y - pad, width: box.width + pad * 2, height: box.height + pad * 2 }
  const shadow = /drop-shadow\((.*)\)/.exec(filter)?.[1]
  if (!shadow)
    return base
  const [dx = 0, dy = 0, sigma = 0] = [...shadow.matchAll(/([-.\d]+)px/g)].map(match => Number(match[1]))
  const spread = Math.ceil(3 * sigma)
  return union([base, { x: base.x + dx - spread, y: base.y + dy - spread, width: base.width + spread * 2, height: base.height + spread * 2 }])
}

function painter(style: PictureStyle, box: Box, content: Bounds, draw: Paint, maskImage: Media | undefined, group: boolean, viewport: Bounds): Drawable {
  const border = { x: 0, y: 0, width: box.width, height: box.height }
  const masked = maskImage instanceof HTMLImageElement && style.composition?.mask
  const bounds = transformed(masked ? border : filterBounds(content, box.filter), box.matrix)
  const visible = intersect(bounds, viewport)
  if (!visible.width || !visible.height || style.scale === 0)
    return { bounds: visible, paint() {} }
  const opacity = style.opacity ?? 1
  const blend = style.composition?.blendMode ?? 'normal'
  const isolate = masked || box.filter !== 'none' || (group && (opacity !== 1 || blend !== 'normal'))
  let composite = draw
  if (isolate) {
    const localViewport = transformed(visible, box.matrix.inverse())
    const output = intersect(masked ? border : filterBounds(content, box.filter), localViewport)
    // Keep nearby source pixels that a blur or displaced shadow brings into view.
    const margin = filterBounds({ x: 0, y: 0, width: 0, height: 0 }, box.filter)
    const sourceBox = intersect(content, {
      x: output.x - (margin.x + margin.width),
      y: output.y - (margin.y + margin.height),
      width: output.width + margin.width,
      height: output.height + margin.height,
    })
    if (!sourceBox.width || !sourceBox.height)
      return { bounds: visible, paint() {} }
    const source = surface(sourceBox.width, sourceBox.height)
    const local = source.getContext('2d')!
    const result = masked || box.filter !== 'none' ? surface(output.width, output.height) : undefined
    const mask = masked ? prepareMask(maskImage, masked, box.width, box.height) : undefined
    composite = (ctx) => {
      local.clearRect(0, 0, source.width, source.height)
      local.save()
      local.translate(-sourceBox.x, -sourceBox.y)
      draw(local)
      local.restore()
      if (!result) {
        ctx.drawImage(source, sourceBox.x, sourceBox.y)
        return
      }
      const f = result.getContext('2d')!
      f.clearRect(0, 0, result.width, result.height)
      f.save()
      f.filter = box.filter
      f.drawImage(source, sourceBox.x - output.x, sourceBox.y - output.y)
      f.restore()
      if (mask) {
        f.save()
        f.globalCompositeOperation = 'destination-in'
        f.drawImage(mask, -output.x, -output.y)
        f.restore()
      }
      ctx.drawImage(result, output.x, output.y)
    }
  }
  return { bounds: visible, paint(ctx) {
    ctx.save()
    const m = box.matrix
    ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f)
    ctx.globalAlpha *= opacity
    if (blend !== 'normal')
      ctx.globalCompositeOperation = blend as GlobalCompositeOperation
    composite(ctx)
    ctx.restore()
  } }
}

interface LayerSource {
  layer: Readonly<ViewBackgroundLayerProjection>
  image: Media
  mask?: Media
  video?: () => HTMLVideoElement | undefined
}

export function preparePicture(root: Readonly<ViewBackgroundProjection> | undefined, sources: LayerSource[], rootMask: Media | undefined, width: number, height: number): () => HTMLCanvasElement {
  const output = surface(width, height)
  const ctx = output.getContext('2d')!
  const stage = { x: 0, y: 0, width, height }
  const box = root ? measure(root, width, height) : undefined
  // Children may paint outside the root box. Only the stage and an explicit mask clip them.
  const localViewport = box && root?.scale !== 0 ? transformed(stage, box.matrix.inverse()) : stage
  const margin = filterBounds({ x: 0, y: 0, width: 0, height: 0 }, box?.filter ?? 'none')
  const viewport = { x: localViewport.x - margin.x - margin.width, y: localViewport.y - margin.y - margin.height, width: localViewport.width + margin.width, height: localViewport.height + margin.height }
  const layers = sources.filter(({ layer }) => layer.visible !== false)
    .sort((a, b) => (a.layer.zIndex ?? 0) - (b.layer.zIndex ?? 0))
    .map(({ layer, image, mask, video }) => {
      const rect = measure(layer, box?.width ?? width, box?.height ?? height)
      const iw = image instanceof HTMLVideoElement ? image.videoWidth : image.naturalWidth
      const ih = image instanceof HTMLVideoElement ? image.videoHeight : image.naturalHeight
      const fit = layer.fit ?? 'cover'
      const scale = fit === 'none'
        ? 1
        : fit === 'cover'
          ? Math.max(rect.width / iw, rect.height / ih)
          : Math.min(rect.width / iw, rect.height / ih, fit === 'scale-down' ? 1 : Infinity)
      const w = fit === 'fill' ? rect.width : iw * scale
      const h = fit === 'fill' ? rect.height : ih * scale
      const border = { x: 0, y: 0, width: rect.width, height: rect.height }
      return painter(layer, rect, border, (local) => {
        local.save()
        local.beginPath()
        local.rect(0, 0, rect.width, rect.height)
        local.clip()
        const drawable = video?.() ?? image
        local.drawImage(drawable instanceof HTMLVideoElement ? (drawable as { __quaQualixCanvas?: HTMLCanvasElement }).__quaQualixCanvas ?? drawable : drawable, (rect.width - w) / 2, (rect.height - h) / 2, w, h)
        local.restore()
      }, mask, false, viewport)
    })
  const paintLayers: Paint = local => layers.forEach(layer => layer.paint(local))
  const paint = root && box ? painter(root, box, union(layers.map(l => l.bounds)), paintLayers, rootMask, true, stage).paint : paintLayers
  return () => {
    ctx.clearRect(0, 0, width, height)
    paint(ctx)
    return output
  }
}
