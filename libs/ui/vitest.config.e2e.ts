import { sharedConfig } from '@tooling/vitest';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  ...sharedConfig,
  test: {
    ...sharedConfig.test,
    include: ['src/**/*.e2e.ts'],
    env: { HOA_ANTIGRAVITY_BETA: 'true', HOA_CURSOR_BETA: 'true' },
  },
});
