/**
 * Local development builds: runs a Turborepo task with `HOA_LOCAL_VERSION` set to `0.0.0-local.<unix seconds>`, so
 * every package in the run (the desktop app and the `.vsix` it bundles) is stamped with one version that sorts after
 * any earlier local build. The desktop app then offers to update a `.vsix` installed from an earlier local build.
 * Usage: node scripts/build-dev.ts <turbo run args...>
 */
import { spawnSync } from 'node:child_process';

const version = `0.0.0-local.${Math.floor(Date.now() / 1000)}`;
console.log(`HOA_LOCAL_VERSION=${version}`);

const { status } = spawnSync('pnpm', ['exec', 'turbo', 'run', ...process.argv.slice(2)], {
  env: { ...process.env, HOA_LOCAL_VERSION: version },
  shell: process.platform === 'win32',
  stdio: 'inherit',
});
process.exit(status ?? 1);
