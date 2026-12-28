import type { NativeUiSurfaceNodeProjection as Node, NativeUiSurfaceRect as Rect } from '@quajs/quaui/runtime'
import { nativeUiRangeFraction, nativeUiRangePosition } from '@quajs/quaui/runtime'

const paper = '#f5f3eb'
const sheet = '#fffdf7'
const ink = '#29453f'
const sea = '#42796e'
const line = '#c7d2c5'
const rect = (x: number, y: number, width: number, height: number): Rect => ({ x, y, width, height })

/**
 * Product layout of the official settings controls. Every value/option and
 * intent still comes from the settings plugin; this holds no preference state.
 */
export function layoutDemoSettings(root: Node, width: number, height: number): Node {
  const nodes = new Map<string, Node>()
  const collect = (node: Node) => {
    nodes.set(node.id, node)
    node.children?.forEach(collect)
  }
  collect(root)
  const fields = new Map([...nodes.values()].filter(n => n.id.startsWith('settings-field-')).map(n => [n.id.split('-').at(-1), n]))
  const selectors = ['outputDevice', 'spatialOutputProfile'].filter(key => fields.has(key))
  const gains = ['masterGainDb', 'bgmGainDb', 'voiceGainDb', 'sfxGainDb', 'ambientGainDb'].filter(key => fields.has(key))
  const audio = selectors.length + gains.length > 0
  const panelWidth = audio ? 1580 : 1360
  const panelHeight = 796.15
  const px = (width - panelWidth) / 2
  const py = (height - panelHeight) / 2
  const left = px + 53
  const top = py + 45
  const content = panelWidth - 106
  const firstWidth = audio ? 468 : (content - 48) * 1.12 / 2.12
  const secondWidth = audio ? 350 : content - 48 - firstWidth
  const secondX = left + firstWidth + 48
  const textStyle = (fontSize: number, lineHeight: number, color = ink) => ({ fontFamily: ['Noto Sans'], fontSize, lineHeight, color, letterSpacing: 0 })
  const make = (source: Node, bounds: Rect, style: Node['style'], text = source.text, children?: Node[]): Node => ({
    ...source,
    bounds,
    style,
    text,
    children,
    stateStyles: source.stateStyles
      ? Object.fromEntries(Object.keys(source.stateStyles).map(key => [key, { bounds, style: { borderColor: sea, backgroundColor: '#e3ebe2' } }]))
      : undefined,
  })
  const get = (id: string) => {
    const node = nodes.get(id)
    if (!node)
      throw new Error(`Missing demo settings projection ${id}`)
    return node
  }
  const named = (id: string, bounds: Rect, style: Node['style'], text?: string, children?: Node[]) => make(get(id), bounds, style, text, children)
  const divider = (id: string, bounds: Rect): Node => ({ id, kind: 'Divider', bounds, visible: true, style: { backgroundColor: line } })
  const group = (key: string, label: string, x: number, y: number, w: number): Node[] => [
    { id: `demo-settings-group-${key}`, kind: 'Text', bounds: rect(x + 16, y + 8, w - 32, 29), text: label, visible: true, style: textStyle(19, 29, sea) },
    divider(`demo-settings-group-${key}-line`, rect(x, y + 49, w, 1)),
  ]
  const field = (key: string, x: number, y: number, w: number, h: number, description?: string): Node => {
    const source = fields.get(key)
    if (!source)
      throw new Error(`Missing settings field ${key}`)
    const id = source.id
    const gain = key.endsWith('GainDb')
    const output = key === 'outputDevice' || key === 'spatialOutputProfile'
    const inset = gain || output ? 112 : 0
    const innerX = x + 16 + inset
    const innerWidth = w - 32 - inset
    const children: Node[] = [
      make(get(`${id}-label`), rect(x + 16, y + (inset ? (h - 34.5) / 2 : 22), inset || innerWidth, 34.5), textStyle(inset ? 21 : 23, 34.5)),
      divider(`${id}-divider`, rect(x, y + h - 1, w, 1)),
    ]
    if (description)
      children.push({ id: `${id}-description`, kind: 'Text', bounds: rect(innerX, y + 64.5, innerWidth, 28.05), text: description, visible: true, style: textStyle(17, 28.05, '#61736b'), provenance: source.provenance })
    const cy = y + (inset ? (h - (output ? 60 : 48)) / 2 : description ? 112.55 : 76.5)
    const slider = nodes.get(`${id}-slider-control`)
    const select = nodes.get(`${id}-select`)
    const toggle = nodes.get(`${id}-switch-track`)
    if (slider?.control?.kind === 'range') {
      const position = nativeUiRangePosition(slider.control)
      const value = gain ? `${position} dB` : key === 'textSpeedCps' ? `每秒 ${Math.round(position)} 字` : `${(position / 1000).toFixed(1)} 秒`
      const progress = nativeUiRangeFraction(slider.control)
      const outputWidth = gain ? 90 : 116
      const tw = innerWidth - outputWidth - 26
      const tx = innerX + (tw - 23) * progress + 11.5
      const ty = cy + 24
      children.push(make(slider, rect(innerX + 11.5, cy + 3, tw - 23, 42), { backgroundColor: 'transparent' }, undefined, [
        named(`${id}-slider-track`, rect(innerX, ty - 2.5, tw, 5), { backgroundColor: line, borderRadius: 3 }),
        named(`${id}-slider-progress`, rect(innerX, ty - 2.5, tw * progress, 5), { backgroundColor: sea, borderRadius: 3 }),
        named(`${id}-slider-thumb-halo`, rect(tx - 12.5, ty - 12.5, 25, 25), { backgroundColor: paper, borderColor: sea, borderWidth: 1, borderRadius: 13 }),
        named(`${id}-slider-thumb`, rect(tx - 11.5, ty - 11.5, 23, 23), { backgroundColor: sea, borderColor: paper, borderWidth: 4, borderRadius: 12 }),
      ]))
      // A Text leaf cannot paint its own CSS box; preserve the value part id
      // for optimistic feedback and put its paper field in a separate panel.
      children.push({ id: `${id}-output-box`, kind: 'Panel', bounds: rect(innerX + innerWidth - outputWidth, cy, outputWidth, 48), visible: true, style: { backgroundColor: sheet, borderColor: line, borderWidth: 1, borderRadius: 3 } })
      children.push(named(`${id}-value`, rect(innerX + innerWidth - outputWidth, cy + 10, outputWidth, 27), { ...textStyle(18, 27), textAlign: 'center' }, value))
    }
    else if (select?.control?.kind === 'select') {
      const options = select.control.options.map(o => ({ ...o, label: key === 'skipMode'
        ? (/all|全部/i.test(o.label) ? '全部文字' : '仅已读文字')
        : key === 'frameRateLimit' ? (Number.isFinite(Number.parseInt(o.label)) ? `${Number.parseInt(o.label)} 帧` : '跟随显示器') : o.label }))
      const selected = options[select.control.selectedIndex]?.label ?? ''
      children.push(make({ ...select, control: { ...select.control, options } }, rect(innerX, cy, innerWidth, 60), { backgroundColor: sheet, borderColor: '#b8c9bd', borderWidth: 1, borderRadius: 5 }, undefined, [
        named(`${id}-select-value`, rect(innerX + 20, cy + 13, innerWidth - 86, 33), { ...textStyle(output ? 18 : 22, 33), whiteSpace: 'nowrap', textOverflow: 'ellipsis' }, selected),
        named(`${id}-select-chevron`, rect(innerX + innerWidth - 39, cy + 26, 13, 8), { backgroundColor: sea }),
      ]))
    }
    else if (toggle?.control?.kind === 'switch') {
      const on = toggle.control.selectedIndex === 1
      children.push(make(toggle, rect(innerX, cy + 9, 60, 30), { backgroundColor: on ? sea : '#94a298', borderRadius: 20 }))
      children.push(named(`${id}-switch-thumb`, rect(innerX + (on ? 34 : 4), cy + 13, 22, 22), { backgroundColor: sheet, borderRadius: 11 }))
      children.push(named(`${id}-value`, rect(innerX + 78, cy + 9, 48, 30), textStyle(20, 30), on ? '开' : '关'))
    }
    return make(source, rect(x, y, w, h), {}, undefined, children)
  }
  const contentY = top + 95
  const body: Node[] = [
    ...group('flowControl', '阅读', left, contentY, firstWidth),
    field('textSpeedCps', left, contentY + 50, firstWidth, 183.05, '点击可显示整句，再次点击继续。'),
    field('autoAdvanceDelayMs', left, contentY + 233.05, firstWidth, 183.05, '显示整句后，到下一句的等待时间。'),
    field('skipMode', left, contentY + 416.1, firstWidth, 195.05, '遇到选项时停止。'),
    ...group('interaction', '操作', secondX, contentY, secondWidth),
    field('locale', secondX, contentY + 50, secondWidth, 159),
    field('confirmBeforeQuit', secondX, contentY + 209, secondWidth, 147),
    ...group('display', '显示', secondX, contentY + 392.062, secondWidth),
    field('frameRateLimit', secondX, contentY + 442.062, secondWidth, 159),
  ]
  if (audio) {
    const x = secondX + secondWidth + 48
    const w = left + content - x
    const row = Math.min(102, (574 - selectors.length * 90) / Math.max(1, gains.length))
    body.push(
      ...group('audio', '声音', x, contentY, w),
      ...selectors.map((key, index) => field(key, x, contentY + 50 + index * 90, w, 90)),
      ...gains.map((key, index) => field(key, x, contentY + 50 + selectors.length * 90 + index * row, w, row)),
    )
  }
  return { ...root, children: [
    named('settings-backdrop', rect(0, 0, width, height), { backgroundColor: '#183b344d', backdropFilter: { blurRadius: 12 } }),
    named('settings-panel', rect(px, py, panelWidth, panelHeight), { backgroundColor: paper, backgroundImage: { assetType: 'images', assetName: 'ui/paper-grain.png' }, backgroundSize: 'none', backgroundPosition: { x: 0, y: 0 }, borderColor: line, borderWidth: 1, borderRadius: 4, boxShadow: { offsetX: 0, offsetY: 18, blurRadius: 64, spreadRadius: 0, color: '#102e2926', inset: false } }, undefined, [
      named('settings-title', rect(left, top, content - 220, 54), { fontFamily: ['Noto Serif'], fontSize: 40, lineHeight: 54, fontWeight: 500, letterSpacing: 0.8, color: ink }, '设置'),
      named('settings-reset-all', rect(left + content - 226, top, 132, 52), { ...textStyle(19, 28.5, '#61736b'), textAlign: 'center' }, '恢复默认'),
      named('settings-close', rect(left + content - 80, top, 80, 52), { ...textStyle(19, 28.5), textAlign: 'center', borderColor: line, borderWidth: 1, borderRadius: 3 }, '关闭'),
      divider('settings-header-divider', rect(left, top + 80, content, 1)),
      ...body,
    ]),
  ] }
}
