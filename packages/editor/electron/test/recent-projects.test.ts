import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { RecentProjects } from '../src/main/recent-projects.js'

const roots: string[] = []
afterEach(() => Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))))

describe('recent projects', () => {
  it('keeps the newest first without duplicates and hides missing folders', async () => {
    const root = await mkdtemp(join(tmpdir(), 'qua-recent-'))
    roots.push(root)
    const [a, b] = [join(root, 'a'), join(root, 'b')]
    await Promise.all([mkdir(a), mkdir(b)])
    const file = join(root, 'recent.json')
    const recent = new RecentProjects(file)
    void recent.add({ root: a, name: 'A' })
    void recent.add({ root: b, name: 'B' })
    await recent.add({ root: a, name: 'A2' })
    expect(await recent.list()).toEqual([{ root: a, name: 'A2' }, { root: b, name: 'B' }])
    await rm(b, { recursive: true })
    expect(await new RecentProjects(file).list()).toEqual([{ root: a, name: 'A2' }])
    expect((await readdir(root)).filter(name => name.startsWith('recent'))).toEqual(['recent.json'])
  })

  it('ignores a corrupt history', async () => {
    const root = await mkdtemp(join(tmpdir(), 'qua-recent-'))
    roots.push(root)
    const file = join(root, 'recent.json')
    await writeFile(file, '[{"root":"relative","name":"x"},null,{"root":1}]')
    expect(await new RecentProjects(file).list()).toEqual([])
    await writeFile(file, '{')
    expect(await new RecentProjects(file).list()).toEqual([])
  })
})
