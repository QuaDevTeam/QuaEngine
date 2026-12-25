import type {
  EditorBridge,
  EditorPluginContext,
  EditorPluginPanel,
  EditorProject,
  EditorSourceLocation,
} from '@quajs/editor-core'
import type {
  DaemonHealth,
  DirectorLineItem,
  SeedCandidate,
  TakeRecord,
  VoiceArchetype,
  VoiceCardMeta,
  VoiceSliders,
  VoiceStudioProjectData,
} from '../contracts.js'
import type { SpatialDistanceModel, SpatialDraftConfig, SpatialMonitorMode, SpatialPanningModel } from './spatial-engine.js'
import { buttonView, emptyState, html, nothing, render, svg } from '@quajs/editor-controls'
import { VoiceStudioClient } from '../client.js'
import { defaultVoiceSliders, FISH_AUDIO_ATTRIBUTION, VOICE_STUDIO_ID } from '../contracts.js'
import { EffectsTab } from './effects-tab.js'
import { glyph } from './glyph.js'
import { duplicateIds, exportOutdated, matchesTake, needsUpdate, preferredTake, publishedAudio } from './matching.js'
import {
  bakeBinauralWav,
  buildInsertSpatialDecoratorEdit,
  clampNumber,
  defaultSpatialDraftConfig,
  formatRoomDecoratorSnippet,
  formatSpatialDecoratorSnippet,
  getSpatialTargetCompatibility,
  normalizeAzimuthDeg,
  polarToRadarPoint,
  radarPointToPolar,
  SPATIAL_PRESET_ITEMS,
  SpatialPreviewEngine,
  spatialRoomItems,
} from './spatial-engine.js'

// Ensure <qua-empty-state> custom element is registered once.
if (typeof document !== 'undefined' && !customElements.get('qua-empty-state'))
  void emptyState('')

type StudioTab = 'director' | 'sculptor' | 'spatial' | 'effects'
type LineFilter = 'all' | 'unvoiced' | 'alerts' | 'pinned' | 'stale'

const ACTING_MODES = [
  'normal',
  'soft',
  'tease',
  'tense',
  'whisper',
  'cry_soft',
  'cry_intense',
  'shout',
  'panic',
  'cold',
] as const

const SPEAKER_TOKENS = [
  'var(--editor-accent)',
  'var(--editor-info)',
  'var(--editor-success)',
  'var(--editor-warning)',
  'var(--editor-purple)',
  'var(--editor-cyan)',
  'var(--editor-orange)',
  'var(--editor-danger)',
]

function speakerColor(name: string): string {
  let h = 0
  for (let i = 0; i < name.length; i++)
    h = ((h << 5) - h + name.charCodeAt(i)) | 0
  return SPEAKER_TOKENS[Math.abs(h) % SPEAKER_TOKENS.length]!
}

function qcDotClass(status?: string): string {
  if (status === 'green')
    return 'vs-dot vs-dot-green'
  if (status === 'yellow')
    return 'vs-dot vs-dot-yellow'
  if (status === 'red')
    return 'vs-dot vs-dot-red'
  return 'vs-dot vs-dot-idle'
}

export class VoiceStudioPanel implements EditorPluginPanel {
  private readonly root: HTMLDivElement
  private readonly statusNode: HTMLSpanElement
  private readonly usesFooterStatus: boolean
  private readonly client = new VoiceStudioClient(undefined, (globalThis as { quaEditor?: EditorBridge }).quaEditor?.voiceStudioRequest)
  private generation = 0
  private sourceRevision = ''
  private dirty = false
  private conflicts = new Set<string>()
  private scanTimer?: ReturnType<typeof setTimeout>
  private playback = 0
  private seedTranscript = ''
  private readonly audio = new Audio()
  private readonly spatialEngine: SpatialPreviewEngine
  private readonly effects: EffectsTab

  // Spatial / HRTF workbench state
  private spatialConfig: SpatialDraftConfig = defaultSpatialDraftConfig()
  private spatialMonitorMode: SpatialMonitorMode = 'hrtf'
  private spatialRoom = ''
  private directorSpatialMonitor: SpatialMonitorMode = 'dry'
  private spatialAuditionSource: 'test-pulse' | 'selected-take' | string = 'test-pulse'
  private spatialLoop = true
  private spatialPlaying = false
  private spatialDragging = false
  private bakedWavUrl?: string
  private bakedWavFilename = ''
  private bakedWavSummary = ''

  private project?: EditorProject
  private visible = false
  private tab: StudioTab = 'director'
  private filter: LineFilter = 'all'
  private chapterFilter = ''
  private speakerFilter = ''
  private visibleLimit = 200
  private busy = false
  private statusText = '就绪，点击刷新工程以扫描剧本'
  private health?: DaemonHealth

  // Director state
  private lines: DirectorLineItem[] = []
  private chapters: string[] = []
  private speakers: string[] = []
  private selectedLineId = ''
  private selectedTakeId = ''
  private tweakOpen = false
  private tweakMode = 'normal'
  private tweakTemp = 0.9
  private activeBlobUrl?: string
  private playingTakeId = ''

  // Sculptor state
  private voices: VoiceCardMeta[] = []
  private archetypes: VoiceArchetype[] = []
  private sculptCharId = ''
  private sculptDisplayName = ''
  private sculptLang: 'zh' | 'ja' = 'zh'
  private sculptPersona = ''
  private sculptSliders: VoiceSliders = defaultVoiceSliders()
  private sculptArchetypeMix: Record<string, number> = {}
  private sculptSeeds: SeedCandidate[] = []
  private selectedSeedPath = ''
  private sculptAuditionText = '今天的晚风很轻，我们一起沿着河岸慢慢走回去吧。'
  private lastDspMs?: number
  private lastDspPeaks: number[] = []
  private dspDebounce?: ReturnType<typeof setTimeout>

  private readonly onKeyDown = (ev: KeyboardEvent): void => {
    if (!this.visible || this.tab !== 'director' || this.busy || ev.isComposing || ev.keyCode === 229)
      return
    const tag = (ev.target as HTMLElement | null)?.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON')
      return

    const line = this.selectedLine()
    if (!line)
      return

    if (ev.key === 'r' || ev.key === 'R') {
      ev.preventDefault()
      void this.triggerReroll(line, ev.shiftKey ? 4 : 1)
    }
    else if (ev.key === 't' || ev.key === 'T') {
      ev.preventDefault()
      this.tweakOpen = !this.tweakOpen
      this.renderView()
    }
    else if (ev.key === ' ') {
      ev.preventDefault()
      const take = this.selectedTake(line) ?? publishedAudio(line)
      if (take)
        void this.togglePlayTake(take)
    }
    else if (ev.key === 'Enter') {
      const take = this.selectedTake(line)
      if (take && !take.pinned) {
        ev.preventDefault()
        void this.pinTake(line, take.take_id)
      }
    }
    else if (['1', '2', '3', '4'].includes(ev.key)) {
      const idx = Number(ev.key) - 1
      const take = line.takes[idx]
      if (take) {
        ev.preventDefault()
        this.selectedTakeId = take.take_id
        this.renderView()
        void this.togglePlayTake(take, true)
      }
    }
  }

  constructor(
    private readonly host: HTMLElement,
    private readonly context: EditorPluginContext,
  ) {
    this.root = document.createElement('div')
    this.root.className = 'voice-studio'
    this.root.addEventListener('keydown', this.onKeyDown)
    this.host.append(this.root)

    this.statusNode = document.createElement('span')
    this.statusNode.setAttribute('role', 'status')
    if (this.context.mountStatus) {
      this.usesFooterStatus = true
      this.context.mountStatus(this.statusNode)
    }
    else {
      this.usesFooterStatus = false
    }

    this.spatialEngine = new SpatialPreviewEngine(() => {
      this.spatialPlaying = false
      this.playingTakeId = ''
      this.renderView()
    })

    this.effects = new EffectsTab({ context, render: () => this.renderView(), setStatus: text => this.setStatus(text) })

    this.audio.addEventListener('ended', () => {
      this.playingTakeId = ''
      this.renderView()
    })

    this.setStatus(this.statusText)
    this.renderView()
  }

  private setStatus(text: string): void {
    this.statusText = text
    this.statusNode.textContent = text
    this.statusNode.title = text
  }

  update(project: EditorProject): void {
    const changed = this.project?.root !== project.root
    const revision = JSON.stringify(project.entries.filter(e => e.path.endsWith('.qs') || e.path.endsWith('voice-readings.json') || e.path === 'voice-takes.json').map(e => [e.path, e.modified, e.size]))
    if (!changed && revision !== this.sourceRevision) {
      this.dirty = true
      this.stopAudio()
      this.scheduleScan()
    }
    this.sourceRevision = revision
    this.project = project
    this.effects.update(project, this.visible && this.tab === 'effects')
    if (changed) {
      this.spatialRoom = ''
      this.spatialConfig = { ...this.spatialConfig, room: undefined }
      this.generation++
      this.dirty = false
      this.conflicts.clear()
      clearTimeout(this.scanTimer)
      this.stopAudio()
      this.busy = false
      this.lines = []
      this.chapters = []
      this.speakers = []
      this.voices = []
      this.archetypes = []
      this.sculptSeeds = []
      this.selectedSeedPath = this.selectedLineId = this.selectedTakeId = ''
      this.sculptCharId = this.sculptDisplayName = this.sculptPersona = ''
      this.sculptSliders = defaultVoiceSliders()
      this.sculptArchetypeMix = {}
      this.filter = 'all'
      this.chapterFilter = this.speakerFilter = ''
      this.lastDspPeaks = []
      this.lastDspMs = undefined
      this.tweakOpen = false
      this.setStatus('就绪，点击刷新工程以扫描剧本')
    }
    if (changed && this.visible)
      void this.refreshProject()
    else
      this.renderView()
  }

  revealSource(location: EditorSourceLocation | undefined): void {
    if (!location || !location.path.endsWith('.qs'))
      return
    const hit = this.lines.find(l => (location.path === l.source_file || location.path.endsWith(`/${l.source_file}`)) && l.line_number === location.line)
    if (hit) {
      this.selectLine(hit)
      this.renderView()
    }
  }

  setVisible(visible: boolean): void {
    const wasVisible = this.visible
    this.visible = visible
    if (!visible)
      this.stopAudio()
    if (visible && this.tab === 'effects')
      this.effects.show()
    if (visible && !this.busy && (this.dirty || this.lines.length === 0 || !wasVisible) && this.project?.root)
      void this.refreshProject()
    this.renderView()
  }

  dispose(): void {
    this.root.removeEventListener('keydown', this.onKeyDown)
    this.generation++
    this.project = undefined
    clearTimeout(this.scanTimer)
    this.stopAudio()
    this.spatialEngine.dispose()
    this.effects.dispose()
    if (this.bakedWavUrl) {
      URL.revokeObjectURL(this.bakedWavUrl)
      this.bakedWavUrl = undefined
    }
    this.statusNode.textContent = ''
    this.root.remove()
  }

  private stopAudio(): void {
    this.playback++
    this.audio.pause()
    this.audio.removeAttribute('src')
    this.spatialEngine.stop()
    this.spatialPlaying = false
    this.effects.stop()
    if (this.activeBlobUrl)
      URL.revokeObjectURL(this.activeBlobUrl)
    this.activeBlobUrl = undefined
    this.playingTakeId = ''
    if (this.dspDebounce)
      clearTimeout(this.dspDebounce)
  }

  private scheduleScan(): void {
    clearTimeout(this.scanTimer)
    this.scanTimer = setTimeout(() => {
      if (!this.visible || !this.dirty)
        return
      if (this.busy)
        this.scheduleScan()
      else
        void this.refreshProject()
    }, 350)
  }

  private sourcePath(line: DirectorLineItem): string {
    const relative = `src/game/scenes/${line.source_file}`
    return this.project?.files.includes(line.source_file) ? line.source_file : relative
  }

  private characterId(speaker: string): string {
    const base = speaker.split(/[（(]/)[0]!.trim()
    return !this.voices.some(v => v.character_id === speaker) && this.voices.some(v => v.character_id === base) ? base : speaker
  }

  private blocked(line: DirectorLineItem): boolean {
    return this.dirty || this.conflicts.has(line.line_id)
  }

  private chapterBlocked(line?: DirectorLineItem): boolean {
    return !line || this.lines.some(l => l.chapter_id === line.chapter_id && (this.blocked(l) || needsUpdate(l)))
  }

  private async refreshProject(): Promise<void> {
    if (!this.project?.root)
      return
    this.dirty = false
    this.busy = true
    this.setStatus('正在扫描 .qs 剧本与角色声卡…')
    this.renderView()
    const generation = this.generation
    try {
      const [health, scan, voiceRes] = await Promise.all([
        this.client.health(),
        this.client.scanProject(this.project.root),
        this.client.listVoices(this.project.root),
      ])
      if (generation !== this.generation)
        return
      this.health = health
      this.lines = scan.lines
      this.conflicts = duplicateIds(scan.lines)
      this.chapters = [...new Set(scan.lines.map(l => l.chapter_id))]
      this.speakers = Object.keys(scan.bySpeaker)
      this.voices = voiceRes.voices
      this.archetypes = voiceRes.archetypes
      if (!this.chapters.includes(this.chapterFilter))
        this.chapterFilter = ''
      if (!this.speakers.includes(this.speakerFilter))
        this.speakerFilter = ''
      const selected = this.selectedLine() ?? this.lines[0]
      if (selected)
        this.selectLine(selected)
      else
        this.selectedLineId = this.selectedTakeId = ''
      if (!this.sculptCharId && this.speakers.length > 0) {
        this.sculptCharId = this.speakers[0]!
        this.sculptDisplayName = this.speakers[0]!
      }
      this.setStatus(`已加载 ${scan.totalLines} 句台词（${scan.numFiles} 场），${this.voices.length} 张声卡`)
    }
    catch (err) {
      if (generation !== this.generation)
        return
      this.dirty = true
      this.setStatus(`扫描失败：${err instanceof Error ? err.message : String(err)}`)
      this.context.reportError(err)
    }
    finally {
      if (generation === this.generation) {
        this.busy = false
        this.renderView()
      }
    }
  }

  private selectLine(line: DirectorLineItem): void {
    this.selectedLineId = line.line_id
    this.selectedTakeId = preferredTake(line)?.take_id ?? ''
    const mode = typeof line.voice_act?.mode === 'string' ? line.voice_act.mode : 'normal'
    this.tweakMode = mode
  }

  private selectedLine(): DirectorLineItem | undefined {
    return this.lines.find(l => l.line_id === this.selectedLineId)
  }

  private selectedTake(line: DirectorLineItem): TakeRecord | undefined {
    return line.takes.find(t => t.take_id === this.selectedTakeId) ?? preferredTake(line)
  }

  private filteredLines(): DirectorLineItem[] {
    return this.lines.filter((line) => {
      if (this.chapterFilter && line.chapter_id !== this.chapterFilter)
        return false
      if (this.speakerFilter && line.speaker !== this.speakerFilter)
        return false
      if (this.filter === 'unvoiced')
        return line.takes.length === 0 && !line.published_take
      if (this.filter === 'stale')
        return this.conflicts.has(line.line_id) || needsUpdate(line) || exportOutdated(line)
      if (this.filter === 'pinned')
        return !this.blocked(line) && matchesTake(line, line.pinned_take)
      if (this.filter === 'alerts') {
        const best = preferredTake(line)
        return Boolean(matchesTake(line, best) && (best.qc_status !== 'green' || best.qc_score < 75))
      }
      return true
    })
  }

  private async togglePlayTake(take: TakeRecord | { take_id: string, asset: string }, forcePlay = false): Promise<void> {
    if (!this.project)
      return
    if (!forcePlay && this.playingTakeId === take.take_id && (!this.audio.paused || this.spatialPlaying)) {
      this.audio.pause()
      this.spatialEngine.stop()
      this.spatialPlaying = false
      this.playingTakeId = ''
      this.renderView()
      return
    }
    const playback = ++this.playback
    const generation = this.generation
    try {
      const url = 'asset' in take
        ? await this.context.assetUrl(this.project.root, take.asset, false)
        : await this.client.fetchAudioBlobUrl(take.audio_path)
      if (playback !== this.playback) {
        if (!('asset' in take))
          URL.revokeObjectURL(url)
        return
      }
      if (this.activeBlobUrl)
        URL.revokeObjectURL(this.activeBlobUrl)
      this.activeBlobUrl = 'asset' in take ? undefined : url
      this.playingTakeId = take.take_id
      this.renderView()
      if (this.directorSpatialMonitor !== 'dry') {
        this.audio.pause()
        this.spatialPlaying = true
        await this.spatialEngine.playUrl(url, this.spatialConfig, this.directorSpatialMonitor, false)
      }
      else {
        this.spatialEngine.stop()
        this.spatialPlaying = false
        this.audio.src = url
        await this.audio.play()
      }
    }
    catch (err) {
      if (generation !== this.generation || playback !== this.playback)
        return
      this.spatialPlaying = false
      this.playingTakeId = ''
      this.setStatus(`试听失败：${err instanceof Error ? err.message : String(err)}`)
      this.renderView()
    }
  }

  private async playAudioPath(audioPath: string): Promise<void> {
    const playback = ++this.playback
    const generation = this.generation
    try {
      const url = await this.client.fetchAudioBlobUrl(audioPath)
      if (playback !== this.playback) {
        URL.revokeObjectURL(url)
        return
      }
      if (this.activeBlobUrl)
        URL.revokeObjectURL(this.activeBlobUrl)
      this.activeBlobUrl = url
      this.audio.src = url
      await this.audio.play()
    }
    catch (err) {
      if (generation !== this.generation || playback !== this.playback)
        return
      this.setStatus(`试听失败：${err instanceof Error ? err.message : String(err)}`)
      this.renderView()
    }
  }

  private async triggerReroll(line: DirectorLineItem, bestOf: number): Promise<void> {
    if (!this.project?.root || this.busy || this.blocked(line))
      return
    this.busy = true
    this.setStatus(bestOf > 1
      ? `正在并发 Best-of-${bestOf} 重抽 ${line.line_id}…`
      : `正在重抽 ${line.line_id}…`)
    this.renderView()
    const generation = this.generation
    try {
      const views = await this.client.reroll({
        projectRoot: this.project.root,
        lineId: line.line_id,
        chapterId: line.chapter_id,
        speaker: line.speaker,
        characterId: this.characterId(line.speaker),
        qvmlRaw: line.qvml_raw,
        contentHash: line.content_hash,
        actingMode: this.tweakMode,
        bestOf,
        temperature: this.tweakTemp,
      })
      if (generation !== this.generation)
        return
      const newTakes = views.map(v => v.take)
      line.takes = [...newTakes, ...line.takes.filter(old => !newTakes.some(n => n.take_id === old.take_id))]
      line.takes.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.qc_score - a.qc_score)
      const pinned = line.takes.find(t => t.pinned)
      if (pinned)
        line.pinned_take = pinned
      if (views[0]) {
        this.selectedTakeId = views[0].take.take_id
        this.setStatus(`完成 ${views.length} 抽，最高 QC ${views[0].qc.score.toFixed(1)}，RTF ${views[0].rtf.toFixed(3)}（${views[0].prefix_cache_hit ? 'KV-Prefix 命中' : '冷启动缓存'}）`)
        void this.togglePlayTake(views[0].take, true)
      }
    }
    catch (err) {
      if (generation !== this.generation)
        return
      this.setStatus(`重抽失败：${err instanceof Error ? err.message : String(err)}`)
    }
    finally {
      if (generation === this.generation) {
        this.busy = false
        this.renderView()
      }
    }
  }

  private async pinTake(line: DirectorLineItem, takeId: string): Promise<void> {
    if (!this.project?.root || this.busy || this.blocked(line) || !matchesTake(line, line.takes.find(t => t.take_id === takeId)))
      return
    this.busy = true
    this.renderView()
    const generation = this.generation
    try {
      const pinned = await this.client.pinTake(this.project.root, takeId)
      if (generation !== this.generation || !matchesTake(line, pinned))
        return
      line.takes = line.takes.map(t => ({ ...t, pinned: t.take_id === pinned.take_id }))
      line.pinned_take = pinned
      this.setStatus(`已钉选定稿 Take #${pinned.take_index}（${line.line_id}）`)
    }
    catch (err) {
      if (generation !== this.generation)
        return
      this.setStatus(`钉选失败：${err instanceof Error ? err.message : String(err)}`)
    }
    finally {
      if (generation === this.generation) {
        this.busy = false
        this.renderView()
      }
    }
  }

  private async autoHealActiveChapter(): Promise<void> {
    const line = this.selectedLine() ?? this.lines[0]
    if (!this.project?.root || !line || this.busy || this.chapterBlocked(line))
      return
    this.busy = true
    this.setStatus(`正在对章节 ${line.chapter_id} 执行自动 QC 修复…`)
    this.renderView()
    const generation = this.generation
    try {
      const chapterLines = this.lines.filter(l => l.chapter_id === line.chapter_id)
      const res = await this.client.autoHealChapter(
        this.project.root,
        line.chapter_id,
        chapterLines.map(l => ({
          line_id: l.line_id,
          speaker: l.speaker,
          character_id: this.characterId(l.speaker),
          qvml_raw: l.qvml_raw,
          acting_mode: typeof l.voice_act?.mode === 'string' ? l.voice_act.mode : 'normal',
          content_hash: l.content_hash,
        })),
      )
      if (generation !== this.generation)
        return
      this.setStatus(`自动修复完成：已修复 ${res.healedCount} 句，剩余待人工终审 ${res.remainingAlerts.length} 句`)
      if (generation !== this.generation)
        return
      await this.refreshProject()
    }
    catch (err) {
      if (generation !== this.generation)
        return
      this.setStatus(`自动修复失败：${err instanceof Error ? err.message : String(err)}`)
    }
    finally {
      if (generation === this.generation) {
        this.busy = false
        this.renderView()
      }
    }
  }

  private async packActiveChapter(): Promise<void> {
    const line = this.selectedLine() ?? this.lines[0]
    if (!this.project?.root || !line || this.busy || this.chapterBlocked(line))
      return
    this.busy = true
    this.setStatus(`正在将章节 ${line.chapter_id} 打包为 48 kHz .qaab 语音包…`)
    this.renderView()
    const generation = this.generation
    try {
      const res = await this.client.packChapterQaab(this.project.root, line.chapter_id)
      if (generation !== this.generation)
        return
      this.setStatus(`打包成功：${res.tracks} 轨已输出到 ${res.bankPath}（${res.compressionRatio.toFixed(1)}× 压缩，${res.attribution}）`)
    }
    catch (err) {
      if (generation !== this.generation)
        return
      this.setStatus(`打包失败：${err instanceof Error ? err.message : String(err)}`)
    }
    finally {
      if (generation === this.generation) {
        this.busy = false
        this.renderView()
      }
    }
  }

  // ---- Sculptor Actions ----------------------------------------------------

  private async generateSculptSeeds(): Promise<void> {
    if (!this.project?.root || !this.sculptCharId || this.busy)
      return
    this.busy = true
    this.setStatus(`正在为 ${this.sculptDisplayName || this.sculptCharId} 孵化 4 条原型种子…`)
    this.renderView()
    const generation = this.generation
    try {
      const transcript = this.sculptAuditionText
      const seeds = await this.client.generateSeeds(
        this.project.root,
        this.sculptCharId,
        this.sculptAuditionText,
        [101, 202, 303, 404],
      )
      if (generation !== this.generation)
        return
      this.sculptSeeds = seeds
      this.seedTranscript = transcript
      if (this.sculptSeeds[0]) {
        this.selectedSeedPath = this.sculptSeeds[0].audioPath
        void this.playAudioPath(this.selectedSeedPath)
      }
      this.setStatus(`已孵化 ${this.sculptSeeds.length} 条原型种子，拖动声道滑块即可实时试听`)
    }
    catch (err) {
      if (generation !== this.generation)
        return
      this.setStatus(`种子生成失败：${err instanceof Error ? err.message : String(err)}`)
    }
    finally {
      if (generation === this.generation) {
        this.busy = false
        this.renderView()
      }
    }
  }

  private scheduleDspPreview(): void {
    if (!this.selectedSeedPath)
      return
    if (this.dspDebounce)
      clearTimeout(this.dspDebounce)
    this.dspDebounce = setTimeout(() => {
      void this.runDspPreview()
    }, 90)
  }

  private async runDspPreview(): Promise<void> {
    if (!this.selectedSeedPath)
      return
    const playback = ++this.playback
    const generation = this.generation
    try {
      const res = await this.client.previewDsp(this.selectedSeedPath, this.sculptSliders)
      if (playback !== this.playback)
        return
      this.lastDspMs = res.dspLatencyMs
      this.lastDspPeaks = res.waveformPeaks
      const bytes = Uint8Array.from(atob(res.wavBase64), c => c.charCodeAt(0))
      const blob = new Blob([bytes], { type: 'audio/wav' })
      if (this.activeBlobUrl)
        URL.revokeObjectURL(this.activeBlobUrl)
      this.activeBlobUrl = URL.createObjectURL(blob)
      this.audio.src = this.activeBlobUrl
      await this.audio.play()
      this.setStatus(`实时声道 DSP 预览完成（${res.dspLatencyMs.toFixed(1)} ms）`)
    }
    catch (err) {
      if (generation !== this.generation || playback !== this.playback)
        return
      this.setStatus(`DSP 预览失败：${err instanceof Error ? err.message : String(err)}`)
    }
    this.renderView()
  }

  private async bakeCurrentVoiceCard(): Promise<void> {
    if (!this.project?.root || !this.sculptCharId || !this.selectedSeedPath || this.busy)
      return
    this.busy = true
    this.setStatus(`正在为 ${this.sculptCharId} 固化 3+5 .qvoice 声卡…`)
    this.renderView()
    const generation = this.generation
    try {
      const meta = await this.client.bakeVoice({
        projectRoot: this.project.root,
        characterId: this.sculptCharId,
        displayName: this.sculptDisplayName || this.sculptCharId,
        personaPrompt: this.sculptPersona,
        preferredLang: this.sculptLang,
        archetypeMix: this.sculptArchetypeMix,
        sliders: this.sculptSliders,
        seed: this.sculptSeeds.find(seed => seed.audioPath === this.selectedSeedPath)!.seed,
        seedAudioPath: this.selectedSeedPath,
        seedTranscript: this.seedTranscript,
        bakeEmotions: true,
      })
      if (generation !== this.generation)
        return
      this.setStatus(`已固化 ${meta.character_id}.qvoice（${Object.keys(meta.anchors).length} 个锚点）`)
      if (generation !== this.generation)
        return
      await this.refreshProject()
    }
    catch (err) {
      if (generation !== this.generation)
        return
      this.setStatus(`烘焙 .qvoice 失败：${err instanceof Error ? err.message : String(err)}`)
    }
    finally {
      if (generation === this.generation) {
        this.busy = false
        this.renderView()
      }
    }
  }

  // ---- Rendering -----------------------------------------------------------

  private renderWaveform(peaks: number[]): unknown {
    const bars = peaks.length > 0 ? peaks : Array.from({ length: 24 }, (_, i) => 0.15 + ((i * 7) % 5) * 0.12)
    return html`
      <span class="vs-wave" aria-hidden="true">
        ${bars.slice(0, 32).map(p => html`<i style=${`height:${Math.max(12, Math.round(p * 100))}%`}></i>`)}
      </span>
    `
  }

  private renderView(): void {
    const visibleLines = this.filteredLines()
    const currentLine = this.selectedLine()
    const currentTake = currentLine ? this.selectedTake(currentLine) : undefined
    const hwText = this.health
      ? `${this.health.hardware.status_badge}${this.health.modelLoaded ? ` (${this.health.activeMemoryGb.toFixed(1)} GB)` : ''}`
      : '检测加速设备…'

    const tpl = html`
      <div class="vs-header">
        <div class="vs-tabs" role="tablist" aria-label="配音工作区模式">
          <button
            type="button"
            role="tab"
            class="vs-tab"
            aria-selected=${this.tab === 'director' ? 'true' : 'false'}
            @click=${() => {
              this.effects.stop()
              this.tab = 'director'
              this.renderView()
            }}
          >剧本配音导演台</button>
          <button
            type="button"
            role="tab"
            class="vs-tab"
            aria-selected=${this.tab === 'sculptor' ? 'true' : 'false'}
            @click=${() => {
              this.effects.stop()
              this.tab = 'sculptor'
              this.renderView()
            }}
          >声线塑形</button>
          <button
            type="button"
            role="tab"
            class="vs-tab"
            aria-selected=${this.tab === 'spatial' ? 'true' : 'false'}
            @click=${() => {
              this.effects.stop()
              this.tab = 'spatial'
              const line = this.selectedLine()
              if (line && !this.spatialConfig.characterId)
                this.spatialConfig = { ...this.spatialConfig, characterId: line.speaker }
              this.renderView()
            }}
          >空间声场 / HRTF</button>
          <button
            type="button"
            role="tab"
            class="vs-tab"
            aria-selected=${this.tab === 'effects' ? 'true' : 'false'}
            @click=${() => {
              this.tab = 'effects'
              this.stopAudio()
              this.effects.show()
              this.renderView()
            }}
          >录音音效</button>
        </div>

        <div class="vs-header-right">
          ${buttonView('刷新工程', () => void this.refreshProject(), { disabled: this.busy, busy: this.busy, icon: glyph('refresh') })}
          <span class="vs-hw-pill" title="本地推理设备状态">${hwText}</span>
          <span class="vs-attribution-badge" title="Fish Audio Community License v1.0">${FISH_AUDIO_ATTRIBUTION}</span>
        </div>
      </div>

      ${!this.usesFooterStatus ? html`<div class="vs-statusbar" role="status">${this.statusText}</div>` : nothing}

      ${this.tab === 'director'
        ? this.renderDirectorTab(visibleLines, currentLine, currentTake)
        : this.tab === 'sculptor'
          ? this.renderSculptorTab()
          : this.tab === 'effects'
            ? this.effects.render()
            : this.renderSpatialTab(currentLine, currentTake)}
    `
    render(tpl, this.root)
  }

  private renderDirectorTab(
    visibleLines: DirectorLineItem[],
    currentLine: DirectorLineItem | undefined,
    currentTake: TakeRecord | undefined,
  ): unknown {
    return html`
      <div class="vs-toolbar" role="toolbar" aria-label="台词筛选与批量操作">
        <div class="vs-filters">
          ${([
            ['all', `全部 (${this.lines.length})`],
            ['stale', `待更新 (${this.lines.filter(l => this.conflicts.has(l.line_id) || needsUpdate(l) || exportOutdated(l)).length})`],
            ['unvoiced', '未配音'],
            ['alerts', 'QC 告警'],
            ['pinned', '已定稿'],
          ] as const).map(([key, label]) => html`
            <button
              type="button"
              class="vs-pill"
              aria-pressed=${this.filter === key ? 'true' : 'false'}
              @click=${() => {
                this.filter = key
                this.visibleLimit = 200
                const first = this.filteredLines()[0]
                if (first)
                  this.selectLine(first)
                this.renderView()
              }}
            >${label}</button>
          `)}
          <select
            class="vs-select"
            aria-label="按章节筛选"
            .value=${this.chapterFilter}
            @change=${(e: Event) => {
              this.chapterFilter = (e.target as HTMLSelectElement).value
              this.visibleLimit = 200
              this.renderView()
            }}
          >
            <option value="">全部章节 (${this.chapters.length})</option>
            ${this.chapters.map(c => html`<option value=${c}>${c}</option>`)}
          </select>
          <select
            class="vs-select"
            aria-label="按角色筛选"
            .value=${this.speakerFilter}
            @change=${(e: Event) => {
              this.speakerFilter = (e.target as HTMLSelectElement).value
              this.visibleLimit = 200
              this.renderView()
            }}
          >
            <option value="">全部角色</option>
            ${this.speakers.map(s => html`<option value=${s}>${s}</option>`)}
          </select>
        </div>
        <div class="vs-actions">
          <select
            class="vs-select"
            aria-label="导演台试听监听模式"
            title="选择导演台试听时的空间监听模式"
            .value=${this.directorSpatialMonitor}
            @change=${(e: Event) => {
              this.directorSpatialMonitor = (e.target as HTMLSelectElement).value as SpatialMonitorMode
              if (this.spatialPlaying)
                this.spatialEngine.updateSpatial(this.spatialConfig, this.directorSpatialMonitor)
              this.renderView()
            }}
          >
            <option value="dry">监听：干声</option>
            <option value="hrtf">监听：HRTF 耳机</option>
            <option value="equalpower">监听：立体声降级</option>
          </select>
          ${buttonView('整章自动修复', () => void this.autoHealActiveChapter(), { disabled: this.busy || this.chapterBlocked(currentLine), icon: glyph('sparkles') })}
          ${buttonView('打包 .qaab', () => void this.packActiveChapter(), { disabled: this.busy || this.chapterBlocked(currentLine), icon: glyph('package') })}
        </div>
      </div>

      <div class="vs-director-grid">
        <div class="vs-line-list" role="listbox" aria-label="剧本台词列表">
          ${visibleLines.length === 0
            ? html`<qua-empty-state heading="暂无匹配台词" description="打开包含 .qs 剧本的工程并刷新，或调整筛选条件。"></qua-empty-state>`
            : html`
                ${visibleLines.slice(0, this.visibleLimit).map((line) => {
                  const best = preferredTake(line)
                  const selected = line.line_id === this.selectedLineId
                  const mode = typeof line.voice_act?.mode === 'string' ? line.voice_act.mode : 'normal'
                  const clip = best ?? publishedAudio(line)
                  const playing = clip?.take_id === this.playingTakeId
                  return html`
                  <div
                    role="option"
                    tabindex="0"
                    aria-selected=${String(selected)}
                    class=${`vs-line-card ${selected ? 'is-selected' : ''}`}
                    @click=${() => {
                      this.selectLine(line)
                      this.renderView()
                    }}
                    @keydown=${(e: KeyboardEvent) => {
                      if (e.target !== e.currentTarget)
                        return
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        this.selectLine(line)
                        this.renderView()
                      }
                    }}
                  >
                    <span class="vs-lineno">L${line.line_number}</span>
                    <span
                      class="vs-speaker-tag"
                      title=${line.speaker}
                      style=${`--spk-color:${speakerColor(line.speaker)}`}
                    >${line.speaker}</span>
                    <div class="vs-line-body">
                      <div class="vs-line-text" title=${line.subtitle_clean}>${line.subtitle_clean}</div>
                      <div class="vs-line-meta">
                        ${this.conflicts.has(line.line_id)
                          ? html`<span class="vs-capsule vs-stale">编号重复</span>`
                          : needsUpdate(line)
                            ? html`<span class="vs-capsule vs-stale">台词已变更 · 配音待更新</span>`
                            : exportOutdated(line)
                              ? html`<span class="vs-capsule vs-stale">待重新导出</span>`
                              : line.published_take ? html`<span class="vs-capsule">已导出</span>` : nothing}
                        ${line.branch_key ? html`<span class="vs-capsule">${line.branch_key} · ${(line.branch_index ?? 0) + 1}</span>` : nothing}
                        <span class="vs-capsule">${mode}</span>
                        ${line.events.map(ev => html`<span class="vs-capsule vs-capsule-ev">${ev}</span>`)}
                        <span class="vs-file-tag">${line.source_file}</span>
                      </div>
                    </div>
                    <div class="vs-qc-lights" title=${best ? `QC ${best.qc_score.toFixed(1)} (${best.qc_status})` : line.published_take ? '已导出' : '未配音'}>
                      <span class=${qcDotClass(best?.qc_status)} aria-hidden="true"></span>
                      <span class="vs-score">${best ? Math.round(best.qc_score) : '—'}</span>
                    </div>
                    <div class="vs-quick-btns">
                      <button
                        type="button"
                        class="icon-button"
                        aria-label=${playing ? `停止试听 ${line.line_id}` : `试听 ${line.line_id}`}
                        title=${playing ? '停止试听 (Space)' : '试听 (Space)'}
                        ?disabled=${!clip}
                        @click=${(e: Event) => {
                          e.stopPropagation()
                          if (clip)
                            void this.togglePlayTake(clip)
                        }}
                      >${glyph(playing ? 'stop' : 'play')}</button>
                      <button
                        type="button"
                        class="icon-button"
                        aria-label=${`单抽重录 ${line.line_id}`}
                        title="单抽换气 (R)"
                        ?disabled=${this.busy || this.blocked(line)}
                        @click=${(e: Event) => {
                          e.stopPropagation()
                          this.selectLine(line)
                          void this.triggerReroll(line, 1)
                        }}
                      >${glyph('refresh')}</button>
                      <button
                        type="button"
                        class="editor-button vs-batch-btn"
                        data-variant="quiet"
                        aria-label=${`Best-of-4 并发重抽 ${line.line_id}`}
                        title="Best-of-4 并发抽卡 (Shift+R)"
                        ?disabled=${this.busy || this.blocked(line)}
                        @click=${(e: Event) => {
                          e.stopPropagation()
                          this.selectLine(line)
                          void this.triggerReroll(line, 4)
                        }}
                      >×4</button>
                      <button
                        type="button"
                        class="icon-button"
                        data-active=${String(matchesTake(line, line.pinned_take))}
                        aria-label=${matchesTake(line, line.pinned_take) ? `已钉选定稿 ${line.line_id}` : `钉选定稿 ${line.line_id}`}
                        title="钉选定稿 (Enter)"
                        ?disabled=${this.busy || this.blocked(line) || !matchesTake(line, best) || best.pinned}
                        @click=${(e: Event) => {
                          e.stopPropagation()
                          if (best)
                            void this.pinTake(line, best.take_id)
                        }}
                      >${glyph('pin')}</button>
                    </div>
                  </div>
                `
                })}
                ${visibleLines.length > this.visibleLimit
                  ? html`
                      <div class="vs-load-more">
                        ${buttonView(`加载更多 (${this.visibleLimit} / ${visibleLines.length})`, () => {
                          this.visibleLimit += 200
                          this.renderView()
                        })}
                      </div>
                    `
                  : nothing}
              `}
        </div>

        <aside class="vs-inspector" aria-label="台词详情与 Take 历史">
          ${currentLine
            ? html`
                <div class="vs-inspector-head">
                  <strong title=${currentLine.line_id}>${currentLine.line_id}</strong>
                  <button
                    type="button"
                    class="vs-link-btn"
                    @click=${() => this.context.openSource({
                      path: this.sourcePath(currentLine),
                      line: currentLine.line_number,
                      column: 1,
                    })}
                  >跳转源码 L${currentLine.line_number}</button>
                </div>
                ${this.conflicts.has(currentLine.line_id)
                  ? html`<p class="vs-stale" role="alert">台词编号重复。请为每句设置独立的 @LineId，再刷新工程。</p>`
                  : needsUpdate(currentLine)
                    ? html`<p class="vs-stale" role="status">台词、说话人或演绎已变更，旧配音与本句不匹配。${matchesTake(currentLine, preferredTake(currentLine)) ? '请试听新版并重新定稿。' : '请重新生成配音并定稿。'}</p>`
                    : exportOutdated(currentLine)
                      ? html`<p class="vs-stale" role="status">游戏内的配音与当前定稿不一致，请重新导出。</p>`
                      : nothing}
                ${currentLine.existing_play_voice ? html`<span class="vs-file-tag">${currentLine.existing_play_voice}</span>` : nothing}
                ${publishedAudio(currentLine)
                  ? buttonView(this.playingTakeId === publishedAudio(currentLine)?.take_id ? '停止试听导出音频' : '试听导出音频', () => {
                      const exported = publishedAudio(currentLine)
                      if (exported)
                        void this.togglePlayTake(exported)
                    })
                  : nothing}
                <p class="vs-inspector-quote">${currentLine.qvml_raw}</p>

                <div class="vs-shortcut-bar">
                  ${buttonView('重抽 (R)', () => void this.triggerReroll(currentLine, 1), { disabled: this.busy || this.blocked(currentLine), icon: glyph('refresh') })}
                  ${buttonView('Best-of-4 (Shift+R)', () => void this.triggerReroll(currentLine, 4), { disabled: this.busy || this.blocked(currentLine), icon: glyph('sparkles') })}
                  ${buttonView('微调 (T)', () => {
                    this.tweakOpen = !this.tweakOpen
                    this.renderView()
                  }, { variant: this.tweakOpen ? 'primary' : 'default', icon: glyph('sliders') })}
                  ${buttonView('空间声场', () => {
                    this.spatialConfig = {
                      ...this.spatialConfig,
                      characterId: currentLine.speaker,
                      trackId: `voice:${currentLine.speaker || 'main'}`,
                    }
                    if (currentTake)
                      this.spatialAuditionSource = 'selected-take'
                    this.tab = 'spatial'
                    this.renderView()
                  }, { icon: glyph('headphones') })}
                </div>

                ${this.tweakOpen
                  ? html`
                      <div class="vs-tweak-box">
                        <label>演法与情绪锚点
                          <select
                            aria-label="演法与情绪锚点"
                            .value=${this.tweakMode}
                            @change=${(e: Event) => {
                              this.tweakMode = (e.target as HTMLSelectElement).value
                              this.renderView()
                            }}
                          >
                            ${ACTING_MODES.map(m => html`<option value=${m}>${m}</option>`)}
                          </select>
                        </label>
                        <label>温度 (${this.tweakTemp.toFixed(2)})
                          <input
                            type="range"
                            aria-label="采样温度"
                            min="0.55"
                            max="1.15"
                            step="0.05"
                            .value=${String(this.tweakTemp)}
                            @input=${(e: Event) => {
                              this.tweakTemp = Number((e.target as HTMLInputElement).value)
                              this.renderView()
                            }}
                          />
                        </label>
                      </div>
                    `
                  : nothing}

                <h4 class="vs-section-title">
                  <span>Take 历史</span>
                  <span><kbd class="vs-kbd">1</kbd>-<kbd class="vs-kbd">4</kbd> 试听 <kbd class="vs-kbd">Enter</kbd> 定稿</span>
                </h4>
                <div class="vs-take-stack" role="listbox" aria-label="Take 候选列表">
                  ${currentLine.takes.length === 0
                    ? html`<qua-empty-state heading="尚无候选 Take" description="点击重抽或按 R / Shift+R 生成候选录音。"></qua-empty-state>`
                    : currentLine.takes.map((take, idx) => html`
                        <div
                          role="option"
                          tabindex="0"
                          aria-selected=${String(currentTake?.take_id === take.take_id)}
                          class=${`vs-take-item ${currentTake?.take_id === take.take_id ? 'is-active' : ''} ${take.pinned && matchesTake(currentLine, take) ? 'is-pinned' : ''}`}
                          @click=${() => {
                            this.selectedTakeId = take.take_id
                            this.renderView()
                            void this.togglePlayTake(take, true)
                          }}
                          @keydown=${(e: KeyboardEvent) => {
                            if (e.target !== e.currentTarget)
                              return
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault()
                              this.selectedTakeId = take.take_id
                              this.renderView()
                              void this.togglePlayTake(take, true)
                            }
                          }}
                        >
                          <div class="vs-take-row">
                            <span class="vs-take-key">${idx < 4 ? idx + 1 : '–'}</span>
                            <strong>Take #${take.take_index}</strong>
                            <span class=${qcDotClass(take.qc_status)} aria-hidden="true"></span>
                            <span class="vs-score">${take.qc_score.toFixed(1)}</span>
                            <button
                              type="button"
                              class="editor-button vs-pin-btn"
                              data-variant=${take.pinned && matchesTake(currentLine, take) ? 'primary' : 'default'}
                              ?disabled=${this.busy || this.blocked(currentLine) || !matchesTake(currentLine, take) || take.pinned}
                              @click=${(e: Event) => {
                                e.stopPropagation()
                                void this.pinTake(currentLine, take.take_id)
                              }}
                            >${!matchesTake(currentLine, take) ? '旧版' : take.pinned ? '已定稿' : '定稿'}</button>
                          </div>
                          <div class="vs-take-metrics">
                            <span>${take.duration_sec.toFixed(2)}s</span>
                            <span>${take.acting_mode}</span>
                            <span>Seed ${take.seed}</span>
                            ${take.lufs != null ? html`<span>${take.lufs.toFixed(1)} LUFS</span>` : nothing}
                            ${take.campp_cosine != null ? html`<span>CAM++ ${take.campp_cosine.toFixed(2)}</span>` : nothing}
                          </div>
                          ${take.qc_flags.length > 0
                            ? html`<div class="vs-take-flags">${take.qc_flags.join(' / ')}</div>`
                            : nothing}
                        </div>
                      `)}
                </div>
              `
            : html`<qua-empty-state heading="选择一句台词" description="从左侧列表选择台词以查看 Take 历史与质检结果。"></qua-empty-state>`}
        </aside>
      </div>
    `
  }

  private renderSculptorTab(): unknown {
    const sliderSpecs: Array<{ key: keyof VoiceSliders, label: string, min: number, max: number, step: number }> = [
      { key: 'gender', label: '性别声区', min: -1, max: 1, step: 0.05 },
      { key: 'formant_age', label: '声道年龄共振峰', min: -1, max: 1, step: 0.05 },
      { key: 'pitch_semitones', label: '基频音高 (半音)', min: -6, max: 6, step: 0.25 },
      { key: 'brightness_db', label: '明亮度 (dB)', min: -6, max: 6, step: 0.25 },
      { key: 'breathiness', label: '气声空气感', min: 0, max: 1, step: 0.05 },
      { key: 'roughness', label: '微哑颗粒感', min: 0, max: 1, step: 0.05 },
      { key: 'cadence', label: '语速节奏', min: 0.8, max: 1.25, step: 0.02 },
      { key: 'dramatic_tension', label: '戏剧张力偏置', min: -0.3, max: 0.3, step: 0.02 },
    ]
    const activeVoice = this.voices.find(v => v.character_id === this.sculptCharId)

    return html`
      <div class="vs-sculptor-grid">
        <div class="vs-sculptor-left">
          <h4 class="vs-section-title">1. 角色与原型调色盘</h4>
          <div class="vs-form-row">
            <label class="vs-field-label">角色 ID
              <input
                type="text"
                .value=${this.sculptCharId}
                @input=${(e: Event) => { this.sculptCharId = (e.target as HTMLInputElement).value }}
              />
            </label>
            <label class="vs-field-label">语言偏好
              <select
                .value=${this.sculptLang}
                @change=${(e: Event) => {
                  this.sculptLang = (e.target as HTMLSelectElement).value as 'zh' | 'ja'
                  this.sculptAuditionText = this.sculptLang === 'ja'
                    ? '今夜の風は気持ちいいね。川沿いをゆっくり歩こう。'
                    : '今天的晚风很轻，我们一起沿着河岸慢慢走回去吧。'
                  this.renderView()
                }}
              >
                <option value="zh">中文 (ZH)</option>
                <option value="ja">日语 (JA)</option>
              </select>
            </label>
          </div>
          <label class="vs-full-label">试音种子文本
            <input
              type="text"
              .value=${this.sculptAuditionText}
              @input=${(e: Event) => { this.sculptAuditionText = (e.target as HTMLInputElement).value }}
            />
          </label>
          ${this.archetypes.length > 0
            ? html`<div class="vs-archetype-chips">
                ${this.archetypes.map(a => html`
                  <button
                    type="button"
                    class="vs-pill"
                    aria-pressed=${(this.sculptArchetypeMix[a.id] ?? 0) > 0 ? 'true' : 'false'}
                    @click=${() => {
                      this.sculptArchetypeMix = { [a.id]: 1.0 }
                      this.sculptSliders = { ...a.sliders }
                      this.sculptPersona = a.persona_hint
                      this.scheduleDspPreview()
                      this.renderView()
                    }}
                  >${a.label_zh}</button>
                `)}
              </div>`
            : nothing}
          <div class="vs-shortcut-bar">
            ${buttonView('孵化 4 条原型母种', () => void this.generateSculptSeeds(), { disabled: this.busy, icon: glyph('sparkles') })}
            ${buttonView(`DSP 试听${this.lastDspMs != null ? ` (${this.lastDspMs.toFixed(0)} ms)` : ''}`, () => void this.runDspPreview(), { disabled: !this.selectedSeedPath, icon: glyph('wave') })}
            ${buttonView('固化 3+5 .qvoice', () => void this.bakeCurrentVoiceCard(), { disabled: this.busy || !this.selectedSeedPath, variant: 'primary', icon: glyph('package') })}
          </div>

          <h4 class="vs-section-title">2. 8 维物理声道滑块（实时预览）</h4>
          <div class="vs-sliders">
            ${sliderSpecs.map(spec => html`
              <label class="vs-slider-row">
                <span title=${spec.label}>${spec.label}</span>
                <input
                  type="range"
                  min=${String(spec.min)}
                  max=${String(spec.max)}
                  step=${String(spec.step)}
                  .value=${String(this.sculptSliders[spec.key])}
                  @input=${(e: Event) => {
                    this.sculptSliders = {
                      ...this.sculptSliders,
                      [spec.key]: Number((e.target as HTMLInputElement).value),
                    }
                    this.scheduleDspPreview()
                    this.renderView()
                  }}
                />
                <code>${this.sculptSliders[spec.key].toFixed(2)}</code>
              </label>
            `)}
          </div>
          ${this.lastDspPeaks.length > 0 ? this.renderWaveform(this.lastDspPeaks) : nothing}
        </div>

        <div class="vs-sculptor-right">
          <h4 class="vs-section-title">母种候选 (${this.sculptSeeds.length})</h4>
          ${this.sculptSeeds.length === 0
            ? html`<qua-empty-state heading="尚未孵化原型母种" description="输入角色 ID 并点击“孵化 4 条原型母种”开始声线塑形。"></qua-empty-state>`
            : html`<div class="vs-seed-grid">
                ${this.sculptSeeds.map((s, idx) => html`
                  <button
                    type="button"
                    class=${`vs-seed-card ${this.selectedSeedPath === s.audioPath ? 'is-selected' : ''}`}
                    @click=${() => {
                      this.selectedSeedPath = s.audioPath
                      this.renderView()
                      void this.playAudioPath(s.audioPath)
                    }}
                  >
                    <strong>Seed #${idx + 1} (${s.seed})</strong>
                    <small>${s.durationSec.toFixed(2)}s / RTF ${s.rtf.toFixed(2)}</small>
                    ${this.renderWaveform(s.waveformPeaks)}
                  </button>
                `)}
              </div>`}

          <h4 class="vs-section-title">已固化 .qvoice 3+5 锚点矩阵 (${this.voices.length} 角色)</h4>
          ${activeVoice
            ? html`
                <div class="vs-anchor-matrix">
                  ${Object.values(activeVoice.anchors).map(a => html`
                    <div class="vs-anchor-card">
                      <strong>${a.slot}</strong>
                      <small>${a.duration_sec.toFixed(2)}s / ${a.lang.toUpperCase()}</small>
                      <p>${a.transcript}</p>
                    </div>
                  `)}
                </div>
              `
            : html`<qua-empty-state heading=${`尚未固化 ${this.sculptCharId || '当前角色'} 的声卡`} description="孵化并微调母种后，点击“固化 3+5 .qvoice”生成角色声卡。"></qua-empty-state>`}
        </div>
      </div>
    `
  }

  // ---- Spatial / HRTF Workbench Actions & Rendering ------------------------

  private projectAudioFiles(): string[] {
    return (this.project?.entries ?? [])
      .filter(entry => entry.kind === 'audio')
      .map(entry => entry.path)
      .slice(0, 120)
  }

  private updateSpatialConfig(patch: Partial<SpatialDraftConfig>, presetId = 'custom'): void {
    this.spatialConfig = {
      ...this.spatialConfig,
      ...patch,
      presetId,
    }
    if (this.spatialPlaying) {
      const mode = this.tab === 'spatial' ? this.spatialMonitorMode : this.directorSpatialMonitor
      this.spatialEngine.updateSpatial(this.spatialConfig, mode)
    }
    this.renderView()
  }

  private handleRadarPointer(event: PointerEvent): void {
    const svgEl = event.currentTarget as SVGSVGElement | null
    if (!svgEl)
      return
    const rect = svgEl.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0)
      return
    const cx = rect.left + rect.width / 2
    const cy = rect.top + rect.height / 2
    const radiusPx = Math.min(rect.width, rect.height) * 0.42
    const normX = (event.clientX - cx) / radiusPx
    const normY = (event.clientY - cy) / radiusPx
    const { azimuthDeg, distance } = radarPointToPolar(normX, normY, 5)
    this.updateSpatialConfig({ mode: 'polar', azimuthDeg, distance }, 'custom')
  }

  private async toggleSpatialPlayback(currentTake: TakeRecord | undefined): Promise<void> {
    if (this.spatialPlaying) {
      this.spatialEngine.stop()
      this.spatialPlaying = false
      this.playingTakeId = ''
      this.renderView()
      return
    }

    const playback = ++this.playback
    const generation = this.generation
    this.audio.pause()
    this.playingTakeId = ''

    try {
      const source = this.spatialAuditionSource
      if (source === 'selected-take' && currentTake) {
        const url = await this.client.fetchAudioBlobUrl(currentTake.audio_path)
        if (playback !== this.playback || generation !== this.generation) {
          URL.revokeObjectURL(url)
          return
        }
        if (this.activeBlobUrl)
          URL.revokeObjectURL(this.activeBlobUrl)
        this.activeBlobUrl = url
        this.spatialPlaying = true
        this.renderView()
        await this.spatialEngine.playUrl(url, this.spatialConfig, this.spatialMonitorMode, this.spatialLoop)
        this.setStatus(`HRTF 空间试听：Take #${currentTake.take_index}（${this.spatialConfig.azimuthDeg}°, ${this.spatialConfig.distance.toFixed(2)}m）`)
      }
      else if (source !== 'test-pulse' && source !== 'selected-take' && this.project?.root) {
        const url = await this.context.assetUrl(this.project.root, source, false)
        if (playback !== this.playback || generation !== this.generation)
          return
        this.spatialPlaying = true
        this.renderView()
        await this.spatialEngine.playUrl(url, this.spatialConfig, this.spatialMonitorMode, this.spatialLoop)
        this.setStatus(`HRTF 空间试听：${source}（${this.spatialConfig.azimuthDeg}°, ${this.spatialConfig.distance.toFixed(2)}m）`)
      }
      else {
        this.spatialPlaying = true
        this.renderView()
        await this.spatialEngine.playTestPulse(this.spatialConfig, this.spatialMonitorMode, this.spatialLoop)
        this.setStatus(`HRTF 空间试听：内置声场测试音（${this.spatialConfig.azimuthDeg}°, ${this.spatialConfig.distance.toFixed(2)}m）`)
      }
    }
    catch (err) {
      if (generation !== this.generation || playback !== this.playback)
        return
      this.spatialPlaying = false
      this.setStatus(`空间试听失败：${err instanceof Error ? err.message : String(err)}`)
      this.renderView()
    }
  }

  private async bakeActiveSpatialWav(currentTake: TakeRecord | undefined): Promise<void> {
    if (this.busy)
      return
    let sourceUrl = ''
    let baseName = 'spatial-binaural'
    const source = this.spatialAuditionSource
    try {
      if (source === 'selected-take' && currentTake) {
        sourceUrl = await this.client.fetchAudioBlobUrl(currentTake.audio_path)
        baseName = `${currentTake.speaker || 'voice'}-${currentTake.line_id || currentTake.take_id}`
      }
      else if (source !== 'test-pulse' && source !== 'selected-take' && this.project?.root) {
        sourceUrl = await this.context.assetUrl(this.project.root, source, false)
        baseName = source.split('/').pop()?.replace(/\.[^.]+$/, '') || 'audio'
      }
      else {
        this.setStatus('请先选择一条台词 Take 或工程内音频资产，再执行离线双耳烘焙。')
        this.renderView()
        return
      }

      this.busy = true
      this.setStatus(`正在离线烘焙 HRTF 双耳立体声 WAV（${this.spatialConfig.azimuthDeg}°, ${this.spatialConfig.distance.toFixed(2)}m）…`)
      this.renderView()

      const response = await fetch(sourceUrl)
      if (!response.ok)
        throw new Error(`读取待烘焙音频失败（HTTP ${response.status}）`)
      const bytes = await response.arrayBuffer()
      const baked = await bakeBinauralWav(bytes, this.spatialConfig)
      const blob = new Blob([baked.wavBytes.buffer as ArrayBuffer], { type: 'audio/wav' })
      if (this.bakedWavUrl)
        URL.revokeObjectURL(this.bakedWavUrl)
      this.bakedWavUrl = URL.createObjectURL(blob)
      this.bakedWavFilename = `${baseName}.binaural.wav`
      this.bakedWavSummary = `${(baked.wavBytes.byteLength / 1024).toFixed(1)} KB · ${baked.sampleRate} Hz · ${baked.durationSec.toFixed(2)}s`
      this.spatialConfig = { ...this.spatialConfig, bakedBinaural: true }
      this.setStatus(`离线双耳 WAV 烘焙完成：${this.bakedWavFilename}（已自动标记 bakedBinaural: true）`)
    }
    catch (err) {
      this.setStatus(`离线烘焙失败：${err instanceof Error ? err.message : String(err)}`)
    }
    finally {
      if (source === 'selected-take' && sourceUrl)
        URL.revokeObjectURL(sourceUrl)
      this.busy = false
      this.renderView()
    }
  }

  private async applyDecoratorToLine(currentLine: DirectorLineItem | undefined, snippet: string): Promise<void> {
    const bridge = (globalThis as { quaEditor?: EditorBridge }).quaEditor
    if (!this.project?.root || !currentLine || !bridge?.readDocument) {
      await this.copySnippet(snippet)
      return
    }
    const docPath = this.sourcePath(currentLine)
    try {
      const doc = await bridge.readDocument(docPath)
      const edit = buildInsertSpatialDecoratorEdit(this.project.root, doc, currentLine.line_number, snippet)
      await this.context.applyEdit(edit)
      this.context.openSource({ path: docPath, line: currentLine.line_number, column: 1 })
      this.setStatus(`已将 ${snippet} 写入 ${docPath} L${currentLine.line_number}（可撤销草稿）`)
    }
    catch (err) {
      this.setStatus(`写入 .qs 失败，已回退提示：${err instanceof Error ? err.message : String(err)}`)
    }
    this.renderView()
  }

  private async copySnippet(snippet: string): Promise<void> {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(snippet)
        this.setStatus(`已复制装饰器：${snippet}`)
      }
      else {
        this.setStatus(`装饰器：${snippet}`)
      }
    }
    catch {
      this.setStatus(`装饰器：${snippet}`)
    }
    this.renderView()
  }

  private renderSpatialTab(
    currentLine: DirectorLineItem | undefined,
    currentTake: TakeRecord | undefined,
  ): unknown {
    const cfg = this.spatialConfig
    const audioFiles = this.projectAudioFiles()
    const radarPos = polarToRadarPoint(cfg.azimuthDeg, cfg.distance, 5)
    const dotCx = 120 + radarPos.x * 96
    const dotCy = 120 + radarPos.y * 96
    const snippet = formatSpatialDecoratorSnippet(cfg)
    const targets = getSpatialTargetCompatibility(this.project, cfg.bakedBinaural)
    const rooms = spatialRoomItems((this.project?.plugins?.[VOICE_STUDIO_ID]?.data as VoiceStudioProjectData | undefined)?.rooms)
    const room = rooms.find(item => item.name === this.spatialRoom)
    const roomSnippet = formatRoomDecoratorSnippet(room?.name ?? '')
    const effectiveAzimuth = Math.round(cfg.azimuthDeg * 10) / 10

    return html`
      <div class="vs-toolbar" role="toolbar" aria-label="HRTF 空间监听与音源控制">
        <div class="vs-filters">
          ${([
            ['hrtf', 'HRTF 耳机'],
            ['equalpower', 'EqualPower 外放'],
            ['dry', '原始干声'],
          ] as const).map(([mode, label]) => html`
            <button
              type="button"
              class="vs-pill"
              aria-pressed=${this.spatialMonitorMode === mode ? 'true' : 'false'}
              @click=${() => {
                this.spatialMonitorMode = mode
                if (this.spatialPlaying)
                  this.spatialEngine.updateSpatial(this.spatialConfig, this.spatialMonitorMode)
                this.renderView()
              }}
            >${label}</button>
          `)}
          <select
            class="vs-select vs-select-wide"
            aria-label="选择空间试听音源"
            .value=${this.spatialAuditionSource}
            @change=${(e: Event) => {
              this.spatialAuditionSource = (e.target as HTMLSelectElement).value
              this.renderView()
            }}
          >
            <option value="test-pulse">内置声场测试音（离线可用）</option>
            ${currentTake
              ? html`<option value="selected-take">当前台词：${currentLine?.speaker ?? ''} Take #${currentTake.take_index}</option>`
              : nothing}
            ${audioFiles.map(path => html`<option value=${path}>资产：${path}</option>`)}
          </select>
        </div>
        <div class="vs-actions">
          <button
            type="button"
            class="vs-pill"
            aria-pressed=${this.spatialLoop ? 'true' : 'false'}
            @click=${() => {
              this.spatialLoop = !this.spatialLoop
              this.renderView()
            }}
          >循环试听</button>
          ${buttonView(
            this.spatialPlaying ? '停止试听' : '实时空间试听',
            () => void this.toggleSpatialPlayback(currentTake),
            { variant: this.spatialPlaying ? 'primary' : 'default', icon: glyph(this.spatialPlaying ? 'stop' : 'play') },
          )}
        </div>
      </div>

      <div class="vs-spatial-grid">
        <div class="vs-spatial-stage">
          <div class="vs-section-title">
            <span>2D 俯视声场雷达（拖动声源点实时试听）</span>
            <span class="vs-spatial-readout">
              ${cfg.mode === 'character'
                ? `跟随角色: ${cfg.characterId || '未指定'}`
                : `方位 ${effectiveAzimuth > 0 ? `+${effectiveAzimuth}` : effectiveAzimuth}° · 仰角 ${cfg.elevationDeg > 0 ? `+${cfg.elevationDeg}` : cfg.elevationDeg}° · ${cfg.distance.toFixed(2)}m`}
            </span>
          </div>

          <div class="vs-radar-wrap">
            <svg
              class="vs-radar"
              viewBox="0 0 240 240"
              role="slider"
              tabindex="0"
              aria-label="HRTF 声源方位与距离雷达"
              aria-valuemin="-180"
              aria-valuemax="180"
              aria-valuenow=${String(Math.round(cfg.azimuthDeg))}
              aria-valuetext=${`方位 ${effectiveAzimuth} 度，距离 ${cfg.distance.toFixed(2)} 米`}
              @pointerdown=${(e: PointerEvent) => {
                const target = e.currentTarget as SVGSVGElement
                target.setPointerCapture?.(e.pointerId)
                this.spatialDragging = true
                this.handleRadarPointer(e)
              }}
              @pointermove=${(e: PointerEvent) => {
                if (!this.spatialDragging)
                  return
                this.handleRadarPointer(e)
              }}
              @pointerup=${(e: PointerEvent) => {
                const target = e.currentTarget as SVGSVGElement
                target.releasePointerCapture?.(e.pointerId)
                this.spatialDragging = false
              }}
              @pointercancel=${() => {
                this.spatialDragging = false
              }}
              @keydown=${(e: KeyboardEvent) => {
                if (e.key === 'ArrowLeft') {
                  e.preventDefault()
                  this.updateSpatialConfig({ mode: 'polar', azimuthDeg: normalizeAzimuthDeg(cfg.azimuthDeg - 5) })
                }
                else if (e.key === 'ArrowRight') {
                  e.preventDefault()
                  this.updateSpatialConfig({ mode: 'polar', azimuthDeg: normalizeAzimuthDeg(cfg.azimuthDeg + 5) })
                }
                else if (e.key === 'ArrowUp') {
                  e.preventDefault()
                  this.updateSpatialConfig({ mode: 'polar', distance: Math.round(clampNumber(cfg.distance - 0.15, 0.2, 5) * 100) / 100 })
                }
                else if (e.key === 'ArrowDown') {
                  e.preventDefault()
                  this.updateSpatialConfig({ mode: 'polar', distance: Math.round(clampNumber(cfg.distance + 0.15, 0.2, 5) * 100) / 100 })
                }
              }}
            >
              <!-- VN logical stage front cone (-35°..+35°) -->
              <path
                class="vs-radar-stage-cone"
                d="M 120 120 L 65 41 A 96 96 0 0 1 175 41 Z"
              />
              <!-- Distance rings: 1m, 2.5m, 5m -->
              <circle class="vs-radar-ring" cx="120" cy="120" r="96" />
              <circle class="vs-radar-ring" cx="120" cy="120" r="64" />
              <circle class="vs-radar-ring" cx="120" cy="120" r="32" />
              <line class="vs-radar-axis" x1="120" y1="20" x2="120" y2="220" />
              <line class="vs-radar-axis" x1="20" y1="120" x2="220" y2="120" />
              <!-- Cardinal labels -->
              <text class="vs-radar-label" x="120" y="14" text-anchor="middle">前 0° (立绘舞台)</text>
              <text class="vs-radar-label" x="120" y="234" text-anchor="middle">后 ±180°</text>
              <text class="vs-radar-label" x="10" y="123" text-anchor="start">左</text>
              <text class="vs-radar-label" x="230" y="123" text-anchor="end">右</text>
              <!-- Ray from listener to source -->
              <line class="vs-radar-ray" x1="120" y1="120" x2=${dotCx.toFixed(1)} y2=${dotCy.toFixed(1)} />
              <!-- Listener head at center -->
              <circle class="vs-radar-listener" cx="120" cy="120" r="9" />
              <path class="vs-radar-nose" d="M 116 112 L 120 105 L 124 112 Z" />
              <!-- Draggable source node -->
              ${this.spatialPlaying
                ? svg`<circle class="vs-radar-pulse" cx=${dotCx.toFixed(1)} cy=${dotCy.toFixed(1)} r="15" />`
                : nothing}
              <circle class="vs-radar-source" cx=${dotCx.toFixed(1)} cy=${dotCy.toFixed(1)} r="8" />
            </svg>
          </div>

          <h4 class="vs-section-title">Galgame 空间预设</h4>
          <div class="vs-archetype-chips">
            ${SPATIAL_PRESET_ITEMS.map(preset => html`
              <button
                type="button"
                class="vs-pill"
                title=${preset.hint}
                aria-pressed=${cfg.presetId === preset.id ? 'true' : 'false'}
                @click=${() => {
                  const extra = preset.id === 'follow-speaker' && !cfg.characterId && currentLine?.speaker
                    ? { characterId: currentLine.speaker }
                    : {}
                  this.updateSpatialConfig({ ...preset.patch, ...extra }, preset.id)
                }}
              >${preset.label}</button>
            `)}
          </div>

          <h4 class="vs-section-title">全输出目标 HRTF 兼容矩阵</h4>
          <div class="vs-target-matrix">
            ${targets.map(item => html`
              <div class=${`vs-target-card is-${item.status}`}>
                <div class="vs-target-row">
                  <strong>${item.label}</strong>
                  <span class=${`vs-target-badge is-${item.status}`}>
                    ${item.status === 'realtime' ? '实时 HRTF' : item.status === 'baked' ? '离线双耳' : '降级 / 建议烘焙'}
                  </span>
                </div>
                <small>${item.summary}</small>
              </div>
            `)}
          </div>
        </div>

        <aside class="vs-spatial-inspector" aria-label="HRTF 空间参数与代码写入">
          <h4 class="vs-section-title">空间参数精调</h4>
          <div class="vs-form-row">
            <label class="vs-field-label">定位模式
              <select
                .value=${cfg.mode}
                @change=${(e: Event) => {
                  this.updateSpatialConfig({ mode: (e.target as HTMLSelectElement).value as 'polar' | 'character' })
                }}
              >
                <option value="polar">极坐标 (polar)</option>
                <option value="character">跟随角色立绘 (character)</option>
              </select>
            </label>
            <label class="vs-field-label">声像算法
              <select
                .value=${cfg.panningModel}
                @change=${(e: Event) => {
                  this.updateSpatialConfig({ panningModel: (e.target as HTMLSelectElement).value as SpatialPanningModel })
                }}
              >
                <option value="hrtf">HRTF 双耳</option>
                <option value="equalpower">EqualPower 立体声</option>
              </select>
            </label>
          </div>

          ${cfg.mode === 'character'
            ? html`
                <label class="vs-full-label">绑定说话人 / 角色 ID
                  <input
                    type="text"
                    placeholder="如 rin"
                    list="vs-spatial-speakers"
                    .value=${cfg.characterId}
                    @input=${(e: Event) => {
                      this.updateSpatialConfig({ characterId: (e.target as HTMLInputElement).value })
                    }}
                  />
                  <datalist id="vs-spatial-speakers">
                    ${this.speakers.map(s => html`<option value=${s}></option>`)}
                  </datalist>
                </label>
              `
            : nothing}

          <div class="vs-sliders">
            <label class="vs-slider-row">
              <span>方位角 (Azimuth)</span>
              <input
                type="range"
                min="-180"
                max="180"
                step="1"
                .value=${String(Math.round(cfg.azimuthDeg))}
                @input=${(e: Event) => {
                  this.updateSpatialConfig({ mode: 'polar', azimuthDeg: Number((e.target as HTMLInputElement).value) })
                }}
              />
              <code>${Math.round(cfg.azimuthDeg)}°</code>
            </label>
            <label class="vs-slider-row">
              <span>仰角 (Elevation)</span>
              <input
                type="range"
                min="-90"
                max="90"
                step="1"
                .value=${String(Math.round(cfg.elevationDeg))}
                @input=${(e: Event) => {
                  this.updateSpatialConfig({ elevationDeg: Number((e.target as HTMLInputElement).value) })
                }}
              />
              <code>${Math.round(cfg.elevationDeg)}°</code>
            </label>
            <label class="vs-slider-row">
              <span>距离 (Distance)</span>
              <input
                type="range"
                min="0.2"
                max="5"
                step="0.05"
                .value=${String(cfg.distance)}
                @input=${(e: Event) => {
                  this.updateSpatialConfig({ distance: Number((e.target as HTMLInputElement).value) })
                }}
              />
              <code>${cfg.distance.toFixed(2)}m</code>
            </label>
            <label class="vs-slider-row">
              <span>参考距离 (Ref)</span>
              <input
                type="range"
                min="0.1"
                max="3"
                step="0.05"
                .value=${String(cfg.refDistance)}
                @input=${(e: Event) => {
                  this.updateSpatialConfig({ refDistance: Number((e.target as HTMLInputElement).value) })
                }}
              />
              <code>${cfg.refDistance.toFixed(2)}m</code>
            </label>
            <label class="vs-slider-row">
              <span>衰减斜率 (Rolloff)</span>
              <input
                type="range"
                min="0"
                max="3"
                step="0.1"
                .value=${String(cfg.rolloffFactor)}
                @input=${(e: Event) => {
                  this.updateSpatialConfig({ rolloffFactor: Number((e.target as HTMLInputElement).value) })
                }}
              />
              <code>${cfg.rolloffFactor.toFixed(1)}</code>
            </label>
          </div>

          <div class="vs-form-row" style="margin-top:8px">
            <label class="vs-field-label">目标音轨 ID
              <input
                type="text"
                .value=${cfg.trackId}
                @input=${(e: Event) => {
                  this.updateSpatialConfig({ trackId: (e.target as HTMLInputElement).value })
                }}
              />
            </label>
            <label class="vs-field-label">衰减模型
              <select
                .value=${cfg.distanceModel}
                @change=${(e: Event) => {
                  this.updateSpatialConfig({ distanceModel: (e.target as HTMLSelectElement).value as SpatialDistanceModel })
                }}
              >
                <option value="inverse">inverse</option>
                <option value="linear">linear</option>
                <option value="exponential">exponential</option>
              </select>
            </label>
          </div>

          <label class="vs-check-row">
            <input
              type="checkbox"
              .checked=${cfg.bakedBinaural}
              @change=${(e: Event) => {
                this.updateSpatialConfig({ bakedBinaural: (e.target as HTMLInputElement).checked })
              }}
            />
            <span>已离线烘焙双耳 WAV (bakedBinaural，运行时跳过二次 HRTF)</span>
          </label>

          <h4 class="vs-section-title">QuaScript 空间装饰器</h4>
          <pre class="vs-code-preview">${snippet}</pre>
          <div class="vs-shortcut-bar">
            ${buttonView(
              currentLine ? `写入 ${currentLine.source_file} L${currentLine.line_number}` : '写入当前台词 (.qs)',
              () => void this.applyDecoratorToLine(currentLine, snippet),
              { variant: 'primary', disabled: !currentLine },
            )}
            ${buttonView('复制装饰器', () => void this.copySnippet(snippet), { icon: glyph('copy') })}
          </div>

          <h4 class="vs-section-title">场景房间</h4>
          <label class="vs-full-label">房间
            <select
              aria-label="房间"
              @change=${(e: Event) => {
                this.spatialRoom = (e.target as HTMLSelectElement).value
                this.updateSpatialConfig({ room: rooms.find(item => item.name === this.spatialRoom)?.acoustics }, cfg.presetId)
              }}
            >
              <option value="" ?selected=${!room}>无混响</option>
              ${rooms.map(item => html`<option value=${item.name} ?selected=${item === room}>${item.label}</option>`)}
            </select>
          </label>
          <p class="vs-spatial-note">
            ${room && !room.acoustics
              ? '此房间的参数在运行时计算，无法在这里试听，但可以写入剧本。'
              : '房间属于场景，会一直保持到下一次切换。Cocos 不支持房间。'}
          </p>
          <pre class="vs-code-preview">${roomSnippet}</pre>
          <div class="vs-shortcut-bar">
            ${buttonView('从当前台词起使用', () => void this.applyDecoratorToLine(currentLine, roomSnippet), { disabled: !currentLine })}
            ${buttonView('复制房间装饰器', () => void this.copySnippet(roomSnippet), { icon: glyph('copy') })}
          </div>

          <h4 class="vs-section-title">离线双耳烘焙（小游戏 / 移动端保底）</h4>
          <p class="vs-spatial-note">
            通过 WebAudio OfflineAudioContext 以当前方位、距离和房间渲染双耳立体声 WAV，可直接交给 QuaAudio 打包并在微信/抖音小游戏等无实时 HRTF 平台无损回放。
          </p>
          <div class="vs-shortcut-bar">
            ${buttonView('离线烘焙双耳 WAV', () => void this.bakeActiveSpatialWav(currentTake), { disabled: this.busy, icon: glyph('package') })}
            ${this.bakedWavUrl
              ? html`
                  <a
                    class="editor-button vs-download-link"
                    href=${this.bakedWavUrl}
                    download=${this.bakedWavFilename}
                  >${glyph('download')} 下载 ${this.bakedWavFilename}</a>
                `
              : nothing}
          </div>
          ${this.bakedWavSummary
            ? html`<div class="vs-baked-meta">最新烘焙：${this.bakedWavSummary}</div>`
            : nothing}
        </aside>
      </div>
    `
  }
}
