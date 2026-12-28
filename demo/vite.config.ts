import { createSpriteVitePlugin } from '@quajs/plugin-sprite/vite'
import { quaEngine } from '@quajs/vite-plugin'
import { qssScssPlugin } from '@quajs/vite-plugin-native-ui'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'
import { loadingArtBundle } from './scripts/loading-art-bundle.ts'
import { optionalDemoAudio } from './scripts/optional-audio.ts'
import { LOADING_BACKGROUND } from './src/game/config.ts'

export default defineConfig({
  // Other targets own dist/cocos and dist/native. A Web rebuild must preserve them.
  build: { emptyOutDir: false },
  server: { hmr: process.env.VITE_QUA_EDITOR_PREVIEW === '1' ? false : undefined },
  plugins: [
    optionalDemoAudio(),
    vue(),
    qssScssPlugin({ include: /\/game\/ui\/.*\.scss$/ }),
    ...quaEngine({
      assetBundling: {
        source: 'assets',
        solidAudio: false,
        ignore: [`**/images/${LOADING_BACKGROUND}`],
        devVfs: true,
        devVfsBase: '/@qua-assets',
      },
      webSecurity: {
        enabled: true,
        csp: {
          mode: 'hash',
          allowRuntimeBlobModules: false,
          trustedTypes: false,
        },
        sri: {
          enabled: true,
          algorithm: 'sha384',
        },
      },
    }),
    loadingArtBundle(),
    createSpriteVitePlugin({
      source: 'assets',
      devVfsBase: '/@qua-assets',
    }),
  ],
})
