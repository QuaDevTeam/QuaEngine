/** Compile the Rust crate and embed it, together with a hash of its sources. */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { hashCrate } from './crate-hash.mjs'

const root = resolve(import.meta.dirname, '..')
const workspace = resolve(root, '../../native')

const which = tool => execFileSync('rustup', ['which', tool], { encoding: 'utf8' }).trim()
const messages = execFileSync(which('cargo'), [
  'rustc',
  '--package',
  'quajs_audio_effects',
  '--lib',
  '--crate-type',
  'cdylib',
  '--release',
  '--target',
  'wasm32-unknown-unknown',
  '--config',
  'profile.release.lto=true',
  '--config',
  'profile.release.codegen-units=1',
  '--config',
  'profile.release.panic="abort"',
  '--config',
  'profile.release.strip=true',
  '--message-format=json-render-diagnostics',
], {
  cwd: workspace,
  encoding: 'utf8',
  env: { ...process.env, RUSTC: which('rustc'), RUSTFLAGS: `--remap-path-prefix=${workspace}=native` },
  stdio: ['ignore', 'pipe', 'inherit'],
})
const artifact = messages.trim().split('\n').map(line => JSON.parse(line)).filter(message => message.reason === 'compiler-artifact' && message.target.name === 'quajs_audio_effects').flatMap(message => message.filenames).find(file => file.endsWith('.wasm'))
const bytes = readFileSync(artifact)
const output = join(root, 'src/wasm-binary.generated.ts')
writeFileSync(output, `// Written by scripts/build-wasm.mjs from packages/native/crates/quajs_audio_effects.
export const AUDIO_EFFECTS_CRATE_HASH = '${hashCrate()}'
export const AUDIO_EFFECTS_WASM_BASE64: string = '${bytes.toString('base64')}'
`)
process.stdout.write(`${output}: ${(bytes.length / 1024).toFixed(1)} KiB of WASM\n`)
