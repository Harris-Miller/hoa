/**
 * Live-app test launcher: starts the `tauri:build:e2e` binary against the scripted mock ACP agent in an isolated run,
 * then cleans the run up when the app exits.
 *
 * Usage: node scripts/liveApp/launch.ts [--scenario=<name>] [--param=key=value ...] [--keep]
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
 * Cleanup: wait for the run's Hub to exit on idle, confirm its port is closed, then delete the run. Failed cleanup
 * keeps the run for a later sweep. A crashed launcher also leaves its run behind (marked by `launcher.pid`).
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, Socket } from 'node:net';
import { homedir, release } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { scanForRunProcesses } from './processScan.ts';
import {
  APP_MARKER_PENDING,
  APP_MARKER_SPAWNING,
  APP_PID_FILE,
  appExitFailed,
  assertRemovableRunRoot,
  classifyAppMarker,
  formatProcessMarker,
  isRunDirName,
  LAUNCHER_PID_FILE,
  liveAppEnv,
  liveAppRunPaths,
  liveAppSettings,
  markerIsLive,
  parsePinnedPorts,
  parseProcessMarker,
  runIsSweepable,
  sweepPortsClear,
  treeKillCommand,
  unownedListeningPorts,
  webviewIsolationSupported,
} from './runEnv.ts';
import type { AppState } from './runEnv.ts';

const { values } = parseArgs({
  options: {
    keep: { default: false, type: 'boolean' },
    param: { multiple: true, type: 'string' },
    scenario: { default: 'basic-stream', type: 'string' },
  },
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
/** Start time of `pid` as `ps` reports it, to tell a pid's owner from a later process that reused it. */
const startTokenOf = (pid: number): string | undefined => {
  if (process.platform === 'win32') {
    return undefined;
  }
  const { stdout, status } = spawnSync('ps', ['-p', String(pid), '-o', 'lstart='], { encoding: 'utf8' });
  const token = stdout.trim();
  return status === 0 && token !== '' ? token : undefined;
};
writeFileSync(join(run.root, APP_PID_FILE), APP_MARKER_PENDING);
writeFileSync(join(run.root, LAUNCHER_PID_FILE), formatProcessMarker(process.pid, startTokenOf(process.pid)));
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

/** The `hubPort` / `devHubPort` a run's `settings.json` pinned; empty unless both are valid. */
const readPinnedPorts = (hoaHome: string): number[] => {
  try {
    return parsePinnedPorts(JSON.parse(readFileSyncOrEmpty(join(hoaHome, 'settings.json'))));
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
  // A discovery PID may have been reused. Let the Hub exit on idle instead of signalling an unverified process.
  if (hub.port !== hubPort && hub.port !== devHubPort) {
    return Promise.resolve(true);
  }
  return waitUntilClosed(hub.port, 40_000);
};

/**
 * On macOS the run's WKWebView profile lives in `~/Library/WebKit`, outside the run directory. Starts the app binary in
 * its profile-removal mode (no window) to delete it through Tauri's `remove_profile`. False if that failed.
 */
const removeWebviewProfile = (hoaHome: string): Promise<boolean> =>
  process.platform !== 'darwin'
    ? Promise.resolve(true)
    : new Promise(done => {
        const remover = spawn(binary, [], {
          env: { ...process.env, HOA_HOME: hoaHome, HOA_REMOVE_WEBVIEW_PROFILE: hoaHome },
          stdio: 'inherit',
        });
        const timer = setTimeout(() => {
          remover.kill('SIGKILL');
        }, 30_000);
        remover.once('error', () => {
          clearTimeout(timer);
          done(false);
        });
        remover.once('exit', code => {
          clearTimeout(timer);
          done(code === 0);
        });
      });

const cleanup = async (): Promise<number> => {
  let failures = 0;
  const stopped = await Promise.all(discoveries().map(stopHub));
  failures += stopped.filter(closed => !closed).length;
  const listening = await Promise.all([hubPort, devHubPort].map(isListening));
  failures += listening.filter(Boolean).length;
  if (values.keep && failures === 0) {
    // Intentional keep: drop the launcher marker so the next launch's sweep does not treat the run as crashed.
    rmSync(join(run.root, LAUNCHER_PID_FILE), { force: true });
    console.log(`Kept ${run.root}`);
  } else if (failures > 0) {
    console.log(`Kept ${run.root}`);
  } else if (await removeWebviewProfile(run.hoaHome)) {
    assertRemovableRunRoot(testRoot, run.root);
    rmSync(run.root, { force: true, recursive: true });
    if (existsSync(run.root)) {
      console.error(`${run.root} still exists`);
      failures += 1;
    }
  } else {
    // Keep the run (and its launcher marker) so a later sweep can retry the profile removal.
    console.error(`WebView profile removal failed; kept ${run.root} for a later sweep`);
    failures += 1;
  }
  console.log(
    failures === 0
      ? `Cleanup verified: Hub stopped, ports closed${values.keep ? ', run kept' : ', run removed'}.`
      : 'Cleanup incomplete.',
  );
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

const appStateOf = (root: string): AppState => {
  const text = existsSync(join(root, APP_PID_FILE)) ? readFileSyncOrEmpty(join(root, APP_PID_FILE)) : undefined;
  return classifyAppMarker(text, marker =>
    markerIsLive(marker, { alive: pidAlive(marker.pid), startToken: startTokenOf(marker.pid) }),
  );
};

const markerFileLive = (root: string, file: string): boolean => {
  const marker = parseProcessMarker(readFileSyncOrEmpty(join(root, file)));
  return markerIsLive(marker, {
    alive: marker !== undefined && pidAlive(marker.pid),
    startToken: marker === undefined ? undefined : startTokenOf(marker.pid),
  });
};

const runAgeMs = (root: string): number => {
  try {
    return Date.now() - statSync(root).mtimeMs;
  } catch {
    return 0;
  }
};

/**
 * Removes runs nothing is using: launcher and app both gone (pid and start time checked), past the startup grace, and
 * their Hub ports closed. A run that cannot be proven dead is kept. Returns what it could not clean.
 */
const sweepStaleRuns = async (): Promise<string[]> => {
  const isStale = (root: string): boolean => {
    if (root === run.root) {
      return false;
    }
    const appState = appStateOf(root);
    return runIsSweepable({
      ageMs: runAgeMs(root),
      appProcesses: appState === 'unknown' ? scanForRunProcesses(join(root, '.hoa')) : 'none',
      appState,
      hasLauncherMarker: existsSync(join(root, LAUNCHER_PID_FILE)),
      launcherLive: markerFileLive(root, LAUNCHER_PID_FILE),
    });
  };
  const sweepOne = async (root: string): Promise<string | undefined> => {
    const staleHome = join(root, '.hoa');
    const pinned = readPinnedPorts(staleHome);
    // Every pinned port, not just discovered Hubs: a Hub can be bound before it writes its discovery file.
    const closed = await Promise.all(
      pinned.map(async port => {
        return await waitUntilClosed(port, 40_000);
      }),
    );
    // Re-check after the wait: the app may have come up meanwhile.
    if (!sweepPortsClear({ appState: appStateOf(root), closedPorts: closed, pinnedPorts: pinned }) || !isStale(root)) {
      return root;
    }
    if (!(await removeWebviewProfile(staleHome))) {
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

writeFileSync(join(run.root, APP_PID_FILE), APP_MARKER_SPAWNING);
const app = spawn(binary, [], {
  env: liveAppEnv({
    baseEnv: process.env,
    hoaHome: run.hoaHome,
    mockEntry,
    params: values.param,
    scenario: values.scenario,
  }),
  stdio: 'inherit',
});

if (app.pid !== undefined) {
  writeFileSync(join(run.root, APP_PID_FILE), formatProcessMarker(app.pid, startTokenOf(app.pid)));
}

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

const appFailed = await new Promise<boolean>(done => {
  app.once('error', error => {
    console.error('Failed to start the app', error);
    done(true);
  });
  app.once('exit', (code, signal) => {
    const failed = appExitFailed({ code, signal, stoppedByLauncher: stopping });
    if (failed) {
      console.error(`App crashed (exit code ${code ?? 'none'}, signal ${signal ?? 'none'}).`);
    }
    done(failed);
  });
});
clearInterval(watch);
const failures = await cleanup();
process.exit(failures === 0 && !collided && !appFailed ? 0 : 1);
