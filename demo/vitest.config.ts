import { quaScriptPlugin } from '@quajs/script-compiler'
import { qssScssPlugin } from '@quajs/vite-plugin-native-ui'
import { defineConfig } from 'vitest/config'
import { optionalDemoAudio } from './scripts/optional-audio.ts'

export default defineConfig({
  plugins: [optionalDemoAudio(), qssScssPlugin(), quaScriptPlugin()],
  test: { include: ['scripts/**/*.test.ts'], environment: 'node' },
})
