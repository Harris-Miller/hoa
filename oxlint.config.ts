import type { OxlintOverride } from 'oxlint';
import { defineConfig } from 'oxlint';
import {
  ecmaRules,
  jsTsFilesAll,
  jsTsFilesNode,
  nodeRules,
  reactRules,
  testFiles,
  tsFiles,
  typescriptRules,
  vitestRules,
} from 'oxlint-config-harris';

/** Shared by the package configs that add rules of their own: a nested config replaces this one, it does not merge. */
export const overrides: OxlintOverride[] = [
  {
    files: jsTsFilesAll,
    plugins: ['eslint', 'import', 'oxc', 'promise'],
    rules: {
      ...ecmaRules,
      'eslint/func-names': 'off',
      'eslint/max-classes-per-file': 'off',
      'eslint/no-console': 'off',
    },
  },
  {
    files: tsFiles,
    plugins: ['typescript'],
    rules: {
      ...typescriptRules,
      'typescript/consistent-return': 'off',
      // Without `noUncheckedIndexedAccess` it flags every `=== undefined` check on a Record / array / regex index.
      // TODO: come back and look at this and add `noUncheckedIndexedAccess` to `tsconfig.base.json`
      'typescript/no-unnecessary-condition': 'off',
      // this will be changes to this upstream, remove once done
      'typescript/switch-exhaustiveness-check': [
        'error',
        { considerDefaultExhaustiveForUnions: true, requireDefaultForNonUnion: true },
      ],
      'typescript/explicit-module-boundary-types': 'off',
    },
  },
  {
    files: jsTsFilesAll,
    plugins: ['react', 'jsx-a11y'],
    env: { browser: true },
    rules: {
      ...reactRules,
      'jsx-a11y/prefer-tag-over-role': 'off',
      'react/incompatible-library': 'off',
      'react/only-export-components': ['error', { allowConstantExport: true }],
      'react/preserve-manual-memoization': 'off',
    },
  },
  {
    files: jsTsFilesNode,
    plugins: ['node'],
    env: { node: true },
    rules: nodeRules,
  },
  {
    files: testFiles,
    plugins: ['vitest'],
    env: { vitest: true },
    rules: {
      ...vitestRules,
      'vitest/expect-expect': 'off',
      'vitest/require-mock-type-parameters': 'off',
      'vitest/require-top-level-describe': 'off',
    },
  },
];

export const categories = { correctness: 'off' } as const;

export const ignorePatterns = [
  '**/.repos/**',
  '**/dist/**',
  '**/graphify-out/**',
  '**/.agents/**',
  '**/coverage/**',
  '**/storybook-static/**',
  '**/.vitepress/cache/**',
];

export default defineConfig({
  options: { denyWarnings: true, typeAware: true, reportUnusedDisableDirectives: 'error' },
  categories,
  ignorePatterns: [...ignorePatterns, 'apps/desktop/src-tauri/**', 'apps/desktop/src/routeTree.gen.ts'],
  overrides: [
    ...overrides,
    { files: ['libs/context-services-vscode-webview/src/**/*.{ts,tsx}'], globals: { acquireVsCodeApi: 'readonly' } },
  ],
});
