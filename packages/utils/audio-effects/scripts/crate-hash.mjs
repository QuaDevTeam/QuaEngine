import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const crateRoot = resolve(import.meta.dirname, '../../../native/crates/quajs_audio_effects')

/** Hash of the sources that end up in the WASM build. */
export function hashCrate() {
  const hash = createHash('sha256')
  for (const file of ['Cargo.toml', ...readdirSync(join(crateRoot, 'src')).sort().map(name => `src/${name}`)])
    hash.update(`${file}\n${readFileSync(join(crateRoot, file), 'utf8').replaceAll('\r\n', '\n')}\n`)
  return hash.digest('hex')
}
