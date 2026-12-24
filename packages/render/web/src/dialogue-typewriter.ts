import type { QuaAssets } from '@quajs/assets'
import type {
  DialogueTypewriterProjection,
  DialogueTypewriterSoundProjection,
  RichTextBlockProjection,
  RichTextContent,
  RichTextSpanProjection,
  ViewDialogueProjection,
} from '@quajs/render-core'
import { isAssetAffectedByChange } from '@quajs/assets'
import { decodeQuaAudioToAudioBuffer, isQuaAudioPayload } from '@quajs/quaaudio/web-audio'
import { isRichTextDocument } from '@quajs/render-core'
import { getAssetWithTargetPackages, runtimePackageCandidatesFromMetadata, subscribeWebAssetChanges, WebAssetUrlHandle } from './assets'

export interface DialogueTypewriterRuntimeOptions {
  getAssets?: () => QuaAssets | undefined
  getDocument?: () => Document | undefined
  refresh?: () => void
  now?: () => number
}

export interface DialogueTypewriterProjectResult {
  dialogue: ViewDialogueProjection
  revealing: boolean
  visibleCharacters: number
  totalCharacters: number
  durationMs: number
}

interface ActiveDialogueReveal {
  key: string
  startedAt: number
  visibleCharacters: number
  totalCharacters: number
  revealedAll: boolean
  revealOnAdvance: boolean
  lastSoundCharacter: number
  lastSoundAt: number
}

const DEFAULT_CHARACTERS_PER_SECOND = 36
const MIN_REFRESH_DELAY_MS = 16
const MAX_FALLBACK_AUDIO_ELEMENTS = 4

export class DialogueTypewriterRuntime {
  private active?: ActiveDialogueReveal
  private refreshTimer?: ReturnType<typeof setTimeout>
  private soundHandle?: WebAssetUrlHandle
  private soundUrl?: string
  private soundSignature?: string
  private unsubscribeSoundAsset?: () => void
  private audioContext?: AudioContext
  private decodedSoundBuffer?: AudioBuffer
  private pendingSoundDecode?: Promise<AudioBuffer | undefined>
  private fallbackAudioPool: HTMLAudioElement[] = []
  private fallbackAudioCursor = 0

  constructor(private readonly options: DialogueTypewriterRuntimeOptions = {}) {}

  project(dialogue: Readonly<ViewDialogueProjection>, now = this.getNow()): DialogueTypewriterProjectResult {
    const typewriter = normalizeTypewriter(dialogue.typewriter)
    if (!dialogue.visible || !typewriter) {
      this.clearRefreshTimer()
      this.active = undefined
      this.disposeSoundHandle()
      return {
        dialogue: dialogue as ViewDialogueProjection,
        revealing: false,
        visibleCharacters: getTextLength(dialogue.text),
        totalCharacters: getTextLength(dialogue.text),
        durationMs: 0,
      }
    }

    const totalCharacters = getTextLength(dialogue.text)
    const durationMs = resolveDurationMs(dialogue.text, typewriter)
    const key = createDialogueRevealKey(dialogue, totalCharacters)
    if (!this.active || this.active.key !== key) {
      this.active = {
        key,
        startedAt: now,
        visibleCharacters: 0,
        totalCharacters,
        revealedAll: totalCharacters === 0,
        revealOnAdvance: typewriter.revealOnAdvance !== false,
        lastSoundCharacter: 0,
        lastSoundAt: 0,
      }
      this.prepareTypewriterSound(typewriter.sound)
    }

    const active = this.active
    active.totalCharacters = totalCharacters
    active.revealOnAdvance = typewriter.revealOnAdvance !== false
    const visibleCharacters = active.revealedAll
      ? totalCharacters
      : resolveVisibleCharacters(totalCharacters, durationMs, now - active.startedAt)

    if (visibleCharacters > active.visibleCharacters) {
      this.playTypewriterSound(typewriter.sound, active, visibleCharacters, now)
    }
    active.visibleCharacters = visibleCharacters

    const revealing = visibleCharacters < totalCharacters
    if (revealing) {
      this.scheduleRefresh(resolveNextRefreshDelayMs(totalCharacters, durationMs))
    }
    else {
      this.clearRefreshTimer()
    }

    return {
      dialogue: {
        ...(dialogue as ViewDialogueProjection),
        text: sliceRichTextContent(dialogue.text, visibleCharacters),
      },
      revealing,
      visibleCharacters,
      totalCharacters,
      durationMs,
    }
  }

  revealNow(): boolean {
    if (!this.active || !this.active.revealOnAdvance || this.active.visibleCharacters >= this.active.totalCharacters) {
      return false
    }
    this.active.revealedAll = true
    this.active.visibleCharacters = this.active.totalCharacters
    this.clearRefreshTimer()
    this.options.refresh?.()
    return true
  }

  destroy(): void {
    this.clearRefreshTimer()
    this.active = undefined
    this.disposeSoundHandle()
    this.disposeFallbackAudioPool()
    if (this.audioContext) {
      void this.audioContext.close().catch(() => {})
      this.audioContext = undefined
    }
  }

  private getNow(): number {
    return this.options.now?.() ?? Date.now()
  }

  private scheduleRefresh(delayMs: number): void {
    this.clearRefreshTimer()
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = undefined
      this.options.refresh?.()
    }, Math.max(MIN_REFRESH_DELAY_MS, delayMs))
  }

  private clearRefreshTimer(): void {
    if (this.refreshTimer === undefined) {
      return
    }
    clearTimeout(this.refreshTimer)
    this.refreshTimer = undefined
  }

  private playTypewriterSound(
    sound: Readonly<DialogueTypewriterSoundProjection> | undefined,
    active: ActiveDialogueReveal,
    visibleCharacters: number,
    now: number,
  ): void {
    if (!sound?.assetKey) {
      return
    }
    const everyCharacters = Math.max(1, Math.floor(sound.everyCharacters ?? 1))
    if (Math.floor(visibleCharacters / everyCharacters) <= Math.floor(active.lastSoundCharacter / everyCharacters)) {
      return
    }
    const intervalMs = Math.max(0, sound.intervalMs ?? 24)
    if (active.lastSoundAt > 0 && now - active.lastSoundAt < intervalMs) {
      return
    }
    const volume = clamp(dbToGain(sound.gainDb ?? 0), 0, 1)
    const playbackRate = sound.playbackRate && Number.isFinite(sound.playbackRate) && sound.playbackRate > 0
      ? sound.playbackRate
      : 1

    if (this.hasWebAudioSupport()) {
      this.prepareWebAudioSound(sound)
      if (!this.decodedSoundBuffer || !this.audioContext) {
        return
      }
      if (this.audioContext.state === 'suspended') {
        void this.audioContext.resume().catch(() => {})
      }
      if (this.audioContext.state === 'running') {
        try {
          const source = this.audioContext.createBufferSource()
          const gainNode = this.audioContext.createGain()
          source.buffer = this.decodedSoundBuffer
          source.playbackRate.setValueAtTime(playbackRate, this.audioContext.currentTime)
          gainNode.gain.setValueAtTime(volume, this.audioContext.currentTime)
          source.connect(gainNode)
          gainNode.connect(this.audioContext.destination)
          source.onended = () => {
            source.disconnect()
            gainNode.disconnect()
          }
          source.start(0)
          active.lastSoundCharacter = visibleCharacters
          active.lastSoundAt = now
        }
        catch {
          // Ignore transient WebAudio race conditions during rapid teardown.
        }
      }
      return
    }

    const url = this.resolveSoundUrl(sound)
    if (!url) {
      return
    }
    const document = this.options.getDocument?.() || globalThis.document
    if (!document) {
      return
    }
    const audio = this.acquireFallbackAudioElement(document)
    audio.src = url
    audio.volume = volume
    audio.playbackRate = playbackRate
    try {
      audio.currentTime = 0
    }
    catch {
      // Unloaded media elements may reject setting currentTime before metadata arrives.
    }
    active.lastSoundCharacter = visibleCharacters
    active.lastSoundAt = now
    void audio.play().catch(() => {})
  }

  /** Forget the loaded sound when its file changes, so the next character loads it again. */
  private watchSoundAsset(assets: QuaAssets | undefined, assetKey: string): void {
    this.unsubscribeSoundAsset?.()
    this.unsubscribeSoundAsset = assets && subscribeWebAssetChanges(assets, (change) => {
      if (isAssetAffectedByChange(change, 'audio', assetKey))
        this.disposeSoundHandle()
    })
  }

  private prepareTypewriterSound(sound: Readonly<DialogueTypewriterSoundProjection> | undefined): void {
    if (!sound?.assetKey) {
      this.disposeSoundHandle()
      return
    }
    if (this.hasWebAudioSupport()) {
      this.prepareWebAudioSound(sound)
      return
    }
    this.resolveSoundUrl(sound)
  }

  private hasWebAudioSupport(): boolean {
    const Ctor = globalThis.AudioContext
      || (globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    return typeof Ctor === 'function'
  }

  private ensureAudioContext(): AudioContext | undefined {
    if (this.audioContext && this.audioContext.state !== 'closed') {
      return this.audioContext
    }
    const Ctor = globalThis.AudioContext
      || (globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) {
      return undefined
    }
    this.audioContext = new Ctor({ latencyHint: 'interactive' })
    return this.audioContext
  }

  private prepareWebAudioSound(sound: Readonly<DialogueTypewriterSoundProjection>): void {
    const signature = JSON.stringify({
      mode: 'webaudio',
      assetKey: sound.assetKey,
      contentPackageId: sound.contentPackageId,
      metadata: sound.metadata || {},
    })
    if (this.soundSignature === signature) {
      return
    }
    this.disposeSoundHandle()
    this.soundSignature = signature
    const assets = this.options.getAssets?.()
    this.watchSoundAsset(assets, sound.assetKey)
    const context = this.ensureAudioContext()
    if (!assets || !context) {
      return
    }
    const targetPackages = runtimePackageCandidatesFromMetadata({
      ...(sound.metadata || {}),
      ...(sound.contentPackageId ? { contentPackageId: sound.contentPackageId } : {}),
    })
    const decodeTask = (async () => {
      const asset = await getAssetWithTargetPackages(assets, 'audio', sound.assetKey, targetPackages)
      if (this.soundSignature !== signature) {
        return undefined
      }
      if (isQuaAudioPayload(asset.data)) {
        return await decodeQuaAudioToAudioBuffer(context, asset.data, async (bankName) => {
          const bankAsset = await getAssetWithTargetPackages(assets, 'data', bankName, targetPackages)
          return bankAsset.data
        })
      }
      const slice = asset.data.buffer.slice(
        asset.data.byteOffset,
        asset.data.byteOffset + asset.data.byteLength,
      ) as ArrayBuffer
      return await context.decodeAudioData(slice)
    })()
      .then((buffer) => {
        if (this.soundSignature === signature && buffer) {
          this.decodedSoundBuffer = buffer
        }
        return buffer
      })
      .catch(() => undefined)
      .finally(() => {
        if (this.pendingSoundDecode === decodeTask) {
          this.pendingSoundDecode = undefined
        }
      })
    this.pendingSoundDecode = decodeTask
  }

  private acquireFallbackAudioElement(document: Document): HTMLAudioElement {
    if (this.fallbackAudioPool.length < MAX_FALLBACK_AUDIO_ELEMENTS) {
      const audio = document.createElement('audio')
      audio.preload = 'auto'
      this.fallbackAudioPool.push(audio)
      return audio
    }
    const audio = this.fallbackAudioPool[this.fallbackAudioCursor % this.fallbackAudioPool.length]!
    this.fallbackAudioCursor = (this.fallbackAudioCursor + 1) % this.fallbackAudioPool.length
    try {
      audio.pause()
    }
    catch {
      // Ignore pause errors on detached elements.
    }
    return audio
  }

  private disposeFallbackAudioPool(): void {
    for (const audio of this.fallbackAudioPool) {
      try {
        audio.pause()
        audio.removeAttribute('src')
        audio.load?.()
      }
      catch {
        // Best-effort media element teardown.
      }
    }
    this.fallbackAudioPool = []
    this.fallbackAudioCursor = 0
  }

  private resolveSoundUrl(sound: Readonly<DialogueTypewriterSoundProjection>): string | undefined {
    const signature = JSON.stringify({
      assetKey: sound.assetKey,
      contentPackageId: sound.contentPackageId,
      metadata: sound.metadata || {},
    })
    if (this.soundSignature !== signature) {
      this.disposeSoundHandle()
      this.soundSignature = signature
      this.watchSoundAsset(this.options.getAssets?.(), sound.assetKey)
      this.soundHandle = new WebAssetUrlHandle({
        getAssets: () => this.options.getAssets?.(),
        getType: () => 'audio',
        getName: () => sound.assetKey,
        getTargetPackageId: () => runtimePackageCandidatesFromMetadata({
          ...(sound.metadata || {}),
          ...(sound.contentPackageId ? { contentPackageId: sound.contentPackageId } : {}),
        }),
        onChange: state => this.soundUrl = state.url,
      })
      void this.soundHandle.load()
    }
    return this.soundUrl
  }

  private disposeSoundHandle(): void {
    this.unsubscribeSoundAsset?.()
    this.unsubscribeSoundAsset = undefined
    this.soundHandle?.dispose()
    this.soundHandle = undefined
    this.soundUrl = undefined
    this.soundSignature = undefined
    this.decodedSoundBuffer = undefined
    this.pendingSoundDecode = undefined
  }
}

export function sliceRichTextContent(content: RichTextContent, visibleCharacters: number): RichTextContent {
  if (visibleCharacters <= 0) {
    return isRichTextDocument(content)
      ? {
          ...content,
          blocks: content.blocks.map(block => ({
            ...block,
            spans: [],
          })),
        }
      : ''
  }
  if (!isRichTextDocument(content)) {
    return graphemes(content).slice(0, visibleCharacters).join('')
  }

  let remaining = visibleCharacters
  const blocks = content.blocks.map((block) => {
    const nextBlock = sliceRichTextBlock(block, remaining)
    remaining -= getBlockTextLength(block)
    return nextBlock
  })
  return {
    ...content,
    blocks,
  }
}

function sliceRichTextBlock(
  block: Readonly<RichTextBlockProjection>,
  visibleCharacters: number,
): RichTextBlockProjection {
  let remaining = Math.max(0, visibleCharacters)
  const spans: RichTextSpanProjection[] = []
  for (const span of block.spans) {
    if (remaining <= 0) {
      break
    }
    const chars = graphemes(span.text)
    const text = chars.slice(0, remaining).join('')
    if (text.length > 0) {
      spans.push({
        ...span,
        text,
      })
    }
    remaining -= chars.length
  }
  return {
    ...block,
    spans,
  }
}

function normalizeTypewriter(
  typewriter: Readonly<DialogueTypewriterProjection> | undefined,
): Readonly<DialogueTypewriterProjection> | undefined {
  if (!typewriter?.enabled) {
    return undefined
  }
  return typewriter
}

function resolveDurationMs(content: RichTextContent, typewriter: Readonly<DialogueTypewriterProjection>): number {
  if (typewriter.durationMs && Number.isFinite(typewriter.durationMs) && typewriter.durationMs > 0) {
    return typewriter.durationMs
  }
  const totalCharacters = getTextLength(content)
  if (totalCharacters <= 0) {
    return 0
  }
  const charactersPerSecond = typewriter.charactersPerSecond
    && Number.isFinite(typewriter.charactersPerSecond)
    && typewriter.charactersPerSecond > 0
    ? typewriter.charactersPerSecond
    : DEFAULT_CHARACTERS_PER_SECOND
  return Math.ceil((totalCharacters / charactersPerSecond) * 1000)
}

function resolveVisibleCharacters(totalCharacters: number, durationMs: number, elapsedMs: number): number {
  if (totalCharacters <= 0 || durationMs <= 0) {
    return totalCharacters
  }
  const raw = (Math.max(0, elapsedMs) / durationMs) * totalCharacters
  return clamp(raw <= 0 ? 0 : Math.ceil(raw), 0, totalCharacters)
}

function resolveNextRefreshDelayMs(totalCharacters: number, durationMs: number): number {
  if (totalCharacters <= 0 || durationMs <= 0) {
    return MIN_REFRESH_DELAY_MS
  }
  return Math.max(MIN_REFRESH_DELAY_MS, Math.ceil(durationMs / totalCharacters))
}

function createDialogueRevealKey(dialogue: Readonly<ViewDialogueProjection>, totalCharacters: number): string {
  return JSON.stringify({
    revision: dialogue.revision,
    characterId: dialogue.characterId,
    characterName: dialogue.characterName,
    speaker: getContentSignature(dialogue.speaker),
    speakerStyle: dialogue.speakerStyle,
    mode: dialogue.mode,
    totalCharacters,
    text: getContentSignature(dialogue.text),
    metadata: dialogue.metadata
      ? {
          contentPackageId: dialogue.metadata.contentPackageId,
          lineId: dialogue.metadata.lineId,
          stepId: dialogue.metadata.stepId,
        }
      : undefined,
  })
}

function getContentSignature(content: RichTextContent | undefined): string | undefined {
  if (content === undefined) {
    return undefined
  }
  if (!isRichTextDocument(content)) {
    return content
  }
  return content.blocks
    .map(block => block.spans.map(span => span.text).join(''))
    .join('\n')
}

function getTextLength(content: RichTextContent): number {
  if (!isRichTextDocument(content)) {
    return graphemes(content).length
  }
  return content.blocks.reduce((sum, block) => sum + getBlockTextLength(block), 0)
}

function getBlockTextLength(block: Readonly<RichTextBlockProjection>): number {
  return block.spans.reduce((sum, span) => sum + graphemes(span.text).length, 0)
}

function graphemes(text: string): string[] {
  const Segmenter = (globalThis.Intl as unknown as {
    Segmenter?: new (locale?: string, options?: { granularity?: 'grapheme' }) => {
      segment: (value: string) => Iterable<{ segment: string }>
    }
  } | undefined)?.Segmenter
  if (!Segmenter) {
    return Array.from(text)
  }
  return Array.from(new Segmenter(undefined, { granularity: 'grapheme' }).segment(text), part => part.segment)
}

function dbToGain(db: number): number {
  return 10 ** (db / 20)
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
