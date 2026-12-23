import type { EditorFileEntry, EditorProject } from '@quajs/editor-core'
import type { TemplateResult } from 'lit'
import type { EditorCommand } from '../../workbench/commands'
import { element as createElement, html as template } from '@quajs/editor-controls'
import { html, nothing, render } from 'lit'
import { unsafeHTML } from 'lit/directives/unsafe-html.js'
import { fileIcon } from '../../shared/file-icon'
import { icon } from '../../shared/icons'
import { VirtualList } from '../../shared/virtual-list'
import { keyLabel } from '../../workbench/keys'
import { fuzzyScore } from '../explorer/model'
import { matchRanges, textScore } from './match'

const ROW_HEIGHT = 26
const VISIBLE_ROWS = 14

interface QuickItem {
  id: string
  label: string
  description?: string
  title: string
  path?: string
  icon?: TemplateResult
  keys?: string
  group?: string
  accept: () => void
}

interface QuickOpenSource {
  open: (entry: EditorFileEntry, line?: number, column?: number) => void
  commands: () => { command: EditorCommand, recent: boolean }[]
  choose: (command: EditorCommand) => void
  /** Active document length, or undefined when no document can receive a line jump. */
  lines: () => number | undefined
  goToLine: (line: number, column: number) => void
}

/** Files, commands (`>`) and lines (`:`) share one input. Uses the project index only. */
export class QuickOpen {
  readonly dialog = createElement<HTMLDialogElement>(template`<dialog></dialog>`)
  private readonly input: HTMLInputElement
  private readonly clearButton: HTMLButtonElement
  private readonly empty: HTMLElement
  private readonly list: VirtualList<QuickItem>
  private project?: EditorProject
  private rows: QuickItem[] = []
  private recent: string[] = []
  private selected = 0
  private timer?: ReturnType<typeof setTimeout>
  private previous?: HTMLElement

  constructor(private readonly source: QuickOpenSource, private readonly visibilityChanged: () => void) {
    this.dialog.id = 'quick-open'
    this.dialog.setAttribute('aria-label', '快速打开')
    render(html`
      <div class="quick-open-search">
        <input id="quick-open-input" role="combobox" aria-label="快速打开" aria-autocomplete="list" aria-expanded="true" aria-controls="quick-open-results" placeholder="搜索文件名或路径，输入 > 执行命令，输入 : 转到行" autocomplete="off" spellcheck="false">
        <button id="quick-open-clear" type="button" class="icon-button" aria-label="清空搜索" title="清空搜索" hidden>${unsafeHTML(icon('close'))}</button>
      </div>
      <div id="quick-open-results" role="listbox" aria-label="匹配结果"></div>
      <p id="quick-open-empty" role="status" hidden></p>
    `, this.dialog)
    document.body.append(this.dialog)
    this.input = this.dialog.querySelector('input')!
    this.clearButton = this.dialog.querySelector('#quick-open-clear')!
    this.empty = this.dialog.querySelector('#quick-open-empty')!
    this.list = new VirtualList(this.dialog.querySelector<HTMLElement>('#quick-open-results')!, ROW_HEIGHT, (item, index) => this.renderRow(item, index))
    this.clearButton.onclick = () => {
      // Clearing a command query stays in command mode.
      this.input.value = this.input.value.startsWith('>') && this.input.value.length > 1 ? '>' : ''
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
      const moves: Record<string, number> = { ArrowDown: 1, ArrowUp: -1, PageDown: VISIBLE_ROWS - 1, PageUp: 1 - VISIBLE_ROWS }
      if (this.timer && (event.key in moves || event.key === 'Enter')) {
        clearTimeout(this.timer)
        this.search()
      }
      if (event.key in moves) {
        event.preventDefault()
        this.selected = Math.max(0, Math.min(this.rows.length - 1, this.selected + moves[event.key]))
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
      // A command can reopen this dialog in another mode before the event arrives.
      if (this.dialog.open)
        return
      clearTimeout(this.timer)
      this.timer = undefined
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
      const id = this.timer ? undefined : this.rows[this.selected]?.id
      clearTimeout(this.timer)
      this.search(id)
    }
  }

  remember(path: string): void {
    this.recent = [path, ...this.recent.filter(item => item !== path)].slice(0, 50)
  }

  /** Commands work without a project; file and line queries need one. */
  show(prefix: '' | '>' | ':' = ''): void {
    if (!this.dialog.open) {
      this.previous = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
      this.input.value = prefix || (this.project ? '' : '>')
      this.dialog.showModal()
      this.visibilityChanged()
      this.search()
    }
    this.input.focus()
  }

  private search(retain?: string): void {
    this.timer = undefined
    const value = this.input.value
    this.clearButton.hidden = !value
    this.rows = value.startsWith('>')
      ? this.commandItems(value.slice(1).trim())
      : value.startsWith(':') ? this.lineItems(value.slice(1)) : this.fileItems(value)
    const retained = retain ? this.rows.findIndex(item => item.id === retain) : -1
    this.selected = Math.max(0, retained)
    this.list.host.style.height = `${Math.min(VISIBLE_ROWS, this.rows.length) * ROW_HEIGHT}px`
    this.list.set(this.rows, retained < 0, this.rows.length ? this.selected : -1)
    if (retained >= 0)
      this.list.revealSelection(retained)
    this.empty.hidden = this.rows.length > 0
    if (!this.rows.length)
      this.empty.textContent = this.emptyMessage(value)
    this.focus()
  }

  private emptyMessage(value: string): string {
    if (value.startsWith('>'))
      return '没有匹配的命令'
    if (!value.startsWith(':'))
      return this.project ? '没有匹配的文件' : '尚未打开项目'
    const lines = this.source.lines()
    return lines === undefined ? '先打开一个文件，再转到指定行' : `输入 1 到 ${lines} 之间的行号，可附加 :列`
  }

  private fileItems(value: string): QuickItem[] {
    const query = value.replace(/:\d*(?::\d*)?$/u, '').trim()
    const location = /:(\d+)(?::(\d+))?$/u.exec(value)
    const entries = this.project?.entries || []
    const byPath = new Map(entries.map(entry => [entry.path, entry]))
    const recent = this.recent.map(path => byPath.get(path)).filter(entry => entry !== undefined)
    const seen = new Set(recent)
    const matches = query
      ? entries.map(entry => ({ entry, score: fuzzyScore(entry.path, query) })).filter(item => item.score >= 0).sort((a, b) => b.score - a.score || a.entry.path.localeCompare(b.entry.path)).map(item => item.entry)
      : [...recent, ...entries.filter(entry => !seen.has(entry))]
    return matches.slice(0, 100).map((entry, index) => {
      const slash = entry.path.lastIndexOf('/')
      return {
        id: entry.path,
        path: entry.path,
        title: entry.path,
        label: entry.path.slice(slash + 1),
        description: slash >= 0 ? entry.path.slice(0, slash) : undefined,
        icon: fileIcon(entry.path, entry.kind || 'other', 'quick-result-icon'),
        group: !query && index === 0 && recent.length ? '最近打开' : undefined,
        accept: () => {
          this.remember(entry.path)
          this.source.open(entry, location ? Math.max(1, Number(location[1])) : undefined, location?.[2] ? Math.max(1, Number(location[2])) : undefined)
        },
      }
    })
  }

  private commandItems(query: string): QuickItem[] {
    const matches = this.source.commands().map((item, index) => ({ ...item, index, score: query ? textScore(`${item.command.title} ${item.command.category} ${item.command.id}`, query) : 0 })).filter(item => item.score >= 0)
    if (query)
      matches.sort((a, b) => b.score - a.score || a.index - b.index)
    return matches.map(({ command, recent }, index) => ({
      id: command.id,
      title: command.title,
      label: command.title,
      description: command.category,
      keys: command.keys?.[0],
      group: !query && index === 0 && recent ? '最近使用' : !query && !recent && matches[index - 1]?.recent ? '其他命令' : undefined,
      accept: () => this.source.choose(command),
    }))
  }

  private lineItems(value: string): QuickItem[] {
    const lines = this.source.lines()
    const match = /^(\d+)(?::(\d+))?$/u.exec(value.trim())
    if (lines === undefined || !match)
      return []
    const line = Math.max(1, Math.min(lines, Number(match[1])))
    const column = Math.max(1, Number(match[2] ?? 1))
    const label = `转到第 ${line} 行${match[2] ? `，第 ${column} 列` : ''}`
    return [{ id: 'line', title: label, label, accept: () => this.source.goToLine(line, column) }]
  }

  private renderRow(item: QuickItem, index: number): HTMLElement {
    const query = this.input.value.replace(/^>/u, '').replace(/:\d*(?::\d*)?$/u, '').trim()
    return createElement(html`
      <button type="button" id=${`quick-result-${index}`} class=${`quick-result${index === this.selected ? ' selected' : ''}`} data-path=${item.path ?? nothing} data-command=${item.path ? nothing : item.id}
        role="option" aria-selected=${String(index === this.selected)} tabindex="-1" title=${item.title}
        @mousedown=${(event: MouseEvent) => event.preventDefault()} @click=${() => this.accept(index)}>
        ${item.icon ?? nothing}
        <span class="quick-result-name">${this.highlight(item.label, query)}</span>
        ${item.description ? html`<small>${item.description}</small>` : nothing}
        ${item.group ? html`<span class="quick-result-group">${item.group}</span>` : nothing}
        ${item.keys ? html`<kbd>${keyLabel(item.keys)}</kbd>` : nothing}
      </button>`)
  }

  private highlight(text: string, query: string): unknown {
    const ranges = matchRanges(text, query)
    if (!ranges.length)
      return text
    let cursor = 0
    const parts = ranges.map(([start, end]) => {
      const part = html`${text.slice(cursor, start)}<b>${text.slice(start, end)}</b>`
      cursor = end
      return part
    })
    return html`${parts}${text.slice(cursor)}`
  }

  private focus(): void {
    if (this.rows.length)
      this.input.setAttribute('aria-activedescendant', `quick-result-${this.selected}`)
    else this.input.removeAttribute('aria-activedescendant')
  }

  private accept(index: number): void {
    const item = this.rows[index]
    if (!item)
      return
    // Commands act on the control that had focus before the palette opened.
    this.dialog.close()
    this.previous = undefined
    item.accept()
  }
}
