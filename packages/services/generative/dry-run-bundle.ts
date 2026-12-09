import type { Plugin } from 'vite'
import { resolve } from 'node:path'
import { build } from 'vite'

export function dryRunGuestBundle(): Plugin {
  return {
    name: 'qua-dry-run-guest',
    resolveId(id) {
      if (id === 'virtual:qua-dry-run')
        return `\0${id}`
    },
    async load(id) {
      if (id !== '\0virtual:qua-dry-run')
        return
      const entry = resolve(import.meta.dirname, 'src/dry-run-guest.ts')
      const result = await build({
        configFile: false,
        logLevel: 'error',
        mode: 'development',
        define: { 'process.env.NODE_ENV': JSON.stringify('development') },
        build: {
          write: false,
          target: 'es2022',
          minify: false,
          lib: { entry, name: 'QuaDryRun', formats: ['iife'] },
        },
      })
      if ('on' in result)
        throw new Error('Expected one dry-run bundle.')
      const chunk = (Array.isArray(result) ? result[0] : result).output.find(item => item.type === 'chunk')
      if (!chunk || chunk.type !== 'chunk')
        throw new Error('Missing dry-run engine bundle.')
      for (const path of Object.keys(chunk.modules)) this.addWatchFile(path)
      return `export default ${JSON.stringify(chunk.code)}`
    },
  }
}
