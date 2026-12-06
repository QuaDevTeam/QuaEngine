import { copyFile, mkdir } from 'node:fs/promises'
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
      rollupTypes: false,
    }),
    {
      name: 'copy-editor-style',
      async writeBundle() {
        await mkdir(resolve(import.meta.dirname, 'dist'), { recursive: true })
        await copyFile(resolve(import.meta.dirname, 'src/editor.css'), resolve(import.meta.dirname, 'dist/editor.css'))
      },
    },
  ],
  build: {
    lib: {
      entry: {
        'index': resolve(import.meta.dirname, 'src/index.ts'),
        'animation': resolve(import.meta.dirname, 'src/animation.ts'),
        'contracts': resolve(import.meta.dirname, 'src/contracts.ts'),
        'script-compiler': resolve(import.meta.dirname, 'src/script-compiler.ts'),
        'editor': resolve(import.meta.dirname, 'src/editor.ts'),
        'indexer': resolve(import.meta.dirname, 'src/indexer.ts'),
      },
      name: 'pluginLive2D',
      fileName: (_format, entryName) => `${entryName}.js`,
      formats: ['es'],
    },
    rollupOptions: {
      external: [
        '@babel/types',
        '@quajs/assets',
        '@quajs/engine',
        '@quajs/pipeline',
        '@quajs/plugin-animation',
        '@quajs/plugin-settings',
        '@quajs/render-core',
      ],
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
