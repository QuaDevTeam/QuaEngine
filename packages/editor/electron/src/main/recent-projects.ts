import type { EditorRecentProject } from '@quajs/editor-core'
import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { isAbsolute } from 'node:path'

const LIMIT = 12

/** Profile-local history. The renderer can only reopen roots recorded here. */
export class RecentProjects {
  private pending: Promise<unknown> = Promise.resolve()

  constructor(private readonly file: string) {}

  /** Projects on a disconnected volume stay recorded but are not offered. */
  async list(): Promise<EditorRecentProject[]> {
    await this.pending
    const present = await Promise.all((await this.read()).map(async entry =>
      (await stat(entry.root).catch(() => undefined))?.isDirectory() ? entry : undefined))
    return present.filter(entry => entry !== undefined)
  }

  add({ root, name }: EditorRecentProject): Promise<void> {
    const write = this.pending.then(async () => {
      const entries = [{ root, name }, ...(await this.read()).filter(entry => entry.root !== root)].slice(0, LIMIT)
      const temporary = `${this.file}.${randomUUID()}`
      try {
        await writeFile(temporary, JSON.stringify(entries))
        await rename(temporary, this.file)
      }
      finally {
        await rm(temporary, { force: true })
      }
    })
    // History is a convenience; a read-only profile must not block opening a project.
    this.pending = write.catch(() => {})
    return write
  }

  private async read(): Promise<EditorRecentProject[]> {
    try {
      const value: unknown = JSON.parse(await readFile(this.file, 'utf8'))
      if (!Array.isArray(value))
        return []
      return value.filter((entry): entry is EditorRecentProject =>
        Boolean(entry) && typeof entry.root === 'string' && isAbsolute(entry.root) && typeof entry.name === 'string')
        .slice(0, LIMIT)
        .map(({ root, name }) => ({ root, name: name.slice(0, 200) }))
    }
    catch {
      return []
    }
  }
}
