import type { EngineContext, QuaEngineInterface } from '@quajs/engine'
import type {
  SpineAnimationEndedPayload,
  SpineAssetSource,
  SpineCharacterBindingProjection,
  SpineInstanceProjection,
  SpineLipSyncConfig,
  SpineTrackEntryProjection,
  SpineTrackQueueItem,
  SpineViewProjection,
} from './contracts'
import { BaseEnginePlugin, LogicToRenderEvents, onLogicToRender, QuaEngine, UI_OVERLAY_HOST_SCENE_ID } from '@quajs/engine'
import {
  cloneSpineCharacterBindingProjection,
  cloneSpineInstanceProjection,
  cloneSpineProjection,
  cloneSpineTrackEntryProjection,
  inferSpineAtlasPath,
  onSpineRenderToLogic,
  resolveCharacterSpineProjection,
  SPINE_PLUGIN_ID,
  SpineRenderToLogicEvents,
} from './contracts'
import { spineDecoratorMappings } from './decorators'

export const SPINE_SETTINGS_SCOPE = '@quajs/plugin-spine' as const

export {
  cloneSpineCharacterBindingProjection,
  cloneSpineInstanceProjection,
  cloneSpineProjection,
  cloneSpineTrackEntryProjection,
  createInitialSpineProjection,
  emitSpineRenderToLogic,
  inferSpineAtlasPath,
  onSpineRenderToLogic,
  parseSpineAtlasPages,
  resolveCharacterSpineProjection,
  resolveSpineRelativeAssetPath,
  SPINE_COCOS_RENDERER_ENTRY,
  SPINE_GODOT_RENDERER_ENTRY,
  SPINE_PLUGIN_ID,
  SPINE_REACT_RENDERER_ENTRY,
  SPINE_RENDERER_ENTRY,
  SPINE_SVELTE_RENDERER_ENTRY,
  SPINE_UNITY_RENDERER_ENTRY,
  SPINE_VUE_RENDERER_ENTRY,
  SPINE_WEB_RENDERER_ENTRY,
  SpineRenderToLogicEvents,
} from './contracts'

export type {
  SpineAnimationEndedPayload,
  SpineAssetSource,
  SpineCharacterBindingProjection,
  SpineErrorPayload,
  SpineExpressionMapping,
  SpineExpressionMappingObject,
  SpineInstanceProjection,
  SpineLipSyncConfig,
  SpineLipSyncMode,
  SpineRenderToLogicEvent,
  SpineRenderToLogicEventPayloadMap,
  SpineResolvedCharacterModel,
  SpineStagePlane,
  SpineTrackEntryProjection,
  SpineTrackQueueItem,
  SpineTransformProjection,
  SpineViewProjection,
} from './contracts'

export { decorators, spineDecoratorMappings } from './decorators'

export interface SpinePluginOptions {
  defaultMix?: number
  defaultTimeScale?: number
  defaultPremultipliedAlpha?: boolean
  defaultLipSync?: boolean
}

export interface SpineShowOptions extends Partial<Omit<SpineInstanceProjection, 'id' | 'skeleton'>> {
  skeleton?: string
  animation?: string
  loop?: boolean
  trackIndex?: number
}

export interface SpineUpdateOptions extends Partial<Omit<SpineInstanceProjection, 'id'>> {}

export interface SpineCharacterBindOptions extends Partial<Omit<SpineCharacterBindingProjection, 'characterId' | 'skeleton'>> {
  skeleton?: string
  animation?: string
  loop?: boolean
  trackIndex?: number
}

export interface SpinePlayAnimationOptions {
  targetKind?: 'instance' | 'character'
  trackIndex?: number
  loop?: boolean
  delay?: number
  mixDuration?: number
  timeScale?: number
  alpha?: number
  queue?: boolean
  wait?: boolean
  timeoutMs?: number
}

interface SpineDeveloperSettings {
  defaultMix: number
  defaultTimeScale: number
  defaultPremultipliedAlpha: boolean
  defaultLipSync: boolean
}

interface SpineRendererRuntimeDefaults {
  defaultMix: number
  timeScale: number
  premultipliedAlpha: boolean
  lipSync: boolean
}

// Keyed by the store: steps of a runtime package get their own engine facade, which shares only the store with the host.
const runtimeDefaults = new WeakMap<object, SpineRendererRuntimeDefaults>()
const animationWaiters = new WeakMap<object, Map<string, Set<{ playbackId: string, resolve: () => void }>>>()
let animationPlaybackSequence = 0

export class SpinePlugin extends BaseEnginePlugin {
  readonly name = '@quajs/plugin-spine'
  readonly id = SPINE_PLUGIN_ID
  readonly version = '0.1.0'
  readonly description = 'Spine skeletal animation projection, standalone stage instances, character rendering, and lip-sync'
  private disposers: Array<() => void> = []

  constructor(options: SpinePluginOptions = {}) {
    super(options as Record<string, unknown>)
  }

  getProjection(): SpineViewProjection {
    return getSpineProjection(this.getEngine())
  }

  showInstance(
    id: string,
    skeletonOrOptions: string | SpineShowOptions,
    options?: SpineShowOptions,
  ): Promise<SpineInstanceProjection> {
    return showSpineWithEngine(this.getEngine(), id, skeletonOrOptions, options)
  }

  updateInstance(id: string, patch: SpineUpdateOptions): Promise<SpineInstanceProjection> {
    return updateSpineWithEngine(this.getEngine(), id, patch)
  }

  hideInstance(id: string): Promise<void> {
    return hideSpineWithEngine(this.getEngine(), id)
  }

  removeInstance(id: string): Promise<void> {
    return removeSpineWithEngine(this.getEngine(), id)
  }

  clear(): Promise<void> {
    return clearSpineWithEngine(this.getEngine())
  }

  bindCharacter(
    characterId: string,
    skeletonOrOptions: string | SpineCharacterBindOptions,
    options?: SpineCharacterBindOptions,
  ): Promise<SpineCharacterBindingProjection> {
    return bindCharacterSpineWithEngine(this.getEngine(), characterId, skeletonOrOptions, options)
  }

  unbindCharacter(characterId: string): Promise<void> {
    return unbindCharacterSpineWithEngine(this.getEngine(), characterId)
  }

  playAnimation(
    target: string,
    animation: string,
    options?: SpinePlayAnimationOptions,
  ): Promise<SpineTrackEntryProjection> {
    return playSpineAnimationWithEngine(this.getEngine(), target, animation, options)
  }

  clearTrack(target: string, trackIndex = 0, options?: { targetKind?: 'instance' | 'character' }): Promise<void> {
    return clearSpineTrackWithEngine(this.getEngine(), target, trackIndex, options)
  }

  setSkin(
    target: string,
    skinOrSkins?: string | readonly string[],
    options?: { targetKind?: 'instance' | 'character' },
  ): Promise<void> {
    return setSpineSkinWithEngine(this.getEngine(), target, skinOrSkins, options)
  }

  setLipSync(target: string, config: SpineLipSyncConfig, options?: { targetKind?: 'instance' | 'character' }): Promise<void> {
    return setSpineLipSyncWithEngine(this.getEngine(), target, config, options)
  }

  removeRuntimePackage(packageId: string): Promise<void> {
    return removeRuntimePackageSpineWithEngine(this.getEngine(), packageId)
  }

  protected async setup(ctx: EngineContext): Promise<void> {
    const engine = ctx.engine
    const pluginOptions = this.getPluginOptions()
    runtimeDefaults.set(engine.getStore(), resolveDefaultsFromOptions(pluginOptions))

    this.disposers.push(
      onSpineRenderToLogic(ctx.pipeline, SpineRenderToLogicEvents.ANIMATION_ENDED, (payload) => {
        return handleAnimationEnded(engine, payload)
      }),
    )
    this.disposers.push(
      onLogicToRender(ctx.pipeline, LogicToRenderEvents.SCENE_CHANGE, (payload) => {
        if (payload?.toScene === UI_OVERLAY_HOST_SCENE_ID || payload?.fromScene === UI_OVERLAY_HOST_SCENE_ID) {
          return
        }
        clearAllPendingAnimationWaiters(engine)
      }),
    )

    const animationDisposer = await registerOptionalSpineAnimationAdapter()
    if (animationDisposer) {
      this.disposers.push(animationDisposer)
    }
    const settingsDisposer = await registerSpineSettingsScope(ctx, pluginOptions)
    if (settingsDisposer) {
      this.disposers.push(settingsDisposer)
    }
  }

  override async onBeforeJump(ctx: EngineContext): Promise<void> {
    clearAllPendingAnimationWaiters(ctx.engine)
  }

  override async onBeforeRollback(ctx: EngineContext): Promise<void> {
    clearAllPendingAnimationWaiters(ctx.engine)
  }

  override async onAfterLoad(): Promise<void> {
    if (this.ctx) {
      clearAllPendingAnimationWaiters(this.ctx.engine)
    }
  }

  override async onRuntimePackageDeactivate(ctx: EngineContext): Promise<void> {
    await this.onRuntimePackageUnload(ctx)
  }

  override async onRuntimePackageUnload(ctx: EngineContext): Promise<void> {
    const packageId = ctx.runtimePackage?.package.id
    if (packageId) {
      await removeRuntimePackageSpineWithEngine(ctx.engine, packageId)
    }
  }

  override async destroy(): Promise<void> {
    while (this.disposers.length > 0) {
      this.disposers.pop()?.()
    }
    if (this.ctx) {
      clearAllPendingAnimationWaiters(this.ctx.engine)
      runtimeDefaults.delete(this.ctx.engine.getStore())
    }
    await super.destroy?.()
  }

  registerAPIs() {
    return {
      pluginName: this.name,
      apis: [
        { name: 'getProjection', fn: this.getProjection.bind(this), module: this.name },
        { name: 'showInstance', fn: this.showInstance.bind(this), module: this.name },
        { name: 'updateInstance', fn: this.updateInstance.bind(this), module: this.name },
        { name: 'hideInstance', fn: this.hideInstance.bind(this), module: this.name },
        { name: 'removeInstance', fn: this.removeInstance.bind(this), module: this.name },
        { name: 'clear', fn: this.clear.bind(this), module: this.name },
        { name: 'bindCharacter', fn: this.bindCharacter.bind(this), module: this.name },
        { name: 'unbindCharacter', fn: this.unbindCharacter.bind(this), module: this.name },
        { name: 'playAnimation', fn: this.playAnimation.bind(this), module: this.name },
        { name: 'clearTrack', fn: this.clearTrack.bind(this), module: this.name },
        { name: 'setSkin', fn: this.setSkin.bind(this), module: this.name },
        { name: 'setLipSync', fn: this.setLipSync.bind(this), module: this.name },
        { name: 'removeRuntimePackage', fn: this.removeRuntimePackage.bind(this), module: this.name },
      ],
      decorators: spineDecoratorMappings,
    }
  }

  private getPluginOptions(): SpinePluginOptions {
    return this.options as SpinePluginOptions
  }
}

export function getSpineProjection(engine: QuaEngineInterface): SpineViewProjection {
  return cloneSpineProjection(engine.getPluginProjection<SpineViewProjection>(SPINE_PLUGIN_ID))
}

export async function showSpineWithEngine(
  engine: QuaEngineInterface,
  id: string,
  skeletonOrOptions: string | SpineShowOptions,
  options: SpineShowOptions = {},
): Promise<SpineInstanceProjection> {
  const input = normalizeShowOptions(skeletonOrOptions, options)
  const { animation: initialAnimation, loop: initialLoop, trackIndex: initialTrackIndex, ...restInput } = input
  const projection = getSpineProjection(engine)
  const existing = projection.instances[id]
  const skeleton = restInput.skeleton ?? existing?.skeleton
  if (!skeleton) {
    throw new Error(`Spine instance "${id}" requires a skeleton asset path.`)
  }
  const defaults = getRuntimeDefaults(engine)
  const stamped = withCurrentRuntimeSource(engine, {
    skeleton,
    atlas: restInput.atlas ?? existing?.atlas ?? inferSpineAtlasPath(skeleton),
    assetType: restInput.assetType ?? existing?.assetType,
    premultipliedAlpha: restInput.premultipliedAlpha ?? existing?.premultipliedAlpha ?? defaults.premultipliedAlpha,
    contentPackageId: restInput.contentPackageId ?? existing?.contentPackageId,
    requiredRuntimePackages: restInput.requiredRuntimePackages ?? existing?.requiredRuntimePackages,
    metadata: restInput.metadata ?? existing?.metadata,
  })
  let tracks = restInput.tracks
    ? restInput.tracks.map(track => cloneSpineTrackEntryProjection(track))
    : existing?.tracks.map(track => cloneSpineTrackEntryProjection(track)) ?? []
  if (initialAnimation) {
    const trackIndex = initialTrackIndex ?? 0
    tracks = upsertTrackEntry(tracks, {
      trackIndex,
      playbackId: nextAnimationPlaybackId('instance', id, trackIndex),
      animation: initialAnimation,
      loop: initialLoop ?? (trackIndex === 0),
    })
  }
  const nextInstance: SpineInstanceProjection = {
    ...(existing ? cloneSpineInstanceProjection(existing) : {}),
    ...restInput,
    ...stamped,
    id,
    visible: restInput.visible ?? existing?.visible ?? true,
    plane: restInput.plane ?? existing?.plane ?? 'subject',
    defaultMix: restInput.defaultMix ?? existing?.defaultMix ?? defaults.defaultMix,
    timeScale: restInput.timeScale ?? existing?.timeScale ?? defaults.timeScale,
    tracks,
    lipSync: normalizeLipSyncOption(restInput.lipSync ?? existing?.lipSync, defaults.lipSync),
  }

  await commitSpineProjection(engine, {
    ...projection,
    revision: projection.revision + 1,
    instances: {
      ...projection.instances,
      [id]: nextInstance,
    },
  })
  return cloneSpineInstanceProjection(nextInstance)
}

export async function updateSpineWithEngine(
  engine: QuaEngineInterface,
  id: string,
  patch: SpineUpdateOptions,
): Promise<SpineInstanceProjection> {
  const projection = getSpineProjection(engine)
  const existing = projection.instances[id]
  if (!existing) {
    throw new Error(`Spine instance "${id}" does not exist.`)
  }
  const nextSkeleton = patch.skeleton ?? existing.skeleton
  const stamped = withCurrentRuntimeSource(engine, {
    skeleton: nextSkeleton,
    atlas: patch.atlas ?? (patch.skeleton ? inferSpineAtlasPath(nextSkeleton) : existing.atlas),
    assetType: patch.assetType ?? existing.assetType,
    premultipliedAlpha: patch.premultipliedAlpha ?? existing.premultipliedAlpha,
    contentPackageId: patch.contentPackageId ?? existing.contentPackageId,
    requiredRuntimePackages: patch.requiredRuntimePackages ?? existing.requiredRuntimePackages,
    metadata: patch.metadata ?? existing.metadata,
  }, {
    preserveExistingOwner: (patch.skeleton === undefined || patch.skeleton === existing.skeleton)
      && (patch.atlas === undefined || patch.atlas === existing.atlas),
  })
  const nextInstance: SpineInstanceProjection = {
    ...cloneSpineInstanceProjection(existing),
    ...patch,
    ...stamped,
    id,
    tracks: patch.tracks
      ? patch.tracks.map(track => cloneSpineTrackEntryProjection(track))
      : existing.tracks.map(track => cloneSpineTrackEntryProjection(track)),
  }
  await commitSpineProjection(engine, {
    ...projection,
    revision: projection.revision + 1,
    instances: {
      ...projection.instances,
      [id]: nextInstance,
    },
  })
  return cloneSpineInstanceProjection(nextInstance)
}

export async function hideSpineWithEngine(engine: QuaEngineInterface, id: string): Promise<void> {
  const projection = getSpineProjection(engine)
  const existing = projection.instances[id]
  if (!existing) {
    return
  }
  await commitSpineProjection(engine, {
    ...projection,
    revision: projection.revision + 1,
    instances: {
      ...projection.instances,
      [id]: {
        ...cloneSpineInstanceProjection(existing),
        visible: false,
      },
    },
  })
}

export async function removeSpineWithEngine(engine: QuaEngineInterface, id: string): Promise<void> {
  const projection = getSpineProjection(engine)
  if (!projection.instances[id]) {
    return
  }
  resolveSupersededAnimationWaitersForTarget(engine, 'instance', id)
  const nextInstances = { ...projection.instances }
  delete nextInstances[id]
  await commitSpineProjection(engine, {
    ...projection,
    revision: projection.revision + 1,
    instances: nextInstances,
  })
}

export async function clearSpineWithEngine(engine: QuaEngineInterface): Promise<void> {
  clearAllPendingAnimationWaiters(engine)
  await engine.setPluginProjection(SPINE_PLUGIN_ID, undefined)
}

export async function bindCharacterSpineWithEngine(
  engine: QuaEngineInterface,
  characterId: string,
  skeletonOrOptions: string | SpineCharacterBindOptions,
  options: SpineCharacterBindOptions = {},
): Promise<SpineCharacterBindingProjection> {
  const input = normalizeCharacterBindOptions(skeletonOrOptions, options)
  const { animation: initialAnimation, loop: initialLoop, trackIndex: initialTrackIndex, ...restInput } = input
  const projection = getSpineProjection(engine)
  const existing = projection.characters[characterId]
  const viewCharacter = findViewCharacter(engine, characterId)
  const existingResolved = viewCharacter ? resolveCharacterSpineProjection(viewCharacter, projection) : undefined
  const skeleton = restInput.skeleton ?? existing?.skeleton ?? existingResolved?.skeleton
  if (!skeleton) {
    throw new Error(`Spine character binding "${characterId}" requires a skeleton asset path.`)
  }
  const defaults = getRuntimeDefaults(engine)
  const previousSkeleton = existing?.skeleton ?? existingResolved?.skeleton
  const previousAtlas = existing?.atlas ?? existingResolved?.atlas
  const stamped = withCurrentRuntimeSource(engine, {
    skeleton,
    atlas: restInput.atlas ?? existing?.atlas ?? existingResolved?.atlas ?? inferSpineAtlasPath(skeleton),
    assetType: restInput.assetType ?? existing?.assetType ?? existingResolved?.assetType,
    premultipliedAlpha: restInput.premultipliedAlpha ?? existing?.premultipliedAlpha ?? existingResolved?.premultipliedAlpha ?? defaults.premultipliedAlpha,
    contentPackageId: restInput.contentPackageId ?? existing?.contentPackageId ?? existingResolved?.contentPackageId,
    requiredRuntimePackages: restInput.requiredRuntimePackages ?? existing?.requiredRuntimePackages ?? existingResolved?.requiredRuntimePackages,
    metadata: restInput.metadata ?? existing?.metadata,
  }, {
    preserveExistingOwner: previousSkeleton !== undefined
      && (restInput.skeleton === undefined || restInput.skeleton === previousSkeleton)
      && (restInput.atlas === undefined || restInput.atlas === previousAtlas),
  })
  let tracks = restInput.tracks
    ? restInput.tracks.map(track => cloneSpineTrackEntryProjection(track))
    : existing?.tracks.map(track => cloneSpineTrackEntryProjection(track)) ?? []
  if (initialAnimation) {
    const trackIndex = initialTrackIndex ?? 0
    tracks = upsertTrackEntry(tracks, {
      trackIndex,
      playbackId: nextAnimationPlaybackId('character', characterId, trackIndex),
      animation: initialAnimation,
      loop: initialLoop ?? (trackIndex === 0),
    })
  }

  const nextBinding: SpineCharacterBindingProjection = {
    ...(existing ? cloneSpineCharacterBindingProjection(existing) : {}),
    ...restInput,
    ...stamped,
    characterId,
    defaultMix: restInput.defaultMix ?? existing?.defaultMix ?? defaults.defaultMix,
    timeScale: restInput.timeScale ?? existing?.timeScale ?? defaults.timeScale,
    tracks,
    lipSync: normalizeLipSyncOption(restInput.lipSync ?? existing?.lipSync, defaults.lipSync, characterId),
    metadata: stamped.metadata ?? {},
  }

  await commitSpineProjection(engine, {
    ...projection,
    revision: projection.revision + 1,
    characters: {
      ...projection.characters,
      [characterId]: nextBinding,
    },
  })
  return cloneSpineCharacterBindingProjection(nextBinding)
}

export async function unbindCharacterSpineWithEngine(engine: QuaEngineInterface, characterId: string): Promise<void> {
  const projection = getSpineProjection(engine)
  if (!projection.characters[characterId]) {
    return
  }
  resolveSupersededAnimationWaitersForTarget(engine, 'character', characterId)
  const nextCharacters = { ...projection.characters }
  delete nextCharacters[characterId]
  await commitSpineProjection(engine, {
    ...projection,
    revision: projection.revision + 1,
    characters: nextCharacters,
  })
}

export async function playSpineAnimationWithEngine(
  engine: QuaEngineInterface,
  target: string,
  animation: string,
  options: SpinePlayAnimationOptions = {},
): Promise<SpineTrackEntryProjection> {
  const resolved = resolveMutationTarget(engine, target, options.targetKind)
  const trackIndex = options.trackIndex ?? 0
  const loop = options.loop ?? (options.wait ? false : trackIndex === 0)
  const playbackId = nextAnimationPlaybackId(resolved.kind, resolved.id, trackIndex)

  if (!options.queue) {
    resolveSupersededAnimationWaiter(engine, resolved.kind, resolved.id, trackIndex)
  }

  let waitPromise: Promise<unknown> | undefined
  let supersededPromise: Promise<'superseded'> | undefined
  let waitAbortController: AbortController | undefined
  let isSuperseded = false
  if (options.wait && !loop) {
    waitAbortController = new AbortController()
    supersededPromise = registerSupersededAnimationWaiter(engine, resolved.kind, resolved.id, trackIndex, playbackId, () => {
      isSuperseded = true
    })
    waitPromise = engine.waitFor(
      SpineRenderToLogicEvents.ANIMATION_ENDED as any,
      payload => isAnimationEndedPayload(payload) && payload.playbackId === playbackId,
      {
        ...(options.timeoutMs !== undefined ? { timeout: options.timeoutMs } : {}),
        signal: waitAbortController.signal,
      },
    )
    waitPromise.catch(() => {})
  }

  const nextEntry: SpineTrackEntryProjection = {
    trackIndex,
    playbackId,
    animation,
    loop,
    ...(options.mixDuration !== undefined ? { mixDuration: options.mixDuration } : {}),
    ...(options.timeScale !== undefined ? { timeScale: options.timeScale } : {}),
    ...(options.alpha !== undefined ? { alpha: options.alpha } : {}),
  }
  const queuedItem: SpineTrackQueueItem = {
    playbackId,
    animation,
    loop,
    ...(options.delay !== undefined ? { delay: options.delay } : {}),
    ...(options.mixDuration !== undefined ? { mixDuration: options.mixDuration } : {}),
    ...(options.timeScale !== undefined ? { timeScale: options.timeScale } : {}),
    ...(options.alpha !== undefined ? { alpha: options.alpha } : {}),
  }

  const projection = getSpineProjection(engine)
  let resultingTrack = nextEntry
  try {
    if (resolved.kind === 'instance') {
      const existing = projection.instances[resolved.id]
      if (!existing) {
        throw new Error(`Spine instance "${resolved.id}" does not exist.`)
      }
      const tracks = options.queue
        ? queueTrackItem(existing.tracks, trackIndex, queuedItem, nextEntry)
        : upsertTrackEntry(existing.tracks, nextEntry)
      resultingTrack = tracks.find(track => track.trackIndex === trackIndex)!
      await commitSpineProjection(engine, {
        ...projection,
        revision: projection.revision + 1,
        instances: {
          ...projection.instances,
          [resolved.id]: {
            ...cloneSpineInstanceProjection(existing),
            tracks,
          },
        },
      })
    }
    else {
      const binding = materializeCharacterBinding(engine, projection, resolved.id)
      const tracks = options.queue
        ? queueTrackItem(binding.tracks, trackIndex, queuedItem, nextEntry)
        : upsertTrackEntry(binding.tracks, nextEntry)
      resultingTrack = tracks.find(track => track.trackIndex === trackIndex)!
      await commitSpineProjection(engine, {
        ...projection,
        revision: projection.revision + 1,
        characters: {
          ...projection.characters,
          [resolved.id]: {
            ...binding,
            tracks,
          },
        },
      })
    }

    if (waitPromise && supersededPromise) {
      await Promise.race([waitPromise, supersededPromise])
      if (!isSuperseded) {
        await waitPromise
      }
    }
  }
  finally {
    if (waitPromise) {
      waitAbortController?.abort()
      clearAnimationWaiterIfMatching(engine, resolved.kind, resolved.id, trackIndex, playbackId)
    }
  }

  return cloneSpineTrackEntryProjection(resultingTrack)
}

export async function clearSpineTrackWithEngine(
  engine: QuaEngineInterface,
  target: string,
  trackIndex = 0,
  options: { targetKind?: 'instance' | 'character' } = {},
): Promise<void> {
  const resolved = resolveMutationTarget(engine, target, options.targetKind)
  resolveSupersededAnimationWaiter(engine, resolved.kind, resolved.id, trackIndex)
  const projection = getSpineProjection(engine)
  if (resolved.kind === 'instance') {
    const existing = projection.instances[resolved.id]
    if (!existing) {
      return
    }
    const tracks = existing.tracks.filter(track => track.trackIndex !== trackIndex)
    await commitSpineProjection(engine, {
      ...projection,
      revision: projection.revision + 1,
      instances: {
        ...projection.instances,
        [resolved.id]: {
          ...cloneSpineInstanceProjection(existing),
          tracks,
        },
      },
    })
    return
  }

  const binding = projection.characters[resolved.id]
  if (!binding) {
    return
  }
  const tracks = binding.tracks.filter(track => track.trackIndex !== trackIndex)
  await commitSpineProjection(engine, {
    ...projection,
    revision: projection.revision + 1,
    characters: {
      ...projection.characters,
      [resolved.id]: {
        ...cloneSpineCharacterBindingProjection(binding),
        tracks,
      },
    },
  })
}

export async function setSpineSkinWithEngine(
  engine: QuaEngineInterface,
  target: string,
  skinOrSkins?: string | readonly string[],
  options: { targetKind?: 'instance' | 'character' } = {},
): Promise<void> {
  const resolved = resolveMutationTarget(engine, target, options.targetKind)
  const skinPatch = Array.isArray(skinOrSkins)
    ? { skin: undefined, skins: [...skinOrSkins] }
    : { skin: typeof skinOrSkins === 'string' ? skinOrSkins : undefined, skins: undefined }

  const projection = getSpineProjection(engine)
  if (resolved.kind === 'instance') {
    const existing = projection.instances[resolved.id]
    if (!existing) {
      throw new Error(`Spine instance "${resolved.id}" does not exist.`)
    }
    await commitSpineProjection(engine, {
      ...projection,
      revision: projection.revision + 1,
      instances: {
        ...projection.instances,
        [resolved.id]: {
          ...cloneSpineInstanceProjection(existing),
          ...skinPatch,
        },
      },
    })
    return
  }

  const binding = materializeCharacterBinding(engine, projection, resolved.id)
  await commitSpineProjection(engine, {
    ...projection,
    revision: projection.revision + 1,
    characters: {
      ...projection.characters,
      [resolved.id]: {
        ...binding,
        ...skinPatch,
      },
    },
  })
}

export async function setSpineLipSyncWithEngine(
  engine: QuaEngineInterface,
  target: string,
  config: SpineLipSyncConfig,
  options: { targetKind?: 'instance' | 'character' } = {},
): Promise<void> {
  const resolved = resolveMutationTarget(engine, target, options.targetKind)
  const projection = getSpineProjection(engine)
  if (resolved.kind === 'instance') {
    const existing = projection.instances[resolved.id]
    if (!existing) {
      throw new Error(`Spine instance "${resolved.id}" does not exist.`)
    }
    await commitSpineProjection(engine, {
      ...projection,
      revision: projection.revision + 1,
      instances: {
        ...projection.instances,
        [resolved.id]: {
          ...cloneSpineInstanceProjection(existing),
          lipSync: {
            ...(existing.lipSync || {}),
            ...config,
          },
        },
      },
    })
    return
  }

  const binding = materializeCharacterBinding(engine, projection, resolved.id)
  await commitSpineProjection(engine, {
    ...projection,
    revision: projection.revision + 1,
    characters: {
      ...projection.characters,
      [resolved.id]: {
        ...binding,
        lipSync: {
          ...(binding.lipSync || {}),
          ...config,
        },
      },
    },
  })
}

export async function removeRuntimePackageSpineWithEngine(
  engine: QuaEngineInterface,
  packageId: string,
): Promise<void> {
  const projection = getSpineProjection(engine)
  let changed = false
  const nextInstances: Record<string, SpineInstanceProjection> = {}
  for (const [id, instance] of Object.entries(projection.instances)) {
    if (sourceRequiresPackage(instance, packageId)) {
      resolveSupersededAnimationWaitersForTarget(engine, 'instance', id)
      changed = true
      continue
    }
    nextInstances[id] = instance
  }
  const nextCharacters: Record<string, SpineCharacterBindingProjection> = {}
  for (const [id, binding] of Object.entries(projection.characters)) {
    if (sourceRequiresPackage(binding, packageId)) {
      resolveSupersededAnimationWaitersForTarget(engine, 'character', id)
      changed = true
      continue
    }
    nextCharacters[id] = binding
  }
  if (!changed) {
    return
  }
  await commitSpineProjection(engine, {
    ...projection,
    revision: projection.revision + 1,
    instances: nextInstances,
    characters: nextCharacters,
  })
}

async function handleAnimationEnded(
  engine: QuaEngineInterface,
  payload: SpineAnimationEndedPayload,
): Promise<void> {
  const projection = getSpineProjection(engine)
  if (payload.targetKind === 'instance') {
    const existing = projection.instances[payload.targetId]
    if (!existing) {
      return
    }
    const nextTracks = advanceTracksAfterPlaybackEnded(existing.tracks, payload)
    if (!nextTracks) {
      return
    }
    await commitSpineProjection(engine, {
      ...projection,
      revision: projection.revision + 1,
      instances: {
        ...projection.instances,
        [payload.targetId]: {
          ...cloneSpineInstanceProjection(existing),
          tracks: nextTracks,
        },
      },
    })
    return
  }

  const binding = projection.characters[payload.targetId]
  if (!binding) {
    return
  }
  const nextTracks = advanceTracksAfterPlaybackEnded(binding.tracks, payload)
  if (!nextTracks) {
    return
  }
  await commitSpineProjection(engine, {
    ...projection,
    revision: projection.revision + 1,
    characters: {
      ...projection.characters,
      [payload.targetId]: {
        ...cloneSpineCharacterBindingProjection(binding),
        tracks: nextTracks,
      },
    },
  })
}

function advanceTracksAfterPlaybackEnded(
  tracks: readonly SpineTrackEntryProjection[],
  payload: SpineAnimationEndedPayload,
): SpineTrackEntryProjection[] | undefined {
  const index = tracks.findIndex(track =>
    track.trackIndex === payload.trackIndex && track.playbackId === payload.playbackId,
  )
  if (index === -1) {
    return undefined
  }
  const current = tracks[index]
  if (current.loop && !current.queue?.length) {
    return undefined
  }
  if (current.queue?.length) {
    const [head, ...rest] = current.queue
    const promoted: SpineTrackEntryProjection = {
      trackIndex: current.trackIndex,
      playbackId: head.playbackId,
      animation: head.animation,
      loop: head.loop,
      mixDuration: head.mixDuration,
      timeScale: head.timeScale,
      alpha: head.alpha,
      ...(rest.length ? { queue: rest.map(item => ({ ...item })) } : {}),
    }
    return tracks.map((track, itemIndex) => itemIndex === index ? promoted : cloneSpineTrackEntryProjection(track))
  }
  return tracks
    .filter((_, itemIndex) => itemIndex !== index)
    .map(track => cloneSpineTrackEntryProjection(track))
}

async function commitSpineProjection(
  engine: QuaEngineInterface,
  projection: SpineViewProjection,
): Promise<void> {
  const instanceValues = Object.values(projection.instances)
  const characterValues = Object.values(projection.characters)
  if (instanceValues.length === 0 && characterValues.length === 0) {
    await engine.setPluginProjection(SPINE_PLUGIN_ID, undefined)
    return
  }
  const requiredRuntimePackages = uniqueStrings([
    ...instanceValues.flatMap(collectSourceRuntimePackages),
    ...characterValues.flatMap(collectSourceRuntimePackages),
  ])
  await engine.setPluginProjection(SPINE_PLUGIN_ID, {
    ...projection,
    requiredRuntimePackages,
  })
}

function upsertTrackEntry(
  tracks: readonly SpineTrackEntryProjection[],
  nextEntry: SpineTrackEntryProjection,
): SpineTrackEntryProjection[] {
  const next = tracks
    .filter(track => track.trackIndex !== nextEntry.trackIndex)
    .map(track => cloneSpineTrackEntryProjection(track))
  next.push(cloneSpineTrackEntryProjection(nextEntry))
  next.sort((a, b) => a.trackIndex - b.trackIndex)
  return next
}

function queueTrackItem(
  tracks: readonly SpineTrackEntryProjection[],
  trackIndex: number,
  queuedItem: SpineTrackQueueItem,
  fallbackEntry: SpineTrackEntryProjection,
): SpineTrackEntryProjection[] {
  const existing = tracks.find(track => track.trackIndex === trackIndex)
  if (!existing) {
    return upsertTrackEntry(tracks, fallbackEntry)
  }
  return tracks.map((track) => {
    if (track.trackIndex !== trackIndex) {
      return cloneSpineTrackEntryProjection(track)
    }
    const copy = cloneSpineTrackEntryProjection(track)
    copy.queue = [...(copy.queue || []), { ...queuedItem }]
    return copy
  })
}

function resolveMutationTarget(
  engine: QuaEngineInterface,
  target: string,
  explicitKind?: 'instance' | 'character',
): { kind: 'instance' | 'character', id: string } {
  if (target.startsWith('instance:')) {
    return { kind: 'instance', id: target.slice('instance:'.length) }
  }
  if (target.startsWith('character:')) {
    return { kind: 'character', id: target.slice('character:'.length) }
  }
  if (explicitKind) {
    return { kind: explicitKind, id: target }
  }
  const projection = getSpineProjection(engine)
  if (projection.instances[target]) {
    return { kind: 'instance', id: target }
  }
  if (projection.characters[target] || findViewCharacter(engine, target)) {
    return { kind: 'character', id: target }
  }
  throw new Error(`Spine target "${target}" is not mounted as a stage instance or character binding.`)
}

function materializeCharacterBinding(
  engine: QuaEngineInterface,
  projection: SpineViewProjection,
  characterId: string,
): SpineCharacterBindingProjection {
  const existing = projection.characters[characterId]
  if (existing) {
    return cloneSpineCharacterBindingProjection(existing)
  }
  const viewCharacter = findViewCharacter(engine, characterId)
  const resolved = viewCharacter ? resolveCharacterSpineProjection(viewCharacter, projection) : undefined
  if (!resolved) {
    throw new Error(`Spine character "${characterId}" has no skeleton binding or character.metadata.spine configuration.`)
  }
  const defaults = getRuntimeDefaults(engine)
  return {
    characterId,
    skeleton: resolved.skeleton,
    atlas: resolved.atlas,
    assetType: resolved.assetType,
    premultipliedAlpha: resolved.premultipliedAlpha ?? defaults.premultipliedAlpha,
    width: resolved.width,
    height: resolved.height,
    scale: resolved.scale,
    scaleX: resolved.scaleX,
    scaleY: resolved.scaleY,
    offsetX: resolved.offsetX,
    offsetY: resolved.offsetY,
    anchorX: resolved.anchorX,
    anchorY: resolved.anchorY,
    flipX: resolved.flipX,
    flipY: resolved.flipY,
    skin: resolved.skin,
    skins: resolved.skins ? [...resolved.skins] : undefined,
    defaultMix: resolved.defaultMix ?? defaults.defaultMix,
    timeScale: resolved.timeScale ?? defaults.timeScale,
    tracks: resolved.tracks.map(track => cloneSpineTrackEntryProjection(track)),
    lipSync: normalizeLipSyncOption(resolved.lipSync, defaults.lipSync, characterId),
    contentPackageId: resolved.contentPackageId,
    requiredRuntimePackages: resolved.requiredRuntimePackages,
    metadata: resolved.metadata ? { ...resolved.metadata } : {},
  }
}

function findViewCharacter(engine: QuaEngineInterface, characterId: string) {
  return engine.getViewState().characters.find(character => character.id === characterId)
}

function normalizeShowOptions(
  skeletonOrOptions: string | SpineShowOptions,
  options: SpineShowOptions,
): SpineShowOptions {
  if (typeof skeletonOrOptions === 'string') {
    return {
      ...options,
      skeleton: skeletonOrOptions,
    }
  }
  return {
    ...skeletonOrOptions,
    ...options,
  }
}

function normalizeCharacterBindOptions(
  skeletonOrOptions: string | SpineCharacterBindOptions,
  options: SpineCharacterBindOptions,
): SpineCharacterBindOptions {
  if (typeof skeletonOrOptions === 'string') {
    return {
      ...options,
      skeleton: skeletonOrOptions,
    }
  }
  return {
    ...skeletonOrOptions,
    ...options,
  }
}

function normalizeLipSyncOption(
  lipSync: SpineLipSyncConfig | undefined,
  defaultEnabled: boolean,
  targetCharacterId?: string,
): SpineLipSyncConfig | undefined {
  if (!lipSync) {
    return targetCharacterId && defaultEnabled
      ? { enabled: true, mode: 'auto', targetCharacterId }
      : undefined
  }
  return {
    ...lipSync,
    enabled: lipSync.enabled ?? defaultEnabled,
    ...(targetCharacterId && !lipSync.targetCharacterId ? { targetCharacterId } : {}),
  }
}

function withCurrentRuntimeSource(
  engine: QuaEngineInterface,
  source: SpineAssetSource,
  options: { preserveExistingOwner?: boolean } = {},
): SpineAssetSource {
  const packageId = currentRuntimePackageId(engine)
  if (!packageId || (options.preserveExistingOwner && !source.contentPackageId && !contentPackageIdFromMetadata(source.metadata))) {
    return {
      ...source,
      requiredRuntimePackages: source.requiredRuntimePackages ? [...source.requiredRuntimePackages] : undefined,
      metadata: source.metadata ? { ...source.metadata } : undefined,
    }
  }
  const existingOwner = source.contentPackageId || contentPackageIdFromMetadata(source.metadata)
  if (options.preserveExistingOwner && existingOwner && existingOwner !== packageId) {
    return {
      ...source,
      contentPackageId: existingOwner,
      requiredRuntimePackages: source.requiredRuntimePackages ? [...source.requiredRuntimePackages] : undefined,
      metadata: source.metadata ? { ...source.metadata } : undefined,
    }
  }
  const contentPackageId = existingOwner || packageId
  const requiredRuntimePackages = uniqueStrings([
    contentPackageId,
    ...(source.requiredRuntimePackages || []),
    ...requiredRuntimePackagesFromMetadata(source.metadata),
    packageId,
  ])
  return {
    ...source,
    contentPackageId,
    requiredRuntimePackages,
    metadata: source.metadata ? { ...source.metadata } : undefined,
  }
}

function collectSourceRuntimePackages(source: SpineAssetSource): string[] {
  return uniqueStrings([
    ...(source.contentPackageId ? [source.contentPackageId] : []),
    ...(source.requiredRuntimePackages || []),
    ...(contentPackageIdFromMetadata(source.metadata) ? [contentPackageIdFromMetadata(source.metadata)!] : []),
    ...requiredRuntimePackagesFromMetadata(source.metadata),
  ])
}

function sourceRequiresPackage(source: SpineAssetSource, packageId: string): boolean {
  return collectSourceRuntimePackages(source).includes(packageId)
}

function contentPackageIdFromMetadata(metadata?: Readonly<Record<string, unknown>>): string | undefined {
  return typeof metadata?.contentPackageId === 'string' && metadata.contentPackageId.length > 0
    ? metadata.contentPackageId
    : undefined
}

function requiredRuntimePackagesFromMetadata(metadata?: Readonly<Record<string, unknown>>): string[] {
  const value = metadata?.requiredRuntimePackages
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.length > 0)
    : []
}

function currentRuntimePackageId(engine: QuaEngineInterface): string | undefined {
  return (engine as Partial<QuaEngineInterface>).getCurrentRuntimePackageId?.()
    || (engine as Partial<QuaEngineInterface>).getStoryPoint?.()?.contentPackageId
}

function uniqueStrings(values: readonly string[]): string[] {
  return Array.from(new Set(values.filter(Boolean)))
}

function nextAnimationPlaybackId(kind: 'instance' | 'character', id: string, trackIndex: number): string {
  animationPlaybackSequence += 1
  return `spine:${kind}:${id}:t${trackIndex}:${Date.now()}:${animationPlaybackSequence}`
}

function waiterKey(kind: 'instance' | 'character', id: string, trackIndex: number): string {
  return `${kind}:${id}:${trackIndex}`
}

function registerSupersededAnimationWaiter(
  engine: QuaEngineInterface,
  kind: 'instance' | 'character',
  id: string,
  trackIndex: number,
  playbackId: string,
  onSuperseded: () => void,
): Promise<'superseded'> {
  let map = animationWaiters.get(engine.getStore())
  if (!map) {
    map = new Map()
    animationWaiters.set(engine.getStore(), map)
  }
  const key = waiterKey(kind, id, trackIndex)
  return new Promise<'superseded'>((resolve) => {
    let entries = map!.get(key)
    if (!entries) {
      entries = new Set()
      map!.set(key, entries)
    }
    entries.add({
      playbackId,
      resolve: () => {
        onSuperseded()
        resolve('superseded')
      },
    })
  })
}

function resolveSupersededAnimationWaiter(
  engine: QuaEngineInterface,
  kind: 'instance' | 'character',
  id: string,
  trackIndex: number,
): void {
  const map = animationWaiters.get(engine.getStore())
  const key = waiterKey(kind, id, trackIndex)
  const entries = map?.get(key)
  if (!entries) {
    return
  }
  map!.delete(key)
  for (const entry of entries) {
    entry.resolve()
  }
}

function resolveSupersededAnimationWaitersForTarget(
  engine: QuaEngineInterface,
  kind: 'instance' | 'character',
  id: string,
): void {
  const map = animationWaiters.get(engine.getStore())
  if (!map) {
    return
  }
  const prefix = `${kind}:${id}:`
  for (const [key, entries] of [...map.entries()]) {
    if (key.startsWith(prefix)) {
      map.delete(key)
      for (const entry of entries) {
        entry.resolve()
      }
    }
  }
}

function clearAnimationWaiterIfMatching(
  engine: QuaEngineInterface,
  kind: 'instance' | 'character',
  id: string,
  trackIndex: number,
  playbackId: string,
): void {
  const map = animationWaiters.get(engine.getStore())
  const key = waiterKey(kind, id, trackIndex)
  const entries = map?.get(key)
  if (!entries) {
    return
  }
  for (const entry of [...entries]) {
    if (entry.playbackId === playbackId) {
      entries.delete(entry)
    }
  }
  if (entries.size === 0) {
    map!.delete(key)
  }
}

function clearAllPendingAnimationWaiters(engine: QuaEngineInterface): void {
  const map = animationWaiters.get(engine.getStore())
  if (!map) {
    return
  }
  for (const entries of map.values()) {
    for (const entry of entries) {
      entry.resolve()
    }
  }
  map.clear()
}

function isAnimationEndedPayload(value: unknown): value is SpineAnimationEndedPayload {
  return Boolean(value) && typeof value === 'object' && typeof (value as SpineAnimationEndedPayload).playbackId === 'string'
}

function resolveDefaultsFromOptions(options: SpinePluginOptions): SpineRendererRuntimeDefaults {
  return {
    defaultMix: options.defaultMix ?? 0.2,
    timeScale: options.defaultTimeScale ?? 1,
    premultipliedAlpha: options.defaultPremultipliedAlpha ?? true,
    lipSync: options.defaultLipSync ?? true,
  }
}

function getRuntimeDefaults(engine: QuaEngineInterface): SpineRendererRuntimeDefaults {
  return runtimeDefaults.get(engine.getStore()) ?? resolveDefaultsFromOptions({})
}

async function registerOptionalSpineAnimationAdapter(): Promise<(() => void) | undefined> {
  try {
    const animation = await import('@quajs/plugin-animation')
    const { registerSpineAnimationAdapter } = await import('./animation')
    registerSpineAnimationAdapter(animation.registerAnimationTargetAdapter)
    return undefined
  }
  catch (error) {
    if (isOptionalPluginUnavailableError(error, '@quajs/plugin-animation')) {
      return undefined
    }
    throw error
  }
}

async function registerSpineSettingsScope(
  ctx: EngineContext,
  options: SpinePluginOptions,
): Promise<(() => void) | undefined> {
  try {
    const settings = await import('@quajs/plugin-settings')
    const defaults: SpineDeveloperSettings = {
      defaultMix: options.defaultMix ?? 0.2,
      defaultTimeScale: options.defaultTimeScale ?? 1,
      defaultPremultipliedAlpha: options.defaultPremultipliedAlpha ?? true,
      defaultLipSync: options.defaultLipSync ?? true,
    }
    const applySettings = (developer: Readonly<Partial<SpineDeveloperSettings>>) => {
      runtimeDefaults.set(ctx.engine.getStore(), {
        defaultMix: developer.defaultMix ?? defaults.defaultMix,
        timeScale: developer.defaultTimeScale ?? defaults.defaultTimeScale,
        premultipliedAlpha: developer.defaultPremultipliedAlpha ?? defaults.defaultPremultipliedAlpha,
        lipSync: developer.defaultLipSync ?? defaults.defaultLipSync,
      })
    }
    const unregister = settings.registerSettingsScope(ctx.engine, {
      scope: SPINE_SETTINGS_SCOPE,
      version: 1,
      title: 'Spine',
      description: 'Default runtime settings for Spine skeletal animations.',
      developer: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            defaultMix: { type: 'number', title: 'Default Mix Seconds', minimum: 0, maximum: 5, default: defaults.defaultMix },
            defaultTimeScale: { type: 'number', title: 'Default Time Scale', minimum: 0.1, maximum: 5, default: defaults.defaultTimeScale },
            defaultPremultipliedAlpha: { type: 'boolean', title: 'Default Premultiplied Alpha', default: defaults.defaultPremultipliedAlpha },
            defaultLipSync: { type: 'boolean', title: 'Default Lip Sync', default: defaults.defaultLipSync },
          },
        },
        defaults,
      },
      apply: ({ developer }) => {
        applySettings(developer as Partial<SpineDeveloperSettings>)
      },
    })
    await settings.getSettingsBridge(ctx.engine)?.rebuildProjection({ reason: 'rebuild', apply: true, persist: false })
    return unregister
  }
  catch (error) {
    if (isOptionalPluginUnavailableError(error, '@quajs/plugin-settings')) {
      return undefined
    }
    throw error
  }
}

function isOptionalPluginUnavailableError(error: unknown, packageName: string): boolean {
  if (!(error instanceof Error)) {
    return false
  }
  return error.message.includes(packageName)
    && (
      error.message.includes('Cannot find package')
      || error.message.includes('Cannot find module')
      || error.message.includes('Failed to resolve')
    )
}

export function showSpine(
  id: string,
  skeletonOrOptions: string | SpineShowOptions,
  options?: SpineShowOptions,
): Promise<SpineInstanceProjection> {
  return showSpineWithEngine(QuaEngine.getInstance(), id, skeletonOrOptions, options)
}

export function updateSpine(id: string, patch: SpineUpdateOptions): Promise<SpineInstanceProjection> {
  return updateSpineWithEngine(QuaEngine.getInstance(), id, patch)
}

export function hideSpine(id: string): Promise<void> {
  return hideSpineWithEngine(QuaEngine.getInstance(), id)
}

export function removeSpine(id: string): Promise<void> {
  return removeSpineWithEngine(QuaEngine.getInstance(), id)
}

export function clearSpine(): Promise<void> {
  return clearSpineWithEngine(QuaEngine.getInstance())
}

export function bindCharacterSpine(
  characterId: string,
  skeletonOrOptions: string | SpineCharacterBindOptions,
  options?: SpineCharacterBindOptions,
): Promise<SpineCharacterBindingProjection> {
  return bindCharacterSpineWithEngine(QuaEngine.getInstance(), characterId, skeletonOrOptions, options)
}

export function unbindCharacterSpine(characterId: string): Promise<void> {
  return unbindCharacterSpineWithEngine(QuaEngine.getInstance(), characterId)
}

export function playSpineAnimation(
  target: string,
  animation: string,
  options?: SpinePlayAnimationOptions,
): Promise<SpineTrackEntryProjection> {
  return playSpineAnimationWithEngine(QuaEngine.getInstance(), target, animation, options)
}

export function clearSpineTrack(
  target: string,
  trackIndex = 0,
  options?: { targetKind?: 'instance' | 'character' },
): Promise<void> {
  return clearSpineTrackWithEngine(QuaEngine.getInstance(), target, trackIndex, options)
}

export function setSpineSkin(
  target: string,
  skinOrSkins?: string | readonly string[],
  options?: { targetKind?: 'instance' | 'character' },
): Promise<void> {
  return setSpineSkinWithEngine(QuaEngine.getInstance(), target, skinOrSkins, options)
}

export function setSpineLipSync(
  target: string,
  config: SpineLipSyncConfig,
  options?: { targetKind?: 'instance' | 'character' },
): Promise<void> {
  return setSpineLipSyncWithEngine(QuaEngine.getInstance(), target, config, options)
}

export const Plugin = SpinePlugin
