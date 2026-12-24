import { defineConfig } from 'vitest/config';

import config from './vitest.config.ts';

export default defineConfig({
  ...config,
  test: { ...config.test, include: ['src/**/*.e2e.ts'], hookTimeout: 60_000, testTimeout: 60_000 },
});
