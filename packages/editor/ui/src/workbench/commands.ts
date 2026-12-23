import { isMac, matchesKey } from './keys'

export interface EditorCommand {
  id: string
  title: string
  category: string
  /** Every chord triggers the command. The first one is shown in the interface. */
  keys?: readonly string[]
  /** The owning control (Monaco) handles the keys; they are listed for reference only. */
  external?: boolean
  /** Unavailable commands leave the palette and ignore their shortcuts. */
  enabled?: () => boolean
  /** Limits the shortcut to a context without hiding the command. */
  when?: () => boolean
  /** Handle the shortcut even while the terminal owns the keyboard. */
  terminal?: boolean
  /** Keep contextual helpers out of the palette. */
  hidden?: boolean
  run: () => unknown
}

const recentKey = 'qua.editor.recent-commands.v1'

/** One list drives shortcuts, the command palette and the shortcut reference. */
export class Commands {
  private readonly registered = new Map<string, EditorCommand>()
  private readonly providers: (() => EditorCommand[])[] = []
  private recent: string[] = []

  constructor(private readonly report: (error: unknown) => void) {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(recentKey) ?? '[]')
      if (Array.isArray(saved))
        this.recent = saved.filter(id => typeof id === 'string').slice(0, 8)
    }
    catch { /* Recent commands are a convenience only. */ }
  }

  register(...commands: EditorCommand[]): void {
    for (const command of commands) {
      if (this.registered.has(command.id))
        throw new Error(`Duplicate editor command: ${command.id}`)
      this.registered.set(command.id, command)
    }
  }

  /** Commands that depend on current state, such as open views or editor actions. */
  provide(provider: () => EditorCommand[]): void {
    this.providers.push(provider)
  }

  /** Commands listed in the shortcut reference. */
  shortcuts(): EditorCommand[] {
    return [...this.registered.values()].filter(command => command.keys?.length)
  }

  /** Runnable commands, with recently used ones first. */
  palette(): { command: EditorCommand, recent: boolean }[] {
    const all = [...this.registered.values(), ...this.providers.flatMap(provider => provider())]
      .filter(command => !command.hidden && command.enabled?.() !== false)
    const byId = new Map(all.map(command => [command.id, command]))
    const recent = this.recent.map(id => byId.get(id)).filter(command => command !== undefined)
    return [
      ...recent.map(command => ({ command, recent: true })),
      ...all.filter(command => !recent.includes(command)).map(command => ({ command, recent: false })),
    ]
  }

  /** Run from a menu, button or shortcut. */
  execute(id: string): void {
    const command = this.registered.get(id)
    if (!command)
      throw new Error(`Unknown editor command: ${id}`)
    if (command.enabled?.() !== false)
      this.run(command)
  }

  /** Run from the palette and remember the choice. */
  choose(command: EditorCommand): void {
    this.recent = [command.id, ...this.recent.filter(id => id !== command.id)].slice(0, 8)
    try {
      localStorage.setItem(recentKey, JSON.stringify(this.recent))
    }
    catch { /* Keep the current session's order. */ }
    this.run(command)
  }

  match(event: KeyboardEvent): EditorCommand | undefined {
    return [...this.registered.values()].find(command =>
      !command.external && command.keys?.some(key => matchesKey(key, event)) && command.when?.() !== false && command.enabled?.() !== false)
  }

  listen(terminalFocused: () => boolean): void {
    window.addEventListener('keydown', (event) => {
      if (event.defaultPrevented || event.isComposing)
        return
      const command = this.match(event)
      // The shell keeps its keys. Command combinations never reach it on macOS.
      if (!command || (terminalFocused() && !command.terminal && !(isMac && event.metaKey)))
        return
      if (document.querySelector('dialog[open]')) {
        // Chromium's own print and find actions must not appear over a dialog.
        if (event.key.toLowerCase() === 'p')
          event.preventDefault()
        return
      }
      event.preventDefault()
      event.stopImmediatePropagation()
      this.run(command)
    }, true)
  }

  private run(command: EditorCommand): void {
    try {
      Promise.resolve(command.run()).catch(this.report)
    }
    catch (error) {
      this.report(error)
    }
  }
}
