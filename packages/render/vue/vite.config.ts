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
        'plugins/core/index': resolve(import.meta.dirname, 'src/plugins/core/index.ts'),
        'plugins/achievement/index': resolve(import.meta.dirname, 'src/plugins/achievement/index.ts'),
        'plugins/background/index': resolve(import.meta.dirname, 'src/plugins/background/index.ts'),
        'plugins/backlog/index': resolve(import.meta.dirname, 'src/plugins/backlog/index.ts'),
        'plugins/gallery/index': resolve(import.meta.dirname, 'src/plugins/gallery/index.ts'),
        'plugins/sprite/index': resolve(import.meta.dirname, 'src/plugins/sprite/index.ts'),
        'plugins/character/index': resolve(import.meta.dirname, 'src/plugins/character/index.ts'),
        'plugins/effects/index': resolve(import.meta.dirname, 'src/plugins/effects/index.ts'),
        'plugins/embed/index': resolve(import.meta.dirname, 'src/plugins/embed/index.ts'),
        'plugins/asset-loading/index': resolve(import.meta.dirname, 'src/plugins/asset-loading/index.ts'),
        'plugins/fonts/index': resolve(import.meta.dirname, 'src/plugins/fonts/index.ts'),
        'plugins/dialogue/index': resolve(import.meta.dirname, 'src/plugins/dialogue/index.ts'),
        'plugins/choices/index': resolve(import.meta.dirname, 'src/plugins/choices/index.ts'),
        'plugins/audio/index': resolve(import.meta.dirname, 'src/plugins/audio/index.ts'),
        'plugins/input/index': resolve(import.meta.dirname, 'src/plugins/input/index.ts'),
        'plugins/live2d/index': resolve(import.meta.dirname, 'src/plugins/live2d/index.ts'),
        'plugins/shared/index': resolve(import.meta.dirname, 'src/plugins/shared/index.ts'),
        'plugins/preset/index': resolve(import.meta.dirname, 'src/plugins/preset/index.ts'),
        'plugins/scene/index': resolve(import.meta.dirname, 'src/plugins/scene/index.ts'),
        'plugins/settings/index': resolve(import.meta.dirname, 'src/plugins/settings/index.ts'),
        'plugins/spine/index': resolve(import.meta.dirname, 'src/plugins/spine/index.ts'),
        'plugins/ui/index': resolve(import.meta.dirname, 'src/plugins/ui/index.ts'),
        'save-preview': resolve(import.meta.dirname, 'src/save-preview.ts'),
      },
      name: 'rendererVue',
      fileName: (_format, entryName) => `${entryName}.js`,
      formats: ['es'],
    },
    rollupOptions: {
      // Framework adapters must not inline Web runtime subentries or their resources.
      external: id => id === 'vue' || id.startsWith('@quajs/'),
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
