import type { StorybookConfig } from '@storybook/react-vite';
import tailwindcss from '@tailwindcss/vite';
import { mergeConfig } from 'vite';

// Any `*.stories.tsx` under `apps/*/src` or `libs/*/src` is picked up; no config edit needed.
const config: StorybookConfig = {
  stories: ['../../../apps/*/src/**/*.stories.tsx', '../../../libs/*/src/**/*.stories.tsx'],
  framework: '@storybook/react-vite',
  core: { disableTelemetry: true },
  viteFinal: base =>
    mergeConfig(base, {
      // `libs/ui` reads these at module load; the apps inject them through their own Vite `define`.
      define: {
        'process.env.HOA_ANTIGRAVITY_BETA': JSON.stringify(''),
        'process.env.HOA_APP_VERSION': JSON.stringify('storybook'),
        'process.env.HOA_BUILD_TARGET': JSON.stringify('dev'),
        'process.env.HOA_CURSOR_BETA': JSON.stringify(''),
        'process.env.HOA_MOCK_ACP': JSON.stringify(''),
        'process.env.HOA_DEV_BRANCH': JSON.stringify(''),
        'process.env.POSTHOG_PROJECT_TOKEN': JSON.stringify(''),
      },
      plugins: [tailwindcss()],
    }),
  addons: ['@storybook/addon-mcp'],
};

export default config;
