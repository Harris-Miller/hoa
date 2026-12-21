import { join, resolve } from 'node:path';

import { assert, describe, it } from '@effect/vitest';

import {
  assertRemovableRunRoot,
  liveAppEnv,
  liveAppRunPaths,
  liveAppSettings,
  treeKillCommand,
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
