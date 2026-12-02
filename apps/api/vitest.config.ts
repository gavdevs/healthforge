import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    passWithNoTests: true,
    // P14: tests never load ambient packs from the working tree — the loader
    // gets a guaranteed-absent dir unless a test injects its fixture explicitly
    env: { PACKS_DIR: './data/packs-test-none' },
  },
});
