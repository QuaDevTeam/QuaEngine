import { defineConfig } from 'vitest/config'

import { dryRunGuestBundle } from './dry-run-bundle'

export default defineConfig({
  plugins: [dryRunGuestBundle()],
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts', 'test/**/*.test.tsx'],
  },
})
