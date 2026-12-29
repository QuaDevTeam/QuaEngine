import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import dts from 'vite-plugin-dts'

const entries = {
  'controller': 'src/controller.ts',
  'defaults': 'src/defaults.ts',
  'dialogue-typewriter': 'src/dialogue-typewriter.ts',
  'index': 'src/index.ts',
  'overlay-placement': 'src/overlay-placement.ts',
  'projection': 'src/projection.ts',
  'qui': 'src/qui.ts',
  'types': 'src/types.ts',
  'ui-skin': 'src/ui-skin.ts',
  'utils': 'src/utils.ts',
  'plugins/achievement': 'src/plugins/achievement.ts',
  'plugins/audio': 'src/plugins/audio.ts',
  'plugins/background': 'src/plugins/background.ts',
  'plugins/backlog': 'src/plugins/backlog.ts',
  'plugins/character': 'src/plugins/character.ts',
  'plugins/choices': 'src/plugins/choices.ts',
  'plugins/core': 'src/plugins/core.ts',
  'plugins/dialogue': 'src/plugins/dialogue.ts',
  'plugins/effects': 'src/plugins/effects.ts',
  'plugins/embed': 'src/plugins/embed.ts',
  'plugins/fonts': 'src/plugins/fonts.ts',
  'plugins/gallery': 'src/plugins/gallery.ts',
  'plugins/input': 'src/plugins/input.ts',
  'plugins/live2d': 'src/plugins/live2d.ts',
  'plugins/preset': 'src/plugins/preset.ts',
  'plugins/projection-task': 'src/plugins/projection-task.ts',
  'plugins/projection-utils': 'src/plugins/projection-utils.ts',
  'plugins/save-preview': 'src/plugins/save-preview.ts',
  'plugins/scene': 'src/plugins/scene.ts',
  'plugins/settings': 'src/plugins/settings.ts',
  'plugins/spine': 'src/plugins/spine.ts',
  'plugins/sprite': 'src/plugins/sprite.ts',
  'plugins/ui': 'src/plugins/ui.ts',
}

// The shared controller uses these stateless helpers even in games without the
// corresponding plugins. Keep plugin runtimes external and independently owned.
function external(id: string): boolean {
  // The audio contract re-exports an effects helper. Let Vite discard it when unused.
  if (id === '@quajs/audio-effects')
    return false
  return id.startsWith('@quajs/') && !/^@quajs\/plugin-[^/]+\/(?:contracts|animation|form)$/.test(id)
}

export default defineConfig({
  plugins: [dts({ include: ['src/**/*'], outDir: 'dist', entryRoot: 'src' })],
  build: { lib: { entry: Object.fromEntries(Object.entries(entries).map(([key, file]) => [key, resolve(import.meta.dirname, file)])), formats: ['es'], fileName: (_format, name) => `${name}.js` }, target: 'es2020', rollupOptions: { external } },
})
