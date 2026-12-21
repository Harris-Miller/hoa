// `tauri:build:e2e`: a debug build of the desktop app for live-app testing with the scripted mock ACP agent
// (`pnpm run tauri:e2e`). Differences from a release build, all compile-time:
//  - the frontend is built with `vite --mode e2e`, which bakes in `HOA_MOCK_ACP` (the `mock-acp` launch target);
//  - Cargo's debug profile compiles in the MCP bridge (`cfg(debug_assertions)`), the agent automation hook;
//  - its own bundle identifier and product name, so app data stays apart from an installed HOA, and its windows get a
//    per-run WebView profile (see below), so localStorage is not shared between runs either;
//  - no bundle, installer, updater artifacts or VS Code extension: the binary is `src-tauri/target/debug/desktop`.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// The base config's windows, deferred (`create: false`): `create_isolated_windows` in `src-tauri/src/lib.rs` builds them
// with a WebView profile per `HOA_HOME`, so each run gets its own localStorage rather than sharing `com.hoa.e2e`'s.
const baseConfig = JSON.parse(readFileSync(resolve(import.meta.dirname, '..', 'src-tauri', 'tauri.conf.json'), 'utf8'));
const windows = baseConfig.app.windows.map(window => ({ ...window, create: false }));

// A config file rather than an inline JSON argument, which Windows shell quoting would mangle.
const config = join(mkdtempSync(join(tmpdir(), 'hoa-tauri-e2e-')), 'tauri.e2e.conf.json');
writeFileSync(
  config,
  JSON.stringify({
    app: { windows },
    build: { beforeBuildCommand: 'pnpm build:e2e' },
    bundle: { createUpdaterArtifacts: false },
    identifier: 'com.hoa.e2e',
    productName: 'HOA E2E',
  }),
);

const { status } = spawnSync('pnpm', ['exec', 'tauri', 'build', '--debug', '--no-bundle', '--config', config], {
  shell: process.platform === 'win32',
  stdio: 'inherit',
});
process.exit(status ?? 1);
