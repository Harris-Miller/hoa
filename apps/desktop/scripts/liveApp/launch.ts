/**
 * Live-app test launcher: starts the `tauri:build:e2e` binary against the scripted mock ACP agent in an isolated run,
 * then cleans the run up when the app exits.
 *
 * Usage: node scripts/liveApp/launch.ts [--scenario=<name>] [--keep]
 *
 * Isolation per run, all under `~/.hoa-test/run-<id>/` (inside the real home because the app's file scope is `$HOME`):
 *  - `HOA_HOME` points the app and its Hub at the run's own home: settings, database, Hub discovery file;
 *  - the run's `settings.json` pins its own free `hubPort` / `devHubPort`, so it never shares a Hub with another run
 *    or with an installed HOA;
 *  - the app's WebView storage (localStorage, IndexedDB) is a per-run profile keyed by `HOA_HOME` (see
 *    `create_isolated_windows` in `src-tauri/src/lib.rs`), so UI state does not leak between runs.
 * Both ports are reserved together (distinct) and released just before the app starts. A port can still be taken in
 * that window, and the app would then attach to the other Hub, so the launcher watches for a pinned port that
 * something listens on without a discovery file in the run home, and ends the run as failed if it sees one.
 * Cleanup: stop the run's Hub (pid from its discovery file), confirm its port is closed, then delete the run.
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, Socket } from 'node:net';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import {
  assertRemovableRunRoot,
  liveAppEnv,
  liveAppRunPaths,
  liveAppSettings,
  treeKillCommand,
  unownedListeningPorts,
} from './runEnv.ts';

const { values } = parseArgs({
  options: { keep: { default: false, type: 'boolean' }, scenario: { default: 'basic-stream', type: 'string' } },
});

const desktopDir = resolve(import.meta.dirname, '..', '..');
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

/** Two distinct free ports, both held open until `release`, so neither the OS nor the other can hand out the same one. */
const reservePorts = async (): Promise<{ ports: [number, number]; release: () => Promise<void> }> => {
  const open = (): Promise<{ port: number; close: () => Promise<void> }> =>
    new Promise((resolveServer, reject) => {
      const server = createServer();
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        resolveServer({
          close: () =>
            new Promise(done => {
              server.close(() => {
                done();
              });
            }),
          port: typeof address === 'object' && address !== null ? address.port : 0,
        });
      });
    });
  const [first, second] = await Promise.all([open(), open()]);
  return {
    ports: [first.port, second.port],
    release: async () => {
      await Promise.all([first.close(), second.close()]);
    },
  };
};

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
const reserved = await reservePorts();
const [hubPort, devHubPort] = reserved.ports;
mkdirSync(run.hoaHome, { recursive: true });
mkdirSync(run.workspace, { recursive: true });
writeFileSync(join(run.hoaHome, 'settings.json'), `${JSON.stringify(liveAppSettings({ devHubPort, hubPort }))}\n`);
spawnSync('git', ['init', '--quiet'], { cwd: run.workspace });
console.log(
  JSON.stringify({ devHubPort, hoaHome: run.hoaHome, hubPort, scenario: values.scenario, workspace: run.workspace }),
);

await reserved.release();
if ((await Promise.all([hubPort, devHubPort].map(isListening))).some(Boolean)) {
  console.error('A reserved port was taken before the app started. Run again.');
  rmSync(run.root, { force: true, recursive: true });
  process.exit(1);
}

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

/** Ends `pid` (and, on Windows, its children). False if the Windows `taskkill` itself failed. */
const killTree = (pid: number): boolean => {
  const tree = treeKillCommand(process.platform, pid);
  if (tree !== undefined) {
    const { status } = spawnSync(tree.command, tree.args);
    return status === 0;
  }
  try {
    process.kill(pid);
  } catch {
    // Already gone.
  }
  return true;
};

const stopHub = (hub: Discovery): Promise<boolean> => {
  // `/shutdown` only stops a Hub that is not ready, so end this run's own Hub (pid from its discovery file) directly.
  // Only a Hub on this run's pinned ports: nothing else's pid is ever signalled.
  if (hub.port !== hubPort && hub.port !== devHubPort) {
    return Promise.resolve(true);
  }
  if (!killTree(hub.pid)) {
    console.error(`taskkill failed for Hub pid ${hub.pid}`);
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
let collided = false;
const stop = () => {
  if (stopping) {
    return;
  }
  stopping = true;
  if (process.platform === 'win32' && app.pid !== undefined) {
    // No process-tree kill in the app on Windows: end the app and its children here.
    if (!killTree(app.pid)) {
      console.error(`taskkill failed for app pid ${app.pid}`);
    }
  } else {
    app.kill('SIGTERM');
  }
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

// Ownership watch: a pinned port something listens on, with no discovery file in this run's home, is another Hub (or
// process) the app attached to. End the run rather than test against shared state.
let watching = false;
let previousUnowned = '';
const check = async () => {
  const listening = (
    await Promise.all([hubPort, devHubPort].map(async port => ((await isListening(port)) ? [port] : [])))
  ).flat();
  const unowned = unownedListeningPorts({
    discoveredPorts: discoveries().map(hub => hub.port),
    listeningPorts: listening,
    pinnedPorts: [hubPort, devHubPort],
  });
  // Twice in a row: a Hub binds its port a moment before it writes its discovery file.
  const seen = unowned.join(',');
  const confirmed = unowned.length > 0 && seen === previousUnowned;
  previousUnowned = seen;
  if (confirmed && !stopping) {
    console.error(`Port collision: ${seen} taken by another process. Run is not isolated; stopping.`);
    collided = true;
    stop();
  }
};
const watch = setInterval(() => {
  if (watching || stopping) {
    return;
  }
  watching = true;
  check()
    .catch((error: unknown) => {
      console.error('Ownership check failed', error);
    })
    .finally(() => {
      watching = false;
    })
    .catch(() => undefined);
}, 500);

await new Promise<void>(done => {
  app.once('exit', () => {
    done();
  });
});
clearInterval(watch);
const failures = await cleanup();
process.exit(failures === 0 && !collided ? 0 : 1);
