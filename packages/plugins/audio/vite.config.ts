import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import dts from 'vite-plugin-dts'

export default defineConfig({
  plugins: [
    dts({
      include: ['src/**/*'],
      exclude: ['src/**/*.test.ts', 'src/**/*.spec.ts'],
      outDir: 'dist',
      insertTypesEntry: true,
      rollupTypes: true,
    }),
  ],
  build: {
    lib: {
      entry: {
        'index': resolve(import.meta.dirname, 'src/index.ts'),
        'animation': resolve(import.meta.dirname, 'src/animation.ts'),
        'contracts': resolve(import.meta.dirname, 'src/contracts.ts'),
        'script-compiler': resolve(import.meta.dirname, 'src/script-compiler.ts'),
      },
      name: 'pluginAudio',
      fileName: (_format, entryName) => `${entryName}.js`,
      formats: ['es'],
    },
    rollupOptions: {
      // The optional settings peer owns a per-store scope registry. Bundling
      // a private copy silently disconnects all audio controls in consumers.
      external: ['@babel/types', '@quajs/audio-effects', '@quajs/engine', '@quajs/pipeline', '@quajs/plugin-animation', '@quajs/plugin-settings', '@quajs/render-core'],
      output: {
        globals: {},
      },
    },
    target: 'es2020',
  },
  resolve: {
    alias: {
      '@': resolve(import.meta.dirname, 'src'),
    },
  },
})
