import { execFile } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'

it('loads the built scene renderer without installing optional game plugins', async () => {
  const root = resolve(import.meta.dirname, '..')
  const dir = await mkdtemp(join(tmpdir(), 'qua-scene-consumer-'))
  try {
    const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
    await cp(join(root, 'package.json'), join(dir, 'package.json'))
    await cp(join(root, 'dist'), join(dir, 'dist'), { recursive: true })
    await mkdir(join(dir, 'node_modules/@quajs'), { recursive: true })
    for (const name of Object.keys(manifest.dependencies))
      await symlink(join(root, 'node_modules', name), join(dir, 'node_modules', name), 'junction')
    // Use a separate Node process so resolution cannot fall back to the test runner's workspace.
    const script = `import { QuaSceneRendererController } from '@quajs/renderer-scene'
      console.log(typeof QuaSceneRendererController)`
    const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '--eval', script], { cwd: dir })
    expect(stdout.trim()).toBe('function')
  }
  finally {
    await rm(dir, { recursive: true, force: true })
  }
})
