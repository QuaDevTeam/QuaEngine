import type {
  EditorBridge,
  PreviewRuntimePackageRequest,
  PreviewRuntimePackageSnapshot,
  PreviewState,
} from '@quajs/editor-core'
import { buttonView } from '@quajs/editor-controls'
import { html, nothing, render } from 'lit'
import { unsafeHTML } from 'lit/directives/unsafe-html.js'
import { icon } from '../../shared/icons'
import './styles.scss'

export class RuntimePackagesPanel {
  private state?: PreviewState
  private visible = false
  private busy = false
  private generation = 0
  private snapshot?: PreviewRuntimePackageSnapshot
  private detailTitle = '详情 / 生成上下文'
  private detailText = ''
  private statusText = '启动预览后可检查运行时包、动态 QuaUI 表面与故障隔离状态。'

  constructor(
    private readonly host: HTMLElement,
    private readonly bridge: EditorBridge,
  ) {
    this.renderView()
  }

  setState(state: PreviewState): void {
    const changedSession = state.identity?.sessionId !== this.state?.identity?.sessionId
    this.state = state
    if (changedSession || state.phase !== 'running') {
      this.generation++
      this.busy = false
      this.snapshot = undefined
      this.detailText = ''
    }
    if (!state.identity || state.phase !== 'running' || state.identity.target !== 'web') {
      this.statusText = state.identity?.target === 'native' ? '运行时包检查需要 Web 预览。' : '预览未运行。'
    }
    else if (this.visible && !this.snapshot) {
      void this.send({ kind: 'snapshot' })
    }
    this.renderView()
  }

  setVisible(visible: boolean): void {
    this.visible = visible
    if (visible && this.state?.identity && this.state.phase === 'running') {
      void this.send({ kind: 'snapshot' })
    }
  }

  private get sessionId(): string | undefined {
    return this.state?.identity?.sessionId
  }

  private async send(request: PreviewRuntimePackageRequest): Promise<void> {
    const session = this.sessionId
    if (!session || this.busy || this.state?.phase !== 'running' || this.state.identity?.target !== 'web')
      return
    const generation = this.generation
    this.busy = true
    this.statusText = '执行中…'
    this.renderView()
    try {
      const result = await this.bridge.previewCommand(session, {
        action: 'runtime-packages',
        request,
      })
      if (generation !== this.generation)
        return
      if (result.runtimePackages) {
        this.snapshot = result.runtimePackages.snapshot
        this.statusText = result.runtimePackages.message
        if (result.runtimePackages.contextDetail) {
          this.detailTitle = request.kind === 'extract-context'
            ? `生成上下文 (${request.disclosurePolicy ?? 'player-safe'})`
            : '详情'
          this.detailText = result.runtimePackages.contextDetail.text
        }
      }
      else {
        this.statusText = result.message
      }
    }
    catch (error) {
      if (generation !== this.generation)
        return
      this.statusText = error instanceof Error ? error.message : String(error)
    }
    finally {
      if (generation === this.generation) {
        this.busy = false
        this.renderView()
      }
    }
  }

  private showDetail(title: string, value: unknown): void {
    this.detailTitle = title
    this.detailText = JSON.stringify(value, null, 2)
    this.renderView()
  }

  private async submitPackage(event: SubmitEvent): Promise<void> {
    event.preventDefault()
    const generation = this.generation
    const form = event.currentTarget as HTMLFormElement
    const data = new FormData(form)
    const file = data.get('file')
    const text = String(data.get('source') || '').trim()
    const packageId = String(data.get('target') || '')
    try {
      let source: { url?: string, bytesBase64?: string }
      if (file instanceof File && file.name) {
        if (text)
          throw new Error('请选择本地文件或输入包地址。')
        const reader = new FileReader()
        const result = await new Promise<string>((resolve, reject) => {
          reader.onload = () => resolve(String(reader.result))
          reader.onerror = () => reject(reader.error)
          reader.readAsDataURL(file)
        })
        source = { bytesBase64: result.slice(result.indexOf(',') + 1) }
      }
      else if (text.startsWith('UVBL')) {
        source = { bytesBase64: text }
      }
      else if (text) {
        source = { url: text }
      }
      else {
        throw new Error('请选择 QPK 文件，或输入 URL 或 Base64。')
      }
      if (generation !== this.generation)
        return
      await this.send(packageId
        ? { kind: 'upgrade', packageId, ...source }
        : { kind: 'load', ...source })
    }
    catch (error) {
      if (generation === this.generation) {
        this.statusText = error instanceof Error ? error.message : String(error)
        this.renderView()
      }
    }
  }

  private renderView(): void {
    const snap = this.snapshot
    const disabled = this.state?.phase !== 'running' || this.state?.identity?.target !== 'web' || this.busy
    render(html`
      <div class="rp-toolbar" role="toolbar" aria-label="运行时包调试">
        <span class="rp-toolbar-title">运行时包 (Runtime QPK)</span>
        <button class="rp-btn" ?disabled=${disabled} @click=${() => void this.send({ kind: 'snapshot' })} title="刷新运行时包快照">
          ${unsafeHTML(icon('refresh'))} 刷新
        </button>
        <button class="rp-btn" ?disabled=${disabled} @click=${() => void this.send({ kind: 'evict' })}>
          驱逐休眠包
        </button>
        <button class="rp-btn" ?disabled=${disabled} @click=${() => void this.send({ kind: 'extract-context', disclosurePolicy: 'player-safe' })}>
          导出 Player-Safe 上下文
        </button>
        <button class="rp-btn" ?disabled=${disabled} @click=${() => void this.send({ kind: 'extract-context', disclosurePolicy: 'full' })}>
          导出完整上下文
        </button>
        <span class="rp-toolbar-spacer"></span>
        <span class="rp-status" role="status">${this.statusText}</span>
      </div>
      <div class="rp-layout">
        <div class="rp-list-pane">
          <details class="rp-import">
            <summary>加载或升级 QPK</summary>
            <form @submit=${(event: SubmitEvent) => void this.submitPackage(event)}>
              <label>操作<select name="target" ?disabled=${disabled}>
                <option value="">加载新包</option>
                ${snap?.packages.filter(pkg => pkg.state !== 'unloaded').map(pkg => html`<option value=${pkg.id}>升级 ${pkg.id}</option>`)}
              </select></label>
              <label>本地 QPK<input type="file" name="file" accept=".qpk" ?disabled=${disabled}></label>
              <label>URL 或 Base64<input name="source" ?disabled=${disabled}></label>
              ${buttonView('应用', undefined, { type: 'submit', disabled })}
            </form>
          </details>
          <div class="rp-section-title">已挂载运行时包 (${snap?.packages.length ?? 0})</div>
          ${!snap || snap.packages.length === 0
            ? html`<p class="rp-meta">当前无已挂载动态运行时包。</p>`
            : snap.packages.map(pkg => html`
                <div class="rp-card">
                  <div class="rp-card-header">
                    <strong>${pkg.id}</strong>
                    <span class="rp-badge">v${pkg.version}</span>
                    <span class=${`rp-badge rp-badge-${pkg.state}`}>${pkg.state}</span>
                    ${pkg.executionMode ? html`<span class="rp-badge">${pkg.executionMode}</span>` : nothing}
                    ${pkg.contentMode ? html`<span class="rp-badge">${pkg.contentMode}</span>` : nothing}
                    ${pkg.hasContract ? html`<span class="rp-badge">contract</span>` : nothing}
                    ${pkg.hasSourceSnapshot ? html`<span class="rp-badge">snapshot</span>` : nothing}
                  </div>
                  ${pkg.dependencies.length > 0
                    ? html`<div class="rp-meta">依赖: ${pkg.dependencies.join(', ')}</div>`
                    : nothing}
                  ${pkg.uiSurfaceIds.length > 0
                    ? html`<div class="rp-meta">UI Surfaces: ${pkg.uiSurfaceIds.join(', ')}</div>`
                    : nothing}
                  ${pkg.incompatibilityReasons?.length
                    ? html`<div class="rp-meta">不兼容原因: ${pkg.incompatibilityReasons.join('; ')}</div>`
                    : nothing}
                  <div class="rp-actions">
                    <button class="rp-btn" @click=${() => this.showDetail(`包元数据: ${pkg.id}`, pkg)}>查看元数据</button>
                    ${pkg.state === 'dormant'
                      ? html`<button class="rp-btn" ?disabled=${disabled} @click=${() => void this.send({ kind: 'wake', packageId: pkg.id })}>唤醒</button>`
                      : nothing}
                    ${pkg.state === 'disabled'
                      ? html`<button class="rp-btn" ?disabled=${disabled} @click=${() => void this.send({ kind: 'enable', targetKind: 'package', targetId: pkg.id })}>恢复启用</button>`
                      : html`<button class="rp-btn" ?disabled=${disabled} @click=${() => void this.send({ kind: 'disable', targetKind: 'package', targetId: pkg.id })}>禁用</button>`}
                    <button class="rp-btn" ?disabled=${disabled} @click=${() => void this.send({ kind: 'simulate-fault', packageId: pkg.id })}>模拟故障隔离</button>
                  </div>
                </div>
              `)}

          <div class="rp-section-title">活动动态 QuaUI 表面 (${snap?.surfaces.length ?? 0})</div>
          ${!snap || snap.surfaces.length === 0
            ? html`<p class="rp-meta">当前无活动动态 UI 表面。</p>`
            : snap.surfaces.map(surface => html`
                <div class="rp-card">
                  <div class="rp-card-header">
                    <strong>${surface.surfaceKey}</strong>
                    ${surface.overlayStack ? html`<span class="rp-badge">${surface.overlayStack}</span>` : nothing}
                    ${surface.contentPackageId ? html`<span class="rp-badge">pkg:${surface.contentPackageId}</span>` : nothing}
                  </div>
                  ${surface.requiredRuntimePackages.length > 0
                    ? html`<div class="rp-meta">Required Packages: ${surface.requiredRuntimePackages.join(', ')}</div>`
                    : nothing}
                  <div class="rp-actions">
                    <button class="rp-btn" @click=${() => this.showDetail(`表面溯源: ${surface.surfaceKey}`, surface)}>查看溯源</button>
                  </div>
                </div>
              `)}

          ${snap?.scopes.length ? buttonView(`查看作用域 (${snap.scopes.length})`, () => this.showDetail('作用域', snap.scopes)) : nothing}
          <div class="rp-section-title">已禁用目标 (${snap?.disabledTargets.length ?? 0}) / 故障记录 (${snap?.faults.length ?? 0})</div>
          ${snap?.disabledTargets.map(target => html`
            <div class="rp-card">
              <div class="rp-card-header">
                <span class="rp-badge rp-badge-disabled">${target.targetKind}</span>
                <strong>${target.targetId}</strong>
                <span class="rp-meta">${target.reason || target.source}</span>
              </div>
              <div class="rp-actions">
                <button class="rp-btn" ?disabled=${disabled} @click=${() => void this.send({ kind: 'enable', targetKind: target.targetKind, targetId: target.targetId })}>恢复</button>
              </div>
            </div>
          `)}
          ${snap?.faults.map(fault => html`
            <div class="rp-card">
              <div class="rp-card-header">
                <span class="rp-badge rp-badge-disabled">FAULT:${fault.phase}</span>
                <strong>${fault.packageId}</strong>
              </div>
              <div class="rp-meta">${fault.message}</div>
              <div class="rp-actions">
                <button class="rp-btn" ?disabled=${disabled} @click=${() => void this.send({ kind: 'recover-fault', packageId: fault.packageId })}>解除隔离</button>
              </div>
            </div>
          `)}
        </div>
        <div class="rp-detail-pane">
          <div class="rp-section-title">${this.detailTitle}</div>
          <pre class="rp-detail-pre">${this.detailText || '选择左侧运行时包、动态 UI 表面或点击“导出上下文”查看结构化 JSON 详情。'}</pre>
        </div>
      </div>
    `, this.host)
  }
}
