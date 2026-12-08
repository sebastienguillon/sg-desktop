import { defineConfig } from 'vitest/config';

/**
 * Specs for `@sg/electron-kit`. Must pass under plain Node (`pnpm test`) and under an app's
 * Electron Node (`scripts/electron-node.ts`), with no native modules or external binaries.
 */
export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts'],
    environment: 'node',
  },
});
