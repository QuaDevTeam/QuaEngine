import { execFile } from 'node:child_process'
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'

const run = promisify(execFile)

it.each(['godot', 'unity'])('ships a self-contained %s host crate in the npm tarball', async (target) => {
  const host = resolve(import.meta.dirname, '../../../platform', `${target}-host`)
  const dir = await mkdtemp(join(tmpdir(), 'qua-host-package-'))
  try {
    const { stdout } = await run('pnpm', ['pack', '--json', '--pack-destination', dir], { cwd: host })
    const { filename, files } = JSON.parse(stdout)
    expect(files.map((file: { path: string }) => file.path).join('\n')).not.toMatch(/\/(?:target|sdk)\//)
    await run('tar', ['-xzf', filename, '-C', dir])
    const crate = await realpath(join(dir, 'package/dist/runtime'))
    const metadata = await run('cargo', ['metadata', '--format-version', '1', '--locked', '--offline', '--no-deps', '--all-features'], { cwd: crate })
    const paths: string[] = JSON.parse(metadata.stdout).packages.map((pkg: { manifest_path: string }) => relative(crate, pkg.manifest_path))
    const vendor = ['qualix', 'quajs_audio_effects', 'quajs_audio_hrtf', 'quajs_scene_vm', 'quajs_hermes']
    if (target === 'godot')
      vendor.push('quaaudio')
    expect(paths.sort()).toEqual(['Cargo.toml', ...vendor.map(name => join('vendor', name, 'Cargo.toml'))].sort())
    for (const path of ['LICENSE', 'NOTICE', 'vendor/qualix/THIRD_PARTY/lz4_flex-MIT.txt', 'vendor/quajs_hermes/THIRD-PARTY-NOTICES.md', 'vendor/quajs_scene_vm/THIRD-PARTY-NOTICES.md'])
      expect((await readFile(join(crate, path), 'utf8')).length).toBeGreaterThan(80)
  }
  finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 60_000)
