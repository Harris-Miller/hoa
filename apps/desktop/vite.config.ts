import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { makePaintBootstrapScript } from '@lib/ui/paint-bootstrap';
import tailwindcss from '@tailwindcss/vite';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

import { THEME_PAINT_COLORS } from '../../libs/ui/src/theme/paletteColors.ts';

const rootDir = path.dirname(fileURLToPath(import.meta.url));
// `HOA_LOCAL_VERSION` from a local dev build (`tauri:build:dev`, `vscode:build:dev`), else this app's `package.json`
// version: `0.0.0` in git; release CI sets the computed version before it builds.
const appVersion =
  process.env.HOA_LOCAL_VERSION ??
  (JSON.parse(readFileSync(path.join(rootDir, 'package.json'), 'utf8')) as { version?: string }).version;
const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, rootDir, '');
  const branch =
    command === 'serve'
      ? execFileSync('git', ['branch', '--show-current'], { cwd: rootDir, encoding: 'utf8' }).trim()
      : '';
  if (command === 'serve' && branch === '') {
    throw new Error('Live development requires a Git branch; detached HEAD is not supported.');
  }
  return {
    // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
    //
    // 1. prevent Vite from obscuring rust errors
    clearScreen: false,

    define: {
      'process.env.HOA_ANTIGRAVITY_BETA': JSON.stringify(env.HOA_ANTIGRAVITY_BETA || ''),
      'process.env.HOA_APP_VERSION': JSON.stringify(appVersion ?? 'unknown'),
      'process.env.HOA_BUILD_TARGET': JSON.stringify(mode === 'development' ? 'dev' : 'prod'),
      'process.env.HOA_CURSOR_BETA': JSON.stringify(env.HOA_CURSOR_BETA || ''),
      // Test-only mock ACP launch target: on only in `--mode e2e` (`tauri:build:e2e`), never from a shell variable, so
      // no release or dev build can pick it up by accident.
      'process.env.HOA_MOCK_ACP': JSON.stringify(mode === 'e2e' ? 'true' : ''),
      'process.env.HOA_DEV_BRANCH': JSON.stringify(branch),
      'process.env.POSTHOG_PROJECT_TOKEN': JSON.stringify(
        mode === 'development' ? env.POSTHOG_PROJECT_TOKEN || '' : '',
      ),
    },

    // TanStack Router must precede React so route modules get HMR instead of Fast Refresh rejecting `Route`
    plugins: [
      {
        name: 'theme-paint',
        transformIndexHtml: () => [
          {
            tag: 'script',
            children: makePaintBootstrapScript(JSON.stringify(THEME_PAINT_COLORS)),
            injectTo: 'head-prepend',
          },
        ],
      },
      tanstackRouter({ autoCodeSplitting: true, target: 'react' }),
      react(),
      tailwindcss(),
    ],
    // 2. tauri expects a fixed port, fail if that port is not available
    server: {
      hmr:
        host != null
          ? {
              host,
              port: 1421,
              protocol: 'ws',
            }
          : undefined,
      host: host ?? false,
      port: 1420,
      strictPort: true,
      watch: {
        // 3. tell Vite to ignore watching `src-tauri` and the ACP adapter resource tree
        ignored: ['**/src-tauri/**'],
      },
    },
  };
});
