/**
 * Pure helpers for the live-app test launcher (`launch.ts`): where one isolated run lives, the env that points the
 * app and its Hub at it, and the guard that keeps cleanup from deleting anything else.
 */
import { basename, dirname, join, resolve } from 'node:path';

const RUN_DIR_PREFIX = 'run-';

/** Name of the file in a run root holding the launcher's pid, so a later launch can tell a crashed run from a live one. */
export const LAUNCHER_PID_FILE = 'launcher.pid';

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
  readonly scenario: string;
}): Record<string, string | undefined> => ({
  ...options.baseEnv,
  HOA_HOME: options.hoaHome,
  HOA_MOCK_ACP_ENTRY: options.mockEntry,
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
