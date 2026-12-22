import { join, resolve } from 'node:path';

import { assert, describe, it } from '@effect/vitest';

import {
  APP_MARKER_PENDING,
  APP_MARKER_SPAWNING,
  appExitFailed,
  assertRemovableRunRoot,
  classifyAppMarker,
  formatProcessMarker,
  liveAppEnv,
  liveAppRunPaths,
  liveAppSettings,
  markerIsLive,
  parsePinnedPorts,
  parseProcessMarker,
  psMentionsHoaHome,
  RUN_SWEEP_GRACE_MS,
  runIsSweepable,
  sweepPortsClear,
  treeKillCommand,
  UNKNOWN_APP_SWEEP_GRACE_MS,
  unownedListeningPorts,
  webviewIsolationSupported,
} from './runEnv.ts';

const testRoot = resolve('/users', 'operator', '.hoa-test');

describe('liveAppRunPaths', () => {
  it('keeps a run in its own directory with the HOA home and workspace inside it', () => {
    const paths = liveAppRunPaths(testRoot, 'abc123');
    assert.strictEqual(paths.root, join(testRoot, 'run-abc123'));
    assert.strictEqual(paths.hoaHome, join(testRoot, 'run-abc123', '.hoa'));
    assert.strictEqual(paths.workspace, join(testRoot, 'run-abc123', 'workspace'));
  });

  it('gives two runs disjoint roots', () => {
    assert.notStrictEqual(liveAppRunPaths(testRoot, 'a').root, liveAppRunPaths(testRoot, 'b').root);
  });
});

describe('liveAppSettings', () => {
  it('pins the production and packaged-dev Hub ports to this run and enables only the mock provider', () => {
    assert.deepStrictEqual(liveAppSettings({ devHubPort: 50_002, hubPort: 50_001 }), {
      devHubPort: 50_002,
      hubPort: 50_001,
      providerEnabled: { 'claude-agent-acp': false, 'codex-acp': false, 'mock-acp': true },
    });
  });
});

describe('liveAppEnv', () => {
  it('points the app and its Hub at the isolated home and the mock agent', () => {
    const realHome = resolve('real', '.hoa');
    const hoaHome = resolve('run', '.hoa');
    const mockEntry = resolve('repo', 'libs', 'mock-acp-agent', 'src', 'main.ts');
    const binDir = resolve('usr', 'bin');
    const env = liveAppEnv({
      baseEnv: { HOA_HOME: realHome, PATH: binDir },
      hoaHome,
      mockEntry,
      scenario: 'basic-stream',
    });
    assert.strictEqual(env.HOA_HOME, hoaHome);
    assert.strictEqual(env.HOA_MOCK_ACP_ENTRY, mockEntry);
    assert.strictEqual(env.HOA_MOCK_ACP_SCENARIO, 'basic-stream');
    assert.strictEqual(env.HOA_MOCK_ACP_SESSION_COUNT, '50');
    assert.strictEqual(env.PATH, binDir);
    assert.strictEqual(env.HOA_MOCK_ACP_PARAMS, '');
  });

  it('hands scenario params to the mock as one comma-separated variable', () => {
    const env = liveAppEnv({
      baseEnv: {},
      hoaHome: resolve('run', '.hoa'),
      mockEntry: resolve('mock.ts'),
      params: ['chunks=820', 'markdown=true'],
      scenario: 'long-stream',
    });
    assert.strictEqual(env.HOA_MOCK_ACP_PARAMS, 'chunks=820,markdown=true');
  });
});

describe('assertRemovableRunRoot', () => {
  it('accepts a run directory directly under the test root', () => {
    assertRemovableRunRoot(testRoot, liveAppRunPaths(testRoot, 'abc').root);
  });

  it('refuses the real home, the test root itself and paths outside it', () => {
    assert.throws(() => {
      assertRemovableRunRoot(testRoot, resolve('/users', 'operator'));
    });
    assert.throws(() => {
      assertRemovableRunRoot(testRoot, testRoot);
    });
    assert.throws(() => {
      assertRemovableRunRoot(testRoot, join(testRoot, 'not-a-run'));
    });
    assert.throws(() => {
      assertRemovableRunRoot(testRoot, join(testRoot, '..', 'run-x'));
    });
    assert.throws(() => {
      assertRemovableRunRoot(testRoot, join(testRoot, 'run-x', 'nested'));
    });
  });
});

describe('treeKillCommand', () => {
  it('uses taskkill with the tree flags on Windows only', () => {
    assert.deepStrictEqual(treeKillCommand('win32', 42), { args: ['/PID', '42', '/T', '/F'], command: 'taskkill' });
    assert.isUndefined(treeKillCommand('darwin', 42));
    assert.isUndefined(treeKillCommand('linux', 42));
  });
});

describe('unownedListeningPorts', () => {
  const pinnedPorts = [50_001, 50_002];

  it('is empty when nothing listens yet or every listener has a discovery file', () => {
    assert.deepStrictEqual(unownedListeningPorts({ discoveredPorts: [], listeningPorts: [], pinnedPorts }), []);
    assert.deepStrictEqual(
      unownedListeningPorts({ discoveredPorts: [50_001], listeningPorts: [50_001], pinnedPorts }),
      [],
    );
  });

  it('reports a pinned port something else listens on', () => {
    assert.deepStrictEqual(
      unownedListeningPorts({ discoveredPorts: [50_001], listeningPorts: [50_001, 50_002, 9_999], pinnedPorts }),
      [50_002],
    );
  });
});

describe('webviewIsolationSupported', () => {
  it('needs macOS 14 (Darwin 23) but nothing special elsewhere', () => {
    assert.isTrue(webviewIsolationSupported('darwin', '24.1.0'));
    assert.isTrue(webviewIsolationSupported('darwin', '23.0.0'));
    assert.isFalse(webviewIsolationSupported('darwin', '22.6.0'));
    assert.isTrue(webviewIsolationSupported('win32', '10.0.22631'));
    assert.isTrue(webviewIsolationSupported('linux', '6.1.0'));
  });
});

describe('appExitFailed', () => {
  it('passes a clean exit', () => {
    assert.isFalse(appExitFailed({ code: 0, signal: null, stoppedByLauncher: false }));
  });

  it('fails a nonzero exit or a signal kill the launcher did not ask for', () => {
    assert.isTrue(appExitFailed({ code: 101, signal: null, stoppedByLauncher: false }));
    assert.isTrue(appExitFailed({ code: null, signal: 'SIGSEGV', stoppedByLauncher: false }));
  });

  it('passes any exit after an intentional stop', () => {
    assert.isFalse(appExitFailed({ code: null, signal: 'SIGTERM', stoppedByLauncher: true }));
    assert.isFalse(appExitFailed({ code: 1, signal: null, stoppedByLauncher: true }));
  });
});

describe('process markers', () => {
  it('round-trips a pid and start time, including a start time with colons', () => {
    assert.deepStrictEqual(parseProcessMarker(formatProcessMarker(42, 'Sun Dec 20 22:12:46 2026')), {
      pid: 42,
      startToken: 'Sun Dec 20 22:12:46 2026',
    });
    assert.deepStrictEqual(parseProcessMarker(formatProcessMarker(7, undefined)), { pid: 7, startToken: '' });
    assert.isUndefined(parseProcessMarker('garbage'));
    assert.isUndefined(parseProcessMarker(''));
  });

  it('is live only for the recorded process, not a pid reused later', () => {
    const marker = { pid: 42, startToken: 'Mon 10:00' };
    assert.isTrue(markerIsLive(marker, { alive: true, startToken: 'Mon 10:00' }));
    assert.isFalse(markerIsLive(marker, { alive: true, startToken: 'Tue 09:00' }));
    assert.isFalse(markerIsLive(marker, { alive: false, startToken: undefined }));
    assert.isFalse(markerIsLive(undefined, { alive: true, startToken: 'Mon 10:00' }));
  });

  it('trusts a live pid when no start time was recorded or can be read', () => {
    assert.isTrue(markerIsLive({ pid: 1, startToken: '' }, { alive: true, startToken: 'Mon 10:00' }));
    assert.isTrue(markerIsLive({ pid: 1, startToken: 'Mon 10:00' }, { alive: true, startToken: undefined }));
  });
});

describe('runIsSweepable', () => {
  const dead = {
    ageMs: RUN_SWEEP_GRACE_MS,
    appProcesses: 'none' as const,
    appState: 'exited' as const,
    hasLauncherMarker: true,
    launcherLive: false,
  };
  const unknown = { ...dead, ageMs: UNKNOWN_APP_SWEEP_GRACE_MS, appState: 'unknown' as const };

  it('sweeps a run nothing is using once past the grace', () => {
    assert.isTrue(runIsSweepable(dead));
    assert.isTrue(runIsSweepable({ ...dead, appState: 'never-started' }));
  });

  it('keeps a run whose app is still running after its launcher was killed', () => {
    assert.isFalse(runIsSweepable({ ...dead, appState: 'running' }));
  });

  it('never sweeps a legacy run (no app marker): a crash and an old --keep look identical', () => {
    assert.isFalse(runIsSweepable({ ...unknown, appState: 'legacy' }));
    assert.isFalse(runIsSweepable({ ...dead, appState: 'legacy', ageMs: Number.MAX_SAFE_INTEGER }));
  });

  it('keeps live-launcher, young, and unmarked (intentionally kept) runs', () => {
    assert.isFalse(runIsSweepable({ ...dead, launcherLive: true }));
    assert.isFalse(runIsSweepable({ ...dead, ageMs: RUN_SWEEP_GRACE_MS - 1 }));
    assert.isFalse(runIsSweepable({ ...dead, hasLauncherMarker: false }));
    assert.isFalse(runIsSweepable({ ...unknown, hasLauncherMarker: false }));
  });

  it('recovers a run killed mid-spawn or from before the app marker once old and no process carries its home', () => {
    assert.isTrue(runIsSweepable(unknown));
  });

  it('keeps an unknown-state run that is young, has a process, or cannot be scanned', () => {
    assert.isFalse(runIsSweepable({ ...unknown, ageMs: UNKNOWN_APP_SWEEP_GRACE_MS - 1 }));
    assert.isFalse(runIsSweepable({ ...unknown, appProcesses: 'found' }));
    assert.isFalse(runIsSweepable({ ...unknown, appProcesses: 'unscannable' }));
    assert.isFalse(runIsSweepable({ ...unknown, launcherLive: true }));
  });
});

describe('psMentionsHoaHome', () => {
  const home = join(testRoot, 'run-a', '.hoa');
  const line = (env: string) => `  101 /Apps/hoa --flag FOO=1 ${env} BAR=2\n`;

  it('finds a process whose environment carries the run home', () => {
    assert.isTrue(psMentionsHoaHome(line(`HOA_HOME=${home}`), home));
    assert.isTrue(psMentionsHoaHome(`  7 hoa HOA_HOME=${home}`, home));
  });

  it('ignores other homes, including one that only shares the prefix', () => {
    assert.isFalse(psMentionsHoaHome(line(`HOA_HOME=${home}-other`), home));
    assert.isFalse(psMentionsHoaHome(line(`HOA_HOME=${join(testRoot, 'run-b', '.hoa')}`), home));
    assert.isFalse(psMentionsHoaHome('', home));
  });

  it('finds a later match after an earlier prefix-only one', () => {
    assert.isTrue(psMentionsHoaHome(`${line(`HOA_HOME=${home}x`)}${line(`HOA_HOME=${home}`)}`, home));
  });
});

describe('sweepPortsClear', () => {
  it('needs every pinned port closed', () => {
    assert.isTrue(sweepPortsClear({ appState: 'exited', closedPorts: [true, true], pinnedPorts: [1, 2] }));
    assert.isFalse(sweepPortsClear({ appState: 'exited', closedPorts: [true, false], pinnedPorts: [1, 2] }));
  });

  it('keeps a run whose pinned ports are unknown', () => {
    assert.isFalse(sweepPortsClear({ appState: 'exited', closedPorts: [], pinnedPorts: [] }));
    assert.isFalse(sweepPortsClear({ appState: 'unknown', closedPorts: [], pinnedPorts: [] }));
  });

  it('needs no ports for a run that never started (crashed before settings.json was written)', () => {
    assert.isTrue(sweepPortsClear({ appState: 'never-started', closedPorts: [], pinnedPorts: [] }));
  });
});

describe('parsePinnedPorts', () => {
  it('returns both ports when valid and distinct', () => {
    assert.deepStrictEqual(parsePinnedPorts({ devHubPort: 2, hubPort: 1 }), [1, 2]);
  });

  it('returns nothing unless both are valid, so the sweep keeps the run', () => {
    assert.deepStrictEqual(parsePinnedPorts({ hubPort: 1 }), []);
    assert.deepStrictEqual(parsePinnedPorts({ devHubPort: 2, hubPort: 'x' }), []);
    assert.deepStrictEqual(parsePinnedPorts({ devHubPort: 70_000, hubPort: 1 }), []);
    assert.deepStrictEqual(parsePinnedPorts({ devHubPort: 1.5, hubPort: 1 }), []);
    assert.deepStrictEqual(parsePinnedPorts({ devHubPort: 3, hubPort: 3 }), []);
    assert.deepStrictEqual(parsePinnedPorts(null), []);
    assert.deepStrictEqual(parsePinnedPorts('nope'), []);
  });
});

describe('classifyAppMarker', () => {
  const live = () => true;
  const dead = () => false;

  it('proves "never started" only for the pending marker', () => {
    assert.strictEqual(classifyAppMarker(APP_MARKER_PENDING, live), 'never-started');
  });

  it('cannot prove anything when killed between spawn and recording the pid, or with no/garbage marker', () => {
    assert.strictEqual(classifyAppMarker(APP_MARKER_SPAWNING, dead), 'unknown');
    assert.strictEqual(classifyAppMarker(undefined, dead), 'legacy');
    assert.strictEqual(classifyAppMarker('???', dead), 'unknown');
    assert.strictEqual(classifyAppMarker('', dead), 'unknown');
  });

  it('reports a recorded pid as running or exited', () => {
    assert.strictEqual(classifyAppMarker(formatProcessMarker(5, 'x'), live), 'running');
    assert.strictEqual(classifyAppMarker(formatProcessMarker(5, 'x'), dead), 'exited');
  });
});
