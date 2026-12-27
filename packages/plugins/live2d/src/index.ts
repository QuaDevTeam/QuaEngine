import type { EngineContext, QuaEngineInterface } from '@quajs/engine'
import type {
  Live2DAssetSource,
  Live2DCharacterBindingProjection,
  Live2DInstanceProjection,
  Live2DLipSyncConfig,
  Live2DMotionEndedPayload,
  Live2DMotionProjection,
  Live2DParameterOverride,
  Live2DViewProjection,
} from './contracts'
import { BaseEnginePlugin, LogicToRenderEvents, onLogicToRender, QuaEngine, UI_OVERLAY_HOST_SCENE_ID } from '@quajs/engine'
import {
  cloneLive2DCharacterBindingProjection,
  cloneLive2DInstanceProjection,
  cloneLive2DProjection,
  LIVE2D_PLUGIN_ID,
  Live2DRenderToLogicEvents,
  onLive2DRenderToLogic,
  resolveCharacterLive2DProjection,
} from './contracts'
import { live2dDecoratorMappings } from './decorators'

export const LIVE2D_SETTINGS_SCOPE = '@quajs/plugin-live2d' as const

export {
  cloneLive2DCharacterBindingProjection,
  cloneLive2DInstanceProjection,
  cloneLive2DProjection,
  createInitialLive2DProjection,
  emitLive2DRenderToLogic,
  LIVE2D_COCOS_RENDERER_ENTRY,
  LIVE2D_GODOT_RENDERER_ENTRY,
  LIVE2D_PLUGIN_ID,
  LIVE2D_REACT_RENDERER_ENTRY,
  LIVE2D_RENDERER_ENTRY,
  LIVE2D_SVELTE_RENDERER_ENTRY,
  LIVE2D_UNITY_RENDERER_ENTRY,
  LIVE2D_VUE_RENDERER_ENTRY,
  LIVE2D_WEB_RENDERER_ENTRY,
  Live2DRenderToLogicEvents,
  onLive2DRenderToLogic,
  parseLive2DModel3Manifest,
  resolveCharacterLive2DProjection,
  resolveModelRelativeAssetPath,
} from './contracts'

export type {
  Live2DAssetSource,
  Live2DCharacterBindingProjection,
  Live2DErrorPayload,
  Live2DExpressionMapping,
  Live2DExpressionMappingObject,
  Live2DInstanceProjection,
  Live2DLipSyncConfig,
  Live2DLipSyncMode,
  Live2DLookAtConfig,
  Live2DModel3Manifest,
  Live2DModel3MotionRef,
  Live2DMotionEndedPayload,
  Live2DMotionProjection,
  Live2DParameterOverride,
  Live2DRenderToLogicEvent,
  Live2DRenderToLogicEventPayloadMap,
  Live2DResolvedCharacterModel,
  Live2DStagePlane,
  Live2DTransformProjection,
  Live2DViewProjection,
} from './contracts'

export { decorators, live2dDecoratorMappings } from './decorators'

export interface Live2DPluginOptions {
  defaultAutoBlink?: boolean
  defaultAutoBreath?: boolean
  defaultPhysics?: boolean
  defaultLipSync?: boolean
}

export interface Live2DShowOptions extends Partial<Omit<Live2DInstanceProjection, 'id' | 'model'>> {
  model?: string
}

export interface Live2DUpdateOptions extends Partial<Omit<Live2DInstanceProjection, 'id'>> {}

export interface Live2DCharacterBindOptions extends Partial<Omit<Live2DCharacterBindingProjection, 'characterId' | 'model'>> {
  model?: string
}

export interface Live2DPlayMotionOptions {
  targetKind?: 'instance' | 'character'
  index?: number
  name?: string
  priority?: number
  loop?: boolean
  fadeInMs?: number
  fadeOutMs?: number
  speed?: number
  wait?: boolean
  timeoutMs?: number
}

interface Live2DDeveloperSettings {
  defaultAutoBlink: boolean
  defaultAutoBreath: boolean
  defaultPhysics: boolean
  defaultLipSync: boolean
}

interface Live2DRendererRuntimeDefaults {
  autoBlink: boolean
  autoBreath: boolean
  physics: boolean
  lipSync: boolean
}

// Keyed by the store: steps of a runtime package get their own engine facade, which shares only the store with the host.
const runtimeDefaults = new WeakMap<object, Live2DRendererRuntimeDefaults>()
const motionWaiters = new WeakMap<object, Map<string, { playbackId: string, resolve: () => void }>>()
let motionPlaybackSequence = 0

export class Live2DPlugin extends BaseEnginePlugin {
  readonly name = '@quajs/plugin-live2d'
  readonly id = LIVE2D_PLUGIN_ID
  readonly version = '0.1.0'
  readonly description = 'Live2D Cubism projection, standalone stage instances, character rendering, and lip-sync'
  private disposers: Array<() => void> = []

  constructor(options: Live2DPluginOptions = {}) {
    super(options as Record<string, unknown>)
  }

  getProjection(): Live2DViewProjection {
    return getLive2DProjection(this.getEngine())
  }

  showInstance(id: string, modelOrOptions: string | Live2DShowOptions, options?: Live2DShowOptions): Promise<Live2DInstanceProjection> {
    return showLive2DWithEngine(this.getEngine(), id, modelOrOptions, options)
  }

  updateInstance(id: string, patch: Live2DUpdateOptions): Promise<Live2DInstanceProjection> {
    return updateLive2DWithEngine(this.getEngine(), id, patch)
  }

  hideInstance(id: string): Promise<void> {
    return hideLive2DWithEngine(this.getEngine(), id)
  }

  removeInstance(id: string): Promise<void> {
    return removeLive2DWithEngine(this.getEngine(), id)
  }

  clear(): Promise<void> {
    return clearLive2DWithEngine(this.getEngine())
  }

  bindCharacter(
    characterId: string,
    modelOrOptions: string | Live2DCharacterBindOptions,
    options?: Live2DCharacterBindOptions,
  ): Promise<Live2DCharacterBindingProjection> {
    return bindCharacterLive2DWithEngine(this.getEngine(), characterId, modelOrOptions, options)
  }

  unbindCharacter(characterId: string): Promise<void> {
    return unbindCharacterLive2DWithEngine(this.getEngine(), characterId)
  }

  playMotion(target: string, group: string, options?: Live2DPlayMotionOptions): Promise<Live2DMotionProjection> {
    return playLive2DMotionWithEngine(this.getEngine(), target, group, options)
  }

  setExpression(target: string, expression?: string, options?: { targetKind?: 'instance' | 'character' }): Promise<void> {
    return setLive2DExpressionWithEngine(this.getEngine(), target, expression, options)
  }

  setParams(target: string, params: readonly Live2DParameterOverride[], options?: { targetKind?: 'instance' | 'character', replace?: boolean }): Promise<void> {
    return setLive2DParamsWithEngine(this.getEngine(), target, params, options)
  }

  setLipSync(target: string, config: Live2DLipSyncConfig, options?: { targetKind?: 'instance' | 'character' }): Promise<void> {
    return setLive2DLipSyncWithEngine(this.getEngine(), target, config, options)
  }

  removeRuntimePackage(packageId: string): Promise<void> {
    return removeRuntimePackageLive2DWithEngine(this.getEngine(), packageId)
  }

  protected async setup(ctx: EngineContext): Promise<void> {
    const engine = ctx.engine
    const pluginOptions = this.getPluginOptions()
    runtimeDefaults.set(engine.getStore(), resolveDefaultsFromOptions(pluginOptions))

    this.disposers.push(
      onLive2DRenderToLogic(ctx.pipeline, Live2DRenderToLogicEvents.MOTION_ENDED, (payload) => {
        return handleMotionEnded(engine, payload)
      }),
    )
    this.disposers.push(
      onLogicToRender(ctx.pipeline, LogicToRenderEvents.SCENE_CHANGE, (payload) => {
        if (payload?.toScene === UI_OVERLAY_HOST_SCENE_ID || payload?.fromScene === UI_OVERLAY_HOST_SCENE_ID) {
          return
        }
        clearAllPendingMotionWaiters(engine)
      }),
    )

    const animationDisposer = await registerOptionalLive2DAnimationAdapter()
    if (animationDisposer) {
      this.disposers.push(animationDisposer)
    }
    const settingsDisposer = await registerLive2DSettingsScope(ctx, pluginOptions)
    if (settingsDisposer) {
      this.disposers.push(settingsDisposer)
    }
  }

  override async onBeforeJump(ctx: EngineContext): Promise<void> {
    clearAllPendingMotionWaiters(ctx.engine)
  }

  override async onBeforeRollback(ctx: EngineContext): Promise<void> {
    clearAllPendingMotionWaiters(ctx.engine)
  }

  override async onAfterLoad(): Promise<void> {
    if (this.ctx) {
      clearAllPendingMotionWaiters(this.ctx.engine)
    }
  }

  override async onRuntimePackageDeactivate(ctx: EngineContext): Promise<void> {
    await this.onRuntimePackageUnload(ctx)
  }

  override async onRuntimePackageUnload(ctx: EngineContext): Promise<void> {
    const packageId = ctx.runtimePackage?.package.id
    if (packageId) {
      await removeRuntimePackageLive2DWithEngine(ctx.engine, packageId)
    }
  }

  override async destroy(): Promise<void> {
    while (this.disposers.length > 0) {
      this.disposers.pop()?.()
    }
    if (this.ctx) {
      clearAllPendingMotionWaiters(this.ctx.engine)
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
        { name: 'playMotion', fn: this.playMotion.bind(this), module: this.name },
        { name: 'setExpression', fn: this.setExpression.bind(this), module: this.name },
        { name: 'setParams', fn: this.setParams.bind(this), module: this.name },
        { name: 'setLipSync', fn: this.setLipSync.bind(this), module: this.name },
        { name: 'removeRuntimePackage', fn: this.removeRuntimePackage.bind(this), module: this.name },
      ],
      decorators: live2dDecoratorMappings,
    }
  }

  private getPluginOptions(): Live2DPluginOptions {
    return this.options as Live2DPluginOptions
  }
}

export function getLive2DProjection(engine: QuaEngineInterface): Live2DViewProjection {
  return cloneLive2DProjection(engine.getPluginProjection<Live2DViewProjection>(LIVE2D_PLUGIN_ID))
}

export async function showLive2DWithEngine(
  engine: QuaEngineInterface,
  id: string,
  modelOrOptions: string | Live2DShowOptions,
  options: Live2DShowOptions = {},
): Promise<Live2DInstanceProjection> {
  const input = normalizeShowOptions(modelOrOptions, options)
  const projection = getLive2DProjection(engine)
  const existing = projection.instances[id]
  const model = input.model ?? existing?.model
  if (!model) {
    throw new Error(`Live2D instance "${id}" requires a model asset path.`)
  }
  const defaults = getRuntimeDefaults(engine)
  const stamped = withCurrentRuntimeSource(engine, {
    model,
    assetType: input.assetType ?? existing?.assetType,
    contentPackageId: input.contentPackageId ?? existing?.contentPackageId,
    requiredRuntimePackages: input.requiredRuntimePackages ?? existing?.requiredRuntimePackages,
    metadata: input.metadata ?? existing?.metadata,
  })
  const nextInstance: Live2DInstanceProjection = {
    ...(existing ? cloneLive2DInstanceProjection(existing) : {}),
    ...input,
    ...stamped,
    id,
    visible: input.visible ?? existing?.visible ?? true,
    plane: input.plane ?? existing?.plane ?? 'subject',
    autoBlink: input.autoBlink ?? existing?.autoBlink ?? defaults.autoBlink,
    autoBreath: input.autoBreath ?? existing?.autoBreath ?? defaults.autoBreath,
    physics: input.physics ?? existing?.physics ?? defaults.physics,
    lipSync: normalizeLipSyncOption(input.lipSync ?? existing?.lipSync, defaults.lipSync),
  }

  await commitLive2DProjection(engine, {
    ...projection,
    revision: projection.revision + 1,
    instances: {
      ...projection.instances,
      [id]: nextInstance,
    },
  })
  return cloneLive2DInstanceProjection(nextInstance)
}

export async function updateLive2DWithEngine(
  engine: QuaEngineInterface,
  id: string,
  patch: Live2DUpdateOptions,
): Promise<Live2DInstanceProjection> {
  const projection = getLive2DProjection(engine)
  const existing = projection.instances[id]
  if (!existing) {
    throw new Error(`Live2D instance "${id}" does not exist.`)
  }
  const mergedParams = patch.params !== undefined
    ? patch.params.map(param => ({ ...param }))
    : existing.params?.map(param => ({ ...param }))
  const stamped = withCurrentRuntimeSource(engine, {
    model: patch.model ?? existing.model,
    assetType: patch.assetType ?? existing.assetType,
    contentPackageId: patch.contentPackageId ?? existing.contentPackageId,
    requiredRuntimePackages: patch.requiredRuntimePackages ?? existing.requiredRuntimePackages,
    metadata: patch.metadata ?? existing.metadata,
  }, {
    preserveExistingOwner: patch.model === undefined || patch.model === existing.model,
  })
  const nextInstance: Live2DInstanceProjection = {
    ...cloneLive2DInstanceProjection(existing),
    ...patch,
    ...stamped,
    id,
    params: mergedParams,
  }
  await commitLive2DProjection(engine, {
    ...projection,
    revision: projection.revision + 1,
    instances: {
      ...projection.instances,
      [id]: nextInstance,
    },
  })
  return cloneLive2DInstanceProjection(nextInstance)
}

export async function hideLive2DWithEngine(engine: QuaEngineInterface, id: string): Promise<void> {
  const projection = getLive2DProjection(engine)
  const existing = projection.instances[id]
  if (!existing) {
    return
  }
  await commitLive2DProjection(engine, {
    ...projection,
    revision: projection.revision + 1,
    instances: {
      ...projection.instances,
      [id]: {
        ...cloneLive2DInstanceProjection(existing),
        visible: false,
      },
    },
  })
}

export async function removeLive2DWithEngine(engine: QuaEngineInterface, id: string): Promise<void> {
  const projection = getLive2DProjection(engine)
  if (!projection.instances[id]) {
    return
  }
  resolveSupersededMotionWaiter(engine, 'instance', id)
  const nextInstances = { ...projection.instances }
  delete nextInstances[id]
  await commitLive2DProjection(engine, {
    ...projection,
    revision: projection.revision + 1,
    instances: nextInstances,
  })
}

export async function clearLive2DWithEngine(engine: QuaEngineInterface): Promise<void> {
  clearAllPendingMotionWaiters(engine)
  await engine.setPluginProjection(LIVE2D_PLUGIN_ID, undefined)
}

export async function bindCharacterLive2DWithEngine(
  engine: QuaEngineInterface,
  characterId: string,
  modelOrOptions: string | Live2DCharacterBindOptions,
  options: Live2DCharacterBindOptions = {},
): Promise<Live2DCharacterBindingProjection> {
  const input = normalizeCharacterBindOptions(modelOrOptions, options)
  const projection = getLive2DProjection(engine)
  const existing = projection.characters[characterId]
  const viewCharacter = findViewCharacter(engine, characterId)
  const existingResolved = viewCharacter ? resolveCharacterLive2DProjection(viewCharacter, projection) : undefined
  const model = input.model ?? existing?.model ?? existingResolved?.model
  if (!model) {
    throw new Error(`Live2D character binding "${characterId}" requires a model asset path.`)
  }
  const defaults = getRuntimeDefaults(engine)
  const previousModel = existing?.model ?? existingResolved?.model
  const stamped = withCurrentRuntimeSource(engine, {
    model,
    assetType: input.assetType ?? existing?.assetType ?? existingResolved?.assetType,
    contentPackageId: input.contentPackageId ?? existing?.contentPackageId ?? existingResolved?.contentPackageId,
    requiredRuntimePackages: input.requiredRuntimePackages ?? existing?.requiredRuntimePackages ?? existingResolved?.requiredRuntimePackages,
    metadata: input.metadata ?? existing?.metadata,
  }, {
    preserveExistingOwner: previousModel !== undefined && (input.model === undefined || input.model === previousModel),
  })
  const nextBinding: Live2DCharacterBindingProjection = {
    ...(existing ? cloneLive2DCharacterBindingProjection(existing) : {}),
    ...input,
    ...stamped,
    characterId,
    autoBlink: input.autoBlink ?? existing?.autoBlink ?? defaults.autoBlink,
    autoBreath: input.autoBreath ?? existing?.autoBreath ?? defaults.autoBreath,
    physics: input.physics ?? existing?.physics ?? defaults.physics,
    lipSync: normalizeLipSyncOption(input.lipSync ?? existing?.lipSync, defaults.lipSync, characterId),
    metadata: stamped.metadata ?? {},
  }

  await commitLive2DProjection(engine, {
    ...projection,
    revision: projection.revision + 1,
    characters: {
      ...projection.characters,
      [characterId]: nextBinding,
    },
  })
  return cloneLive2DCharacterBindingProjection(nextBinding)
}

export async function unbindCharacterLive2DWithEngine(engine: QuaEngineInterface, characterId: string): Promise<void> {
  const projection = getLive2DProjection(engine)
  if (!projection.characters[characterId]) {
    return
  }
  resolveSupersededMotionWaiter(engine, 'character', characterId)
  const nextCharacters = { ...projection.characters }
  delete nextCharacters[characterId]
  await commitLive2DProjection(engine, {
    ...projection,
    revision: projection.revision + 1,
    characters: nextCharacters,
  })
}

export async function playLive2DMotionWithEngine(
  engine: QuaEngineInterface,
  target: string,
  group: string,
  options: Live2DPlayMotionOptions = {},
): Promise<Live2DMotionProjection> {
  const resolved = resolveMutationTarget(engine, target, options.targetKind)
  const playbackId = nextMotionPlaybackId(resolved.kind, resolved.id)
  const motion: Live2DMotionProjection = {
    playbackId,
    group,
    ...(options.index !== undefined ? { index: options.index } : {}),
    ...(options.name !== undefined ? { name: options.name } : {}),
    ...(options.priority !== undefined ? { priority: options.priority } : {}),
    ...(options.loop !== undefined ? { loop: options.loop } : {}),
    ...(options.fadeInMs !== undefined ? { fadeInMs: options.fadeInMs } : {}),
    ...(options.fadeOutMs !== undefined ? { fadeOutMs: options.fadeOutMs } : {}),
    ...(options.speed !== undefined ? { speed: options.speed } : {}),
  }

  resolveSupersededMotionWaiter(engine, resolved.kind, resolved.id)

  let waitPromise: Promise<unknown> | undefined
  let supersededPromise: Promise<'superseded'> | undefined
  let waitAbortController: AbortController | undefined
  let isSuperseded = false
  if (options.wait && !options.loop) {
    waitAbortController = new AbortController()
    supersededPromise = registerSupersededMotionWaiter(engine, resolved.kind, resolved.id, playbackId, () => {
      isSuperseded = true
    })
    waitPromise = engine.waitFor(
      Live2DRenderToLogicEvents.MOTION_ENDED as any,
      payload => isMotionEndedPayload(payload) && payload.playbackId === playbackId,
      {
        ...(options.timeoutMs !== undefined ? { timeout: options.timeoutMs } : {}),
        signal: waitAbortController.signal,
      },
    )
    // Suppress unhandled rejection only if the motion was superseded/removed cleanly.
    waitPromise.catch(() => {})
  }

  const projection = getLive2DProjection(engine)
  try {
    if (resolved.kind === 'instance') {
      const existing = projection.instances[resolved.id]
      if (!existing) {
        throw new Error(`Live2D instance "${resolved.id}" does not exist.`)
      }
      await commitLive2DProjection(engine, {
        ...projection,
        revision: projection.revision + 1,
        instances: {
          ...projection.instances,
          [resolved.id]: {
            ...cloneLive2DInstanceProjection(existing),
            motion,
          },
        },
      })
    }
    else {
      const binding = materializeCharacterBinding(engine, projection, resolved.id)
      await commitLive2DProjection(engine, {
        ...projection,
        revision: projection.revision + 1,
        characters: {
          ...projection.characters,
          [resolved.id]: {
            ...binding,
            motion,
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
      clearMotionWaiterIfMatching(engine, resolved.kind, resolved.id, playbackId)
    }
  }

  return { ...motion }
}

export async function setLive2DExpressionWithEngine(
  engine: QuaEngineInterface,
  target: string,
  expression?: string,
  options: { targetKind?: 'instance' | 'character' } = {},
): Promise<void> {
  const resolved = resolveMutationTarget(engine, target, options.targetKind)
  const projection = getLive2DProjection(engine)
  if (resolved.kind === 'instance') {
    const existing = projection.instances[resolved.id]
    if (!existing) {
      throw new Error(`Live2D instance "${resolved.id}" does not exist.`)
    }
    await commitLive2DProjection(engine, {
      ...projection,
      revision: projection.revision + 1,
      instances: {
        ...projection.instances,
        [resolved.id]: {
          ...cloneLive2DInstanceProjection(existing),
          expression,
        },
      },
    })
    return
  }

  const binding = materializeCharacterBinding(engine, projection, resolved.id)
  await commitLive2DProjection(engine, {
    ...projection,
    revision: projection.revision + 1,
    characters: {
      ...projection.characters,
      [resolved.id]: {
        ...binding,
        expression,
      },
    },
  })
  if (findViewCharacter(engine, resolved.id)) {
    await engine.setCharacterExpression(resolved.id, expression)
  }
}

export async function setLive2DParamsWithEngine(
  engine: QuaEngineInterface,
  target: string,
  params: readonly Live2DParameterOverride[],
  options: { targetKind?: 'instance' | 'character', replace?: boolean } = {},
): Promise<void> {
  const resolved = resolveMutationTarget(engine, target, options.targetKind)
  const projection = getLive2DProjection(engine)
  if (resolved.kind === 'instance') {
    const existing = projection.instances[resolved.id]
    if (!existing) {
      throw new Error(`Live2D instance "${resolved.id}" does not exist.`)
    }
    await commitLive2DProjection(engine, {
      ...projection,
      revision: projection.revision + 1,
      instances: {
        ...projection.instances,
        [resolved.id]: {
          ...cloneLive2DInstanceProjection(existing),
          params: mergeParameterOverrides(options.replace ? undefined : existing.params, params),
        },
      },
    })
    return
  }

  const binding = materializeCharacterBinding(engine, projection, resolved.id)
  await commitLive2DProjection(engine, {
    ...projection,
    revision: projection.revision + 1,
    characters: {
      ...projection.characters,
      [resolved.id]: {
        ...binding,
        params: mergeParameterOverrides(options.replace ? undefined : binding.params, params),
      },
    },
  })
}

export async function setLive2DLipSyncWithEngine(
  engine: QuaEngineInterface,
  target: string,
  config: Live2DLipSyncConfig,
  options: { targetKind?: 'instance' | 'character' } = {},
): Promise<void> {
  const resolved = resolveMutationTarget(engine, target, options.targetKind)
  const projection = getLive2DProjection(engine)
  if (resolved.kind === 'instance') {
    const existing = projection.instances[resolved.id]
    if (!existing) {
      throw new Error(`Live2D instance "${resolved.id}" does not exist.`)
    }
    await commitLive2DProjection(engine, {
      ...projection,
      revision: projection.revision + 1,
      instances: {
        ...projection.instances,
        [resolved.id]: {
          ...cloneLive2DInstanceProjection(existing),
          lipSync: {
            ...(existing.lipSync || {}),
            ...config,
            parameterIds: config.parameterIds ? [...config.parameterIds] : existing.lipSync?.parameterIds,
          },
        },
      },
    })
    return
  }

  const binding = materializeCharacterBinding(engine, projection, resolved.id)
  await commitLive2DProjection(engine, {
    ...projection,
    revision: projection.revision + 1,
    characters: {
      ...projection.characters,
      [resolved.id]: {
        ...binding,
        lipSync: {
          ...(binding.lipSync || {}),
          ...config,
          parameterIds: config.parameterIds ? [...config.parameterIds] : binding.lipSync?.parameterIds,
        },
      },
    },
  })
}

export async function removeRuntimePackageLive2DWithEngine(
  engine: QuaEngineInterface,
  packageId: string,
): Promise<void> {
  const projection = getLive2DProjection(engine)
  let changed = false
  const nextInstances: Record<string, Live2DInstanceProjection> = {}
  for (const [id, instance] of Object.entries(projection.instances)) {
    if (sourceRequiresPackage(instance, packageId)) {
      resolveSupersededMotionWaiter(engine, 'instance', id)
      changed = true
      continue
    }
    nextInstances[id] = instance
  }
  const nextCharacters: Record<string, Live2DCharacterBindingProjection> = {}
  for (const [id, binding] of Object.entries(projection.characters)) {
    if (sourceRequiresPackage(binding, packageId)) {
      resolveSupersededMotionWaiter(engine, 'character', id)
      changed = true
      continue
    }
    nextCharacters[id] = binding
  }
  if (!changed) {
    return
  }
  await commitLive2DProjection(engine, {
    ...projection,
    revision: projection.revision + 1,
    instances: nextInstances,
    characters: nextCharacters,
  })
}

async function handleMotionEnded(
  engine: QuaEngineInterface,
  payload: Live2DMotionEndedPayload,
): Promise<void> {
  const projection = getLive2DProjection(engine)
  if (payload.targetKind === 'instance') {
    const existing = projection.instances[payload.targetId]
    if (!existing?.motion || existing.motion.playbackId !== payload.playbackId || existing.motion.loop) {
      return
    }
    await commitLive2DProjection(engine, {
      ...projection,
      revision: projection.revision + 1,
      instances: {
        ...projection.instances,
        [payload.targetId]: {
          ...cloneLive2DInstanceProjection(existing),
          motion: undefined,
        },
      },
    })
    return
  }

  const binding = projection.characters[payload.targetId]
  if (!binding?.motion || binding.motion.playbackId !== payload.playbackId || binding.motion.loop) {
    return
  }
  await commitLive2DProjection(engine, {
    ...projection,
    revision: projection.revision + 1,
    characters: {
      ...projection.characters,
      [payload.targetId]: {
        ...cloneLive2DCharacterBindingProjection(binding),
        motion: undefined,
      },
    },
  })
}

async function commitLive2DProjection(
  engine: QuaEngineInterface,
  projection: Live2DViewProjection,
): Promise<void> {
  const instanceValues = Object.values(projection.instances)
  const characterValues = Object.values(projection.characters)
  if (instanceValues.length === 0 && characterValues.length === 0) {
    // Clearing to undefined ensures engine runtime-package auto-tagging does not
    // stamp an active package onto an otherwise empty projection.
    await engine.setPluginProjection(LIVE2D_PLUGIN_ID, undefined)
    return
  }
  const requiredRuntimePackages = uniqueStrings([
    ...instanceValues.flatMap(collectSourceRuntimePackages),
    ...characterValues.flatMap(collectSourceRuntimePackages),
  ])
  await engine.setPluginProjection(LIVE2D_PLUGIN_ID, {
    ...projection,
    requiredRuntimePackages,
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
  const projection = getLive2DProjection(engine)
  if (projection.instances[target]) {
    return { kind: 'instance', id: target }
  }
  if (projection.characters[target] || findViewCharacter(engine, target)) {
    return { kind: 'character', id: target }
  }
  throw new Error(`Live2D target "${target}" is not mounted as a stage instance or character binding.`)
}

function materializeCharacterBinding(
  engine: QuaEngineInterface,
  projection: Live2DViewProjection,
  characterId: string,
): Live2DCharacterBindingProjection {
  const existing = projection.characters[characterId]
  if (existing) {
    return cloneLive2DCharacterBindingProjection(existing)
  }
  const viewCharacter = findViewCharacter(engine, characterId)
  const resolved = viewCharacter ? resolveCharacterLive2DProjection(viewCharacter, projection) : undefined
  if (!resolved) {
    throw new Error(`Live2D character "${characterId}" has no model binding or character.metadata.live2d configuration.`)
  }
  const defaults = getRuntimeDefaults(engine)
  return {
    characterId,
    model: resolved.model,
    assetType: resolved.assetType,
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
    expression: resolved.expression,
    motion: resolved.motion,
    params: resolved.params ? resolved.params.map(item => ({ ...item })) : undefined,
    lipSync: normalizeLipSyncOption(resolved.lipSync, defaults.lipSync, characterId),
    autoBlink: resolved.autoBlink ?? defaults.autoBlink,
    autoBreath: resolved.autoBreath ?? defaults.autoBreath,
    physics: resolved.physics ?? defaults.physics,
    lookAt: resolved.lookAt ? { ...resolved.lookAt } : undefined,
    contentPackageId: resolved.contentPackageId,
    requiredRuntimePackages: resolved.requiredRuntimePackages,
    metadata: resolved.metadata ? { ...resolved.metadata } : undefined,
  }
}

function findViewCharacter(engine: QuaEngineInterface, characterId: string) {
  return engine.getViewState().characters.find(character => character.id === characterId)
}

function normalizeShowOptions(
  modelOrOptions: string | Live2DShowOptions,
  options: Live2DShowOptions,
): Live2DShowOptions {
  if (typeof modelOrOptions === 'string') {
    return {
      ...options,
      model: modelOrOptions,
    }
  }
  return {
    ...modelOrOptions,
    ...options,
  }
}

function normalizeCharacterBindOptions(
  modelOrOptions: string | Live2DCharacterBindOptions,
  options: Live2DCharacterBindOptions,
): Live2DCharacterBindOptions {
  if (typeof modelOrOptions === 'string') {
    return {
      ...options,
      model: modelOrOptions,
    }
  }
  return {
    ...modelOrOptions,
    ...options,
  }
}

function normalizeLipSyncOption(
  lipSync: Live2DLipSyncConfig | undefined,
  defaultEnabled: boolean,
  targetCharacterId?: string,
): Live2DLipSyncConfig | undefined {
  if (!lipSync) {
    return targetCharacterId && defaultEnabled
      ? { enabled: true, mode: 'auto', targetCharacterId }
      : undefined
  }
  return {
    ...lipSync,
    enabled: lipSync.enabled ?? defaultEnabled,
    ...(targetCharacterId && !lipSync.targetCharacterId ? { targetCharacterId } : {}),
    parameterIds: lipSync.parameterIds ? [...lipSync.parameterIds] : undefined,
  }
}

function mergeParameterOverrides(
  existing: readonly Live2DParameterOverride[] | undefined,
  incoming: readonly Live2DParameterOverride[],
): Live2DParameterOverride[] {
  const byId = new Map<string, Live2DParameterOverride>()
  for (const param of existing || []) {
    byId.set(param.id, { ...param })
  }
  for (const param of incoming) {
    byId.set(param.id, { ...param })
  }
  return [...byId.values()]
}

function withCurrentRuntimeSource(
  engine: QuaEngineInterface,
  source: Live2DAssetSource,
  options: { preserveExistingOwner?: boolean } = {},
): Live2DAssetSource {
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

function collectSourceRuntimePackages(source: Live2DAssetSource): string[] {
  return uniqueStrings([
    ...(source.contentPackageId ? [source.contentPackageId] : []),
    ...(source.requiredRuntimePackages || []),
    ...(contentPackageIdFromMetadata(source.metadata) ? [contentPackageIdFromMetadata(source.metadata)!] : []),
    ...requiredRuntimePackagesFromMetadata(source.metadata),
  ])
}

function sourceRequiresPackage(source: Live2DAssetSource, packageId: string): boolean {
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

function nextMotionPlaybackId(kind: 'instance' | 'character', id: string): string {
  motionPlaybackSequence += 1
  return `live2d:${kind}:${id}:${Date.now()}:${motionPlaybackSequence}`
}

function waiterKey(kind: 'instance' | 'character', id: string): string {
  return `${kind}:${id}`
}

function registerSupersededMotionWaiter(
  engine: QuaEngineInterface,
  kind: 'instance' | 'character',
  id: string,
  playbackId: string,
  onSuperseded: () => void,
): Promise<'superseded'> {
  let map = motionWaiters.get(engine.getStore())
  if (!map) {
    map = new Map()
    motionWaiters.set(engine.getStore(), map)
  }
  return new Promise<'superseded'>((resolve) => {
    map!.set(waiterKey(kind, id), {
      playbackId,
      resolve: () => {
        onSuperseded()
        resolve('superseded')
      },
    })
  })
}

function resolveSupersededMotionWaiter(
  engine: QuaEngineInterface,
  kind: 'instance' | 'character',
  id: string,
): void {
  const map = motionWaiters.get(engine.getStore())
  const key = waiterKey(kind, id)
  const entry = map?.get(key)
  if (!entry) {
    return
  }
  map!.delete(key)
  entry.resolve()
}

function clearMotionWaiterIfMatching(
  engine: QuaEngineInterface,
  kind: 'instance' | 'character',
  id: string,
  playbackId: string,
): void {
  const map = motionWaiters.get(engine.getStore())
  const key = waiterKey(kind, id)
  if (map?.get(key)?.playbackId === playbackId) {
    map.delete(key)
  }
}

function clearAllPendingMotionWaiters(engine: QuaEngineInterface): void {
  const map = motionWaiters.get(engine.getStore())
  if (!map) {
    return
  }
  for (const entry of map.values()) {
    entry.resolve()
  }
  map.clear()
}

function isMotionEndedPayload(value: unknown): value is Live2DMotionEndedPayload {
  return Boolean(value) && typeof value === 'object' && typeof (value as Live2DMotionEndedPayload).playbackId === 'string'
}

function resolveDefaultsFromOptions(options: Live2DPluginOptions): Live2DRendererRuntimeDefaults {
  return {
    autoBlink: options.defaultAutoBlink ?? true,
    autoBreath: options.defaultAutoBreath ?? true,
    physics: options.defaultPhysics ?? true,
    lipSync: options.defaultLipSync ?? true,
  }
}

function getRuntimeDefaults(engine: QuaEngineInterface): Live2DRendererRuntimeDefaults {
  return runtimeDefaults.get(engine.getStore()) ?? resolveDefaultsFromOptions({})
}

async function registerOptionalLive2DAnimationAdapter(): Promise<(() => void) | undefined> {
  try {
    const animation = await import('@quajs/plugin-animation')
    const { registerLive2DAnimationAdapter } = await import('./animation')
    registerLive2DAnimationAdapter(animation.registerAnimationTargetAdapter)
    return undefined
  }
  catch (error) {
    if (isOptionalPluginUnavailableError(error, '@quajs/plugin-animation')) {
      return undefined
    }
    throw error
  }
}

async function registerLive2DSettingsScope(
  ctx: EngineContext,
  options: Live2DPluginOptions,
): Promise<(() => void) | undefined> {
  try {
    const settings = await import('@quajs/plugin-settings')
    const defaults: Live2DDeveloperSettings = {
      defaultAutoBlink: options.defaultAutoBlink ?? true,
      defaultAutoBreath: options.defaultAutoBreath ?? true,
      defaultPhysics: options.defaultPhysics ?? true,
      defaultLipSync: options.defaultLipSync ?? true,
    }
    const applySettings = (developer: Readonly<Partial<Live2DDeveloperSettings>>) => {
      runtimeDefaults.set(ctx.engine.getStore(), {
        autoBlink: developer.defaultAutoBlink ?? defaults.defaultAutoBlink,
        autoBreath: developer.defaultAutoBreath ?? defaults.defaultAutoBreath,
        physics: developer.defaultPhysics ?? defaults.defaultPhysics,
        lipSync: developer.defaultLipSync ?? defaults.defaultLipSync,
      })
    }
    const unregister = settings.registerSettingsScope(ctx.engine, {
      scope: LIVE2D_SETTINGS_SCOPE,
      version: 1,
      title: 'Live2D',
      description: 'Default runtime toggles for Live2D models.',
      developer: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            defaultAutoBlink: { type: 'boolean', title: 'Default Auto Blink', default: defaults.defaultAutoBlink },
            defaultAutoBreath: { type: 'boolean', title: 'Default Auto Breath', default: defaults.defaultAutoBreath },
            defaultPhysics: { type: 'boolean', title: 'Default Physics', default: defaults.defaultPhysics },
            defaultLipSync: { type: 'boolean', title: 'Default Lip Sync', default: defaults.defaultLipSync },
          },
        },
        defaults,
      },
      apply: ({ developer }) => {
        applySettings(developer as Partial<Live2DDeveloperSettings>)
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

export function showLive2D(
  id: string,
  modelOrOptions: string | Live2DShowOptions,
  options?: Live2DShowOptions,
): Promise<Live2DInstanceProjection> {
  return showLive2DWithEngine(QuaEngine.getInstance(), id, modelOrOptions, options)
}

export function updateLive2D(id: string, patch: Live2DUpdateOptions): Promise<Live2DInstanceProjection> {
  return updateLive2DWithEngine(QuaEngine.getInstance(), id, patch)
}

export function hideLive2D(id: string): Promise<void> {
  return hideLive2DWithEngine(QuaEngine.getInstance(), id)
}

export function removeLive2D(id: string): Promise<void> {
  return removeLive2DWithEngine(QuaEngine.getInstance(), id)
}

export function clearLive2D(): Promise<void> {
  return clearLive2DWithEngine(QuaEngine.getInstance())
}

export function bindCharacterLive2D(
  characterId: string,
  modelOrOptions: string | Live2DCharacterBindOptions,
  options?: Live2DCharacterBindOptions,
): Promise<Live2DCharacterBindingProjection> {
  return bindCharacterLive2DWithEngine(QuaEngine.getInstance(), characterId, modelOrOptions, options)
}

export function unbindCharacterLive2D(characterId: string): Promise<void> {
  return unbindCharacterLive2DWithEngine(QuaEngine.getInstance(), characterId)
}

export function playLive2DMotion(
  target: string,
  group: string,
  options?: Live2DPlayMotionOptions,
): Promise<Live2DMotionProjection> {
  return playLive2DMotionWithEngine(QuaEngine.getInstance(), target, group, options)
}

export function setLive2DExpression(
  target: string,
  expression?: string,
  options?: { targetKind?: 'instance' | 'character' },
): Promise<void> {
  return setLive2DExpressionWithEngine(QuaEngine.getInstance(), target, expression, options)
}

export function setLive2DParams(
  target: string,
  params: readonly Live2DParameterOverride[],
  options?: { targetKind?: 'instance' | 'character', replace?: boolean },
): Promise<void> {
  return setLive2DParamsWithEngine(QuaEngine.getInstance(), target, params, options)
}

export function setLive2DLipSync(
  target: string,
  config: Live2DLipSyncConfig,
  options?: { targetKind?: 'instance' | 'character' },
): Promise<void> {
  return setLive2DLipSyncWithEngine(QuaEngine.getInstance(), target, config, options)
}

export const Plugin = Live2DPlugin
