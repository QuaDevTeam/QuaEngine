import { quaScriptPlugin } from '@quajs/script-compiler'
import { qssScssPlugin } from '@quajs/vite-plugin-native-ui'
import { defineConfig } from 'vite'
import { optionalDemoAudio } from './scripts/optional-audio.ts'

export default defineConfig({
  publicDir: false,
  plugins: [optionalDemoAudio(), qssScssPlugin(), quaScriptPlugin()],
  define: { 'import.meta.env.VITE_QUA_EDITOR_PREVIEW': '"0"' },
  build: { target: 'es2020', minify: false },
})
