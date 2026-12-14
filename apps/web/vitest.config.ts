import { defineConfig } from 'vitest/config';

// The suite's default is plain node — this app's logic tests are pure
// functions, and an environment they never touch is just startup cost.
//
// Component tests opt in per file with a `// @vitest-environment jsdom`
// docblock on the first line (see src/routes/-recipes.mapping.test.tsx): the
// jsdom + @testing-library/react pair is here for those pins only, and a
// docblock keeps the blast radius to the file that needs a DOM.
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    // Node 26's own `localStorage` global shadows jsdom's and breaks every DOM
    // test that touches storage — see src/test-setup.ts.
    setupFiles: ['src/test-setup.ts'],
    passWithNoTests: true,
  },
});
