// Package the `.vsix` with this package's `version` (`0.0.0` in dev; release CI sets the computed version before it
// packages). `--dev` (`package:dev`) packages the separate development extension, stamped `HOA_LOCAL_VERSION`, from a
// staged copy so `package.json` is never touched. The desktop apps bundle the output.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { devManifest } from './devManifest.mjs';

const root = resolve(import.meta.dirname, '..');
const run = (command, args, cwd, shell = process.platform === 'win32') =>
  spawnSync(command, args, { cwd, shell, stdio: 'inherit' }).status ?? 1;

const packageDev = () => {
  const version = process.env.HOA_LOCAL_VERSION;
  if (!version) {
    console.error('HOA_LOCAL_VERSION is not set: run `pnpm run tauri:build:dev` from the repo root.');
    return 1;
  }
  const built = run('pnpm', ['run', 'build:dev'], root);
  if (built !== 0) {
    return built;
  }
  const staging = mkdtempSync(join(tmpdir(), 'hoa-vscode-dev-'));
  try {
    for (const entry of ['dist', 'hub', 'resources', 'README.md', 'LICENSE', '.vscodeignore']) {
      if (existsSync(join(root, entry))) {
        cpSync(join(root, entry), join(staging, entry), { recursive: true });
      }
    }
    const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    writeFileSync(join(staging, 'package.json'), JSON.stringify(devManifest(manifest, version), null, 2));
    // The staging folder has no `node_modules`, so run this package's `vsce` by path.
    const vsce = join(dirname(createRequire(import.meta.url).resolve('@vscode/vsce/package.json')), 'vsce');
    return run(
      process.execPath,
      [vsce, 'package', '--no-dependencies', '--out', join(root, 'hoa-vscode-dev.vsix')],
      staging,
      false,
    );
  } finally {
    rmSync(staging, { force: true, recursive: true });
  }
};

process.exit(
  process.argv.includes('--dev')
    ? packageDev()
    : run('pnpm', ['exec', 'vsce', 'package', '--no-dependencies', '--out', 'hoa-vscode.vsix'], root),
);
