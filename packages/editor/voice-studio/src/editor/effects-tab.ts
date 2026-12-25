import type { AudioEffectPresetId } from '@quajs/audio-effects'
import type { EditorAudioEffect, EditorAudioEffects, EditorAudioEffectsResult, EditorBridge, EditorPluginContext, EditorProject } from '@quajs/editor-core'
import { AUDIO_EFFECT_PRESETS } from '@quajs/audio-effects'
import { buttonView, html, nothing } from '@quajs/editor-controls'
import { AUDIO_EFFECTS_FILE, buildEffectRuleEdit, createEffectsConfigText, formatEffectYaml, recordingPath } from './effects-config.js'
import { glyph } from './glyph.js'

const EFFECT_LABELS: Record<string, string> = {
  'phone': '电话',
  'radio': '收音机',
  'walkie-talkie': '对讲机',
  'tape': '磁带',
  'behind-door': '隔门',
  'loudspeaker': '扩音喇叭',
}
const STEP_LABELS: Record<string, string> = {
  highpass: '高通',
  lowpass: '低通',
  bandpass: '带通',
  notch: '陷波',
  peaking: '峰值均衡',
  lowshelf: '低频搁架',
  highshelf: '高频搁架',
  compress: '压缩',
  drive: '过载',
  crush: '降低精度',
  wow: '抖晃',
  echo: '回声',
  noise: '底噪',
  pitch: '变调',
  ffmpeg: 'ffmpeg 滤镜',
  custom: '自定义代码',
  command: '外部程序',
}

type Monitor = 'raw' | 'effect'

export interface EffectsTabHost {
  context: EditorPluginContext
  render: () => void
  setStatus: (text: string) => void
}

/** Try effects on raw recordings, assign them in `audio.effects.yaml` and render the results. */
export class EffectsTab {
  private project?: EditorProject
  private state?: EditorAudioEffects
  private configRevision?: string
  private error = ''
  private busy: '' | 'loading' | 'preview' | 'process' = ''
  private recording = ''
  private effect = 'phone'
  private playing?: Monitor
  private result?: EditorAudioEffectsResult
  private newSource = 'sound/raw'
  private newOutput = 'assets/audio'
  /** Rendered previews by recording and effect. Any project change may alter them. */
  private readonly previews = new Map<string, string>()
  private readonly audio = new Audio()
  /** Invalidates work of an earlier project or an earlier click. */
  private generation = 0
  private playback = 0

  constructor(private readonly host: EffectsTabHost) {
    this.audio.addEventListener('ended', () => {
      this.playing = undefined
      this.host.render()
    })
  }

  private get bridge(): EditorBridge | undefined {
    return (globalThis as { quaEditor?: EditorBridge }).quaEditor
  }

  update(project: EditorProject, active: boolean): void {
    const changed = project.root !== this.project?.root
    this.project = project
    this.clearPreviews()
    if (changed) {
      this.stop()
      this.generation++
      this.state = this.result = this.configRevision = undefined
      this.recording = this.error = this.busy = ''
      this.effect = 'phone'
    }
    if (active)
      this.show()
  }

  /** Load the effects when the tab opens or when the saved configuration changed. */
  show(): void {
    const entry = this.project?.entries.find(item => item.path === AUDIO_EFFECTS_FILE)
    const revision = `${entry?.modified}:${entry?.size}`
    if (this.project && revision !== this.configRevision && !this.busy) {
      this.configRevision = revision
      void this.load()
    }
  }

  stop(): void {
    this.playback++
    this.audio.pause()
    this.playing = undefined
    if (this.busy === 'preview')
      this.busy = ''
  }

  dispose(): void {
    this.stop()
    this.generation++
    this.audio.removeAttribute('src')
    this.clearPreviews()
  }

  private clearPreviews(): void {
    for (const url of this.previews.values()) {
      if (this.audio.src !== url)
        URL.revokeObjectURL(url)
    }
    this.previews.clear()
  }

  private async work<T>(kind: 'loading' | 'process', action: (root: string) => Promise<T>): Promise<T | undefined> {
    const generation = this.generation
    this.busy = kind
    this.error = ''
    this.host.render()
    try {
      const value = await action(this.project!.root)
      return generation === this.generation ? value : undefined
    }
    catch (error) {
      if (generation === this.generation)
        this.error = message(error)
      return undefined
    }
    finally {
      if (generation === this.generation) {
        this.busy = ''
        this.host.render()
      }
    }
  }

  private async load(): Promise<void> {
    const list = this.bridge?.audioEffects
    if (!list) {
      this.error = '录音音效需要在编辑器桌面版中使用。'
      this.host.render()
      return
    }
    const state = await this.work('loading', root => list(root))
    if (!state)
      return
    this.state = state
    if (!state.effects.some(item => item.name === this.effect))
      this.effect = state.effects[0]?.name ?? ''
    if (!this.recordings().some(item => item.path === this.recording))
      this.recording = this.recordings()[0]?.path ?? ''
    this.host.render()
    this.show()
  }

  /** Raw recordings first; other sounds can be tried but not assigned. */
  private recordings(): { path: string, rule?: string }[] {
    const source = this.state?.config?.source
    const sounds = (this.project?.entries ?? [])
      .filter(entry => entry.kind === 'audio' || entry.path.toLowerCase().endsWith('.qaa'))
      .map(entry => ({ path: entry.path, rule: source === undefined ? undefined : recordingPath(source, entry.path) }))
    return [...sounds.filter(item => item.rule !== undefined), ...sounds.filter(item => item.rule === undefined)].slice(0, 2000)
  }

  private async play(monitor: Monitor): Promise<void> {
    if (this.playing === monitor) {
      this.stop()
      this.host.render()
      return
    }
    // Switching while a line plays compares both versions at the same moment.
    const position = this.playing ? this.audio.currentTime : 0
    this.stop()
    const playback = this.playback
    const { recording, effect } = this
    const root = this.project!.root
    this.error = ''
    try {
      let url: string
      if (monitor === 'raw') {
        url = await this.host.context.assetUrl(root, recording, false)
      }
      else {
        const key = JSON.stringify([recording, effect])
        let rendered = this.previews.get(key)
        if (!rendered) {
          this.busy = 'preview'
          this.host.render()
          const bytes = await this.bridge!.previewAudioEffect!(root, recording, effect)
          if (playback !== this.playback)
            return
          rendered = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }))
          this.previews.set(key, rendered)
        }
        url = rendered
      }
      if (playback !== this.playback)
        return
      this.audio.src = url
      this.audio.currentTime = position
      await this.audio.play()
      if (playback !== this.playback)
        return
      this.playing = monitor
      this.host.setStatus(`试听${monitor === 'raw' ? '原始录音' : `音效「${effect}」`}：${recording}`)
    }
    catch (error) {
      if (playback === this.playback)
        this.error = message(error)
    }
    finally {
      if (playback === this.playback) {
        this.busy = ''
        this.host.render()
      }
    }
  }

  private async assign(rule: string): Promise<void> {
    try {
      const document = await this.bridge!.readDocument(AUDIO_EFFECTS_FILE)
      await this.host.context.applyEdit(buildEffectRuleEdit(this.project!.root, document, rule, this.effect))
      this.host.context.openSource({ path: AUDIO_EFFECTS_FILE, line: 1, column: 1 })
      this.host.setStatus(`已为 ${rule} 指定音效「${this.effect}」，保存后即可处理。`)
    }
    catch (error) {
      this.error = message(error)
    }
    this.host.render()
  }

  private async createConfig(): Promise<void> {
    try {
      const create = this.host.context.createDocument
      if (!create)
        throw new Error('当前编辑器不支持创建文件。')
      await create(this.project!.root, AUDIO_EFFECTS_FILE, createEffectsConfigText(this.newSource.trim(), this.newOutput.trim()))
      this.host.context.openSource({ path: AUDIO_EFFECTS_FILE, line: 1, column: 1 })
      this.host.setStatus(`已创建 ${AUDIO_EFFECTS_FILE} 草稿，保存后即可添加规则。`)
    }
    catch (error) {
      this.error = message(error)
    }
    this.host.render()
  }

  private async process(): Promise<void> {
    this.stop()
    const result = await this.work('process', root => this.bridge!.processAudioEffects!(root))
    if (!result)
      return
    this.result = result
    this.host.setStatus(`录音处理完成：${result.written.length} 个已更新，${result.unchanged.length} 个无变化。`)
    this.host.render()
  }

  private async copyYaml(effect: EditorAudioEffect): Promise<void> {
    try {
      await navigator.clipboard.writeText(formatEffectYaml(effect.name, AUDIO_EFFECT_PRESETS[effect.name as AudioEffectPresetId]))
      this.host.setStatus(`已复制「${effect.name}」的 YAML，可粘贴到 ${AUDIO_EFFECTS_FILE} 后修改。`)
    }
    catch (error) {
      this.error = message(error)
      this.host.render()
    }
  }

  render(): unknown {
    if (!this.project)
      return html`<p class="vs-spatial-note vs-effects-empty">请先打开工程。</p>`
    const { state, busy } = this
    const recordings = this.recordings()
    const current = recordings.find(item => item.path === this.recording)
    const selected = state?.effects.find(item => item.name === this.effect)
    const config = state?.config
    const rules = Object.entries(config?.files ?? {})
    const configFile = this.project.entries.some(entry => entry.path === AUDIO_EFFECTS_FILE)
    const openConfig = () => buttonView('打开配置', () => this.host.context.openSource({ path: AUDIO_EFFECTS_FILE, line: 1, column: 1 }))
    const runsCode = selected?.steps.some(step => step === 'custom' || step === 'command')
    const monitor = (kind: Monitor, label: string) => buttonView(
      this.playing === kind ? '停止' : label,
      () => void this.play(kind),
      { disabled: !current || !selected || Boolean(busy), busy: kind === 'effect' && busy === 'preview', variant: this.playing === kind ? 'primary' : 'default', icon: glyph(this.playing === kind ? 'stop' : 'play') },
    )
    return html`
      <div class="vs-toolbar" role="toolbar" aria-label="录音音效试听">
        <div class="vs-filters">
          <select
            class="vs-select vs-select-wide"
            aria-label="选择录音"
            .value=${this.recording}
            @change=${(event: Event) => {
              this.stop()
              this.recording = (event.target as HTMLSelectElement).value
              this.host.render()
            }}
          >
            ${recordings.length
              ? recordings.map(item => html`<option value=${item.path} ?selected=${item.path === this.recording}>${item.rule === undefined ? `资产：${item.path}` : `录音：${item.rule}`}</option>`)
              : html`<option value="">工程中没有音频文件</option>`}
          </select>
        </div>
        <div class="vs-actions">
          ${monitor('raw', '试听原声')}
          ${monitor('effect', '试听音效')}
        </div>
      </div>

      ${this.error ? html`<div class="vs-effects-error" role="alert">${this.error}</div>` : nothing}

      <div class="vs-spatial-grid">
        <div class="vs-spatial-stage">
          <h4 class="vs-section-title">音效</h4>
          <div class="vs-effects-list" role="radiogroup" aria-label="音效">
            ${(state?.effects ?? []).map(item => html`
              <button
                type="button"
                class="vs-effect-card"
                role="radio"
                aria-checked=${item.name === this.effect ? 'true' : 'false'}
                @click=${() => {
                  this.stop()
                  this.effect = item.name
                  this.host.render()
                }}
              >
                <span class="vs-target-row">
                  <strong>${item.builtIn && EFFECT_LABELS[item.name] ? `${EFFECT_LABELS[item.name]} · ${item.name}` : item.name}</strong>
                  <span class=${`vs-target-badge ${item.builtIn ? 'is-baked' : 'is-realtime'}`}>${item.builtIn ? '内置' : '本游戏'}</span>
                </span>
                <small>${item.steps.map(step => STEP_LABELS[step] ?? step).join(' → ') || '不改变声音'}</small>
              </button>
            `)}
          </div>
          ${busy === 'loading' && !state ? html`<p class="vs-spatial-note">正在读取音效…</p>` : nothing}
          ${selected?.builtIn
            ? html`<div class="vs-shortcut-bar">${buttonView('复制为 YAML 以便修改', () => void this.copyYaml(selected), { icon: glyph('copy') })}</div>`
            : nothing}
          ${runsCode ? html`<p class="vs-spatial-note">此音效包含自定义步骤，试听和处理时会运行工程中的代码或外部程序。</p>` : nothing}
        </div>

        <aside class="vs-spatial-inspector" aria-label="录音音效规则">
          ${!state
            ? nothing
            : !config && configFile
                ? html`
                    <h4 class="vs-section-title">
                      <span>规则</span>
                      ${openConfig()}
                    </h4>
                    <p class="vs-spatial-note">${AUDIO_EFFECTS_FILE} 还是空文件。保存草稿后即可添加规则。</p>
                  `
                : !config
                    ? html`
                    <h4 class="vs-section-title">开始使用</h4>
                    <p class="vs-spatial-note">原始录音放在资源目录之外，处理结果写入资源目录，各平台播放同一份文件。原始录音只读取，不修改。</p>
                    <label class="vs-full-label">原始录音文件夹
                      <input type="text" .value=${this.newSource} @input=${(event: Event) => {
                        this.newSource = (event.target as HTMLInputElement).value
                        this.host.render()
                      }} />
                    </label>
                    <label class="vs-full-label">处理结果文件夹
                      <input type="text" .value=${this.newOutput} @input=${(event: Event) => {
                        this.newOutput = (event.target as HTMLInputElement).value
                        this.host.render()
                      }} />
                    </label>
                    <div class="vs-shortcut-bar">
                      ${buttonView(`创建 ${AUDIO_EFFECTS_FILE}`, () => void this.createConfig(), { variant: 'primary', disabled: !this.newSource.trim() || !this.newOutput.trim() || this.newSource.trim() === this.newOutput.trim() })}
                    </div>
                  `
                    : html`
                    <h4 class="vs-section-title">
                      <span>规则（先匹配的优先）</span>
                      ${openConfig()}
                    </h4>
                    <p class="vs-spatial-note"><code>${config.source}</code> → <code>${config.output}</code>${config.format ? `（${config.format}）` : ''}</p>
                    ${rules.length
                      ? html`<dl class="vs-effects-rules">${rules.map(([pattern, effect]) => html`<dt>${pattern}</dt><dd>${effect}</dd>`)}</dl>`
                      : html`<p class="vs-spatial-note">还没有规则。选择录音和音效后，将音效用于该录音。</p>`}
                    <div class="vs-shortcut-bar">
                      ${buttonView(
                        '将音效用于所选录音',
                        () => void this.assign(current!.rule!),
                        { variant: 'primary', disabled: Boolean(busy) || !selected || current?.rule === undefined, title: current && current.rule === undefined ? `只有 ${config.source} 中的录音可以添加规则` : undefined },
                      )}
                      ${buttonView('处理全部录音', () => void this.process(), { disabled: Boolean(busy) || !rules.length, busy: busy === 'process', icon: glyph('package') })}
                    </div>
                    ${this.result
                      ? html`
                          <h4 class="vs-section-title">上次处理</h4>
                          <p class="vs-spatial-note" data-effects-result>${this.result.written.length} 个已更新，${this.result.unchanged.length} 个无变化</p>
                          ${this.result.stale.length ? html`<p class="vs-spatial-note">以下结果已没有对应规则，文件仍保留：${this.result.stale.join('、')}</p>` : nothing}
                        `
                      : nothing}
                  `}
        </aside>
      </div>
    `
  }
}

/** Electron wraps errors of the main process in the name of the channel. */
function message(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/u, '')
}
