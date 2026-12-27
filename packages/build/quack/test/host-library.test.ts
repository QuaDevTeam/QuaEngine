import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildHostLibrary } from '../src/project/host-library'

describe.skipIf(process.platform === 'win32')('buildHostLibrary', () => {
  const library = 'libhost_runtime.so'
  let directory: string

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'quack-host-library-'))
    vi.stubEnv('PATH', `${directory}${delimiter}${process.env.PATH}`)
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    await rm(directory, { recursive: true, force: true })
  })

  async function installCargo(script: string): Promise<void> {
    await writeFile(join(directory, 'cargo'), `#!/usr/bin/env node\n${script}`)
    await chmod(join(directory, 'cargo'), 0o755)
  }

  function build() {
    return buildHostLibrary({ manifestPath: join(directory, 'Cargo.toml'), library, targetDirectory: join(directory, 'requested'), release: false, features: [] })
  }

  it('returns the library cargo built, not an older one in the requested directory', async () => {
    await mkdir(join(directory, 'requested/debug'), { recursive: true })
    await writeFile(join(directory, 'requested/debug', library), 'outdated')
    const built = join(directory, 'elsewhere/debug', library)
    await installCargo(`
      console.log('A cargo wrapper may print other lines')
      console.log(JSON.stringify({ reason: 'compiler-artifact', filenames: ['/deps/libother.so'] }))
      console.log(JSON.stringify({ reason: 'compiler-artifact', filenames: [${JSON.stringify(built)}] }))
      console.log(JSON.stringify({ reason: 'build-finished', success: true }))
    `)

    await expect(build()).resolves.toBe(built)
  })

  it('fails when cargo fails or reports no such library', async () => {
    await installCargo('console.log(JSON.stringify({ reason: "build-finished", success: true }))')
    await expect(build()).rejects.toThrow(`Cargo did not report ${library}`)
    await installCargo('console.error("linking failed"); process.exit(101)')
    await expect(build()).rejects.toThrow('linking failed')
  })
})
