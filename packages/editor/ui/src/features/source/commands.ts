import type { EditorCommand } from '../../workbench/commands'
import type { monaco } from './monaco'

/** Monaco owns these keys. Titles are ours because the standalone build ships English only. */
const actions: readonly (readonly [string, string, string?])[] = [
  ['actions.find', '查找', 'Mod+F'],
  ['editor.action.startFindReplaceAction', '替换', 'Mod+Alt+F'],
  ['editor.action.revealDefinition', '转到定义', 'F12'],
  ['editor.action.peekDefinition', '查看定义', 'Alt+F12'],
  ['editor.action.goToReferences', '查找所有引用', 'Shift+F12'],
  ['editor.action.triggerSuggest', '触发建议', 'Ctrl+Space'],
  ['editor.action.triggerParameterHints', '触发参数提示', 'Mod+Shift+Space'],
  ['editor.action.commentLine', '切换行注释', 'Mod+/'],
  ['editor.action.blockComment', '切换块注释', 'Shift+Alt+A'],
  ['editor.action.moveLinesUpAction', '向上移动行', 'Alt+Up'],
  ['editor.action.moveLinesDownAction', '向下移动行', 'Alt+Down'],
  ['editor.action.copyLinesUpAction', '向上复制行', 'Shift+Alt+Up'],
  ['editor.action.copyLinesDownAction', '向下复制行', 'Shift+Alt+Down'],
  ['editor.action.deleteLines', '删除行', 'Mod+Shift+K'],
  ['editor.action.indentLines', '增加缩进', 'Mod+]'],
  ['editor.action.outdentLines', '减少缩进', 'Mod+['],
  ['editor.action.addSelectionToNextFindMatch', '选中下一个相同内容', 'Mod+D'],
  ['editor.action.selectHighlights', '选中所有相同内容', 'Mod+Shift+L'],
  ['editor.action.insertCursorAbove', '在上方添加光标', 'Mod+Alt+Up'],
  ['editor.action.insertCursorBelow', '在下方添加光标', 'Mod+Alt+Down'],
  ['editor.fold', '折叠'],
  ['editor.unfold', '展开'],
  ['editor.foldAll', '全部折叠'],
  ['editor.unfoldAll', '全部展开'],
  ['editor.action.joinLines', '合并行'],
  ['editor.action.formatSelection', '格式化选中内容'],
  ['editor.action.sortLinesAscending', '按升序排列行'],
  ['editor.action.sortLinesDescending', '按降序排列行'],
  ['editor.action.removeDuplicateLines', '删除重复行'],
  ['editor.action.transformToUppercase', '转换为大写'],
  ['editor.action.transformToLowercase', '转换为小写'],
]
const known = new Set(['editor.action.formatDocument', 'editor.action.gotoLine', ...actions.map(([id]) => id)])

export function sourceCommands(editor: monaco.editor.IStandaloneCodeEditor): EditorCommand[] {
  const available = (id: string) => Boolean(editor.getModel() && editor.getAction(id)?.isSupported())
  const run = (id: string) => {
    editor.focus()
    return editor.getAction(id)?.run()
  }
  return actions.map(([id, title, key]) => ({
    id,
    title,
    category: '代码',
    keys: key ? [key] : undefined,
    external: true,
    enabled: () => available(id),
    run: () => run(id),
  }))
}

/** Everything else the current document supports stays reachable by its Monaco name. */
export function otherSourceCommands(editor: monaco.editor.IStandaloneCodeEditor): EditorCommand[] {
  if (!editor.getModel())
    return []
  return editor.getSupportedActions()
    .filter(action => action.label && !known.has(action.id) && !action.id.startsWith('qua.'))
    .map(action => ({
      id: action.id,
      title: action.label,
      category: '代码',
      run: () => {
        editor.focus()
        return action.run()
      },
    }))
}
