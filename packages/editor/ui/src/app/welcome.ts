import type { EditorRecentProject } from '@quajs/editor-core'
import { element, html, render } from '@quajs/editor-controls'
import { keyLabel } from '../workbench/keys'

/** Recent projects before a project opens; the keys worth learning afterwards. */
export function createWelcomeExtras(open: (root: string) => void) {
  const recent = element<HTMLElement>(html`<section class="welcome-recent" aria-label="最近的项目" hidden></section>`)
  const hints = element<HTMLElement>(html`<dl class="welcome-hints" hidden>${[
    ['显示所有命令', 'Mod+Shift+P'],
    ['在项目中搜索', 'Mod+Shift+F'],
    ['显示或隐藏终端', 'Ctrl+`'],
    ['运行预览', 'F5'],
  ].map(([title, keys]) => html`<div><dt>${title}</dt><dd><kbd>${keyLabel(keys)}</kbd></dd></div>`)}</dl>`)
  function setRecent(projects: readonly EditorRecentProject[]): void {
    recent.hidden = !projects.length
    render(html`<h4>最近的项目</h4>${projects.slice(0, 5).map(project => html`
      <button type="button" class="welcome-recent-project" title=${project.root} @click=${() => open(project.root)}>
        <span>${project.name}</span><small>${project.root}</small>
      </button>`)}`, recent)
  }
  return { recent, hints, setRecent }
}
