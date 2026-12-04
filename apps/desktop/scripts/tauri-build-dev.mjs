// `tauri:build:dev`: `tauri:build` with the frontend built in development mode and the app stamped with
// `HOA_LOCAL_VERSION` (set by the root `pnpm run tauri:build:dev`, shared with the bundled `.vsix`).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const version = process.env.HOA_LOCAL_VERSION;
if (!version) {
  console.error('HOA_LOCAL_VERSION is not set: run `pnpm run tauri:build:dev` from the repo root.');
  process.exit(1);
}

// A config file rather than an inline JSON argument, which Windows shell quoting would mangle.
const devConfig = join(mkdtempSync(join(tmpdir(), 'hoa-tauri-')), 'tauri.dev.conf.json');
writeFileSync(devConfig, JSON.stringify({ build: { beforeBuildCommand: 'pnpm build:dev' }, version }));

const { status } = spawnSync(
  'pnpm',
  ['exec', 'tauri', 'build', '--config', 'src-tauri/tauri.bundle.conf.json', '--config', devConfig],
  { shell: process.platform === 'win32', stdio: 'inherit' },
);
process.exit(status ?? 1);
