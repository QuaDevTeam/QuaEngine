#!/usr/bin/env node

const { existsSync } = require('node:fs')
const { resolve } = require('node:path')
const { pathToFileURL } = require('node:url')

const entry = resolve(__dirname, '..', 'dist', 'cli', 'index.js')

if (!existsSync(entry)) {
  console.error('The quack CLI has not been built yet. Run "pnpm --filter @quajs/quack build" first.')
  process.exitCode = 1
}
else {
  import(pathToFileURL(entry).href).catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
}
