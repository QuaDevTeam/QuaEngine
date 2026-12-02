import type { AssetType } from '@quajs/assets'
import type { Pipeline, PipelineContext } from '@quajs/pipeline'
import type { ViewCharacterProjection } from '@quajs/render-core'

export const LIVE2D_PLUGIN_ID = 'live2d' as const

export const LIVE2D_WEB_RENDERER_ENTRY = '@quajs/renderer-web/plugins/live2d' as const
export const LIVE2D_VUE_RENDERER_ENTRY = '@quajs/renderer-vue/plugins/live2d' as const
export const LIVE2D_REACT_RENDERER_ENTRY = '@quajs/renderer-react/plugins/live2d' as const
export const LIVE2D_SVELTE_RENDERER_ENTRY = '@quajs/renderer-svelte/plugins/live2d' as const
export const LIVE2D_COCOS_RENDERER_ENTRY = '@quajs/renderer-cocos/plugins/live2d' as const
export const LIVE2D_GODOT_RENDERER_ENTRY = '@quajs/renderer-godot/plugins/live2d' as const
export const LIVE2D_UNITY_RENDERER_ENTRY = '@quajs/renderer-unity/plugins/live2d' as const
export const LIVE2D_RENDERER_ENTRY = LIVE2D_WEB_RENDERER_ENTRY

export type Live2DStagePlane = 'scene' | 'subject' | 'stage'
export type Live2DLipSyncMode = 'auto' | 'audio' | 'dialogue' | 'off'

export interface Live2DAssetSource {
  model: string
  assetType?: AssetType
  contentPackageId?: string
  requiredRuntimePackages?: readonly string[]
  metadata?: Readonly<Record<string, unknown>>
}

export interface Live2DMotionProjection {
  /** Correlation token for one playback, including repeated plays of the same motion. */
  playbackId: string
  group: string
  index?: number
  name?: string
  priority?: number
  loop?: boolean
  fadeInMs?: number
  fadeOutMs?: number
  speed?: number
}

export interface Live2DParameterOverride {
  id: string
  value: number
  weight?: number
}

export interface Live2DLipSyncConfig {
  enabled?: boolean
  mode?: Live2DLipSyncMode
  parameterIds?: readonly string[]
  gain?: number
  min?: number
  max?: number
  smoothing?: number
  targetCharacterId?: string
}

export interface Live2DLookAtConfig {
  enabled?: boolean
  /** Normalized pointer/target X in [-1, 1] relative to model center. */
  x?: number
  /** Normalized pointer/target Y in [-1, 1] relative to model center. */
  y?: number
}

export interface Live2DTransformProjection {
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

export interface Live2DExpressionMappingObject {
  expression?: string
  motion?: Omit<Live2DMotionProjection, 'playbackId'>
  params?: readonly Live2DParameterOverride[]
}

export type Live2DExpressionMapping = string | Live2DExpressionMappingObject

export interface Live2DInstanceProjection extends Live2DAssetSource, Live2DTransformProjection {
  id: string
  visible: boolean
  plane: Live2DStagePlane
  expression?: string
  motion?: Live2DMotionProjection
  params?: readonly Live2DParameterOverride[]
  speakingCharacterId?: string
  lipSync?: Live2DLipSyncConfig
  autoBlink?: boolean
  autoBreath?: boolean
  physics?: boolean
  lookAt?: Live2DLookAtConfig
}

export interface Live2DCharacterBindingProjection extends Live2DAssetSource {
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
  expression?: string
  expressionMap?: Readonly<Record<string, Live2DExpressionMapping>>
  motion?: Live2DMotionProjection
  params?: readonly Live2DParameterOverride[]
  lipSync?: Live2DLipSyncConfig
  autoBlink?: boolean
  autoBreath?: boolean
  physics?: boolean
  lookAt?: Live2DLookAtConfig
}

export interface Live2DResolvedCharacterModel {
  characterId: string
  model: string
  assetType?: AssetType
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
  expression?: string
  motion?: Live2DMotionProjection
  params?: readonly Live2DParameterOverride[]
  lipSync?: Live2DLipSyncConfig
  autoBlink?: boolean
  autoBreath?: boolean
  physics?: boolean
  lookAt?: Live2DLookAtConfig
  contentPackageId?: string
  requiredRuntimePackages: readonly string[]
  metadata?: Readonly<Record<string, unknown>>
}

export interface Live2DViewProjection {
  revision: number
  requiredRuntimePackages?: readonly string[]
  instances: Readonly<Record<string, Live2DInstanceProjection>>
  characters: Readonly<Record<string, Live2DCharacterBindingProjection>>
}

export interface Live2DMotionEndedPayload {
  targetKind: 'instance' | 'character'
  targetId: string
  playbackId: string
  group: string
  index?: number
  name?: string
}

export interface Live2DErrorPayload {
  message: string
  error?: unknown
  targetKind?: 'instance' | 'character'
  targetId?: string
}

export const Live2DRenderToLogicEvents = {
  MOTION_ENDED: 'live2d/motion-ended',
  ERROR: 'live2d/error',
} as const

export type Live2DRenderToLogicEvent = typeof Live2DRenderToLogicEvents[keyof typeof Live2DRenderToLogicEvents]

export interface Live2DRenderToLogicEventPayloadMap {
  [Live2DRenderToLogicEvents.MOTION_ENDED]: Live2DMotionEndedPayload
  [Live2DRenderToLogicEvents.ERROR]: Live2DErrorPayload
}

export interface Live2DModel3MotionRef {
  file: string
  name?: string
  fadeInTime?: number
  fadeOutTime?: number
  sound?: string
}

export interface Live2DModel3Manifest {
  version: number
  moc: string
  textures: readonly string[]
  physics?: string
  pose?: string
  displayInfo?: string
  expressions: Readonly<Record<string, string>>
  motions: Readonly<Record<string, readonly Live2DModel3MotionRef[]>>
  lipSyncParameterIds: readonly string[]
  eyeBlinkParameterIds: readonly string[]
}

export function createInitialLive2DProjection(): Live2DViewProjection {
  return {
    revision: 0,
    requiredRuntimePackages: [],
    instances: {},
    characters: {},
  }
}

export function cloneLive2DProjection(projection?: Live2DViewProjection): Live2DViewProjection {
  if (!projection) {
    return createInitialLive2DProjection()
  }
  return {
    revision: projection.revision,
    requiredRuntimePackages: projection.requiredRuntimePackages ? [...projection.requiredRuntimePackages] : [],
    instances: Object.fromEntries(
      Object.entries(projection.instances || {}).map(([id, item]) => [id, cloneLive2DInstanceProjection(item)]),
    ),
    characters: Object.fromEntries(
      Object.entries(projection.characters || {}).map(([id, item]) => [id, cloneLive2DCharacterBindingProjection(item)]),
    ),
  }
}

export function cloneLive2DInstanceProjection(instance: Live2DInstanceProjection): Live2DInstanceProjection {
  return {
    ...instance,
    requiredRuntimePackages: instance.requiredRuntimePackages ? [...instance.requiredRuntimePackages] : undefined,
    motion: instance.motion ? { ...instance.motion } : undefined,
    params: instance.params?.map(param => ({ ...param })),
    lipSync: instance.lipSync
      ? {
          ...instance.lipSync,
          parameterIds: instance.lipSync.parameterIds ? [...instance.lipSync.parameterIds] : undefined,
        }
      : undefined,
    lookAt: instance.lookAt ? { ...instance.lookAt } : undefined,
    metadata: instance.metadata ? { ...instance.metadata } : undefined,
  }
}

export function cloneLive2DCharacterBindingProjection(
  binding: Live2DCharacterBindingProjection,
): Live2DCharacterBindingProjection {
  return {
    ...binding,
    requiredRuntimePackages: binding.requiredRuntimePackages ? [...binding.requiredRuntimePackages] : undefined,
    expressionMap: binding.expressionMap
      ? Object.fromEntries(
          Object.entries(binding.expressionMap).map(([key, value]) => [
            key,
            typeof value === 'string'
              ? value
              : {
                  ...value,
                  motion: value.motion ? { ...value.motion } : undefined,
                  params: value.params?.map(param => ({ ...param })),
                },
          ]),
        )
      : undefined,
    motion: binding.motion ? { ...binding.motion } : undefined,
    params: binding.params?.map(param => ({ ...param })),
    lipSync: binding.lipSync
      ? {
          ...binding.lipSync,
          parameterIds: binding.lipSync.parameterIds ? [...binding.lipSync.parameterIds] : undefined,
        }
      : undefined,
    lookAt: binding.lookAt ? { ...binding.lookAt } : undefined,
    metadata: binding.metadata ? { ...binding.metadata } : undefined,
  }
}

export function resolveCharacterLive2DProjection(
  character: Readonly<ViewCharacterProjection>,
  live2dProjection?: Readonly<Live2DViewProjection>,
): Live2DResolvedCharacterModel | undefined {
  const explicit = live2dProjection?.characters?.[character.id]
  const metadataBinding = normalizeMetadataBinding(character.id, character.metadata?.live2d)
  if (!explicit && !metadataBinding) {
    return undefined
  }
  const merged = mergeCharacterBinding(character.id, metadataBinding, explicit)
  if (!merged.model) {
    return undefined
  }

  const expressionKey = character.expression
  const mapped = expressionKey !== undefined
    ? merged.expressionMap?.[expressionKey]
    : undefined
  const resolvedExpression = mapped !== undefined
    ? (typeof mapped === 'string' ? mapped : mapped.expression)
    : (expressionKey ?? merged.expression)
  const mappedMotion = typeof mapped === 'object' && mapped !== null && mapped.motion
    ? {
        playbackId: `char-expr:${character.id}:${expressionKey}`,
        ...mapped.motion,
      }
    : undefined
  const mappedParams = typeof mapped === 'object' && mapped !== null ? mapped.params : undefined

  const requiredRuntimePackages = mergePackageIds(
    merged.contentPackageId ? [merged.contentPackageId] : undefined,
    merged.requiredRuntimePackages,
    collectRecordPackages(merged.metadata),
    collectRecordPackages(character.metadata),
  )

  return {
    characterId: character.id,
    model: merged.model,
    assetType: merged.assetType,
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
    expression: resolvedExpression,
    motion: merged.motion ?? mappedMotion,
    params: mergeParams(mappedParams, merged.params),
    lipSync: merged.lipSync
      ? {
          ...merged.lipSync,
          targetCharacterId: merged.lipSync.targetCharacterId ?? character.id,
        }
      : undefined,
    autoBlink: merged.autoBlink,
    autoBreath: merged.autoBreath,
    physics: merged.physics,
    lookAt: merged.lookAt,
    contentPackageId: merged.contentPackageId ?? contentPackageIdFromRecord(character.metadata),
    requiredRuntimePackages,
    metadata: merged.metadata ?? character.metadata,
  }
}

export function parseLive2DModel3Manifest(raw: unknown): Live2DModel3Manifest {
  if (!isPlainRecord(raw)) {
    throw new Error('Invalid Live2D model3.json manifest: expected JSON object.')
  }
  const refs = isPlainRecord(raw.FileReferences) ? raw.FileReferences : undefined
  const moc = refs && typeof refs.Moc === 'string' ? refs.Moc.trim() : ''
  if (!moc) {
    throw new Error('Invalid Live2D model3.json manifest: missing FileReferences.Moc.')
  }
  const textures = refs && Array.isArray(refs.Textures)
    ? refs.Textures.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : []

  const expressions: Record<string, string> = {}
  if (refs && Array.isArray(refs.Expressions)) {
    for (const entry of refs.Expressions) {
      if (isPlainRecord(entry) && typeof entry.Name === 'string' && typeof entry.File === 'string') {
        const name = entry.Name.trim()
        const file = entry.File.trim()
        if (name && file) {
          expressions[name] = file
        }
      }
    }
  }

  const motions: Record<string, Live2DModel3MotionRef[]> = {}
  if (refs && isPlainRecord(refs.Motions)) {
    for (const [group, items] of Object.entries(refs.Motions)) {
      if (!Array.isArray(items)) {
        continue
      }
      const parsedItems: Live2DModel3MotionRef[] = []
      for (const item of items) {
        if (!isPlainRecord(item) || typeof item.File !== 'string' || !item.File.trim()) {
          continue
        }
        parsedItems.push({
          file: item.File.trim(),
          ...(typeof item.Name === 'string' && item.Name.trim() ? { name: item.Name.trim() } : {}),
          ...(typeof item.FadeInTime === 'number' && Number.isFinite(item.FadeInTime) ? { fadeInTime: item.FadeInTime } : {}),
          ...(typeof item.FadeOutTime === 'number' && Number.isFinite(item.FadeOutTime) ? { fadeOutTime: item.FadeOutTime } : {}),
          ...(typeof item.Sound === 'string' && item.Sound.trim() ? { sound: item.Sound.trim() } : {}),
        })
      }
      motions[group] = parsedItems
    }
  }

  const lipSyncParameterIds: string[] = []
  const eyeBlinkParameterIds: string[] = []
  if (Array.isArray(raw.Groups)) {
    for (const group of raw.Groups) {
      if (!isPlainRecord(group) || group.Target !== 'Parameter' || !Array.isArray(group.Ids)) {
        continue
      }
      const ids = group.Ids.filter((id): id is string => typeof id === 'string' && id.length > 0)
      if (group.Name === 'LipSync') {
        lipSyncParameterIds.push(...ids)
      }
      else if (group.Name === 'EyeBlink') {
        eyeBlinkParameterIds.push(...ids)
      }
    }
  }

  return {
    version: typeof raw.Version === 'number' ? raw.Version : 3,
    moc,
    textures,
    ...(refs && typeof refs.Physics === 'string' && refs.Physics.trim() ? { physics: refs.Physics.trim() } : {}),
    ...(refs && typeof refs.Pose === 'string' && refs.Pose.trim() ? { pose: refs.Pose.trim() } : {}),
    ...(refs && typeof refs.DisplayInfo === 'string' && refs.DisplayInfo.trim() ? { displayInfo: refs.DisplayInfo.trim() } : {}),
    expressions,
    motions,
    lipSyncParameterIds: Array.from(new Set(lipSyncParameterIds)),
    eyeBlinkParameterIds: Array.from(new Set(eyeBlinkParameterIds)),
  }
}

export function resolveModelRelativeAssetPath(baseModelPath: string, relativeFile: string): string {
  const normalizedRelative = relativeFile.replace(/\\/g, '/').trim()
  if (
    !normalizedRelative
    || normalizedRelative.includes('\0')
    || normalizedRelative.startsWith('/')
    || /^[a-z][a-z0-9+.-]*:/i.test(normalizedRelative)
  ) {
    throw new Error(`Invalid Live2D asset path: "${relativeFile}".`)
  }
  const normalizedBase = baseModelPath.replace(/\\/g, '/').trim()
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
        throw new Error(`Live2D asset path escapes base model directory: "${relativeFile}".`)
      }
      resolved.pop()
      continue
    }
    resolved.push(segment)
  }
  if (resolved.length === 0) {
    throw new Error(`Invalid Live2D asset path: "${relativeFile}".`)
  }
  return resolved.join('/')
}

export function emitLive2DRenderToLogic<T extends Live2DRenderToLogicEvent>(
  pipeline: Pipeline,
  type: T,
  payload: Live2DRenderToLogicEventPayloadMap[T],
): Promise<void> {
  return pipeline.emit(type, payload)
}

export function onLive2DRenderToLogic<T extends Live2DRenderToLogicEvent>(
  pipeline: Pipeline,
  type: T,
  handler: (payload: Live2DRenderToLogicEventPayloadMap[T], context: PipelineContext<Live2DRenderToLogicEventPayloadMap[T]>) => void | Promise<void>,
): () => void {
  const listener = async (context: PipelineContext<Live2DRenderToLogicEventPayloadMap[T]>) => {
    await handler(context.event.payload, context)
  }
  pipeline.on(type, listener)
  return () => pipeline.off(type, listener)
}

function normalizeMetadataBinding(
  characterId: string,
  value: unknown,
): Partial<Live2DCharacterBindingProjection> | undefined {
  if (typeof value === 'string' && value.trim()) {
    return {
      characterId,
      model: value.trim(),
    }
  }
  if (!isPlainRecord(value)) {
    return undefined
  }
  if (typeof value.model !== 'string' || !value.model.trim()) {
    return undefined
  }
  return {
    ...(value as Partial<Live2DCharacterBindingProjection>),
    characterId,
    model: value.model.trim(),
  }
}

function mergeCharacterBinding(
  characterId: string,
  base: Partial<Live2DCharacterBindingProjection> | undefined,
  explicit: Live2DCharacterBindingProjection | undefined,
): Partial<Live2DCharacterBindingProjection> {
  const mergedExpressionMap = (base?.expressionMap || explicit?.expressionMap)
    ? {
        ...(base?.expressionMap || {}),
        ...(explicit?.expressionMap || {}),
      }
    : undefined
  return {
    ...(base || {}),
    ...(explicit || {}),
    characterId,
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

function mergeParams(
  first?: readonly Live2DParameterOverride[],
  second?: readonly Live2DParameterOverride[],
): readonly Live2DParameterOverride[] | undefined {
  if (!first?.length && !second?.length) {
    return undefined
  }
  const byId = new Map<string, Live2DParameterOverride>()
  for (const param of first || []) {
    byId.set(param.id, { ...param })
  }
  for (const param of second || []) {
    byId.set(param.id, { ...param })
  }
  return [...byId.values()]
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
