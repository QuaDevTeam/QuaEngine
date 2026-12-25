import { resolve } from 'node:path'
import { defineConfig } from 'vite'

/** A worklet is loaded by URL, so it is one file without imports. */
export default defineConfig({
  build: {
    emptyOutDir: false,
    lib: {
      entry: resolve(import.meta.dirname, 'src/worklets/live-effect.ts'),
      fileName: () => 'audio-effects-worklet.js',
      formats: ['es'],
    },
    minify: true,
    target: 'es2020',
  },
})
