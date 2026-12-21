// `tauri:build:e2e`: a debug build of the desktop app for live-app testing with the scripted mock ACP agent
// (`pnpm run tauri:e2e`). Differences from a release build, all compile-time:
//  - the frontend is built with `vite --mode e2e`, which bakes in `HOA_MOCK_ACP` (the `mock-acp` launch target);
//  - Cargo's debug profile compiles in the MCP bridge (`cfg(debug_assertions)`), the agent automation hook;
//  - its own bundle identifier and product name, so app data and window state stay apart from an installed HOA;
//  - no bundle, installer, updater artifacts or VS Code extension: the binary is `src-tauri/target/debug/desktop`.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// A config file rather than an inline JSON argument, which Windows shell quoting would mangle.
const config = join(mkdtempSync(join(tmpdir(), 'hoa-tauri-e2e-')), 'tauri.e2e.conf.json');
writeFileSync(
  config,
  JSON.stringify({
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
