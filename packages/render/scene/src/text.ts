import type { NativeUiTextMeasure, NativeQssResolvedStyle as Style, NativeUiSurfaceTextRunProjection as TextRun } from '@quajs/quaui/runtime'
import type { RichTextContent, RichTextStyleProjection, ViewDialogueProjection } from '@quajs/render-core'
import type { SceneHost, SceneHostNode, SceneHostTextMetrics } from '@quajs/scene-host'
import { DEFAULT_FONT_SIZE, estimateTextSize, NORMAL_LINE_HEIGHT } from '@quajs/quaui/runtime'
import { mountSceneText } from '@quajs/quaui/scene'
import { isRichTextDocument } from '@quajs/render-core'

/** Enough for the lines of a few screens. A typewriter adds one for each character. */
const MAX_MEASURED = 4096

interface SceneFonts {
  measure: NativeUiTextMeasure
  measured: Map<string, SceneHostTextMetrics | undefined>
  /** Counts the changes, so text laid out with other fonts can be told apart. */
  revision: number
  listeners: Set<() => void>
}

const fontsByHost = new WeakMap<SceneHost['nodes'], SceneFonts>()

function sceneFonts({ nodes }: SceneHost): SceneFonts {
  let fonts = fontsByHost.get(nodes)
  if (!fonts) {
    const measured: SceneFonts['measured'] = new Map()
    const read = (text: string, style: Style) => {
      const { fontFamily, fontSize = DEFAULT_FONT_SIZE, fontStyle, fontWeight, letterSpacing, lineHeight = fontSize * NORMAL_LINE_HEIGHT } = style
      const hostStyle = { fontFamily: fontFamily?.join(','), fontSize, fontStyle, fontWeight, letterSpacing, lineHeight, wrap: false }
      const key = JSON.stringify([text, hostStyle])
      if (!measured.has(key)) {
        if (measured.size >= MAX_MEASURED)
          measured.clear()
        measured.set(key, nodes.measureText?.(text, hostStyle))
      }
      return measured.get(key)
    }
    const measure: NativeUiTextMeasure = (text, style) => {
      const estimate = estimateTextSize(text, style)
      return { width: read(text, style)?.width ?? estimate.width, height: estimate.height }
    }
    measure.baseline = (style, lineHeight) =>
      read('x', { ...style, lineHeight })?.baseline ?? lineHeight / 2 + (style.fontSize ?? DEFAULT_FONT_SIZE) * 0.3
    fonts = { measure, measured, revision: 0, listeners: new Set() }
    fontsByHost.set(nodes, fonts)
  }
  return fonts
}

/** Measures single lines with the fonts the host draws, or with the shared estimate where it cannot. */
export function sceneTextMeasure(host: SceneHost): NativeUiTextMeasure | undefined {
  return host.nodes.measureText && sceneFonts(host).measure
}

/** Call after a font was added or removed: lines measured before may break elsewhere now. */
export function sceneFontsChanged(host: SceneHost): void {
  if (!host.nodes.measureText)
    return
  const fonts = sceneFonts(host)
  fonts.measured.clear()
  fonts.revision++
  for (const listener of fonts.listeners)
    listener()
}

export function onSceneFontsChanged(host: SceneHost, listener: () => void): () => void {
  const { listeners } = sceneFonts(host)
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** A dialogue style with its lengths resolved. `lineHeightRatio` is a unitless line height, which follows the font size. */
type TextStyle = Style & { fontSize: number, lineHeightRatio?: number }

function resolveLength(value: unknown, fontSize: number): number | undefined {
  if (typeof value === 'number')
    return Number.isFinite(value) ? value : undefined
  const [, amount, unit] = /^\s*(-?[\d.]+)(px|em|%)\s*$/i.exec(typeof value === 'string' ? value : '') ?? []
  const length = Number(amount) * (unit === undefined || unit.toLowerCase() === 'px' ? 1 : unit === '%' ? fontSize / 100 : fontSize)
  return Number.isFinite(length) ? length : undefined
}

function oneOf<T extends string>(value: unknown, ...allowed: T[]): T | undefined {
  return allowed.find(item => item === value)
}

/** The style of a document, block or span inside `parent`, as the native renderer resolves it. */
function inheritTextStyle(parent: TextStyle, own: Readonly<RichTextStyleProjection> = {}): TextStyle {
  const size = resolveLength(own.fontSize, parent.fontSize)
  const fontSize = size !== undefined && size > 0 ? size : parent.fontSize
  const unitless = own.lineHeight === 'normal' ? NORMAL_LINE_HEIGHT : typeof own.lineHeight === 'string' && /^\s*[\d.]+\s*$/.test(own.lineHeight) ? Number(own.lineHeight) : undefined
  const height = resolveLength(own.lineHeight, fontSize)
  const { lineHeight, lineHeightRatio } = unitless !== undefined
    ? { lineHeight: undefined, lineHeightRatio: unitless }
    : height !== undefined ? { lineHeight: height, lineHeightRatio: undefined } : parent
  const weight = Number(own.fontWeight)
  const next = {
    color: own.color || undefined,
    backgroundColor: own.backgroundColor || undefined,
    fontFamily: own.fontFamily ? [own.fontFamily] : undefined,
    fontWeight: own.fontWeight === 'bold' ? 700 : own.fontWeight === 'normal' ? 400 : weight > 0 ? weight : undefined,
    fontStyle: own.fontStyle === 'oblique' ? 'italic' : oneOf(own.fontStyle, 'normal', 'italic'),
    letterSpacing: resolveLength(own.letterSpacing, fontSize),
    textDecoration: oneOf(own.textDecoration, 'none', 'underline', 'line-through'),
    textTransform: oneOf(own.textTransform, 'none', 'uppercase', 'lowercase', 'capitalize'),
  } as const
  return {
    ...parent,
    backgroundColor: undefined,
    ...Object.fromEntries(Object.entries(next).filter(([, value]) => value !== undefined)),
    fontSize,
    lineHeight,
    lineHeightRatio,
  }
}

function textRun(text: string, { lineHeightRatio, ...style }: TextStyle): TextRun {
  return { text, style: { ...style, ...(lineHeightRatio === undefined ? {} : { lineHeight: style.fontSize * lineHeightRatio }) } } as TextRun
}

function contentRuns(content: RichTextContent, parent: TextStyle, style?: Readonly<RichTextStyleProjection>): TextRun[] {
  if (!isRichTextDocument(content))
    return content ? [textRun(content, inheritTextStyle(parent, style))] : []
  const root = inheritTextStyle(inheritTextStyle(parent, content), style)
  return content.blocks.flatMap((block, index) => {
    const blockStyle = inheritTextStyle(root, block)
    return [
      ...(index ? [textRun('\n', blockStyle)] : []),
      ...block.spans.map(span => textRun(span.ruby ? `${span.text}(${span.ruby})` : span.text, inheritTextStyle(blockStyle, span))),
    ]
  })
}

/** The speaker's name on its own line, then what they say. */
export function dialogueRuns(dialogue: ViewDialogueProjection, style: { fontSize: number }): TextRun[] {
  const speaker = dialogue.speaker !== undefined
    ? contentRuns(dialogue.speaker, style, dialogue.speakerStyle)
    : contentRuns(dialogue.characterName ?? '', style, { fontWeight: 'bold' })
  const text = contentRuns(dialogue.text, style)
  return speaker.length && text.length ? [...speaker, textRun('\n', style), ...text] : [...speaker, ...text]
}

/** Mixed-style text that stays on screen between renders. */
export interface RetainedText {
  content: string
  /** The nodes drawn inside each node, in drawing order. */
  pieces: Map<SceneHostNode, SceneHostNode[]>
}

/** Draws `runs` from the corner of `parent`, in the nodes of `previous` where it can. */
export function renderSceneText(host: SceneHost, parent: SceneHostNode, runs: readonly TextRun[], style: Style, size: { width: number, height: number }, previous?: RetainedText): RetainedText {
  const content = JSON.stringify([runs, style, size, sceneFonts(host).revision])
  if (previous?.content === content)
    return previous
  const unused = new Map([...previous?.pieces ?? []].map(([owner, nodes]) => [owner, [...nodes]]))
  const pieces: RetainedText['pieces'] = new Map()
  const nodes = Object.create(host.nodes, {
    createNode: {
      value: (kind: string, options: { parent: SceneHostNode, name?: string }) => {
        const node = unused.get(options.parent)?.shift() ?? host.nodes.createNode(kind, options)
        pieces.set(options.parent, [...pieces.get(options.parent) ?? [], node])
        return node
      },
    },
  }) as SceneHost['nodes']
  const bounds = { x: 0, y: 0, ...size }
  mountSceneText(nodes, { id: 'dialogue', kind: 'Text', visible: true, bounds, style, runs: [...runs] }, parent, bounds, style, sceneTextMeasure(host))?.repaint(style)
  // Inner nodes first: destroying a node takes what is in it along.
  for (const node of [...unused.values()].reverse().flat())
    host.nodes.destroyNode(node)
  return { content, pieces }
}

export function removeSceneText(host: SceneHost, text: RetainedText | undefined): void {
  for (const node of [...text?.pieces.values() ?? []].reverse().flat())
    host.nodes.destroyNode(node)
}
