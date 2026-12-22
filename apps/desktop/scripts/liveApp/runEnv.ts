/**
 * Pure helpers for the live-app test launcher (`launch.ts`): where one isolated run lives, the env that points the
 * app and its Hub at it, and the guard that keeps cleanup from deleting anything else.
 */
import { basename, dirname, join, resolve } from 'node:path';

const RUN_DIR_PREFIX = 'run-';

/** Name of the file in a run root holding the launcher's pid, so a later launch can tell a crashed run from a live one. */
export const LAUNCHER_PID_FILE = 'launcher.pid';

/** Name of the file in a run root holding the app's pid, written after the app starts. */
export const APP_PID_FILE = 'app.pid';

/** A run younger than this is never swept: its launcher may not have written every marker yet. */
export const RUN_SWEEP_GRACE_MS = 120_000;

export const isRunDirName = (name: string): boolean => name.startsWith(RUN_DIR_PREFIX);

export type LiveAppRunPaths = {
  /** `<testRoot>/run-<id>`: everything the run writes. Removed on cleanup. */
  readonly root: string;
  /** This run's `HOA_HOME`: settings, Hub discovery file, database, provider state. */
  readonly hoaHome: string;
  /** A fresh folder to open as the session working directory. */
  readonly workspace: string;
};

export const liveAppRunPaths = (testRoot: string, runId: string): LiveAppRunPaths => {
  const root = join(testRoot, `${RUN_DIR_PREFIX}${runId}`);
  return { hoaHome: join(root, '.hoa'), root, workspace: join(root, 'workspace') };
};

/**
 * `settings.json` for the run: its own Hub ports, so no run (or installed HOA) shares a Hub with another, and only the
 * mock provider enabled, so no real provider runtime is offered for download.
 */
export const liveAppSettings = (ports: { readonly devHubPort: number; readonly hubPort: number }) => ({
  devHubPort: ports.devHubPort,
  hubPort: ports.hubPort,
  providerEnabled: { 'claude-agent-acp': false, 'codex-acp': false, 'mock-acp': true },
});

export const liveAppEnv = (options: {
  readonly baseEnv: Readonly<Record<string, string | undefined>>;
  readonly hoaHome: string;
  readonly mockEntry: string;
  /** Scenario parameters (`key=value`), handed to the mock as `HOA_MOCK_ACP_PARAMS`. */
  readonly params?: readonly string[];
  readonly scenario: string;
}): Record<string, string | undefined> => ({
  ...options.baseEnv,
  HOA_HOME: options.hoaHome,
  HOA_MOCK_ACP_ENTRY: options.mockEntry,
  HOA_MOCK_ACP_PARAMS: (options.params ?? []).join(','),
  HOA_MOCK_ACP_SCENARIO: options.scenario,
  // The app probes the agent's config options on a throwaway session before the user's own: script plenty of ids.
  HOA_MOCK_ACP_SESSION_COUNT: '50',
});

/** Throws unless `root` is a `run-*` directory directly under `testRoot`: the only thing cleanup may delete. */
export const assertRemovableRunRoot = (testRoot: string, root: string): void => {
  const resolvedRoot = resolve(root);
  if (dirname(resolvedRoot) !== resolve(testRoot) || !basename(resolvedRoot).startsWith(RUN_DIR_PREFIX)) {
    throw new Error(
      `Refusing to remove ${resolvedRoot}: not a ${RUN_DIR_PREFIX}* directory directly under ${testRoot}`,
    );
  }
};

/** The command that ends `pid` and its children: `taskkill /T /F` on Windows (no process-group kill there), else none. */
export const treeKillCommand = (platform: NodeJS.Platform, pid: number) =>
  platform === 'win32' ? { args: ['/PID', String(pid), '/T', '/F'], command: 'taskkill' } : undefined;

/**
 * Pinned ports something listens on that no Hub started from this run's home claims (no discovery file names the
 * port). The app attaches to whatever speaks the Hub protocol there, so a non-empty result means the run is not
 * isolated: another process took a port between reserving it and the app binding it.
 */
export const unownedListeningPorts = (options: {
  readonly discoveredPorts: readonly number[];
  readonly listeningPorts: readonly number[];
  readonly pinnedPorts: readonly number[];
}): number[] =>
  options.pinnedPorts.filter(port => options.listeningPorts.includes(port) && !options.discoveredPorts.includes(port));

/**
 * Whether per-run WebView storage isolation works: macOS needs 14+ (WKWebView profile ids), where `os.release()` is
 * Darwin 23+. Windows and Linux isolate by data directory.
 */
export const webviewIsolationSupported = (platform: NodeJS.Platform, osRelease: string): boolean =>
  platform !== 'darwin' || Number.parseInt(osRelease, 10) >= 23;

/**
 * Whether the app's exit should fail the run. A stop the launcher asked for (Ctrl+C, SIGTERM, port collision) is
 * intentional, whatever the exit status; otherwise anything but a clean exit 0 (nonzero code, killed by a signal) is a
 * crash.
 */
export const appExitFailed = (options: {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stoppedByLauncher: boolean;
}): boolean => !options.stoppedByLauncher && (options.code !== 0 || options.signal !== null);

/**
 * A process marker is `<pid>:<start time>`. The start time (from `ps`) tells the recorded process from an unrelated one
 * that was later handed the same pid; where it cannot be read (Windows) the marker is `<pid>:` and a live pid counts.
 */
export const formatProcessMarker = (pid: number, startToken: string | undefined): string =>
  `${pid}:${startToken ?? ''}`;

export const parseProcessMarker = (text: string): { pid: number; startToken: string } | undefined => {
  const [pidText = '', ...rest] = text.trim().split(':');
  const pid = Number.parseInt(pidText, 10);
  return Number.isNaN(pid) ? undefined : { pid, startToken: rest.join(':') };
};

/**
 * Whether the process a marker names is still running. `currentStartToken` is the start time of whatever holds the pid
 * now (undefined: no such process, or unreadable). A recorded start time must match; without one a live pid is trusted,
 * the safe side for a sweep that must never delete a running run.
 */
export const markerIsLive = (
  marker: { pid: number; startToken: string } | undefined,
  probe: { readonly alive: boolean; readonly startToken: string | undefined },
): boolean => {
  if (marker === undefined || !probe.alive) {
    return false;
  }
  return marker.startToken === '' || probe.startToken === undefined || probe.startToken === marker.startToken;
};

/** Content of the app marker before the launcher has begun to spawn the app: the app has definitely not started. */
export const APP_MARKER_PENDING = 'pending';
/** Content written immediately before the spawn: the app may be running with its pid not yet recorded. */
export const APP_MARKER_SPAWNING = 'spawning';

export type AppState = 'never-started' | 'running' | 'exited' | 'unknown' | 'legacy';

/**
 * What an app marker file proves. Only `pending` (launcher never reached the spawn) and a recorded pid that is no
 * longer live prove the app is not running. `spawning` (killed between the spawn and recording its pid) and garbage
 * prove nothing, so they are `unknown`: swept only on the process-scan evidence in `runIsSweepable`. A missing file is
 * `legacy`: every launcher since the marker existed writes it first, so the run predates it, and its launcher marker
 * cannot tell a crash from an old `--keep` (which also left the marker behind). Never swept automatically.
 */
export const classifyAppMarker = (
  text: string | undefined,
  isLive: (marker: { pid: number; startToken: string }) => boolean,
): AppState => {
  if (text === undefined) {
    return 'legacy';
  }
  if (text.trim() === APP_MARKER_PENDING) {
    return 'never-started';
  }
  const marker = parseProcessMarker(text);
  if (marker === undefined) {
    return 'unknown';
  }
  return isLive(marker) ? 'running' : 'exited';
};

/**
 * A run whose app state is `unknown` (launcher killed in the spawn window, or a run from before the app marker) is held
 * for this long, so a slow app start is long over before the process scan below is trusted.
 */
export const UNKNOWN_APP_SWEEP_GRACE_MS = 600_000;

/** Result of looking for a live process that carries the run's `HOA_HOME`: `unscannable` (Windows, `ps` failed) proves nothing. */
export type AppProcessScan = 'none' | 'found' | 'unscannable';

/**
 * Whether `psOutput` (`ps axeww -o pid=,command=`, which appends each process's environment) lists a process started
 * with `HOA_HOME=<hoaHome>`: the app, its Hub and every agent it spawned inherit it. The next character must end the
 * value, so `.hoa` does not match `.hoa-other`.
 */
export const psMentionsHoaHome = (psOutput: string, hoaHome: string): boolean => {
  const needle = `HOA_HOME=${hoaHome}`;
  let from = psOutput.indexOf(needle);
  while (from !== -1) {
    const next = psOutput[from + needle.length];
    if (next === undefined || /\s/.test(next)) {
      return true;
    }
    from = psOutput.indexOf(needle, from + 1);
  }
  return false;
};

/**
 * Whether a run may be considered for a sweep: no live launcher, past the startup grace, and with a launcher marker to
 * prove it was ours (a run kept on purpose has none). A proven-dead app (`never-started`, `exited`) is enough. An
 * `unknown` app, which no marker can settle, needs the longer grace and a scan that found no process carrying the run's
 * `HOA_HOME`; where that scan cannot run the run is kept. Ports are checked separately (`sweepPortsClear`).
 */
export const runIsSweepable = (options: {
  readonly ageMs: number;
  readonly appProcesses: AppProcessScan;
  readonly appState: AppState;
  readonly hasLauncherMarker: boolean;
  readonly launcherLive: boolean;
}): boolean => {
  if (!options.hasLauncherMarker || options.launcherLive || options.ageMs < RUN_SWEEP_GRACE_MS) {
    return false;
  }
  switch (options.appState) {
    case 'never-started':
    case 'exited':
      return true;
    case 'unknown':
      return options.ageMs >= UNKNOWN_APP_SWEEP_GRACE_MS && options.appProcesses === 'none';
    case 'running':
    case 'legacy':
      return false;
  }
};

/**
 * Whether the pinned Hub ports let a sweep delete the run: unless the app provably never started (then even a missing
 * `settings.json` is fine), the ports are known (an unreadable `settings.json` proves nothing) and every one closed,
 * whether or not a discovery file names it.
 */
export const sweepPortsClear = (options: {
  readonly appState: AppState;
  readonly closedPorts: readonly boolean[];
  readonly pinnedPorts: readonly number[];
}): boolean =>
  // The app is spawned only after `settings.json` is written, so a run that never reached the spawn needs no ports.
  options.appState === 'never-started' || (options.pinnedPorts.length > 0 && options.closedPorts.every(Boolean));

/**
 * The two Hub ports a run's `settings.json` pinned, or `[]` unless both are valid and distinct. A sweep treats `[]` as
 * "cannot prove the ports are closed" and keeps the run, so a half-written or edited file never leaves a port unchecked.
 */
export const parsePinnedPorts = (settings: unknown): number[] => {
  if (typeof settings !== 'object' || settings === null) {
    return [];
  }
  const record = settings as Record<string, unknown>;
  const ports = [record.hubPort, record.devHubPort];
  const valid = ports.every(port => typeof port === 'number' && Number.isInteger(port) && port > 0 && port <= 65_535);
  return valid && ports[0] !== ports[1] ? (ports as number[]) : [];
};
