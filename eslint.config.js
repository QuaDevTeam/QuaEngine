import antfu from '@antfu/eslint-config'

export default antfu(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/.turbo/**',
      '**/target/**',
      'packages/build/vscode-quascript/server/**',
      'packages/editor/novel-writer/**',
      'packages/editor/electron/scripts/novel-writer-smoke.mjs',
    ],
    typescript: true,
    vue: false,
    react: false,
    formatters: true,
  },
  {
    rules: {
      'e18e/prefer-object-has-own': 'off',
      'node/prefer-global/buffer': 'off',
      'node/prefer-global/process': 'off',
      'no-console': 'warn',
    },
  },
  {
    files: [
      '**/*.md',
      '**/*.md/**',
      'packages/build/quack/src/cli/cli.ts',
      'packages/utils/logger/src/logger.ts',
    ],
    rules: {
      'no-console': 'off',
    },
  },
)
