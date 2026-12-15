import { defineConfig } from 'oxfmt';

export default defineConfig({
  arrowParens: 'avoid',
  printWidth: 120,
  singleQuote: true,
  sortImports: true,
  ignorePatterns: [
    '.agents/skills/**',
    '.claude/skills/**',
    'apps/desktop/src/routeTree.gen.ts',
    '**/.vitepress/cache/**',
  ],
});
