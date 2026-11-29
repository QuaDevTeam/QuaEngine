import type { BackgroundMaskProjection } from '@quajs/render-core'

export function surface(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(width)
  canvas.height = Math.ceil(height)
  return canvas
}

function length(value: string | undefined, extent: number): number | undefined {
  if (!value || value === 'auto')
    return undefined
  const n = Number.parseFloat(value)
  if (!Number.isFinite(n))
    return undefined
  return value.endsWith('%') ? extent * n / 100 : n
}

function offset(value: string, available: number): number {
  const [edge, inset] = value.split(' ')
  const n = length(inset, available) ?? 0
  switch (edge) {
    case 'left': case 'top': return n
    case 'right': case 'bottom': return available - n
    case 'center': return available / 2
    default: return length(edge, available) ?? available / 2
  }
}

/** Bake the static raster mask once, including transparent gaps between tiles. */
export function prepareMask(image: HTMLImageElement, style: Readonly<BackgroundMaskProjection>, width: number, height: number): HTMLCanvasElement {
  const output = surface(width, height)
  const ctx = output.getContext('2d')!
  const natural = [image.naturalWidth, image.naturalHeight] as const
  const area = [width, height] as const
  const size = style.size ?? 'cover'
  const css = document.createElement('div').style
  css.backgroundPosition = style.position ?? 'center'
  const axes = [css.backgroundPositionX, css.backgroundPositionY]
  const repeat = style.repeat === 'repeat-x'
    ? ['repeat', 'no-repeat']
    : style.repeat === 'repeat-y' ? ['no-repeat', 'repeat'] : (style.repeat ?? 'no-repeat').split(/\s+/)
  repeat[1] ??= repeat[0]!
  const [sx, sy] = size.trim().split(/\s+/)
  const w = length(sx, width)
  const h = length(sy, height)
  let tile: number[]
  if (size === 'cover' || size === 'contain') {
    const ratios = [width / natural[0], height / natural[1]]
    const scale = size === 'cover' ? Math.max(...ratios) : Math.min(...ratios)
    tile = natural.map(v => v * scale)
  }
  else {
    tile = [w ?? (h === undefined ? natural[0] : h * natural[0] / natural[1]), h ?? (w === undefined ? natural[1] : w * natural[1] / natural[0])]
  }
  if (tile.some(v => !(v > 0)) || !width || !height)
    return output
  const start = tile.map((v, i) => offset(axes[i]!, area[i]! - v))
  const auto = [sx === 'auto', sy === undefined || sy === 'auto']
  for (const i of [0, 1] as const) {
    if (repeat[i] === 'round') {
      const before = tile[i]!
      tile[i] = area[i] / Math.max(1, Math.round(area[i] / before))
      const other = 1 - i
      if (size !== 'cover' && size !== 'contain' && auto[other] && repeat[other] !== 'round')
        tile[other] = tile[other]! * tile[i]! / before
    }
  }
  const period = [...tile]
  const repeats = repeat.map((mode, i) => {
    if (mode !== 'space')
      return mode !== 'no-repeat'
    const count = Math.floor(area[i]! / tile[i]!)
    if (count < 2)
      return false
    start[i] = 0
    period[i] = (area[i]! - tile[i]!) / (count - 1)
    return true
  })
  const first = start.map((v, i) => repeats[i] ? v - Math.ceil(v / period[i]!) * period[i]! : v)
  const count = first.map((v, i) => repeats[i] ? Math.max(0, Math.ceil((area[i]! - v) / period[i]!)) : 1)
  if (!repeats.some(Boolean) || (repeat.includes('space') && count[0]! * count[1]! <= 1024)) {
    // A CSS tile clamps its own edge texels before clipping to its tile box.
    for (let y = 0; y < count[1]!; y++) {
      for (let x = 0; x < count[0]!; x++) {
        ctx.drawImage(image, first[0]! + x * period[0]!, first[1]! + y * period[1]!, tile[0]!, tile[1]!)
      }
    }
  }
  else {
    // Bound work for extremely small (including subpixel) authored repeats.
    const cell = surface(natural[0] * period[0]! / tile[0]!, natural[1] * period[1]! / tile[1]!)
    cell.getContext('2d')!.drawImage(image, 0, 0, cell.width * tile[0]! / period[0]!, cell.height * tile[1]! / period[1]!)
    const mode = repeats[0] ? (repeats[1] ? 'repeat' : 'repeat-x') : 'repeat-y'
    const pattern = ctx.createPattern(cell, mode)!
    pattern.setTransform(new DOMMatrix().translate(start[0], start[1]).scale(period[0]! / cell.width, period[1]! / cell.height))
    ctx.fillStyle = pattern
    ctx.fillRect(0, 0, width, height)
  }
  if (style.mode === 'luminance') {
    const pixels = ctx.getImageData(0, 0, output.width, output.height)
    for (let i = 0; i < pixels.data.length; i += 4) {
      const rgb = pixels.data
      rgb[i + 3] = rgb[i + 3]! * (0.2125 * rgb[i]! + 0.7154 * rgb[i + 1]! + 0.0721 * rgb[i + 2]!) / 255
    }
    ctx.putImageData(pixels, 0, 0)
  }
  return output
}
