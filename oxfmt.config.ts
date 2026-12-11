import { defineConfig } from 'oxfmt';

export default defineConfig({
  arrowParens: 'avoid',
  printWidth: 120,
  singleQuote: true,
  sortImports: true,
  ignorePatterns: [
    '.agents/skills/**',
    '.claude/skills/**',
    'libs/ui/src/ui/shadcn/**',
    'libs/ui/src/ui/shadcn-io/**',
    'apps/desktop/src/routeTree.gen.ts',
    '**/.vitepress/cache/**',
  ],
});
