import type { CocosHostSpriteFilter } from './index'

const SVG = 'http://www.w3.org/2000/svg'
let serial = 0

/**
 * Paints the `<video>` that Creator puts below the canvas on the Web, where no
 * material or camera reaches it. The browser filters it like any CSS box.
 */
export function createDomVideoPaint(video: () => HTMLVideoElement | null | undefined) {
  let svg: SVGSVGElement | undefined
  let filter: Readonly<CocosHostSpriteFilter> = {}
  let around = { opacity: 1, blur: 0 }

  function colorMatrices(element: HTMLVideoElement, matrices: NonNullable<CocosHostSpriteFilter['color']>): string {
    if (!svg) {
      svg = element.ownerDocument.createElementNS(SVG, 'svg')
      svg.setAttribute('style', 'position:absolute;width:0;height:0')
      const node = svg.appendChild(element.ownerDocument.createElementNS(SVG, 'filter'))
      node.id = `qua-video-filter-${++serial}`
      // CSS filters work on sRGB colors, and the picture does not grow.
      for (const [name, value] of Object.entries({ 'color-interpolation-filters': 'sRGB', 'x': '0', 'y': '0', 'width': '1', 'height': '1' }))
        node.setAttribute(name, value)
    }
    if (!svg.parentNode)
      (element.parentNode ?? element.ownerDocument.body).appendChild(svg)
    const node = svg.firstElementChild!
    while (node.childElementCount > matrices.length)
      node.lastElementChild!.remove()
    matrices.forEach((rows, i) => {
      const step = node.children[i] ?? node.appendChild(element.ownerDocument.createElementNS(SVG, 'feColorMatrix'))
      step.setAttribute('values', `${rows.map(([r, g, b, offset]) => `${r} ${g} ${b} 0 ${offset}`).join(' ')} 0 0 0 1 0`)
    })
    return `url(#${node.id})`
  }

  function paint(): void {
    const element = video()
    if (!element?.style)
      return
    const amounts = { brightness: filter.brightness, contrast: filter.contrast, saturate: filter.saturate, grayscale: filter.grayscale, sepia: filter.sepia }
    const blur = Math.hypot(filter.blur ?? 0, around.blur)
    element.style.opacity = String(around.opacity)
    element.style.filter = [
      ...Object.entries(amounts).filter(([, value]) => value !== undefined).map(([name, value]) => `${name}(${value})`),
      ...(filter.hueRotate ? [`hue-rotate(${filter.hueRotate}deg)`] : []),
      ...(filter.color?.length ? [colorMatrices(element, filter.color)] : []),
      ...(blur > 0 ? [`blur(${blur}px)`] : []),
    ].join(' ')
  }

  return {
    /** Creator can make the element after it is asked to play. */
    paint,
    setFilter(next: Readonly<CocosHostSpriteFilter> | undefined) {
      filter = next ?? {}
      paint()
    },
    surround(opacity: number, blur: number) {
      if (opacity === around.opacity && blur === around.blur)
        return
      around = { opacity, blur }
      paint()
    },
    dispose() {
      svg?.remove()
    },
  }
}
