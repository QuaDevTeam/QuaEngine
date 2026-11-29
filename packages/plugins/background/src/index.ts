import type { BackgroundIntent, EngineContext, QuaEngineInterface } from '@quajs/engine'
import type { AnimationTimeline } from '@quajs/plugin-animation'
import type {
  AnimationTimingFunction,
  BackgroundTransitionIntent,
  BackgroundTransitionTracks,
  TransitionIntent,
  ViewBackgroundLayerProjection,
  ViewBackgroundProjection,
  ViewVideoBackgroundProjection,
} from '@quajs/render-core'
import { BaseEnginePlugin } from '@quajs/engine'
import { playTimelineWithEngine, stopAnimationWithEngine } from '@quajs/plugin-animation'
import { applyTrackValues, emitLogicToRender, LogicToRenderEvents, onRenderToLogic, projectBackground, RenderToLogicEvents, resolveBackgroundLayers } from '@quajs/render-core'
import { backgroundDecoratorMappings } from './decorators'

export { backgroundDecoratorMappings } from './decorators'

let transitionSequence = 0
const operationEpochs = new WeakMap<object, number>()
function nextBackgroundOperation(engine: QuaEngineInterface): number {
  const epoch = (operationEpochs.get(engine.getStore()) ?? 0) + 1
  operationEpochs.set(engine.getStore(), epoch)
  return epoch
}
const pendingTransitions = new WeakMap<object, { id: string, cancel: () => Promise<void> }>()
const replacements = new WeakMap<object, { epoch: number, ready: Promise<void> }>()
const layerPlaybacks = new WeakMap<object, Map<string, string>>()

export const BACKGROUND_WEB_RENDERER_ENTRY = '@quajs/renderer-web/plugins/background' as const
export const BACKGROUND_VUE_RENDERER_ENTRY = '@quajs/renderer-vue/plugins/background' as const
export const BACKGROUND_COCOS_RENDERER_ENTRY = '@quajs/renderer-cocos/plugins/background' as const
export const BACKGROUND_RENDERER_ENTRY = BACKGROUND_WEB_RENDERER_ENTRY

export type BackgroundLayerInput = Omit<ViewBackgroundLayerProjection, 'id' | 'assetName'> & {
  id: string
  assetName: string
}

export interface BackgroundOptions extends Omit<ViewBackgroundProjection, 'mode' | 'assetName' | 'video' | 'layers'> {}

export interface VideoBackgroundOptions extends Omit<ViewVideoBackgroundProjection, 'assetName' | 'transition'>, BackgroundOptions {}

export interface LayeredBackgroundOptions extends Omit<ViewBackgroundProjection, 'mode' | 'assetName' | 'video' | 'layers'> {}

export type BackgroundLayerPatch = Partial<Omit<ViewBackgroundLayerProjection, 'id'>>

export interface CgOverlayOptions extends Omit<BackgroundLayerInput, 'id' | 'assetName' | 'assetType' | 'opacity' | 'zIndex'> {
  id?: string
  duration?: number
  easing?: AnimationTimingFunction
  zIndex?: number
}

export class BackgroundPlugin extends BaseEnginePlugin {
  readonly name = '@quajs/plugin-background'
  readonly id = 'background'
  readonly version = '0.1.0'
  readonly description = 'Background image, video, layered background, and transition APIs'

  setBackground(assetName: string, options?: BackgroundOptions): Promise<void> {
    return setBackgroundWithEngine(this.getEngine(), assetName, options)
  }

  clearBackground(): Promise<void> {
    return clearBackgroundWithEngine(this.getEngine())
  }

  clearRuntimePackage(packageId: string): Promise<void> {
    return clearRuntimePackageBackgroundWithEngine(this.getEngine(), packageId)
  }

  setVideoBackground(assetName: string, options?: VideoBackgroundOptions): Promise<void> {
    return setVideoBackgroundWithEngine(this.getEngine(), assetName, options)
  }

  setLayeredBackground(
    layers: readonly BackgroundLayerInput[] = [],
    options?: LayeredBackgroundOptions,
  ): Promise<void> {
    return setLayeredBackgroundWithEngine(this.getEngine(), layers, options)
  }

  addLayer(layer: BackgroundLayerInput): Promise<void> {
    return addBackgroundLayerWithEngine(this.getEngine(), layer)
  }

  updateLayer(layerId: string, patch: BackgroundLayerPatch): Promise<void> {
    return updateBackgroundLayerWithEngine(this.getEngine(), layerId, patch)
  }

  removeLayer(layerId: string): Promise<void> {
    return removeBackgroundLayerWithEngine(this.getEngine(), layerId)
  }

  clearLayers(): Promise<void> {
    return clearBackgroundLayersWithEngine(this.getEngine())
  }

  showCgOverlay(assetName: string, options?: CgOverlayOptions): Promise<void> {
    return showCgOverlayWithEngine(this.getEngine(), assetName, options)
  }

  hideCgOverlay(options?: { id?: string, duration?: number, easing?: AnimationTimingFunction }): Promise<void> {
    return hideCgOverlayWithEngine(this.getEngine(), options)
  }

  transitionBackground(transition: BackgroundTransitionIntent): Promise<void> {
    return transitionBackgroundWithEngine(this.getEngine(), transition)
  }

  transitionLayer(layerId: string, transition: TransitionIntent): Promise<void> {
    return transitionBackgroundLayerWithEngine(this.getEngine(), layerId, transition)
  }

  override async destroy(): Promise<void> {
    if (this.ctx) {
      nextBackgroundOperation(this.ctx.engine)
      await cancelBackgroundTransition(this.ctx.engine)
    }
    await super.destroy?.()
  }

  override async onBeforeRollback(ctx: EngineContext): Promise<void> { await this.onBeforeJump(ctx) }
  override async onAfterRollback(ctx: EngineContext): Promise<void> { await this.onAfterJump(ctx) }

  override async onBeforeJump(ctx: EngineContext): Promise<void> {
    nextBackgroundOperation(ctx.engine)
    await cancelBackgroundTransition(ctx.engine)
  }

  override async onAfterJump(ctx: EngineContext): Promise<void> {
    const engine = ctx.engine
    const view = engine.getViewState()
    const restored = view.animations.filter(({ id, definitionId }) =>
      /^(?:background\.(?:transition|visibility)|background-layer\.(?:transition|hide)):/.test(definitionId ?? id))
    const target = view.background?.transitionTarget
    if (target) {
      await setBackgroundProjectionWithTransition(engine, { ...target, transition: { type: 'instant' } })
    }
    else if (view.background && restored.length) {
      // A restored clock has no original caller waiting to publish its final
      // picture or delete a hidden CG slot. Settle those operations together.
      const settled = { ...view.background }
      for (const animation of restored) {
        const track = animation.resolvedTracks[0]
        const opacity = track && track.keyframes[track.keyframes.length - 1]?.value
        if (track?.property !== 'opacity' || typeof opacity !== 'number')
          continue
        const owner = animation.definitionId ?? animation.id
        if (owner.startsWith('background.visibility:') && track.target === 'background:main')
          settled.opacity = opacity
        if (owner.startsWith('background-layer.') && track.target.startsWith('backgroundLayer:')) {
          const layerId = track.target.slice('backgroundLayer:'.length)
          settled.layers = owner.startsWith('background-layer.hide:')
            ? settled.layers?.filter(layer => layer.id !== layerId)
            : settled.layers?.map(layer => layer.id === layerId ? { ...layer, opacity } : layer)
        }
      }
      await engine.setBackgroundProjection(settled)
    }
    for (const animation of restored) {
      await stopAnimationWithEngine(engine, animation.id)
      await releaseFilledPlayback(engine, animation.id)
    }
  }

  override async onRuntimePackageUnload(ctx: EngineContext): Promise<void> {
    const packageId = ctx.runtimePackage?.package.id
    if (packageId) {
      await clearRuntimePackageBackgroundWithEngine(ctx.engine, packageId)
    }
  }

  registerAPIs() {
    return {
      pluginName: this.name,
      apis: [
        { name: 'setBackground', fn: this.setBackground.bind(this), module: this.name },
        { name: 'clearBackground', fn: this.clearBackground.bind(this), module: this.name },
        { name: 'clearRuntimePackage', fn: this.clearRuntimePackage.bind(this), module: this.name },
        { name: 'setVideoBackground', fn: this.setVideoBackground.bind(this), module: this.name },
        { name: 'setLayeredBackground', fn: this.setLayeredBackground.bind(this), module: this.name },
        { name: 'addLayer', fn: this.addLayer.bind(this), module: this.name },
        { name: 'updateLayer', fn: this.updateLayer.bind(this), module: this.name },
        { name: 'removeLayer', fn: this.removeLayer.bind(this), module: this.name },
        { name: 'clearLayers', fn: this.clearLayers.bind(this), module: this.name },
        { name: 'showCgOverlay', fn: this.showCgOverlay.bind(this), module: this.name },
        { name: 'hideCgOverlay', fn: this.hideCgOverlay.bind(this), module: this.name },
        { name: 'transitionBackground', fn: this.transitionBackground.bind(this), module: this.name },
        { name: 'transitionLayer', fn: this.transitionLayer.bind(this), module: this.name },
      ],
      decorators: backgroundDecoratorMappings,
    }
  }
}

export async function setBackgroundWithEngine(
  engine: QuaEngineInterface,
  assetName: string,
  options: BackgroundOptions = {},
): Promise<void> {
  await setBackgroundProjectionWithTransition(engine, normalizeBackground({
    mode: 'image',
    assetName,
    ...options,
  }))
}

export async function clearBackgroundWithEngine(engine: QuaEngineInterface): Promise<void> {
  const epoch = nextBackgroundOperation(engine)
  await cancelBackgroundTransition(engine)
  if (operationEpochs.get(engine.getStore()) === epoch)
    await engine.setBackgroundProjection(undefined)
}

export async function clearRuntimePackageBackgroundWithEngine(
  engine: QuaEngineInterface,
  packageId: string,
): Promise<void> {
  let current = engine.getViewState().background
  if (!current) {
    return
  }
  if (metadataRequiresPackage(current.metadata, packageId) || current.layers?.some(layer => backgroundLayerRequiresPackage(layer, packageId))) {
    nextBackgroundOperation(engine)
    await cancelBackgroundTransition(engine)
    current = engine.getViewState().background
    if (!current)
      return
  }
  if (metadataOwnedByPackage(current.metadata, packageId) || metadataRequiresPackage(current.video?.metadata, packageId)) {
    await engine.setBackgroundProjection(undefined)
    return
  }
  if (current.mode === 'layered' && current.layers?.length) {
    const layers = current.layers.filter(layer => !backgroundLayerRequiresPackage(layer, packageId))
    if (layers.length !== current.layers.length) {
      await engine.setBackgroundProjection({
        ...cloneBackground(current),
        layers,
        preparationId: undefined,
        transitionTarget: undefined,
        shaderTransition: undefined,
        crossfade: undefined,
        metadata: removeRuntimePackageFromMetadata(current.metadata, packageId),
      })
      return
    }
  }
  if (metadataRequiresPackage(current.metadata, packageId)) {
    await engine.setBackgroundProjection(undefined)
  }
}

export async function setVideoBackgroundWithEngine(
  engine: QuaEngineInterface,
  assetName: string,
  options: VideoBackgroundOptions = {},
): Promise<void> {
  const {
    playbackId,
    loop,
    muted,
    volume,
    playbackRate,
    seekMs,
    offsetMs,
    poster,
    transition,
    metadata,
    ...backgroundOptions
  } = options
  await setBackgroundProjectionWithTransition(engine, normalizeBackground({
    mode: 'video',
    assetName,
    ...backgroundOptions,
    transition,
    video: {
      assetName,
      playbackId,
      loop,
      muted,
      volume,
      playbackRate,
      seekMs,
      offsetMs,
      poster,
      transition,
      metadata,
    },
    metadata,
  }))
}

export async function setLayeredBackgroundWithEngine(
  engine: QuaEngineInterface,
  layers: readonly BackgroundLayerInput[] = [],
  options: LayeredBackgroundOptions = {},
): Promise<void> {
  await setBackgroundProjectionWithTransition(engine, normalizeBackground({
    mode: 'layered',
    layers: normalizeLayers(layers),
    ...options,
  }))
}

export async function addBackgroundLayerWithEngine(
  engine: QuaEngineInterface,
  layer: BackgroundLayerInput,
): Promise<void> {
  await onDestination(engine, () => editLayer(engine, layer.id, () => putBackgroundLayer(engine, layer)))
}

async function putBackgroundLayer(engine: QuaEngineInterface, layer: BackgroundLayerInput): Promise<void> {
  const current = getLayeredBackground(engine)
  const layers = normalizeLayers([
    ...current.layers.filter(existing => existing.id !== layer.id),
    normalizeLayer(layer),
  ])
  await engine.setBackgroundProjection({
    ...current,
    layers,
  })
}

export async function updateBackgroundLayerWithEngine(
  engine: QuaEngineInterface,
  layerId: string,
  patch: BackgroundLayerPatch,
): Promise<void> {
  await onDestination(engine, () => patchBackgroundLayer(engine, layerId, patch))
}

async function patchBackgroundLayer(engine: QuaEngineInterface, layerId: string, patch: BackgroundLayerPatch): Promise<void> {
  const current = getLayeredBackground(engine)
  const layers = normalizeLayers(current.layers.map(layer =>
    layer.id === layerId
      ? withCurrentRuntimeLayerMetadata(engine, normalizeLayer(mergeLayerPatch(layer, patch, layerId)))
      : layer,
  ))
  await engine.setBackgroundProjection({
    ...current,
    layers,
  })
}

function mergeLayerPatch(
  layer: Readonly<ViewBackgroundLayerProjection>,
  patch: BackgroundLayerPatch,
  layerId: string,
): ViewBackgroundLayerProjection {
  return {
    ...layer,
    ...patch,
    id: layerId,
    assetName: patch.assetName ?? layer.assetName,
    composition: patch.composition
      ? mergeUnknownRecord(layer.composition || {}, patch.composition)
      : layer.composition,
  }
}

export async function removeBackgroundLayerWithEngine(
  engine: QuaEngineInterface,
  layerId: string,
): Promise<void> {
  await onDestination(engine, () => editLayer(engine, layerId, () => deleteBackgroundLayer(engine, layerId)))
}

async function deleteBackgroundLayer(engine: QuaEngineInterface, layerId: string): Promise<void> {
  const current = getLayeredBackground(engine)
  await engine.setBackgroundProjection({
    ...current,
    layers: current.layers.filter(layer => layer.id !== layerId),
  })
}

export async function clearBackgroundLayersWithEngine(engine: QuaEngineInterface): Promise<void> {
  await onDestination(engine, async () => {
    await cancelLayerPlaybacks(engine)
    await engine.setBackgroundProjection({ ...getLayeredBackground(engine), layers: [] })
  })
}

export async function showCgOverlayWithEngine(
  engine: QuaEngineInterface,
  assetName: string,
  options: CgOverlayOptions = {},
): Promise<void> {
  const layerId = options.id || 'cg-overlay'
  const { duration = 420, easing = 'ease-out', zIndex = 900, ...layerOptions } = options
  await onDestination(engine, () => runLayerVisibility(engine, layerId, { type: 'fade-in', duration, easing }, {
    ...layerOptions,
    id: layerId,
    assetName,
    assetType: 'images',
    fit: layerOptions.fit || 'cover',
    opacity: duration > 0 ? 0 : 1,
    zIndex,
    metadata: { ...layerOptions.metadata, role: 'cg-overlay' },
  }))
}

export async function hideCgOverlayWithEngine(
  engine: QuaEngineInterface,
  options: { id?: string, duration?: number, easing?: AnimationTimingFunction } = {},
): Promise<void> {
  await onDestination(engine, () => runLayerVisibility(engine, options.id || 'cg-overlay', {
    type: 'fade-out',
    duration: options.duration ?? 360,
    easing: options.easing ?? 'ease-in',
  }, undefined, true))
}

export async function transitionBackgroundWithEngine(
  engine: QuaEngineInterface,
  transition: BackgroundTransitionIntent,
): Promise<void> {
  const epoch = nextBackgroundOperation(engine)
  await cancelBackgroundTransition(engine, false)
  if (operationEpochs.get(engine.getStore()) !== epoch)
    return
  const current = engine.getViewState().background
  if (!current) {
    await engine.setBackgroundProjection({ mode: 'layered', layers: [] })
    return
  }
  if (transition.shader || transition.incoming || transition.outgoing) {
    await setBackgroundProjectionWithTransition(engine, { ...current, transition })
    return
  }
  if (isAnimatedTransition(transition)) {
    await playBackgroundVisibilityTransitionWithEngine(engine, current, transition)
    return
  }
  const settled = stripBackgroundTransitions(current)
  if (transition.type === 'fade-in' || transition.type === 'fade-out')
    settled.opacity = transition.type === 'fade-in' ? 1 : 0
  await engine.setBackgroundProjection(settled)
}

export async function transitionBackgroundLayerWithEngine(
  engine: QuaEngineInterface,
  layerId: string,
  transition: TransitionIntent,
): Promise<void> {
  await onDestination(engine, () => runLayerVisibility(engine, layerId, transition))
}

async function releaseFilledPlayback(engine: QuaEngineInterface, id: string): Promise<void> {
  if (engine.getViewState().animations.some(animation => animation.id === id))
    await engine.removeAnimationProjection(id)
}

// Temporary transition IDs are private. A layer edit issued during a root
// replacement belongs to its destination, even when both start in one tick.
async function onDestination(engine: QuaEngineInterface, edit: () => Promise<void>): Promise<void> {
  const key = engine.getStore()
  const replacement = replacements.get(key)
  if (replacement) {
    await replacement.ready
    if (operationEpochs.get(key) !== replacement.epoch)
      return
  }
  await edit()
}

async function editLayer(engine: QuaEngineInterface, layerId: string, edit: () => Promise<void>): Promise<void> {
  const id = `background-layer.edit:${++transitionSequence}`
  await supersedeLayerPlayback(engine, layerId, id)
  const slots = layerPlaybacks.get(engine.getStore())
  if (slots?.get(layerId) !== id)
    return
  try {
    await edit()
  }
  finally {
    if (slots.get(layerId) === id)
      slots.delete(layerId)
  }
}

async function cancelLayerPlaybacks(engine: QuaEngineInterface): Promise<void> {
  const slots = layerPlaybacks.get(engine.getStore())
  if (slots?.size)
    await Promise.all([...slots.keys()].map(id => supersedeLayerPlayback(engine, id)))
}

async function supersedeLayerPlayback(engine: QuaEngineInterface, layerId: string, nextId?: string): Promise<void> {
  let slots = layerPlaybacks.get(engine.getStore())
  if (!slots) {
    if (!nextId)
      return
    slots = new Map()
    layerPlaybacks.set(engine.getStore(), slots)
  }
  const previous = slots.get(layerId)
  if (nextId)
    slots.set(layerId, nextId)
  else
    slots.delete(layerId)
  if (previous) {
    const view = engine.getViewState()
    if (view.animations.some(animation => animation.id === previous)) {
      const layer = projectBackground(view.background, view.animations, Date.now())?.layers?.find(layer => layer.id === layerId)
      if (layer)
        await patchBackgroundLayer(engine, layerId, { opacity: layer.opacity })
    }
    await stopAnimationWithEngine(engine, previous)
    await releaseFilledPlayback(engine, previous)
  }
}

async function runLayerVisibility(
  engine: QuaEngineInterface,
  layerId: string,
  transition: TransitionIntent,
  replacement?: BackgroundLayerInput,
  removeAtEnd = false,
): Promise<void> {
  const id = `background-layer.${removeAtEnd ? 'hide' : 'transition'}:${++transitionSequence}`
  const current = () => layerPlaybacks.get(engine.getStore())?.get(layerId) === id
  await supersedeLayerPlayback(engine, layerId, id)
  try {
    if (replacement && current()) {
      const previous = engine.getViewState().background?.layers?.find(layer => layer.id === layerId)
      const sameImage = previous?.assetName === replacement.assetName
        && previous.metadata?.contentPackageId === replacement.metadata?.contentPackageId
        && JSON.stringify(getRequiredRuntimePackages(previous.metadata)) === JSON.stringify(getRequiredRuntimePackages(replacement.metadata))
      await putBackgroundLayer(engine, sameImage && isAnimatedTransition(transition)
        ? { ...replacement, opacity: previous.opacity ?? 1 }
        : replacement)
    }
    const layer = engine.getViewState().background?.layers?.find(item => item.id === layerId)
    if (!current() || !layer)
      return
    if (isAnimatedTransition(transition)) {
      const timeline = createLayerVisibilityTimeline(id, layer, transition)
      await playTransitionTimeline(engine, timeline)
    }
    if (!current())
      return
    if (removeAtEnd) {
      await deleteBackgroundLayer(engine, layerId)
    }
    else {
      await patchBackgroundLayer(engine, layerId, {
        transition: undefined,
        opacity: transition.type === 'fade-in' ? 1 : transition.type === 'instant' ? layer.opacity : 0,
      })
    }
  }
  finally {
    if (current())
      layerPlaybacks.get(engine.getStore())?.delete(layerId)
    await releaseFilledPlayback(engine, id)
  }
}

export { decorators } from './decorators'

function getLayeredBackground(engine: QuaEngineInterface): BackgroundIntent & { mode: 'layered', layers: ViewBackgroundLayerProjection[] } {
  const current = engine.getViewState().background
  if (current?.mode === 'layered') {
    return {
      ...cloneBackground(current),
      mode: 'layered',
      layers: normalizeLayers(current.layers || []),
    }
  }
  return {
    ...(current ? cloneBackground(current) : {}),
    mode: 'layered',
    layers: [],
  }
}

function normalizeLayers(layers: readonly BackgroundLayerInput[] | readonly Readonly<ViewBackgroundLayerProjection>[]): ViewBackgroundLayerProjection[] {
  return layers
    .map(layer => normalizeLayer(layer))
    .sort((left, right) => (left.zIndex ?? 0) - (right.zIndex ?? 0))
}

function normalizeLayer(layer: BackgroundLayerInput | Readonly<ViewBackgroundLayerProjection>): ViewBackgroundLayerProjection {
  return {
    ...layer,
    assetType: layer.assetType || 'images',
    visible: layer.visible !== false,
    video: layer.video ? cloneUnknownValue(layer.video) as ViewVideoBackgroundProjection : undefined,
    composition: layer.composition ? normalizeComposition(layer.composition) : undefined,
    metadata: layer.metadata ? cloneUnknownRecord(layer.metadata) : undefined,
    transition: layer.transition ? { ...layer.transition } : undefined,
  }
}

function normalizeBackground(background: Readonly<ViewBackgroundProjection>): ViewBackgroundProjection {
  return {
    ...background,
    ...(background.transitionTarget ? { transitionTarget: normalizeBackground(background.transitionTarget) } : {}),
    ...(background.characterLighting ? { characterLighting: cloneUnknownValue(background.characterLighting) as typeof background.characterLighting } : {}),
    transition: background.transition ? cloneUnknownValue(background.transition) as BackgroundTransitionIntent : undefined,
    shaderTransition: background.shaderTransition ? cloneUnknownValue(background.shaderTransition) as ViewBackgroundProjection['shaderTransition'] : undefined,
    video: background.video
      ? {
          ...background.video,
          transition: background.video.transition ? { ...background.video.transition } : undefined,
          metadata: background.video.metadata ? cloneUnknownRecord(background.video.metadata) : undefined,
        }
      : undefined,
    layers: background.layers?.map(layer => normalizeLayer(layer)),
    composition: background.composition ? normalizeComposition(background.composition) : undefined,
    metadata: background.metadata ? cloneUnknownRecord(background.metadata) : undefined,
  }
}

function cloneBackground(background: Readonly<BackgroundIntent>): BackgroundIntent {
  return normalizeBackground(background)
}

function backgroundLayerRequiresPackage(layer: Readonly<ViewBackgroundLayerProjection>, packageId: string): boolean {
  return metadataRequiresPackage(layer.metadata, packageId)
}

function metadataOwnedByPackage(metadata: Readonly<Record<string, unknown>> | undefined, packageId: string): boolean {
  return metadata?.contentPackageId === packageId
}

function metadataRequiresPackage(metadata: Readonly<Record<string, unknown>> | undefined, packageId: string): boolean {
  return metadata?.contentPackageId === packageId
    || getRequiredRuntimePackages(metadata).includes(packageId)
}

function removeRuntimePackageFromMetadata(
  metadata: Readonly<Record<string, unknown>> | undefined,
  packageId: string,
): Record<string, unknown> | undefined {
  if (!metadata) {
    return undefined
  }
  if (metadata.contentPackageId === packageId) {
    return undefined
  }
  const next = cloneUnknownRecord(metadata)
  const requiredRuntimePackages = getRequiredRuntimePackages(next).filter(id => id !== packageId)
  if (requiredRuntimePackages.length > 0) {
    next.requiredRuntimePackages = requiredRuntimePackages
  }
  else {
    delete next.requiredRuntimePackages
  }
  return Object.keys(next).length > 0 ? next : undefined
}

function normalizeComposition(composition: NonNullable<ViewBackgroundProjection['composition']>) {
  return cloneUnknownRecord(composition) as NonNullable<ViewBackgroundProjection['composition']>
}

function cloneUnknownRecord<T extends Readonly<Record<string, unknown>>>(value: T): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cloneUnknownValue(item)]))
}

function cloneUnknownValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(cloneUnknownValue)
  }
  if (value && typeof value === 'object') {
    return cloneUnknownRecord(value as Readonly<Record<string, unknown>>)
  }
  return value
}

function mergeUnknownRecord(
  base: Readonly<Record<string, unknown>>,
  patch: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const next = cloneUnknownRecord(base)
  for (const [key, value] of Object.entries(patch)) {
    const current = next[key]
    if (
      current
      && typeof current === 'object'
      && !Array.isArray(current)
      && value
      && typeof value === 'object'
      && !Array.isArray(value)
    ) {
      next[key] = mergeUnknownRecord(current as Readonly<Record<string, unknown>>, value as Readonly<Record<string, unknown>>)
    }
    else {
      next[key] = cloneUnknownValue(value)
    }
  }
  return next
}

function withCurrentRuntimeLayerMetadata(
  engine: QuaEngineInterface,
  layer: ViewBackgroundLayerProjection,
): ViewBackgroundLayerProjection {
  const packageId = currentRuntimePackageId(engine)
  if (!packageId) {
    return layer
  }
  return {
    ...layer,
    metadata: mergeRuntimePackageMetadata(layer.metadata, packageId),
  }
}

function currentRuntimePackageId(engine: QuaEngineInterface): string | undefined {
  return (engine as Partial<QuaEngineInterface>).getCurrentRuntimePackageId?.()
    || (engine as Partial<QuaEngineInterface>).getStoryPoint?.()?.contentPackageId
}

function mergeRuntimePackageMetadata(
  metadata: Readonly<Record<string, unknown>> | undefined,
  packageId: string,
): Record<string, unknown> {
  const next = metadata ? cloneUnknownRecord(metadata) : {}
  const currentPackageId = typeof next.contentPackageId === 'string' ? next.contentPackageId : undefined
  const requiredRuntimePackages = mergeRequiredRuntimePackages(
    currentPackageId ? [currentPackageId] : [],
    getRequiredRuntimePackages(next),
    [packageId],
  )

  if (!currentPackageId) {
    next.contentPackageId = packageId
  }
  else if (currentPackageId !== packageId) {
    next.requiredRuntimePackages = requiredRuntimePackages
  }
  else if (getRequiredRuntimePackages(next).length > 0) {
    next.requiredRuntimePackages = requiredRuntimePackages
  }

  return next
}

function getRequiredRuntimePackages(metadata?: Readonly<Record<string, unknown>>): string[] {
  const value = metadata?.requiredRuntimePackages
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.length > 0)
    : []
}

function mergeRequiredRuntimePackages(...groups: Array<readonly string[] | undefined>): string[] {
  return Array.from(new Set(groups.flatMap(group => group || []).filter(Boolean)))
}

async function cancelBackgroundTransition(engine: QuaEngineInterface, cancelLayers = true): Promise<void> {
  const key = engine.getStore()
  const pending = pendingTransitions.get(key)
  pendingTransitions.delete(key)
  await Promise.all([pending?.cancel(), cancelLayers && cancelLayerPlaybacks(engine)])
}

/** Definitions can be imported by QuaScript and reused with different durations/params. */
export function defineBackgroundTransition(definition: BackgroundTransitionIntent): BackgroundTransitionIntent {
  if (definition.duration !== undefined && (!Number.isFinite(definition.duration) || definition.duration < 0))
    throw new Error('Background transition duration must be finite and non-negative')
  for (const tracks of [definition.incoming, definition.outgoing]) {
    for (const [property, frames] of Object.entries(tracks || {})) {
      if (!/^(?:opacity|x|y|scale|rotation|composition\.filter\.(?:blur|brightness|contrast|saturate|grayscale|sepia|hueRotate|invert))$/.test(property)
        || !frames?.length || frames.some((frame, index) => !Number.isFinite(frame.value)
          || !Number.isFinite(frame.offset) || frame.offset < 0 || frame.offset > 1
          || (index > 0 && frame.offset <= frames[index - 1]!.offset))) {
        throw new Error(`Invalid background transition track: ${property}`)
      }
    }
  }
  if (definition.shader && (definition.incoming || definition.outgoing))
    throw new Error('Use numeric tracks or a shader in one transition definition; shader code owns its per-pixel transform')
  if (definition.shader) {
    for (const source of [definition.shader.wgsl, definition.shader.glsl]) {
      if (typeof source !== 'string' || !source.trim() || source.length > 65536)
        throw new Error('Background shaders require WGSL and GLSL sources, at most 64 KiB each')
    }
    if (definition.shader.params && (definition.shader.params.length !== 4 || definition.shader.params.some(v => !Number.isFinite(v))))
      throw new Error('Background shader params must contain four finite numbers')
  }
  return cloneUnknownValue(definition) as BackgroundTransitionIntent
}

async function setBackgroundProjectionWithTransition(
  engine: QuaEngineInterface,
  background: ViewBackgroundProjection,
): Promise<void> {
  const transition = defineBackgroundTransition(background.transition ?? { type: 'crossfade', duration: 300 })
  const epoch = nextBackgroundOperation(engine)
  const key = engine.getStore()
  const ready = cancelBackgroundTransition(engine).then(async () => {
    if (operationEpochs.get(key) === epoch)
      await replaceBackgroundWithTransition(engine, background, transition)
  })
  replacements.set(key, { epoch, ready })
  try {
    await ready
  }
  finally {
    if (replacements.get(key)?.epoch === epoch)
      replacements.delete(key)
  }
}

async function replaceBackgroundWithTransition(
  engine: QuaEngineInterface,
  next: Readonly<ViewBackgroundProjection>,
  transition: BackgroundTransitionIntent,
): Promise<void> {
  const current = engine.getViewState().background
  // An initial movie with an explicit cut needs only one player. Staging a
  // hidden transition layer here would wait for a renderer behind the loader.
  if (!current && next.mode === 'video' && transition.type === 'instant') {
    await engine.setBackgroundProjection(stripBackgroundTransitions(next))
    return
  }
  const id = `background.transition:${++transitionSequence}`
  const animated = Boolean(current && isAnimatedTransition(transition))
  const oldLayers = current ? flattenBackgroundForTransition(current, `old_${transitionSequence}`, 0, undefined) : []
  const newLayers = flattenBackgroundForTransition(next, `new_${transitionSequence}`, oldLayers.length, undefined)
  const slide = animated && resolveTransitionKind(transition) === 'slide' ? resolveSlideDeltas(engine, transition.type) : undefined
  const pipeline = engine.getPipeline?.()
  const timers = globalThis as unknown as { setTimeout: (fn: () => void, ms: number) => unknown, clearTimeout: (id: unknown) => void }
  let disposeReady = () => {}
  let cancelWait = () => {}
  const ready = pipeline?.getListenerCount(LogicToRenderEvents.BACKGROUND_PREPARE)
    ? new Promise<string | undefined>((resolve) => {
        const timer = timers.setTimeout(() => {
          disposeReady()
          resolve('Background preparation timed out')
        }, 30000)
        disposeReady = onRenderToLogic(pipeline, RenderToLogicEvents.BACKGROUND_READY, (payload) => {
          if (payload.id !== id)
            return
          timers.clearTimeout(timer)
          disposeReady()
          resolve(payload.error)
        })
        cancelWait = () => {
          timers.clearTimeout(timer)
          disposeReady()
          resolve(undefined)
        }
      })
    : Promise.resolve(undefined)
  let settle = current
  pendingTransitions.set(engine.getStore(), { id, cancel: async () => {
    cancelWait()
    if (engine.getViewState().background?.preparationId === id)
      await engine.setBackgroundProjection(settle)
    await stopAnimationWithEngine(engine, id)
  } })
  const isCurrent = () => pendingTransitions.get(engine.getStore())?.id === id && engine.getViewState().background?.preparationId === id
  const pictures = animated && current && (transition.shader || (transition.type === 'crossfade' && !transition.incoming && !transition.outgoing))
    ? { from: transitionSide(current, oldLayers), to: transitionSide(next, newLayers) }
    : undefined
  const temp = normalizeBackground({
    mode: 'layered',
    preparationId: id,
    transitionTarget: stripBackgroundTransitions(next),
    ...(pictures && !transition.shader && { crossfade: { ...pictures, progress: 0 } }),
    layers: [...oldLayers.map(record => record.layer), ...newLayers.map(record => ({ ...record.layer, opacity: transition.shader && animated ? record.targetOpacity : 0 }))],
    characterLighting: next.characterLighting,
    shaderTransition: transition.shader && animated ? { shader: transition.shader, pictures, progress: 0, incomingLayerIds: newLayers.map(r => r.layer.id) } : undefined,
    metadata: { ...next.metadata, requiredRuntimePackages: mergeRequiredRuntimePackages(
      getRequiredRuntimePackages(current?.metadata),
      getRequiredRuntimePackages(next.metadata),
      typeof current?.metadata?.contentPackageId === 'string' ? [current.metadata.contentPackageId] : [],
      typeof next.metadata?.contentPackageId === 'string' ? [next.metadata.contentPackageId] : [],
    ) },
  })
  try {
    await engine.setBackgroundProjection(temp)
    const notification = pipeline?.getListenerCount(LogicToRenderEvents.BACKGROUND_PREPARE)
      ? emitLogicToRender(pipeline, LogicToRenderEvents.BACKGROUND_PREPARE, { id, background: temp }).then(() => ready)
      : ready
    const error = await Promise.race([ready, notification])
    if (!isCurrent())
      return
    if (error)
      throw new Error(error)
    if (animated) {
      const timeline = createReplacementTimeline(oldLayers, newLayers, transition, slide)
      timeline.id = id
      timeline.commit = 'none'
      // The render clock can reach the endpoint before the engine timer runs.
      timeline.fill = 'forwards'
      if (transition.shader) {
        timeline.tracks = [createNumberTrack(`backgroundTransition:${id}`, 'progress', 0, 1, timeline.duration, transition.easing)]
      }
      else if (transition.incoming || transition.outgoing) {
        timeline.tracks = [
          ...customTransitionTracks(oldLayers, transition.outgoing ?? { opacity: [{ offset: 0, value: 1 }, { offset: 1, value: 0 }] }, timeline.duration, transition.easing),
          ...customTransitionTracks(newLayers, transition.incoming ?? { opacity: [{ offset: 0, value: 0 }, { offset: 1, value: 1 }] }, timeline.duration, transition.easing),
        ]
      }
      if (temp.crossfade) {
        timeline.tracks = [...timeline.tracks, createNumberTrack(`backgroundTransition:${id}`, 'progress', 0, 1, timeline.duration, transition.easing)]
      }
      const starting = normalizeBackground(temp)
      for (const layer of starting.layers ?? []) {
        if ((slide || transition.incoming) && newLayers.some(record => record.layer.id === layer.id))
          (layer as ViewBackgroundLayerProjection).opacity = newLayers.find(record => record.layer.id === layer.id)!.targetOpacity
        applyTrackValues(layer as unknown as Record<string, unknown>, timeline.tracks
          .filter(track => track.target === `backgroundLayer:${layer.id}`)
          .map(track => ({ property: track.property, value: track.keyframes[0]!.value })))
      }
      if (!isCurrent())
        return
      await engine.setBackgroundProjection(starting)
      if (!isCurrent())
        return
      settle = temp.transitionTarget
      await playTransitionTimeline(engine, timeline)
    }
    if (isCurrent())
      await engine.setBackgroundProjection(stripBackgroundTransitions(next))
  }
  catch (error) {
    if (isCurrent())
      await engine.setBackgroundProjection(current)
    throw error
  }
  finally {
    cancelWait()
    if (pendingTransitions.get(engine.getStore())?.id === id)
      pendingTransitions.delete(engine.getStore())
    await releaseFilledPlayback(engine, id)
  }
}

function customTransitionTracks(records: readonly TransitionLayerRecord[], definition: BackgroundTransitionTracks, duration: number, easing?: AnimationTimingFunction): AnimationTimeline['tracks'] {
  return records.flatMap(record => Object.entries(definition).map(([property, frames]) => ({
    target: record.target,
    property,
    interpolation: 'number' as const,
    keyframes: frames!.map(frame => ({ at: frame.offset * duration, value: property === 'opacity' ? frame.value * record.targetOpacity : frame.value, easing: frame.easing ?? easing })),
  })))
}

async function playBackgroundVisibilityTransitionWithEngine(
  engine: QuaEngineInterface,
  current: Readonly<ViewBackgroundProjection>,
  transition: TransitionIntent,
): Promise<void> {
  const timeline = createVisibilityTimeline(current, transition)
  const id = timeline.id!
  const key = engine.getStore()
  const owns = () => pendingTransitions.get(key)?.id === id
  pendingTransitions.set(key, { id, cancel: async () => {
    const view = engine.getViewState()
    const ownClock = view.animations.filter(animation => animation.id === id)
    if (view.background && ownClock.length) {
      const sampled = projectBackground(view.background, ownClock, Date.now())
      await engine.setBackgroundProjection({ ...view.background, opacity: sampled?.opacity })
    }
    await stopAnimationWithEngine(engine, id)
  } })
  try {
    await playTransitionTimeline(engine, timeline)
    const latest = engine.getViewState().background
    if (latest && owns())
      await engine.setBackgroundProjection({ ...latest, opacity: transition.type === 'fade-in' ? 1 : 0 })
  }
  finally {
    if (owns())
      pendingTransitions.delete(key)
    await releaseFilledPlayback(engine, id)
  }
}

async function playTransitionTimeline(
  engine: QuaEngineInterface,
  timeline: AnimationTimeline,
): Promise<void> {
  if (timeline.tracks.length === 0 || timeline.duration <= 0) {
    return
  }

  await playTimelineWithEngine(engine, timeline, { id: timeline.id, wait: true })
}

function createReplacementTimeline(
  oldLayers: readonly TransitionLayerRecord[],
  newLayers: readonly TransitionLayerRecord[],
  transition: TransitionIntent,
  slide: SlideTransitionDeltas | undefined,
): AnimationTimeline {
  const duration = transition.duration ?? 300
  const easing = transition.easing
  const tracks: Array<AnimationTimeline['tracks'][number]> = []

  for (const record of oldLayers) {
    if (slide) {
      tracks.push(createNumberTrack(record.target, 'x', record.layer.x ?? 0, (record.layer.x ?? 0) + slide.oldX, duration, easing))
      tracks.push(createNumberTrack(record.target, 'y', record.layer.y ?? 0, (record.layer.y ?? 0) + slide.oldY, duration, easing))
    }
    else {
      tracks.push(createNumberTrack(record.target, 'opacity', record.targetOpacity, 0, duration, easing))
    }
  }

  for (const record of newLayers) {
    if (slide) {
      tracks.push(createNumberTrack(record.target, 'x', (record.layer.x ?? 0) + slide.newX, record.layer.x ?? 0, duration, easing))
      tracks.push(createNumberTrack(record.target, 'y', (record.layer.y ?? 0) + slide.newY, record.layer.y ?? 0, duration, easing))
    }
    else {
      tracks.push(createNumberTrack(record.target, 'opacity', 0, record.targetOpacity, duration, easing))
    }
  }

  return {
    id: `background.transition:${++transitionSequence}`,
    duration,
    commit: 'final',
    tracks: tracks.filter(track => track.keyframes[0]?.value !== track.keyframes[1]?.value),
  }
}

function createVisibilityTimeline(
  background: Readonly<ViewBackgroundProjection>,
  transition: TransitionIntent,
): AnimationTimeline {
  const duration = transition.duration ?? 300
  return {
    id: `background.visibility:${++transitionSequence}`,
    duration,
    fill: 'forwards',
    commit: 'none',
    tracks: [createNumberTrack(
      'background:main',
      'opacity',
      background.opacity ?? 1,
      transition.type === 'fade-in' ? 1 : 0,
      duration,
      transition.easing,
    )],
  }
}

function createLayerVisibilityTimeline(
  id: string,
  layer: Readonly<ViewBackgroundLayerProjection>,
  transition: TransitionIntent,
): AnimationTimeline {
  const duration = transition.duration ?? 300
  return {
    id,
    duration,
    fill: 'forwards',
    commit: 'none',
    tracks: [createNumberTrack(
      `backgroundLayer:${layer.id}`,
      'opacity',
      layer.opacity ?? 1,
      transition.type === 'fade-in' ? 1 : 0,
      duration,
      transition.easing,
    )],
  }
}

function createNumberTrack(
  target: string,
  property: string,
  from: number,
  to: number,
  duration: number,
  easing?: AnimationTimingFunction,
): AnimationTimeline['tracks'][number] {
  return {
    target,
    property,
    interpolation: 'number',
    keyframes: [
      { at: 0, value: from, easing },
      { at: duration, value: to, easing },
    ],
  }
}

interface TransitionLayerRecord {
  target: `backgroundLayer:${string}`
  layer: ViewBackgroundLayerProjection
  targetOpacity: number
}

interface SlideTransitionDeltas {
  oldX: number
  oldY: number
  newX: number
  newY: number
}

function flattenBackgroundForTransition(
  background: Readonly<ViewBackgroundProjection>,
  scope: string,
  zIndexOffset: number,
  initialOpacity: number | undefined,
): TransitionLayerRecord[] {
  if (background.mode === 'layered') {
    return resolveBackgroundLayers(background)
      .filter(layer => layer.visible !== false && (layer.opacity ?? 1) > 0)
      .sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0))
      .map((layer, index) => {
        const targetOpacity = layer.opacity ?? 1
        const id = `__qua_transition_${scope}_${index}_${sanitizeLayerId(layer.id)}`
        return {
          target: `backgroundLayer:${id}`,
          targetOpacity,
          layer: normalizeLayer({
            ...layer,
            id,
            ...(layer.assetType === 'video' && { videoSlot: layer.videoSlot ?? `layer:${layer.id}` }),
            opacity: initialOpacity ?? targetOpacity,
            transition: undefined,
            zIndex: index + zIndexOffset,
          }),
        }
      })
  }

  const assetName = background.mode === 'video'
    ? background.video?.assetName || background.assetName
    : background.assetName
  if (!assetName) {
    return []
  }

  const targetOpacity = background.opacity ?? 1
  const id = `__qua_transition_${scope}_main`
  return [{
    target: `backgroundLayer:${id}`,
    targetOpacity,
    layer: normalizeLayer({
      id,
      assetName,
      assetType: background.mode === 'video' ? 'video' : 'images',
      ...(background.mode === 'video' && { videoSlot: 'base' }),
      video: background.video,
      visible: true,
      fit: background.fit,
      origin: background.origin,
      width: background.width,
      height: background.height,
      x: background.x,
      y: background.y,
      scale: background.scale,
      rotation: background.rotation,
      opacity: initialOpacity ?? targetOpacity,
      composition: background.composition,
      zIndex: zIndexOffset,
      metadata: background.metadata,
    }),
  }]
}

function transitionSide(background: Readonly<ViewBackgroundProjection>, records: TransitionLayerRecord[]): ViewBackgroundProjection {
  return {
    ...(background.mode === 'layered' ? stripBackgroundTransitions(background) : {}),
    mode: 'layered',
    assetName: undefined,
    video: undefined,
    layers: records.map(record => record.layer),
  }
}

function stripBackgroundTransitions(background: Readonly<ViewBackgroundProjection>): ViewBackgroundProjection {
  const next = normalizeBackground(background)
  next.transition = undefined
  delete next.preparationId
  delete next.transitionTarget
  delete next.crossfade
  delete next.shaderTransition
  if (next.video) {
    next.video = {
      ...next.video,
      transition: undefined,
    }
  }
  if (next.layers) {
    next.layers = next.layers.map(layer => ({
      ...layer,
      transition: undefined,
    }))
  }
  return next
}

function isAnimatedTransition(transition: TransitionIntent): boolean {
  return transition.type !== 'instant' && (transition.duration ?? 300) > 0
}

function resolveTransitionKind(transition: TransitionIntent): 'fade' | 'slide' {
  return transition.type.startsWith('slide') ? 'slide' : 'fade'
}

function resolveSlideDeltas(engine: QuaEngineInterface, type: string): SlideTransitionDeltas {
  const layout = engine.getViewState().layout
  const height = layout?.height ?? 1080
  const width = layout?.aspectRatio ? height * layout.aspectRatio : layout?.width ?? 1920
  switch (type) {
    case 'slide-right':
      return { oldX: width, oldY: 0, newX: -width, newY: 0 }
    case 'slide-up':
      return { oldX: 0, oldY: -height, newX: 0, newY: height }
    case 'slide-down':
      return { oldX: 0, oldY: height, newX: 0, newY: -height }
    case 'slide':
    case 'slide-left':
    default:
      return { oldX: -width, oldY: 0, newX: width, newY: 0 }
  }
}

function sanitizeLayerId(value: string): string {
  return value.replace(/[^\w-]/g, '_')
}

export const metadata = {
  name: '@quajs/plugin-background',
  version: '0.1.0',
  description: 'Background image, video, layered background, and transition APIs',
  category: 'visual',
} as const

export type { BackgroundTransitionIntent, BackgroundTransitionShader, BackgroundTransitionTracks } from '@quajs/render-core'
export const Plugin = BackgroundPlugin
