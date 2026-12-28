import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { quaScriptPlugin } from '@quajs/script-compiler'
import { qssScssPlugin } from '@quajs/vite-plugin-native-ui'
import { defineConfig } from 'vite'

import { optionalDemoAudio } from './scripts/optional-audio.ts'

const root = fileURLToPath(new URL('.', import.meta.url))

export default defineConfig({
  publicDir: false,
  // qssScssPlugin must come before quaScriptPlugin so .scss?raw imports are
  // compiled to flat QSS before the app bundle is assembled.
  plugins: [optionalDemoAudio(), qssScssPlugin(), quaScriptPlugin()],
  ssr: { noExternal: true },
  build: {
    ssr: resolve(root, 'src/targets/native/main.ts'),
    // Quack replaces the output with one bytecode file. This is for checking the build on its own.
    outDir: resolve(root, '.generated/native-app'),
  },
})
