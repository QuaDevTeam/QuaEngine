import type { EditorFileEntry, EditorProject } from '@quajs/editor-core'
import { element as createElement, html as template } from '@quajs/editor-controls'
import { html, nothing, render } from 'lit'
import { unsafeHTML } from 'lit/directives/unsafe-html.js'
import { icon } from '../../shared/icons'
import { VirtualList } from '../../shared/virtual-list'
import { fuzzyScore } from '../explorer/model'

/** Search the shared index, never the filesystem or a second Monaco instance. */
export class QuickOpen {
  readonly dialog = createElement<HTMLDialogElement>(template`<dialog></dialog>`)
  private readonly input: HTMLInputElement
  private readonly clearButton: HTMLButtonElement
  private readonly list: VirtualList<EditorFileEntry>
  private project?: EditorProject
  private rows: EditorFileEntry[] = []
  private recent: string[] = []
  private selected = 0
  private timer?: ReturnType<typeof setTimeout>
  private previous?: HTMLElement

  constructor(private readonly open: (entry: EditorFileEntry, line?: number, column?: number) => void, private readonly visibilityChanged: () => void) {
    this.dialog.id = 'quick-open'
    this.dialog.setAttribute('aria-label', '快速打开文件')
    render(html`
      <div class="quick-open-search">
        ${unsafeHTML(icon('search'))}
        <input id="quick-open-input" role="combobox" aria-label="快速打开文件" aria-autocomplete="list" aria-expanded="true" aria-controls="quick-open-results" placeholder="输入文件名或路径，可附加 :行:列" autocomplete="off" spellcheck="false">
        <button id="quick-open-clear" type="button" class="icon-button" aria-label="清空搜索" title="清空搜索" hidden>${unsafeHTML(icon('close'))}</button>
      </div>
      <div id="quick-open-results" role="listbox" aria-label="匹配的文件"></div>
      <p id="quick-open-empty" hidden>没有匹配的文件</p>
      <div class="quick-open-help"><kbd>↑</kbd><kbd>↓</kbd> 选择 <kbd>Enter</kbd> 打开 <kbd>Esc</kbd> 返回</div>
    `, this.dialog)
    document.body.append(this.dialog)
    this.input = this.dialog.querySelector('input')!
    this.clearButton = this.dialog.querySelector('#quick-open-clear')!
    const host = this.dialog.querySelector<HTMLElement>('#quick-open-results')!
    this.list = new VirtualList(host, 42, (entry, index) => {
      const slash = entry.path.lastIndexOf('/')
      const name = slash >= 0 ? entry.path.slice(slash + 1) : entry.path
      const dir = slash >= 0 ? entry.path.slice(0, slash) : ''
      const iconName = entry.kind === 'document' && /\.(?:qs|[cm]?[jt]sx?)$/i.test(entry.path) ? 'code' : entry.kind || 'other'
      return createElement(html`
        <button type="button" id=${`quick-result-${index}`} class=${`quick-result${index === this.selected ? ' selected' : ''}`} data-path=${entry.path}
          role="option" aria-selected=${String(index === this.selected)} tabindex="-1" title=${entry.path}
          @mousedown=${(event: MouseEvent) => event.preventDefault()} @click=${() => this.accept(index)}>
          <span class=${`quick-result-icon kind-${entry.kind}`}>${unsafeHTML(icon(iconName))}</span>
          <span class="quick-result-text">
            <span class="quick-result-name">${name}</span>
            ${dir ? html`<small>${dir}</small>` : nothing}
          </span>
        </button>`)
    })
    this.clearButton.onclick = () => {
      this.input.value = ''
      clearTimeout(this.timer)
      this.search()
      this.input.focus()
    }
    this.input.oninput = () => {
      this.clearButton.hidden = !this.input.value
      clearTimeout(this.timer)
      this.timer = setTimeout(() => this.search(), 60)
    }
    this.input.onkeydown = (event) => {
      if (event.isComposing || event.keyCode === 229)
        return
      if (this.timer && ['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) {
        clearTimeout(this.timer)
        this.search()
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        this.selected = Math.max(0, Math.min(this.rows.length - 1, this.selected + (event.key === 'ArrowDown' ? 1 : -1)))
        this.list.revealSelection(this.selected)
        this.focus()
      }
      else if (event.key === 'Enter') {
        event.preventDefault()
        this.accept(this.selected)
      }
    }
    let pressedOutside = false
    const outsideDialog = (event: PointerEvent) => {
      const rect = this.dialog.getBoundingClientRect()
      return event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom
    }
    this.dialog.addEventListener('pointerdown', (event) => {
      pressedOutside = event.target === this.dialog && outsideDialog(event)
    })
    this.dialog.addEventListener('pointerup', (event) => {
      if (pressedOutside && event.target === this.dialog && outsideDialog(event))
        this.dialog.close()
      pressedOutside = false
    })
    this.dialog.addEventListener('close', () => {
      clearTimeout(this.timer)
      this.visibilityChanged()
      this.previous?.focus()
    })
  }

  update(project: EditorProject): void {
    if (this.project?.root !== project.root) {
      this.recent = []
      if (this.dialog.open)
        this.dialog.close()
    }
    this.project = project
    if (this.dialog.open) {
      const path = this.timer ? undefined : this.rows[this.selected]?.path
      clearTimeout(this.timer)
      this.search(path)
    }
  }

  remember(path: string): void {
    this.recent = [path, ...this.recent.filter(item => item !== path)].slice(0, 50)
  }

  show(): void {
    if (!this.project)
      return
    if (!this.dialog.open) {
      this.previous = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
      this.input.value = ''
      this.clearButton.hidden = true
      this.dialog.showModal()
      this.visibilityChanged()
      this.search()
    }
    this.input.focus()
  }

  private search(retainPath?: string): void {
    this.timer = undefined
    this.clearButton.hidden = !this.input.value
    const query = this.input.value.replace(/:\d+(?::\d+)?$/u, '').trim()
    const entries = this.project?.entries || []
    this.rows = query
      ? entries.map(entry => ({ entry, score: fuzzyScore(entry.path, query) })).filter(item => item.score >= 0).sort((a, b) => b.score - a.score || a.entry.path.localeCompare(b.entry.path)).slice(0, 100).map(item => item.entry)
      : [...this.recent.map(path => entries.find(entry => entry.path === path)).filter((entry): entry is EditorFileEntry => Boolean(entry)), ...entries.filter(entry => !this.recent.includes(entry.path))].slice(0, 100)
    const retained = retainPath ? this.rows.findIndex(entry => entry.path === retainPath) : -1
    this.selected = Math.max(0, retained)
    this.list.host.style.height = this.rows.length ? `${Math.min(10, this.rows.length) * 42}px` : '0px'
    this.list.set(this.rows, retained < 0, this.rows.length ? this.selected : -1)
    if (retained >= 0)
      this.list.revealSelection(retained)
    this.dialog.querySelector<HTMLElement>('#quick-open-empty')!.hidden = this.rows.length > 0
    this.focus()
  }

  private focus(): void {
    if (this.rows.length)
      this.input.setAttribute('aria-activedescendant', `quick-result-${this.selected}`)
    else this.input.removeAttribute('aria-activedescendant')
  }

  private accept(index: number): void {
    const entry = this.rows[index]
    if (!entry)
      return
    const location = /:(\d+)(?::(\d+))?$/u.exec(this.input.value)
    this.previous = undefined
    this.dialog.close()
    this.remember(entry.path)
    this.open(entry, location ? Math.max(1, Number(location[1])) : undefined, location?.[2] ? Math.max(1, Number(location[2])) : undefined)
  }
}
