import { sharedConfig } from '@tooling/vitest';
import { defineConfig, mergeConfig } from 'vitest/config';

/** Beta launch targets enabled in unit tests (mirrors app .env.development). */
export default mergeConfig(
  sharedConfig,
  defineConfig({
    test: {
      include: ['src/**/*.test.{ts,tsx}'],
      env: {
        HOA_ANTIGRAVITY_BETA: 'true',
        HOA_CURSOR_BETA: 'true',
        HOA_MOCK_ACP: 'true',
      },
    },
  }),
);
