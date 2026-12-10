import type { AssetType } from '@quajs/assets'
import type {
  ActiveAnimationProjection,
  BackgroundCompositionProjection,
  BackgroundFilterProjection,
  BackgroundMaskProjection,
  CharacterPosition,
  QuaViewProjection,
  RichTextBlockProjection,
  RichTextContent,
  RichTextDocumentProjection,
  RichTextSpanProjection,
  ViewBackgroundLayerProjection,
  ViewCharacterProjection,
  ViewChoiceProjection,
  ViewDialogueProjection,
  ViewEffectProjection,
} from '@quajs/render-core'
import { isRichTextDocument } from '@quajs/render-core'
import { applyTrackValues, cloneCharacter, cloneUnknownRecord, collectTrackValues } from './animation'

export type MotionProjection = Readonly<Record<string, unknown>>

export { projectBackground } from '@quajs/render-core'

export function projectCharacter(
  character: Readonly<ViewCharacterProjection>,
  animations: readonly Readonly<ActiveAnimationProjection>[],
  now: number,
): ViewCharacterProjection {
  const tracks = collectTrackValues(animations, `character:${character.id}`, now)
  if (tracks.length === 0)
    return character as ViewCharacterProjection

  const next = cloneCharacter(character)
  applyTrackValues(next as unknown as Record<string, unknown>, tracks)
  return next
}

export function projectCharacters(
  characters: readonly Readonly<ViewCharacterProjection>[],
  animations: readonly Readonly<ActiveAnimationProjection>[],
  now: number,
): ViewCharacterProjection[] {
  return characters.map(character => projectCharacter(character, animations, now))
}

export function projectStageMotion(
  view: Readonly<QuaViewProjection>,
  now: number,
): { stage: MotionProjection, camera: MotionProjection } {
  return {
    stage: projectMotionTarget(view.plugins.stage as MotionProjection | undefined, view.animations, 'stage:main', now),
    camera: projectMotionTarget(view.plugins.camera as MotionProjection | undefined, view.animations, 'camera:main', now),
  }
}

export function projectDialogue(
  dialogue: Readonly<ViewDialogueProjection>,
  animations: readonly Readonly<ActiveAnimationProjection>[],
  now: number,
  base?: MotionProjection,
): ViewDialogueProjection {
  const projection = {
    ...(base ? cloneUnknownRecord(base) : {}),
    ...(dialogue as unknown as Record<string, unknown>),
  }
  const projected = projectMotionTarget(projection, animations, 'dialogue:box', now) as unknown as ViewDialogueProjection
  projected.text = projectRichText(projected.text, animations, now, 'dialogue')
  if (projected.speaker !== undefined) {
    projected.speaker = projectRichText(projected.speaker, animations, now, 'speaker')
  }
  return projected
}

export function projectRichText(
  content: RichTextContent,
  animations: readonly Readonly<ActiveAnimationProjection>[],
  now: number,
  targetPrefix = 'text',
): RichTextContent {
  if (!isRichTextDocument(content)) {
    return content
  }

  const document = cloneRichTextDocument(content)
  applyTrackValues(document as unknown as Record<string, unknown>, collectTrackValues(animations, `richText:${targetPrefix}`, now))
  document.blocks = document.blocks.map((block, blockIndex) => {
    const projectedBlock = cloneRichTextBlock(block)
    applyTrackValues(
      projectedBlock as unknown as Record<string, unknown>,
      collectTrackValues(animations, `richTextBlock:${targetPrefix}:${richTextItemId(block.id, blockIndex)}`, now),
    )
    projectedBlock.spans = projectedBlock.spans.map((span, spanIndex) => {
      const projectedSpan = cloneRichTextSpan(span)
      applyTrackValues(
        projectedSpan as unknown as Record<string, unknown>,
        collectTrackValues(animations, `richTextSpan:${targetPrefix}:${richTextItemId(span.id, spanIndex)}`, now),
      )
      return projectedSpan
    })
    return projectedBlock
  })
  return document
}

export function projectChoices(
  choices: readonly Readonly<ViewChoiceProjection>[],
  animations: readonly Readonly<ActiveAnimationProjection>[],
  now: number,
  base?: MotionProjection,
): { panel: MotionProjection, choices: ViewChoiceProjection[] } {
  const choiceBaseMap = base?.choices && typeof base.choices === 'object' && !Array.isArray(base.choices)
    ? base.choices as Readonly<Record<string, unknown>>
    : undefined
  return {
    panel: projectMotionTarget(base, animations, 'choices:panel', now),
    choices: choices.map((choice) => {
      const choiceBase = choiceBaseMap?.[choice.id]
      const projection = {
        ...(choiceBase && typeof choiceBase === 'object' && !Array.isArray(choiceBase)
          ? cloneUnknownRecord(choiceBase as Readonly<Record<string, unknown>>)
          : {}),
        ...(choice as unknown as Record<string, unknown>),
      }
      return projectMotionTarget(projection, animations, `choice:${choice.id}`, now) as unknown as ViewChoiceProjection
    }),
  }
}

export function projectUiOverlay(
  overlay: Readonly<Record<string, unknown>>,
  elementId: string,
  animations: readonly Readonly<ActiveAnimationProjection>[],
  now: number,
): Record<string, unknown> {
  return projectMotionTarget(overlay, animations, `ui:${elementId}`, now) as Record<string, unknown>
}

export function projectEffect(
  effect: Readonly<ViewEffectProjection>,
  animations: readonly Readonly<ActiveAnimationProjection>[],
  now: number,
): ViewEffectProjection {
  return projectMotionTarget(effect as unknown as MotionProjection, animations, `effect:${effect.id}`, now) as unknown as ViewEffectProjection
}

export function projectAudioProjection<T = unknown>(
  view: Readonly<QuaViewProjection>,
  now: number,
): T | undefined {
  const audio = view.plugins.audio as Readonly<Record<string, unknown>> | undefined
  if (!audio)
    return undefined

  const projected = cloneUnknownRecord(audio)
  const animations = Array.isArray(view.animations) ? view.animations : []
  const listenerTracks = collectTrackValues(animations, 'audioListener', now)
  if (listenerTracks.length > 0) {
    const baseListener = projected.listener && typeof projected.listener === 'object' && !Array.isArray(projected.listener)
      ? projected.listener as MotionProjection
      : {}
    projected.listener = projectMotionTarget(baseListener, animations, 'audioListener', now)
  }

  const buses = projected.buses
  if (buses && typeof buses === 'object' && !Array.isArray(buses)) {
    const busMap = buses as Record<string, unknown>
    for (const busId of Object.keys(buses)) {
      const bus = busMap[busId]
      if (bus && typeof bus === 'object' && !Array.isArray(bus)) {
        busMap[busId] = projectMotionTarget(bus as MotionProjection, animations, `audioBus:${busId}`, now)
      }
    }
  }

  let animatedCharacters: ViewCharacterProjection[] | undefined
  const getAnimatedCharacters = () => {
    if (!animatedCharacters) {
      animatedCharacters = Array.isArray(view.characters)
        ? projectCharacters(view.characters, animations, now)
        : []
    }
    return animatedCharacters
  }
  const stageHeight = typeof view.layout?.height === 'number' && Number.isFinite(view.layout.height) && view.layout.height > 0
    ? view.layout.height
    : 1080
  const stageAspect = typeof view.layout?.aspectRatio === 'number' && Number.isFinite(view.layout.aspectRatio) && view.layout.aspectRatio > 0
    ? view.layout.aspectRatio
    : 16 / 9
  const stageWidth = stageHeight * stageAspect

  const projectTrack = (track: unknown): unknown => {
    if (!track || typeof track !== 'object' || Array.isArray(track))
      return track
    const record = track as Record<string, unknown>
    const id = record.id
    const animated = typeof id === 'string'
      ? projectMotionTarget(record as MotionProjection, animations, `audioTrack:${id}`, now)
      : cloneUnknownRecord(record)
    return resolveProjectedTrackSpatial(animated, getAnimatedCharacters, stageWidth, stageHeight)
  }

  if (projected.bgm && typeof projected.bgm === 'object' && !Array.isArray(projected.bgm)) {
    projected.bgm = projectTrack(projected.bgm)
  }

  for (const collection of ['bgmOutgoing', 'voices', 'sfx', 'ambients']) {
    const tracks = projected[collection]
    if (!Array.isArray(tracks))
      continue
    projected[collection] = tracks.map(projectTrack)
  }

  return projected as T
}

function resolveProjectedTrackSpatial(
  track: Record<string, unknown>,
  getCharacters: () => readonly ViewCharacterProjection[],
  stageWidth: number,
  stageHeight: number,
): Record<string, unknown> {
  const spatial = track.spatial
  if (!spatial || typeof spatial !== 'object' || Array.isArray(spatial))
    return track
  const nextSpatial = cloneUnknownRecord(spatial as Record<string, unknown>)
  const mode = typeof nextSpatial.mode === 'string' ? nextSpatial.mode : undefined
  const explicitCharacterId = typeof nextSpatial.characterId === 'string' ? nextSpatial.characterId : undefined
  const trackCharacterId = typeof track.characterId === 'string' ? track.characterId : undefined
  const followCharacter = mode === 'character' || (!mode && Boolean(explicitCharacterId))
  if (followCharacter) {
    const targetId = explicitCharacterId || trackCharacterId
    if (targetId) {
      const matched = getCharacters().find(ch => ch.id === targetId || ch.name === targetId)
      if (matched) {
        if (typeof matched.position?.x === 'number' && Number.isFinite(matched.position.x))
          nextSpatial.stageX = matched.position.x
        if (typeof matched.position?.y === 'number' && Number.isFinite(matched.position.y))
          nextSpatial.stageY = matched.position.y
      }
    }
    nextSpatial.mode = 'stage'
    nextSpatial.stageWidth = stageWidth
    nextSpatial.stageHeight = stageHeight
  }
  else if (mode === 'stage' || nextSpatial.stageX !== undefined || nextSpatial.stageY !== undefined) {
    nextSpatial.stageWidth = stageWidth
    nextSpatial.stageHeight = stageHeight
  }
  return {
    ...track,
    spatial: nextSpatial,
  }
}

export function projectMotionTarget(
  base: MotionProjection | undefined,
  animations: readonly Readonly<ActiveAnimationProjection>[],
  target: string,
  now: number,
): Record<string, unknown> {
  const next = base ? cloneUnknownRecord(base) : {}
  const tracks = collectTrackValues(animations, target, now)
  if (tracks.length > 0) {
    applyTrackValues(next, tracks)
  }
  return next
}

export function motionProjectionVars(
  projection: MotionProjection | undefined,
  prefix = '--qua-motion',
): Record<string, string | number> | undefined {
  if (!projection) {
    return undefined
  }
  const vars: Record<string, string | number> = {}
  assignVar(vars, `${prefix}-x`, projection.x)
  assignVar(vars, `${prefix}-y`, projection.y)
  assignVar(vars, `${prefix}-scale`, projection.scale)
  assignVar(vars, `${prefix}-rotation`, projection.rotation)
  assignVar(vars, `${prefix}-opacity`, projection.opacity)
  assignVar(vars, `${prefix}-z-index`, projection.zIndex)
  assignVar(vars, `${prefix}-color`, projection.color)
  assignVar(vars, `${prefix}-background-color`, projection.backgroundColor)
  assignTypographyVars(vars, prefix, projection)
  vars.transform = `translate(calc(var(${prefix}-x, 0) * 1px), calc(var(${prefix}-y, 0) * 1px)) scale(var(${prefix}-scale, 1)) rotate(calc(var(${prefix}-rotation, 0) * 1deg))`
  vars.opacity = `var(${prefix}-opacity, 1)`
  vars['z-index'] = `var(${prefix}-z-index, auto)`
  if (projection.width !== undefined) {
    vars.width = toCssLength(projection.width, 'auto')
  }
  if (projection.height !== undefined) {
    vars.height = toCssLength(projection.height, 'auto')
  }
  if (projection.color !== undefined) {
    vars.color = `var(${prefix}-color, inherit)`
  }
  if (projection.backgroundColor !== undefined) {
    vars['background-color'] = `var(${prefix}-background-color, transparent)`
  }
  if (projection.composition) {
    Object.assign(vars, backgroundCompositionVars(projection.composition as Readonly<BackgroundCompositionProjection>, prefix))
  }
  return vars
}

export function stageMotionVars(stage: {
  stage?: MotionProjection
  camera?: MotionProjection
}): Record<string, string | number> {
  const vars: Record<string, string | number> = {}
  assignMotionVars(vars, '--qua-stage', stage.stage)
  assignMotionVars(vars, '--qua-camera', stage.camera)
  return vars
}

export function backgroundProjectionVars(background: {
  fit?: unknown
  origin?: unknown
  width?: unknown
  height?: unknown
  x?: unknown
  y?: unknown
  scale?: unknown
  rotation?: unknown
  opacity?: unknown
  composition?: Readonly<BackgroundCompositionProjection>
} | undefined): Record<string, string | number> | undefined {
  const vars: Record<string, string | number> = {}
  vars.position = 'absolute'
  vars.inset = '0'
  vars.top = '0'
  vars.right = '0'
  vars.bottom = '0'
  vars.left = '0'
  vars.display = 'block'
  vars.width = toCssLength(background?.width, '100%')
  vars.height = toCssLength(background?.height, '100%')
  vars['object-fit'] = typeof background?.fit === 'string' ? background.fit : 'cover'
  vars['transform-origin'] = typeof background?.origin === 'string' ? background.origin : 'center center'
  assignVar(vars, '--qua-background-x', background?.x)
  assignVar(vars, '--qua-background-y', background?.y)
  assignVar(vars, '--qua-background-scale', background?.scale)
  assignVar(vars, '--qua-background-rotation', background?.rotation)
  assignVar(vars, '--qua-background-opacity', background?.opacity)
  vars.transform = 'translate(calc(var(--qua-background-x, 0) * 1px), calc(var(--qua-background-y, 0) * 1px)) scale(var(--qua-background-scale, 1)) rotate(calc(var(--qua-background-rotation, 0) * 1deg))'
  vars.opacity = 'var(--qua-background-opacity, 1)'
  Object.assign(vars, backgroundCompositionVars(background?.composition, '--qua-background'))
  return Object.keys(vars).length ? vars : undefined
}

export function backgroundLayerProjectionVars(layer: Readonly<ViewBackgroundLayerProjection>): Record<string, string | number> | undefined {
  const vars: Record<string, string | number> = {}
  vars.position = 'absolute'
  vars.inset = '0'
  vars.top = '0'
  vars.right = '0'
  vars.bottom = '0'
  vars.left = '0'
  vars.display = 'block'
  vars.width = toCssLength(layer.width, '100%')
  vars.height = toCssLength(layer.height, '100%')
  vars['object-fit'] = layer.fit || 'cover'
  vars['transform-origin'] = layer.origin || 'center center'
  vars.visibility = layer.visible === false ? 'hidden' : 'visible'
  assignVar(vars, '--qua-background-layer-x', layer.x)
  assignVar(vars, '--qua-background-layer-y', layer.y)
  assignVar(vars, '--qua-background-layer-scale', layer.scale)
  assignVar(vars, '--qua-background-layer-rotation', layer.rotation)
  assignVar(vars, '--qua-background-layer-opacity', layer.opacity)
  assignVar(vars, '--qua-background-layer-z-index', layer.zIndex)
  assignVar(vars, '--qua-background-layer-blend-mode', layer.composition?.blendMode)
  vars.transform = 'translate(calc(var(--qua-background-layer-x, 0) * 1px), calc(var(--qua-background-layer-y, 0) * 1px)) scale(var(--qua-background-layer-scale, 1)) rotate(calc(var(--qua-background-layer-rotation, 0) * 1deg))'
  vars.opacity = 'var(--qua-background-layer-opacity, 1)'
  vars['z-index'] = 'var(--qua-background-layer-z-index, 0)'
  vars['mix-blend-mode'] = 'var(--qua-background-layer-blend-mode, normal)'
  vars['will-change'] = 'transform, opacity, filter'
  Object.assign(vars, backgroundCompositionVars(layer.composition, '--qua-background-layer'))
  return Object.keys(vars).length ? vars : undefined
}

export function backgroundCompositionVars(
  composition: Readonly<BackgroundCompositionProjection> | undefined,
  prefix = '--qua-background',
): Record<string, string | number> {
  const vars: Record<string, string | number> = {}
  vars[`${prefix}-blend-mode`] = composition?.blendMode || 'normal'
  vars['mix-blend-mode'] = `var(${prefix}-blend-mode, normal)`
  vars.isolation = composition?.isolation ? 'isolate' : 'auto'

  Object.assign(vars, backgroundFilterVars(composition?.filter, prefix))
  Object.assign(vars, backgroundMaskVars(composition?.mask, prefix))
  return vars
}

export function backgroundFilterVars(
  filter: Readonly<BackgroundFilterProjection> | undefined,
  prefix = '--qua-background',
): Record<string, string | number> {
  const vars: Record<string, string | number> = {}
  assignVar(vars, `${prefix}-filter-blur`, filter?.blur)
  assignVar(vars, `${prefix}-filter-brightness`, filter?.brightness)
  assignVar(vars, `${prefix}-filter-contrast`, filter?.contrast)
  assignVar(vars, `${prefix}-filter-saturate`, filter?.saturate)
  assignVar(vars, `${prefix}-filter-hue-rotate`, filter?.hueRotate)
  assignVar(vars, `${prefix}-filter-grayscale`, filter?.grayscale)
  assignVar(vars, `${prefix}-filter-sepia`, filter?.sepia)
  assignVar(vars, `${prefix}-filter-drop-shadow`, filter?.dropShadow)
  vars.filter = backgroundFilterValue(filter)
  return vars
}

export function backgroundMaskVars(
  mask: Readonly<BackgroundMaskProjection> | undefined,
  prefix = '--qua-background',
): Record<string, string | number> {
  const vars: Record<string, string | number> = {}
  if (!mask) {
    return {
      '-webkit-mask-image': 'none',
      'mask-image': 'none',
      '-webkit-mask-mode': 'match-source',
      'mask-mode': 'match-source',
      '-webkit-mask-position': 'center',
      'mask-position': 'center',
      '-webkit-mask-size': 'auto',
      'mask-size': 'auto',
      '-webkit-mask-repeat': 'repeat',
      'mask-repeat': 'repeat',
    }
  }
  assignVar(vars, `${prefix}-mask-mode`, mask.mode)
  vars['-webkit-mask-mode'] = `var(${prefix}-mask-mode, match-source)`
  vars['mask-mode'] = `var(${prefix}-mask-mode, match-source)`
  vars['-webkit-mask-position'] = mask.position || 'center'
  vars['mask-position'] = mask.position || 'center'
  vars['-webkit-mask-size'] = mask.size || 'cover'
  vars['mask-size'] = mask.size || 'cover'
  vars['-webkit-mask-repeat'] = mask.repeat || 'no-repeat'
  vars['mask-repeat'] = mask.repeat || 'no-repeat'
  return vars
}

export function backgroundMaskImageVars(url: string | undefined): Record<string, string> {
  if (!url) {
    return {
      '-webkit-mask-image': 'none',
      'mask-image': 'none',
    }
  }
  const image = `url("${url.replace(/"/g, '\\"')}")`
  return {
    '-webkit-mask-image': image,
    'mask-image': image,
  }
}

export function characterProjectionVars(character: Readonly<ViewCharacterProjection>): Record<string, string | number> | undefined {
  const position = character.position || {}
  const anchor = resolveCharacterPositionAnchor(position)
  const vars: Record<string, string | number> = {}
  assignVar(vars, '--qua-character-x', position.x)
  assignVar(vars, '--qua-character-y', position.y)
  assignVar(vars, '--qua-character-x-percent', position.xPercent)
  assignVar(vars, '--qua-character-y-percent', position.yPercent)
  vars['--qua-character-anchor'] = anchor
  vars['--qua-character-anchor-x'] = characterAnchorTranslateX(anchor)
  vars['--qua-character-anchor-y'] = '-50%'
  vars['--qua-character-left'] = position.xPercent !== undefined
    ? `${position.xPercent}%`
    : position.x !== undefined
      ? `${position.x}px`
      : 'var(--qua-layout-safe-center-x-px, 50%)'
  vars['--qua-character-top'] = position.yPercent !== undefined
    ? `${position.yPercent}%`
    : position.y !== undefined
      ? `${position.y}px`
      : 'var(--qua-layout-safe-center-y-px, 50%)'
  assignVar(vars, '--qua-character-scale', position.scale)
  assignVar(vars, '--qua-character-rotation', position.rotation)
  assignVar(vars, '--qua-character-layer', character.layer)
  assignVar(vars, '--qua-character-opacity', character.opacity)
  return Object.keys(vars).length ? vars : undefined
}

export function resolveCharacterPositionAnchor(position: Readonly<CharacterPosition> | undefined): string {
  if (typeof position?.anchor === 'string' && position.anchor.trim()) {
    return position.anchor
  }
  if (typeof position?.xPercent === 'number' && Number.isFinite(position.xPercent) && position.xPercent <= 12) {
    return 'left'
  }
  if (typeof position?.xPercent === 'number' && Number.isFinite(position.xPercent) && position.xPercent >= 88) {
    return 'right'
  }
  if (typeof position?.x === 'number' && Number.isFinite(position.x) && position.x <= 240) {
    return 'left'
  }
  if (typeof position?.x === 'number' && Number.isFinite(position.x) && position.x >= 1680) {
    return 'right'
  }
  return 'center'
}

function characterAnchorTranslateX(anchor: string): string {
  switch (anchor) {
    case 'left':
      return '0%'
    case 'right':
      return '-100%'
    case 'center':
    default:
      return '-50%'
  }
}

export function normalizeBackgroundLayerAssetType(assetType: string | undefined): AssetType {
  if (assetType === 'video' || assetType === 'characters' || assetType === 'audio' || assetType === 'scripts' || assetType === 'data') {
    return assetType
  }
  return 'images'
}

function cloneRichTextDocument(document: Readonly<RichTextDocumentProjection>): RichTextDocumentProjection {
  return {
    ...document,
    metadata: document.metadata ? cloneUnknownRecord(document.metadata) : undefined,
    blocks: document.blocks.map(block => cloneRichTextBlock(block)),
  }
}

function cloneRichTextBlock(block: Readonly<RichTextBlockProjection>): RichTextBlockProjection {
  return {
    ...block,
    metadata: block.metadata ? cloneUnknownRecord(block.metadata) : undefined,
    spans: block.spans.map(span => cloneRichTextSpan(span)),
  }
}

function cloneRichTextSpan(span: Readonly<RichTextSpanProjection>): RichTextSpanProjection {
  return {
    ...span,
    metadata: span.metadata ? cloneUnknownRecord(span.metadata) : undefined,
  }
}

function richTextItemId(id: string | undefined, index: number): string {
  return id || String(index)
}

function assignTypographyVars(
  vars: Record<string, string | number>,
  prefix: string,
  projection: MotionProjection,
): void {
  assignVar(vars, `${prefix}-font-family`, projection.fontFamily)
  assignCssLengthVar(vars, `${prefix}-font-size`, projection.fontSize)
  assignVar(vars, `${prefix}-font-weight`, projection.fontWeight)
  assignVar(vars, `${prefix}-font-style`, projection.fontStyle)
  assignVar(vars, `${prefix}-line-height`, projection.lineHeight)
  assignCssLengthVar(vars, `${prefix}-letter-spacing`, projection.letterSpacing)
  assignVar(vars, `${prefix}-text-align`, projection.textAlign)
  assignVar(vars, `${prefix}-text-decoration`, projection.textDecoration)
  assignVar(vars, `${prefix}-text-transform`, projection.textTransform)

  if (projection.fontFamily !== undefined) {
    vars['font-family'] = `var(${prefix}-font-family, inherit)`
  }
  if (projection.fontSize !== undefined) {
    vars['font-size'] = `var(${prefix}-font-size, inherit)`
  }
  if (projection.fontWeight !== undefined) {
    vars['font-weight'] = `var(${prefix}-font-weight, inherit)`
  }
  if (projection.fontStyle !== undefined) {
    vars['font-style'] = `var(${prefix}-font-style, inherit)`
  }
  if (projection.lineHeight !== undefined) {
    vars['line-height'] = `var(${prefix}-line-height, inherit)`
  }
  if (projection.letterSpacing !== undefined) {
    vars['letter-spacing'] = `var(${prefix}-letter-spacing, normal)`
  }
  if (projection.textAlign !== undefined) {
    vars['text-align'] = `var(${prefix}-text-align, inherit)`
  }
  if (projection.textDecoration !== undefined) {
    vars['text-decoration'] = `var(${prefix}-text-decoration, inherit)`
  }
  if (projection.textTransform !== undefined) {
    vars['text-transform'] = `var(${prefix}-text-transform, none)`
  }
}

function assignMotionVars(vars: Record<string, string | number>, prefix: string, motion: MotionProjection | undefined): void {
  assignVar(vars, `${prefix}-x`, motion?.x)
  assignVar(vars, `${prefix}-y`, motion?.y)
  assignVar(vars, `${prefix}-scale`, motion?.scale)
  assignVar(vars, `${prefix}-rotation`, motion?.rotation)
  assignVar(vars, `${prefix}-opacity`, motion?.opacity)
  if (motion?.composition) {
    Object.assign(vars, backgroundCompositionVars(motion.composition as Readonly<BackgroundCompositionProjection>, prefix))
  }
}

function assignVar(vars: Record<string, string | number>, name: string, value: unknown): void {
  if (typeof value === 'string' || typeof value === 'number') {
    vars[name] = value
  }
}

function assignCssLengthVar(vars: Record<string, string | number>, name: string, value: unknown): void {
  if (typeof value === 'number') {
    vars[name] = `${value}px`
  }
  else if (typeof value === 'string') {
    vars[name] = value
  }
}

function toCssLength(value: unknown, fallback: string): string {
  if (typeof value === 'number') {
    return `${value}px`
  }
  if (typeof value === 'string') {
    return value
  }
  return fallback
}

export function backgroundFilterValue(filter: Readonly<BackgroundFilterProjection> | undefined): string {
  if (!filter) {
    return 'none'
  }
  const parts: string[] = []
  if (filter.blur !== undefined) {
    parts.push(`blur(${filter.blur}px)`)
  }
  if (filter.brightness !== undefined) {
    parts.push(`brightness(${filter.brightness})`)
  }
  if (filter.contrast !== undefined) {
    parts.push(`contrast(${filter.contrast})`)
  }
  if (filter.saturate !== undefined) {
    parts.push(`saturate(${filter.saturate})`)
  }
  if (filter.hueRotate !== undefined) {
    parts.push(`hue-rotate(${filter.hueRotate}deg)`)
  }
  if (filter.grayscale !== undefined) {
    parts.push(`grayscale(${filter.grayscale})`)
  }
  if (filter.sepia !== undefined) {
    parts.push(`sepia(${filter.sepia})`)
  }
  if (filter.invert !== undefined)
    parts.push(`invert(${filter.invert})`)
  if (filter.dropShadow) {
    parts.push(`drop-shadow(${filter.dropShadow})`)
  }
  return parts.length > 0 ? parts.join(' ') : 'none'
}
