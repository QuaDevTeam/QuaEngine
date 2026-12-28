#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, readFile, rename } from 'node:fs/promises'
import { extname, join } from 'node:path'

// e2e.mjs copies this file into a private directory per run. Never cache
// project indexes, QPKs, metadata probes, failed encodes or production builds.
const args = process.argv.slice(2)
const [command, input, output, ...options] = args
const binary = process.env.QUALIX_BIN
function invoke() {
  execFileSync(binary, args, { stdio: 'inherit' })
}
if (command !== 'encode' || !input || !output) {
  invoke()
}
else {
  const key = createHash('sha256')
    .update(JSON.stringify([binary, extname(input), ...options]))
    .update(await readFile(input))
    .digest('hex')
  const cached = join(import.meta.dirname, `${key}.qlx`)
  try {
    await copyFile(cached, output)
  }
  catch (error) {
    if (error.code !== 'ENOENT')
      throw error
    invoke()
    const partial = `${cached}.${process.pid}.tmp`
    await copyFile(output, partial)
    await rename(partial, cached)
  }
}
