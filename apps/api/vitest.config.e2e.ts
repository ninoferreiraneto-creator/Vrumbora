import { defineConfig } from 'vitest/config';

// E2E tests run against real PostgreSQL+PostGIS and Redis (see test/setup/global-setup.ts).
export default defineConfig({
  test: {
    globals: true,
    root: './',
    include: ['test/**/*.e2e-spec.ts'],
    globalSetup: ['test/setup/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 20000,
    hookTimeout: 30000,
  },
});
