import type { EngineContext, QuaEngineInterface, StoryPoint } from '@quajs/engine'
import type {
  AudioAutomationCurve,
  AudioAutomationOptions,
  AudioAutomationProjection,
  AudioBusId,
  AudioBusProjection,
  AudioChapterDirectiveOptions,
  AudioCurrentLineVoiceProjection,
  AudioDefaultsProjection,
  AudioEffectOptions,
  AudioEqBand,
  AudioEqOptions,
  AudioGainOptions,
  AudioListenerOptions,
  AudioLiveEffectName,
  AudioLiveEffectState,
  AudioPauseOptions,
  AudioPlayAmbientOptions,
  AudioPlayBgmOptions,
  AudioPlaySfxOptions,
  AudioPlayVoiceOptions,
  AudioResumeOptions,
  AudioRoomName,
  AudioRoomProjection,
  AudioSeekOptions,
  AudioSpatialListenerProjection,
  AudioSpatialOptions,
  AudioSpatialOutputProfile,
  AudioSpatialProjection,
  AudioStopOptions,
  AudioTrackEventPayload,
  AudioTrackProjection,
  AudioViewProjection,
} from './contracts'
import type { AudioEffectDefinitions } from './effects'
import { normalizeAudioLiveEffects, parseAudioLiveEffectPath } from '@quajs/audio-effects'
import { BaseEnginePlugin, LogicToRenderEvents, onLogicToRender, onRenderToLogic, RenderToLogicEvents } from '@quajs/engine'
import {
  AUDIO_PLUGIN_ID,
  AudioRenderToLogicEvents as AudioEvents,
  cloneAudioBusProjection,
  cloneAudioListenerProjection,
  cloneAudioProjection,
  cloneAudioSpatialProjection,
  cloneAudioTrackProjection,
  createInitialAudioProjection,
  DEFAULT_VOICE_INTERRUPT_FADE_OUT_MS,
  normalizeAudioListenerProjection,
  normalizeAudioRoom,
  normalizeAudioSpatialProjection,
  onAudioRenderToLogic,
} from './contracts'
import { audioDecoratorMappings } from './decorators'
import { AudioEffectRegistry, automateTrackEffect, clearTrackEffect, setTrackEffect } from './effects'

const AUDIO_SETTINGS_SCOPE = '@quajs/plugin-audio' as const
const DEFAULT_AUDIO_GAIN_DB = 0
const AUDIO_BUS_IDS: readonly AudioBusId[] = ['master', 'bgm', 'voice', 'sfx', 'ambient']
const DEFAULT_SPATIAL_OUTPUT_PROFILE: AudioSpatialOutputProfile = 'headphones'
const DEFAULT_MAX_CONCURRENT_SFX = 16
const DEFAULT_MAX_CONCURRENT_SFX_PER_ASSET = 4

interface SuppressedLineVoiceState {
  assetKey: string
  options: AudioPlayVoiceOptions
}

// Keyed by the store: steps of a runtime package get their own engine facade, which shares only the store with the host.
const audioOptions = new WeakMap<object, AudioPluginOptions>()
const audioEffects = new WeakMap<object, AudioEffectRegistry>()
const audioUnlockedStores = new WeakSet<object>()
const suppressedLineVoices = new WeakMap<object, SuppressedLineVoiceState>()

export {
  AUDIO_COCOS_RENDERER_ENTRY,
  AUDIO_PLUGIN_ID,
  AUDIO_RENDERER_ENTRY,
  AUDIO_ROOM_PRESETS,
  AUDIO_SPATIAL_PRESETS,
  AUDIO_VUE_RENDERER_ENTRY,
  AUDIO_WEB_RENDERER_ENTRY,
  audioAirAbsorptionDb,
  audioDistanceGain,
  AudioRenderToLogicEvents,
  audioRoomGain,
  cartesianToPolar,
  cloneAudioListenerProjection,
  cloneAudioProjection,
  cloneAudioSpatialProjection,
  createDefaultAudioListener,
  createInitialAudioProjection,
  dbToGain,
  DEFAULT_VOICE_INTERRUPT_FADE_OUT_MS,
  emitAudioRenderToLogic,
  normalizeAudioListenerProjection,
  normalizeAudioRoom,
  normalizeAudioSpatialProjection,
  onAudioRenderToLogic,
  polarToCartesian,
  renderAudioRoomImpulse,
  resolveAudioListener,
  resolveAudioRoom,
  resolveAudioSpatial,
  stagePointToPolar,
} from './contracts'
export { AUDIO_SETTINGS_SCOPE }

export type {
  AudioAutomationCurve,
  AudioAutomationOptions,
  AudioAutomationProjection,
  AudioBusId,
  AudioChapterDirectiveOptions,
  AudioCurrentLineVoiceProjection,
  AudioEffectOptions,
  AudioEqBand,
  AudioEqOptions,
  AudioGainOptions,
  AudioListenerOptions,
  AudioLiveEffect,
  AudioLiveEffectName,
  AudioLiveEffectState,
  AudioLiveStep,
  AudioPauseOptions,
  AudioPlayAmbientOptions,
  AudioPlayBgmOptions,
  AudioPlaySfxOptions,
  AudioPlayVoiceOptions,
  AudioResumeOptions,
  AudioRoomName,
  AudioRoomPresetId,
  AudioRoomProjection,
  AudioSeekOptions,
  AudioSpatialCharacterAnchor,
  AudioSpatialCone,
  AudioSpatialCoordinateMode,
  AudioSpatialDistanceModel,
  AudioSpatialListenerProjection,
  AudioSpatialOptions,
  AudioSpatialOutputProfile,
  AudioSpatialPanningModel,
  AudioSpatialPresetId,
  AudioSpatialProjection,
  AudioSpatialResolveContext,
  AudioStopOptions,
  AudioTrackEffectOptions,
  AudioTrackEventPayload,
  AudioTrackProjection,
  AudioTrackState,
  AudioVec3,
  AudioViewProjection,
  ResolvedAudioRoomState,
  ResolvedAudioSpatialListener,
  ResolvedAudioSpatialState,
} from './contracts'

export { audioDecoratorMappings, decorators } from './decorators'
export type { AudioEffectDefinitions } from './effects'

export interface AudioPluginOptions {
  defaultProjection?: Partial<AudioViewProjection>
  /**
   * Placement for tracks of a kind that name none themselves, such as
   * `{ voice: AUDIO_SPATIAL_PRESETS['follow-speaker'] }`. One line opts out with
   * `spatial: { enabled: false }`.
   */
  defaultSpatial?: Partial<Record<AudioChannel, AudioSpatialProjection>>
  /**
   * Rooms of this game by name, for `setRoom` and `@SetAudioRoom`. A room with the
   * name of a preset replaces that preset.
   */
  rooms?: Readonly<Record<string, AudioRoomProjection>>
  /**
   * Live effects of this game by name, for `effect`, `setEffect` and `@SetAudioEffect`.
   * An effect with the name of a preset replaces that preset.
   */
  effects?: AudioEffectDefinitions
  /** Maximum active SFX tracks kept in projection concurrently (defaults to 16). */
  maxConcurrentSfx?: number
  /** Maximum concurrent SFX instances sharing the same `assetKey` (defaults to 4). */
  maxConcurrentSfxPerAsset?: number
  /**
   * Smooth fade-out duration in milliseconds when an interruptible voice line is
   * skipped, advanced past, interrupted by fast-forward/skip, or replaced (defaults to 100).
   */
  voiceInterruptFadeOutMs?: number
}

interface AudioDeveloperSettings {
  defaultMasterGainDb: number
  defaultBgmGainDb: number
  defaultVoiceGainDb: number
  defaultSfxGainDb: number
  defaultAmbientGainDb: number
  defaultSpatialOutputProfile: AudioSpatialOutputProfile
}

interface AudioPlayerSettings {
  masterGainDb: number
  bgmGainDb: number
  voiceGainDb: number
  sfxGainDb: number
  ambientGainDb: number
  spatialOutputProfile: AudioSpatialOutputProfile
}

export class AudioPlugin extends BaseEnginePlugin {
  readonly name = '@quajs/plugin-audio'
  readonly id = AUDIO_PLUGIN_ID
  readonly version = '0.1.0'
  readonly description = 'Audio playback, gain, EQ, automation, SFX, ambient, and chapter-aware voice playback'
  private disposers: Array<() => void> = []
  private projectionBeforeJump?: AudioViewProjection

  constructor(options: AudioPluginOptions = {}) {
    super({ ...options })
    // The engine only logs a failed setup. A wrong definition must stop the game at startup.
    normalizeAudioLiveEffects(options.effects)
  }

  getProjection(): AudioViewProjection {
    return getAudioProjection(this.getEngine())
  }

  configureChapter(chapterId: string, options?: AudioChapterDirectiveOptions): Promise<void> {
    return configureAudioChapterWithEngine(this.getEngine(), chapterId, options)
  }

  /** A null choice is an unvoiced line, with no replay target. */
  playVoice(assetKey: string | null, options?: AudioPlayVoiceOptions): Promise<void> {
    return playVoiceWithEngine(this.getEngine(), assetKey, options)
  }

  playBGM(assetKey: string, options?: AudioPlayBgmOptions): Promise<void> {
    return playBGMWithEngine(this.getEngine(), assetKey, options)
  }

  playSFX(assetKey: string, options?: AudioPlaySfxOptions): Promise<void> {
    return playSFXWithEngine(this.getEngine(), assetKey, options)
  }

  playAmbient(assetKey: string, options?: AudioPlayAmbientOptions): Promise<void> {
    return playAmbientWithEngine(this.getEngine(), assetKey, options)
  }

  setGain(
    target: AudioBusId | string,
    gainDbOrCurve: number | AudioAutomationCurve,
    options?: AudioGainOptions,
  ): Promise<void> {
    return setAudioGainWithEngine(this.getEngine(), target, gainDbOrCurve, options)
  }

  setPlaybackRate(target: AudioBusId | string, rate: number): Promise<void> {
    return setAudioPlaybackRateWithEngine(this.getEngine(), target, rate)
  }

  setEq(target: AudioBusId | string, bands: readonly AudioEqBand[], options?: AudioEqOptions): Promise<void> {
    return setAudioEqWithEngine(this.getEngine(), target, bands, options)
  }

  setSpatial(
    target: AudioBusId | string,
    spatial: AudioSpatialProjection | undefined,
    options?: AudioSpatialOptions,
  ): Promise<void> {
    return setAudioSpatialWithEngine(this.getEngine(), target, spatial, options)
  }

  setListener(
    listener: AudioSpatialListenerProjection | undefined,
    options?: AudioListenerOptions,
  ): Promise<void> {
    return setAudioListenerWithEngine(this.getEngine(), listener, options)
  }

  /** Set the acoustics of the current place, or leave it with `undefined`. */
  setRoom(room: AudioRoomProjection | AudioRoomName | undefined): Promise<void> {
    return setAudioRoomWithEngine(this.getEngine(), room)
  }

  /**
   * Run a live effect on the tracks of a target, or move its parameters. Parameters that
   * are left out keep their value.
   */
  setEffect(
    target: AudioBusId | string,
    name: AudioLiveEffectName,
    params?: Readonly<Record<string, number>>,
    options?: AudioEffectOptions,
  ): Promise<void> {
    return setAudioEffectWithEngine(this.getEngine(), target, name, params, options)
  }

  /** Remove a live effect, or all of them, from the tracks of a target. */
  clearEffect(target: AudioBusId | string, name?: AudioLiveEffectName): Promise<void> {
    return clearAudioEffectWithEngine(this.getEngine(), target, name)
  }

  setAutomation(
    target: AudioBusId | string,
    propertyPath: string,
    curve: AudioAutomationCurve,
    options?: AudioAutomationOptions,
  ): Promise<void> {
    return setAudioAutomationWithEngine(this.getEngine(), target, propertyPath, curve, options)
  }

  stop(target: AudioBusId | string = 'voice', options?: AudioStopOptions): Promise<void> {
    return stopAudioWithEngine(this.getEngine(), target, options)
  }

  pause(target: AudioBusId | string = 'voice', options?: AudioPauseOptions): Promise<void> {
    return pauseAudioWithEngine(this.getEngine(), target, options)
  }

  resume(target: AudioBusId | string = 'voice', options?: AudioResumeOptions): Promise<void> {
    return resumeAudioWithEngine(this.getEngine(), target, options)
  }

  seek(target: AudioBusId | string, positionMs: number, options?: AudioSeekOptions): Promise<void> {
    return seekAudioWithEngine(this.getEngine(), target, positionMs, options)
  }

  stopVoice(options?: AudioStopOptions): Promise<void> {
    return stopVoiceWithEngine(this.getEngine(), 'voice', options)
  }

  stopBGM(options?: AudioStopOptions): Promise<void> {
    return stopBGMWithEngine(this.getEngine(), 'bgm', options)
  }

  stopSFX(options?: AudioStopOptions): Promise<void> {
    return stopSFXWithEngine(this.getEngine(), 'sfx', options)
  }

  stopAmbient(options?: AudioStopOptions): Promise<void> {
    return stopAmbientWithEngine(this.getEngine(), 'ambient', options)
  }

  stopRuntimePackage(packageId: string, options?: AudioStopOptions): Promise<void> {
    return stopRuntimePackageAudioWithEngine(this.getEngine(), packageId, options)
  }

  clearRuntimePackage(packageId: string): Promise<void> {
    return clearRuntimePackageAudioWithEngine(this.getEngine(), packageId)
  }

  protected async setup(ctx: EngineContext): Promise<void> {
    const engine = ctx.engine
    const pipeline = ctx.pipeline
    const options = this.getOptions()
    audioOptions.set(engine.getStore(), options)
    audioEffects.set(engine.getStore(), new AudioEffectRegistry(options.effects))
    this.disposers.push(() => {
      cancelPendingTracks(engine, () => true)
      suppressedLineVoices.delete(engine.getStore())
      audioOptions.delete(engine.getStore())
      audioEffects.delete(engine.getStore())
      audioUnlockedStores.delete(engine.getStore())
    })
    ensureAudioProjection(engine, options)
    this.disposers.push(
      onRenderToLogic(pipeline, RenderToLogicEvents.USER_ADVANCE, async () => {
        await fadeOutInterruptibleVoices(engine, { clearCurrentLine: true })
      }),
    )
    this.disposers.push(
      onLogicToRender(pipeline, LogicToRenderEvents.DIALOGUE_HIDE, async () => {
        await fadeOutInterruptibleVoices(engine, { clearCurrentLine: true })
      }),
    )
    this.disposers.push(
      onLogicToRender(pipeline, LogicToRenderEvents.DIALOGUE_CHOICE, async (payload) => {
        if (payload.choices.length > 0) {
          suppressedLineVoices.delete(engine.getStore())
          await clearCurrentLineVoiceMetadata(engine)
        }
      }),
    )
    this.disposers.push(
      onLogicToRender(pipeline, LogicToRenderEvents.VIEW_UPDATE, async () => {
        await reconcileVoiceWithFlowControl(engine)
      }),
    )
    this.disposers.push(
      onAudioRenderToLogic(pipeline, AudioEvents.ENDED, (payload) => {
        return handleTrackEnded(engine, payload)
      }),
    )
    this.disposers.push(
      onAudioRenderToLogic(pipeline, AudioEvents.INTERRUPTED, (payload) => {
        return handleTrackInterrupted(engine, payload)
      }),
    )
    this.disposers.push(
      onAudioRenderToLogic(pipeline, AudioEvents.UNLOCKED, async () => {
        await markAudioUnlocked(engine)
      }),
    )
    this.disposers.push(
      onAudioRenderToLogic(pipeline, AudioEvents.ERROR, async (payload) => {
        await handleTrackError(engine, payload)
      }),
    )
    const settingsDisposer = await registerAudioSettingsScope(ctx, options)
    if (settingsDisposer) {
      this.disposers.push(settingsDisposer)
    }
  }

  override async destroy(): Promise<void> {
    while (this.disposers.length > 0) {
      this.disposers.pop()?.()
    }
    this.projectionBeforeJump = undefined
    await super.destroy?.()
  }

  override async onBeforeJump(ctx: EngineContext): Promise<void> {
    if (ctx.jump?.options.audio !== 'keep') {
      cancelPendingTracks(ctx.engine, () => true)
      suppressedLineVoices.delete(ctx.engine.getStore())
    }
    this.projectionBeforeJump = ctx.jump?.options.audio === 'keep'
      ? cloneAudioProjection(getAudioProjection(ctx.engine))
      : undefined
  }

  override async onAfterJump(ctx: EngineContext): Promise<void> {
    if (ctx.jump?.options.audio === 'keep' && this.projectionBeforeJump) {
      await setAudioProjection(ctx.engine, {
        ...this.projectionBeforeJump,
        unlocked: this.projectionBeforeJump.unlocked || audioUnlockedStores.has(ctx.engine.getStore()),
        revision: this.projectionBeforeJump.revision + 1,
      })
    }
    else if (ctx.jump?.options.audio === 'stop') {
      await stopAudioWithEngine(ctx.engine, 'master')
      await preserveRuntimeAudioUnlockedState(ctx.engine)
    }
    else {
      await preserveRuntimeAudioUnlockedState(ctx.engine)
    }
    this.projectionBeforeJump = undefined
  }

  override async onBeforeRollback(ctx: EngineContext): Promise<void> {
    cancelPendingTracks(ctx.engine, () => true)
    suppressedLineVoices.delete(ctx.engine.getStore())
    this.projectionBeforeJump = undefined
  }

  override async onAfterRollback(ctx: EngineContext): Promise<void> {
    this.projectionBeforeJump = undefined
    await preserveRuntimeAudioUnlockedState(ctx.engine)
  }

  override async onAfterLoad(): Promise<void> {
    const engine = this.getEngine()
    cancelPendingTracks(engine, () => true)
    suppressedLineVoices.delete(engine.getStore())
    await preserveRuntimeAudioUnlockedState(engine)
  }

  override async onRuntimePackageDeactivate(ctx: EngineContext): Promise<void> {
    await this.onRuntimePackageUnload(ctx)
  }

  override async onRuntimePackageUnload(ctx: EngineContext): Promise<void> {
    const packageId = ctx.runtimePackage?.package.id
    if (packageId) {
      audioEffects.get(ctx.engine.getStore())?.removePackage(packageId)
      await clearRuntimePackageAudioWithEngine(ctx.engine, packageId)
    }
  }

  registerAPIs() {
    return {
      pluginName: this.name,
      apis: [
        { name: 'getProjection', fn: this.getProjection.bind(this), module: this.name },
        { name: 'configureChapter', fn: this.configureChapter.bind(this), module: this.name },
        { name: 'playVoice', fn: this.playVoice.bind(this), module: this.name },
        { name: 'playBGM', fn: this.playBGM.bind(this), module: this.name },
        { name: 'playSFX', fn: this.playSFX.bind(this), module: this.name },
        { name: 'playAmbient', fn: this.playAmbient.bind(this), module: this.name },
        { name: 'setGain', fn: this.setGain.bind(this), module: this.name },
        { name: 'setPlaybackRate', fn: this.setPlaybackRate.bind(this), module: this.name },
        { name: 'setEq', fn: this.setEq.bind(this), module: this.name },
        { name: 'setSpatial', fn: this.setSpatial.bind(this), module: this.name },
        { name: 'setListener', fn: this.setListener.bind(this), module: this.name },
        { name: 'setRoom', fn: this.setRoom.bind(this), module: this.name },
        { name: 'setEffect', fn: this.setEffect.bind(this), module: this.name },
        { name: 'clearEffect', fn: this.clearEffect.bind(this), module: this.name },
        { name: 'setAutomation', fn: this.setAutomation.bind(this), module: this.name },
        { name: 'stop', fn: this.stop.bind(this), module: this.name },
        { name: 'pause', fn: this.pause.bind(this), module: this.name },
        { name: 'resume', fn: this.resume.bind(this), module: this.name },
        { name: 'seek', fn: this.seek.bind(this), module: this.name },
        { name: 'stopVoice', fn: this.stopVoice.bind(this), module: this.name },
        { name: 'stopBGM', fn: this.stopBGM.bind(this), module: this.name },
        { name: 'stopSFX', fn: this.stopSFX.bind(this), module: this.name },
        { name: 'stopAmbient', fn: this.stopAmbient.bind(this), module: this.name },
        { name: 'stopRuntimePackage', fn: this.stopRuntimePackage.bind(this), module: this.name },
        { name: 'clearRuntimePackage', fn: this.clearRuntimePackage.bind(this), module: this.name },
      ],
      decorators: audioDecoratorMappings,
    }
  }

  private getOptions(): AudioPluginOptions {
    return this.options as AudioPluginOptions
  }
}

export function audioChapterDirective(): void {
  // Intentionally compile-time only. The script compiler consumes this decorator.
}

export function lineIdDirective(): void {
  // Intentionally compile-time only. The script compiler consumes this decorator.
}

export async function configureAudioChapterWithEngine(
  engine: QuaEngineInterface,
  chapterId: string,
  options: AudioChapterDirectiveOptions = {},
): Promise<void> {
  const chapter: AudioViewProjection['chapter'] = {
    chapterId,
    voiceMap: options.voiceMap ? { ...options.voiceMap } : undefined,
    bgm: options.bgm,
    defaults: cloneAudioDefaultsProjection(options.defaults),
    metadata: withCurrentRuntimeAudioMetadata(engine, options.metadata),
  }
  const enterChapter = (projection: AudioViewProjection): AudioViewProjection => ({
    ...cloneAudioProjection(projection),
    chapter,
    currentLineId: undefined,
    currentLineVoice: undefined,
    revision: projection.revision + 1,
  })
  suppressedLineVoices.delete(engine.getStore())

  if (options.bgm) {
    const bgm = options.bgm
    const bgmOptions = withCurrentRuntimeAudioPackage(engine, mergeBgmOptions(options.defaults?.bgm, {
      id: getAudioProjection(engine).bgm?.id || 'bgm',
      chapterId,
    }))
    await startTrack(engine, 'bgm', bgm, bgmOptions, (resolved, projection) => {
      const next = enterChapter(projection)
      next.bgmOutgoing = createOutgoingBgmTracks(next, resolved.crossfadeMs)
      next.bgm = ensureUniqueBgmTrackId(createBgmProjection(bgm, resolved, next), next.bgmOutgoing)
      return next
    })
    return
  }
  const next = enterChapter(getAudioProjection(engine))

  await setAudioProjection(engine, next)
}

export async function playVoiceWithEngine(
  engine: QuaEngineInterface,
  assetKey: string | null,
  options: AudioPlayVoiceOptions = {},
): Promise<void> {
  if (assetKey === null)
    return fadeOutInterruptibleVoices(engine, { clearCurrentLine: true })
  const effects = resolvePlayEffect(engine, options)
  const fromBacklogReplay = options.fromBacklogReplay === true
  const currentProjection = getAudioProjection(engine)
  const pluginOpts = audioOptions.get(engine.getStore())
  const mergedOptions = mergeVoiceOptions(currentProjection, withDefaultSpatial(engine, 'voice', options), pluginOpts)
  const taggedOptions = withCurrentRuntimeAudioPackage(engine, {
    ...mergedOptions,
    ...(fromBacklogReplay
      ? {
          id: options.id || nextAudioTrackId('voice'),
          metadata: {
            ...(mergedOptions.metadata || {}),
            backlogReplay: true,
          },
        }
      : {}),
  })

  if (!fromBacklogReplay && taggedOptions.interruptible !== false && isFlowControlSuppressingVoice(engine)) {
    cancelPendingTracks(engine, track => track.channel === 'voice' && track.options.interruptible !== false)
    suppressedLineVoices.set(engine.getStore(), {
      assetKey,
      options: taggedOptions,
    })
    const queue = getAudioStartQueue(engine)
    await queue.tails.get('voice')
    const latest = getAudioProjection(engine)
    await setAudioProjection(engine, createSuppressedVoiceProjection(assetKey, taggedOptions, latest))
    return
  }

  if (!fromBacklogReplay) {
    suppressedLineVoices.delete(engine.getStore())
  }

  await startTrack(engine, 'voice', assetKey, taggedOptions, (resolved, projection) => {
    if (!fromBacklogReplay && resolved.interruptible !== false && isFlowControlSuppressingVoice(engine)) {
      suppressedLineVoices.set(engine.getStore(), {
        assetKey,
        options: resolved,
      })
      return createSuppressedVoiceProjection(assetKey, resolved, projection)
    }
    const nextTrack = { ...createVoiceProjection(assetKey, resolved, projection), effects }
    return {
      ...projection,
      revision: projection.revision + 1,
      chapter: mergeChapterProjection(projection.chapter, options.chapterId),
      currentLineId: fromBacklogReplay ? projection.currentLineId : (options.lineId || projection.currentLineId),
      currentLineVoice: fromBacklogReplay
        ? projection.currentLineVoice
        : createCurrentLineVoiceProjection(assetKey, resolved, projection),
      voices: updateVoiceTrackList(projection.voices, nextTrack),
    }
  })
}

export async function playBGMWithEngine(
  engine: QuaEngineInterface,
  assetKey: string,
  options: AudioPlayBgmOptions = {},
): Promise<void> {
  const current = getAudioProjection(engine)
  const effects = resolvePlayEffect(engine, options)
  const bgmOptions = withCurrentRuntimeAudioPackage(engine, mergeBgmOptions(current.chapter?.defaults?.bgm, withDefaultSpatial(engine, 'bgm', options), current))
  await startTrack(engine, 'bgm', assetKey, bgmOptions, (resolved, projection) => {
    const outgoing = createOutgoingBgmTracks(projection, resolved.crossfadeMs)
    return {
      ...projection,
      revision: projection.revision + 1,
      chapter: mergeChapterProjection(projection.chapter, options.chapterId),
      bgm: ensureUniqueBgmTrackId({ ...createBgmProjection(assetKey, resolved, projection), effects }, outgoing),
      bgmOutgoing: outgoing,
    }
  })
}

export async function playSFXWithEngine(
  engine: QuaEngineInterface,
  assetKey: string,
  options: AudioPlaySfxOptions = {},
): Promise<void> {
  const effects = resolvePlayEffect(engine, options)
  const sfxOptions = withCurrentRuntimeAudioPackage(engine, mergeSfxOptions(getAudioProjection(engine), withDefaultSpatial(engine, 'sfx', options)))
  await startTrack(engine, 'sfx', assetKey, sfxOptions, (resolved, projection) => ({
    ...projection,
    revision: projection.revision + 1,
    chapter: mergeChapterProjection(projection.chapter, options.chapterId),
    sfx: capSfxTrackList(
      updateTrackList(projection.sfx, { ...createSfxProjection(assetKey, resolved, projection), effects }),
      assetKey,
      audioOptions.get(engine.getStore()),
    ),
  }))
}

export async function playAmbientWithEngine(
  engine: QuaEngineInterface,
  assetKey: string,
  options: AudioPlayAmbientOptions = {},
): Promise<void> {
  const effects = resolvePlayEffect(engine, options)
  const ambientOptions = withCurrentRuntimeAudioPackage(engine, mergeAmbientOptions(getAudioProjection(engine), withDefaultSpatial(engine, 'ambient', options)))
  await startTrack(engine, 'ambient', assetKey, ambientOptions, (resolved, projection) => ({
    ...projection,
    revision: projection.revision + 1,
    chapter: mergeChapterProjection(projection.chapter, options.chapterId),
    ambients: updateTrackList(projection.ambients, { ...createAmbientProjection(assetKey, resolved, projection), effects }),
  }))
}

type AudioChannel = AudioTrackProjection['kind']

interface PendingAudioTrack {
  channel: AudioChannel
  options: Pick<AudioTrackProjection, 'contentPackageId' | 'interruptible' | 'lineId' | 'metadata'> & { id?: string }
  cancelled: boolean
}

interface AudioStartQueue {
  pending: Set<PendingAudioTrack>
  /** Settles when the latest request of the channel has started or was dropped. */
  tails: Map<AudioChannel, Promise<unknown>>
}

const audioStartQueues = new WeakMap<object, AudioStartQueue>()

function getAudioStartQueue(engine: QuaEngineInterface): AudioStartQueue {
  const key = engine.getStore()
  let queue = audioStartQueues.get(key)
  if (!queue) {
    queue = { pending: new Set(), tails: new Map() }
    audioStartQueues.set(key, queue)
  }
  return queue
}

/**
 * Start a track once its duration is known. Other calls may change the audio state meanwhile, so
 * `start` receives the state at that moment. Tracks of one channel start in the order they were
 * requested, and a request is dropped when its track is stopped first.
 */
async function startTrack<TOptions extends PendingAudioTrack['options'] & { durationMs?: number }>(
  engine: QuaEngineInterface,
  channel: AudioChannel,
  assetKey: string,
  options: TOptions,
  start: (options: TOptions, projection: AudioViewProjection) => AudioViewProjection,
): Promise<void> {
  const queue = getAudioStartQueue(engine)
  const track: PendingAudioTrack = { channel, options, cancelled: false }
  const previous = queue.tails.get(channel)
  queue.pending.add(track)
  const started = (async () => {
    try {
      const resolved = await withResolvedAudioDuration(engine, assetKey, options)
      await previous
      // The view update is awaited outside the queue, because a listener may start another track.
      return track.cancelled
        ? undefined
        : { viewUpdate: setAudioProjection(engine, start(resolved, getAudioProjection(engine))) }
    }
    finally {
      queue.pending.delete(track)
    }
  })()
  queue.tails.set(channel, started.catch(() => {}))
  await (await started)?.viewUpdate
}

function cancelPendingTracks(engine: QuaEngineInterface, matches: (track: PendingAudioTrack) => boolean): void {
  for (const track of getAudioStartQueue(engine).pending) {
    if (matches(track))
      track.cancelled = true
  }
}

export async function setAudioGainWithEngine(
  engine: QuaEngineInterface,
  target: AudioBusId | string,
  gainDbOrCurve: number | AudioAutomationCurve,
  options: AudioGainOptions = {},
): Promise<void> {
  const projection = getAudioProjection(engine)
  const next = cloneAudioProjection(projection)
  applyGain(next, target, gainDbOrCurve, options)
  next.revision += 1
  await setAudioProjection(engine, next)
}

/** Change projected rate without replacing track identity or its start/seek intent. */
export async function setAudioPlaybackRateWithEngine(engine: QuaEngineInterface, target: AudioBusId | string, rate: number): Promise<void> {
  const playbackRate = validatePlaybackRate(rate)
  const next = cloneAudioProjection(getAudioProjection(engine))
  mutateTracks(next, target, track => ({ ...track, playbackRate }))
  next.revision += 1
  await setAudioProjection(engine, next)
}

function validatePlaybackRate(rate = 1): number {
  if (!Number.isFinite(rate) || rate < 0.25 || rate > 4)
    throw new RangeError('Audio playbackRate must be finite and between 0.25 and 4.')
  return rate
}

export async function setAudioEqWithEngine(
  engine: QuaEngineInterface,
  target: AudioBusId | string,
  bands: readonly AudioEqBand[],
  options: AudioEqOptions = {},
): Promise<void> {
  const projection = getAudioProjection(engine)
  const next = cloneAudioProjection(projection)
  applyEq(next, target, bands, options)
  next.revision += 1
  await setAudioProjection(engine, next)
}

export async function setAudioSpatialWithEngine(
  engine: QuaEngineInterface,
  target: AudioBusId | string,
  spatial: AudioSpatialProjection | undefined,
  options: AudioSpatialOptions = {},
): Promise<void> {
  const normalized = spatial ? normalizeAudioSpatialProjection(spatial) : undefined
  const projection = getAudioProjection(engine)
  const next = cloneAudioProjection(projection)
  mutateTracks(next, target, track => ({
    ...track,
    spatial: normalized ? cloneAudioSpatialProjection(normalized) : undefined,
    automation: options.automation !== undefined ? options.automation : track.automation,
  }))
  next.revision += 1
  await setAudioProjection(engine, next)
}

export async function setAudioListenerWithEngine(
  engine: QuaEngineInterface,
  listener: AudioSpatialListenerProjection | undefined,
  _options: AudioListenerOptions = {},
): Promise<void> {
  const normalized = listener ? normalizeAudioListenerProjection(listener) : undefined
  const projection = getAudioProjection(engine)
  const next = cloneAudioProjection(projection)
  next.listener = normalized ? cloneAudioListenerProjection(normalized) : undefined
  next.revision += 1
  await setAudioProjection(engine, next)
}

export async function setAudioRoomWithEngine(
  engine: QuaEngineInterface,
  room: AudioRoomProjection | AudioRoomName | undefined,
): Promise<void> {
  const normalized = room === undefined
    ? undefined
    : normalizeAudioRoom(room, audioOptions.get(engine.getStore())?.rooms)
  const next = cloneAudioProjection(getAudioProjection(engine))
  next.room = normalized
  next.revision += 1
  await setAudioProjection(engine, next)
}

export async function setAudioEffectWithEngine(
  engine: QuaEngineInterface,
  target: AudioBusId | string,
  name: AudioLiveEffectName,
  params?: Readonly<Record<string, number>>,
  options: AudioEffectOptions = {},
): Promise<void> {
  const registry = getAudioEffects(engine)
  const packageId = currentRuntimePackageId(engine)
  // A wrong name or parameter is reported even when no track is there to show it.
  registry.resolve(name, params, { packageId, durationMs: options.durationMs })
  const next = cloneAudioProjection(getAudioProjection(engine))
  mutateTracks(next, target, track => setTrackEffect(track, registry.resolve(name, params, {
    packageId,
    durationMs: options.durationMs,
    previous: track.effects?.find(effect => effect.name === name),
  }), Object.keys(params ?? {})))
  next.revision += 1
  await setAudioProjection(engine, next)
}

export async function clearAudioEffectWithEngine(
  engine: QuaEngineInterface,
  target: AudioBusId | string,
  name?: AudioLiveEffectName,
): Promise<void> {
  const next = cloneAudioProjection(getAudioProjection(engine))
  mutateTracks(next, target, track => clearTrackEffect(track, name))
  next.revision += 1
  await setAudioProjection(engine, next)
}

/** Add the live effects of the runtime package that is being activated. They leave with it. */
export function defineAudioEffectsWithEngine(engine: QuaEngineInterface, packageId: string, effects: AudioEffectDefinitions): void {
  getAudioEffects(engine).define(packageId, effects)
}

function getAudioEffects(engine: QuaEngineInterface): AudioEffectRegistry {
  const store = engine.getStore()
  const registry = audioEffects.get(store) ?? new AudioEffectRegistry()
  audioEffects.set(store, registry)
  return registry
}

function resolvePlayEffect(engine: QuaEngineInterface, { effect }: Pick<AudioPlayVoiceOptions, 'effect'>): AudioLiveEffectState[] | undefined {
  if (effect === undefined)
    return undefined
  const { name, params } = typeof effect === 'string' ? { name: effect, params: undefined } : effect
  return [getAudioEffects(engine).resolve(name, params, { packageId: currentRuntimePackageId(engine) })]
}

export async function setAudioAutomationWithEngine(
  engine: QuaEngineInterface,
  target: AudioBusId | string,
  propertyPath: string,
  curve: AudioAutomationCurve,
  options: AudioAutomationOptions = {},
): Promise<void> {
  const projection = getAudioProjection(engine)
  const next = cloneAudioProjection(projection)
  applyAutomation(next, target, propertyPath, curve, options)
  next.revision += 1
  await setAudioProjection(engine, next)
}

export async function stopAudioWithEngine(
  engine: QuaEngineInterface,
  target: AudioBusId | string = 'voice',
  options: AudioStopOptions = {},
): Promise<void> {
  cancelPendingTracks(engine, track => target === 'master'
    || track.channel === target
    || track.options.id === target
    || track.options.lineId === target)
  if (target === 'master' || target === 'voice') {
    suppressedLineVoices.delete(engine.getStore())
  }
  const projection = getAudioProjection(engine)
  const next = cloneAudioProjection(projection)
  const defaultVoiceFade = resolveVoiceInterruptFadeOutMs(audioOptions.get(engine.getStore()))
  mutateTracks(next, target, track => ({
    ...track,
    state: 'stopping',
    fadeOutMs: options.fadeOutMs ?? track.fadeOutMs ?? (track.kind === 'voice' && track.interruptible !== false ? defaultVoiceFade : undefined),
  }))
  next.revision += 1
  await setAudioProjection(engine, next)
}

export async function pauseAudioWithEngine(
  engine: QuaEngineInterface,
  target: AudioBusId | string = 'voice',
  _options: AudioPauseOptions = {},
): Promise<void> {
  const projection = getAudioProjection(engine)
  const next = cloneAudioProjection(projection)
  // A track that is fading out finishes its fade, so resume does not bring it back.
  mutateTracks(next, target, track => track.state === 'playing' ? { ...track, state: 'paused' } : track)
  next.revision += 1
  await setAudioProjection(engine, next)
}

export async function resumeAudioWithEngine(
  engine: QuaEngineInterface,
  target: AudioBusId | string = 'voice',
  _options: AudioResumeOptions = {},
): Promise<void> {
  const projection = getAudioProjection(engine)
  const next = cloneAudioProjection(projection)
  mutateTracks(next, target, track => track.state === 'paused' ? { ...track, state: 'playing' } : track)
  next.revision += 1
  await setAudioProjection(engine, next)
}

export async function seekAudioWithEngine(
  engine: QuaEngineInterface,
  target: AudioBusId | string = 'voice',
  positionMs = 0,
  _options: AudioSeekOptions = {},
): Promise<void> {
  const projection = getAudioProjection(engine)
  const next = cloneAudioProjection(projection)
  mutateTracks(next, target, track => track.state === 'stopping' || track.state === 'stopped'
    ? track
    : { ...track, seekMs: positionMs, playAt: Date.now(), state: 'playing' })
  next.revision += 1
  await setAudioProjection(engine, next)
}

export async function stopVoiceWithEngine(
  engine: QuaEngineInterface,
  target: AudioBusId | string = 'voice',
  options: AudioStopOptions = {},
): Promise<void> {
  await stopAudioWithEngine(engine, target, options)
}

export async function stopBGMWithEngine(
  engine: QuaEngineInterface,
  target: AudioBusId | string = 'bgm',
  options: AudioStopOptions = {},
): Promise<void> {
  await stopAudioWithEngine(engine, target, options)
}

export async function stopSFXWithEngine(
  engine: QuaEngineInterface,
  target: AudioBusId | string = 'sfx',
  options: AudioStopOptions = {},
): Promise<void> {
  await stopAudioWithEngine(engine, target, options)
}

export async function stopAmbientWithEngine(
  engine: QuaEngineInterface,
  target: AudioBusId | string = 'ambient',
  options: AudioStopOptions = {},
): Promise<void> {
  await stopAudioWithEngine(engine, target, options)
}

export async function stopRuntimePackageAudioWithEngine(
  engine: QuaEngineInterface,
  packageId: string,
  options: AudioStopOptions = {},
): Promise<void> {
  cancelPendingTracks(engine, track => trackRequiresPackage(track.options, packageId))
  const projection = getAudioProjection(engine)
  const next = cloneAudioProjection(projection)
  let changed = false
  const stopTrack = (track: AudioTrackProjection): AudioTrackProjection => {
    if (!trackRequiresPackage(track, packageId)) {
      return track
    }
    changed = true
    return {
      ...track,
      state: 'stopping',
      fadeOutMs: options.fadeOutMs ?? track.fadeOutMs,
    }
  }

  next.voices = next.voices.map(stopTrack)
  next.sfx = next.sfx.map(stopTrack)
  next.ambients = next.ambients.map(stopTrack)
  next.bgmOutgoing = (next.bgmOutgoing || []).map(stopTrack)
  if (next.bgm) {
    next.bgm = stopTrack(next.bgm)
  }
  if (metadataRequiresPackage(next.chapter?.metadata, packageId)) {
    next.chapter = undefined
    next.currentLineId = undefined
    next.currentLineVoice = undefined
    changed = true
  }
  if (next.currentLineVoice && currentLineVoiceRequiresPackage(next.currentLineVoice, packageId)) {
    next.currentLineVoice = undefined
    changed = true
  }
  const suppressed = suppressedLineVoices.get(engine.getStore())
  if (suppressed && trackRequiresPackage(suppressed.options, packageId)) {
    suppressedLineVoices.delete(engine.getStore())
  }
  if (!changed) {
    return
  }
  next.revision += 1
  await setAudioProjection(engine, next)
}

export async function clearRuntimePackageAudioWithEngine(
  engine: QuaEngineInterface,
  packageId: string,
): Promise<void> {
  cancelPendingTracks(engine, track => trackRequiresPackage(track.options, packageId))
  const projection = getAudioProjection(engine)
  const next = cloneAudioProjection(projection)
  let changed = false
  next.voices = next.voices.filter(track => !trackRequiresPackage(track, packageId))
  next.sfx = next.sfx.filter(track => !trackRequiresPackage(track, packageId))
  next.ambients = next.ambients.filter(track => !trackRequiresPackage(track, packageId))
  next.bgmOutgoing = (next.bgmOutgoing || []).filter(track => !trackRequiresPackage(track, packageId))
  changed ||= next.voices.length !== projection.voices.length
    || next.sfx.length !== projection.sfx.length
    || next.ambients.length !== projection.ambients.length
    || next.bgmOutgoing.length !== (projection.bgmOutgoing || []).length
  if (next.bgm && trackRequiresPackage(next.bgm, packageId)) {
    next.bgm = undefined
    changed = true
  }
  if (metadataRequiresPackage(next.chapter?.metadata, packageId)) {
    next.chapter = undefined
    next.currentLineId = undefined
    next.currentLineVoice = undefined
    changed = true
  }
  if (next.currentLineVoice && currentLineVoiceRequiresPackage(next.currentLineVoice, packageId)) {
    next.currentLineVoice = undefined
    changed = true
  }
  const suppressed = suppressedLineVoices.get(engine.getStore())
  if (suppressed && trackRequiresPackage(suppressed.options, packageId)) {
    suppressedLineVoices.delete(engine.getStore())
  }
  if (!changed) {
    return
  }
  next.revision += 1
  await setAudioProjection(engine, next)
}

export function getAudioProjection(engine: QuaEngineInterface): AudioViewProjection {
  return engine.getPluginProjection<AudioViewProjection>(AUDIO_PLUGIN_ID) || createInitialAudioProjection()
}

function ensureAudioProjection(engine: QuaEngineInterface, options: AudioPluginOptions): AudioViewProjection {
  const existing = engine.getPluginProjection<AudioViewProjection>(AUDIO_PLUGIN_ID)
  if (existing) {
    return existing
  }
  const projection = withAudioRequiredRuntimePackages(mergeAudioProjectionDefaults(createInitialAudioProjection(), options.defaultProjection))
  engine.getStore().commit('setPluginProjection', {
    pluginId: AUDIO_PLUGIN_ID,
    projection,
  })
  return projection
}

function setAudioProjection(engine: QuaEngineInterface, projection: AudioViewProjection): Promise<void> {
  return withoutCurrentRuntimePackage(engine).setPluginProjection(AUDIO_PLUGIN_ID, withAudioRequiredRuntimePackages(projection))
}

/**
 * Tracks name their own packages, while gains and the unlock state belong to the player. The engine
 * would otherwise tag all of it with the package whose story is playing, and delete it with that package.
 */
function withoutCurrentRuntimePackage(engine: QuaEngineInterface): QuaEngineInterface {
  return new Proxy(engine, {
    get(target, property, receiver) {
      if (property === 'getCurrentRuntimePackageId')
        return () => undefined
      const value = Reflect.get(target, property, receiver)
      return typeof value === 'function' ? value.bind(receiver) : value
    },
  })
}

function withAudioRequiredRuntimePackages(projection: AudioViewProjection): AudioViewProjection {
  return {
    ...projection,
    requiredRuntimePackages: collectActiveAudioRequiredRuntimePackages(projection),
  }
}

function collectActiveAudioRequiredRuntimePackages(projection: AudioViewProjection): string[] {
  return uniqueStrings([
    ...runtimePackagesFromMetadata(projection.chapter?.metadata),
    ...(projection.bgm ? requiredRuntimePackagesFromActiveTrack(projection.bgm) : []),
    ...(projection.bgmOutgoing || []).flatMap(requiredRuntimePackagesFromActiveTrack),
    ...projection.voices.flatMap(requiredRuntimePackagesFromActiveTrack),
    ...projection.sfx.flatMap(requiredRuntimePackagesFromActiveTrack),
    ...projection.ambients.flatMap(requiredRuntimePackagesFromActiveTrack),
  ])
}

function requiredRuntimePackagesFromActiveTrack(track: AudioTrackProjection): string[] {
  if (track.state === 'stopped') {
    return []
  }
  return uniqueStrings([
    ...(track.contentPackageId ? [track.contentPackageId] : []),
    ...runtimePackagesFromMetadata(track.metadata),
  ])
}

async function registerAudioSettingsScope(
  ctx: EngineContext,
  options: AudioPluginOptions,
): Promise<(() => void) | undefined> {
  try {
    const settings = await import('@quajs/plugin-settings')
    const defaultProjection = mergeAudioProjectionDefaults(createInitialAudioProjection(), options.defaultProjection)
    const developerValues = createAudioDeveloperSettings(defaultProjection)
    const unregister = settings.registerSettingsScope(ctx.engine, {
      scope: AUDIO_SETTINGS_SCOPE,
      version: 1,
      title: 'Audio',
      description: 'Audio bus defaults, spatial output profile, and player volume preferences.',
      developer: {
        schema: createAudioDeveloperSettingsSchema(),
        defaults: createAudioDeveloperSettings(createInitialAudioProjection()),
        values: developerValues,
      },
      player: {
        schema: createAudioPlayerSettingsSchema(),
        defaults: {
          masterGainDb: developerValues.defaultMasterGainDb,
          bgmGainDb: developerValues.defaultBgmGainDb,
          voiceGainDb: developerValues.defaultVoiceGainDb,
          sfxGainDb: developerValues.defaultSfxGainDb,
          ambientGainDb: developerValues.defaultAmbientGainDb,
          spatialOutputProfile: developerValues.defaultSpatialOutputProfile,
        } satisfies AudioPlayerSettings,
        expose: true,
        ui: {
          label: 'Audio',
          order: 10,
          groups: {
            volume: {
              label: 'Volume',
              order: 0,
            },
            spatial: {
              label: 'Spatial / HRTF',
              order: 1,
            },
          },
          controls: {
            masterGainDb: createAudioGainControl('Master', 0),
            bgmGainDb: createAudioGainControl('BGM', 1),
            voiceGainDb: createAudioGainControl('Voice', 2),
            sfxGainDb: createAudioGainControl('SFX', 3),
            ambientGainDb: createAudioGainControl('Ambient', 4),
            spatialOutputProfile: {
              control: 'select',
              label: 'Spatial Output',
              group: 'spatial',
              order: 0,
              options: [
                { value: 'headphones', label: 'Headphones (HRTF)' },
                { value: 'speakers', label: 'Speakers (Stereo)' },
                { value: 'off', label: 'Off' },
              ],
            },
          },
        },
      },
      apply: async ({ player }) => {
        await applyAudioPlayerSettings(ctx.engine, player)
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

function createAudioDeveloperSettingsSchema() {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      defaultMasterGainDb: createAudioGainSetting('Default Master Gain'),
      defaultBgmGainDb: createAudioGainSetting('Default BGM Gain'),
      defaultVoiceGainDb: createAudioGainSetting('Default Voice Gain'),
      defaultSfxGainDb: createAudioGainSetting('Default SFX Gain'),
      defaultAmbientGainDb: createAudioGainSetting('Default Ambient Gain'),
      defaultSpatialOutputProfile: createSpatialOutputProfileSetting('Default Spatial Output'),
    },
  } as const
}

function createAudioPlayerSettingsSchema() {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      masterGainDb: createAudioGainSetting('Master Gain'),
      bgmGainDb: createAudioGainSetting('BGM Gain'),
      voiceGainDb: createAudioGainSetting('Voice Gain'),
      sfxGainDb: createAudioGainSetting('SFX Gain'),
      ambientGainDb: createAudioGainSetting('Ambient Gain'),
      spatialOutputProfile: createSpatialOutputProfileSetting('Spatial Output'),
    },
  } as const
}

function createSpatialOutputProfileSetting(title: string) {
  return {
    type: 'string',
    title,
    enum: ['headphones', 'speakers', 'off'],
    default: DEFAULT_SPATIAL_OUTPUT_PROFILE,
  } as const
}

function createAudioGainSetting(title: string) {
  return {
    type: 'number',
    title,
    minimum: -80,
    maximum: 12,
    multipleOf: 1,
    default: DEFAULT_AUDIO_GAIN_DB,
  } as const
}

function createAudioGainControl(label: string, order: number) {
  return {
    control: 'slider',
    label,
    group: 'volume',
    order,
    min: -80,
    max: 12,
    step: 1,
  } as const
}

function createAudioDeveloperSettings(projection: AudioViewProjection): AudioDeveloperSettings {
  const { buses } = projection
  return {
    defaultMasterGainDb: normalizeGainDb(buses.master.gainDb, DEFAULT_AUDIO_GAIN_DB),
    defaultBgmGainDb: normalizeGainDb(buses.bgm.gainDb, DEFAULT_AUDIO_GAIN_DB),
    defaultVoiceGainDb: normalizeGainDb(buses.voice.gainDb, DEFAULT_AUDIO_GAIN_DB),
    defaultSfxGainDb: normalizeGainDb(buses.sfx.gainDb, DEFAULT_AUDIO_GAIN_DB),
    defaultAmbientGainDb: normalizeGainDb(buses.ambient.gainDb, DEFAULT_AUDIO_GAIN_DB),
    defaultSpatialOutputProfile: normalizeSpatialOutputProfile(projection.spatialOutputProfile),
  }
}

async function applyAudioPlayerSettings(
  engine: QuaEngineInterface,
  player: Readonly<AudioPlayerSettings>,
): Promise<void> {
  const projection = getAudioProjection(engine)
  const gains: Record<AudioBusId, number> = {
    master: normalizeGainDb(player.masterGainDb, DEFAULT_AUDIO_GAIN_DB),
    bgm: normalizeGainDb(player.bgmGainDb, DEFAULT_AUDIO_GAIN_DB),
    voice: normalizeGainDb(player.voiceGainDb, DEFAULT_AUDIO_GAIN_DB),
    sfx: normalizeGainDb(player.sfxGainDb, DEFAULT_AUDIO_GAIN_DB),
    ambient: normalizeGainDb(player.ambientGainDb, DEFAULT_AUDIO_GAIN_DB),
  }
  const spatialOutputProfile = normalizeSpatialOutputProfile(player.spatialOutputProfile)
  // Settings are applied again whenever any scope changes, including those of runtime packages.
  if (projection.spatialOutputProfile === spatialOutputProfile
    && AUDIO_BUS_IDS.every(bus => projection.buses[bus].gainDb === gains[bus])) {
    return
  }
  const next = cloneAudioProjection(projection)
  for (const bus of AUDIO_BUS_IDS)
    next.buses[bus].gainDb = gains[bus]
  next.spatialOutputProfile = spatialOutputProfile
  next.revision += 1
  await setAudioProjection(engine, next)
}

function normalizeSpatialOutputProfile(value: unknown): AudioSpatialOutputProfile {
  return value === 'speakers' || value === 'off' ? value : DEFAULT_SPATIAL_OUTPUT_PROFILE
}

function mergeAudioProjectionDefaults(
  base: AudioViewProjection,
  patch?: Partial<AudioViewProjection>,
): AudioViewProjection {
  if (!patch) {
    return base
  }
  return {
    ...base,
    ...patch,
    revision: patch.revision ?? base.revision,
    unlocked: patch.unlocked ?? base.unlocked,
    buses: {
      master: mergeAudioBusProjection(base.buses.master, patch.buses?.master),
      bgm: mergeAudioBusProjection(base.buses.bgm, patch.buses?.bgm),
      voice: mergeAudioBusProjection(base.buses.voice, patch.buses?.voice),
      sfx: mergeAudioBusProjection(base.buses.sfx, patch.buses?.sfx),
      ambient: mergeAudioBusProjection(base.buses.ambient, patch.buses?.ambient),
    },
    bgmOutgoing: patch.bgmOutgoing ? patch.bgmOutgoing.map(track => ({ ...track })) : base.bgmOutgoing,
    voices: patch.voices ? patch.voices.map(track => ({ ...track })) : base.voices,
    sfx: patch.sfx ? patch.sfx.map(track => ({ ...track })) : base.sfx,
    ambients: patch.ambients ? patch.ambients.map(track => ({ ...track })) : base.ambients,
  }
}

function mergeAudioBusProjection(base: AudioBusProjection, patch?: AudioBusProjection): AudioBusProjection {
  return patch ? cloneAudioBusProjection({ ...base, ...patch }) : cloneAudioBusProjection(base)
}

function normalizeGainDb(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(12, Math.max(-80, value))
    : fallback
}

function mergeChapterProjection(
  current: AudioViewProjection['chapter'] | undefined,
  chapterId?: string,
): AudioViewProjection['chapter'] | undefined {
  if (!current && !chapterId) {
    return current
  }
  return {
    ...(current || {}),
    chapterId: chapterId || current?.chapterId || '',
  }
}

function cloneAudioDefaultsProjection(
  defaults?: AudioDefaultsProjection,
): AudioDefaultsProjection | undefined {
  if (!defaults) {
    return undefined
  }
  return {
    master: defaults.master ? cloneAudioBusProjection(defaults.master) : undefined,
    bgm: defaults.bgm ? cloneAudioBusProjection(defaults.bgm) : undefined,
    voice: defaults.voice ? cloneAudioBusProjection(defaults.voice) : undefined,
    sfx: defaults.sfx ? cloneAudioBusProjection(defaults.sfx) : undefined,
    ambient: defaults.ambient ? cloneAudioBusProjection(defaults.ambient) : undefined,
  }
}

/** Chapter defaults come before the game's, and the call itself before both. */
function withDefaultSpatial<TOptions extends { spatial?: AudioSpatialProjection }>(
  engine: QuaEngineInterface,
  channel: AudioChannel,
  options: TOptions,
): TOptions {
  const spatial = options.spatial
    ?? getAudioProjection(engine).chapter?.defaults?.[channel]?.spatial
    ?? audioOptions.get(engine.getStore())?.defaultSpatial?.[channel]
  return spatial === options.spatial ? options : { ...options, spatial }
}

function mergeVoiceOptions(
  projection: AudioViewProjection,
  options: AudioPlayVoiceOptions = {},
  pluginOptions?: AudioPluginOptions,
): AudioPlayVoiceOptions {
  const defaults = projection.chapter?.defaults?.voice
  const interruptible = options.interruptible ?? defaults?.interruptible
  const defaultFadeOutMs = interruptible === false
    ? undefined
    : resolveVoiceInterruptFadeOutMs(pluginOptions)
  return {
    ...options,
    chapterId: options.chapterId || projection.chapter?.chapterId,
    loop: options.loop ?? defaults?.loop,
    interruptible,
    durationMs: options.durationMs ?? defaults?.durationMs,
    gainDb: options.gainDb ?? defaults?.gainDb,
    playbackRate: validatePlaybackRate(options.playbackRate ?? defaults?.playbackRate),
    fadeInMs: options.fadeInMs ?? defaults?.fadeInMs,
    fadeOutMs: options.fadeOutMs ?? defaults?.fadeOutMs ?? defaultFadeOutMs,
    crossfadeMs: options.crossfadeMs ?? defaults?.crossfadeMs,
    playAt: resolveAudioPlayAt(options.playAt, options.delayMs ?? defaults?.delayMs),
    delayMs: options.delayMs ?? defaults?.delayMs,
    seekMs: options.seekMs ?? defaults?.seekMs,
    eq: options.eq ?? defaults?.eq,
    spatial: normalizeOptionalSpatial(options.spatial ?? defaults?.spatial),
    automation: options.automation ?? defaults?.automation,
    metadata: options.metadata ?? defaults?.metadata,
  }
}

function mergeBgmOptions(
  defaults: Partial<AudioTrackProjection> | undefined,
  options: AudioPlayBgmOptions = {},
  projection?: AudioViewProjection,
): AudioPlayBgmOptions {
  return {
    ...options,
    chapterId: options.chapterId || projection?.chapter?.chapterId,
    loop: options.loop ?? defaults?.loop ?? true,
    durationMs: options.durationMs ?? defaults?.durationMs,
    gainDb: options.gainDb ?? defaults?.gainDb,
    playbackRate: validatePlaybackRate(options.playbackRate ?? defaults?.playbackRate),
    fadeInMs: options.fadeInMs ?? defaults?.fadeInMs ?? options.crossfadeMs ?? defaults?.crossfadeMs,
    fadeOutMs: options.fadeOutMs ?? defaults?.fadeOutMs,
    crossfadeMs: options.crossfadeMs ?? defaults?.crossfadeMs,
    playAt: resolveAudioPlayAt(options.playAt, options.delayMs ?? defaults?.delayMs),
    delayMs: options.delayMs ?? defaults?.delayMs,
    seekMs: options.seekMs ?? defaults?.seekMs,
    eq: options.eq ?? defaults?.eq,
    spatial: normalizeOptionalSpatial(options.spatial ?? defaults?.spatial),
    automation: options.automation ?? defaults?.automation,
    metadata: options.metadata ?? defaults?.metadata,
  }
}

function mergeSfxOptions(
  projection: AudioViewProjection,
  options: AudioPlaySfxOptions = {},
): AudioPlaySfxOptions {
  const defaults = projection.chapter?.defaults?.sfx
  return {
    ...options,
    chapterId: options.chapterId || projection.chapter?.chapterId,
    lineId: options.lineId,
    loop: options.loop ?? defaults?.loop ?? false,
    interruptible: options.interruptible ?? defaults?.interruptible ?? true,
    durationMs: options.durationMs ?? defaults?.durationMs,
    gainDb: options.gainDb ?? defaults?.gainDb,
    playbackRate: validatePlaybackRate(options.playbackRate ?? defaults?.playbackRate),
    fadeInMs: options.fadeInMs ?? defaults?.fadeInMs,
    fadeOutMs: options.fadeOutMs ?? defaults?.fadeOutMs,
    crossfadeMs: options.crossfadeMs ?? defaults?.crossfadeMs,
    playAt: resolveAudioPlayAt(options.playAt, options.delayMs ?? defaults?.delayMs),
    delayMs: options.delayMs ?? defaults?.delayMs,
    seekMs: options.seekMs ?? defaults?.seekMs,
    eq: options.eq ?? defaults?.eq,
    spatial: normalizeOptionalSpatial(options.spatial ?? defaults?.spatial),
    automation: options.automation ?? defaults?.automation,
    metadata: options.metadata ?? defaults?.metadata,
  }
}

function mergeAmbientOptions(
  projection: AudioViewProjection,
  options: AudioPlayAmbientOptions = {},
): AudioPlayAmbientOptions {
  const defaults = projection.chapter?.defaults?.ambient
  return {
    ...options,
    chapterId: options.chapterId || projection.chapter?.chapterId,
    lineId: options.lineId,
    loop: options.loop ?? defaults?.loop ?? true,
    interruptible: options.interruptible ?? defaults?.interruptible ?? false,
    durationMs: options.durationMs ?? defaults?.durationMs,
    gainDb: options.gainDb ?? defaults?.gainDb,
    playbackRate: validatePlaybackRate(options.playbackRate ?? defaults?.playbackRate),
    fadeInMs: options.fadeInMs ?? defaults?.fadeInMs,
    fadeOutMs: options.fadeOutMs ?? defaults?.fadeOutMs,
    crossfadeMs: options.crossfadeMs ?? defaults?.crossfadeMs,
    playAt: resolveAudioPlayAt(options.playAt, options.delayMs ?? defaults?.delayMs),
    delayMs: options.delayMs ?? defaults?.delayMs,
    seekMs: options.seekMs ?? defaults?.seekMs,
    eq: options.eq ?? defaults?.eq,
    spatial: normalizeOptionalSpatial(options.spatial ?? defaults?.spatial),
    automation: options.automation ?? defaults?.automation,
    metadata: options.metadata ?? defaults?.metadata,
  }
}

function normalizeOptionalSpatial(spatial?: AudioSpatialProjection): AudioSpatialProjection | undefined {
  return spatial ? normalizeAudioSpatialProjection(spatial) : undefined
}

function createVoiceProjection(
  assetKey: string,
  options: AudioPlayVoiceOptions,
  projection: AudioViewProjection,
): AudioTrackProjection {
  return {
    id: options.id || options.lineId || `voice:${Date.now()}`,
    kind: 'voice',
    contentPackageId: options.contentPackageId || contentPackageIdFromMetadata(options.metadata),
    assetKey,
    chapterId: options.chapterId || projection.chapter?.chapterId,
    lineId: options.lineId || projection.currentLineId,
    characterId: options.characterId,
    state: 'playing',
    loop: options.loop ?? false,
    interruptible: options.interruptible ?? true,
    durationMs: options.durationMs,
    gainDb: options.gainDb ?? 0,
    playbackRate: validatePlaybackRate(options.playbackRate),
    eq: options.eq,
    spatial: options.spatial,
    automation: options.automation,
    fadeInMs: options.fadeInMs,
    fadeOutMs: options.fadeOutMs,
    crossfadeMs: options.crossfadeMs,
    playAt: options.playAt,
    delayMs: options.delayMs,
    seekMs: options.seekMs,
    metadata: options.metadata,
  }
}

function createBgmProjection(
  assetKey: string,
  options: AudioPlayBgmOptions,
  projection: AudioViewProjection,
): AudioTrackProjection {
  return {
    id: options.id || 'bgm',
    kind: 'bgm',
    contentPackageId: options.contentPackageId || contentPackageIdFromMetadata(options.metadata),
    assetKey,
    chapterId: options.chapterId || projection.chapter?.chapterId,
    state: 'playing',
    loop: options.loop ?? true,
    interruptible: false,
    durationMs: options.durationMs,
    gainDb: options.gainDb ?? 0,
    playbackRate: validatePlaybackRate(options.playbackRate),
    eq: options.eq,
    spatial: options.spatial,
    automation: options.automation,
    fadeInMs: options.fadeInMs,
    fadeOutMs: options.fadeOutMs,
    crossfadeMs: options.crossfadeMs,
    playAt: options.playAt,
    delayMs: options.delayMs,
    seekMs: options.seekMs,
    metadata: options.metadata,
  }
}

function createSfxProjection(
  assetKey: string,
  options: AudioPlaySfxOptions,
  projection: AudioViewProjection,
): AudioTrackProjection {
  return {
    id: options.id || nextAudioTrackId('sfx'),
    kind: 'sfx',
    contentPackageId: options.contentPackageId || contentPackageIdFromMetadata(options.metadata),
    assetKey,
    chapterId: options.chapterId || projection.chapter?.chapterId,
    lineId: options.lineId,
    characterId: options.characterId,
    state: 'playing',
    loop: options.loop ?? false,
    interruptible: options.interruptible ?? true,
    durationMs: options.durationMs,
    gainDb: options.gainDb ?? 0,
    playbackRate: validatePlaybackRate(options.playbackRate),
    eq: options.eq,
    spatial: options.spatial,
    automation: options.automation,
    fadeInMs: options.fadeInMs,
    fadeOutMs: options.fadeOutMs,
    crossfadeMs: options.crossfadeMs,
    playAt: options.playAt,
    delayMs: options.delayMs,
    seekMs: options.seekMs,
    metadata: options.metadata,
  }
}

function createAmbientProjection(
  assetKey: string,
  options: AudioPlayAmbientOptions,
  projection: AudioViewProjection,
): AudioTrackProjection {
  return {
    id: options.id || 'ambient',
    kind: 'ambient',
    contentPackageId: options.contentPackageId || contentPackageIdFromMetadata(options.metadata),
    assetKey,
    chapterId: options.chapterId || projection.chapter?.chapterId,
    lineId: options.lineId,
    characterId: options.characterId,
    state: 'playing',
    loop: options.loop ?? true,
    interruptible: options.interruptible ?? false,
    durationMs: options.durationMs,
    gainDb: options.gainDb ?? 0,
    playbackRate: validatePlaybackRate(options.playbackRate),
    eq: options.eq,
    spatial: options.spatial,
    automation: options.automation,
    fadeInMs: options.fadeInMs,
    fadeOutMs: options.fadeOutMs,
    crossfadeMs: options.crossfadeMs,
    playAt: options.playAt,
    delayMs: options.delayMs,
    seekMs: options.seekMs,
    metadata: options.metadata,
  }
}

function resolveAudioPlayAt(playAt?: number, delayMs?: number): number | undefined {
  if (playAt !== undefined) {
    if (!Number.isFinite(playAt)) {
      throw new TypeError('Audio playAt must be a finite timestamp in milliseconds.')
    }
    return Math.max(0, playAt)
  }
  if (delayMs === undefined) {
    return undefined
  }
  if (!Number.isFinite(delayMs) || delayMs < 0) {
    throw new TypeError('Audio delayMs must be a non-negative number.')
  }
  return Date.now() + delayMs
}

function updateTrackList(tracks: readonly AudioTrackProjection[], nextTrack: AudioTrackProjection): AudioTrackProjection[] {
  return [
    ...tracks.filter((track) => {
      if (track.state === 'stopped') {
        return false
      }
      const sameId = track.id === nextTrack.id
      const sameLine = track.lineId !== undefined && nextTrack.lineId !== undefined && track.lineId === nextTrack.lineId
      return !sameId && !sameLine
    }),
    nextTrack,
  ]
}

function updateVoiceTrackList(tracks: readonly AudioTrackProjection[], nextTrack: AudioTrackProjection): AudioTrackProjection[] {
  return [
    ...tracks.filter((track) => {
      if (track.state === 'stopped') {
        return false
      }
      const sameId = track.id === nextTrack.id
      const sameLine = track.lineId !== undefined && nextTrack.lineId !== undefined && track.lineId === nextTrack.lineId
      if (sameId || sameLine) {
        return false
      }
      // Dialogue voice playback is single-lane by default; evict previous interruptible
      // voices so rapid skips, auto-advance, and script replacements never leak zombie projections.
      if (track.interruptible !== false) {
        return false
      }
      return true
    }),
    nextTrack,
  ]
}

function capSfxTrackList(
  tracks: AudioTrackProjection[],
  latestAssetKey: string,
  options?: AudioPluginOptions,
): AudioTrackProjection[] {
  const maxTotal = normalizePositiveCap(options?.maxConcurrentSfx, DEFAULT_MAX_CONCURRENT_SFX)
  const maxPerAsset = Math.min(
    maxTotal,
    normalizePositiveCap(options?.maxConcurrentSfxPerAsset, DEFAULT_MAX_CONCURRENT_SFX_PER_ASSET),
  )

  const result = [...tracks]
  // Enforce per-asset polyphony limit first (steal oldest non-looping instance of the same SFX).
  let matchingCount = result.filter(t => t.assetKey === latestAssetKey).length
  while (matchingCount > maxPerAsset) {
    let victimIdx = result.findIndex(t => t.assetKey === latestAssetKey && !t.loop)
    if (victimIdx === -1) {
      victimIdx = result.findIndex(t => t.assetKey === latestAssetKey)
    }
    if (victimIdx === -1) {
      break
    }
    result.splice(victimIdx, 1)
    matchingCount -= 1
  }

  // Enforce global SFX polyphony limit (steal oldest non-looping SFX first).
  while (result.length > maxTotal) {
    let victimIdx = result.findIndex(t => !t.loop)
    if (victimIdx === -1) {
      victimIdx = 0
    }
    result.splice(victimIdx, 1)
  }
  return result
}

function normalizePositiveCap(value: number | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback
  }
  return Math.max(1, Math.floor(value))
}

function createOutgoingBgmTracks(
  projection: AudioViewProjection,
  crossfadeMs?: number,
): AudioTrackProjection[] {
  const existing = (projection.bgmOutgoing || []).filter(track => track.state !== 'stopped')
  if (!projection.bgm || !isPositiveFiniteNumber(crossfadeMs)) {
    return existing
  }
  return updateTrackList(existing, {
    ...projection.bgm,
    state: 'stopping',
    fadeOutMs: crossfadeMs,
    crossfadeMs,
  })
}

function ensureUniqueBgmTrackId(
  track: AudioTrackProjection,
  existing: readonly AudioTrackProjection[],
): AudioTrackProjection {
  if (!existing.some(item => item.id === track.id)) {
    return track
  }
  return {
    ...track,
    id: nextAudioTrackId('bgm'),
  }
}

function trackRequiresPackage(track: Pick<AudioTrackProjection, 'contentPackageId' | 'metadata'>, packageId: string): boolean {
  return track.contentPackageId === packageId || metadataRequiresPackage(track.metadata, packageId)
}

function withCurrentRuntimeAudioPackage<
  TOptions extends { contentPackageId?: string, metadata?: Readonly<Record<string, unknown>> },
>(engine: QuaEngineInterface, options: TOptions): TOptions {
  const packageId = currentRuntimePackageId(engine)
  if (!packageId) {
    return options
  }
  const metadataContentPackageId = contentPackageIdFromMetadata(options.metadata)
  if (!options.contentPackageId && !metadataContentPackageId) {
    return {
      ...options,
      contentPackageId: packageId,
    }
  }
  if (options.contentPackageId && !metadataContentPackageId) {
    return options
  }
  const metadata = mergeRuntimePackageMetadata(options.metadata, packageId, metadataContentPackageId)
  if (metadata === options.metadata) {
    return options
  }
  return {
    ...options,
    metadata,
  }
}

async function withResolvedAudioDuration<
  TOptions extends { durationMs?: number },
>(
  engine: QuaEngineInterface,
  assetKey: string,
  options: TOptions,
): Promise<TOptions> {
  if (isPositiveFiniteNumber(options.durationMs)) {
    return options
  }
  const metadata = await engine.getAssetMetadata('audio', assetKey).catch(() => null)
  const metadataRecord = metadata && typeof metadata === 'object' && !Array.isArray(metadata)
    ? metadata as Record<string, unknown>
    : undefined
  const durationSeconds = typeof metadataRecord?.duration === 'number' && Number.isFinite(metadataRecord.duration)
    ? metadataRecord.duration
    : undefined
  if (!durationSeconds || durationSeconds <= 0) {
    return options
  }
  return {
    ...options,
    durationMs: Math.ceil(durationSeconds * 1000),
  }
}

function withCurrentRuntimeAudioMetadata(
  engine: QuaEngineInterface,
  metadata?: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> | undefined {
  const packageId = currentRuntimePackageId(engine)
  if (!packageId) {
    return metadata ? { ...metadata } : metadata
  }
  return mergeRuntimePackageMetadata(metadata, packageId)
}

function contentPackageIdFromMetadata(metadata?: Readonly<Record<string, unknown>>): string | undefined {
  return typeof metadata?.contentPackageId === 'string' ? metadata.contentPackageId : undefined
}

function isPositiveFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function requiredRuntimePackagesFromMetadata(metadata?: Readonly<Record<string, unknown>>): string[] {
  const value = metadata?.requiredRuntimePackages
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.length > 0)
    : []
}

function runtimePackagesFromMetadata(metadata?: Readonly<Record<string, unknown>>): string[] {
  const contentPackageId = contentPackageIdFromMetadata(metadata)
  return uniqueStrings([
    ...(contentPackageId ? [contentPackageId] : []),
    ...requiredRuntimePackagesFromMetadata(metadata),
  ])
}

function metadataRequiresPackage(metadata: Readonly<Record<string, unknown>> | undefined, packageId: string): boolean {
  return contentPackageIdFromMetadata(metadata) === packageId
    || requiredRuntimePackagesFromMetadata(metadata).includes(packageId)
}

function mergeRuntimePackageMetadata(
  metadata: Readonly<Record<string, unknown>> | undefined,
  packageId: string,
  inheritedContentPackageId?: string,
): Readonly<Record<string, unknown>> | undefined {
  const currentPackageId = contentPackageIdFromMetadata(metadata) || inheritedContentPackageId
  if (!currentPackageId) {
    return {
      ...(metadata || {}),
      contentPackageId: packageId,
    }
  }
  const requiredRuntimePackages = uniqueStrings([
    currentPackageId,
    ...requiredRuntimePackagesFromMetadata(metadata),
    packageId,
  ])
  if (currentPackageId === packageId && requiredRuntimePackagesFromMetadata(metadata).length === 0) {
    return metadata ? { ...metadata } : metadata
  }
  return {
    ...(metadata || {}),
    requiredRuntimePackages,
  }
}

function uniqueStrings(values: readonly string[]): string[] {
  return Array.from(new Set(values.filter(Boolean)))
}

function currentRuntimePackageId(engine: QuaEngineInterface): string | undefined {
  return (engine as Partial<QuaEngineInterface>).getCurrentRuntimePackageId?.()
    || (engine as Partial<QuaEngineInterface>).getStoryPoint?.()?.contentPackageId
}

function mutateTracks(
  projection: AudioViewProjection,
  target: AudioBusId | string,
  mapper: (track: AudioTrackProjection) => AudioTrackProjection,
): void {
  if (target === 'master') {
    projection.voices = projection.voices.map(mapper)
    projection.sfx = projection.sfx.map(mapper)
    projection.ambients = projection.ambients.map(mapper)
    projection.bgmOutgoing = (projection.bgmOutgoing || []).map(mapper)
    if (projection.bgm) {
      projection.bgm = mapper(projection.bgm)
    }
    return
  }
  if (target === 'voice') {
    projection.voices = projection.voices.map(mapper)
    return
  }
  if (target === 'sfx') {
    projection.sfx = projection.sfx.map(mapper)
    return
  }
  if (target === 'ambient') {
    projection.ambients = projection.ambients.map(mapper)
    return
  }
  if (target === 'bgm') {
    projection.bgmOutgoing = (projection.bgmOutgoing || []).map(mapper)
    projection.bgm = projection.bgm ? mapper(projection.bgm) : projection.bgm
    return
  }
  projection.voices = projection.voices.map(track => track.id === target || track.lineId === target ? mapper(track) : track)
  projection.sfx = projection.sfx.map(track => track.id === target || track.lineId === target ? mapper(track) : track)
  projection.ambients = projection.ambients.map(track => track.id === target || track.lineId === target ? mapper(track) : track)
  projection.bgmOutgoing = (projection.bgmOutgoing || []).map(track => track.id === target || track.lineId === target ? mapper(track) : track)
  if (projection.bgm && (projection.bgm.id === target || projection.bgm.lineId === target)) {
    projection.bgm = mapper(projection.bgm)
  }
}

function applyGain(
  projection: AudioViewProjection,
  target: AudioBusId | string,
  gainDbOrCurve: number | AudioAutomationCurve,
  options: AudioGainOptions,
): void {
  const automation = isCurve(gainDbOrCurve)
    ? [{
        target,
        propertyPath: 'gainDb',
        curve: gainDbOrCurve,
        options: options.metadata ? { metadata: options.metadata } : undefined,
      }]
    : options.automation

  if (isAudioBusTarget(target)) {
    const bus = projection.buses[target]
    bus.gainDb = isCurve(gainDbOrCurve) ? bus.gainDb : gainDbOrCurve
    bus.automation = automation
    return
  }

  mutateTracks(projection, target, track => ({
    ...track,
    gainDb: isCurve(gainDbOrCurve) ? track.gainDb : gainDbOrCurve,
    automation,
  }))
}

function applyEq(
  projection: AudioViewProjection,
  target: AudioBusId | string,
  bands: readonly AudioEqBand[],
  options: AudioEqOptions,
): void {
  if (isAudioBusTarget(target)) {
    projection.buses[target] = {
      ...projection.buses[target],
      eq: bands,
      automation: options.automation,
    }
    return
  }
  mutateTracks(projection, target, track => ({
    ...track,
    eq: bands,
    automation: options.automation,
  }))
}

function applyAutomation(
  projection: AudioViewProjection,
  target: AudioBusId | string,
  propertyPath: string,
  curve: AudioAutomationCurve,
  options: AudioAutomationOptions,
): void {
  const automation: AudioAutomationProjection = {
    target,
    propertyPath,
    curve,
    options: options.metadata ? { metadata: options.metadata } : undefined,
  }
  // Effects run on tracks, so a channel stands for its tracks here, as in `setEffect`.
  if (parseAudioLiveEffectPath(propertyPath)) {
    mutateTracks(projection, target, track => automateTrackEffect(track, automation))
    return
  }
  if (isAudioBusTarget(target)) {
    const bus = projection.buses[target]
    bus.automation = [...(bus.automation || []), automation]
    return
  }
  mutateTracks(projection, target, track => ({
    ...track,
    automation: [...(track.automation || []), automation],
  }))
}

function handleTrackEnded(engine: QuaEngineInterface, payload: AudioTrackEventPayload): Promise<void> {
  const projection = getAudioProjection(engine)
  const next = cloneAudioProjection(projection)
  // Projects often replace a single dialogue slot on every advance.
  // A delayed ended event must refer to the previous recording only.
  const matches = (track: AudioTrackProjection) => track.id === payload.id
    && track.assetKey === payload.assetKey
    && (payload.lineId === undefined || track.lineId === payload.lineId)
  let changed = false
  if (payload.channel === 'bgm') {
    if (next.bgm && matches(next.bgm)) {
      next.bgm = undefined
      changed = true
    }
    const outgoing = (next.bgmOutgoing || []).filter(track => !matches(track))
    if (outgoing.length !== (next.bgmOutgoing || []).length) {
      next.bgmOutgoing = outgoing
      changed = true
    }
  }
  else if (payload.channel === 'voice') {
    next.voices = next.voices.filter(track => !matches(track))
    changed = next.voices.length !== projection.voices.length
  }
  else if (payload.channel === 'sfx') {
    next.sfx = next.sfx.filter(track => !matches(track))
    changed = next.sfx.length !== projection.sfx.length
  }
  else if (payload.channel === 'ambient') {
    next.ambients = next.ambients.filter(track => !matches(track))
    changed = next.ambients.length !== projection.ambients.length
  }
  if (!changed) {
    return Promise.resolve()
  }
  next.revision += 1
  return setAudioProjection(engine, next)
}

function handleTrackInterrupted(engine: QuaEngineInterface, payload: AudioTrackEventPayload): Promise<void> {
  return handleTrackEnded(engine, payload)
}

function handleTrackError(
  engine: QuaEngineInterface,
  payload: { message: string, error?: unknown, trackId?: string },
): Promise<void> {
  const current = getAudioProjection(engine)
  const next = cloneAudioProjection(current)
  if (payload.trackId) {
    const targetId = payload.trackId
    const erroredVoice = current.voices.find(track => track.id === targetId)
    if (
      erroredVoice
      && next.currentLineVoice
      && next.currentLineVoice.assetKey === erroredVoice.assetKey
      && next.currentLineVoice.lineId === erroredVoice.lineId
    ) {
      next.currentLineVoice = undefined
    }
    if (next.bgm?.id === targetId) {
      next.bgm = undefined
    }
    next.bgmOutgoing = (next.bgmOutgoing || []).filter(track => track.id !== targetId)
    next.voices = next.voices.filter(track => track.id !== targetId)
    next.sfx = next.sfx.filter(track => track.id !== targetId)
    next.ambients = next.ambients.filter(track => track.id !== targetId)
  }
  next.revision = current.revision + 1
  return setAudioProjection(engine, next)
}

async function preserveRuntimeAudioUnlockedState(engine: QuaEngineInterface): Promise<void> {
  if (!audioUnlockedStores.has(engine.getStore())) {
    return
  }
  const projection = getAudioProjection(engine)
  if (!projection.unlocked) {
    await setAudioProjection(engine, {
      ...projection,
      unlocked: true,
      revision: projection.revision + 1,
    })
  }
}

function markAudioUnlocked(engine: QuaEngineInterface): Promise<void> {
  audioUnlockedStores.add(engine.getStore())
  const projection = getAudioProjection(engine)
  return setAudioProjection(engine, {
    ...projection,
    unlocked: true,
    revision: projection.revision + 1,
  })
}

function isCurve(value: number | AudioAutomationCurve): value is AudioAutomationCurve {
  return typeof value === 'object' && value !== null && 'points' in value
}

let audioTrackSequence = 0

function isAudioBusTarget(target: AudioBusId | string): target is AudioBusId {
  return AUDIO_BUS_IDS.includes(target as AudioBusId)
}

function nextAudioTrackId(kind: AudioTrackProjection['kind']): string {
  audioTrackSequence += 1
  return `${kind}:${Date.now()}:${audioTrackSequence}`
}

function resolveVoiceInterruptFadeOutMs(options?: AudioPluginOptions): number {
  const configured = options?.voiceInterruptFadeOutMs
  if (typeof configured === 'number' && Number.isFinite(configured)) {
    return Math.max(0, configured)
  }
  return DEFAULT_VOICE_INTERRUPT_FADE_OUT_MS
}

function createCurrentLineVoiceProjection(
  assetKey: string,
  options: AudioPlayVoiceOptions,
  projection: AudioViewProjection,
): AudioCurrentLineVoiceProjection {
  const chapterId = options.chapterId || projection.chapter?.chapterId
  const lineId = options.lineId || projection.currentLineId
  const contentPackageId = options.contentPackageId || contentPackageIdFromMetadata(options.metadata)
  const requiredRuntimePackages = uniqueStrings([
    ...(contentPackageId ? [contentPackageId] : []),
    ...runtimePackagesFromMetadata(options.metadata),
  ])
  return {
    assetKey,
    ...(chapterId ? { chapterId } : {}),
    ...(lineId ? { lineId } : {}),
    ...(options.characterId ? { characterId: options.characterId } : {}),
    ...(contentPackageId ? { contentPackageId } : {}),
    ...(requiredRuntimePackages.length > 0 ? { requiredRuntimePackages } : {}),
  }
}

function createSuppressedVoiceProjection(
  assetKey: string,
  options: AudioPlayVoiceOptions,
  projection: AudioViewProjection,
): AudioViewProjection {
  return {
    ...projection,
    revision: projection.revision + 1,
    chapter: mergeChapterProjection(projection.chapter, options.chapterId),
    currentLineId: options.lineId || projection.currentLineId,
    currentLineVoice: createCurrentLineVoiceProjection(assetKey, options, projection),
    // Evict prior interruptible voice entries so headless runs never accumulate
    // stale requiredRuntimePackages while renderers smoothly fade out retiring handles.
    voices: projection.voices.filter(track => track.state !== 'stopped' && track.interruptible === false),
  }
}

function requiredRuntimePackagesFromCurrentLineVoice(voice: AudioCurrentLineVoiceProjection): string[] {
  return uniqueStrings([
    ...(voice.contentPackageId ? [voice.contentPackageId] : []),
    ...(voice.requiredRuntimePackages || []),
  ])
}

function currentLineVoiceRequiresPackage(voice: AudioCurrentLineVoiceProjection, packageId: string): boolean {
  return requiredRuntimePackagesFromCurrentLineVoice(voice).includes(packageId)
}

async function clearCurrentLineVoiceMetadata(engine: QuaEngineInterface): Promise<void> {
  const projection = getAudioProjection(engine)
  if (projection.currentLineId === undefined && projection.currentLineVoice === undefined) {
    return
  }
  const next = cloneAudioProjection(projection)
  next.currentLineId = undefined
  next.currentLineVoice = undefined
  next.revision += 1
  await setAudioProjection(engine, next)
}

async function fadeOutInterruptibleVoices(
  engine: QuaEngineInterface,
  options: { clearCurrentLine?: boolean } = {},
): Promise<void> {
  const clearCurrentLine = options.clearCurrentLine !== false
  if (clearCurrentLine) {
    suppressedLineVoices.delete(engine.getStore())
  }
  cancelPendingTracks(engine, track => track.channel === 'voice' && track.options.interruptible !== false)
  const projection = getAudioProjection(engine)
  const defaultFadeOutMs = resolveVoiceInterruptFadeOutMs(audioOptions.get(engine.getStore()))
  let changed = false
  const nextVoices: AudioTrackProjection[] = []
  for (const track of projection.voices) {
    if (track.state === 'stopped') {
      changed = true
      continue
    }
    if (track.interruptible !== false && track.state !== 'stopping') {
      changed = true
      nextVoices.push({
        ...cloneAudioTrackProjection(track),
        state: 'stopping',
        fadeOutMs: track.fadeOutMs ?? defaultFadeOutMs,
      })
      continue
    }
    nextVoices.push(cloneAudioTrackProjection(track))
  }

  const shouldClearLine = clearCurrentLine
    && (projection.currentLineId !== undefined || projection.currentLineVoice !== undefined)
  if (!changed && !shouldClearLine) {
    return
  }
  const next = cloneAudioProjection(projection)
  next.voices = nextVoices
  if (clearCurrentLine) {
    next.currentLineId = undefined
    next.currentLineVoice = undefined
  }
  next.revision += 1
  await setAudioProjection(engine, next)
}

async function reconcileVoiceWithFlowControl(engine: QuaEngineInterface): Promise<void> {
  if (isFlowControlSuppressingVoice(engine)) {
    const projection = getAudioProjection(engine)
    const hasActiveInterruptibleVoice = projection.voices.some(track =>
      track.interruptible !== false
      && track.state !== 'stopping'
      && track.state !== 'stopped'
      && track.metadata?.backlogReplay !== true,
    )
    if (hasActiveInterruptibleVoice) {
      await fadeOutInterruptibleVoices(engine, { clearCurrentLine: false })
    }
    return
  }

  const suppressed = suppressedLineVoices.get(engine.getStore())
  if (!suppressed) {
    return
  }
  const view = (engine as Partial<QuaEngineInterface>).getViewState?.()
  if (!view?.dialogue?.visible || (view.choices && view.choices.length > 0)) {
    return
  }
  suppressedLineVoices.delete(engine.getStore())
  await playVoiceWithEngine(engine, suppressed.assetKey, suppressed.options)
}

function isFlowControlSuppressingVoice(engine: QuaEngineInterface): boolean {
  const flowControl = (engine as Partial<QuaEngineInterface>).getFlowControlState?.()
    ?? (engine as Partial<QuaEngineInterface>).getViewState?.()?.flowControl
  if (!flowControl) {
    return false
  }
  if (flowControl.mode === 'fast-forward') {
    return flowControl.policy?.fastForwardable !== false
  }
  if (flowControl.mode === 'skip') {
    if (flowControl.policy?.skippable === false) {
      return false
    }
    if (flowControl.skipMode === 'all') {
      return true
    }
    return isCurrentEngineStoryPointRead(engine)
  }
  return false
}

function isCurrentEngineStoryPointRead(engine: QuaEngineInterface): boolean {
  const point = (engine as Partial<QuaEngineInterface>).getStoryPoint?.()
  const key = createEngineStoryPointReadKey(point)
  if (!key) {
    return false
  }
  const state = engine.getStore?.()?.state as { engine?: { flowControlProgress?: { readKeys?: unknown } } } | undefined
  const readKeys = state?.engine?.flowControlProgress?.readKeys
  return Array.isArray(readKeys) && readKeys.includes(key)
}

function createEngineStoryPointReadKey(point: StoryPoint | undefined): string | undefined {
  if (!point?.stepId) {
    return undefined
  }
  const fields: Array<keyof StoryPoint> = [
    'storyId',
    'chapterId',
    'sceneId',
    'contentPackageId',
    'scriptModuleId',
    'laneId',
    'routeId',
    'timelineId',
    'protagonistId',
    'nodeId',
    'stepId',
    'lineId',
  ]
  return fields
    .map(field => `${field}:${String(point[field] ?? '')}`)
    .join('|')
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
