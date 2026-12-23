import type { EditorDocument } from '@quajs/editor-core'
import type { AppContext } from '../bootstrap'
import { canFormat, documentLanguage, languageName, monaco } from '../../features/source/monaco'

export interface OpenDocumentOptions {
  line?: number
  column?: number
  /** Read the file from disk again and replace the buffer. */
  reload?: boolean
  focus?: boolean
  /** Update navigation state. Save-all visits documents without following them. */
  follow?: boolean
  /** true replaces the preview tab, false keeps the tab, undefined leaves an open tab as it is. */
  preview?: boolean
}

export function createDocumentsLifecycle(context: Pick<AppContext, 'activeGitTab' | 'activeTab' | 'analysisGeneration' | 'analysisTimer' | 'analyzedPath' | 'bridge' | 'changingDocument' | 'checkDiskDocument' | 'clearDiskChange' | 'dialogueColors' | 'dirty' | 'diskUnavailable' | 'documentDiagnostics' | 'documentModel' | 'editor' | 'element' | 'flushProjectChange' | 'hideGitDiff' | 'previewCommandBusy' | 'project' | 'projectRelativePath' | 'renderTabs' | 'reportDirty' | 'saving' | 'scheduleAnalysis' | 'settings' | 'status' | 'tabs' | 'visitLocation' | 'workbench' | 'workspaceBusy'>) {
  let navigation = 0
  let opening: Promise<void> | undefined
  /** The status bar describes the document in the editor, never an unfinished open. */
  function renderDocumentStatus(): void {
    const path = context.activeGitTab ? undefined : context.documentModel?.path
    const options = context.editor.getModel()?.getOptions()
    context.element('document-language').textContent = path ? languageName(path) : ''
    context.element('document-indent').textContent = path && options ? `${options.insertSpaces ? '空格' : '制表符'}：${options.tabSize}` : ''
    const position = context.editor.getPosition()
    context.element('cursor-position').textContent = path && position ? `行 ${position.lineNumber}，列 ${position.column}` : ''
  }

  async function openDocument(path: string, options: OpenDocumentOptions = {}): Promise<void> {
    const { reload: forceReload = false, focus = true, follow: followSource = true } = options
    if (focus)
      context.workbench.dock.open('source')
    if (context.saving || (context.workspaceBusy && (!opening || forceReload || !followSource)))
      return
    const root = context.project?.root
    const generation = ++navigation
    const current = () => generation === navigation && root === context.project?.root
    // Coalesce rapid source selection while one filesystem read is in flight.
    // A file mutation, forced reload or save-all traversal retains exclusive access.
    if (opening) {
      await opening.catch(() => {})
      if (generation !== navigation)
        return
    }
    context.workspaceBusy = true
    context.hideGitDiff()
    context.editor.updateOptions({ readOnly: true })
    try {
      const change = replaceDocument(current, path, options)
      if (!forceReload && followSource)
        opening = change
      await change
      if (!current())
        return
      if (followSource && context.documentModel && context.projectRelativePath(context.documentModel.path) === context.projectRelativePath(path)) {
        const position = context.editor.getPosition()
        const opened = context.projectRelativePath(context.documentModel.path)
        context.workbench.documentOpened(opened, position?.lineNumber, position?.column)
        context.visitLocation({ path: opened, line: position?.lineNumber ?? 1, column: position?.column ?? 1 })
      }
      context.element('document-tabs').querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    catch (error) {
      if (current())
        throw error
    }
    finally {
      opening = undefined
      if (generation === navigation) {
        context.workspaceBusy = false
        context.editor.updateOptions({ readOnly: false })
        context.flushProjectChange()
        void context.checkDiskDocument()
      }
    }
  }

  async function replaceDocument(current: () => boolean, path: string, { line, column, reload: forceReload = false, focus = true, preview }: OpenDocumentOptions): Promise<void> {
    if (!current())
      return
    if (!forceReload && context.documentModel && context.projectRelativePath(path) === context.projectRelativePath(context.documentModel.path)) {
      if (preview === false)
        pinTab(context.activeTab)
      if (line) {
        context.editor.setPosition({ lineNumber: line, column: column || 1 })
        context.editor.revealLineInCenter(line)
      }
      if (focus)
        context.editor.focus()
      return
    }
    if (forceReload && context.dirty && !await context.bridge.confirmDiscard())
      return
    const existing = context.tabs.find(tab => context.projectRelativePath(tab.document.path) === context.projectRelativePath(path))
    const next = !forceReload && existing ? existing.document : await context.bridge.readDocument(path)
    if (!current())
      return
    // A preview tab shows one file at a time. Any edit pins it first.
    const replaced = !existing && preview ? context.tabs.find(tab => tab.preview && !tab.dirty) : undefined
    if (!existing) {
    // Keep a single editor and bound dormant buffers. Never evict unsaved work.
      while (context.tabs.length >= 24 || context.tabs.reduce((size, tab) => size + tab.model.getValueLength() * 2, 0) + next.text.length * 2 > 24 * 1024 * 1024) {
        const disposable = context.tabs.find(tab => !tab.dirty && tab !== context.activeTab && tab !== replaced)
        if (!disposable)
          throw new Error('打开的文档已达到内存上限，请保存并关闭部分 Tab。')
        context.tabs.splice(context.tabs.indexOf(disposable), 1)
        disposable.model.dispose()
      }
    }
    if (context.activeTab)
      context.activeTab.view = context.editor.saveViewState()
    ++context.analysisGeneration
    clearTimeout(context.analysisTimer)
    context.clearDiskChange()
    context.documentDiagnostics = []
    context.analyzedPath = undefined
    context.dialogueColors.clear()
    context.changingDocument = true
    try {
      const tab = existing || { document: next, model: monaco.editor.createModel(next.text, documentLanguage(next.path), monaco.Uri.file(next.path).with({ fragment: crypto.randomUUID() })), view: null, dirty: false, unavailable: false, preview: Boolean(preview) }
      if (!existing)
        context.tabs.splice(replaced ? context.tabs.indexOf(replaced) : context.tabs.length, replaced ? 1 : 0, tab)
      if (preview === false)
        tab.preview = false
      if (forceReload) {
        tab.document = next
        tab.model.setValue(next.text)
        tab.dirty = false
        tab.unavailable = false
      }
      context.activeTab = tab
      context.documentModel = tab.document
      context.editor.setModel(tab.model)
      replaced?.model.dispose()
      context.settings.apply()
      context.diskUnavailable = tab.unavailable
      setDirty(tab.dirty)
      context.element('editor-empty').hidden = true
      context.element<HTMLButtonElement>('format').disabled = !canFormat(next.path)
      if (tab.view)
        context.editor.restoreViewState(tab.view)
      if (line || !tab.view) {
        context.editor.setPosition({ lineNumber: Math.max(1, line || 1), column: Math.max(1, column || 1) })
        context.editor.revealLineInCenter(Math.max(1, line || 1))
      }
      if (focus)
        context.editor.focus()
      renderDocumentStatus()
    }
    finally {
      context.changingDocument = false
    }
    context.scheduleAnalysis()
  }

  async function saveDocument(comparedDisk?: EditorDocument): Promise<void> {
    if (context.activeGitTab || !context.documentModel || !context.dirty || context.saving || context.workspaceBusy)
      return
    if (context.diskUnavailable)
      throw new Error('磁盘文件不可读取；当前内容仍保留，请先恢复文件。')
    const path = context.documentModel.path
    const model = context.editor.getModel()
    context.saving = true
    try {
      if (comparedDisk && comparedDisk.path !== path)
        throw new Error('比较版本已失效，请重新比较。')
      if (context.settings.value.formatOnSave && !comparedDisk)
        await context.editor.getAction('editor.action.formatDocument')?.run()
      const saved = await context.bridge.saveDocument({ ...context.documentModel, revision: comparedDisk?.revision ?? context.documentModel.revision, text: context.editor.getValue() })
      if (context.documentModel?.path !== path || context.editor.getModel() !== model)
        return
      context.documentModel = saved
      context.clearDiskChange()
      setDirty(context.editor.getValue() !== saved.text)
      context.status('已保存')
    }
    finally {
      context.saving = false
      context.flushProjectChange()
    }
  }

  function setDirty(next: boolean): void {
    context.dirty = next
    if (context.activeTab) {
      context.activeTab.dirty = next
      context.activeTab.preview &&= !next
      context.activeTab.document = context.documentModel!
      context.activeTab.unavailable = context.diskUnavailable
    }
    context.reportDirty()
    context.renderTabs()
    context.element<HTMLButtonElement>('save').disabled = !context.documentModel || !next || context.diskUnavailable
    context.element<HTMLButtonElement>('preview-seek').disabled = !context.documentModel?.path.endsWith('.qs') || context.previewCommandBusy
  }

  function pinTab(tab = context.activeTab): void {
    if (!tab?.preview)
      return
    tab.preview = false
    context.renderTabs()
  }
  return { openDocument, saveDocument, setDirty, pinTab, renderDocumentStatus }
}
