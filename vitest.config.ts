import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    passWithNoTests: true,
    // Node 26's own `localStorage` global shadows jsdom's and breaks the web
    // route tests; apps/web's config does the same for its own runs.
    setupFiles: ['apps/web/src/test-setup.ts'],
    // e2e/ is Playwright's turf — vitest must not collect those specs
    exclude: ['**/node_modules/**', '**/dist/**', 'e2e/**'],
  },
});
