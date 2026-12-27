import type { AssetChange, QuaAssets } from '@quajs/assets'
import type {
  AudioAutomationProjection,
  AudioBusId,
  AudioEqBand,
  AudioRenderToLogicEvent,
  AudioRenderToLogicEventPayloadMap,
  AudioSpatialListenerProjection,
  AudioTrackEventPayload,
  AudioTrackProjection,
  AudioViewProjection,
  ResolvedAudioRoomState,
  ResolvedAudioSpatialState,
} from '@quajs/plugin-audio/contracts'
import type { QuaAudioWebStream } from '@quajs/quaaudio/web-audio'
import type { WebAssetTargetPackageId } from './assets'
import type { RoomReturn, SpatialNodes } from './audio-spatial'
import { isAssetAffectedByChange } from '@quajs/assets'
import { hashAudioName } from '@quajs/audio-effects'
import {
  AudioRenderToLogicEvents,
  cloneAudioProjection,
  createInitialAudioProjection,
  dbToGain,
  resolveAudioListener,
  resolveAudioSpatial,
} from '@quajs/plugin-audio/contracts'
import { unmountSolidBank } from '@quajs/quaaudio/decoder'
import {
  decodeQuaAudioToAudioBuffer,
  inspectQuaAudio,
  isQuaAudio,
  isQuaAudioPayload,
  openQuaAudioWebStream,
} from '@quajs/quaaudio/web-audio'
import { assetContentIdentity, getAssetWithTargetPackages, runtimePackageCandidatesFromMetadata } from './assets'
import { AudioEffectLoader, TrackEffects } from './audio-effects'
import { createRoomImpulse, createSpatialNodes, roomSpace, updateSpatialNodes } from './audio-spatial'

const MAX_SFX_BUFFER_CACHE_BYTES = 16 * 1024 * 1024
const MAX_VOICE_IDLE_BUFFERS = 2
const MAX_VOICE_IDLE_CACHE_BYTES = 8 * 1024 * 1024
const MAX_MUSIC_BUFFER_CACHE_BYTES = 32 * 1024 * 1024
const MAX_SOLID_BANK_CACHE_BYTES = 16 * 1024 * 1024
const STREAMING_QAA_THRESHOLD_SECONDS = 15
const DEFAULT_VOICE_INTERRUPT_FADE_MS = 100

interface StreamPlaybackSession {
  stream: QuaAudioWebStream
  scheduledNodes: Set<AudioBufferSourceNode>
  nextContextTime: number
  eofReached: boolean
  started: boolean
  stopping: boolean
  stopAtContextTime?: number
  pump: () => void
  rescheduleFromOffset: (now: number, offsetSeconds: number, rate: number, loop: boolean) => void
  stopAllNodes: (when?: number) => void
  close: () => void
}

interface AudioRuntimeCallbacks {
  emit: <T extends AudioRenderToLogicEvent>(
    type: T,
    payload: AudioRenderToLogicEventPayloadMap[T],
  ) => Promise<void> | void
}

export interface AudioRuntimeOptions {
  /** Where a host serves `audio-effects-worklet.js`, if not next to this module. */
  effectsWorkletUrl?: string | URL
}

interface SlotRuntime {
  durationSeconds?: number
  kind: AudioTrackProjection['kind']
  source?: AudioBufferSourceNode
  streamSession?: StreamPlaybackSession
  /** Source, EQ, live effects, gain, placement: a fade also takes the noise of an effect along. */
  input: GainNode
  eqNodes: BiquadFilterNode[]
  /** Live effects of the current playback. */
  effects?: TrackEffects
  gainNode: GainNode
  pannerNode?: PannerNode
  spatialNodes?: SpatialNodes
  resolvedSpatial?: ResolvedAudioSpatialState
  controlSignature?: string
  fxSignatures: Partial<Record<TrackFxPart, string>>
  /** An authored fade in progress; a level change retargets it instead of cutting it short. */
  fade?: GainFade
  /** Known once the media is loaded. */
  channels?: number
  offsetSeconds: number
  playbackRate: number
  startedAt?: number
  currentTrack?: AudioTrackProjection
  stopReason?: string
  pendingStart?: boolean
  resumeStart?: boolean
  /** The media load in progress, which only finishes the generation that began it. */
  loading?: Promise<void>
  /** Set until playback first starts, so a pause before that keeps the authored fade-in. */
  awaitingFirstStart?: boolean
  /** Playback already reported as finished; it must not restart before the engine drops it. */
  finishedSignature?: string
  /** Track id already interrupted/retired on this slot; suppresses duplicate ENDED on a lagging stopping view. */
  finishedTrackId?: string
  /** Content identity of the loaded media, when the asset source provides one. */
  mediaIdentity?: string
  staleMedia?: boolean
  assetKey?: string
  targetPackageKey?: string
  generation: number
}

interface GainFade {
  from: number
  to: number
  startAt: number
  endAt: number
}

interface RetiringAudioChain {
  endAt: number
  stopImmediately: () => void
}

interface BusRuntime {
  input: GainNode
  /** Returns into `input`, so that the levels of the bus apply to the room as well. */
  room?: RoomReturn
  /** The previous room, kept connected so that its tail can ring out. */
  leavingRoom?: RoomReturn
  eqNodes: BiquadFilterNode[]
  gainNode: GainNode
}

type TrackFxPart = 'gain' | 'rate' | 'eq' | 'effects' | 'spatial'

type TrackMedia
  = | { mode: 'buffer', buffer: AudioBuffer, identity?: string }
    | { mode: 'qaa-stream', qaaBytes: Uint8Array, durationSeconds: number, identity?: string }

interface CachedBuffer {
  promise: Promise<AudioBuffer>
  assetKey: string
  kind: AudioTrackProjection['kind']
  bytes: number
  identity?: string
}

export class WebAudioAudioRuntime {
  private context?: AudioContext
  private outputMeter?: AnalyserNode
  private meterPcm?: Float32Array<ArrayBuffer>
  private masterGain?: GainNode
  private masterEqNodes: BiquadFilterNode[] = []
  private readonly buses: Record<AudioBusId, BusRuntime | undefined> = {
    master: undefined,
    bgm: undefined,
    voice: undefined,
    sfx: undefined,
    ambient: undefined,
  }

  private readonly singleSlots: Record<'voice', SlotRuntime | undefined> = {
    voice: undefined,
  }

  private readonly collectionSlots: Record<'bgm' | 'sfx' | 'ambient', Map<string, SlotRuntime>> = {
    bgm: new Map(),
    sfx: new Map(),
    ambient: new Map(),
  }

  private readonly bufferCache = new Map<string, CachedBuffer>()
  private readonly solidBankCache = new Map<string, Promise<Uint8Array>>()
  private readonly solidBankResolved = new Map<string, Uint8Array>()
  private readonly busSignatures = new Map<AudioBusId, string>()
  private readonly retiringChains = new Set<RetiringAudioChain>()
  private effectLoader?: AudioEffectLoader
  private roomImpulse?: { space: string, buffer: AudioBuffer }
  private projection = createInitialAudioProjection()
  private assetEpoch = 0
  private destroyed = false
  private unlocked = false
  private autoResumeAttempted = false

  constructor(
    private readonly assets: () => QuaAssets | undefined,
    private readonly callbacks: AudioRuntimeCallbacks,
    private readonly options: AudioRuntimeOptions = {},
  ) {}

  get isUnlocked(): boolean {
    return this.unlocked
  }

  getPlaybackEntries(): import('./audio-playback').WebAudioPlaybackEntry[] {
    const clock = this.context?.currentTime ?? 0
    return this.getAllSlots().flatMap((slot) => {
      const track = slot.currentTrack
      if (!track)
        return []
      const duration = slot.durationSeconds ?? 0
      const position = this.positionSeconds(slot, clock)
      const state = track.state === 'paused' ? 'paused' : slot.pendingStart ? 'pending' : (!slot.source && !slot.streamSession) ? 'stopped' : this.context?.state !== 'running' ? 'suspended' : slot.startedAt !== undefined && clock < slot.startedAt ? 'scheduled' : 'playing'
      const bus = this.buses[track.kind]
      const spatial = slot.resolvedSpatial
      const effects = slot.effects?.getStates() ?? []
      return [{
        id: track.id,
        state,
        durationMs: duration * 1000,
        positionMs: (track.loop && duration > 0 ? position % duration : Math.min(position, duration || position)) * 1000,
        pcm: this.getPcmMetrics(),
        playbackRate: slot.playbackRate,
        gain: slot.gainNode.gain.value * (bus?.gainNode.gain.value ?? 1) * (this.masterGain?.gain.value ?? 1),
        eq: [...slot.eqNodes, ...bus?.eqNodes || [], ...this.masterEqNodes].map(node => ({ type: node.type, frequency: node.frequency.value, q: node.Q.value, gainDb: node.gain.value })),
        ...(effects.length ? { effects } : {}),
        ...(spatial
          ? {
              spatial: {
                enabled: spatial.enabled,
                panningModel: spatial.panningModel,
                distanceModel: spatial.distanceModel,
                x: spatial.x,
                y: spatial.y,
                z: spatial.z,
                azimuthDeg: spatial.azimuthDeg,
                elevationDeg: spatial.elevationDeg,
                distance: spatial.distance,
                bakedBinaural: spatial.bakedBinaural,
                ...(spatial.room ? { room: { ...spatial.room } } : {}),
              },
            }
          : {}),
      }]
    })
  }

  private getPcmMetrics(): { rms: number, peak: number, frequency: number } | undefined {
    if (!this.outputMeter || !this.meterPcm)
      return undefined
    const pcm = this.meterPcm
    this.outputMeter.getFloatTimeDomainData(pcm)
    let energy = 0
    let peak = 0
    let first = 0
    let last = 0
    let count = 0
    for (let i = 0; i < pcm.length; i++) {
      energy += pcm[i] * pcm[i]
      peak = Math.max(peak, Math.abs(pcm[i]))
      if (i && pcm[i - 1] <= 0 && pcm[i] > 0) {
        last = i - 1 - pcm[i - 1] / (pcm[i] - pcm[i - 1])
        if (!count)
          first = last
        count++
      }
    }
    return { rms: Math.sqrt(energy / pcm.length), peak, frequency: count > 1 ? this.context!.sampleRate * (count - 1) / (last - first) : 0 }
  }

  async sync(nextProjection: AudioViewProjection): Promise<void> {
    if (this.destroyed) {
      return
    }

    const context = this.ensureContext()
    this.pruneElapsedRetiringChains(context.currentTime)
    const unlockedNow = this.unlockIfRunning(context)
    this.projection = cloneAudioProjection(nextProjection || createInitialAudioProjection())
    this.syncListener(context, this.projection.listener)

    this.syncBus('master', this.projection.buses.master)
    this.syncBus('bgm', this.projection.buses.bgm)
    this.syncBus('voice', this.projection.buses.voice)
    this.syncBus('sfx', this.projection.buses.sfx)
    this.syncBus('ambient', this.projection.buses.ambient)

    // Views overlap: the next one can arrive while a track still loads. Every slot
    // is therefore updated before the first await, and a load only touches its slot
    // while no newer view has replaced it.
    const loads = [
      ...this.syncTrackCollection('bgm', collectBgmTracks(this.projection)),
      this.syncSingleTrack('voice', selectActiveVoice(this.projection.voices)),
      ...this.syncTrackCollection('sfx', this.projection.sfx),
      ...this.syncTrackCollection('ambient', this.projection.ambients),
    ]
    if (unlockedNow)
      await this.emitUnlocked()
    await Promise.all(loads)
  }

  async unlock(): Promise<boolean> {
    if (this.destroyed) {
      return false
    }
    const context = this.ensureContext()
    if (context.state !== 'running') {
      try {
        await context.resume()
      }
      catch {
        return false
      }
    }
    return await this.markUnlockedIfRunning(context)
  }

  async tryAutoUnlock(): Promise<boolean> {
    if (this.destroyed) {
      return false
    }
    const context = this.ensureContext()
    const unlocked = await this.markUnlockedIfRunning(context)
    if (unlocked || this.unlocked || this.autoResumeAttempted || context.state === 'closed') {
      return unlocked
    }

    this.autoResumeAttempted = true
    void context.resume()
      .then(() => this.markUnlockedIfRunning(context))
      .catch(() => {
        // Browser autoplay policy blocks are expected. Keep sources pending until a user gesture unlocks audio.
      })
    return false
  }

  interruptVoice(reason = 'user-advance', fadeOutMs?: number): AudioTrackEventPayload[] {
    const slot = this.singleSlots.voice
    const currentTrack = slot?.currentTrack
    if (!slot || !currentTrack || currentTrack.interruptible === false) {
      return []
    }
    if (slot.stopReason === 'stopped' || currentTrack.state === 'stopping') {
      return []
    }

    const payload = this.createTrackPayload(currentTrack, reason)
    const finishedSignature = this.createControlSignature(currentTrack)
    const resolvedFadeMs = this.resolveSlotRetireFadeMs(slot, fadeOutMs)
    if (!this.destroyed && resolvedFadeMs > 0 && slot.startedAt !== undefined && (slot.source || slot.streamSession)) {
      this.retirePlayingSlotWithFade(slot, resolvedFadeMs)
    }
    else {
      this.stopSlot(slot, 0, reason, true)
    }
    slot.finishedSignature = finishedSignature
    slot.finishedTrackId = currentTrack.id
    return [payload]
  }

  handleAssetChange(change: AssetChange): void {
    this.assetEpoch += 1
    for (const [key, cached] of [...this.bufferCache]) {
      if (isAssetAffectedByChange(change, 'audio', cached.assetKey))
        this.bufferCache.delete(key)
    }
    for (const key of [...this.solidBankCache.keys()]) {
      if (isAssetAffectedByChange(change, 'data', key.slice(0, key.indexOf('::'))))
        this.evictSolidBankEntry(key)
    }
    for (const slot of this.getAllSlots()) {
      if (slot.assetKey && isAssetAffectedByChange(change, 'audio', slot.assetKey))
        slot.staleMedia = true
    }
  }

  async destroy(): Promise<void> {
    this.destroyed = true
    for (const retiring of [...this.retiringChains]) {
      retiring.stopImmediately()
    }
    this.retiringChains.clear()
    for (const slot of this.getAllSlots()) {
      this.stopSlot(slot, 0, 'destroy', true)
    }
    this.collectionSlots.bgm.clear()
    this.collectionSlots.sfx.clear()
    this.collectionSlots.ambient.clear()
    this.bufferCache.clear()
    this.clearSolidBankCache()

    if (this.context) {
      await this.context.close().catch(() => {})
      this.context = undefined
    }
  }

  private ensureContext(): AudioContext {
    if (this.context) {
      return this.context
    }

    const Ctor = globalThis.AudioContext
      || (globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext

    if (!Ctor) {
      throw new Error('AudioContext is not available in this environment.')
    }

    this.context = new Ctor({ latencyHint: 'interactive' })
    this.outputMeter = this.context.createAnalyser()
    this.outputMeter.fftSize = 4096
    this.meterPcm = new Float32Array(4096)

    if (!this.masterGain) {
      this.masterGain = this.context.createGain()
      this.masterGain.gain.value = 1
      this.connectMasterChain()
    }

    return this.context
  }

  private syncBus(
    busId: AudioBusId,
    projection: { gainDb?: number, eq?: readonly AudioEqBand[], automation?: readonly AudioAutomationProjection[] },
  ): void {
    // Re-applying an unchanged bus would restart its automation on every view.
    const signature = JSON.stringify([projection.gainDb ?? 0, projection.eq || [], projection.automation || []])
    if (this.busSignatures.get(busId) === signature)
      return
    this.busSignatures.set(busId, signature)
    const context = this.ensureContext()

    if (busId === 'master') {
      if (!this.masterGain) {
        this.masterGain = context.createGain()
        this.masterGain.gain.value = 1
      }
      this.applyGainAutomation(this.masterGain.gain, projection.gainDb ?? 0)
      this.applyEqChain(this.masterEqNodes, projection.eq || [])
      this.connectMasterChain()
      this.scheduleAutomation(this.masterGain.gain, projection.automation || [])
      this.scheduleAutomationChain(this.masterEqNodes, projection.automation || [])
      return
    }

    const bus = this.getOrCreateBus(busId, context)
    this.applyGainAutomation(bus.gainNode.gain, projection.gainDb ?? 0)
    this.applyEqChain(bus.eqNodes, projection.eq || [])
    this.connectBusChain(bus)
    this.scheduleAutomation(bus.gainNode.gain, projection.automation || [])
    this.scheduleAutomationChain(bus.eqNodes, projection.automation || [])
  }

  private syncSingleTrack(kind: 'voice', projection?: AudioTrackProjection): Promise<void> | undefined {
    const context = this.ensureContext()
    const slot = this.singleSlots[kind] || this.createSlot(kind, context, this.getOrCreateBus(kind, context))
    this.singleSlots[kind] = slot

    if (!projection || projection.state === 'stopped') {
      const fadeMs = this.resolveActiveOrRemainingFadeMs(slot, projection?.fadeOutMs)
      if (!this.destroyed && fadeMs > 0 && slot.startedAt !== undefined && (slot.source || slot.streamSession)) {
        this.retirePlayingSlotWithFade(slot, fadeMs)
      }
      else {
        this.stopSlot(slot, 0, 'stopped', true)
      }
      slot.finishedSignature = undefined
      slot.finishedTrackId = undefined
      return undefined
    }

    return this.syncSlotProjection(projection, slot)
  }

  private syncTrackCollection(
    kind: 'bgm' | 'sfx' | 'ambient',
    projections: readonly AudioTrackProjection[],
  ): Array<Promise<void> | undefined> {
    const context = this.ensureContext()
    const bus = this.getOrCreateBus(kind, context)
    const slots = this.collectionSlots[kind]
    const projectedIds = new Set(projections.map(projection => projection.id))

    for (const [id, slot] of slots) {
      if (!projectedIds.has(id)) {
        this.stopSlot(slot, 0, 'stopped', true)
        slots.delete(id)
      }
    }

    return projections.map((projection) => {
      let slot = slots.get(projection.id)
      if (!slot) {
        slot = this.createSlot(kind, context, bus)
        slots.set(projection.id, slot)
      }

      if (projection.state === 'stopped') {
        this.stopSlot(slot, projection.fadeOutMs ?? 0, 'stopped', true)
        slots.delete(projection.id)
        return undefined
      }

      return this.syncSlotProjection(projection, slot)
    })
  }

  private syncSlotProjection(projection: AudioTrackProjection, slot: SlotRuntime): Promise<void> | undefined {
    const targetPackageKey = createTargetPackageKey(this.resolveTrackTargetPackageIds(projection))
    const controlSignature = this.createControlSignature(projection)
    const alreadyRetiredTrack = slot.finishedTrackId !== undefined && slot.finishedTrackId === projection.id
    if (slot.finishedSignature !== undefined) {
      if (slot.finishedSignature === controlSignature)
        return undefined
      if (alreadyRetiredTrack && projection.state === 'stopping' && !slot.source && !slot.streamSession) {
        return undefined
      }
      slot.finishedSignature = undefined
      slot.finishedTrackId = undefined
    }

    const previousTrack = slot.currentTrack
    const hasSource = Boolean(slot.source || slot.streamSession)
    slot.assetKey = projection.assetKey

    if (projection.state === 'paused') {
      if (hasSource)
        this.pauseSlot(slot, projection)
      else
        this.cancelLoad(slot)
      if (previousTrack?.id !== projection.id)
        this.releaseEffects(slot)
      if (previousTrack?.id !== projection.id || previousTrack.assetKey !== projection.assetKey || previousTrack.seekMs !== projection.seekMs)
        slot.offsetSeconds = initialOffsetSeconds(projection)
      slot.currentTrack = projection
      slot.controlSignature = controlSignature
      this.applyTrackFx(slot, projection)
      return undefined
    }

    if (projection.state === 'stopping') {
      this.cancelLoad(slot)
      slot.currentTrack = projection
      slot.controlSignature = controlSignature
      if (!hasSource) {
        const shouldEmitEnded = slot.stopReason !== 'stopped' || previousTrack?.id !== projection.id
        slot.pendingStart = false
        slot.stopReason = 'stopped'
        slot.currentTrack = undefined
        this.releaseEffects(slot)
        if (shouldEmitEnded) {
          void this.callbacks.emit(AudioRenderToLogicEvents.ENDED, this.createTrackPayload(projection, 'stopped'))
        }
        return undefined
      }
      this.applyTrackFx(slot, projection)
      if (slot.stopReason !== 'stopped') {
        this.stopSlot(slot, projection.fadeOutMs ?? 0, 'stopped')
      }
      return undefined
    }

    const resumingPausedTrack = previousTrack?.state === 'paused'
      && previousTrack.id === projection.id
      && previousTrack.seekMs === projection.seekMs
      && previousTrack.playAt === projection.playAt
      && !hasSource
    const seekingSameTrack = previousTrack?.id === projection.id
      && previousTrack.assetKey === projection.assetKey
      && projection.seekMs !== undefined
      && (previousTrack.seekMs !== projection.seekMs || previousTrack.playAt !== projection.playAt)
    const samePlayback = (hasSource || Boolean(slot.loading))
      && slot.targetPackageKey === targetPackageKey
      && slot.controlSignature === controlSignature
      && !resumingPausedTrack

    if (!samePlayback || (slot.staleMedia && !hasSource)) {
      const replacedTrack = slot.kind === 'voice' && previousTrack && previousTrack.id !== projection.id && previousTrack.state !== 'stopped'
        ? previousTrack
        : undefined
      // A resumed track goes on with the effects it had.
      const pausedEffects = resumingPausedTrack ? slot.effects : undefined
      if (pausedEffects)
        slot.effects = undefined
      const replaceFadeMs = !resumingPausedTrack
        ? this.resolveActiveOrRemainingFadeMs(slot)
        : 0
      if (!this.destroyed && replaceFadeMs > 0 && slot.startedAt !== undefined && (slot.source || slot.streamSession)) {
        this.retirePlayingSlotWithFade(slot, replaceFadeMs)
      }
      else {
        this.stopSlot(slot, 0, 'replaced', true)
      }
      slot.effects = pausedEffects
      if (replacedTrack && this.projection.voices.some(track => track.id === replacedTrack.id)) {
        const replacedReason = replacedTrack.state === 'stopping' ? 'stopped' : 'interrupted'
        void this.callbacks.emit(
          replacedReason === 'interrupted'
            ? AudioRenderToLogicEvents.INTERRUPTED
            : AudioRenderToLogicEvents.ENDED,
          this.createTrackPayload(replacedTrack, replacedReason),
        )
      }
      return this.startTrackSource(
        projection,
        slot,
        resumingPausedTrack ? slot.offsetSeconds : undefined,
        (resumingPausedTrack && !slot.awaitingFirstStart) || seekingSameTrack,
      )
    }

    slot.currentTrack = projection
    this.applyTrackFx(slot, projection)
    if (slot.loading)
      return slot.loading
    if (slot.pendingStart && this.unlocked)
      this.startSlot(slot, projection)
    return slot.staleMedia ? this.refreshSlotMedia(slot) : undefined
  }

  /** Check a playing track after its asset may have changed, and restart it only when its content did. */
  private async refreshSlotMedia(slot: SlotRuntime): Promise<void> {
    const generation = slot.generation
    const { assetKey, mediaIdentity } = slot
    slot.staleMedia = false
    const assets = this.assets()
    if (mediaIdentity && assets && assetKey && slot.currentTrack) {
      const asset = await getAssetWithTargetPackages(assets, 'audio', assetKey, this.resolveTrackTargetPackageIds(slot.currentTrack))
        .catch(() => undefined)
      if (asset && assetContentIdentity(asset) === mediaIdentity)
        return
    }
    const track = slot.currentTrack
    if (this.destroyed || generation !== slot.generation || !track || (!slot.source && !slot.streamSession))
      return
    // A restart later in the same task may already be on its way for a newer change.
    if (track.state !== 'playing' || slot.stopReason === 'stopped')
      return
    this.stopSlot(slot, 0, 'replaced', true)
    await this.startTrackSource(track, slot)
  }

  private cancelLoad(slot: SlotRuntime): void {
    if (!slot.loading)
      return
    slot.generation += 1
    slot.loading = undefined
    slot.pendingStart = false
  }

  private startTrackSource(
    projection: AudioTrackProjection,
    slot: SlotRuntime,
    resumeOffsetSeconds?: number,
    skipFadeIn = false,
  ): Promise<void> {
    const generation = ++slot.generation
    // Record the track before its media loads, so an advance or skip during
    // decoding still interrupts it and later views only update its effects.
    slot.currentTrack = projection
    slot.assetKey = projection.assetKey
    slot.targetPackageKey = createTargetPackageKey(this.resolveTrackTargetPackageIds(projection))
    slot.controlSignature = this.createControlSignature(projection)
    slot.pendingStart = true
    slot.startedAt = undefined
    slot.stopReason = undefined
    slot.resumeStart = skipFadeIn
    slot.awaitingFirstStart = !skipFadeIn
    slot.offsetSeconds = resumeOffsetSeconds ?? initialOffsetSeconds(projection)
    slot.durationSeconds = undefined
    slot.mediaIdentity = undefined
    slot.staleMedia = false
    slot.fade = undefined
    slot.fxSignatures = {}
    slot.channels = undefined
    if (projection.effects?.length)
      void this.getEffectLoader().load()

    const isCurrent = () => !this.destroyed && generation === slot.generation
    const loading = this.loadTrackSource(projection, slot, generation, isCurrent)
      .catch((error) => {
        if (!isCurrent())
          return
        slot.currentTrack = undefined
        slot.pendingStart = false
        slot.controlSignature = undefined
        void this.callbacks.emit(AudioRenderToLogicEvents.ERROR, {
          message: error instanceof Error ? error.message : `Failed to load audio track "${projection.assetKey}"`,
          error,
          trackId: projection.id,
        })
      })
      .finally(() => {
        if (slot.loading === loading)
          slot.loading = undefined
      })
    slot.loading = loading
    return loading
  }

  private async loadTrackSource(
    projection: AudioTrackProjection,
    slot: SlotRuntime,
    generation: number,
    isCurrent: () => boolean,
  ): Promise<void> {
    const media = await this.loadTrackMedia(
      projection.kind,
      projection.assetKey,
      this.resolveTrackTargetPackageIds(projection),
      () => !isCurrent(),
    )
    if (!media || !isCurrent())
      return

    const stream = media.mode === 'qaa-stream' ? await openQuaAudioWebStream(media.qaaBytes) : undefined
    if (!isCurrent()) {
      stream?.close()
      return
    }

    slot.channels = Math.min(2, stream?.channels ?? (media as { buffer: AudioBuffer }).buffer.numberOfChannels)
    if (slot.effects || slot.currentTrack?.effects?.length) {
      this.syncEffects(slot, slot.currentTrack ?? projection)
      await slot.effects?.prepared()
      if (!isCurrent()) {
        stream?.close()
        return
      }
    }

    const context = this.ensureContext()
    const bus = this.getOrCreateBus(slot.kind, context)
    // Effects may have changed while loading; what decides the playback itself has not.
    const track = slot.currentTrack ?? projection
    const duration = stream ? stream.durationSeconds : (media as { buffer: AudioBuffer }).buffer.duration
    slot.durationSeconds = duration
    slot.mediaIdentity = media.identity
    // BufferSource clamps an offset beyond its buffer rather than preserving
    // the loop phase. A long-running loop must resume at its content position.
    if (track.loop && duration > 0)
      slot.offsetSeconds %= duration

    if (stream) {
      this.applyTrackFx(slot, track)
      this.connectSlotOutputChain(slot, bus)
      slot.streamSession = this.createStreamSession(slot, stream, track, context, generation)
    }
    else {
      const source = context.createBufferSource()
      source.buffer = (media as { buffer: AudioBuffer }).buffer
      source.loop = track.loop ?? false
      source.playbackRate.setValueAtTime(track.playbackRate ?? 1, context.currentTime)
      source.onended = () => this.handleSourceEnded(slot, generation)
      this.applyTrackFx(slot, track)
      this.connectSlotOutputChain(slot, bus)
      source.connect(slot.input)
      slot.source = source
    }

    if (this.unlocked)
      this.startSlot(slot, track)
  }

  private handleSourceEnded(slot: SlotRuntime, generation: number): void {
    if (this.destroyed || generation !== slot.generation)
      return
    slot.source = undefined
    slot.pendingStart = false
    this.finishTrack(slot)
    this.evictBuffersIfNeeded()
  }

  /** Report the end of the slot's track once. */
  private finishTrack(slot: SlotRuntime): void {
    const track = slot.currentTrack
    const reason = slot.stopReason || 'natural'
    if (!track || reason === 'paused')
      return
    this.releaseEffects(slot)
    slot.currentTrack = undefined
    slot.finishedSignature = slot.controlSignature
    void this.callbacks.emit(
      reason === 'interrupted'
        ? AudioRenderToLogicEvents.INTERRUPTED
        : AudioRenderToLogicEvents.ENDED,
      this.createTrackPayload(track, reason),
    )
  }

  private createStreamSession(
    slot: SlotRuntime,
    stream: QuaAudioWebStream,
    projection: AudioTrackProjection,
    context: AudioContext,
    generation: number,
  ): StreamPlaybackSession {
    const scheduledNodes = new Set<AudioBufferSourceNode>()
    const session: StreamPlaybackSession = {
      stream,
      scheduledNodes,
      nextContextTime: 0,
      eofReached: false,
      started: false,
      stopping: false,
      pump: () => {
        if (
          this.destroyed
          || generation !== slot.generation
          || slot.streamSession !== session
          || stream.closed
          || (session.stopping && session.stopAtContextTime === undefined)
        ) {
          return
        }
        while (scheduledNodes.size < 2 && !session.eofReached) {
          if (session.stopAtContextTime !== undefined && session.nextContextTime >= session.stopAtContextTime) {
            break
          }
          let chunk = stream.readChunkAudioBuffer(context)
          if (!chunk) {
            const loop = slot.currentTrack?.loop ?? projection.loop ?? false
            if (loop && stream.totalSamples > 0) {
              stream.seekToSample(0)
              chunk = stream.readChunkAudioBuffer(context)
            }
            if (!chunk) {
              session.eofReached = true
              break
            }
          }
          const node = context.createBufferSource()
          node.buffer = chunk
          node.loop = false
          const rate = Math.max(0.25, slot.playbackRate || 1)
          node.playbackRate.setValueAtTime(rate, context.currentTime)
          node.connect(slot.input)

          const startWhen = Math.max(context.currentTime, session.nextContextTime)
          node.onended = () => {
            try {
              node.disconnect()
            }
            catch {
              // Ignore disconnect errors on ended buffer sources.
            }
            scheduledNodes.delete(node)
            if (slot.source === node) {
              slot.source = scheduledNodes.values().next().value
            }
            if (this.destroyed || generation !== slot.generation || slot.streamSession !== session) {
              return
            }
            const stillFeedingFade = session.stopping
              && session.stopAtContextTime !== undefined
              && session.nextContextTime < session.stopAtContextTime
            if ((!session.stopping || stillFeedingFade) && !session.eofReached) {
              session.pump()
            }
            if (scheduledNodes.size === 0 && (session.eofReached || session.stopping)) {
              session.close()
              slot.streamSession = undefined
              slot.source = undefined
              slot.pendingStart = false
              this.finishTrack(slot)
            }
          }

          try {
            node.start(startWhen, 0)
            if (session.stopAtContextTime !== undefined) {
              node.stop(session.stopAtContextTime)
            }
            scheduledNodes.add(node)
            if (!slot.source) {
              slot.source = node
            }
            session.nextContextTime = startWhen + chunk.duration / rate
          }
          catch {
            try {
              node.disconnect()
            }
            catch {}
            break
          }
        }
      },
      rescheduleFromOffset: (now, offsetSeconds, rate, loop) => {
        if (stream.closed || session.stopping) {
          return
        }
        for (const node of [...scheduledNodes]) {
          node.onended = null
          try {
            node.stop()
          }
          catch {}
          try {
            node.disconnect()
          }
          catch {}
        }
        scheduledNodes.clear()
        slot.source = undefined
        const duration = stream.durationSeconds
        const normalizedOffset = loop && duration > 0 ? offsetSeconds % duration : Math.min(offsetSeconds, duration || offsetSeconds)
        stream.seekSeconds(normalizedOffset)
        slot.playbackRate = rate
        session.eofReached = false
        session.nextContextTime = now
        session.pump()
      },
      stopAllNodes: (when) => {
        if (when !== undefined) {
          session.stopping = true
          session.stopAtContextTime = when
          for (const node of scheduledNodes) {
            try {
              node.stop(when)
            }
            catch {}
          }
          if (session.started && !session.eofReached && session.nextContextTime < when) {
            session.pump()
          }
          return
        }
        for (const node of [...scheduledNodes]) {
          node.onended = null
          try {
            node.stop()
          }
          catch {}
          try {
            node.disconnect()
          }
          catch {}
        }
        scheduledNodes.clear()
        slot.source = undefined
      },
      close: () => {
        session.stopAllNodes()
        stream.close()
      },
    }
    return session
  }

  private startSlot(slot: SlotRuntime, projection: AudioTrackProjection): void {
    if ((!slot.source && !slot.streamSession) || slot.currentTrack?.id !== projection.id) {
      return
    }

    const now = this.ensureContext().currentTime
    const startDelaySeconds = Math.max(0, (projection.playAt ?? Date.now()) - Date.now()) / 1000
    const startAt = now + startDelaySeconds
    const gainNode = slot.gainNode.gain
    const targetGain = dbToGain(projection.gainDb ?? 0)

    gainNode.cancelScheduledValues(now)
    if (!slot.resumeStart && (projection.fadeInMs ?? 0) > 0) {
      this.rampSlotGain(slot, { from: 0, to: targetGain, startAt, endAt: startAt + projection.fadeInMs! / 1000 })
    }
    else {
      slot.fade = undefined
      gainNode.setValueAtTime(targetGain, startAt)
    }

    this.scheduleAutomation(gainNode, projection.automation || [])
    if (slot.streamSession) {
      try {
        slot.streamSession.stream.seekSeconds(slot.offsetSeconds)
        slot.streamSession.nextContextTime = startAt
        slot.streamSession.started = true
        slot.streamSession.eofReached = false
        slot.streamSession.pump()
        slot.pendingStart = false
        slot.startedAt = startAt
        slot.resumeStart = false
        slot.awaitingFirstStart = false
        slot.effects?.play(startAt, this.playbackEnd(slot))
      }
      catch {
        // Ignore races with rapid restarts.
      }
      return
    }

    try {
      slot.source!.start(startAt, slot.offsetSeconds)
      slot.pendingStart = false
      slot.startedAt = startAt
      slot.resumeStart = false
      slot.awaitingFirstStart = false
      slot.effects?.play(startAt, this.playbackEnd(slot))
    }
    catch {
      // Ignore races with rapid restarts.
    }
  }

  private positionSeconds(slot: SlotRuntime, now: number): number {
    return slot.offsetSeconds + (slot.startedAt === undefined ? 0 : Math.max(0, now - slot.startedAt) * slot.playbackRate)
  }

  /** Time of the audio clock at which the source runs out. A loop has none. */
  private playbackEnd(slot: SlotRuntime): number | undefined {
    if (slot.startedAt === undefined || !slot.durationSeconds || slot.currentTrack?.loop)
      return undefined
    return slot.startedAt + Math.max(0, slot.durationSeconds - slot.offsetSeconds) / slot.playbackRate
  }

  private pauseSlot(slot: SlotRuntime, projection: AudioTrackProjection): void {
    if (!slot.source && !slot.streamSession) {
      return
    }

    const context = this.ensureContext()
    const elapsed = this.positionSeconds(slot, context.currentTime)
    slot.offsetSeconds = elapsed
    slot.stopReason = 'paused'
    slot.pendingStart = false
    slot.generation += 1
    slot.effects?.stop(context.currentTime)

    if (slot.streamSession) {
      slot.streamSession.close()
      slot.streamSession = undefined
    }
    else if (slot.source) {
      try {
        slot.source.stop()
      }
      catch {
        // Ignore stop races.
      }
    }

    slot.source = undefined
    slot.currentTrack = projection
    slot.startedAt = undefined
  }

  private stopSlot(slot: SlotRuntime | undefined, fadeOutMs = 0, reason = 'stopped', clearTrack = false): void {
    if (!slot) {
      return
    }

    slot.stopReason = reason
    slot.pendingStart = false
    if (clearTrack) {
      slot.generation += 1
      slot.loading = undefined
    }

    if (slot.source || slot.streamSession) {
      if (slot.startedAt === undefined) {
        slot.fade = undefined
        if (slot.streamSession) {
          slot.streamSession.close()
          slot.streamSession = undefined
        }
        if (slot.source) {
          slot.source.onended = null
          try {
            slot.source.disconnect()
          }
          catch {}
          slot.source = undefined
        }
        if (!clearTrack) {
          this.finishTrack(slot)
          this.evictBuffersIfNeeded()
          return
        }
      }
      else {
        const now = this.ensureContext().currentTime
        if (fadeOutMs > 0 && !clearTrack) {
          const endAt = now + fadeOutMs / 1000
          const from = gainAt(slot, now)
          slot.gainNode.gain.cancelScheduledValues(now)
          this.rampSlotGain(slot, { from, to: 0, startAt: now, endAt })
          slot.effects?.stop(endAt)
          // Schedule against the same audio clock as the envelope. A JS timer
          // reading slot.source later can stop a replacement after a fast jump.
          if (slot.streamSession)
            slot.streamSession.stopAllNodes(endAt)
          else
            stopSource(slot.source, endAt)
          return
        }

        // The source stops anyway. The echo of an effect still has to get through the gain.
        const level = slot.effects?.nodes.length ? gainAt(slot, now) : 0
        slot.fade = undefined
        slot.gainNode.gain.cancelScheduledValues(now)
        slot.gainNode.gain.setValueAtTime(level, now)
        slot.effects?.stop(now)
        if (slot.streamSession) {
          slot.streamSession.close()
          slot.streamSession = undefined
          slot.source = undefined
          // Closing a stream silences its nodes, so no ended event will follow.
          if (!clearTrack)
            this.finishTrack(slot)
        }
        else {
          stopSource(slot.source)
          // Only a source that still owns the slot reports its own end.
          if (clearTrack)
            slot.source = undefined
        }
      }
    }

    if (clearTrack) {
      this.releaseEffects(slot)
      slot.currentTrack = undefined
      this.evictBuffersIfNeeded()
    }
  }

  private resolveSlotRetireFadeMs(slot: SlotRuntime, explicitFadeOutMs?: number): number {
    if (explicitFadeOutMs !== undefined && Number.isFinite(explicitFadeOutMs)) {
      return Math.max(0, explicitFadeOutMs)
    }
    if (slot.currentTrack?.fadeOutMs !== undefined && Number.isFinite(slot.currentTrack.fadeOutMs)) {
      return Math.max(0, slot.currentTrack.fadeOutMs)
    }
    if (slot.kind === 'voice' && !slot.effects?.nodes.length) {
      return DEFAULT_VOICE_INTERRUPT_FADE_MS
    }
    return 0
  }

  private resolveActiveOrRemainingFadeMs(slot: SlotRuntime, explicitFadeOutMs?: number): number {
    if (slot.stopReason === 'stopped' && slot.fade && this.context) {
      const remainingSeconds = slot.fade.endAt - this.context.currentTime
      return remainingSeconds > 0 ? remainingSeconds * 1000 : 0
    }
    return this.resolveSlotRetireFadeMs(slot, explicitFadeOutMs)
  }

  /**
   * Detach a playing source and its gain/spatial/effects chain onto a transient retiring
   * graph that linearly fades to 0 over `fadeOutMs`, leaving `slot` clean for immediate reuse.
   */
  private retirePlayingSlotWithFade(slot: SlotRuntime, fadeOutMs: number): void {
    const context = this.ensureContext()
    const now = context.currentTime
    const endAt = now + Math.max(1, fadeOutMs) / 1000
    const from = gainAt(slot, now)

    const detachedSource = slot.source
    const detachedStream = slot.streamSession
    const detachedInput = slot.input
    const detachedEqNodes = slot.eqNodes
    const detachedEffects = slot.effects
    const detachedGain = slot.gainNode
    const detachedPanner = slot.pannerNode
    const detachedSpatialNodes = slot.spatialNodes

    // Re-equip the slot with fresh nodes before scheduling anything on the detached chain.
    slot.generation += 1
    slot.loading = undefined
    slot.pendingStart = false
    slot.startedAt = undefined
    slot.stopReason = undefined
    slot.source = undefined
    slot.streamSession = undefined
    slot.currentTrack = undefined
    slot.effects = undefined
    slot.input = context.createGain()
    slot.eqNodes = []
    slot.gainNode = context.createGain()
    slot.pannerNode = undefined
    slot.spatialNodes = undefined
    slot.resolvedSpatial = undefined
    slot.fade = undefined
    slot.fxSignatures = {}
    this.connectSlotOutputChain(slot, this.getOrCreateBus(slot.kind, context))

    let cleaned = false
    const disconnectAll = () => {
      const nodes = [
        detachedInput,
        ...detachedEqNodes,
        ...(detachedEffects?.nodes ?? []),
        detachedGain,
        detachedPanner,
        ...(detachedSpatialNodes?.tone ?? []),
        detachedSpatialNodes?.roomSend,
      ]
      for (const node of nodes) {
        try {
          node?.disconnect()
        }
        catch {}
      }
    }

    const retiring: RetiringAudioChain = {
      endAt,
      stopImmediately: () => {
        if (cleaned)
          return
        cleaned = true
        this.retiringChains.delete(retiring)
        if (detachedStream) {
          detachedStream.close()
        }
        if (detachedSource) {
          detachedSource.onended = null
          stopSource(detachedSource)
        }
        if (detachedEffects) {
          detachedEffects.release(() => {})
        }
        disconnectAll()
      },
    }
    this.retiringChains.add(retiring)
    this.evictBuffersIfNeeded()

    const finishRetiring = () => {
      if (cleaned)
        return
      cleaned = true
      this.retiringChains.delete(retiring)
      detachedStream?.close()
      if (detachedEffects && detachedEffects.nodes.length > 0 && !this.destroyed) {
        detachedEffects.release(() => {
          disconnectAll()
          this.evictBuffersIfNeeded()
        })
      }
      else {
        detachedEffects?.release(() => {})
        disconnectAll()
        this.evictBuffersIfNeeded()
      }
    }

    detachedGain.gain.cancelScheduledValues(now)
    detachedGain.gain.setValueAtTime(from, now)
    detachedGain.gain.linearRampToValueAtTime(0, endAt)
    detachedEffects?.stop(endAt)

    if (detachedStream) {
      for (const node of detachedStream.scheduledNodes) {
        const previousEnded = node.onended
        node.onended = (event) => {
          previousEnded?.call(node, event)
          if (detachedStream.scheduledNodes.size === 0) {
            finishRetiring()
          }
        }
      }
      detachedStream.stopAllNodes(endAt)
      if (detachedStream.scheduledNodes.size === 0) {
        finishRetiring()
      }
    }
    else if (detachedSource) {
      detachedSource.onended = () => {
        finishRetiring()
      }
      stopSource(detachedSource, endAt)
    }
    else {
      finishRetiring()
    }
  }

  private pruneElapsedRetiringChains(now: number): void {
    for (const retiring of [...this.retiringChains]) {
      if (now >= retiring.endAt) {
        retiring.stopImmediately()
      }
    }
  }

  private rampSlotGain(slot: SlotRuntime, fade: GainFade): void {
    slot.fade = fade
    slot.gainNode.gain.setValueAtTime(fade.from, fade.startAt)
    slot.gainNode.gain.linearRampToValueAtTime(fade.to, fade.endAt)
  }

  private syncListener(context: AudioContext, listenerProjection?: AudioSpatialListenerProjection): void {
    const listener = context.listener
    if (!listener) {
      return
    }
    const resolved = resolveAudioListener(listenerProjection)
    const now = context.currentTime
    if (listener.positionX && listener.positionY && listener.positionZ) {
      listener.positionX.setValueAtTime(resolved.positionX, now)
      listener.positionY.setValueAtTime(resolved.positionY, now)
      listener.positionZ.setValueAtTime(resolved.positionZ, now)
    }
    else if (typeof (listener as AudioListener & { setPosition?: (x: number, y: number, z: number) => void }).setPosition === 'function') {
      (listener as AudioListener & { setPosition: (x: number, y: number, z: number) => void }).setPosition(
        resolved.positionX,
        resolved.positionY,
        resolved.positionZ,
      )
    }
    if (listener.forwardX && listener.forwardY && listener.forwardZ && listener.upX && listener.upY && listener.upZ) {
      listener.forwardX.setValueAtTime(resolved.forwardX, now)
      listener.forwardY.setValueAtTime(resolved.forwardY, now)
      listener.forwardZ.setValueAtTime(resolved.forwardZ, now)
      listener.upX.setValueAtTime(resolved.upX, now)
      listener.upY.setValueAtTime(resolved.upY, now)
      listener.upZ.setValueAtTime(resolved.upZ, now)
    }
    else if (typeof (listener as AudioListener & { setOrientation?: (fx: number, fy: number, fz: number, ux: number, uy: number, uz: number) => void }).setOrientation === 'function') {
      (listener as AudioListener & { setOrientation: (fx: number, fy: number, fz: number, ux: number, uy: number, uz: number) => void }).setOrientation(
        resolved.forwardX,
        resolved.forwardY,
        resolved.forwardZ,
        resolved.upX,
        resolved.upY,
        resolved.upZ,
      )
    }
  }

  private getEffectLoader(): AudioEffectLoader {
    this.effectLoader ??= new AudioEffectLoader(this.ensureContext(), this.options.effectsWorkletUrl)
    return this.effectLoader
  }

  private syncEffects(slot: SlotRuntime, track: AudioTrackProjection): void {
    const states = track.effects ?? []
    if (!slot.effects) {
      const loader = this.getEffectLoader()
      if (!states.length || loader.isUnavailable)
        return
      const effects: TrackEffects = new TrackEffects(
        this.ensureContext(),
        loader,
        { channels: slot.channels ?? 2, seed: hashAudioName(track.id) },
        () => {
          if (slot.effects === effects)
            this.connectSlotOutputChain(slot, this.getOrCreateBus(slot.kind, this.ensureContext()))
        },
      )
      slot.effects = effects
      if (slot.startedAt !== undefined)
        effects.play(slot.startedAt, this.playbackEnd(slot))
    }
    slot.effects.sync(states, track.automation ?? [])
  }

  /** Leave the nodes of a finished playback to its echoes, and give the slot new ones. */
  private releaseEffects(slot: SlotRuntime): void {
    const { effects, input, eqNodes, gainNode, pannerNode, spatialNodes } = slot
    if (!effects)
      return
    slot.effects = undefined
    const effectNodes = effects.nodes
    if (!effectNodes.length || this.destroyed) {
      effects.release(() => {})
      return
    }
    const context = this.ensureContext()
    slot.input = context.createGain()
    slot.eqNodes = []
    slot.gainNode = context.createGain()
    slot.pannerNode = undefined
    slot.spatialNodes = undefined
    slot.resolvedSpatial = undefined
    slot.fade = undefined
    slot.fxSignatures = {}
    effects.release(() => {
      const nodes = [input, ...eqNodes, ...effectNodes, gainNode, pannerNode, ...spatialNodes?.tone ?? [], spatialNodes?.roomSend]
      nodes.forEach(node => node?.disconnect())
    })
  }

  private connectSlotOutputChain(slot: SlotRuntime, bus: BusRuntime): void {
    const track = [slot.input, ...slot.eqNodes, ...slot.effects?.nodes ?? [], slot.gainNode]
    track.forEach(node => node.disconnect())
    slot.pannerNode?.disconnect()
    slot.spatialNodes?.tone.forEach(node => node.disconnect())
    slot.spatialNodes?.roomSend.disconnect()
    const { pannerNode, resolvedSpatial, spatialNodes } = slot
    if (!resolvedSpatial?.enabled || !pannerNode || !spatialNodes) {
      connectChain([...track, bus.input])
      return
    }
    connectChain([...track, ...spatialNodes.tone, pannerNode, bus.input])
    const room = resolvedSpatial.room && this.enterRoom(bus, resolvedSpatial.room)
    if (room)
      connectChain([slot.gainNode, spatialNodes.roomSend, room])
  }

  private enterRoom(bus: BusRuntime, room: ResolvedAudioRoomState): ConvolverNode | undefined {
    const space = roomSpace(room)
    if (bus.room?.space === space)
      return bus.room.convolver
    const context = this.ensureContext()
    if (typeof context.createConvolver !== 'function')
      return undefined
    if (this.roomImpulse?.space !== space)
      this.roomImpulse = { space, buffer: createRoomImpulse(context, room) }
    const convolver = context.createConvolver()
    // The response already has its level; this must be set before the buffer.
    convolver.normalize = false
    convolver.buffer = this.roomImpulse.buffer
    convolver.connect(bus.input)
    bus.leavingRoom?.convolver.disconnect()
    bus.leavingRoom = bus.room
    bus.room = { space, convolver }
    return convolver
  }

  /**
   * Apply the effects that differ from what the slot already plays. Touching an
   * unchanged one would cut its fade short or restart its automation.
   */
  private applyTrackFx(slot: SlotRuntime, projection: AudioTrackProjection): void {
    const next = this.createFxSignatures(projection)
    const changed = (part: TrackFxPart) => slot.fxSignatures[part] !== next[part]
    if (!changed('gain') && !changed('rate') && !changed('eq') && !changed('effects') && !changed('spatial'))
      return
    const context = this.ensureContext()
    const now = context.currentTime
    const automation = projection.automation || []

    if (changed('gain')) {
      this.applySlotGain(slot, dbToGain(projection.gainDb ?? 0), now)
      this.scheduleAutomation(slot.gainNode.gain, automation)
    }
    if (changed('rate'))
      this.applySlotRate(slot, projection, now)
    if (changed('eq')) {
      this.applyEqChain(slot.eqNodes, projection.eq || [])
      this.scheduleAutomationChain(slot.eqNodes, automation)
    }
    if (changed('spatial')) {
      this.applySpatialNode(slot, projection, context)
      if (slot.pannerNode && slot.resolvedSpatial?.enabled)
        this.scheduleSpatialAutomation(slot.pannerNode, automation)
    }
    if ((changed('eq') || changed('spatial')) && (slot.streamSession || slot.source))
      this.connectSlotOutputChain(slot, this.getOrCreateBus(projection.kind, context))
    if (changed('effects')) {
      // While the media loads, its channels are unknown; the end of loading comes back here.
      if (slot.channels === undefined)
        next.effects = slot.fxSignatures.effects
      else
        this.syncEffects(slot, projection)
    }
    slot.fxSignatures = next
  }

  private applySlotGain(slot: SlotRuntime, gain: number, now: number): void {
    const fade = slot.fade
    const param = slot.gainNode.gain
    if (fade && now < fade.endAt) {
      // A track on its way out stays on its way out.
      if (slot.stopReason === 'stopped')
        return
      const from = gainAt(slot, now)
      param.cancelScheduledValues(now)
      this.rampSlotGain(slot, { from, to: gain, startAt: Math.max(now, fade.startAt), endAt: fade.endAt })
      return
    }
    slot.fade = undefined
    param.cancelScheduledValues(now)
    param.setValueAtTime(gain, now)
  }

  private applySlotRate(slot: SlotRuntime, projection: AudioTrackProjection, now: number): void {
    const rate = projection.playbackRate ?? 1
    const rateChanged = slot.playbackRate !== rate
    if (rateChanged) {
      slot.offsetSeconds = this.positionSeconds(slot, now)
      if (slot.startedAt !== undefined)
        slot.startedAt = Math.max(now, slot.startedAt)
      slot.playbackRate = rate
      if (slot.startedAt !== undefined && slot.stopReason !== 'stopped')
        slot.effects?.play(slot.startedAt, this.playbackEnd(slot))
    }
    if (slot.streamSession) {
      if (rateChanged && slot.streamSession.started && slot.startedAt !== undefined && now >= slot.startedAt) {
        slot.streamSession.rescheduleFromOffset(now, slot.offsetSeconds, rate, projection.loop ?? false)
      }
    }
    else {
      slot.source?.playbackRate.setValueAtTime(rate, now)
    }
  }

  private applySpatialNode(slot: SlotRuntime, projection: AudioTrackProjection, context: AudioContext): void {
    const resolved = resolveAudioSpatial(projection.spatial, {
      fallbackCharacterId: projection.characterId,
      outputProfile: this.projection.spatialOutputProfile,
      room: this.projection.room,
    })
    slot.resolvedSpatial = resolved
    if (!resolved?.enabled) {
      slot.pannerNode?.disconnect()
      return
    }
    if (!slot.pannerNode && typeof context.createPanner === 'function') {
      slot.pannerNode = context.createPanner()
    }
    const panner = slot.pannerNode
    if (!panner) {
      return
    }
    const now = context.currentTime
    slot.spatialNodes ??= createSpatialNodes(context)
    updateSpatialNodes(slot.spatialNodes, resolved, resolveAudioListener(this.projection.listener), now)
    panner.panningModel = resolved.panningModel === 'hrtf' ? 'HRTF' : 'equalpower'
    panner.distanceModel = resolved.distanceModel
    panner.refDistance = resolved.refDistance
    panner.maxDistance = resolved.maxDistance
    panner.rolloffFactor = resolved.rolloffFactor
    panner.coneInnerAngle = resolved.coneInnerAngle
    panner.coneOuterAngle = resolved.coneOuterAngle
    panner.coneOuterGain = resolved.coneOuterGain
    if (panner.positionX && panner.positionY && panner.positionZ) {
      panner.positionX.setValueAtTime(resolved.x, now)
      panner.positionY.setValueAtTime(resolved.y, now)
      panner.positionZ.setValueAtTime(resolved.z, now)
    }
    else if (typeof (panner as PannerNode & { setPosition?: (x: number, y: number, z: number) => void }).setPosition === 'function') {
      (panner as PannerNode & { setPosition: (x: number, y: number, z: number) => void }).setPosition(resolved.x, resolved.y, resolved.z)
    }
    if (panner.orientationX && panner.orientationY && panner.orientationZ) {
      panner.orientationX.setValueAtTime(resolved.orientationX, now)
      panner.orientationY.setValueAtTime(resolved.orientationY, now)
      panner.orientationZ.setValueAtTime(resolved.orientationZ, now)
    }
    else if (typeof (panner as PannerNode & { setOrientation?: (x: number, y: number, z: number) => void }).setOrientation === 'function') {
      (panner as PannerNode & { setOrientation: (x: number, y: number, z: number) => void }).setOrientation(
        resolved.orientationX,
        resolved.orientationY,
        resolved.orientationZ,
      )
    }
  }

  private scheduleSpatialAutomation(panner: PannerNode, automation: readonly AudioAutomationProjection[]): void {
    const now = this.ensureContext().currentTime
    for (const item of automation) {
      const param = item.propertyPath === 'spatial.x'
        ? panner.positionX
        : item.propertyPath === 'spatial.y'
          ? panner.positionY
          : item.propertyPath === 'spatial.z'
            ? panner.positionZ
            : undefined
      if (param) {
        this.scheduleParamCurve(param, item, now, false)
      }
    }
  }

  private applyGainAutomation(param: AudioParam, gainDb = 0): void {
    const now = this.ensureContext().currentTime
    param.cancelScheduledValues(now)
    param.setValueAtTime(dbToGain(gainDb), now)
  }

  private applyEqChain(filters: BiquadFilterNode[], bands: readonly AudioEqBand[]): void {
    const context = this.ensureContext()
    ensureFilterCount(filters, bands.length, () => context.createBiquadFilter())

    bands.forEach((band, index) => {
      const filter = filters[index]
      filter.type = band.type || 'peaking'
      filter.frequency.setValueAtTime(band.frequency, context.currentTime)
      filter.gain.setValueAtTime(band.gainDb ?? 0, context.currentTime)
      filter.Q.setValueAtTime(band.q ?? 1, context.currentTime)
      filter.detune.setValueAtTime(band.detune ?? 0, context.currentTime)
    })

    for (let index = bands.length; index < filters.length; index++) {
      filters[index].disconnect()
    }
    filters.length = bands.length
  }

  private scheduleAutomation(param: AudioParam, automation: readonly AudioAutomationProjection[]): void {
    if (automation.length === 0) {
      return
    }

    const now = this.ensureContext().currentTime
    for (const item of automation) {
      if (item.propertyPath !== 'gainDb') {
        continue
      }

      this.scheduleParamCurve(param, item, now, true)
    }
  }

  private scheduleAutomationChain(filters: BiquadFilterNode[], automation: readonly AudioAutomationProjection[]): void {
    for (const item of automation) {
      const match = item.propertyPath.match(/^eq\[(\d+)\]\.(gainDb|frequency|q|detune)$/)
      if (!match) {
        continue
      }

      const index = Number(match[1])
      const property = match[2]
      const filter = filters[index]
      if (!filter) {
        continue
      }

      const param = property === 'gainDb'
        ? filter.gain
        : property === 'q'
          ? filter.Q
          : property === 'frequency' ? filter.frequency : filter.detune
      this.scheduleParamCurve(param, item, this.ensureContext().currentTime, false)
    }
  }

  private scheduleParamCurve(param: AudioParam, item: AudioAutomationProjection, now: number, gain: boolean): void {
    const points = item.curve.points
    if (!points.length)
      return
    const value = (number: number) => gain ? dbToGain(number) : number
    param.cancelScheduledValues(now)
    param.setValueAtTime(value(points[0].value), now + points[0].at / 1000)
    for (let index = 1; index < points.length; index++) {
      const point = points[index]
      param.linearRampToValueAtTime(value(point.value), now + point.at / 1000)
    }
  }

  private async loadTrackMedia(
    kind: AudioTrackProjection['kind'],
    assetKey: string,
    targetPackageIds?: WebAssetTargetPackageId,
    isStale?: () => boolean,
  ): Promise<TrackMedia | null> {
    const cacheKey = `${assetKey}::${createTargetPackageKey(targetPackageIds)}`
    const cached = this.useCachedBuffer(cacheKey, kind)
    if (cached)
      return { mode: 'buffer', buffer: await cached.promise, identity: cached.identity }

    const assets = this.assets()
    if (!assets) {
      throw new Error('Audio runtime requires assets access.')
    }

    const epoch = this.assetEpoch
    const asset = await getAssetWithTargetPackages(assets, 'audio', assetKey, targetPackageIds)
    if (this.destroyed || isStale?.()) {
      return null
    }
    const context = this.ensureContext()
    const identity = assetContentIdentity(asset)

    // Long standalone `.qaa` tracks (e.g. >= 15s BGM / ambient) use O(1)-memory cluster streaming
    // instead of decoding full-track multi-dozen-MiB AudioBuffers into WASM & bufferCache.
    if (isQuaAudio(asset.data) && typeof context.createBuffer === 'function') {
      const header = inspectQuaAudio(asset.data)
      if (header.durationSeconds >= STREAMING_QAA_THRESHOLD_SECONDS) {
        return {
          mode: 'qaa-stream',
          qaaBytes: asset.data,
          durationSeconds: header.durationSeconds,
          identity,
        }
      }
    }

    // Re-check cache in case a concurrent request populated it while `getAssetWithTargetPackages` awaited.
    const concurrentCached = this.useCachedBuffer(cacheKey, kind)
    if (concurrentCached)
      return { mode: 'buffer', buffer: await concurrentCached.promise, identity: concurrentCached.identity }

    const promise = (async () => {
      if (isQuaAudioPayload(asset.data)) {
        return await decodeQuaAudioToAudioBuffer(context, asset.data, async (bankDataName) => {
          const bankKey = `${bankDataName}::${createTargetPackageKey(targetPackageIds)}`
          let bankPromise = this.solidBankCache.get(bankKey)
          if (bankPromise) {
            this.touchSolidBankCache(bankKey, bankPromise)
          }
          else {
            bankPromise = getAssetWithTargetPackages(assets, 'data', bankDataName, targetPackageIds)
              .then((bankAsset) => {
                if (this.solidBankCache.get(bankKey) === bankPromise) {
                  this.solidBankResolved.set(bankKey, bankAsset.data)
                  this.evictSolidBanksIfNeeded(bankKey)
                }
                return bankAsset.data
              })
            this.solidBankCache.set(bankKey, bankPromise)
            bankPromise.catch(() => {
              if (this.solidBankCache.get(bankKey) === bankPromise) {
                this.evictSolidBankEntry(bankKey)
              }
            })
          }
          return await bankPromise
        })
      }
      const bytes = asset.data.buffer.slice(
        asset.data.byteOffset,
        asset.data.byteOffset + asset.data.byteLength,
      ) as ArrayBuffer
      return await context.decodeAudioData(bytes)
    })()

    // An asset change during the read means these bytes may already be outdated:
    // fine for this playback, which is checked again, but not for later ones.
    if (epoch !== this.assetEpoch)
      return { mode: 'buffer', buffer: await promise, identity }

    const entry: CachedBuffer = { promise, assetKey, kind, bytes: 0, identity }
    this.bufferCache.set(cacheKey, entry)
    try {
      const buffer = await promise
      if (this.bufferCache.get(cacheKey) === entry) {
        const channels = typeof buffer?.numberOfChannels === 'number' ? buffer.numberOfChannels : 2
        const length = typeof buffer?.length === 'number'
          ? buffer.length
          : Math.round((buffer?.duration ?? 0) * (context.sampleRate || 48000))
        entry.bytes = Math.max(0, length * channels * 4)
        this.evictBuffersIfNeeded(cacheKey)
      }
      return { mode: 'buffer', buffer, identity }
    }
    catch (error) {
      if (this.bufferCache.get(cacheKey) === entry)
        this.bufferCache.delete(cacheKey)
      throw error
    }
  }

  /** A cache hit becomes the most recently used entry. */
  private useCachedBuffer(key: string, kind: AudioTrackProjection['kind']): CachedBuffer | undefined {
    const cached = this.bufferCache.get(key)
    if (!cached)
      return undefined
    if (kind === 'sfx')
      cached.kind = 'sfx'
    this.bufferCache.delete(key)
    this.bufferCache.set(key, cached)
    return cached
  }

  private touchSolidBankCache(key: string, promise: Promise<Uint8Array>): void {
    this.solidBankCache.delete(key)
    this.solidBankCache.set(key, promise)
    const resolved = this.solidBankResolved.get(key)
    if (resolved !== undefined) {
      this.solidBankResolved.delete(key)
      this.solidBankResolved.set(key, resolved)
    }
  }

  private evictBuffersIfNeeded(pinnedKey?: string): void {
    const activeKeys = new Set<string>()
    if (pinnedKey) {
      activeKeys.add(pinnedKey)
    }
    for (const slot of this.getAllSlots()) {
      if (slot.currentTrack && slot.currentTrack.state !== 'stopped' && slot.assetKey) {
        activeKeys.add(`${slot.assetKey}::${slot.targetPackageKey ?? ''}`)
      }
    }

    const idleVoiceKeys: string[] = []
    let idleVoiceBytes = 0
    const idleSfxKeys: string[] = []
    let idleSfxBytes = 0
    const idleMusicKeys: string[] = []
    let idleMusicBytes = 0

    for (const [key, { bytes: size, kind }] of this.bufferCache) {
      if (activeKeys.has(key)) {
        continue
      }
      if (kind === 'voice') {
        idleVoiceKeys.push(key)
        idleVoiceBytes += size
      }
      else if (kind === 'sfx') {
        idleSfxKeys.push(key)
        idleSfxBytes += size
      }
      else {
        idleMusicKeys.push(key)
        idleMusicBytes += size
      }
    }

    // 1. One-shot dialogue voices: keep at most 2 recent idle buffers (capped at 8 MiB)
    // so historical voice lines never accumulate to 64 MiB or evict reusable SFX.
    while (
      idleVoiceKeys.length > MAX_VOICE_IDLE_BUFFERS
      || (idleVoiceKeys.length > 0 && idleVoiceBytes > MAX_VOICE_IDLE_CACHE_BYTES)
    ) {
      const victim = idleVoiceKeys.shift()!
      idleVoiceBytes -= this.deleteBufferCacheEntry(victim)
    }

    // 2. Reusable SFX pool: isolated 16 MiB idle budget, unaffected by BGM size or voice count.
    while (idleSfxKeys.length > 0 && idleSfxBytes > MAX_SFX_BUFFER_CACHE_BYTES) {
      const victim = idleSfxKeys.shift()!
      idleSfxBytes -= this.deleteBufferCacheEntry(victim)
    }

    // 3. Non-streamed BGM / ambient idle pool: isolated 32 MiB idle budget.
    while (idleMusicKeys.length > 0 && idleMusicBytes > MAX_MUSIC_BUFFER_CACHE_BYTES) {
      const victim = idleMusicKeys.shift()!
      idleMusicBytes -= this.deleteBufferCacheEntry(victim)
    }
  }

  private deleteBufferCacheEntry(key: string): number {
    const size = this.bufferCache.get(key)?.bytes ?? 0
    this.bufferCache.delete(key)
    return size
  }

  private evictSolidBanksIfNeeded(pinnedKey: string): void {
    let totalBytes = 0
    for (const bytes of this.solidBankResolved.values()) {
      totalBytes += bytes.byteLength
    }
    if (totalBytes <= MAX_SOLID_BANK_CACHE_BYTES || this.solidBankCache.size <= 1) {
      return
    }
    for (const key of [...this.solidBankCache.keys()]) {
      if (totalBytes <= MAX_SOLID_BANK_CACHE_BYTES || this.solidBankCache.size <= 1) {
        break
      }
      if (key === pinnedKey) {
        continue
      }
      totalBytes -= this.solidBankResolved.get(key)?.byteLength ?? 0
      this.evictSolidBankEntry(key)
    }
  }

  private evictSolidBankEntry(key: string): void {
    this.solidBankCache.delete(key)
    const resolved = this.solidBankResolved.get(key)
    if (resolved) {
      this.solidBankResolved.delete(key)
      void unmountSolidBank(resolved).catch(() => {})
    }
  }

  private clearSolidBankCache(): void {
    for (const bytes of this.solidBankResolved.values()) {
      void unmountSolidBank(bytes).catch(() => {})
    }
    this.solidBankCache.clear()
    this.solidBankResolved.clear()
  }

  private getOrCreateBus(busId: AudioBusId, context: AudioContext): BusRuntime {
    if (busId === 'master') {
      throw new Error('Master bus is represented by the master gain node.')
    }

    const existing = this.buses[busId]
    if (existing) {
      return existing
    }

    const input = context.createGain()
    const gainNode = context.createGain()
    const bus: BusRuntime = {
      input,
      eqNodes: [],
      gainNode,
    }
    this.buses[busId] = bus
    this.connectBusChain(bus)
    return bus
  }

  private createSlot(kind: AudioTrackProjection['kind'], context: AudioContext, bus: BusRuntime): SlotRuntime {
    const slot: SlotRuntime = {
      kind,
      input: context.createGain(),
      eqNodes: [],
      gainNode: context.createGain(),
      fxSignatures: {},
      offsetSeconds: 0,
      playbackRate: 1,
      generation: 0,
    }
    this.connectSlotOutputChain(slot, bus)
    return slot
  }

  private connectBusChain(bus: BusRuntime): void {
    bus.input.disconnect()
    bus.eqNodes.forEach(node => node.disconnect())
    bus.gainNode.disconnect()
    connectChain([bus.input, ...bus.eqNodes, bus.gainNode, this.masterGain || this.ensureContext().destination])
  }

  private connectMasterChain(): void {
    if (!this.masterGain) {
      return
    }

    this.masterGain.disconnect()
    this.masterEqNodes.forEach(node => node.disconnect())
    this.outputMeter?.disconnect()
    connectChain([this.masterGain, ...this.masterEqNodes, ...(this.outputMeter ? [this.outputMeter] : []), this.ensureContext().destination])
  }

  private createControlSignature(track: AudioTrackProjection): string {
    return JSON.stringify({
      id: track.id,
      assetKey: track.assetKey,
      state: track.state,
      loop: track.loop ?? false,
      seekMs: track.seekMs ?? 0,
      offsetMs: track.offsetMs ?? 0,
      playAt: track.playAt ?? 0,
      chapterId: track.chapterId,
      lineId: track.lineId,
    })
  }

  private createFxSignatures(track: AudioTrackProjection): Partial<Record<TrackFxPart, string>> {
    const automation = (matches: (path: string) => boolean) => (track.automation || []).filter(item => matches(item.propertyPath))
    return {
      gain: JSON.stringify([track.gainDb ?? 0, automation(path => path === 'gainDb')]),
      rate: String(track.playbackRate ?? 1),
      eq: JSON.stringify([track.eq || [], automation(path => path.startsWith('eq['))]),
      effects: JSON.stringify([track.effects || [], automation(path => path.startsWith('effects.'))]),
      spatial: JSON.stringify([
        track.spatial || null,
        track.characterId,
        this.projection.spatialOutputProfile ?? 'headphones',
        track.spatial ? [this.projection.room, this.projection.listener] : null,
        automation(path => path.startsWith('spatial.')),
      ]),
    }
  }

  private createTrackPayload(track: AudioTrackProjection, reason: string): AudioTrackEventPayload {
    return {
      channel: track.kind,
      id: track.id,
      assetKey: track.assetKey,
      chapterId: track.chapterId,
      lineId: track.lineId,
      reason,
      metadata: track.metadata,
    }
  }

  private resolveTrackTargetPackageIds(projection: AudioTrackProjection): WebAssetTargetPackageId | undefined {
    return runtimePackageCandidatesFromMetadata({
      ...(projection.metadata || {}),
      ...(projection.contentPackageId ? { contentPackageId: projection.contentPackageId } : {}),
    })
  }

  private async markUnlockedIfRunning(context: AudioContext): Promise<boolean> {
    const unlocked = this.unlockIfRunning(context)
    if (unlocked)
      await this.emitUnlocked()
    return unlocked
  }

  private unlockIfRunning(context: AudioContext): boolean {
    if (this.destroyed || this.unlocked || context.state !== 'running') {
      return false
    }

    this.unlocked = true
    for (const slot of this.getAllSlots()) {
      if (slot.pendingStart && slot.currentTrack?.state === 'playing')
        this.startSlot(slot, slot.currentTrack)
    }
    return true
  }

  private async emitUnlocked(): Promise<void> {
    await this.callbacks.emit(AudioRenderToLogicEvents.UNLOCKED, { timestamp: Date.now() })
  }

  private getAllSlots(): SlotRuntime[] {
    return [
      ...Object.values(this.singleSlots).filter((slot): slot is SlotRuntime => Boolean(slot)),
      ...this.collectionSlots.bgm.values(),
      ...this.collectionSlots.sfx.values(),
      ...this.collectionSlots.ambient.values(),
    ]
  }
}

function collectBgmTracks(projection: AudioViewProjection): AudioTrackProjection[] {
  return [
    ...(projection.bgmOutgoing || []),
    ...(projection.bgm ? [projection.bgm] : []),
  ]
}

function selectActiveVoice(voices: readonly AudioTrackProjection[]): AudioTrackProjection | undefined {
  for (let index = voices.length - 1; index >= 0; index--) {
    const track = voices[index]
    if (track.state !== 'stopped') {
      return track
    }
  }
  return undefined
}

function initialOffsetSeconds(track: AudioTrackProjection): number {
  return Math.max(0, track.seekMs ?? track.offsetMs ?? 0) / 1000
}

/** The level a fade has reached. `AudioParam.value` alone is not reliable while a ramp is scheduled. */
function gainAt(slot: SlotRuntime, now: number): number {
  const { fade } = slot
  if (!fade || now >= fade.endAt)
    return fade ? fade.to : slot.gainNode.gain.value
  if (now <= fade.startAt)
    return fade.from
  return fade.from + (fade.to - fade.from) * (now - fade.startAt) / (fade.endAt - fade.startAt)
}

function stopSource(source: AudioBufferSourceNode | undefined, when?: number): void {
  try {
    if (when === undefined)
      source?.stop()
    else
      source?.stop(when)
  }
  catch {
    // The source may never have started or already have ended.
  }
}

function connectChain(nodes: AudioNode[]): void {
  for (let index = 0; index < nodes.length - 1; index++) {
    nodes[index].connect(nodes[index + 1])
  }
}

function ensureFilterCount(filters: BiquadFilterNode[], count: number, create: () => BiquadFilterNode): void {
  while (filters.length < count) {
    filters.push(create())
  }
}

function createTargetPackageKey(targetPackageIds: WebAssetTargetPackageId | undefined): string {
  if (typeof targetPackageIds === 'string') {
    return targetPackageIds
  }
  return targetPackageIds ? targetPackageIds.join('|') : ''
}
