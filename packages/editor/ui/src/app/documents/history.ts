export interface SourceLocation { path: string, line: number, column: number }

const LIMIT = 50
/** Smaller moves are ordinary editing, not navigation. */
const DISTANCE = 10

/** Back/forward stack for source locations. Holds positions only, never models. */
export class NavigationHistory {
  private entries: SourceLocation[] = []
  private index = -1

  get canGoBack(): boolean {
    return this.index > 0
  }

  get canGoForward(): boolean {
    return this.index < this.entries.length - 1
  }

  visit(location: SourceLocation): void {
    const current = this.entries[this.index]
    if (current?.path === location.path && Math.abs(current.line - location.line) < DISTANCE) {
      this.entries[this.index] = location
      return
    }
    this.entries = [...this.entries.slice(0, this.index + 1), location].slice(-LIMIT)
    this.index = this.entries.length - 1
  }

  go(direction: -1 | 1): SourceLocation | undefined {
    const next = this.entries[this.index + direction]
    if (next)
      this.index += direction
    return next
  }

  rename(from: string, to: string): void {
    for (const entry of this.entries) {
      if (entry.path === from || entry.path.startsWith(`${from}/`))
        entry.path = to + entry.path.slice(from.length)
    }
  }

  /** Forget files that no longer exist, keeping the current position valid. */
  remove(path: string): void {
    const current = this.entries[this.index]
    this.entries = this.entries.filter(entry => entry.path !== path && !entry.path.startsWith(`${path}/`))
    const index = this.entries.indexOf(current)
    this.index = index >= 0 ? index : Math.min(this.index, this.entries.length - 1)
  }

  clear(): void {
    this.entries = []
    this.index = -1
  }
}
