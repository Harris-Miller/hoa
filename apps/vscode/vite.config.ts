import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

import { WEBVIEW_VITE_ORIGIN, WEBVIEW_VITE_PORT } from './src/webviewDevServer.ts';

const rootDir = path.dirname(fileURLToPath(import.meta.url));
// `HOA_LOCAL_VERSION` from a local dev build (`tauri:build:dev`, `vscode:build:dev`), else this app's `package.json`
// version: `0.0.0` in git; release CI sets the computed version before it builds.
const appVersion =
  process.env.HOA_LOCAL_VERSION ??
  (JSON.parse(readFileSync(path.join(rootDir, 'package.json'), 'utf8')) as { version?: string }).version;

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
    build: {
      emptyOutDir: !process.argv.includes('--watch'),
      lib: {
        entry: path.join(rootDir, 'src/webview/index.tsx'),
        fileName: () => 'main.js',
        formats: ['es'],
        name: 'HoaWebview',
      },
      minify: mode === 'production',
      outDir: 'dist/webview',
      rolldownOptions: {
        output: {
          // Keep CSS name stable so sidebarViewProvider can link it.
          assetFileNames: 'main[extname]',
        },
      },
      sourcemap: true,
    },
    define: {
      'process.env.HOA_ANTIGRAVITY_BETA': JSON.stringify(env.HOA_ANTIGRAVITY_BETA || ''),
      'process.env.HOA_APP_VERSION': JSON.stringify(appVersion ?? 'unknown'),
      'process.env.HOA_BUILD_TARGET': JSON.stringify(mode === 'development' ? 'dev' : 'prod'),
      'process.env.HOA_CURSOR_BETA': JSON.stringify(env.HOA_CURSOR_BETA || ''),
      'process.env.HOA_MOCK_ACP': JSON.stringify(''),
      'process.env.HOA_DEV_BRANCH': JSON.stringify(branch),
      'process.env.POSTHOG_PROJECT_TOKEN': JSON.stringify(
        mode === 'development' ? env.POSTHOG_PROJECT_TOKEN || '' : '',
      ),
      'process.env.NODE_ENV': JSON.stringify(mode),
    },
    // Prebundle at server start so the first webview client does not trigger
    // "optimized dependencies changed. reloading" — that full reload wipes VS Code's
    // document.write into fake.html and leaves a blank sidebar.
    optimizeDeps: {
      entries: ['src/webview/index.tsx'],
    },
    plugins: [react(), tailwindcss()],
    server: {
      cors: true,
      origin: WEBVIEW_VITE_ORIGIN,
      port: WEBVIEW_VITE_PORT,
      strictPort: true,
    },
  };
});
