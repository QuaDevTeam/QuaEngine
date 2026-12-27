import { execFileSync, spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { hideLocalPaths } from '../src/project/cargo-local-paths'

describe('hideLocalPaths', () => {
  const manifest = resolve('/work/engine/native/Cargo.toml')
  const flags = [
    '--remap-path-prefix=/users/mira=/home',
    `--remap-path-prefix=${resolve('/work/engine')}=/source`,
    `--remap-path-prefix=${resolve('/users/mira/.cargo')}=/cargo`,
  ]

  it('adds its flags to the Cargo configuration', () => {
    const env = { HOME: '/users/mira' }
    expect(hideLocalPaths(manifest, env)).toEqual({ args: ['--config', `build.rustflags=${JSON.stringify(flags)}`], env })
  })

  it('extends flags from the environment, which hide the configuration', () => {
    const expected = ['-C', 'target-cpu=native', ...flags].join('\x1F')
    const env = { HOME: '/users/mira', RUSTFLAGS: '-C  target-cpu=native' }
    expect(hideLocalPaths(manifest, env)).toEqual({ args: [], env: { ...env, CARGO_ENCODED_RUSTFLAGS: expected } })
    const encoded = { HOME: '/users/mira', CARGO_ENCODED_RUSTFLAGS: '-C\x1Ftarget-cpu=native', RUSTFLAGS: '--ignored' }
    expect(hideLocalPaths(manifest, encoded).env.CARGO_ENCODED_RUSTFLAGS).toBe(expected)
  })

  it.skipIf(spawnSync('rustc', ['--version']).status !== 0)('keeps source folders out of a compiled program', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'qua-local-paths-'))
    try {
      // Cargo names the source of a downloaded crate by its absolute path.
      const source = join(directory, 'home/.cargo/registry/src/helper-1.0.0/main.rs')
      const program = join(directory, 'program')
      await mkdir(dirname(source), { recursive: true })
      await writeFile(source, 'fn main() { std::env::args().nth(9).expect("missing"); }')
      const { env } = hideLocalPaths(join(directory, 'engine/native/Cargo.toml'), { HOME: join(directory, 'home'), RUSTFLAGS: '' })
      const flags = env.CARGO_ENCODED_RUSTFLAGS!.split('\x1F')
      execFileSync('rustc', [...flags, '-O', '-o', program, source], { stdio: 'ignore' })
      const binary = await readFile(program)
      expect(binary.includes(directory)).toBe(false)
      expect(binary.includes('/cargo/registry/src/helper-1.0.0/main.rs')).toBe(true)
    }
    finally {
      await rm(directory, { recursive: true, force: true })
    }
  }, 60_000)
})
