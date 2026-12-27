import { resolve } from 'node:path'
/// <reference types="vitest" />
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true,
    environment: 'happy-dom',
    include: [
      'test/**/*.test.{js,ts}',
    ],
    exclude: [
      'node_modules',
      'dist',
    ],
  },
  resolve: {
    alias: {
      '@quajs/logger': resolve(__dirname, '../../utils/logger/src'),
      '@quajs/utils': resolve(__dirname, '../../utils/common/src'),
      '@quajs/store': resolve(__dirname, '../store/src'),
      '@quajs/assets': resolve(__dirname, '../assets/src'),
      '@quajs/quack': resolve(__dirname, '../../build/quack/src'),
      '@quajs/pipeline': resolve(__dirname, './src'),
    },
  },
})
