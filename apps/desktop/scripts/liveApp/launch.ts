/**
 * Live-app test launcher: starts the `tauri:build:e2e` binary against the scripted mock ACP agent in an isolated run,
 * then cleans the run up when the app exits.
 *
 * Usage: node scripts/liveApp/launch.ts [--scenario=<name>] [--keep]
 *
 * Isolation per run, all under `~/.hoa-test/run-<id>/` (inside the real home because the app's file scope is `$HOME`):
 *  - `HOA_HOME` points the app and its Hub at the run's own home: settings, database, Hub discovery file;
 *  - the run's `settings.json` pins its own free `hubPort` / `devHubPort`, so it never shares a Hub with another run
 *    or with an installed HOA.
 * Cleanup: stop the run's Hub (pid from its discovery file), confirm its port is closed, then delete the run.
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, Socket } from 'node:net';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { assertRemovableRunRoot, liveAppEnv, liveAppRunPaths, liveAppSettings } from './runEnv.ts';

const { values } = parseArgs({
  options: { keep: { default: false, type: 'boolean' }, scenario: { default: 'basic-stream', type: 'string' } },
});

const desktopDir = resolve(dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/u, '$1')), '..', '..');
const repoRoot = resolve(desktopDir, '..', '..');
const binary = join(
  desktopDir,
  'src-tauri',
  'target',
  'debug',
  process.platform === 'win32' ? 'desktop.exe' : 'desktop',
);
const mockEntry = join(repoRoot, 'libs', 'mock-acp-agent', 'src', 'main.ts');
const testRoot = join(homedir(), '.hoa-test');

if (!existsSync(binary)) {
  console.error(`No test build at ${binary}. Run \`pnpm run tauri:build:e2e\` first.`);
  process.exit(1);
}

const freePort = (): Promise<number> =>
  new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      server.close(() => {
        resolvePort(port);
      });
    });
  });

const isListening = (port: number): Promise<boolean> =>
  new Promise(resolveListening => {
    const socket = new Socket();
    socket.once('connect', () => {
      socket.destroy();
      resolveListening(true);
    });
    socket.once('error', () => {
      resolveListening(false);
    });
    socket.connect(port, '127.0.0.1');
  });

const run = liveAppRunPaths(testRoot, randomBytes(4).toString('hex'));
const hubPort = await freePort();
const devHubPort = await freePort();
mkdirSync(run.hoaHome, { recursive: true });
mkdirSync(run.workspace, { recursive: true });
writeFileSync(join(run.hoaHome, 'settings.json'), `${JSON.stringify(liveAppSettings({ devHubPort, hubPort }))}\n`);
spawnSync('git', ['init', '--quiet'], { cwd: run.workspace });
console.log(
  JSON.stringify({ devHubPort, hoaHome: run.hoaHome, hubPort, scenario: values.scenario, workspace: run.workspace }),
);

const app = spawn(binary, [], {
  env: liveAppEnv({ baseEnv: process.env, hoaHome: run.hoaHome, mockEntry, scenario: values.scenario }),
  stdio: 'inherit',
});

type Discovery = { readonly pid: number; readonly port: number };

const isDiscovery = (value: unknown): value is Discovery =>
  typeof value === 'object' &&
  value !== null &&
  'pid' in value &&
  typeof value.pid === 'number' &&
  'port' in value &&
  typeof value.port === 'number';

/** Hub discovery files in the run home (`hub*.json`): the pid and port of each Hub the app started. */
const discoveries = (): Discovery[] =>
  readdirSync(run.hoaHome)
    .filter(name => /^hub.*\.json$/u.test(name))
    .flatMap(name => {
      try {
        const parsed: unknown = JSON.parse(readFileSync(join(run.hoaHome, name), 'utf8'));
        return isDiscovery(parsed) ? [parsed] : [];
      } catch {
        return [];
      }
    });

const delay = (ms: number): Promise<void> =>
  new Promise(done => {
    setTimeout(done, ms);
  });

/** Resolves once nothing listens on `port`, or false after `timeoutMs`. */
const waitUntilClosed = async (port: number, timeoutMs: number): Promise<boolean> => {
  if (!(await isListening(port))) {
    return true;
  }
  if (timeoutMs <= 0) {
    return false;
  }
  await delay(200);
  return await waitUntilClosed(port, timeoutMs - 200);
};

const stopHub = (hub: Discovery): Promise<boolean> => {
  // `/shutdown` only stops a Hub that is not ready, so end this run's own Hub (pid from its discovery file) directly.
  try {
    process.kill(hub.pid);
  } catch {
    // Already gone.
  }
  return waitUntilClosed(hub.port, 10_000);
};

const cleanup = async (): Promise<number> => {
  let failures = 0;
  const stopped = await Promise.all(discoveries().map(stopHub));
  failures += stopped.filter(closed => !closed).length;
  const listening = await Promise.all([hubPort, devHubPort].map(isListening));
  failures += listening.filter(Boolean).length;
  if (values.keep) {
    console.log(`Kept ${run.root}`);
  } else {
    assertRemovableRunRoot(testRoot, run.root);
    rmSync(run.root, { force: true, recursive: true });
    if (existsSync(run.root)) {
      console.error(`${run.root} still exists`);
      failures += 1;
    }
  }
  console.log(failures === 0 ? 'Cleanup verified: Hub stopped, ports closed, run removed.' : 'Cleanup incomplete.');
  return failures;
};

let stopping = false;
const stop = () => {
  if (stopping) {
    return;
  }
  stopping = true;
  if (process.platform === 'win32' && app.pid !== undefined) {
    // No process-tree kill in the app on Windows: end the app and its children here.
    spawnSync('taskkill', ['/PID', String(app.pid), '/T', '/F']);
  } else {
    app.kill('SIGTERM');
  }
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

await new Promise<void>(done => {
  app.once('exit', () => {
    done();
  });
});
process.exit((await cleanup()) === 0 ? 0 : 1);
