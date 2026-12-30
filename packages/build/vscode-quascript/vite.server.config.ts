import { builtinModules } from 'node:module'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'

const nodeBuiltins = builtinModules.flatMap(name => [name, `node:${name}`])

export default defineConfig({
  resolve: { conditions: ['node'], mainFields: ['module', 'main'] },
  build: {
    lib: {
      entry: resolve(import.meta.dirname, '../language-server/src/server.ts'),
      formats: ['cjs'],
      fileName: () => 'server.cjs',
    },
    outDir: 'server',
    emptyOutDir: true,
    rolldownOptions: {
      platform: 'node',
      external: ['vite', ...nodeBuiltins],
    },
    target: 'node20',
    minify: false,
    sourcemap: true,
  },
})
