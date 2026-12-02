import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Every workspace package is a test project named after its package.json.
    // A package that needs its own settings adds a vitest.config.ts in its folder.
    projects: ['apps/*', 'packages/*'],
  },
});
