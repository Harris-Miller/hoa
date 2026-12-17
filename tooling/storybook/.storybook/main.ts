import type { StorybookConfig } from '@storybook/react-vite';
import tailwindcss from '@tailwindcss/vite';
import { mergeConfig } from 'vite';

// Any `*.stories.tsx` under `apps/*/src` or `libs/*/src` is picked up; no config edit needed.
const config: StorybookConfig = {
  stories: ['../../../apps/*/src/**/*.stories.tsx', '../../../libs/*/src/**/*.stories.tsx'],
  framework: '@storybook/react-vite',
  core: { disableTelemetry: true },
  viteFinal: base => mergeConfig(base, { plugins: [tailwindcss()] }),
};

export default config;
