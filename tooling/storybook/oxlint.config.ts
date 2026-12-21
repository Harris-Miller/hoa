import { base, node, react } from '@tooling/oxlint';
import { defineConfig } from 'oxlint';

export default defineConfig({
  categories: { correctness: 'off' },
  ignorePatterns: ['.repos/**', 'dist/**', 'graphify-out/**', '.agents/**', 'storybook-static/**'],
  overrides: [...base(), node(), react()],
});
