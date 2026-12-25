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
    {
      name: 'qua-worklet-url',
      generateBundle(_options, bundle) {
        for (const output of Object.values(bundle)) {
          // This build ignores the URL of the worklet. That of a game has to see it and copy the file.
          if (output.type === 'chunk')
            output.code = output.code.replace(/\/\* @vite-ignore \*\/\s*(?=["'`]\.\/audio-effects-worklet\.js)/, '')
        }
      },
    },
  ],
  build: {
    lib: {
      entry: {
        'qui': resolve(import.meta.dirname, 'src/qui.ts'),
        'index': resolve(import.meta.dirname, 'src/index.ts'),
        'audio': resolve(import.meta.dirname, 'src/audio.ts'),
        'devtools': resolve(import.meta.dirname, 'src/devtools.ts'),
        'dom': resolve(import.meta.dirname, 'src/dom.ts'),
        'framework-host': resolve(import.meta.dirname, 'src/framework-host.ts'),
        'input': resolve(import.meta.dirname, 'src/input.ts'),
        'save-preview': resolve(import.meta.dirname, 'src/save-preview.ts'),
        'save-preview-capture': resolve(import.meta.dirname, 'src/save-preview-capture.ts'),
        'skin': resolve(import.meta.dirname, 'src/skin.ts'),
        'plugins/audio': resolve(import.meta.dirname, 'src/plugins/audio.ts'),
        'plugins/achievement': resolve(import.meta.dirname, 'src/plugins/achievement.ts'),
        'plugins/background': resolve(import.meta.dirname, 'src/plugins/background.ts'),
        'plugins/backlog': resolve(import.meta.dirname, 'src/plugins/backlog.ts'),
        'plugins/gallery': resolve(import.meta.dirname, 'src/plugins/gallery.ts'),
        'plugins/character': resolve(import.meta.dirname, 'src/plugins/character.ts'),
        'plugins/choices': resolve(import.meta.dirname, 'src/plugins/choices.ts'),
        'plugins/core': resolve(import.meta.dirname, 'src/plugins/core.ts'),
        'plugins/dialogue': resolve(import.meta.dirname, 'src/plugins/dialogue.ts'),
        'plugins/effects': resolve(import.meta.dirname, 'src/plugins/effects.ts'),
        'plugins/embed': resolve(import.meta.dirname, 'src/plugins/embed.ts'),
        'plugins/asset-loading': resolve(import.meta.dirname, 'src/plugins/asset-loading.ts'),
        'plugins/fonts': resolve(import.meta.dirname, 'src/plugins/fonts.ts'),
        'plugins/input': resolve(import.meta.dirname, 'src/plugins/input.ts'),
        'plugins/live2d': resolve(import.meta.dirname, 'src/plugins/live2d.ts'),
        'plugins/platform-guard': resolve(import.meta.dirname, 'src/plugins/platform-guard.ts'),
        'plugins/preset': resolve(import.meta.dirname, 'src/plugins/preset.ts'),
        'plugins/pwa': resolve(import.meta.dirname, 'src/plugins/pwa.ts'),
        'plugins/scene': resolve(import.meta.dirname, 'src/plugins/scene.ts'),
        'plugins/settings': resolve(import.meta.dirname, 'src/plugins/settings.ts'),
        'plugins/shared': resolve(import.meta.dirname, 'src/plugins/shared.ts'),
        'plugins/spine': resolve(import.meta.dirname, 'src/plugins/spine.ts'),
        'plugins/sprite': resolve(import.meta.dirname, 'src/plugins/sprite.ts'),
        'plugins/ui': resolve(import.meta.dirname, 'src/plugins/ui.ts'),
        'react': resolve(import.meta.dirname, 'src/react.ts'),
      },
      name: 'rendererWeb',
      fileName: (_format, entryName) => `${entryName}.js`,
      formats: ['es'],
    },
    rollupOptions: {
      external: [
        '@quajs/assets',
        '@quajs/assets-web',
        '@quajs/pipeline',
        '@quajs/plugin-audio/contracts',
        '@quajs/plugin-asset-loading/contracts',
        '@quajs/plugin-achievement/contracts',
        '@quajs/plugin-backlog/contracts',
        '@quajs/plugin-gallery/contracts',
        '@quajs/plugin-fonts/contracts',
        '@quajs/plugin-live2d',
        '@quajs/plugin-live2d/animation',
        '@quajs/plugin-live2d/contracts',
        '@quajs/plugin-settings/contracts',
        '@quajs/plugin-spine',
        '@quajs/plugin-spine/animation',
        '@quajs/plugin-spine/contracts',
        '@quajs/plugin-sprite/contracts',
        '@quajs/quaaudio',
        '@quajs/quaaudio/web-audio',
        '@quajs/qualix',
        '@quajs/qualix/header',
        '@quajs/qualix/web',
        '@quajs/quaui',
        '@quajs/quaui/web',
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
