import type { AssetType } from '@quajs/assets'
import type { Pipeline, PipelineContext } from '@quajs/pipeline'
import type { ViewCharacterProjection } from '@quajs/render-core'

export const SPINE_PLUGIN_ID = 'spine' as const

export const SPINE_WEB_RENDERER_ENTRY = '@quajs/renderer-web/plugins/spine' as const
export const SPINE_VUE_RENDERER_ENTRY = '@quajs/renderer-vue/plugins/spine' as const
export const SPINE_REACT_RENDERER_ENTRY = '@quajs/renderer-react/plugins/spine' as const
export const SPINE_SVELTE_RENDERER_ENTRY = '@quajs/renderer-svelte/plugins/spine' as const
export const SPINE_COCOS_RENDERER_ENTRY = '@quajs/renderer-cocos/plugins/spine' as const
export const SPINE_GODOT_RENDERER_ENTRY = '@quajs/renderer-godot/plugins/spine' as const
export const SPINE_UNITY_RENDERER_ENTRY = '@quajs/renderer-unity/plugins/spine' as const
export const SPINE_RENDERER_ENTRY = SPINE_WEB_RENDERER_ENTRY

export type SpineStagePlane = 'scene' | 'subject' | 'stage'
export type SpineLipSyncMode = 'auto' | 'audio' | 'dialogue' | 'off'

export interface SpineAssetSource {
  skeleton: string
  atlas?: string
  assetType?: AssetType
  premultipliedAlpha?: boolean
  contentPackageId?: string
  requiredRuntimePackages?: readonly string[]
  metadata?: Readonly<Record<string, unknown>>
}

export interface SpineTrackQueueItem {
  playbackId: string
  animation: string
  loop?: boolean
  delay?: number
  mixDuration?: number
  timeScale?: number
  alpha?: number
}

export interface SpineTrackEntryProjection {
  trackIndex: number
  /** Correlation token for one playback, including repeated plays of the same animation. */
  playbackId: string
  animation: string
  loop?: boolean
  mixDuration?: number
  timeScale?: number
  alpha?: number
  queue?: readonly SpineTrackQueueItem[]
}

export interface SpineLipSyncConfig {
  enabled?: boolean
  mode?: SpineLipSyncMode
  trackIndex?: number
  animation?: string
  boneName?: string
  parameterName?: string
  gain?: number
  min?: number
  max?: number
  smoothing?: number
  targetCharacterId?: string
}

export interface SpineTransformProjection {
  /** Logical stage pixels from stage left unless xPercent is set. */
  x?: number
  /** Logical stage pixels from stage top unless yPercent is set. */
  y?: number
  /** Percentage of logical stage width (0-100). */
  xPercent?: number
  /** Percentage of logical stage height (0-100). */
  yPercent?: number
  /** Box width in logical stage pixels. */
  width?: number
  /** Box height in logical stage pixels. */
  height?: number
  scale?: number
  scaleX?: number
  scaleY?: number
  rotation?: number
  anchorX?: number
  anchorY?: number
  flipX?: boolean
  flipY?: boolean
  opacity?: number
  zIndex?: number
}

export interface SpineExpressionMappingObject {
  skin?: string
  skins?: readonly string[]
  animation?: string
  trackIndex?: number
  loop?: boolean
  mixDuration?: number
  alpha?: number
}

export type SpineExpressionMapping = string | SpineExpressionMappingObject

export interface SpineInstanceProjection extends SpineAssetSource, SpineTransformProjection {
  id: string
  visible: boolean
  plane: SpineStagePlane
  skin?: string
  skins?: readonly string[]
  defaultMix?: number
  timeScale?: number
  tracks: readonly SpineTrackEntryProjection[]
  speakingCharacterId?: string
  lipSync?: SpineLipSyncConfig
}

export interface SpineCharacterBindingProjection extends SpineAssetSource {
  characterId: string
  /** Optional model viewport width in logical stage pixels. */
  width?: number
  /** Optional model viewport height in logical stage pixels. */
  height?: number
  scale?: number
  scaleX?: number
  scaleY?: number
  /** Additional logical pixel offset relative to character projection. */
  offsetX?: number
  /** Additional logical pixel offset relative to character projection. */
  offsetY?: number
  anchorX?: number
  anchorY?: number
  flipX?: boolean
  flipY?: boolean
  skin?: string
  skins?: readonly string[]
  defaultMix?: number
  timeScale?: number
  tracks: readonly SpineTrackEntryProjection[]
  expressionMap?: Readonly<Record<string, SpineExpressionMapping>>
  lipSync?: SpineLipSyncConfig
}

export interface SpineResolvedCharacterModel {
  characterId: string
  skeleton: string
  atlas: string
  assetType?: AssetType
  premultipliedAlpha?: boolean
  width?: number
  height?: number
  scale?: number
  scaleX?: number
  scaleY?: number
  offsetX?: number
  offsetY?: number
  anchorX?: number
  anchorY?: number
  flipX?: boolean
  flipY?: boolean
  skin?: string
  skins?: readonly string[]
  defaultMix?: number
  timeScale?: number
  tracks: readonly SpineTrackEntryProjection[]
  lipSync?: SpineLipSyncConfig
  contentPackageId?: string
  requiredRuntimePackages: readonly string[]
  metadata?: Readonly<Record<string, unknown>>
}

export interface SpineViewProjection {
  revision: number
  requiredRuntimePackages?: readonly string[]
  instances: Readonly<Record<string, SpineInstanceProjection>>
  characters: Readonly<Record<string, SpineCharacterBindingProjection>>
}

export interface SpineAnimationEndedPayload {
  targetKind: 'instance' | 'character'
  targetId: string
  playbackId: string
  trackIndex: number
  animation: string
}

export interface SpineErrorPayload {
  message: string
  error?: unknown
  targetKind?: 'instance' | 'character'
  targetId?: string
}

export const SpineRenderToLogicEvents = {
  ANIMATION_ENDED: 'spine/animation-ended',
  ERROR: 'spine/error',
} as const

export type SpineRenderToLogicEvent = typeof SpineRenderToLogicEvents[keyof typeof SpineRenderToLogicEvents]

export interface SpineRenderToLogicEventPayloadMap {
  [SpineRenderToLogicEvents.ANIMATION_ENDED]: SpineAnimationEndedPayload
  [SpineRenderToLogicEvents.ERROR]: SpineErrorPayload
}

export function createInitialSpineProjection(): SpineViewProjection {
  return {
    revision: 0,
    requiredRuntimePackages: [],
    instances: {},
    characters: {},
  }
}

export function cloneSpineProjection(projection?: SpineViewProjection): SpineViewProjection {
  if (!projection) {
    return createInitialSpineProjection()
  }
  return {
    revision: projection.revision,
    requiredRuntimePackages: projection.requiredRuntimePackages ? [...projection.requiredRuntimePackages] : [],
    instances: Object.fromEntries(
      Object.entries(projection.instances || {}).map(([id, item]) => [id, cloneSpineInstanceProjection(item)]),
    ),
    characters: Object.fromEntries(
      Object.entries(projection.characters || {}).map(([id, item]) => [id, cloneSpineCharacterBindingProjection(item)]),
    ),
  }
}

export function cloneSpineTrackEntryProjection(track: SpineTrackEntryProjection): SpineTrackEntryProjection {
  return {
    ...track,
    queue: track.queue?.map(item => ({ ...item })),
  }
}

export function cloneSpineInstanceProjection(instance: SpineInstanceProjection): SpineInstanceProjection {
  return {
    ...instance,
    requiredRuntimePackages: instance.requiredRuntimePackages ? [...instance.requiredRuntimePackages] : undefined,
    skins: instance.skins ? [...instance.skins] : undefined,
    tracks: (instance.tracks || []).map(track => cloneSpineTrackEntryProjection(track)),
    lipSync: instance.lipSync ? { ...instance.lipSync } : undefined,
    metadata: instance.metadata ? { ...instance.metadata } : undefined,
  }
}

export function cloneSpineCharacterBindingProjection(
  binding: SpineCharacterBindingProjection,
): SpineCharacterBindingProjection {
  return {
    ...binding,
    requiredRuntimePackages: binding.requiredRuntimePackages ? [...binding.requiredRuntimePackages] : undefined,
    skins: binding.skins ? [...binding.skins] : undefined,
    tracks: (binding.tracks || []).map(track => cloneSpineTrackEntryProjection(track)),
    expressionMap: binding.expressionMap
      ? Object.fromEntries(
          Object.entries(binding.expressionMap).map(([key, value]) => [
            key,
            typeof value === 'string'
              ? value
              : {
                  ...value,
                  skins: value.skins ? [...value.skins] : undefined,
                },
          ]),
        )
      : undefined,
    lipSync: binding.lipSync ? { ...binding.lipSync } : undefined,
    metadata: binding.metadata ? { ...binding.metadata } : undefined,
  }
}

export function resolveCharacterSpineProjection(
  character: Readonly<ViewCharacterProjection>,
  spineProjection?: Readonly<SpineViewProjection>,
): SpineResolvedCharacterModel | undefined {
  const explicit = spineProjection?.characters?.[character.id]
  const metadataBinding = normalizeMetadataBinding(character.id, character.metadata?.spine)
  if (!explicit && !metadataBinding) {
    return undefined
  }
  const merged = mergeCharacterBinding(character.id, metadataBinding, explicit)
  if (!merged.skeleton) {
    return undefined
  }

  let skin = merged.skin
  let skins = merged.skins ? [...merged.skins] : undefined
  const tracks = (merged.tracks || []).map(track => cloneSpineTrackEntryProjection(track))

  const expressionKey = character.expression
  if (expressionKey !== undefined) {
    const mapped = merged.expressionMap?.[expressionKey]
    const exprTrackIndex = typeof mapped === 'object' && mapped !== null && mapped.trackIndex !== undefined
      ? mapped.trackIndex
      : 1
    let exprAnimation: string | undefined
    let exprLoop = false
    let exprMixDuration: number | undefined
    let exprAlpha: number | undefined

    if (typeof mapped === 'string') {
      exprAnimation = mapped
    }
    else if (mapped && typeof mapped === 'object') {
      if (mapped.skin !== undefined) {
        skin = mapped.skin
      }
      if (mapped.skins !== undefined) {
        skins = [...mapped.skins]
      }
      exprAnimation = mapped.animation
      exprLoop = mapped.loop ?? false
      exprMixDuration = mapped.mixDuration
      exprAlpha = mapped.alpha
    }
    else {
      exprAnimation = expressionKey
    }

    if (exprAnimation && !tracks.some(track => track.trackIndex === exprTrackIndex)) {
      tracks.push({
        trackIndex: exprTrackIndex,
        playbackId: `char-expr:${character.id}:${expressionKey}`,
        animation: exprAnimation,
        loop: exprLoop,
        ...(exprMixDuration !== undefined ? { mixDuration: exprMixDuration } : {}),
        ...(exprAlpha !== undefined ? { alpha: exprAlpha } : {}),
      })
    }
  }

  tracks.sort((a, b) => a.trackIndex - b.trackIndex)

  const requiredRuntimePackages = mergePackageIds(
    merged.contentPackageId ? [merged.contentPackageId] : undefined,
    merged.requiredRuntimePackages,
    collectRecordPackages(merged.metadata),
    collectRecordPackages(character.metadata),
  )

  return {
    characterId: character.id,
    skeleton: merged.skeleton,
    atlas: merged.atlas || inferSpineAtlasPath(merged.skeleton),
    assetType: merged.assetType,
    premultipliedAlpha: merged.premultipliedAlpha,
    width: merged.width,
    height: merged.height,
    scale: merged.scale,
    scaleX: merged.scaleX,
    scaleY: merged.scaleY,
    offsetX: merged.offsetX,
    offsetY: merged.offsetY,
    anchorX: merged.anchorX,
    anchorY: merged.anchorY,
    flipX: merged.flipX,
    flipY: merged.flipY,
    skin,
    skins,
    defaultMix: merged.defaultMix,
    timeScale: merged.timeScale,
    tracks,
    lipSync: merged.lipSync
      ? {
          ...merged.lipSync,
          targetCharacterId: merged.lipSync.targetCharacterId ?? character.id,
        }
      : undefined,
    contentPackageId: merged.contentPackageId ?? contentPackageIdFromRecord(character.metadata),
    requiredRuntimePackages,
    metadata: merged.metadata ?? character.metadata,
  }
}

export function inferSpineAtlasPath(skeletonPath: string): string {
  const normalized = skeletonPath.replace(/\\/g, '/').trim()
  if (/\.skel$/i.test(normalized)) {
    return normalized.replace(/\.skel$/i, '.atlas')
  }
  if (/\.json$/i.test(normalized)) {
    return normalized.replace(/\.json$/i, '.atlas')
  }
  return `${normalized}.atlas`
}

export function parseSpineAtlasPages(atlasText: string): string[] {
  const pages: string[] = []
  let inPage = false
  for (const rawLine of atlasText.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!trimmed) {
      inPage = false
      continue
    }
    if (!inPage) {
      inPage = true
      pages.push(trimmed)
    }
  }
  return pages
}

export function resolveSpineRelativeAssetPath(basePath: string, relativeFile: string): string {
  const normalizedRelative = relativeFile.replace(/\\/g, '/').trim()
  if (
    !normalizedRelative
    || normalizedRelative.includes('\0')
    || normalizedRelative.startsWith('/')
    || /^[a-z][a-z0-9+.-]*:/i.test(normalizedRelative)
  ) {
    throw new Error(`Invalid Spine asset path: "${relativeFile}".`)
  }
  const normalizedBase = basePath.replace(/\\/g, '/').trim()
  const baseDirParts = normalizedBase.includes('/')
    ? normalizedBase.slice(0, normalizedBase.lastIndexOf('/')).split('/').filter(Boolean)
    : []
  const resolved = [...baseDirParts]
  for (const segment of normalizedRelative.split('/')) {
    if (!segment || segment === '.') {
      continue
    }
    if (segment === '..') {
      if (resolved.length === 0) {
        throw new Error(`Spine asset path escapes base directory: "${relativeFile}".`)
      }
      resolved.pop()
      continue
    }
    resolved.push(segment)
  }
  if (resolved.length === 0) {
    throw new Error(`Invalid Spine asset path: "${relativeFile}".`)
  }
  return resolved.join('/')
}

export function emitSpineRenderToLogic<T extends SpineRenderToLogicEvent>(
  pipeline: Pipeline,
  type: T,
  payload: SpineRenderToLogicEventPayloadMap[T],
): Promise<void> {
  return pipeline.emit(type, payload)
}

export function onSpineRenderToLogic<T extends SpineRenderToLogicEvent>(
  pipeline: Pipeline,
  type: T,
  handler: (payload: SpineRenderToLogicEventPayloadMap[T], context: PipelineContext<SpineRenderToLogicEventPayloadMap[T]>) => void | Promise<void>,
): () => void {
  const listener = async (context: PipelineContext<SpineRenderToLogicEventPayloadMap[T]>) => {
    await handler(context.event.payload, context)
  }
  pipeline.on(type, listener)
  return () => pipeline.off(type, listener)
}

function normalizeMetadataBinding(
  characterId: string,
  value: unknown,
): Partial<SpineCharacterBindingProjection> | undefined {
  if (typeof value === 'string' && value.trim()) {
    return {
      characterId,
      skeleton: value.trim(),
      tracks: [],
    }
  }
  if (!isPlainRecord(value)) {
    return undefined
  }
  if (typeof value.skeleton !== 'string' || !value.skeleton.trim()) {
    return undefined
  }
  return {
    ...(value as Partial<SpineCharacterBindingProjection>),
    characterId,
    skeleton: value.skeleton.trim(),
    tracks: Array.isArray(value.tracks)
      ? (value.tracks as SpineTrackEntryProjection[]).map(track => cloneSpineTrackEntryProjection(track))
      : [],
  }
}

function mergeCharacterBinding(
  characterId: string,
  base: Partial<SpineCharacterBindingProjection> | undefined,
  explicit: SpineCharacterBindingProjection | undefined,
): Partial<SpineCharacterBindingProjection> {
  const mergedExpressionMap = (base?.expressionMap || explicit?.expressionMap)
    ? {
        ...(base?.expressionMap || {}),
        ...(explicit?.expressionMap || {}),
      }
    : undefined
  const tracks = explicit?.tracks?.length
    ? explicit.tracks
    : (base?.tracks || [])
  return {
    ...(base || {}),
    ...(explicit || {}),
    characterId,
    tracks: tracks.map(track => cloneSpineTrackEntryProjection(track)),
    expressionMap: mergedExpressionMap,
    requiredRuntimePackages: mergePackageIds(
      base?.requiredRuntimePackages,
      explicit?.requiredRuntimePackages,
    ),
    metadata: (base?.metadata || explicit?.metadata)
      ? {
          ...(base?.metadata || {}),
          ...(explicit?.metadata || {}),
        }
      : undefined,
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function contentPackageIdFromRecord(record: Readonly<Record<string, unknown>> | undefined): string | undefined {
  return typeof record?.contentPackageId === 'string' && record.contentPackageId.length > 0
    ? record.contentPackageId
    : undefined
}

function collectRecordPackages(record: Readonly<Record<string, unknown>> | undefined): string[] {
  if (!record) {
    return []
  }
  const contentPackageId = contentPackageIdFromRecord(record)
  const required = Array.isArray(record.requiredRuntimePackages)
    ? record.requiredRuntimePackages.filter((item): item is string => typeof item === 'string' && item.length > 0)
    : []
  return mergePackageIds(contentPackageId ? [contentPackageId] : undefined, required)
}

function mergePackageIds(...groups: Array<readonly string[] | undefined>): string[] {
  return Array.from(new Set(groups.flatMap(group => group || []).filter(Boolean)))
}
