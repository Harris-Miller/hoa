import { defineConfig } from 'oxlint';

import { categories, ignorePatterns, overrides } from '../../oxlint.config.ts';

export default defineConfig({
  categories,
  ignorePatterns,
  overrides: [
    ...overrides,
    // Ambient declarations must stay scripts, not modules.
    { files: ['**/*.d.ts'], plugins: ['import'], rules: { 'import/unambiguous': 'off' } },
  ],
});
