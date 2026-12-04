// Package the `.vsix` with this package's `version` (`0.0.0` in dev; release CI sets the computed version before it
// packages). `--dev` (`package:dev`) stamps `HOA_LOCAL_VERSION` instead, without touching `package.json`. The desktop
// app bundles the output as `hoa-vscode.vsix`.
import { spawnSync } from 'node:child_process';

const version = process.env.HOA_LOCAL_VERSION;
const dev = process.argv.includes('--dev');
if (dev && !version) {
  console.error('HOA_LOCAL_VERSION is not set: run `pnpm run tauri:build:dev` from the repo root.');
  process.exit(1);
}

const { status } = spawnSync(
  'pnpm',
  [
    'exec',
    'vsce',
    'package',
    ...(dev ? [version, '--no-update-package-json', '--no-git-tag-version'] : []),
    '--no-dependencies',
    '--out',
    'hoa-vscode.vsix',
  ],
  { shell: process.platform === 'win32', stdio: 'inherit' },
);
process.exit(status ?? 1);
