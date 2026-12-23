import { defineConfig } from 'oxlint';

import { categories, ignorePatterns, overrides } from '../../oxlint.config.ts';

export default defineConfig({
  categories,
  ignorePatterns: [...ignorePatterns, 'src/**/__tests__/**'],
  overrides: [
    ...overrides,
    {
      files: ['src/webview/**/*.{ts,tsx}'],
      globals: { acquireVsCodeApi: 'readonly' },
      rules: {
        'eslint/no-restricted-imports': [
          'error',
          {
            paths: [
              {
                name: 'vscode',
                message:
                  'The vscode module is Extension Host only. Use acquireVsCodeApi() + postMessage in the webview.',
              },
            ],
          },
        ],
      },
    },
  ],
});
