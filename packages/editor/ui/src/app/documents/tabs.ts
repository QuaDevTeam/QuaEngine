import type { EditorGitDiff } from '@quajs/editor-core'
import type { AppContext, GitDiffTab, OpenTab } from '../bootstrap'
import type { SourceLocation } from './history'
import { html, nothing, render } from 'lit'
import { repeat } from 'lit/directives/repeat.js'
import { unsafeHTML } from 'lit/directives/unsafe-html.js'
import { fileIcon } from '../../shared/file-icon'
import { icon } from '../../shared/icons'
import { keyLabel } from '../../workbench/keys'

const CLOSED_LIMIT = 20

export function createDocumentsTabs(context: Pick<AppContext, 'activeGitTab' | 'activeTab' | 'analysisGeneration' | 'analysisTimer' | 'analyzedPath' | 'bridge' | 'clearDiskChange' | 'closeDiskDiff' | 'dialogueColors' | 'documentDiagnostics' | 'documentModel' | 'editor' | 'element' | 'gitDiff' | 'gitGeneration' | 'gitTabs' | 'openDocument' | 'pinTab' | 'project' | 'projectRelativePath' | 'renderDiagnostics' | 'renderDocumentStatus' | 'reportedDirty' | 'saveDocument' | 'saving' | 'setDirty' | 'showError' | 'status' | 'tabSignature' | 'tabs' | 'workbench' | 'workspaceBusy'>) {
  /** Positions only. Reopening reads the current file from disk. */
  const closed: SourceLocation[] = []
  let dragged: OpenTab | undefined

  function hideGitDiff(): void {
    context.workbench.cancelGitDiff()
    ++context.gitGeneration
    if (context.activeGitTab)
      context.activeGitTab.view = context.gitDiff.saveViewState()
    context.activeGitTab = undefined
    context.gitDiff.close()
    document.querySelector('.source-pane')!.classList.remove('showing-git-diff')
    context.element('git-diff-context').hidden = true
    context.element('git-diff-empty').hidden = true
    context.element('editor').hidden = false
    context.element('editor-empty').hidden = Boolean(context.documentModel)
    context.editor.layout()
    context.renderDocumentStatus()
    renderTabs()
  }

  function showGitDiff(diff: EditorGitDiff): void {
    let tab = context.gitTabs.find(tab => tab.path === diff.path && tab.staged === diff.staged)
    if (!tab) {
    // Inactive comparisons keep only metadata/view position, never duplicate text models.
      if (context.gitTabs.length >= 12)
        context.gitTabs.shift()
      tab = { path: diff.path, staged: diff.staged }
      context.gitTabs.push(tab)
    }
    void activateGitDiff(tab, diff)
  }

  async function activateGitDiff(tab: GitDiffTab, snapshot?: EditorGitDiff): Promise<void> {
    if (!context.project || context.workspaceBusy || context.saving)
      return
    hideGitDiff()
    context.closeDiskDiff()
    const root = context.project.root
    const generation = ++context.gitGeneration
    context.activeGitTab = tab
    context.workbench.documentClosed()
    document.querySelector('.source-pane')!.classList.add('showing-git-diff')
    context.element('editor').hidden = true
    context.element('editor-empty').hidden = true
    context.element('git-diff-context').hidden = false
    context.element('git-diff-title').textContent = `${tab.path}，${tab.staged ? 'HEAD ↔ 暂存区' : '暂存区 ↔ 工作树'}，只读`
    context.element('git-diff-title').title = context.element('git-diff-title').textContent!
    context.element('git-diff-empty').textContent = '正在读取差异…'
    context.element('git-diff-empty').hidden = false
    context.renderDocumentStatus()
    renderTabs()
    context.element('document-tabs').querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    try {
      const diff = snapshot || await context.bridge.gitDiff(root, tab.path, tab.staged)
      if (generation !== context.gitGeneration || context.project?.root !== root)
        return
      context.element('git-diff-empty').textContent = '二进制文件无法显示文本差异，请在资源浏览器中预览。'
      context.element('git-diff-empty').hidden = !diff.binary
      if (!diff.binary) {
        context.gitDiff.show(diff.before, diff.after, diff.path.endsWith('.qs') ? 'quascript' : /\.[cm]?tsx?$/u.test(diff.path) ? 'typescript' : 'plaintext', tab.view)
      }
    }
    catch (error) {
      if (generation === context.gitGeneration)
        context.element('git-diff-empty').textContent = String(error).replace(/^Error: /u, '').replace(/^Error invoking remote method '[^']+': (?:Error: )?/u, '')
    }
  }

  async function closeGitTab(tab: GitDiffTab): Promise<void> {
    const index = context.gitTabs.indexOf(tab)
    if (index < 0)
      return
    context.gitTabs.splice(index, 1)
    if (context.activeGitTab === tab) {
      hideGitDiff()
      if (context.gitTabs.length)
        await activateGitDiff(context.gitTabs[Math.min(index, context.gitTabs.length - 1)])
      else context.editor.focus()
    }
    renderTabs()
  }

  function closeActiveTab(): Promise<void> {
    return context.activeGitTab ? closeGitTab(context.activeGitTab) : closeTab(context.activeTab)
  }

  function reportDirty(): void {
    const next = context.tabs.some(tab => tab.dirty)
    if (context.reportedDirty === next)
      return
    context.reportedDirty = next
    void context.bridge.setDocumentDirty(next).catch((error) => {
      context.reportedDirty = undefined
      context.showError(error)
    })
  }

  let wheelBound = false
  function renderTabs(): void {
    const signature = JSON.stringify([context.tabs.map(tab => [tab.document.path, tab.dirty, tab.preview, tab === context.activeTab && !context.activeGitTab]), context.gitTabs.map(tab => [tab.path, tab.staged, tab === context.activeGitTab])])
    if (signature === context.tabSignature)
      return
    context.tabSignature = signature
    const bar = context.element('document-tabs')
    if (!wheelBound) {
      wheelBound = true
      bar.addEventListener('wheel', (event) => {
        if (Math.abs(event.deltaY) > Math.abs(event.deltaX) && bar.scrollWidth > bar.clientWidth) {
          bar.scrollLeft += event.deltaY
          event.preventDefault()
        }
      }, { passive: false })
    }
    render(html`
      ${repeat(context.tabs, tab => tab.document.path, (tab) => {
        const active = tab === context.activeTab && !context.activeGitTab
        const name = tab.document.path.split('/').at(-1)!
        const path = context.projectRelativePath(tab.document.path)
        const title = `${path}${tab.dirty ? '（未保存）' : tab.preview ? '（预览，双击保留）' : ''}`
        const closeTitle = `关闭 ${name}${tab.dirty ? '（未保存）' : ''}`
        return html`<div class=${`document-tab${active ? ' active' : ''}`} data-path=${path} data-kind="file" data-dirty=${String(tab.dirty)} data-preview=${String(tab.preview)} draggable="true"
          @dblclick=${() => context.pinTab(tab)}
          @contextmenu=${(event: MouseEvent) => {
            event.preventDefault()
            event.stopPropagation()
            void showTabMenu(tab).catch(context.showError)
          }}
          @dragstart=${(event: DragEvent) => {
            dragged = tab
            event.dataTransfer!.effectAllowed = 'move'
            event.dataTransfer!.setData('application/x-qua-document-tab', path)
          }}
          @dragend=${() => dragged = undefined}
          @dragover=${(event: DragEvent) => {
            if (dragged) {
              event.preventDefault()
              reorder(tab, event)
            }
          }}
          @auxclick=${(event: MouseEvent) => {
            if (event.button === 1) {
              event.preventDefault()
              void closeTab(tab).catch(context.showError)
            }
          }}>
          <button type="button" role="tab" aria-selected=${String(active)} tabindex=${active ? 0 : -1} id=${active ? 'document-name' : nothing} title=${title}
            @click=${() => void context.openDocument(tab.document.path).catch(context.showError)}>${fileIcon(name, 'document', 'tab-icon')}<span class="tab-label">${name}</span></button>
          <button type="button" class="tab-close icon-button" title=${`${closeTitle}（${keyLabel('Mod+W')}）`} aria-label=${closeTitle} @click=${() => void closeTab(tab).catch(context.showError)}>${tab.dirty ? '●' : '×'}</button>
        </div>`
      })}
      ${repeat(context.gitTabs, tab => `${tab.path}:${tab.staged}`, (tab) => {
        const active = tab === context.activeGitTab
        const kind = tab.staged ? '暂存区' : '工作树'
        const title = `${tab.path}（${kind}差异）`
        return html`<div class=${`document-tab diff-tab${active ? ' active' : ''}`} data-kind="diff" data-path=${tab.path} data-staged=${String(tab.staged)}
          @auxclick=${(event: MouseEvent) => {
            if (event.button === 1) {
              event.preventDefault()
              void closeGitTab(tab)
            }
          }}>
          <button type="button" role="tab" aria-selected=${String(active)} tabindex=${active ? 0 : -1} title=${title} aria-label=${title} @click=${() => void activateGitDiff(tab)}>
            ${unsafeHTML(icon('diff'))}<span class="tab-label">${tab.path.split('/').at(-1)!}</span><span class="tab-description">(${kind})</span>
          </button><button type="button" class="tab-close icon-button" title=${`关闭 ${title}`} aria-label=${`关闭 ${title}`} @click=${() => void closeGitTab(tab)}>×</button>
        </div>`
      })}
    `, bar)
  }

  /** Move the dragged tab past the pointer's half of another tab, like a browser tab strip. */
  function reorder(target: OpenTab, event: DragEvent): void {
    if (!dragged || dragged === target)
      return
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
    const from = context.tabs.indexOf(dragged)
    const to = context.tabs.indexOf(target)
    if (from < 0 || (from < to ? event.clientX < box.x + box.width / 2 : event.clientX > box.x + box.width / 2))
      return
    context.tabs.splice(from, 1)
    context.tabs.splice(to, 0, dragged)
    renderTabs()
  }

  async function showTabMenu(tab: OpenTab): Promise<void> {
    const root = context.project?.root
    const path = context.projectRelativePath(tab.document.path)
    const index = context.tabs.indexOf(tab)
    const action = await context.bridge.popupMenu([
      { id: 'close', label: '关闭' },
      { id: 'close-others', label: '关闭其他', enabled: context.tabs.length > 1 },
      { id: 'close-right', label: '关闭右侧', enabled: index < context.tabs.length - 1 },
      { id: 'close-saved', label: '关闭已保存', enabled: context.tabs.some(tab => !tab.dirty) },
      { id: 'close-all', label: '全部关闭' },
      { separator: true },
      ...(tab.preview ? [{ id: 'pin', label: '保留打开' }, { separator: true } as const] : []),
      { id: 'copy-path', label: '复制相对路径' },
      { id: 'reveal', label: '在资源管理器中显示' },
    ])
    if (!action || context.project?.root !== root || !context.tabs.includes(tab))
      return
    if (action === 'close')
      await closeTab(tab)
    else if (action === 'close-others')
      await closeTabs(other => other !== tab)
    else if (action === 'close-right')
      await closeTabs(other => context.tabs.indexOf(other) > context.tabs.indexOf(tab))
    else if (action === 'close-saved')
      await closeTabs(other => !other.dirty)
    else if (action === 'close-all')
      await closeTabs(() => true)
    else if (action === 'pin')
      context.pinTab(tab)
    else if (action === 'reveal')
      context.workbench.revealFile(path)
    else if (action === 'copy-path')
      await navigator.clipboard.writeText(path).then(() => context.status(`已复制 ${path}`))
  }

  /** Close inactive tabs first, so each close does not open the next document. */
  async function closeTabs(matches: (tab: OpenTab) => boolean): Promise<void> {
    const targets = context.tabs.filter(matches).sort((a, b) => Number(a === context.activeTab) - Number(b === context.activeTab))
    for (const tab of targets) {
      await closeTab(tab)
      // Cancelling one unsaved document stops the whole operation.
      if (context.tabs.includes(tab))
        return
    }
  }

  function closedTabs(): number {
    return closed.length
  }

  function forgetClosed(): void {
    closed.length = 0
  }

  async function reopenTab(): Promise<void> {
    for (let location = closed.pop(); location; location = closed.pop()) {
      const { path, line, column } = location
      // Skip files that were moved or deleted since they were closed.
      if (context.project?.entries.some(entry => entry.path === path)) {
        await context.openDocument(path, { line, column, preview: false })
        return
      }
    }
    context.status('没有可重新打开的编辑器')
  }

  async function closeTab(tab?: OpenTab): Promise<void> {
    if (!tab || context.workspaceBusy || context.saving || (tab.dirty && !await context.bridge.confirmDiscard()))
      return
    const previousDiff = context.activeGitTab
    const index = context.tabs.indexOf(tab)
    if (index < 0)
      return
    context.tabs.splice(index, 1)
    const position = tab === context.activeTab ? context.editor.getPosition() : tab.view?.cursorState[0]?.position
    closed.push({ path: context.projectRelativePath(tab.document.path), line: position?.lineNumber ?? 1, column: position?.column ?? 1 })
    closed.splice(0, closed.length - CLOSED_LIMIT)
    if (tab === context.activeTab) {
      context.dialogueColors.clear()
      context.clearDiskChange()
      hideGitDiff()
      ++context.analysisGeneration
      clearTimeout(context.analysisTimer)
      context.editor.setModel(null)
      context.activeTab = undefined
      context.documentModel = undefined
      context.workbench.documentClosed()
      context.setDirty(false)
      context.documentDiagnostics = []
      context.analyzedPath = undefined
      context.renderDiagnostics(context.project?.diagnostics || [])
      context.element('editor-empty').hidden = false
      context.element<HTMLButtonElement>('format').disabled = true
      context.renderDocumentStatus()
    }
    tab.model.dispose()
    renderTabs()
    reportDirty()
    if (!context.activeTab && context.tabs.length)
      await context.openDocument(context.tabs[Math.min(index, context.tabs.length - 1)].document.path)
    if (previousDiff && context.activeGitTab !== previousDiff)
      await activateGitDiff(previousDiff)
  }

  async function saveAll(): Promise<void> {
    if (context.workspaceBusy || context.saving)
      throw new Error('请等待当前文件操作完成。')
    const current = context.activeTab
    const currentDiff = context.activeGitTab
    hideGitDiff()
    for (const tab of [...context.tabs]) {
      if (!tab.dirty)
        continue
      await context.openDocument(tab.document.path, { follow: false })
      await context.saveDocument()
      if (tab.dirty)
        throw new Error('文档仍有未保存修改，请完成保存后重试。')
    }
    if (current && context.activeTab !== current)
      await context.openDocument(current.document.path, { follow: false })
    if (currentDiff)
      await activateGitDiff(currentDiff)
  }

  async function switchTab(direction: number, focusTab = false): Promise<void> {
    const all = [...context.tabs, ...context.gitTabs]
    if (!all.length)
      return
    const current = context.activeGitTab || context.activeTab
    const index = current ? all.indexOf(current) : 0
    const next = all[(index + direction + all.length) % all.length]
    if ('document' in next)
      await context.openDocument(next.document.path)
    else await activateGitDiff(next)
    if (focusTab)
      context.element('document-tabs').querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus()
  }
  return { hideGitDiff, showGitDiff, activateGitDiff, closeGitTab, closeActiveTab, reportDirty, renderTabs, closeTab, closeTabs, closedTabs, forgetClosed, reopenTab, saveAll, switchTab }
}
