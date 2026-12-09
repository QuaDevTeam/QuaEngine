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
} from '../contracts.js'
import { html, nothing, render } from '@quajs/editor-controls'
import { VoiceStudioClient } from '../client.js'
import { defaultVoiceSliders, FISH_AUDIO_ATTRIBUTION } from '../contracts.js'

type StudioTab = 'director' | 'sculptor'
type LineFilter = 'all' | 'unvoiced' | 'alerts' | 'pinned'

const ACTING_MODES = [
  'normal',
  'soft',
  'tease',
  'whisper',
  'cry_soft',
  'cry_intense',
  'shout',
  'panic',
  'cold',
] as const

const SPEAKER_COLORS = [
  '#f0759a',
  '#64b5f6',
  '#81c784',
  '#ffb74d',
  '#ba68c8',
  '#4dd0e1',
  '#e57373',
  '#aed581',
]

function speakerColor(name: string): string {
  let h = 0
  for (let i = 0; i < name.length; i++)
    h = ((h << 5) - h + name.charCodeAt(i)) | 0
  return SPEAKER_COLORS[Math.abs(h) % SPEAKER_COLORS.length]!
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
  private readonly client = new VoiceStudioClient(undefined, (globalThis as { quaEditor?: EditorBridge }).quaEditor?.voiceStudioRequest)
  private generation = 0
  private playback = 0
  private seedTranscript = ''
  private readonly audio = new Audio()

  private project?: EditorProject
  private visible = false
  private tab: StudioTab = 'director'
  private filter: LineFilter = 'all'
  private chapterFilter = ''
  private speakerFilter = ''
  private visibleLimit = 200
  private busy = false
  private statusText = '就绪 · 点击刷新扫描 .qs 剧本'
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
    if (!this.visible || this.tab !== 'director' || this.busy)
      return
    const tag = (ev.target as HTMLElement | null)?.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT')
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
      const take = this.selectedTake(line)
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
    this.root.tabIndex = 0
    this.root.addEventListener('keydown', this.onKeyDown)
    this.host.append(this.root)

    this.audio.addEventListener('ended', () => {
      this.playingTakeId = ''
      this.renderView()
    })

    this.renderView()
  }

  update(project: EditorProject): void {
    const changed = this.project?.root !== project.root
    this.project = project
    if (changed) {
      this.generation++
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
    }
    if (changed && this.visible)
      void this.refreshProject()
    else
      this.renderView()
  }

  revealSource(location: EditorSourceLocation | undefined): void {
    if (!location || !location.path.endsWith('.qs'))
      return
    const file = location.path.split('/').pop()
    const hit = this.lines.find(l => l.source_file === file && l.line_number === location.line)
    if (hit) {
      this.selectLine(hit)
      this.renderView()
    }
  }

  setVisible(visible: boolean): void {
    this.visible = visible
    if (!visible)
      this.stopAudio()
    if (visible && !this.busy && this.lines.length === 0 && this.project?.root)
      void this.refreshProject()
    this.renderView()
  }

  dispose(): void {
    this.root.removeEventListener('keydown', this.onKeyDown)
    this.generation++
    this.project = undefined
    this.stopAudio()
    this.root.remove()
  }

  private stopAudio(): void {
    this.playback++
    this.audio.pause()
    this.audio.removeAttribute('src')
    if (this.activeBlobUrl)
      URL.revokeObjectURL(this.activeBlobUrl)
    this.activeBlobUrl = undefined
    this.playingTakeId = ''
    if (this.dspDebounce)
      clearTimeout(this.dspDebounce)
  }

  private async refreshProject(): Promise<void> {
    if (!this.project?.root)
      return
    this.busy = true
    this.statusText = '正在扫描 .qs 剧本与角色声卡…'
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
      this.chapters = [...new Set(scan.lines.map(l => l.chapter_id))]
      this.speakers = Object.keys(scan.bySpeaker)
      this.voices = voiceRes.voices
      this.archetypes = voiceRes.archetypes
      if (!this.selectedLineId && this.lines.length > 0)
        this.selectLine(this.lines[0]!)
      if (!this.sculptCharId && this.speakers.length > 0) {
        this.sculptCharId = this.speakers[0]!
        this.sculptDisplayName = this.speakers[0]!
      }
      this.statusText = `已加载 ${scan.totalLines} 句台词（${scan.numFiles} 场）· ${this.voices.length} 张 .qvoice 声卡`
    }
    catch (err) {
      if (generation !== this.generation)
        return
      this.statusText = `扫描失败: ${err instanceof Error ? err.message : String(err)}`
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
    this.selectedTakeId = line.pinned_take?.take_id ?? line.takes[0]?.take_id ?? ''
    const mode = typeof line.voice_act?.mode === 'string' ? line.voice_act.mode : 'normal'
    this.tweakMode = mode
  }

  private selectedLine(): DirectorLineItem | undefined {
    return this.lines.find(l => l.line_id === this.selectedLineId)
  }

  private selectedTake(line: DirectorLineItem): TakeRecord | undefined {
    return line.takes.find(t => t.take_id === this.selectedTakeId) ?? line.pinned_take ?? line.takes[0]
  }

  private filteredLines(): DirectorLineItem[] {
    return this.lines.filter((line) => {
      if (this.chapterFilter && line.chapter_id !== this.chapterFilter)
        return false
      if (this.speakerFilter && line.speaker !== this.speakerFilter)
        return false
      if (this.filter === 'unvoiced')
        return line.takes.length === 0
      if (this.filter === 'pinned')
        return Boolean(line.pinned_take)
      if (this.filter === 'alerts') {
        const best = line.pinned_take ?? line.takes[0]
        return Boolean(best && (best.qc_status !== 'green' || best.qc_score < 75))
      }
      return true
    })
  }

  private async togglePlayTake(take: TakeRecord, forcePlay = false): Promise<void> {
    if (!forcePlay && this.playingTakeId === take.take_id && !this.audio.paused) {
      this.audio.pause()
      this.playingTakeId = ''
      this.renderView()
      return
    }
    const playback = ++this.playback
    const generation = this.generation
    try {
      const url = await this.client.fetchAudioBlobUrl(take.audio_path)
      if (playback !== this.playback) {
        URL.revokeObjectURL(url)
        return
      }
      if (this.activeBlobUrl)
        URL.revokeObjectURL(this.activeBlobUrl)
      this.activeBlobUrl = url
      this.audio.src = url
      this.playingTakeId = take.take_id
      this.renderView()
      await this.audio.play()
    }
    catch (err) {
      if (generation !== this.generation || playback !== this.playback)
        return
      this.statusText = `试听失败: ${err instanceof Error ? err.message : String(err)}`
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
      this.statusText = `试听失败: ${err instanceof Error ? err.message : String(err)}`
      this.renderView()
    }
  }

  private async triggerReroll(line: DirectorLineItem, bestOf: number): Promise<void> {
    if (!this.project?.root || this.busy)
      return
    this.busy = true
    this.statusText = bestOf > 1
      ? `正在并发 Best-of-${bestOf} 重抽 [${line.line_id}] (共享 KV-Prefix)…`
      : `正在快速重抽 [${line.line_id}]…`
    this.renderView()
    const generation = this.generation
    try {
      const views = await this.client.reroll({
        projectRoot: this.project.root,
        lineId: line.line_id,
        chapterId: line.chapter_id,
        speaker: line.speaker,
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
        this.statusText = `完成 ${views.length} 抽 · 最高 QC ${views[0].qc.score.toFixed(1)} · RTF ${views[0].rtf.toFixed(3)} ${views[0].prefix_cache_hit ? '(KV-Prefix 命中 ⚡)' : '(冷启动缓存)'}`
        void this.togglePlayTake(views[0].take, true)
      }
    }
    catch (err) {
      if (generation !== this.generation)
        return
      this.statusText = `重抽失败: ${err instanceof Error ? err.message : String(err)}`
    }
    finally {
      if (generation === this.generation) {
        this.busy = false
        this.renderView()
      }
    }
  }

  private async pinTake(line: DirectorLineItem, takeId: string): Promise<void> {
    if (!this.project?.root)
      return
    const generation = this.generation
    try {
      const pinned = await this.client.pinTake(this.project.root, takeId)
      line.takes = line.takes.map(t => ({ ...t, pinned: t.take_id === pinned.take_id }))
      line.pinned_take = pinned
      this.statusText = `已钉选定稿 📌 Take #${pinned.take_index} (${line.line_id})`
    }
    catch (err) {
      if (generation !== this.generation)
        return
      this.statusText = `钉选失败: ${err instanceof Error ? err.message : String(err)}`
    }
    this.renderView()
  }

  private async autoHealActiveChapter(): Promise<void> {
    const line = this.selectedLine() ?? this.lines[0]
    if (!this.project?.root || !line || this.busy)
      return
    this.busy = true
    this.statusText = `正在对章节 ${line.chapter_id} 执行全自动 QC 修复 (Auto-Heal)…`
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
          qvml_raw: l.qvml_raw,
          acting_mode: typeof l.voice_act?.mode === 'string' ? l.voice_act.mode : 'normal',
          content_hash: l.content_hash,
        })),
      )
      if (generation !== this.generation)
        return
      this.statusText = `Auto-Heal 完成: 自动修复 ${res.healedCount} 句，剩余待人工终审 ${res.remainingAlerts.length} 句`
      if (generation !== this.generation)
        return
      await this.refreshProject()
    }
    catch (err) {
      if (generation !== this.generation)
        return
      this.statusText = `Auto-Heal 失败: ${err instanceof Error ? err.message : String(err)}`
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
    if (!this.project?.root || !line || this.busy)
      return
    this.busy = true
    this.statusText = `正在将章节 ${line.chapter_id} 钉选定稿打包为 48 kHz .qaab 固实语音包…`
    this.renderView()
    const generation = this.generation
    try {
      const res = await this.client.packChapterQaab(this.project.root, line.chapter_id)
      if (generation !== this.generation)
        return
      this.statusText = `打包成功: ${res.tracks} 轨 → ${res.bankPath} (${res.compressionRatio.toFixed(1)}× 压缩 · ${res.attribution})`
    }
    catch (err) {
      if (generation !== this.generation)
        return
      this.statusText = `打包失败: ${err instanceof Error ? err.message : String(err)}`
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
    this.statusText = `正在为 ${this.sculptDisplayName || this.sculptCharId} 孵化 4 条无参考原型种子…`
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
      this.statusText = `已孵化 ${this.sculptSeeds.length} 条原型种子 · 拖动 8 维滑块即可 <200ms 实时声道试听`
    }
    catch (err) {
      if (generation !== this.generation)
        return
      this.statusText = `种子生成失败: ${err instanceof Error ? err.message : String(err)}`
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
      this.statusText = `实时声道 DSP 预览完成 (${res.dspLatencyMs.toFixed(1)} ms)`
    }
    catch (err) {
      if (generation !== this.generation || playback !== this.playback)
        return
      this.statusText = `DSP 预览失败: ${err instanceof Error ? err.message : String(err)}`
    }
    this.renderView()
  }

  private async bakeCurrentVoiceCard(): Promise<void> {
    if (!this.project?.root || !this.sculptCharId || !this.selectedSeedPath || this.busy)
      return
    this.busy = true
    this.statusText = `正在对 ${this.sculptCharId} 执行神经洗净并烘焙 3+5 .qvoice 声卡…`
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
      this.statusText = `已固化 ${meta.character_id}.qvoice（${Object.keys(meta.anchors).length} 锚点 + 192d CAM++ 声纹质心）`
      if (generation !== this.generation)
        return
      await this.refreshProject()
    }
    catch (err) {
      if (generation !== this.generation)
        return
      this.statusText = `烘焙 .qvoice 失败: ${err instanceof Error ? err.message : String(err)}`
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

    const tpl = html`
      <div class="vs-header">
        <div class="vs-tabs" role="tablist">
          <button
            type="button"
            class="vs-tab"
            aria-selected=${this.tab === 'director' ? 'true' : 'false'}
            @click=${() => {
              this.tab = 'director'
              this.renderView()
            }}
          >剧本配音导演台 (Director)</button>
          <button
            type="button"
            class="vs-tab"
            aria-selected=${this.tab === 'sculptor' ? 'true' : 'false'}
            @click=${() => {
              this.tab = 'sculptor'
              this.renderView()
            }}
          >声线捏脸台 (Sculptor &amp; .qvoice)</button>
        </div>

        <div class="vs-header-right">
          <button type="button" ?disabled=${this.busy} @click=${() => void this.refreshProject()}>刷新工程</button>
          <span class="vs-hw-pill" title="Fish Audio Community License v1.0">
            ${this.health?.hardware.status_badge ?? 'Probing MLX / CUDA…'}
            ${this.health?.modelLoaded ? ` · ${this.health.activeMemoryGb.toFixed(1)} GB` : ''}
          </span>
          <span class="vs-attribution-badge" title="Fish Audio Community License v1.0 · Zero-Distillation Enforced">
            ${FISH_AUDIO_ATTRIBUTION}
          </span>
        </div>
      </div>

      <div class="vs-statusbar" role="status">${this.statusText}</div>

      ${this.tab === 'director'
        ? this.renderDirectorTab(visibleLines, currentLine, currentTake)
        : this.renderSculptorTab()}
    `
    render(tpl, this.root)
  }

  private renderDirectorTab(
    visibleLines: DirectorLineItem[],
    currentLine: DirectorLineItem | undefined,
    currentTake: TakeRecord | undefined,
  ): unknown {
    return html`
      <div class="vs-toolbar">
        <div class="vs-filters">
          ${([
            ['all', `全部 (${this.lines.length})`],
            ['unvoiced', '未配音'],
            ['alerts', '待重抽 (QC 告警)'],
            ['pinned', '已钉选定稿 📌'],
          ] as const).map(([key, label]) => html`
            <button
              type="button"
              class="vs-pill"
              aria-pressed=${this.filter === key ? 'true' : 'false'}
              @click=${() => {
                this.filter = key
                this.renderView()
              }}
            >${label}</button>
          `)}
          <select
            class="vs-select"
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
          <button type="button" ?disabled=${this.busy} @click=${() => void this.autoHealActiveChapter()}>
            ✨ 整章自动修复 (Auto-Heal)
          </button>
          <button type="button" ?disabled=${this.busy} @click=${() => void this.packActiveChapter()}>
            📦 打包 .qaab 固实语音包
          </button>
        </div>
      </div>

      <div class="vs-director-grid">
        <div class="vs-line-list">
          ${visibleLines.length === 0
            ? html`<div class="vs-empty">暂无匹配台词。打开含 .qs 剧本的 QuaEngine 工程并点击“刷新工程”。</div>`
            : html`
                ${visibleLines.slice(0, this.visibleLimit).map((line) => {
                  const best = line.pinned_take ?? line.takes[0]
                  const selected = line.line_id === this.selectedLineId
                  const mode = typeof line.voice_act?.mode === 'string' ? line.voice_act.mode : 'normal'
                  return html`
                  <div
                    class=${`vs-line-card ${selected ? 'is-selected' : ''}`}
                    @click=${() => {
                      this.selectLine(line)
                      this.renderView()
                    }}
                  >
                    <span class="vs-lineno">L${line.line_number}</span>
                    <span
                      class="vs-speaker-tag"
                      style=${`--spk-color:${speakerColor(line.speaker)}`}
                    >${line.speaker}</span>
                    <div class="vs-line-body">
                      <div class="vs-line-text">${line.subtitle_clean}</div>
                      <div class="vs-line-meta">
                        <span class="vs-capsule">${mode}</span>
                        ${line.events.map(ev => html`<span class="vs-capsule vs-capsule-ev">${ev}</span>`)}
                        <span class="vs-file-tag">${line.source_file}</span>
                      </div>
                    </div>
                    <div class="vs-qc-lights" title=${best ? `QC ${best.qc_score.toFixed(1)} (${best.qc_status})` : '未配音'}>
                      <span class=${qcDotClass(best?.qc_status)}></span>
                      <span class="vs-score">${best ? Math.round(best.qc_score) : '—'}</span>
                    </div>
                    <div class="vs-quick-btns">
                      <button
                        type="button"
                        title="试听 [Space]"
                        ?disabled=${!best}
                        @click=${(e: Event) => {
                          e.stopPropagation()
                          if (best)
                            void this.togglePlayTake(best)
                        }}
                      >${best && this.playingTakeId === best.take_id ? '⏹' : '▶'}</button>
                      <button
                        type="button"
                        title="单抽换气 [R]"
                        ?disabled=${this.busy}
                        @click=${(e: Event) => {
                          e.stopPropagation()
                          this.selectLine(line)
                          void this.triggerReroll(line, 1)
                        }}
                      >🎲</button>
                      <button
                        type="button"
                        title="Best-of-4 并发抽卡 [Shift+R]"
                        ?disabled=${this.busy}
                        @click=${(e: Event) => {
                          e.stopPropagation()
                          this.selectLine(line)
                          void this.triggerReroll(line, 4)
                        }}
                      >⚡4</button>
                      <button
                        type="button"
                        title="钉选定稿 [Enter]"
                        ?disabled=${!best || best.pinned}
                        @click=${(e: Event) => {
                          e.stopPropagation()
                          if (best)
                            void this.pinTake(line, best.take_id)
                        }}
                      >${line.pinned_take ? '📌' : '📍'}</button>
                    </div>
                  </div>
                `
                })}
                ${visibleLines.length > this.visibleLimit
                  ? html`
                      <div class="vs-empty">
                        <button
                          type="button"
                          @click=${() => {
                            this.visibleLimit += 200
                            this.renderView()
                          }}
                        >加载更多 (${this.visibleLimit} / ${visibleLines.length})</button>
                      </div>
                    `
                  : nothing}
              `}
        </div>

        <aside class="vs-inspector">
          ${currentLine
            ? html`
                <div class="vs-inspector-head">
                  <strong>${currentLine.line_id}</strong>
                  <button
                    type="button"
                    class="vs-link-btn"
                    @click=${() => this.context.openSource({
                      path: currentLine.source_file.includes('/')
                        ? currentLine.source_file
                        : `src/game/scenes/${currentLine.source_file}`,
                      line: currentLine.line_number,
                      column: 1,
                    })}
                  >跳转源码 L${currentLine.line_number}</button>
                </div>
                <p class="vs-inspector-quote">${currentLine.qvml_raw}</p>

                <div class="vs-shortcut-bar">
                  <button type="button" ?disabled=${this.busy} @click=${() => void this.triggerReroll(currentLine, 1)}>🎲 重抽 <kbd>R</kbd></button>
                  <button type="button" ?disabled=${this.busy} @click=${() => void this.triggerReroll(currentLine, 4)}>⚡ Best-of-4 <kbd>Shift+R</kbd></button>
                  <button type="button" @click=${() => {
                    this.tweakOpen = !this.tweakOpen
                    this.renderView()
                  }}>🎛 微调 <kbd>T</kbd></button>
                </div>

                ${this.tweakOpen
                  ? html`
                      <div class="vs-tweak-box">
                        <label>演法与情绪锚点
                          <select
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

                <h4 class="vs-section-title">Take 历史轮播（按 <kbd>1</kbd>-<kbd>4</kbd> 盲切 · <kbd>Enter</kbd> 钉选 📌）</h4>
                <div class="vs-take-stack">
                  ${currentLine.takes.length === 0
                    ? html`<div class="vs-empty">尚无 Take，按 <kbd>R</kbd> 或 <kbd>Shift+R</kbd> 生成候选。</div>`
                    : currentLine.takes.map((take, idx) => html`
                        <div
                          class=${`vs-take-item ${currentTake?.take_id === take.take_id ? 'is-active' : ''} ${take.pinned ? 'is-pinned' : ''}`}
                          @click=${() => {
                            this.selectedTakeId = take.take_id
                            this.renderView()
                            void this.togglePlayTake(take, true)
                          }}
                        >
                          <div class="vs-take-row">
                            <span class="vs-take-key">${idx < 4 ? idx + 1 : '·'}</span>
                            <strong>Take #${take.take_index} ${take.pinned ? '📌' : ''}</strong>
                            <span class=${qcDotClass(take.qc_status)}></span>
                            <span class="vs-score">${take.qc_score.toFixed(1)}</span>
                            <button
                              type="button"
                              class="vs-pin-btn"
                              ?disabled=${take.pinned}
                              @click=${(e: Event) => {
                                e.stopPropagation()
                                void this.pinTake(currentLine, take.take_id)
                              }}
                            >${take.pinned ? '已钉选' : '钉选'}</button>
                          </div>
                          <div class="vs-take-metrics">
                            <span>${take.duration_sec.toFixed(2)}s</span>
                            <span>${take.acting_mode}</span>
                            <span>Seed ${take.seed}</span>
                            ${take.lufs != null ? html`<span>${take.lufs.toFixed(1)} LUFS</span>` : nothing}
                            ${take.campp_cosine != null ? html`<span>CAM++ ${take.campp_cosine.toFixed(2)}</span>` : nothing}
                          </div>
                          ${take.qc_flags.length > 0
                            ? html`<div class="vs-take-flags">${take.qc_flags.join(' · ')}</div>`
                            : nothing}
                        </div>
                      `)}
                </div>
              `
            : html`<div class="vs-empty">选择左侧任意台词以查看 Take 历史与质检详情。</div>`}
        </aside>
      </div>
    `
  }

  private renderSculptorTab(): unknown {
    const sliderSpecs: Array<{ key: keyof VoiceSliders, label: string, min: number, max: number, step: number }> = [
      { key: 'gender', label: '性别声区 (Gender)', min: -1, max: 1, step: 0.05 },
      { key: 'formant_age', label: '声道年龄共振峰 (Formant Age)', min: -1, max: 1, step: 0.05 },
      { key: 'pitch_semitones', label: '基频音高 (Pitch 半音)', min: -6, max: 6, step: 0.25 },
      { key: 'brightness_db', label: '明亮度/厚重度 (Brightness dB)', min: -6, max: 6, step: 0.25 },
      { key: 'breathiness', label: '气声空气感 (Breathiness)', min: 0, max: 1, step: 0.05 },
      { key: 'roughness', label: '微哑颗粒感 (Roughness)', min: 0, max: 1, step: 0.05 },
      { key: 'cadence', label: '语速节奏 (Cadence)', min: 0.8, max: 1.25, step: 0.02 },
      { key: 'dramatic_tension', label: '戏剧张力偏置 (Tension)', min: -0.3, max: 0.3, step: 0.02 },
    ]
    const activeVoice = this.voices.find(v => v.character_id === this.sculptCharId)

    return html`
      <div class="vs-sculptor-grid">
        <div class="vs-sculptor-left">
          <h4 class="vs-section-title">1. 角色选角 &amp; 16 原色匿名原型调色盘</h4>
          <div class="vs-form-row">
            <label>角色 ID
              <input
                type="text"
                .value=${this.sculptCharId}
                @input=${(e: Event) => { this.sculptCharId = (e.target as HTMLInputElement).value }}
              />
            </label>
            <label>语言偏好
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
          <div class="vs-archetype-chips">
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
          </div>
          <div class="vs-shortcut-bar">
            <button type="button" ?disabled=${this.busy} @click=${() => void this.generateSculptSeeds()}>
              🌱 孵化 4 条原型母种
            </button>
            <button type="button" ?disabled=${!this.selectedSeedPath} @click=${() => void this.runDspPreview()}>
              🎧 立即 DSP 试听 ${this.lastDspMs != null ? `(${this.lastDspMs.toFixed(0)}ms)` : ''}
            </button>
            <button type="button" ?disabled=${this.busy || !this.selectedSeedPath} @click=${() => void this.bakeCurrentVoiceCard()}>
              🔥 神经洗净 &amp; 固化 3+5 .qvoice
            </button>
          </div>

          <h4 class="vs-section-title">2. 8 维物理声道滑块（&lt;200ms 纯 Rust 实时预览）</h4>
          <div class="vs-sliders">
            ${sliderSpecs.map(spec => html`
              <label class="vs-slider-row">
                <span>${spec.label}</span>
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
          <div class="vs-seed-grid">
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
                <small>${s.durationSec.toFixed(2)}s · RTF ${s.rtf.toFixed(2)}</small>
                ${this.renderWaveform(s.waveformPeaks)}
              </button>
            `)}
          </div>

          <h4 class="vs-section-title">已固化 .qvoice 3+5 锚点矩阵 (${this.voices.length} 角色)</h4>
          ${activeVoice
            ? html`
                <div class="vs-anchor-matrix">
                  ${Object.values(activeVoice.anchors).map(a => html`
                    <div class="vs-anchor-card">
                      <strong>${a.slot}</strong>
                      <small>${a.duration_sec.toFixed(2)}s · ${a.lang.toUpperCase()}</small>
                      <p>${a.transcript}</p>
                    </div>
                  `)}
                </div>
              `
            : html`<div class="vs-empty">尚未为 ${this.sculptCharId || '当前角色'} 固化 .qvoice 声卡。</div>`}
        </div>
      </div>
    `
  }
}
