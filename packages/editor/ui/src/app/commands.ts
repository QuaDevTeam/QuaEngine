import type { AppContext } from './bootstrap'
import { preferences } from '../features/settings/store'
import { otherSourceCommands, sourceCommands } from '../features/source/commands'
import { editorTheme } from '../features/theme/controller'
import { isMac } from '../workbench/keys'

/** Every workbench action. Shortcuts, host menus, the palette and Settings read this list. */
export function registerCommands(context: Pick<AppContext, 'activeGitTab' | 'bridge' | 'closeActiveTab' | 'closeTabs' | 'closedTabs' | 'commands' | 'controlPreview' | 'documentModel' | 'editor' | 'element' | 'history' | 'navigate' | 'openProject' | 'previewState' | 'productionBuild' | 'project' | 'recentProjects' | 'reopenTab' | 'run' | 'saveAll' | 'saveDocument' | 'seekPreview' | 'settings' | 'setup' | 'showError' | 'status' | 'switchTab' | 'tabs' | 'visualEditor' | 'workbench'>): void {
  const { commands, workbench, bridge } = context
  const hasProject = () => Boolean(context.project)
  const hasDocument = () => Boolean(context.documentModel) && !context.activeGitTab
  const hasTabs = () => context.tabs.length > 0
  const game = () => hasProject() && !context.project!.pluginProject
  const running = () => context.previewState.phase === 'running'
  const edit = (action: 'undo' | 'redo') => {
    if (context.editor.hasTextFocus() || context.element('editor').contains(document.activeElement) || context.visualEditor.hasFocus())
      return context.editor.getModel()?.[action]()
    document.execCommand(action)
  }

  commands.register(
    { id: 'palette', category: '视图', title: '显示所有命令', keys: ['Mod+Shift+P', 'F1'], hidden: true, run: () => workbench.quickAccess('>') },
    { id: 'quick-open', category: '转到', title: '转到文件…', keys: ['Mod+P'], enabled: hasProject, run: () => workbench.quickAccess() },
    { id: 'go-to-line', category: '转到', title: '转到行…', keys: ['Ctrl+G'], external: true, enabled: hasDocument, run: () => workbench.quickAccess(':') },
    { id: 'back', category: '转到', title: '后退', keys: [isMac ? 'Ctrl+-' : 'Alt+Left'], enabled: () => context.history.canGoBack, run: () => context.navigate(-1) },
    { id: 'forward', category: '转到', title: '前进', keys: [isMac ? 'Ctrl+Shift+-' : 'Alt+Right'], enabled: () => context.history.canGoForward, run: () => context.navigate(1) },
    { id: 'next-tab', category: '转到', title: '下一个编辑器', keys: ['Ctrl+Tab', 'Mod+PageDown'], enabled: hasProject, run: () => context.switchTab(1) },
    { id: 'previous-tab', category: '转到', title: '上一个编辑器', keys: ['Ctrl+Shift+Tab', 'Mod+PageUp'], enabled: hasProject, run: () => context.switchTab(-1) },

    { id: 'new-project', category: '文件', title: '新建项目…', keys: ['Mod+Shift+N'], external: true, run: () => context.setup.show() },
    { id: 'open-project', category: '文件', title: '打开项目…', keys: ['Mod+O'], external: true, run: () => context.openProject() },
    { id: 'new-file', category: '文件', title: '新建文件…', enabled: hasProject, run: () => workbench.newFile() },
    { id: 'save', category: '文件', title: '保存', keys: ['Mod+S'], run: () => context.saveDocument() },
    { id: 'save-all', category: '文件', title: '全部保存', keys: ['Mod+Shift+S'], run: () => context.saveAll() },
    { id: 'close-tab', category: '文件', title: '关闭编辑器', keys: ['Mod+W'], run: () => context.closeActiveTab() },
    { id: 'reopen-tab', category: '文件', title: '重新打开已关闭的编辑器', keys: ['Mod+Shift+T'], enabled: () => context.closedTabs() > 0, run: () => context.reopenTab() },
    { id: 'close-saved', category: '文件', title: '关闭已保存的编辑器', enabled: hasTabs, run: () => context.closeTabs(tab => !tab.dirty) },
    { id: 'close-all', category: '文件', title: '关闭所有编辑器', enabled: hasTabs, run: () => context.closeTabs(() => true) },
    { id: 'refresh-project', category: '文件', title: '刷新项目', keys: ['Mod+Shift+R'], external: true, enabled: hasProject, run: () => bridge.refreshProject().then(() => context.status('项目已刷新')) },
    { id: 'build-project', category: '文件', title: '生产打包…', keys: ['Mod+Shift+B'], external: true, enabled: hasProject, run: () => context.productionBuild.show() },

    { id: 'undo', category: '编辑', title: '撤销', keys: ['Mod+Z'], when: () => context.editor.hasTextFocus(), run: () => edit('undo') },
    { id: 'redo', category: '编辑', title: '重做', keys: ['Mod+Shift+Z'], when: () => context.editor.hasTextFocus(), run: () => edit('redo') },
    { id: 'format', category: '编辑', title: '格式化文档', keys: ['Shift+Alt+F'], enabled: hasDocument, run: () => context.editor.getAction('editor.action.formatDocument')?.run() },
    ...sourceCommands(context.editor),

    { id: 'toggle-sidebar', category: '视图', title: '显示或隐藏侧边栏', keys: ['Mod+B'], run: () => workbench.toggleSidebar() },
    { id: 'toggle-panel', category: '视图', title: '显示或隐藏底部面板', keys: ['Mod+J'], run: () => workbench.togglePanel() },
    { id: 'toggle-preview', category: '视图', title: '显示或隐藏预览', keys: ['Mod+Alt+B'], enabled: () => !context.project?.pluginProject, run: () => workbench.togglePreview() },
    { id: 'explorer', category: '视图', title: '资源管理器', keys: ['Mod+Shift+E'], run: () => workbench.focusExplorer() },
    { id: 'search', category: '视图', title: '在项目中搜索', keys: ['Mod+Shift+F'], run: () => workbench.focusSearch() },
    { id: 'git', category: '视图', title: '源代码管理', keys: ['Mod+Shift+G'], run: () => workbench.showSidebar('git') },
    { id: 'story', category: '视图', title: '故事大纲', run: () => workbench.showSidebar('story') },
    { id: 'extensions', category: '视图', title: '插件市场', keys: ['Mod+Shift+X'], run: () => workbench.showPanel('extensions') },
    { id: 'problems', category: '视图', title: '问题', keys: ['Mod+Shift+M'], run: () => workbench.showPanel('problems') },
    { id: 'console', category: '视图', title: '调试控制台', keys: ['Mod+Shift+Y'], run: () => workbench.showPanel('console') },
    { id: 'terminal', category: '视图', title: '显示或隐藏终端', keys: ['Ctrl+`'], terminal: true, run: () => workbench.openTerminal() },
    { id: 'new-terminal', category: '视图', title: '新建终端', keys: ['Ctrl+Shift+`'], terminal: true, run: () => workbench.openTerminal(true) },
    { id: 'filter-files', category: '视图', title: '筛选资源管理器', keys: ['Mod+F', 'Ctrl+F'], enabled: hasProject, when: () => workbench.explorerFocused, run: () => workbench.filterFiles() },
    { id: 'views', category: '视图', title: '打开视图…', run: () => workbench.dock.showViews() },
    { id: 'reset-layout', category: '视图', title: '重置工作区布局', run: () => workbench.dock.reset() },

    { id: 'run', category: '预览', title: '运行或重启预览', keys: ['F5'], enabled: game, run: () => context.run() },
    { id: 'stop', category: '预览', title: '停止预览', keys: ['Shift+F5'], enabled: () => context.previewState.phase !== 'idle', run: () => bridge.stopPreview() },
    { id: 'step', category: '预览', title: '单步预览', keys: ['F10'], enabled: running, run: () => context.controlPreview({ action: 'step' }) },
    { id: 'seek', category: '预览', title: '预览到光标所在步骤', keys: ['Mod+Alt+Enter'], enabled: () => game() && Boolean(context.documentModel?.path.endsWith('.qs')), run: () => context.seekPreview() },
    { id: 'reload-preview', category: '预览', title: '刷新预览', enabled: running, run: () => context.saveAll().then(() => bridge.reloadPreview()) },

    { id: 'settings', category: '首选项', title: '打开设置', keys: ['Mod+,'], run: () => context.settings.show() },
    { id: 'shortcuts', category: '首选项', title: '查看快捷键', run: () => context.settings.show('shortcuts') },
    { id: 'toggle-theme', category: '首选项', title: '切换浅色或深色主题', run: () => preferences.update('colorMode', editorTheme.mode === 'dark' ? 'light' : 'dark') },
    { id: 'git-init', category: '源代码管理', title: '初始化 Git 仓库', enabled: () => workbench.canInitializeGit, run: () => workbench.initializeGit() },
    { id: 'check-updates', category: '帮助', title: '检查编辑器更新', run: async () => {
      const result = await bridge.checkEditorUpdate()
      if (result.app.phase === 'idle')
        context.status('编辑器已是最新版本')
      if (result.error)
        context.showError(result.error)
    } },
  )

  const listed = new Set(['source', 'extensions', 'problems', 'console', 'terminal', 'preview'])
  commands.provide(() => workbench.dock.entries()
    .filter(view => view.available && !listed.has(view.id))
    .map(view => ({ id: `view:${view.id}`, category: '视图', title: view.title, run: () => workbench.showPanel(view.id) })))
  commands.provide(() => context.recentProjects
    .filter(project => project.root !== context.project?.root)
    .map(project => ({ id: `recent:${project.root}`, category: '打开最近的项目', title: project.name, run: () => context.openProject(undefined, project.root) })))
  commands.provide(() => otherSourceCommands(context.editor))
}
