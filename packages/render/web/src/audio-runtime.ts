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
  ResolvedAudioSpatialState,
} from '@quajs/plugin-audio/contracts'
import type { WebAssetTargetPackageId } from './assets'
import {
  AudioRenderToLogicEvents,
  cloneAudioProjection,
  createInitialAudioProjection,
  dbToGain,
  resolveAudioListener,
  resolveAudioSpatial,
} from '@quajs/plugin-audio/contracts'
import { unmountSolidBank } from '@quajs/quaaudio'
import { decodeQuaAudioToAudioBuffer, isQuaAudioPayload } from '@quajs/quaaudio/web-audio'
import { getAssetWithTargetPackages, runtimePackageCandidatesFromMetadata } from './assets'

const MAX_BUFFER_CACHE_BYTES = 64 * 1024 * 1024
const MAX_SOLID_BANK_CACHE_BYTES = 16 * 1024 * 1024

interface AudioRuntimeCallbacks {
  emit: <T extends AudioRenderToLogicEvent>(
    type: T,
    payload: AudioRenderToLogicEventPayloadMap[T],
  ) => Promise<void> | void
}

interface SlotRuntime {
  durationSeconds?: number
  kind: AudioTrackProjection['kind']
  source?: AudioBufferSourceNode
  gainNode: GainNode
  eqNodes: BiquadFilterNode[]
  pannerNode?: PannerNode
  resolvedSpatial?: ResolvedAudioSpatialState
  controlSignature?: string
  fxSignature?: string
  offsetSeconds: number
  playbackRate: number
  startedAt?: number
  currentTrack?: AudioTrackProjection
  stopReason?: string
  pendingStart?: boolean
  resumeStart?: boolean
  staleBuffer?: boolean
  assetKey?: string
  targetPackageKey?: string
  generation: number
}

interface BusRuntime {
  input: GainNode
  eqNodes: BiquadFilterNode[]
  gainNode: GainNode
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

  private readonly bufferCache = new Map<string, Promise<AudioBuffer>>()
  private readonly bufferByteSizes = new Map<string, number>()
  private readonly solidBankCache = new Map<string, Promise<Uint8Array>>()
  private readonly solidBankResolved = new Map<string, Uint8Array>()
  private projection = createInitialAudioProjection()
  private destroyed = false
  private unlocked = false
  private autoResumeAttempted = false

  constructor(
    private readonly assets: () => QuaAssets | undefined,
    private readonly callbacks: AudioRuntimeCallbacks,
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
      const state = track.state === 'paused' ? 'paused' : slot.pendingStart ? 'pending' : !slot.source ? 'stopped' : this.context?.state !== 'running' ? 'suspended' : slot.startedAt !== undefined && clock < slot.startedAt ? 'scheduled' : 'playing'
      const bus = this.buses[track.kind]
      const spatial = slot.resolvedSpatial
      return [{
        id: track.id,
        state,
        durationMs: duration * 1000,
        positionMs: (track.loop && duration > 0 ? position % duration : Math.min(position, duration || position)) * 1000,
        pcm: this.getPcmMetrics(),
        playbackRate: slot.playbackRate,
        gain: slot.gainNode.gain.value * (bus?.gainNode.gain.value ?? 1) * (this.masterGain?.gain.value ?? 1),
        eq: [...slot.eqNodes, ...bus?.eqNodes || [], ...this.masterEqNodes].map(node => ({ type: node.type, frequency: node.frequency.value, q: node.Q.value, gainDb: node.gain.value })),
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
    await this.markUnlockedIfRunning(context)
    this.projection = cloneAudioProjection(nextProjection || createInitialAudioProjection())
    this.syncListener(context, this.projection.listener)

    this.syncBus('master', this.projection.buses.master)
    this.syncBus('bgm', this.projection.buses.bgm)
    this.syncBus('voice', this.projection.buses.voice)
    this.syncBus('sfx', this.projection.buses.sfx)
    this.syncBus('ambient', this.projection.buses.ambient)

    await this.syncTrackCollection('bgm', collectBgmTracks(this.projection))
    await this.syncSingleTrack('voice', selectActiveVoice(this.projection.voices))
    await this.syncTrackCollection('sfx', this.projection.sfx)
    await this.syncTrackCollection('ambient', this.projection.ambients)
  }

  async unlock(): Promise<boolean> {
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

  interruptVoice(reason = 'user-advance'): AudioTrackEventPayload[] {
    const slot = this.singleSlots.voice
    const currentTrack = slot?.currentTrack
    if (!slot || !currentTrack || currentTrack.interruptible === false) {
      return []
    }

    const payload = this.createTrackPayload(currentTrack, reason)
    this.stopSlot(slot, 0, reason, true)
    return [payload]
  }

  handleAssetChange(change: AssetChange): void {
    const assetKey = this.resolveAssetKey(change)
    if (!assetKey) {
      return
    }

    if (change.assetId.startsWith('locale:')) {
      this.clearBufferCache()
      this.clearSolidBankCache()
      for (const slot of this.getAllSlots()) {
        if (slot) {
          slot.staleBuffer = true
        }
      }
      return
    }

    for (const key of [...this.bufferCache.keys()]) {
      if (key === assetKey || key.startsWith(`${assetKey}::`)) {
        this.bufferCache.delete(key)
        this.bufferByteSizes.delete(key)
      }
    }
    if (change.record?.type === 'data' || change.assetId.startsWith('data:') || assetKey.includes('__quaaudio__')) {
      for (const key of [...this.solidBankCache.keys()]) {
        if (key === assetKey || key.startsWith(`${assetKey}::`)) {
          this.evictSolidBankEntry(key)
        }
      }
    }
    for (const slot of this.getAllSlots()) {
      if (slot?.assetKey === assetKey) {
        slot.staleBuffer = true
      }
    }
  }

  async destroy(): Promise<void> {
    this.destroyed = true
    for (const slot of this.getAllSlots()) {
      this.stopSlot(slot, 0, 'destroy', true)
    }
    this.collectionSlots.bgm.clear()
    this.collectionSlots.sfx.clear()
    this.collectionSlots.ambient.clear()
    this.clearBufferCache()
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

  private async syncSingleTrack(kind: 'voice', projection?: AudioTrackProjection): Promise<void> {
    const context = this.ensureContext()
    const bus = this.getOrCreateBus(kind, context)
    const slot = this.singleSlots[kind] || this.createSlot(kind, context, bus)
    this.singleSlots[kind] = slot

    if (!projection || projection.state === 'stopped') {
      this.stopSlot(slot, projection?.fadeOutMs ?? 0, 'stopped', true)
      return
    }

    await this.syncSlotProjection(kind, projection, slot, bus, context)
  }

  private async syncTrackCollection(kind: 'bgm' | 'sfx' | 'ambient', projections: readonly AudioTrackProjection[]): Promise<void> {
    const context = this.ensureContext()
    const bus = this.getOrCreateBus(kind, context)
    const slots = this.collectionSlots[kind]
    const projectedIds = new Set<string>()

    for (const projection of projections) {
      projectedIds.add(projection.id)
      let slot = slots.get(projection.id)
      if (!slot) {
        slot = this.createSlot(kind, context, bus)
        slots.set(projection.id, slot)
      }

      if (projection.state === 'stopped') {
        this.stopSlot(slot, projection.fadeOutMs ?? 0, 'stopped', true)
        slots.delete(projection.id)
        continue
      }

      await this.syncSlotProjection(kind, projection, slot, bus, context)
    }

    for (const [id, slot] of slots) {
      if (!projectedIds.has(id)) {
        this.stopSlot(slot, 0, 'stopped', true)
        slots.delete(id)
      }
    }
  }

  private async syncSlotProjection(
    kind: AudioTrackProjection['kind'],
    projection: AudioTrackProjection,
    slot: SlotRuntime,
    bus: BusRuntime,
    context: AudioContext,
  ): Promise<void> {
    const targetPackageIds = this.resolveTrackTargetPackageIds(projection)
    const targetPackageKey = createTargetPackageKey(targetPackageIds)
    slot.assetKey = projection.assetKey
    const controlSignature = this.createControlSignature(projection)
    const fxSignature = this.createFxSignature(projection)

    if (projection.state === 'paused') {
      slot.currentTrack = projection
      slot.controlSignature = controlSignature
      slot.fxSignature = fxSignature
      if (slot.source) {
        this.pauseSlot(slot, projection)
      }
      this.applyTrackFx(slot, projection)
      return
    }

    const resumingPausedTrack = slot.currentTrack?.state === 'paused'
      && slot.currentTrack.id === projection.id
      && slot.currentTrack.seekMs === projection.seekMs
      && slot.currentTrack.playAt === projection.playAt
      && !slot.source
    const seekingSameTrack = slot.currentTrack?.id === projection.id
      && slot.currentTrack.assetKey === projection.assetKey
      && projection.seekMs !== undefined
      && (slot.currentTrack.seekMs !== projection.seekMs || slot.currentTrack.playAt !== projection.playAt)

    if (projection.state === 'stopping') {
      const previousTrack = slot.currentTrack
      slot.currentTrack = projection
      slot.controlSignature = controlSignature
      if (slot.fxSignature !== fxSignature) {
        this.applyTrackFx(slot, projection)
        slot.fxSignature = fxSignature
      }
      if (!slot.source) {
        const shouldEmitEnded = slot.stopReason !== 'stopped' || previousTrack?.id !== projection.id
        slot.pendingStart = false
        slot.stopReason = 'stopped'
        slot.currentTrack = undefined
        if (shouldEmitEnded) {
          void this.callbacks.emit(AudioRenderToLogicEvents.ENDED, this.createTrackPayload(projection, 'stopped'))
        }
        return
      }
      if (slot.stopReason !== 'stopped') {
        this.stopSlot(slot, projection.fadeOutMs ?? 0, 'stopped')
      }
      return
    }

    const needsSource = !slot.source
      || slot.staleBuffer
      || slot.targetPackageKey !== targetPackageKey
      || slot.controlSignature !== controlSignature
      || resumingPausedTrack

    if (needsSource) {
      this.stopSlot(slot, 0, 'replaced', true)
      const started = await this.startTrackSource(kind, projection, slot, bus, context, resumingPausedTrack ? slot.offsetSeconds : undefined, targetPackageIds, resumingPausedTrack || seekingSameTrack)
      if (!started)
        return
      // startTrackSource applies the initial effects before scheduling playback.
      // A second gain reset here would cancel the newly scheduled fade-in.
      slot.fxSignature = fxSignature
      slot.controlSignature = controlSignature
      slot.staleBuffer = false
    }

    if (slot.fxSignature !== fxSignature) {
      this.applyTrackFx(slot, projection)
      slot.fxSignature = fxSignature
    }

    slot.currentTrack = projection
    if (projection.state === 'playing') {
      if (slot.pendingStart && slot.source && this.unlocked) {
        this.startSlot(slot, projection)
      }
      else if (slot.source && slot.currentTrack?.state !== 'playing' && this.unlocked) {
        this.startSlot(slot, projection)
      }
    }
  }

  private async startTrackSource(
    _kind: AudioTrackProjection['kind'],
    projection: AudioTrackProjection,
    slot: SlotRuntime,
    bus: BusRuntime,
    context: AudioContext,
    resumeOffsetSeconds?: number,
    targetPackageIds = this.resolveTrackTargetPackageIds(projection),
    skipFadeIn = false,
  ): Promise<boolean> {
    const generation = ++slot.generation
    const targetPackageKey = createTargetPackageKey(targetPackageIds)
    const buffer = await this.loadBuffer(projection.assetKey, targetPackageIds)
    if (this.destroyed || generation !== slot.generation || !buffer) {
      return false
    }

    const source = context.createBufferSource()
    source.buffer = buffer
    slot.durationSeconds = buffer.duration
    source.loop = projection.loop ?? false
    source.playbackRate.setValueAtTime(projection.playbackRate ?? 1, context.currentTime)

    this.applyTrackFx(slot, projection)
    this.connectSlotNodes(slot, bus, source)

    const offsetSeconds = resumeOffsetSeconds !== undefined
      ? Math.max(0, resumeOffsetSeconds)
      : Math.max(0, projection.seekMs ?? projection.offsetMs ?? 0) / 1000

    // BufferSource clamps an offset beyond its buffer rather than preserving
    // the loop phase. A long-running loop must resume at its content position.
    slot.offsetSeconds = projection.loop && buffer.duration > 0 ? offsetSeconds % buffer.duration : offsetSeconds
    slot.resumeStart = skipFadeIn
    slot.currentTrack = projection
    slot.pendingStart = !this.unlocked || projection.state !== 'playing'
    slot.startedAt = undefined
    slot.stopReason = undefined
    slot.assetKey = projection.assetKey
    slot.targetPackageKey = targetPackageKey

    source.onended = () => {
      const current = slot.currentTrack
      if (this.destroyed || generation !== slot.generation || !current) {
        return
      }

      const reason = slot.stopReason || 'natural'
      if (reason === 'paused') {
        slot.source = undefined
        slot.pendingStart = false
        return
      }

      const payload = this.createTrackPayload(current, reason)
      slot.currentTrack = undefined
      slot.source = undefined
      slot.pendingStart = false

      void this.callbacks.emit(
        reason === 'interrupted'
          ? AudioRenderToLogicEvents.INTERRUPTED
          : AudioRenderToLogicEvents.ENDED,
        payload,
      )
    }

    slot.source = source
    if (this.unlocked && projection.state === 'playing') {
      this.startSlot(slot, projection)
    }
    return true
  }

  private startSlot(slot: SlotRuntime, projection: AudioTrackProjection): void {
    if (!slot.source || slot.currentTrack?.id !== projection.id) {
      return
    }

    const now = this.ensureContext().currentTime
    const startDelaySeconds = Math.max(0, (projection.playAt ?? Date.now()) - Date.now()) / 1000
    const startAt = now + startDelaySeconds
    const gainNode = slot.gainNode.gain
    const targetGain = dbToGain(projection.gainDb ?? 0)

    gainNode.cancelScheduledValues(now)
    if (!slot.resumeStart && (projection.fadeInMs ?? 0) > 0) {
      gainNode.setValueAtTime(0, startAt)
      gainNode.linearRampToValueAtTime(targetGain, startAt + (projection.fadeInMs || 0) / 1000)
    }
    else {
      gainNode.setValueAtTime(targetGain, startAt)
    }

    this.scheduleAutomation(gainNode, projection.automation || [])
    try {
      slot.source.start(startAt, slot.offsetSeconds)
      slot.pendingStart = false
      slot.startedAt = startAt
      slot.resumeStart = false
    }
    catch {
      // Ignore races with rapid restarts.
    }
  }

  private positionSeconds(slot: SlotRuntime, now: number): number {
    return slot.offsetSeconds + (slot.startedAt === undefined ? 0 : Math.max(0, now - slot.startedAt) * slot.playbackRate)
  }

  private pauseSlot(slot: SlotRuntime, projection: AudioTrackProjection): void {
    if (!slot.source) {
      return
    }

    const context = this.ensureContext()
    const elapsed = this.positionSeconds(slot, context.currentTime)
    slot.offsetSeconds = elapsed
    slot.stopReason = 'paused'
    slot.pendingStart = false
    slot.generation += 1

    try {
      slot.source.stop()
    }
    catch {
      // Ignore stop races.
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
    if (clearTrack || reason === 'replaced' || reason === 'destroy') {
      slot.generation += 1
    }

    if (!slot.source) {
      if (clearTrack) {
        slot.currentTrack = undefined
      }
      return
    }

    const now = this.ensureContext().currentTime
    const gainNode = slot.gainNode.gain
    gainNode.cancelScheduledValues(now)

    if (fadeOutMs > 0) {
      gainNode.setValueAtTime(gainNode.value, now)
      gainNode.linearRampToValueAtTime(0, now + fadeOutMs / 1000)
      // Schedule against the same audio clock as the envelope. A JS timer
      // reading slot.source later can stop a replacement after a fast jump.
      try {
        slot.source.stop(now + fadeOutMs / 1000)
      }
      catch {
        // The source may already have ended.
      }
    }
    else {
      gainNode.setValueAtTime(0, now)
      try {
        slot.source.stop()
      }
      catch {
        // Ignore stop races.
      }
    }

    if (clearTrack) {
      slot.currentTrack = undefined
    }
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

  private connectSlotNodes(slot: SlotRuntime, bus: BusRuntime, source: AudioBufferSourceNode): void {
    source.disconnect()
    slot.gainNode.disconnect()
    slot.eqNodes.forEach(node => node.disconnect())
    slot.pannerNode?.disconnect()
    const tail: AudioNode[] = slot.resolvedSpatial?.enabled && slot.pannerNode ? [slot.pannerNode, bus.input] : [bus.input]
    connectChain([source, slot.gainNode, ...slot.eqNodes, ...tail])
  }

  private applyTrackFx(slot: SlotRuntime, projection: AudioTrackProjection): void {
    const context = this.ensureContext()
    const now = context.currentTime
    const gainNode = slot.gainNode.gain
    gainNode.cancelScheduledValues(now)
    gainNode.setValueAtTime(dbToGain(projection.gainDb ?? 0), now)

    const rate = projection.playbackRate ?? 1
    if (slot.playbackRate !== rate) {
      slot.offsetSeconds = this.positionSeconds(slot, now)
      if (slot.startedAt !== undefined)
        slot.startedAt = Math.max(now, slot.startedAt)
      slot.playbackRate = rate
    }
    slot.source?.playbackRate.setValueAtTime(rate, now)
    this.applyEqChain(slot.eqNodes, projection.eq || [])
    this.applySpatialNode(slot, projection, context)
    if (slot.source) {
      const bus = this.getOrCreateBus(projection.kind, context)
      this.connectSlotNodes(slot, bus, slot.source)
    }

    this.scheduleAutomation(gainNode, projection.automation || [])
    this.scheduleAutomationChain(slot.eqNodes, projection.automation || [])
    if (slot.pannerNode && slot.resolvedSpatial?.enabled) {
      this.scheduleSpatialAutomation(slot.pannerNode, projection.automation || [])
    }
  }

  private applySpatialNode(slot: SlotRuntime, projection: AudioTrackProjection, context: AudioContext): void {
    const resolved = resolveAudioSpatial(projection.spatial, {
      fallbackCharacterId: projection.characterId,
      outputProfile: this.projection.spatialOutputProfile,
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

  private async loadBuffer(assetKey: string, targetPackageIds?: WebAssetTargetPackageId): Promise<AudioBuffer> {
    const cacheKey = `${assetKey}::${createTargetPackageKey(targetPackageIds)}`
    const cached = this.bufferCache.get(cacheKey)
    if (cached) {
      this.touchBufferCache(cacheKey, cached)
      return cached
    }

    const promise = (async () => {
      const assets = this.assets()
      if (!assets) {
        throw new Error('Audio runtime requires assets access.')
      }

      const asset = await getAssetWithTargetPackages(assets, 'audio', assetKey, targetPackageIds)
      const context = this.ensureContext()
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
    })().then((buffer) => {
      if (this.bufferCache.get(cacheKey) === promise) {
        this.bufferByteSizes.set(cacheKey, buffer.length * buffer.numberOfChannels * 4)
        this.evictBuffersIfNeeded(cacheKey)
      }
      return buffer
    })

    this.bufferCache.set(cacheKey, promise)
    promise.catch(() => {
      if (this.bufferCache.get(cacheKey) === promise) {
        this.bufferCache.delete(cacheKey)
        this.bufferByteSizes.delete(cacheKey)
      }
    })
    return promise
  }

  private touchBufferCache(key: string, promise: Promise<AudioBuffer>): void {
    this.bufferCache.delete(key)
    this.bufferCache.set(key, promise)
    const size = this.bufferByteSizes.get(key)
    if (size !== undefined) {
      this.bufferByteSizes.delete(key)
      this.bufferByteSizes.set(key, size)
    }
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

  private evictBuffersIfNeeded(pinnedKey: string): void {
    let totalBytes = 0
    for (const size of this.bufferByteSizes.values()) {
      totalBytes += size
    }
    if (totalBytes <= MAX_BUFFER_CACHE_BYTES) {
      return
    }
    const activeKeys = new Set<string>([pinnedKey])
    for (const slot of this.getAllSlots()) {
      if (slot.currentTrack && slot.currentTrack.state !== 'stopped' && slot.assetKey) {
        activeKeys.add(`${slot.assetKey}::${slot.targetPackageKey ?? ''}`)
      }
    }
    for (const key of [...this.bufferCache.keys()]) {
      if (totalBytes <= MAX_BUFFER_CACHE_BYTES) {
        break
      }
      if (activeKeys.has(key)) {
        continue
      }
      const size = this.bufferByteSizes.get(key) ?? 0
      this.bufferCache.delete(key)
      this.bufferByteSizes.delete(key)
      totalBytes -= size
    }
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

  private clearBufferCache(): void {
    this.bufferCache.clear()
    this.bufferByteSizes.clear()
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
    const gainNode = context.createGain()
    const eqNodes: BiquadFilterNode[] = []
    const slot: SlotRuntime = {
      kind,
      gainNode,
      eqNodes,
      offsetSeconds: 0,
      playbackRate: 1,
      generation: 0,
    }
    gainNode.connect(bus.input)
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

  private createFxSignature(track: AudioTrackProjection): string {
    return JSON.stringify({
      gainDb: track.gainDb ?? 0,
      playbackRate: track.playbackRate ?? 1,
      eq: track.eq || [],
      spatial: track.spatial || null,
      spatialOutputProfile: this.projection.spatialOutputProfile ?? 'headphones',
      automation: track.automation || [],
    })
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

  private resolveAssetKey(change: AssetChange): string | undefined {
    return change.record?.name || change.path || change.assetId.split(':').pop()
  }

  private resolveTrackTargetPackageIds(projection: AudioTrackProjection): WebAssetTargetPackageId | undefined {
    return runtimePackageCandidatesFromMetadata({
      ...(projection.metadata || {}),
      ...(projection.contentPackageId ? { contentPackageId: projection.contentPackageId } : {}),
    })
  }

  private async startPendingSources(): Promise<void> {
    await Promise.all(this.getAllSlots().map(async (slot) => {
      if (!slot?.source || !slot.currentTrack || !slot.pendingStart || slot.currentTrack.state !== 'playing') {
        return
      }
      this.startSlot(slot, slot.currentTrack)
    }))
  }

  private async markUnlockedIfRunning(context: AudioContext): Promise<boolean> {
    if (this.destroyed || this.unlocked || context.state !== 'running') {
      return false
    }

    this.unlocked = true
    await this.startPendingSources()
    await this.callbacks.emit(AudioRenderToLogicEvents.UNLOCKED, { timestamp: Date.now() })
    return true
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
