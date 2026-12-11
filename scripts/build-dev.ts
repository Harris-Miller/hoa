/**
 * Local development builds: runs a Turborepo task with `HOA_LOCAL_VERSION` set to `X.Y.Z-local.<unix seconds>` (`X.Y.Z` is the
 * latest `v*` release tag, `0.0.0` with none), so every package in the run (the desktop app and the `.vsix` it bundles) is stamped with one version that sorts after
 * any earlier local build. The desktop app then offers to update a `.vsix` installed from an earlier local build.
 * Usage: node scripts/build-dev.ts <turbo run args...>
 */
import { spawnSync } from 'node:child_process';

// Local builds sort above their release (see `compareSemver`), so basing on the latest tag keeps them from reading as behind it.
const tag = spawnSync('git', ['describe', '--tags', '--abbrev=0', '--match', 'v*'], { encoding: 'utf8' });
const base = tag.status === 0 ? tag.stdout.trim().replace(/^v/, '') : '0.0.0';
const version = `${base}-local.${Math.floor(Date.now() / 1000)}`;
console.log(`HOA_LOCAL_VERSION=${version}`);

const { status } = spawnSync('pnpm', ['exec', 'turbo', 'run', ...process.argv.slice(2)], {
  env: { ...process.env, HOA_LOCAL_VERSION: version },
  shell: process.platform === 'win32',
  stdio: 'inherit',
});
process.exit(status ?? 1);
