import { html, render } from 'lit'
import { defineElement, element } from '../../shared/components/element'
import { iconButton, setIconButton } from '../../shared/icons'
import { keyLabel } from '../keys'

export class DockGroupElement extends HTMLElement {
  readonly tabs = element<HTMLDivElement>(html`<div></div>`)
  readonly actions = element<HTMLDivElement>(html`<div></div>`)
  readonly body = element<HTMLDivElement>(html`<div></div>`)
  private readonly maximize = iconButton('maximize', '最大化分组')
  private readonly hide = iconButton('chevronDown', `隐藏面板（${keyLabel('Mod+J')}）`)
  private initialized = false

  private readonly resize = new ResizeObserver(() => this.revealSelected())

  connectedCallback(): void {
    this.resize.observe(this.tabs)
  }

  disconnectedCallback(): void {
    this.resize.disconnect()
  }

  revealSelected(): void {
    const options = { block: 'nearest', inline: 'nearest', container: 'nearest' } as const
    this.tabs.querySelector('.dock-tab.active')?.scrollIntoView(options)
  }

  setControls(maximized: boolean, hideable: boolean): void {
    setIconButton(this.maximize, maximized ? 'restore' : 'maximize', maximized ? '还原分组' : '最大化分组')
    this.hide.hidden = !hideable
  }

  initialize(id: string): void {
    this.dataset.dockGroup = id
    if (this.initialized)
      return
    this.initialized = true
    this.className = 'dock-group'
    this.tabs.className = 'dock-tabs'
    this.tabs.setAttribute('role', 'tablist')
    this.tabs.setAttribute('aria-label', '视图分组')
    this.tabs.addEventListener('wheel', (event) => {
      if (Math.abs(event.deltaY) > Math.abs(event.deltaX) && this.tabs.scrollWidth > this.tabs.clientWidth) {
        this.tabs.scrollLeft += event.deltaY
        event.preventDefault()
      }
    }, { passive: false })
    this.tabs.onkeydown = (event) => {
      const buttons = [...this.tabs.querySelectorAll<HTMLButtonElement>('[role=tab]')]
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
      if (index < 0 || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key))
        return
      event.preventDefault()
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length
      buttons[next].click()
      buttons[next].focus()
    }
    this.actions.className = 'dock-actions'
    this.maximize.onclick = () => this.dispatchEvent(new CustomEvent('dock-maximize', { bubbles: true, detail: this.dataset.dockGroup }))
    this.hide.onclick = () => this.dispatchEvent(new CustomEvent('dock-hide', { bubbles: true, detail: this.dataset.dockGroup }))
    render(html`${this.maximize}${this.hide}`, this.actions)
    this.body.className = 'dock-content'
    render(html`<div class="dock-header">${this.tabs}${this.actions}</div>${this.body}`, this)
  }
}
defineElement('qua-dock-group', DockGroupElement)
