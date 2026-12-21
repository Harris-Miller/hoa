import { sharedConfig } from '@tooling/vitest';
import { defineConfig, mergeConfig } from 'vitest/config';

export default mergeConfig(
  sharedConfig,
  defineConfig({ test: { include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts'] } }),
);
