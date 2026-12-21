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
 * Cleanup: stop the run's Hub (pid from its discovery file), confirm its port is closed, then delete the run. A launcher
 * that crashed leaves its run behind (marked by `launcher.pid`); the next launch sweeps those the same way.
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, Socket } from 'node:net';
import { homedir, release } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import {
  assertRemovableRunRoot,
  isRunDirName,
  LAUNCHER_PID_FILE,
  liveAppEnv,
  liveAppRunPaths,
  liveAppSettings,
  treeKillCommand,
  unownedListeningPorts,
  webviewIsolationSupported,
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

if (!webviewIsolationSupported(process.platform, release())) {
  console.error(
    'Live-app runs need macOS 14+: older macOS shares WebView storage between runs, so they are not isolated.',
  );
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
writeFileSync(join(run.root, LAUNCHER_PID_FILE), String(process.pid));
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

type Discovery = { readonly pid: number; readonly port: number };

const isDiscovery = (value: unknown): value is Discovery =>
  typeof value === 'object' &&
  value !== null &&
  'pid' in value &&
  typeof value.pid === 'number' &&
  'port' in value &&
  typeof value.port === 'number';

/** Hub discovery files in `hoaHome` (`hub*.json`): the pid and port of each Hub the app started. */
const discoveriesIn = (hoaHome: string): Discovery[] =>
  (existsSync(hoaHome) ? readdirSync(hoaHome) : [])
    .filter(name => /^hub.*\.json$/u.test(name))
    .flatMap(name => {
      try {
        const parsed: unknown = JSON.parse(readFileSync(join(hoaHome, name), 'utf8'));
        return isDiscovery(parsed) ? [parsed] : [];
      } catch {
        return [];
      }
    });

const discoveries = (): Discovery[] => discoveriesIn(run.hoaHome);

const readFileSyncOrEmpty = (path: string): string => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
};

/** The `hubPort` / `devHubPort` a run's `settings.json` pinned. */
const readPinnedPorts = (hoaHome: string): number[] => {
  try {
    const settings: unknown = JSON.parse(readFileSyncOrEmpty(join(hoaHome, 'settings.json')));
    return typeof settings === 'object' && settings !== null
      ? ['hubPort', 'devHubPort'].flatMap(key => {
          const port: unknown = (settings as Record<string, unknown>)[key];
          return typeof port === 'number' ? [port] : [];
        })
      : [];
  } catch {
    return [];
  }
};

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

const pidAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but is not ours to signal.
    return error instanceof Error && 'code' in error && error.code === 'EPERM';
  }
};

/**
 * Removes the runs earlier launchers crashed out of (a `run-*` whose `launcher.pid` is not a live process): stops their
 * Hub, which only ever listens on that run's own pinned ports, then deletes the run. Returns what it could not clean.
 */
const sweepStaleRuns = async (): Promise<string[]> => {
  const isStale = (root: string): boolean => {
    const pid = Number.parseInt(readFileSyncOrEmpty(join(root, LAUNCHER_PID_FILE)), 10);
    return root !== run.root && !Number.isNaN(pid) && !pidAlive(pid);
  };
  const sweepOne = async (root: string): Promise<string | undefined> => {
    const staleHome = join(root, '.hoa');
    const pinned = readPinnedPorts(staleHome);
    const hubs = discoveriesIn(staleHome).filter(hub => pinned.includes(hub.port));
    const closed = await Promise.all(
      hubs.map(async hub => {
        killTree(hub.pid);
        return await waitUntilClosed(hub.port, 10_000);
      }),
    );
    if (!closed.every(Boolean)) {
      return root;
    }
    assertRemovableRunRoot(testRoot, root);
    rmSync(root, { force: true, recursive: true });
    console.log(`Swept stale run ${root}`);
    return undefined;
  };
  const roots = (existsSync(testRoot) ? readdirSync(testRoot).filter(isRunDirName) : [])
    .map(name => join(testRoot, name))
    .filter(isStale);
  return (await Promise.all(roots.map(sweepOne))).filter((root): root is string => root !== undefined);
};
const staleFailures = await sweepStaleRuns();
if (staleFailures.length > 0) {
  console.error(`Could not clean stale runs (Hub still listening): ${staleFailures.join(', ')}`);
}

const app = spawn(binary, [], {
  env: liveAppEnv({ baseEnv: process.env, hoaHome: run.hoaHome, mockEntry, scenario: values.scenario }),
  stdio: 'inherit',
});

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
