import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

/**
 * Settings that keep this computer's folders, and so its user name, out of a release library.
 * Rust stores the source path of every panic in the binary.
 */
export function hideLocalPaths(manifestPath: string, env: NodeJS.ProcessEnv): { args: string[], env: NodeJS.ProcessEnv } {
  const home = env.HOME || env.USERPROFILE || homedir()
  // rustc applies the last prefix that matches, so the most specific folders come last.
  const flags = [
    [home, '/home'],
    // Crates outside the Cargo workspace sit next to it.
    [dirname(dirname(resolve(manifestPath))), '/source'],
    [resolve(env.CARGO_HOME || join(home, '.cargo')), '/cargo'],
  ].map(([from, to]) => `--remap-path-prefix=${from}=${to}`)

  // Cargo reads flags from only one place, and the environment wins over its configuration.
  const inherited = env.CARGO_ENCODED_RUSTFLAGS?.split('\x1F') ?? env.RUSTFLAGS?.split(' ').filter(Boolean)
  return inherited
    ? { args: [], env: { ...env, CARGO_ENCODED_RUSTFLAGS: [...inherited.filter(Boolean), ...flags].join('\x1F') } }
    : { args: ['--config', `build.rustflags=${JSON.stringify(flags)}`], env }
}
