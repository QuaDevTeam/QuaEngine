import { execFile } from 'node:child_process'
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'

it('reuses only completed encodes with the same bytes, extension and options in one run', async () => {
  const root = await mkdtemp(join(tmpdir(), 'qua-encoder-test-'))
  try {
    const cli = join(root, 'encoder.mjs')
    await copyFile(new URL('../scripts/e2e-qualix.mjs', import.meta.url), cli)
    // Use node as the test binary. Count calls independently of output contents.
    await writeFile(join(root, 'encode'), `
      const fs = require('node:fs')
      fs.appendFileSync('calls', 'x')
      fs.writeFileSync(process.argv[3], fs.readFileSync(process.argv[2]))
      if (fs.existsSync('fail')) process.exit(1)
    `)
    const encode = (file: string, option: string) => promisify(execFile)(process.execPath, [cli, 'encode', file, 'video.qlx', '--profile', option], {
      cwd: root,
      env: { ...process.env, QUALIX_BIN: process.execPath },
    })
    for (const file of ['a.mp4', 'b.mp4', 'b.mov'])
      await writeFile(join(root, file), 'original')
    await encode('a.mp4', 'fast')
    await rm(join(root, 'video.qlx'))
    await encode('b.mp4', 'fast')
    expect(await readFile(join(root, 'video.qlx'), 'utf8')).toBe('original')
    expect(await readFile(join(root, 'calls'), 'utf8')).toBe('x')
    await encode('b.mp4', 'compact')
    await encode('b.mov', 'fast')
    expect(await readFile(join(root, 'calls'), 'utf8')).toBe('xxx')
    await writeFile(join(root, 'a.mp4'), 'updated')
    await writeFile(join(root, 'fail'), '')
    await expect(encode('a.mp4', 'fast')).rejects.toThrow()
    await rm(join(root, 'fail'))
    await encode('a.mp4', 'fast')
    expect(await readFile(join(root, 'calls'), 'utf8')).toBe('xxxxx')
    expect(await readFile(join(root, 'video.qlx'), 'utf8')).toBe('updated')
  }
  finally {
    await rm(root, { recursive: true, force: true })
  }
}, 15_000)
