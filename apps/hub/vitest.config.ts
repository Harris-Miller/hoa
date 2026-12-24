import { sharedConfig } from '@tooling/vitest';
import { defineConfig } from 'vitest/config';

/** Beta launch targets enabled in Harness unit tests (mirrors `@lib/ui`). */
export default defineConfig({
  ...sharedConfig,
  test: { ...sharedConfig.test, env: { HOA_CURSOR_BETA: 'true', HOA_MOCK_ACP: 'true' } },
});
