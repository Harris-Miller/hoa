// Fetches the Bundled Node (see ADR 0028) for a Rust target triple into `src-tauri/`:
//   binaries/node-<triple>[.exe]  the Tauri sidecar (`bundle.externalBin`)
//   bundled-npm/                  npm from the same Node distribution (a Tauri resource)
// Usage: node scripts/fetch-bundled-node.mjs [--target <rust-triple>]   (default: the host triple from `rustc -vV`)
// Idempotent: a marker file records the fetched version and triple. Built-ins only, no dependencies.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BUNDLED_NODE_VERSION = '26.15.0';

const PLATFORMS = {
  'aarch64-apple-darwin': { dist: 'darwin-arm64', ext: 'tar.gz', npm: 'lib/node_modules/npm', exe: 'bin/node' },
  'x86_64-apple-darwin': { dist: 'darwin-x64', ext: 'tar.gz', npm: 'lib/node_modules/npm', exe: 'bin/node' },
  'x86_64-pc-windows-msvc': { dist: 'win-x64', ext: 'zip', npm: 'node_modules/npm', exe: 'node.exe' },
};

const run = (cmd, args) => {
  const { status, stdout } = spawnSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
  if (status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} failed (${status})`);
  }
  return stdout;
};

const argIndex = process.argv.indexOf('--target');
const triple = argIndex === -1 ? /^host: (.+)$/m.exec(run('rustc', ['-vV']))?.[1] : process.argv[argIndex + 1];
const platform = PLATFORMS[triple];
if (platform === undefined) {
  console.error(`No Bundled Node for target "${triple}". Supported: ${Object.keys(PLATFORMS).join(', ')}`);
  process.exit(1);
}

const tauriDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'src-tauri');
const nodeOut = join(tauriDir, 'binaries', `node-${triple}${platform.exe.endsWith('.exe') ? '.exe' : ''}`);
const npmOut = join(tauriDir, 'bundled-npm');
const marker = join(tauriDir, 'binaries', '.bundled-node-version');
const stamp = `${BUNDLED_NODE_VERSION} ${triple}`;

if (
  existsSync(nodeOut) &&
  existsSync(join(npmOut, 'bin', 'npm-cli.js')) &&
  existsSync(marker) &&
  readFileSync(marker, 'utf8') === stamp
) {
  console.log(`Bundled Node ${stamp} already present.`);
  process.exit(0);
}

const base = `https://nodejs.org/dist/v${BUNDLED_NODE_VERSION}`;
const archiveName = `node-v${BUNDLED_NODE_VERSION}-${platform.dist}.${platform.ext}`;
const get = async url => {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`GET ${url} -> ${response.status}`);
  }
  return Buffer.from(await response.arrayBuffer());
};

const sums = (await get(`${base}/SHASUMS256.txt`)).toString('utf8');
const expected = sums
  .split('\n')
  .map(line => line.trim().split(/\s+/))
  .find(([, name]) => name === archiveName)?.[0];
if (expected === undefined) {
  throw new Error(`${archiveName} is not listed in SHASUMS256.txt`);
}
console.log(`Downloading ${archiveName}`);
const archive = await get(`${base}/${archiveName}`);
const actual = createHash('sha256').update(archive).digest('hex');
if (actual !== expected) {
  throw new Error(`SHA-256 mismatch for ${archiveName}: expected ${expected}, got ${actual}`);
}

const work = mkdtempSync(join(tmpdir(), 'hoa-node-'));
try {
  const archivePath = join(work, archiveName);
  writeFileSync(archivePath, archive);
  // Only bsdtar extracts the Windows zip. On Windows, `tar` on PATH can be Git's GNU tar (CI runners), so use the
  // system bsdtar (Windows 10+) by full path.
  const tar =
    process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  run(tar, ['-xf', archivePath, '-C', work]);
  const root = join(work, archiveName.replace(`.${platform.ext}`, ''));

  mkdirSync(dirname(nodeOut), { recursive: true });
  cpSync(join(root, platform.exe), nodeOut);
  chmodSync(nodeOut, 0o755);
  rmSync(npmOut, { force: true, recursive: true });
  cpSync(join(root, platform.npm), npmOut, { recursive: true });
  writeFileSync(marker, stamp);
  console.log(`Bundled Node ${stamp} ready.`);
} finally {
  rmSync(work, { force: true, recursive: true });
}
