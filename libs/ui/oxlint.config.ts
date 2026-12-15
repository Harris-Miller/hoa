import { base, react, vitest } from '@tooling/oxlint';
import { defineConfig } from 'oxlint';

export default defineConfig({
  categories: { correctness: 'off' },
  ignorePatterns: ['.repos/**', 'dist/**', 'graphify-out/**', '.agents/**', 'coverage/**'],
  overrides: [...base(), react(), vitest()],
});
