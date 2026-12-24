// `tauri:build:dev`: HOA Dev, a separate app that installs beside HOA (`tauri.dev.bundle.conf.json`): debug Rust, the
// frontend built in development mode, stamped with `HOA_LOCAL_VERSION` (set by the root `pnpm run tauri:build:dev`,
// shared with the bundled `.vsix`). Its own Cargo target directory keeps it apart from `tauri dev` and the e2e build.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const version = process.env.HOA_LOCAL_VERSION;
if (!version) {
  console.error('HOA_LOCAL_VERSION is not set: run `pnpm run tauri:build:dev` from the repo root.');
  process.exit(1);
}

// A config file rather than an inline JSON argument, which Windows shell quoting would mangle.
const configDir = mkdtempSync(join(tmpdir(), 'hoa-tauri-'));
let status;
try {
  const config = join(configDir, 'tauri.dev.conf.json');
  writeFileSync(config, JSON.stringify({ build: { beforeBuildCommand: 'pnpm build:dev' }, version }));
  ({ status } = spawnSync(
    'pnpm',
    ['exec', 'tauri', 'build', '--debug', '--config', 'src-tauri/tauri.dev.bundle.conf.json', '--config', config],
    {
      env: { ...process.env, CARGO_TARGET_DIR: resolve(import.meta.dirname, '..', 'src-tauri', 'target-dev') },
      shell: process.platform === 'win32',
      stdio: 'inherit',
    },
  ));
} finally {
  rmSync(configDir, { force: true, recursive: true });
}
process.exit(status ?? 1);
