import { copyFile } from 'node:fs/promises'
import { builtinModules } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import dts from 'vite-plugin-dts'

const nodeBuiltins = builtinModules.flatMap(name => [name, `node:${name}`])

export default defineConfig({
  resolve: { conditions: ['node'], mainFields: ['module', 'main'] },
  plugins: [
    dts({
      include: ['src/**/*'],
      exclude: ['src/**/*.test.ts', 'src/**/*.spec.ts'],
      outDir: 'dist',
      insertTypesEntry: true,
      rollupTypes: true,
    }),
    {
      name: 'bundle-language-client-process-helper',
      async writeBundle() {
        const helper = fileURLToPath(import.meta.resolve('vscode-languageclient/lib/node/terminateProcess.sh'))
        await copyFile(helper, resolve(import.meta.dirname, 'dist/terminateProcess.sh'))
      },
    },
  ],
  build: {
    lib: {
      entry: resolve(import.meta.dirname, 'src/extension.ts'),
      formats: ['cjs'],
      fileName: () => 'extension.cjs',
    },
    rollupOptions: {
      external: [
        'vscode',
        ...nodeBuiltins,
      ],
    },
    target: 'node20',
    minify: false,
    sourcemap: true,
  },
})
