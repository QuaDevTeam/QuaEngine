import type {
  ActiveAnimationProjection,
  QuaViewProjection,
  UiFeatureSurfaceEntry,
  ViewBackgroundProjection,
  ViewCharacterProjection,
  ViewChoiceProjection,
  ViewDialogueProjection,
  ViewEffectProjection,
  ViewLayoutInput,
  ViewUiProjection,
} from '@quajs/render-core'
import {
  applyTrackValues,
  collectTrackValues,
  createUiFeatureSurfaceOverlays,
  createViewLayoutProjection,
  projectAudioProjection,
  projectBackground,
  projectCharacters,
  projectChoices,
  projectDialogue,
  projectEffect,
  projectLayerShaders,
  projectStageMotion,
  projectUiOverlay,
  resolveBackgroundLayers,
  viewAllowsDialogueChrome,
  viewAllowsHudChrome,
} from '@quajs/render-core'

import { sampleNativeSpriteLayerAnimations } from './sprite-animation'

type JsonRecord = Record<string, unknown>

export interface NativeRendererSafeAreaInsetsInput {
  top?: number
  right?: number
  bottom?: number
  left?: number
}

export interface NativeRendererStageContainerInput {
  width: number
  height: number
  devicePixelRatio?: number
  safeAreaInsets?: NativeRendererSafeAreaInsetsInput
}

export interface NativeRendererJsonFrameInput {
  layout?: unknown
  container?: NativeRendererStageContainerInput
  view: JsonRecord
}

export type NativeRendererEngineViewProjection = Readonly<JsonRecord & {
  layout?: unknown
  background?: unknown
  characters?: readonly unknown[]
  dialogue?: unknown
  flowControl?: unknown
  effects?: readonly unknown[]
  choices?: readonly unknown[]
  ui?: unknown
  plugins?: unknown
  animations?: readonly unknown[]
  sceneTransition?: unknown
  renderer?: unknown
}>

export interface CreateNativeRendererJsonFrameInputOptions {
  container?: NativeRendererStageContainerInput
  featureSurfaces?: readonly UiFeatureSurfaceEntry[]
  layout?: unknown
  projectAnimations?: boolean
  now?: number
}

export function createNativeRendererJsonFrameInput(
  view: NativeRendererEngineViewProjection,
  options: CreateNativeRendererJsonFrameInputOptions = {},
): NativeRendererJsonFrameInput {
  const frame: NativeRendererJsonFrameInput = {
    view: createNativeRendererViewProjection(view, {
      layout: options.layout,
      projectAnimations: options.projectAnimations,
      featureSurfaces: options.featureSurfaces,
      now: options.now,
    }),
  }
  const layout = cloneJsonValue(options.layout ?? view.layout)
  const container = cloneJsonValue(options.container)
  if (layout !== undefined) {
    frame.layout = layout
  }
  if (container !== undefined) {
    frame.container = container
  }
  return frame
}

export interface CreateNativeRendererViewProjectionOptions {
  layout?: unknown
  featureSurfaces?: readonly UiFeatureSurfaceEntry[]
  projectAnimations?: boolean
  now?: number
}

export function createNativeRendererViewProjection(
  view: NativeRendererEngineViewProjection,
  options: CreateNativeRendererViewProjectionOptions = {},
): JsonRecord {
  const animations = options.projectAnimations === false
    ? []
    : nativeAnimationProjections(view.animations)
  const now = options.now ?? Date.now()
  const plugins = asRecord(view.plugins)
  const background = projectNativeBackground(view.background, animations, now)
  const characters = projectNativeCharacters(view.characters, animations, now)
  const dialogue = projectNativeDialogue(view.dialogue, plugins?.dialogue, animations, now)
  const dialogueProjection = createNativeDialogueProjection(dialogue)
  const effects = projectNativeEffects(view.effects, animations, now)
  const choices = projectNativeChoices(view.choices, plugins?.choices, animations, now)
  const ui = projectNativeUi(view.ui, animations, now)
  const motion = projectStageMotion({ ...view, plugins: plugins ?? {}, animations } as unknown as QuaViewProjection, now)
  const featureOverlays = createUiFeatureSurfaceOverlays(view, options.featureSurfaces)
  // Loading is an exclusive resource-free UI scene. The destination remains
  // engine-owned, but must not demand its images before the loader can present.
  const loadingOverlay = featureOverlays.find(overlay => overlay.elementId === 'asset-loading' && overlay.visible !== false)
  const sourceUi = asRecord(view.ui)
  const chromeUi = {
    visible: sourceUi?.visible !== false,
    overlays: { ...asRecord(sourceUi?.overlays), ...Object.fromEntries(featureOverlays.map(overlay => [overlay.elementId, overlay])) },
  } as unknown as ViewUiProjection
  if (dialogueProjection && !viewAllowsDialogueChrome({ ui: chromeUi }))
    dialogueProjection.visible = false
  const audio = plugins?.audio
    ? projectAudioProjection<Record<string, unknown>>({ ...view, animations, plugins: plugins ?? {} } as unknown as Readonly<QuaViewProjection>, now)
    : undefined

  const layout = createViewLayoutProjection((options.layout ?? view.layout ?? undefined) as ViewLayoutInput | undefined)
  const stage = { width: layout.height * layout.aspectRatio, height: layout.height }
  const layerShaders = projectLayerShaders(animations, now)
  const embedLayers = createNativeEmbedLayersProjection(plugins, animations, now)
  const projected = omitUndefined({
    layerShaders: layerShaders.length ? layerShaders : undefined,
    sceneTransition: cloneJsonValue(view.sceneTransition),
    stage: createNativeMotionProjection(motion.stage),
    camera: createNativeMotionProjection(motion.camera),
    background: createNativeBackgroundProjection(background, stage),
    characters: Array.isArray(characters)
      ? characters.map(character => createNativeCharacterProjection(character, animations, now, plugins)).filter(isJsonRecord)
      : undefined,
    embedLayers: embedLayers.length > 0 ? embedLayers : undefined,
    dialogue: dialogueProjection,
    flowControl: cloneJsonValue(view.flowControl),
    effects: effects.length > 0
      ? effects.map(createNativeEffectProjection).filter(isJsonRecord)
      : undefined,
    choices: createNativeChoiceSetProjection(chromeUi.visible ? choices.choices : [], choices.panel),
    ui: chromeUi.visible
      ? mergeNativeUiProjection(createNativeUiProjection(ui), featureOverlays)
      : { visible: false, overlays: [] },
    audio: createNativeAudioProjection(audio),
    plugins: createNativePluginProjection(view.plugins),
    animations: cloneJsonValue(view.animations),
    renderer: createNativeRendererOptionsProjection(view.renderer),
  })
  if (loadingOverlay) {
    for (const key of ['background', 'characters', 'embedLayers', 'dialogue', 'choices', 'effects', 'animations', 'layerShaders', 'sceneTransition'])
      delete projected[key]
    projected.ui = mergeNativeUiProjection(undefined, [loadingOverlay])
  }
  const projectedUi = asRecord(projected.ui)
  if (projectedUi && chromeUi.visible && !viewAllowsHudChrome({ ui: chromeUi }))
    projectedUi.hideHudChrome = true
  return projected
}

function projectNativeEffects(
  effects: readonly unknown[] | undefined,
  animations: readonly Readonly<ActiveAnimationProjection>[],
  now: number,
): readonly unknown[] {
  if (!Array.isArray(effects))
    return []
  const records = effects.filter(isJsonRecord)
  return animations.length > 0
    ? records.map(effect => projectEffect(
        effect as unknown as Readonly<ViewEffectProjection>,
        animations,
        now,
      ))
    : records
}

function createNativeEffectProjection(effect: unknown): JsonRecord | undefined {
  const record = asRecord(effect)
  const id = stringValue(record?.id)
  const type = stringValue(record?.type)
  if (!record || !id || !type)
    return undefined
  const options = asRecord(record.options)
  return omitUndefined({
    id,
    type,
    target: stringValue(record.target),
    duration: finiteNumber(record.duration),
    intensity: finiteNumber(record.intensity),
    x: finiteNumber(record.x) ?? finiteNumber(options?.x),
    y: finiteNumber(record.y) ?? finiteNumber(options?.y),
    scale: finiteNumber(record.scale) ?? finiteNumber(options?.scale),
    rotation: finiteNumber(record.rotation) ?? finiteNumber(options?.rotation),
    opacity: finiteNumber(record.opacity) ?? finiteNumber(options?.opacity),
    color: stringValue(record.color) || stringValue(options?.color),
    provenance: createPackageProvenance(options),
  })
}

function nativeAnimationProjections(value: readonly unknown[] | undefined): readonly Readonly<ActiveAnimationProjection>[] {
  return Array.isArray(value)
    ? value.filter(isJsonRecord) as unknown as readonly Readonly<ActiveAnimationProjection>[]
    : []
}

function projectNativeBackground(
  background: unknown,
  animations: readonly Readonly<ActiveAnimationProjection>[],
  now: number,
): unknown {
  const record = asRecord(background)
  return record && animations.length > 0
    ? projectBackground(record as unknown as Readonly<ViewBackgroundProjection>, animations, now)
    : background
}

function projectNativeCharacters(
  characters: readonly unknown[] | undefined,
  animations: readonly Readonly<ActiveAnimationProjection>[],
  now: number,
): readonly unknown[] | undefined {
  return Array.isArray(characters) && animations.length > 0
    ? projectCharacters(characters.filter(isJsonRecord) as unknown as readonly Readonly<ViewCharacterProjection>[], animations, now)
    : characters
}

function projectNativeDialogue(
  dialogue: unknown,
  base: unknown,
  animations: readonly Readonly<ActiveAnimationProjection>[],
  now: number,
): unknown {
  const record = asRecord(dialogue)
  return record && (animations.length > 0 || asRecord(base))
    ? projectDialogue(
        record as unknown as Readonly<ViewDialogueProjection>,
        animations,
        now,
        asRecord(base),
      )
    : dialogue
}

function projectNativeChoices(
  choices: readonly unknown[] | undefined,
  base: unknown,
  animations: readonly Readonly<ActiveAnimationProjection>[],
  now: number,
): { choices: readonly unknown[] | undefined, panel?: unknown } {
  return Array.isArray(choices) && (animations.length > 0 || asRecord(base))
    ? projectChoices(
        choices.filter(isJsonRecord) as unknown as readonly Readonly<ViewChoiceProjection>[],
        animations,
        now,
        asRecord(base),
      )
    : { choices, panel: base }
}

function projectNativeUi(
  ui: unknown,
  animations: readonly Readonly<ActiveAnimationProjection>[],
  now: number,
): unknown {
  const record = asRecord(ui)
  const overlays = asRecord(record?.overlays)
  if (!record || !overlays || animations.length === 0) {
    return ui
  }
  return {
    ...record,
    overlays: Object.fromEntries(Object.entries(overlays).map(([elementId, overlay]) => [
      elementId,
      projectUiOverlay(asRecord(overlay) || {}, elementId, animations, now),
    ])),
  }
}

function createNativeRendererOptionsProjection(renderer: unknown): JsonRecord | undefined {
  const record = asRecord(renderer)
  if (!record) {
    return undefined
  }
  // Only forward targetFrameRate in the range [30, 240]. Other fields are
  // ignored here so unknown web-only fields do not reach the Rust validator.
  const fps = finiteNumber(record.targetFrameRate)
  if (fps == null || fps < 30 || fps > 240) {
    return undefined
  }
  return { targetFrameRate: Math.round(fps) }
}

function createNativePluginProjection(plugins: unknown): JsonRecord | undefined {
  const record = asRecord(plugins)
  if (!record) {
    return undefined
  }
  return omitUndefined({
    'fonts': createNativeFontsProjection(record.fonts),
    'asset-loading': cloneJsonValue(record['asset-loading']),
  })
}

function createNativeAudioProjection(audio: unknown): JsonRecord | undefined {
  const record = asRecord(audio)
  if (!record) {
    return undefined
  }
  const requiredRuntimePackages = stringArray(record.requiredRuntimePackages)
  const tracks = [
    createNativeAudioTrack(record.bgm, 'bgm', record),
    ...nativeAudioTrackList(record.bgmOutgoing, 'bgm', record),
    ...nativeAudioTrackList(record.voices, 'voice', record),
    ...nativeAudioTrackList(record.sfx, 'sfx', record),
    ...nativeAudioTrackList(record.ambients, 'ambient', record),
  ].filter(isJsonRecord)

  if (tracks.length === 0) {
    return undefined
  }

  return omitUndefined({
    listener: createNativeAudioListener(record.listener),
    tracks: tracks.map(track => mergeAudioRequiredPackages(track, requiredRuntimePackages)),
  })
}

function createNativeAudioListener(listener: unknown): JsonRecord | undefined {
  const record = asRecord(listener)
  if (!record)
    return undefined
  const pos = asRecord(record.position)
  const fwd = asRecord(record.forward)
  const up = asRecord(record.up)
  return {
    positionX: finiteNumber(pos?.x) ?? 0,
    positionY: finiteNumber(pos?.y) ?? 0,
    positionZ: finiteNumber(pos?.z) ?? 0,
    forwardX: finiteNumber(fwd?.x) ?? 0,
    forwardY: finiteNumber(fwd?.y) ?? 0,
    forwardZ: finiteNumber(fwd?.z) ?? -1,
    upX: finiteNumber(up?.x) ?? 0,
    upY: finiteNumber(up?.y) ?? 1,
    upZ: finiteNumber(up?.z) ?? 0,
  }
}

function createNativeAudioSpatial(spatial: unknown, outputProfile: unknown, sceneRoom: unknown): JsonRecord | undefined {
  const record = asRecord(spatial)
  if (!record)
    return undefined
  const bakedBinaural = record.bakedBinaural === true
  const profile = outputProfile === 'speakers' || outputProfile === 'off' ? outputProfile : 'headphones'
  const enabled = record.enabled !== false && !bakedBinaural && profile !== 'off'
  const requestedModel = record.panningModel === 'equalpower' ? 'equalpower' : 'hrtf'
  const panningModel = profile === 'speakers' ? 'equalpower' : requestedModel
  const distanceModel = record.distanceModel === 'linear' || record.distanceModel === 'exponential' ? record.distanceModel : 'inverse'
  const mode = typeof record.mode === 'string'
    ? record.mode
    : record.stageX !== undefined || record.stageY !== undefined
      ? 'stage'
      : record.azimuthDeg !== undefined || record.elevationDeg !== undefined || record.distance !== undefined
        ? 'polar'
        : 'cartesian'
  let x = finiteNumber(record.x) ?? 0
  let y = finiteNumber(record.y) ?? 0
  let z = finiteNumber(record.z) ?? -1
  if (mode === 'polar') {
    const az = ((finiteNumber(record.azimuthDeg) ?? 0) * Math.PI) / 180
    const el = (Math.min(90, Math.max(-90, finiteNumber(record.elevationDeg) ?? 0)) * Math.PI) / 180
    const dist = Math.max(0.01, finiteNumber(record.distance) ?? 1)
    x = dist * Math.cos(el) * Math.sin(az)
    y = dist * Math.sin(el)
    z = -dist * Math.cos(el) * Math.cos(az)
  }
  else if (mode === 'stage' || mode === 'character') {
    const width = Math.max(1, finiteNumber(record.stageWidth) ?? 1920)
    const height = Math.max(1, finiteNumber(record.stageHeight) ?? 1080)
    const nx = Math.min(1.5, Math.max(-1.5, ((finiteNumber(record.stageX) ?? width / 2) / width) * 2 - 1))
    const ny = Math.min(1, Math.max(-1, 1 - ((finiteNumber(record.stageY) ?? height / 2) / height) * 2))
    const spread = Math.min(180, Math.max(10, finiteNumber(record.stageSpreadDeg) ?? 100))
    const az = (nx * (spread / 2) * Math.PI) / 180
    const el = (ny * 20 * Math.PI) / 180
    const dist = Math.max(0.1, finiteNumber(record.stageDepth) ?? finiteNumber(record.distance) ?? 1.5)
    x = dist * Math.cos(el) * Math.sin(az)
    y = dist * Math.sin(el)
    z = -dist * Math.cos(el) * Math.cos(az)
  }
  const orientation = asRecord(record.orientation)
  const cone = asRecord(record.cone)
  const refDistance = Math.max(0.01, finiteNumber(record.refDistance) ?? 1)
  const maxDistance = Math.max(refDistance, finiteNumber(record.maxDistance) ?? 10000)
  const room = enabled ? createNativeAudioRoom(sceneRoom, record.roomSend) : undefined
  return {
    enabled,
    panningModel,
    distanceModel,
    x,
    y,
    z,
    orientationX: finiteNumber(orientation?.x) ?? 0,
    orientationY: finiteNumber(orientation?.y) ?? 0,
    orientationZ: finiteNumber(orientation?.z) ?? 1,
    refDistance,
    maxDistance,
    rolloffFactor: Math.max(0, finiteNumber(record.rolloffFactor) ?? 1),
    coneInnerAngle: Math.min(360, Math.max(0, finiteNumber(cone?.innerAngle) ?? 360)),
    coneOuterAngle: Math.min(360, Math.max(0, finiteNumber(cone?.outerAngle) ?? 360)),
    coneOuterGain: Math.min(1, Math.max(0, finiteNumber(cone?.outerGain) ?? 0)),
    bakedBinaural,
    ...(room ? { room } : {}),
  }
}

function createNativeAudioRoom(room: unknown, send: unknown): JsonRecord | undefined {
  const record = asRecord(room)
  const read = (key: string, fallback: number, min: number, max: number) =>
    Math.min(max, Math.max(min, finiteNumber(record?.[key]) ?? fallback))
  const level = record ? read('level', 0.16, 0, 1) * Math.min(1, Math.max(0, finiteNumber(send) ?? 1)) : 0
  return level > 0
    ? { sizeMeters: read('sizeMeters', 5, 1, 60), decayMs: read('decayMs', 400, 50, 8000), damping: read('damping', 0.5, 0, 1), level }
    : undefined
}

function nativeAudioTrackList(value: unknown, kind: string, audio: JsonRecord): JsonRecord[] {
  return Array.isArray(value)
    ? value.map(track => createNativeAudioTrack(track, kind, audio)).filter(isJsonRecord)
    : []
}

function createNativeAudioTrack(track: unknown, kind: string, audio: JsonRecord): JsonRecord | undefined {
  const record = asRecord(track)
  if (!record) {
    return undefined
  }
  const id = stringValue(record.id)
  const assetName = stringValue(record.assetKey) || stringValue(record.assetName)
  if (!id || !assetName) {
    return undefined
  }
  const state = nativeAudioPlaybackState(record.state)
  const volume = nativeAudioTrackVolume(record, audio, kind)
  const stages = [
    createNativeAudioProcessingStage(`track:${id}`, record),
    createNativeAudioProcessingStage(`bus:${kind}`, asRecord(asRecord(audio.buses)?.[kind])),
    createNativeAudioProcessingStage('bus:master', asRecord(asRecord(audio.buses)?.master)),
  ]
  const provenance = createPackageProvenance(record)

  return omitUndefined({
    id,
    kind,
    assetName,
    assetType: stringValue(record.assetType) || 'audio',
    loadMode: nativeAudioLoadMode(record.loadMode) || 'buffered',
    playbackState: state,
    looped: booleanValue(record.loop),
    volume,
    playbackRate: finiteNumber(record.playbackRate),
    durationMs: finiteNumber(record.durationMs),
    fadeInMs: finiteNumber(record.fadeInMs),
    fadeOutMs: finiteNumber(record.fadeOutMs),
    crossfadeMs: finiteNumber(record.crossfadeMs),
    playAt: finiteNumber(record.playAt),
    delayMs: finiteNumber(record.delayMs),
    seekMs: finiteNumber(record.seekMs),
    offsetMs: finiteNumber(record.offsetMs),
    processing: stages,
    effects: createNativeAudioEffects(record),
    spatial: createNativeAudioSpatial(record.spatial, audio.spatialOutputProfile, audio.room),
    provenance,
  })
}

function createNativeAudioProcessingStage(id: string, record: JsonRecord | undefined): JsonRecord {
  return {
    id,
    gainDb: finiteNumber(record?.gainDb) ?? 0,
    eq: Array.isArray(record?.eq) ? record.eq.map(createNativeAudioEqBand).filter(isJsonRecord) : [],
    automation: Array.isArray(record?.automation)
      ? record.automation.map(createNativeAudioAutomation).filter(isJsonRecord).filter(isStageAutomation)
      : [],
  }
}

/** Curves of effects are passed with the effect, and one unknown path would reject the whole track. */
function isStageAutomation({ propertyPath }: JsonRecord): boolean {
  return propertyPath === 'gainDb' || String(propertyPath).startsWith('eq[')
}

/** The state of a live effect is complete, so it only takes its curves along. */
function createNativeAudioEffects(track: JsonRecord): JsonRecord[] | undefined {
  const effects = Array.isArray(track.effects) ? track.effects.filter(isJsonRecord) : []
  if (!effects.length)
    return undefined
  const automation = Array.isArray(track.automation) ? track.automation.map(createNativeAudioAutomation).filter(isJsonRecord) : []
  return effects.map((effect) => {
    const prefix = `effects.${effect.name}.`
    const curves = automation
      .filter(item => String(item.propertyPath).startsWith(prefix))
      .map(item => ({ ...item, propertyPath: String(item.propertyPath).slice(prefix.length) }))
    return curves.length ? { ...effect, automation: curves } : effect
  })
}

function createNativeAudioEqBand(band: unknown): JsonRecord | undefined {
  const record = asRecord(band)
  if (!record)
    return undefined
  const frequency = finiteNumber(record.frequency)
  if (frequency === undefined)
    return undefined
  return omitUndefined({
    type: stringValue(record.type) || 'peaking',
    frequency,
    gainDb: finiteNumber(record.gainDb),
    q: finiteNumber(record.q),
    detune: finiteNumber(record.detune),
  })
}

function createNativeAudioAutomation(value: unknown): JsonRecord | undefined {
  const record = asRecord(value)
  const curve = asRecord(record?.curve)
  if (!record || !curve || !Array.isArray(curve.points))
    return undefined
  const points = curve.points.map((point) => {
    const item = asRecord(point)
    const at = finiteNumber(item?.at)
    const pointValue = finiteNumber(item?.value)
    return item && at !== undefined && pointValue !== undefined
      ? omitUndefined({ at, value: pointValue, easing: stringValue(item.easing) })
      : undefined
  }).filter(isJsonRecord)
  const target = stringValue(record.target)
  const propertyPath = stringValue(record.propertyPath)
  if (!target || !propertyPath || points.length === 0)
    return undefined
  return {
    target,
    propertyPath,
    curve: omitUndefined({
      points,
      duration: finiteNumber(curve.duration),
      loop: booleanValue(curve.loop),
    }),
  }
}

function mergeAudioRequiredPackages(track: JsonRecord, requiredRuntimePackages: string[]): JsonRecord {
  if (requiredRuntimePackages.length === 0) {
    return track
  }
  const provenance = asRecord(track.provenance)
  track.provenance = omitUndefined({
    ...(provenance || {}),
    requiredRuntimePackages: uniqueStrings([
      ...stringArray(provenance?.requiredRuntimePackages),
      ...requiredRuntimePackages,
    ]),
  })
  return track
}

function nativeAudioPlaybackState(state: unknown): 'playing' | 'paused' | 'stopping' | 'stopped' {
  if (state === 'paused') {
    return 'paused'
  }
  if (state === 'stopping') {
    return 'stopping'
  }
  if (state === 'idle' || state === 'stopped') {
    return 'stopped'
  }
  return 'playing'
}

function nativeAudioLoadMode(value: unknown): 'buffered' | 'streamed' | undefined {
  return value === 'streamed' || value === 'buffered' ? value : undefined
}

function nativeAudioTrackVolume(track: JsonRecord, audio: JsonRecord, kind: string): number {
  const masterBus = asRecord(asRecord(audio.buses)?.master)
  const kindBus = asRecord(asRecord(audio.buses)?.[kind])
  return normalizedLinearGain([
    finiteNumber(masterBus?.gainDb),
    finiteNumber(kindBus?.gainDb),
    finiteNumber(track.gainDb),
  ])
}

function normalizedLinearGain(gainDbValues: Array<number | undefined>): number {
  let totalGainDb = 0
  for (const value of gainDbValues) {
    totalGainDb += value ?? 0
  }
  if (!Number.isFinite(totalGainDb)) {
    return 1
  }
  return Math.min(16, Math.max(0, 10 ** (totalGainDb / 20)))
}

function createNativeFontsProjection(fonts: unknown): JsonRecord | undefined {
  const record = asRecord(fonts)
  if (!record) {
    return undefined
  }
  const faces = Array.isArray(record.faces)
    ? record.faces.map(createNativeFontFaceProjection).filter(isJsonRecord)
    : []
  return omitUndefined({
    revision: integerValue(record.revision) ?? 0,
    requiredRuntimePackages: uniqueStrings(stringArray(record.requiredRuntimePackages)),
    faces,
  })
}

function createNativeFontFaceProjection(face: unknown): JsonRecord | undefined {
  const record = asRecord(face)
  if (!record) {
    return undefined
  }
  const family = stringValue(record.family)
  const assetName = stringValue(record.assetName)
  if (!family || !assetName) {
    return undefined
  }
  return omitUndefined({
    id: stringValue(record.id),
    family,
    assetName,
    assetType: stringValue(record.assetType) || stringValue(record.type) || 'fonts',
    locale: stringValue(record.locale),
    style: stringValue(record.style),
    weight: typeof record.weight === 'string' || typeof record.weight === 'number'
      ? record.weight
      : undefined,
    stretch: stringValue(record.stretch),
    display: stringValue(record.display),
    unicodeRange: stringValue(record.unicodeRange),
    featureSettings: stringValue(record.featureSettings),
    variationSettings: stringValue(record.variationSettings),
    ascentOverride: stringValue(record.ascentOverride),
    descentOverride: stringValue(record.descentOverride),
    lineGapOverride: stringValue(record.lineGapOverride),
    provenance: createPackageProvenance(record),
  })
}

function createNativeDialogueProjection(dialogue: unknown): JsonRecord | undefined {
  const record = asRecord(dialogue)
  if (!record) {
    return undefined
  }
  const text = createNativeRichTextContent(record.text ?? '')
  return omitUndefined({
    ...createNativeMotionProjection(record),
    revision: integerValue(record.revision),
    visible: record.visible !== false,
    characterId: stringValue(record.characterId),
    characterName: stringValue(record.characterName),
    avatar: createNativeDialogueAvatarProjection(record.avatar),
    speaker: record.speaker !== undefined ? createNativeRichTextContent(record.speaker) : undefined,
    speakerStyle: createNativeRichTextStyle(record.speakerStyle),
    text,
    mode: record.mode === 'narration' ? 'narration' : 'say',
    typewriter: cloneJsonValue(record.typewriter),
    provenance: createPackageProvenance(record),
  })
}

function createNativeDialogueAvatarProjection(avatar: unknown): JsonRecord | undefined {
  const record = asRecord(avatar)
  if (!record) {
    return undefined
  }
  const assetName = stringValue(record.assetName) || stringValue(record.name)
  if (!assetName) {
    return undefined
  }
  return omitUndefined({
    assetType: stringValue(record.assetType) || stringValue(record.type) || 'images',
    assetName,
    provenance: createPackageProvenance({
      ...record,
      contentPackageId: stringValue(record.contentPackageId) || stringValue(record.runtimePackageId),
    }),
  })
}

function createNativeChoiceSetProjection(choices: readonly unknown[] | undefined, panel?: unknown): JsonRecord | undefined {
  if (!Array.isArray(choices)) {
    return undefined
  }
  return omitUndefined({
    ...createNativeMotionProjection(panel),
    visible: choices.length > 0,
    choices: choices.map(createNativeChoiceProjection).filter(isJsonRecord),
    provenance: mergePackageProvenance(choices.map(createPackageProvenance)),
  })
}

function createNativeChoiceProjection(choice: unknown): JsonRecord | undefined {
  const record = asRecord(choice)
  if (!record) {
    return undefined
  }
  const id = stringValue(record.id)
  const text = stringValue(record.text)
  if (!id || text === undefined) {
    return undefined
  }
  return omitUndefined({
    ...createNativeMotionProjection(record),
    id,
    text,
    enabled: record.enabled !== false,
    provenance: createPackageProvenance(record),
  })
}

function createNativeUiProjection(ui: unknown): JsonRecord | undefined {
  const record = asRecord(ui)
  if (!record) {
    return {
      visible: true,
      overlays: [],
    }
  }
  const overlays = asRecord(record.overlays)
  return omitUndefined({
    visible: record.visible !== false,
    overlays: overlays
      ? Object.entries(overlays).map(([elementId, overlay]) => createNativeUiOverlayProjection(elementId, overlay)).filter(isJsonRecord)
      : [],
    provenance: createPackageProvenance(record),
  })
}

function mergeNativeUiProjection(
  ui: JsonRecord | undefined,
  featureOverlays: readonly unknown[],
): JsonRecord | undefined {
  if (featureOverlays.length === 0) {
    return ui
  }
  const overlays = new Map<string, JsonRecord>()
  for (const overlay of Array.isArray(ui?.overlays) ? ui.overlays : []) {
    const record = asRecord(overlay)
    const elementId = stringValue(record?.elementId)
    if (record && elementId) {
      overlays.set(elementId, record)
    }
  }
  for (const overlay of featureOverlays) {
    const record = asRecord(overlay)
    const elementId = stringValue(record?.elementId)
    const projected = elementId ? createNativeUiOverlayProjection(elementId, record) : undefined
    if (projected && elementId) {
      overlays.set(elementId, projected)
    }
  }
  return omitUndefined({
    ...(ui || {}),
    visible: ui?.visible !== false,
    overlays: [...overlays.values()],
  })
}

function createNativeUiOverlayProjection(elementId: string, overlay: unknown): JsonRecord | undefined {
  const record = asRecord(overlay)
  if (!record) {
    return undefined
  }
  const scene = createNativeUiSceneProjection(record.scene)
  return omitUndefined({
    elementId,
    ...createNativeMotionProjection(record),
    visible: record.visible !== false,
    renderMode: nativeUiRenderMode(record.renderMode, scene?.renderMode),
    interactive: booleanValue(record.interactive),
    overlayStack: stringValue(record.overlayStack),
    stackPriority: integerValue(record.stackPriority),
    zIndex: integerValue(record.zIndex),
    surface: createNativeUiSurfaceProjection(record.surface),
    scene,
    provenance: createPackageProvenance(record),
  })
}

function createNativeUiSceneProjection(scene: unknown): JsonRecord | undefined {
  const record = asRecord(scene)
  if (!record) {
    return undefined
  }
  const id = stringValue(record.id)
  if (!id) {
    return undefined
  }
  return omitUndefined({
    id,
    renderMode: nativeUiRenderMode(record.renderMode),
    interactive: booleanValue(record.interactive),
    surface: createNativeUiSurfaceProjection(record.surface),
    overlay: createNativeUiSceneShellProjection(record.overlay),
  })
}

function createNativeUiSceneShellProjection(overlay: unknown): JsonRecord | undefined {
  const record = asRecord(overlay)
  if (!record) {
    return undefined
  }
  return omitUndefined({
    overlayStack: stringValue(record.overlayStack),
    stackPriority: integerValue(record.stackPriority),
    zIndex: integerValue(record.zIndex),
  })
}

function createNativeUiSurfaceProjection(surface: unknown): JsonRecord | undefined {
  const record = asRecord(surface)
  if (!record) {
    return undefined
  }
  const key = stringValue(record.key)
  if (!key) {
    return undefined
  }
  const transition = asRecord(record.pageTransition)
  const durationMs = finiteNumber(transition?.durationMs)
  return omitUndefined({
    key,
    pageTransition: typeof transition?.key === 'string' && durationMs !== undefined
      ? { key: transition.key, durationMs: Math.max(0, durationMs) }
      : undefined,
    safeAreaAnchor: Array.isArray(record.safeAreaAnchor) && record.safeAreaAnchor.length === 2 && record.safeAreaAnchor.every(Number.isFinite) ? record.safeAreaAnchor : undefined,
    root: cloneJsonValue(record.root),
  })
}

interface BackgroundBox { width: number, height: number }

function backgroundDimension(value: unknown, extent: number): number | undefined {
  if (typeof value !== 'string')
    return finiteNumber(value)
  const match = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))(%|px)$/.exec(value.trim())
  return match ? Number(match[1]) * (match[2] === '%' ? extent / 100 : 1) : undefined
}

function createNativeBackgroundProjection(background: unknown, parent: BackgroundBox): JsonRecord | undefined {
  const record = asRecord(background)
  if (!record) {
    return undefined
  }
  const mode = stringValue(record.mode)
  if (!mode) {
    return undefined
  }
  const crossfade = asRecord(record.crossfade)
  const shader = asRecord(record.shaderTransition)
  const pictures = asRecord(shader?.pictures)
  const width = backgroundDimension(record.width, parent.width)
  const height = backgroundDimension(record.height, parent.height)
  const box = { width: width ?? parent.width, height: height ?? parent.height }
  return omitUndefined({
    mode,
    crossfade: crossfade ? { progress: crossfade.progress, from: createNativeBackgroundProjection(crossfade.from, parent), to: createNativeBackgroundProjection(crossfade.to, parent) } : undefined,
    preparationId: stringValue(record.preparationId),
    shaderTransition: shader
      ? omitUndefined({
          shader: cloneJsonValue(shader.shader),
          progress: finiteNumber(shader.progress),
          incomingLayerIds: cloneJsonValue(shader.incomingLayerIds),
          pictures: pictures ? { from: createNativeBackgroundProjection(pictures.from, parent), to: createNativeBackgroundProjection(pictures.to, parent) } : undefined,
        })
      : undefined,
    assetName: stringValue(record.assetName),
    assetType: stringValue(record.assetType),
    fit: stringValue(record.fit),
    origin: stringValue(record.origin),
    width,
    height,
    x: finiteNumber(record.x),
    y: finiteNumber(record.y),
    scale: finiteNumber(record.scale),
    rotation: finiteNumber(record.rotation),
    opacity: finiteNumber(record.opacity),
    composition: createNativeBackgroundCompositionProjection(record.composition),
    characterLighting: createNativeCharacterLightingProjection(record.characterLighting),
    layers: mode === 'layered'
      ? resolveBackgroundLayers(record as unknown as ViewBackgroundProjection).map(layer => createNativeBackgroundLayerProjection(layer, box)).filter(isJsonRecord)
      : Array.isArray(record.layers)
        ? record.layers.map(layer => createNativeBackgroundLayerProjection(layer, box)).filter(isJsonRecord)
        : [],
    video: createNativeBackgroundVideoProjection(record.video, 'base', record),
    provenance: createPackageProvenance(record),
  })
}

function createNativeCharacterLightingProjection(value: unknown): JsonRecord | undefined {
  const lighting = asRecord(value)
  if (!lighting)
    return undefined
  const bounded = (value: unknown, fallback: number, max = 1) =>
    Math.min(max, Math.max(0, finiteNumber(value) ?? fallback))
  const tuple = (value: unknown, defaults: number[], max = 1) =>
    defaults.map((fallback, index) => bounded(Array.isArray(value) ? value[index] : undefined, fallback, max))
  const shade = asRecord(lighting.shade)
  return omitUndefined({
    ambient: tuple(lighting.ambient, [1, 1, 1], 1.5),
    shade: shade
      ? {
          color: tuple(shade.color, [1, 1, 1]),
          from: tuple(shade.from, [0, 0]),
          to: tuple(shade.to, [1, 1]),
        }
      : undefined,
  })
}

function createNativeBackgroundLayerProjection(layer: unknown, parent: BackgroundBox): JsonRecord | undefined {
  const record = asRecord(layer)
  if (!record) {
    return undefined
  }
  const id = stringValue(record.id)
  const assetName = stringValue(record.assetName)
  if (!id || !assetName) {
    return undefined
  }
  return omitUndefined({
    id,
    assetName,
    assetType: stringValue(record.assetType),
    video: record.assetType === 'video'
      ? createNativeBackgroundVideoProjection({ ...asRecord(record.video), assetName }, stringValue(record.videoSlot) ?? `layer:${id}`, record)
      : undefined,
    visible: record.visible !== false,
    fit: stringValue(record.fit),
    origin: stringValue(record.origin),
    width: backgroundDimension(record.width, parent.width),
    height: backgroundDimension(record.height, parent.height),
    x: finiteNumber(record.x),
    y: finiteNumber(record.y),
    scale: finiteNumber(record.scale),
    rotation: finiteNumber(record.rotation),
    opacity: finiteNumber(record.opacity),
    composition: createNativeBackgroundCompositionProjection(record.composition),
    zIndex: integerValue(record.zIndex),
    provenance: createPackageProvenance(record),
  })
}

function createNativeBackgroundCompositionProjection(composition: unknown): JsonRecord | undefined {
  const record = asRecord(composition)
  if (!record)
    return undefined
  const filter = asRecord(record.filter)
  const mask = asRecord(record.mask)
  return omitUndefined({
    blendMode: stringValue(record.blendMode),
    isolation: booleanValue(record.isolation),
    filter: filter
      ? omitUndefined({
          blur: finiteNumber(filter.blur),
          brightness: finiteNumber(filter.brightness),
          contrast: finiteNumber(filter.contrast),
          saturate: finiteNumber(filter.saturate),
          hueRotate: finiteNumber(filter.hueRotate),
          grayscale: finiteNumber(filter.grayscale),
          sepia: finiteNumber(filter.sepia),
          invert: finiteNumber(filter.invert),
          dropShadow: stringValue(filter.dropShadow),
        })
      : undefined,
    mask: mask
      ? omitUndefined({
          assetName: stringValue(mask.assetName),
          assetType: stringValue(mask.assetType),
          mode: stringValue(mask.mode),
          position: stringValue(mask.position),
          size: stringValue(mask.size),
          repeat: stringValue(mask.repeat),
        })
      : undefined,
  })
}

function createNativeBackgroundVideoProjection(video: unknown, slot: string, owner: JsonRecord): JsonRecord | undefined {
  const record = asRecord(video)
  if (!record) {
    return undefined
  }
  const assetName = stringValue(record.assetName)
  if (!assetName) {
    return undefined
  }
  return omitUndefined({
    assetName,
    slot,
    playbackId: stringValue(record.playbackId),
    loop: record.loop !== false,
    muted: record.muted !== false,
    volume: finiteNumber(record.volume),
    playbackRate: finiteNumber(record.playbackRate),
    seekMs: finiteNumber(record.seekMs),
    offsetMs: finiteNumber(record.offsetMs),
    poster: stringValue(record.poster),
    fit: stringValue(record.fit),
    origin: stringValue(record.origin),
    opacity: finiteNumber(record.opacity),
    provenance: mergePackageProvenance([createPackageProvenance(record), createPackageProvenance(owner)]),
  })
}

function createNativeCharacterProjection(
  character: unknown,
  animations: readonly Readonly<ActiveAnimationProjection>[],
  now: number,
  plugins?: JsonRecord,
): JsonRecord | undefined {
  const record = asRecord(character)
  if (!record) {
    return undefined
  }
  const id = stringValue(record.id)
  const name = stringValue(record.name)
  if (!id || !name) {
    return undefined
  }
  return omitUndefined({
    id,
    name,
    visible: record.visible !== false,
    sprite: stringValue(record.sprite),
    expression: stringValue(record.expression),
    spriteLayerAnimationValues: sampleNativeSpriteLayerAnimations(id, animations, now),
    spriteLayers: createNativeSpriteLayers(record.metadata),
    spriteBase: createNativeSpriteLayers({ spriteLayers: [asRecord(record.metadata)?.spriteBase] })?.[0],
    embed: createNativeCharacterEmbedProjection(id, record, plugins),
    position: createNativeCharacterPosition(record.position),
    opacity: finiteNumber(record.opacity),
    layer: integerValue(record.layer),
    provenance: createPackageProvenance(record),
  })
}

const EMBED_LAYER_PLANES = new Set(['scene', 'subject', 'stage', 'safe', 'overlay', 'screen'])

function normalizeEmbedLayerPlane(value: unknown): string | undefined {
  return typeof value === 'string' && EMBED_LAYER_PLANES.has(value) ? value : undefined
}

function readAnimatedRecord(
  source: JsonRecord,
  target: string,
  animations: readonly Readonly<ActiveAnimationProjection>[],
  now: number,
): JsonRecord {
  if (animations.length === 0)
    return source
  const tracks = collectTrackValues(animations, target, now)
  if (tracks.length === 0)
    return source
  const cloned = cloneJsonValue(source) ?? { ...source }
  applyTrackValues(cloned, tracks)
  return cloned
}

function createNativeEmbedLayersProjection(
  plugins: JsonRecord | undefined,
  animations: readonly Readonly<ActiveAnimationProjection>[],
  now: number,
): JsonRecord[] {
  if (!plugins)
    return []
  const layers: JsonRecord[] = []
  for (const rawItem of readRawEmbedLayerItems(plugins.embedLayers)) {
    const id = stringValue(rawItem.id)
    if (!id)
      continue
    const item = readAnimatedRecord(rawItem, `embedLayer:${id}`, animations, now)
    layers.push(buildNativeEmbedLayerItem(id, stringValue(item.type), stringValue(item.src), item, cloneJsonValue(asRecord(item.props)), createPackageProvenance(item)))
  }

  const live2d = asRecord(plugins.live2d)
  const live2dPluginProvenance = createPackageProvenance(live2d)
  const live2dInstances = asRecord(live2d?.instances)
  if (live2dInstances) {
    for (const [instanceId, rawInst] of Object.entries(live2dInstances)) {
      const base = asRecord(rawInst)
      if (!base)
        continue
      const item = readAnimatedRecord(base, `live2dInstance:${instanceId}`, animations, now)
      const id = stringValue(item.id) || instanceId
      const model = stringValue(item.model)
      if (!id || !model)
        continue
      const props = omitUndefined({
        instanceId: id,
        model,
        assetType: stringValue(item.assetType),
        flipX: booleanValue(item.flipX),
        flipY: booleanValue(item.flipY),
        expression: stringValue(item.expression),
        motion: cloneJsonValue(item.motion),
        params: cloneJsonValue(item.params),
        lipSync: cloneJsonValue(item.lipSync),
        autoBlink: booleanValue(item.autoBlink),
        autoBreath: booleanValue(item.autoBreath),
        physics: booleanValue(item.physics),
        lookAt: cloneJsonValue(item.lookAt),
        metadata: cloneJsonValue(item.metadata),
      })
      const provenance = mergePackageProvenance([createPackageProvenance(item), live2dPluginProvenance])
      layers.push(buildNativeEmbedLayerItem(`live2d:${id}`, 'live2d', model, item, props, provenance))
    }
  }

  const spine = asRecord(plugins.spine)
  const spinePluginProvenance = createPackageProvenance(spine)
  const spineInstances = asRecord(spine?.instances)
  if (spineInstances) {
    for (const [instanceId, rawInst] of Object.entries(spineInstances)) {
      const base = asRecord(rawInst)
      if (!base)
        continue
      const item = readAnimatedRecord(base, `spineInstance:${instanceId}`, animations, now)
      const id = stringValue(item.id) || instanceId
      const skeleton = stringValue(item.skeleton)
      if (!id || !skeleton)
        continue
      const props = omitUndefined({
        instanceId: id,
        skeleton,
        atlas: stringValue(item.atlas) || inferNativeSpineAtlasPath(skeleton),
        assetType: stringValue(item.assetType),
        premultipliedAlpha: booleanValue(item.premultipliedAlpha),
        flipX: booleanValue(item.flipX),
        flipY: booleanValue(item.flipY),
        skin: stringValue(item.skin),
        skins: Array.isArray(item.skins) ? stringArray(item.skins) : undefined,
        tracks: cloneJsonValue(item.tracks),
        timeScale: finiteNumber(item.timeScale),
        defaultMix: finiteNumber(item.defaultMix),
        lipSync: cloneJsonValue(item.lipSync),
        metadata: cloneJsonValue(item.metadata),
      })
      const provenance = mergePackageProvenance([createPackageProvenance(item), spinePluginProvenance])
      layers.push(buildNativeEmbedLayerItem(`spine:${id}`, 'spine', skeleton, item, props, provenance))
    }
  }

  return layers
}

function readRawEmbedLayerItems(raw: unknown): JsonRecord[] {
  const record = asRecord(raw)
  if (Array.isArray(raw))
    return raw.filter(isJsonRecord)
  if (!record)
    return []
  const collection = record.items ?? record.layers ?? record
  if (Array.isArray(collection))
    return collection.filter(isJsonRecord)
  const obj = asRecord(collection)
  return obj ? Object.values(obj).filter(isJsonRecord) : []
}

function buildNativeEmbedLayerItem(
  id: string,
  type: string | undefined,
  src: string | undefined,
  item: JsonRecord,
  props: JsonRecord | undefined,
  provenance: JsonRecord | undefined,
): JsonRecord {
  return omitUndefined({
    id,
    type,
    src,
    plane: normalizeEmbedLayerPlane(item.plane) ?? 'stage',
    visible: item.visible !== false,
    x: finiteNumber(item.x),
    y: finiteNumber(item.y),
    xPercent: finiteNumber(item.xPercent),
    yPercent: finiteNumber(item.yPercent),
    width: finiteNumber(item.width),
    height: finiteNumber(item.height),
    anchorX: finiteNumber(item.anchorX),
    anchorY: finiteNumber(item.anchorY),
    scale: finiteNumber(item.scale),
    scaleX: finiteNumber(item.scaleX),
    scaleY: finiteNumber(item.scaleY),
    rotation: finiteNumber(item.rotation),
    opacity: finiteNumber(item.opacity),
    zIndex: integerValue(item.zIndex),
    props: props && Object.keys(props).length > 0 ? props : undefined,
    provenance,
  })
}

function createNativeCharacterEmbedProjection(
  characterId: string,
  character: JsonRecord,
  plugins?: JsonRecord,
): JsonRecord | undefined {
  const metadata = asRecord(character.metadata)
  const explicitEmbed = asRecord(metadata?.embed)
  if (explicitEmbed) {
    return buildNativeCharacterEmbedPayload(
      stringValue(explicitEmbed.type),
      stringValue(explicitEmbed.src),
      explicitEmbed,
      cloneJsonValue(asRecord(explicitEmbed.props)),
      mergePackageProvenance([createPackageProvenance(explicitEmbed), createPackageProvenance(character)]),
    )
  }

  const live2dBinding = resolveStructuralLive2DCharacterBinding(characterId, character, metadata, plugins)
  if (live2dBinding)
    return live2dBinding

  return resolveStructuralSpineCharacterBinding(characterId, character, metadata, plugins)
}

function buildNativeCharacterEmbedPayload(
  type: string | undefined,
  src: string | undefined,
  source: JsonRecord,
  props: JsonRecord | undefined,
  provenance: JsonRecord | undefined,
): JsonRecord {
  return omitUndefined({
    type,
    src,
    width: finiteNumber(source.width),
    height: finiteNumber(source.height),
    scale: finiteNumber(source.scale),
    scaleX: finiteNumber(source.scaleX),
    scaleY: finiteNumber(source.scaleY),
    offsetX: finiteNumber(source.offsetX),
    offsetY: finiteNumber(source.offsetY),
    anchorX: finiteNumber(source.anchorX),
    anchorY: finiteNumber(source.anchorY),
    flipX: booleanValue(source.flipX),
    flipY: booleanValue(source.flipY),
    props: props && Object.keys(props).length > 0 ? props : undefined,
    provenance,
  })
}

function resolveStructuralLive2DCharacterBinding(
  characterId: string,
  character: JsonRecord,
  metadata: JsonRecord | undefined,
  plugins?: JsonRecord,
): JsonRecord | undefined {
  const live2dPlugin = asRecord(plugins?.live2d)
  const explicit = asRecord(asRecord(live2dPlugin?.characters)?.[characterId])
  const metaRaw = metadata?.live2d
  const base = typeof metaRaw === 'string' && metaRaw.trim()
    ? { model: metaRaw.trim() }
    : asRecord(metaRaw)
  if (!explicit && !base)
    return undefined
  const merged: JsonRecord = { ...(base || {}), ...(explicit || {}) }
  const model = stringValue(merged.model)?.trim()
  if (!model)
    return undefined

  const expressionMap = { ...(asRecord(base?.expressionMap) || {}), ...(asRecord(explicit?.expressionMap) || {}) }
  const expressionKey = stringValue(character.expression)
  const mapped = expressionKey !== undefined ? expressionMap[expressionKey] : undefined
  const mappedRecord = asRecord(mapped)
  const resolvedExpression = mapped !== undefined
    ? (typeof mapped === 'string' ? mapped : stringValue(mappedRecord?.expression))
    : (expressionKey ?? stringValue(merged.expression))
  const mappedMotion = mappedRecord && asRecord(mappedRecord.motion)
    ? { playbackId: `char-expr:${characterId}:${expressionKey}`, ...cloneJsonValue(asRecord(mappedRecord.motion)) }
    : undefined
  const params = mergeLive2DParams(
    Array.isArray(mappedRecord?.params) ? mappedRecord.params : undefined,
    Array.isArray(merged.params) ? merged.params : undefined,
  )
  const lipSync = asRecord(merged.lipSync)
    ? { ...cloneJsonValue(asRecord(merged.lipSync)), targetCharacterId: stringValue(asRecord(merged.lipSync)?.targetCharacterId) ?? characterId }
    : undefined
  const mergedMetadata = (asRecord(base?.metadata) || asRecord(explicit?.metadata))
    ? { ...(asRecord(base?.metadata) || {}), ...(asRecord(explicit?.metadata) || {}) }
    : metadata

  const props = omitUndefined({
    characterId,
    model,
    assetType: stringValue(merged.assetType),
    expression: resolvedExpression,
    motion: cloneJsonValue(merged.motion) ?? mappedMotion,
    params,
    lipSync,
    autoBlink: booleanValue(merged.autoBlink),
    autoBreath: booleanValue(merged.autoBreath),
    physics: booleanValue(merged.physics),
    lookAt: cloneJsonValue(merged.lookAt),
    metadata: cloneJsonValue(mergedMetadata),
  })
  const provenance = mergePackageProvenance([
    createPackageProvenance(explicit),
    createPackageProvenance(base),
    createPackageProvenance(mergedMetadata),
    createPackageProvenance(character),
  ])
  return buildNativeCharacterEmbedPayload('live2d', model, merged, props, provenance)
}

function mergeLive2DParams(first?: readonly unknown[], second?: readonly unknown[]): JsonRecord[] | undefined {
  if (!first?.length && !second?.length)
    return undefined
  const byId = new Map<string, JsonRecord>()
  for (const raw of [...(first || []), ...(second || [])]) {
    const param = asRecord(raw)
    const id = stringValue(param?.id)
    if (param && id)
      byId.set(id, cloneJsonValue(param)!)
  }
  return byId.size > 0 ? [...byId.values()] : undefined
}

function resolveStructuralSpineCharacterBinding(
  characterId: string,
  character: JsonRecord,
  metadata: JsonRecord | undefined,
  plugins?: JsonRecord,
): JsonRecord | undefined {
  const spinePlugin = asRecord(plugins?.spine)
  const explicit = asRecord(asRecord(spinePlugin?.characters)?.[characterId])
  const metaRaw = metadata?.spine
  const base = typeof metaRaw === 'string' && metaRaw.trim()
    ? { skeleton: metaRaw.trim(), tracks: [] }
    : asRecord(metaRaw)
  if (!explicit && !base)
    return undefined
  const merged: JsonRecord = { ...(base || {}), ...(explicit || {}) }
  const skeleton = stringValue(merged.skeleton)?.trim()
  if (!skeleton)
    return undefined

  let skin = stringValue(merged.skin)
  let skins = Array.isArray(merged.skins) ? stringArray(merged.skins) : undefined
  const explicitTracks = Array.isArray(explicit?.tracks) ? explicit.tracks : []
  const baseTracks = Array.isArray(base?.tracks) ? base.tracks : []
  const rawTracks = explicitTracks.length > 0 ? explicitTracks : baseTracks
  const tracks: JsonRecord[] = rawTracks.filter(isJsonRecord).map(t => cloneJsonValue(t)!)

  const expressionMap = { ...(asRecord(base?.expressionMap) || {}), ...(asRecord(explicit?.expressionMap) || {}) }
  const expressionKey = stringValue(character.expression)
  if (expressionKey !== undefined) {
    const mapped = expressionMap[expressionKey]
    const mappedRecord = asRecord(mapped)
    const exprTrackIndex = integerValue(mappedRecord?.trackIndex) ?? 1
    let exprAnimation: string | undefined
    let exprLoop = false
    let exprMixDuration: number | undefined
    let exprAlpha: number | undefined

    if (typeof mapped === 'string') {
      exprAnimation = mapped
    }
    else if (mappedRecord) {
      if (stringValue(mappedRecord.skin) !== undefined)
        skin = stringValue(mappedRecord.skin)
      if (Array.isArray(mappedRecord.skins))
        skins = stringArray(mappedRecord.skins)
      exprAnimation = stringValue(mappedRecord.animation)
      exprLoop = mappedRecord.loop === true
      exprMixDuration = finiteNumber(mappedRecord.mixDuration)
      exprAlpha = finiteNumber(mappedRecord.alpha)
    }
    else {
      exprAnimation = expressionKey
    }

    if (exprAnimation && !tracks.some(track => track.trackIndex === exprTrackIndex)) {
      tracks.push(omitUndefined({
        trackIndex: exprTrackIndex,
        playbackId: `char-expr:${characterId}:${expressionKey}`,
        animation: exprAnimation,
        loop: exprLoop,
        mixDuration: exprMixDuration,
        alpha: exprAlpha,
      }))
    }
  }
  tracks.sort((a, b) => (Number(a.trackIndex) || 0) - (Number(b.trackIndex) || 0))

  const lipSync = asRecord(merged.lipSync)
    ? { ...cloneJsonValue(asRecord(merged.lipSync)), targetCharacterId: stringValue(asRecord(merged.lipSync)?.targetCharacterId) ?? characterId }
    : undefined
  const mergedMetadata = (asRecord(base?.metadata) || asRecord(explicit?.metadata))
    ? { ...(asRecord(base?.metadata) || {}), ...(asRecord(explicit?.metadata) || {}) }
    : metadata

  const props = omitUndefined({
    characterId,
    skeleton,
    atlas: stringValue(merged.atlas) || inferNativeSpineAtlasPath(skeleton),
    assetType: stringValue(merged.assetType),
    premultipliedAlpha: booleanValue(merged.premultipliedAlpha),
    skin,
    skins,
    defaultMix: finiteNumber(merged.defaultMix),
    timeScale: finiteNumber(merged.timeScale),
    tracks,
    lipSync,
    metadata: cloneJsonValue(mergedMetadata),
  })
  const provenance = mergePackageProvenance([
    createPackageProvenance(explicit),
    createPackageProvenance(base),
    createPackageProvenance(mergedMetadata),
    createPackageProvenance(character),
  ])
  return buildNativeCharacterEmbedPayload('spine', skeleton, merged, props, provenance)
}

function inferNativeSpineAtlasPath(skeletonPath: string): string {
  const normalized = skeletonPath.replace(/\\/g, '/').trim()
  if (/\.skel$/i.test(normalized))
    return normalized.replace(/\.skel$/i, '.atlas')
  if (/\.json$/i.test(normalized))
    return normalized.replace(/\.json$/i, '.atlas')
  return `${normalized}.atlas`
}

function createNativeSpriteLayers(metadata: unknown): JsonRecord[] | undefined {
  const record = asRecord(metadata)
  const layers = record?.spriteLayers
  if (!Array.isArray(layers))
    return undefined
  return layers
    .map((layer) => {
      const item = asRecord(layer)
      const asset = stringValue(item?.asset)
      return asset
        ? omitUndefined({
            asset,
            frame: cloneJsonValue(item?.frame),
            mask: stringValue(item?.mask),
            blendMode: stringValue(item?.blendMode),
            anchor: stringValue(item?.anchor),
            offsetX: finiteNumber(item?.offsetX),
            offsetY: finiteNumber(item?.offsetY),
            zIndex: integerValue(item?.zIndex),
            opacity: finiteNumber(item?.opacity),
            scale: finiteNumber(item?.scale),
            rotation: finiteNumber(item?.rotation),
            visible: item?.visible !== false,
          })
        : undefined
    })
    .filter(isJsonRecord)
}

function createNativeCharacterPosition(position: unknown): JsonRecord | undefined {
  const record = asRecord(position)
  if (!record) {
    return undefined
  }
  return omitUndefined({
    x: finiteNumber(record.x),
    y: finiteNumber(record.y),
    xPercent: finiteNumber(record.xPercent),
    yPercent: finiteNumber(record.yPercent),
    scale: finiteNumber(record.scale),
    rotation: finiteNumber(record.rotation),
    anchor: stringValue(record.anchor),
    width: finiteNumber(record.width),
    height: finiteNumber(record.height),
  })
}

function createNativeRichTextContent(content: unknown): unknown {
  if (typeof content === 'string') {
    return content
  }
  const record = asRecord(content)
  if (!record) {
    return ''
  }
  const blocks = Array.isArray(record.blocks)
    ? record.blocks.map(createNativeRichTextBlock).filter(isJsonRecord)
    : []
  return omitUndefined({
    blocks,
    style: createNativeRichTextStyle(record),
  })
}

function createNativeRichTextBlock(block: unknown): JsonRecord | undefined {
  const record = asRecord(block)
  if (!record) {
    return undefined
  }
  return {
    id: stringValue(record.id),
    style: createNativeRichTextStyle(record),
    spans: Array.isArray(record.spans)
      ? record.spans.map(createNativeRichTextSpan).filter(isJsonRecord)
      : [],
  }
}

function createNativeRichTextSpan(span: unknown): JsonRecord | undefined {
  const record = asRecord(span)
  if (!record) {
    return undefined
  }
  const text = stringValue(record.text)
  if (text === undefined) {
    return undefined
  }
  return omitUndefined({
    id: stringValue(record.id),
    text,
    style: createNativeRichTextStyle(record),
  })
}

function createNativeRichTextStyle(style: unknown): JsonRecord | undefined {
  const record = asRecord(style)
  if (!record) {
    return undefined
  }
  return omitUndefined({
    color: stringValue(record.color),
    fontFamily: createNativeFontFamily(record.fontFamily),
    fontSize: typeof record.fontSize === 'string' ? record.fontSize : finiteNumber(record.fontSize),
    fontWeight: typeof record.fontWeight === 'string' || typeof record.fontWeight === 'number'
      ? record.fontWeight
      : undefined,
    // Numeric Web line-height is a multiplier, while native numeric lengths
    // are logical pixels. Preserve CSS numbers as strings until inheritance
    // resolves against each element's actual font size.
    lineHeight: typeof record.lineHeight === 'string'
      ? record.lineHeight
      : finiteNumber(record.lineHeight) !== undefined ? String(record.lineHeight) : undefined,
    textAlign: stringValue(record.textAlign),
  })
}

function createNativeFontFamily(fontFamily: unknown): string[] | undefined {
  if (typeof fontFamily === 'string') {
    const family = fontFamily.trim()
    return family ? [family] : undefined
  }
  const families = uniqueStrings(stringArray(fontFamily).map(family => family.trim()).filter(Boolean))
  return families.length > 0 ? families : undefined
}

function createPackageProvenance(value: unknown): JsonRecord | undefined {
  const record = asRecord(value)
  const metadata = asRecord(record?.metadata)
  const contentPackageId = stringValue(record?.contentPackageId) || stringValue(metadata?.contentPackageId)
  const requiredRuntimePackages = uniqueStrings([
    ...stringArray(record?.requiredRuntimePackages),
    ...stringArray(metadata?.requiredRuntimePackages),
  ])
  if (!contentPackageId && requiredRuntimePackages.length === 0) {
    return undefined
  }
  return omitUndefined({
    contentPackageId,
    requiredRuntimePackages: requiredRuntimePackages.length > 0 ? requiredRuntimePackages : undefined,
  })
}

function mergePackageProvenance(provenanceRecords: Array<JsonRecord | undefined>): JsonRecord | undefined {
  const contentPackageId = provenanceRecords.find(record => typeof record?.contentPackageId === 'string')?.contentPackageId
  const requiredRuntimePackages = uniqueStrings(provenanceRecords.flatMap(record => stringArray(record?.requiredRuntimePackages)))
  if (typeof contentPackageId !== 'string' && requiredRuntimePackages.length === 0) {
    return undefined
  }
  return omitUndefined({
    contentPackageId,
    requiredRuntimePackages: requiredRuntimePackages.length > 0 ? requiredRuntimePackages : undefined,
  })
}

function nativeUiRenderMode(value: unknown, fallback?: unknown): 'ui' | 'render-only' {
  return value === 'render-only' || fallback === 'render-only' ? 'render-only' : 'ui'
}

function asRecord(value: unknown): JsonRecord | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as JsonRecord
    : undefined
}

function isJsonRecord(value: unknown): value is JsonRecord {
  return Boolean(asRecord(value))
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function booleanValue(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function integerValue(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) ? value : undefined
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.length > 0) : []
}

function uniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values)]
}

function omitUndefined(record: JsonRecord): JsonRecord {
  return Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined))
}

function cloneJsonValue<T>(value: T): T | undefined {
  if (value === undefined) {
    return undefined
  }
  const serialized = JSON.stringify(value)
  return serialized === undefined ? undefined : JSON.parse(serialized) as T
}

function createNativeMotionProjection(value: unknown): JsonRecord | undefined {
  const record = asRecord(value)
  if (!record)
    return undefined
  const motion = omitUndefined({
    x: finiteNumber(record.x),
    y: finiteNumber(record.y),
    scale: finiteNumber(record.scale),
    rotation: finiteNumber(record.rotation),
    opacity: finiteNumber(record.opacity),
    composition: cloneJsonValue(record.composition),
  })
  return Object.keys(motion).length > 0 ? motion : undefined
}
