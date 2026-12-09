import { builtinModules } from 'node:module'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import dts from 'vite-plugin-dts'

import { dryRunGuestBundle } from './dry-run-bundle'

const nodeBuiltins = [...builtinModules, ...builtinModules.map(mod => `node:${mod}`)]
const external = [
  ...nodeBuiltins,
  '@quajs/assets',
  '@quajs/assets-memory',
  '@quajs/engine',
  '@quajs/pipeline',
  '@quajs/plugin-story-graph',
  '@quajs/plugin-ui-surface',
  '@quajs/quack',
  '@quajs/quaui',
  '@quajs/quaui/runtime',
  '@quajs/quaui/jsx-runtime',
  '@quajs/security-web',
  'typescript',
  'quickjs-emscripten',
]

export default defineConfig({
  plugins: [
    dryRunGuestBundle(),
    dts({
      include: ['src/**/*'],
      exclude: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'src/**/*.spec.ts'],
      outDir: 'dist',
      insertTypesEntry: true,
      rollupTypes: true,
    }),
  ],
  build: {
    lib: {
      entry: {
        index: resolve(import.meta.dirname, 'src/index.ts'),
      },
      formats: ['es'],
      fileName: (_format, entryName) => `${entryName}.js`,
    },
    rollupOptions: {
      external,
    },
    target: 'node20',
    minify: false,
    sourcemap: true,
    ssr: true,
  },
  ssr: {
    external,
  },
})
