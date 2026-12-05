import { base, node, react, vitest } from '@tooling/oxlint';
import { defineConfig } from 'oxlint';

export default defineConfig({
  categories: { correctness: 'off' },
  ignorePatterns: [
    '.repos/**',
    'dist/**',
    'graphify-out/**',
    '.agents/**',
    'coverage/**',
    'src-tauri/**',
    'src/routeTree.gen.ts',
  ],
  overrides: [...base(), react(), node(), vitest()],
});
