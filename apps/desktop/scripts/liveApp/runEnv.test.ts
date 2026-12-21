import { join, resolve } from 'node:path';

import { assert, describe, it } from '@effect/vitest';

import { assertRemovableRunRoot, liveAppEnv, liveAppRunPaths, liveAppSettings } from './runEnv.ts';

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
    const env = liveAppEnv({
      baseEnv: { PATH: '/usr/bin', HOA_HOME: '/real/.hoa' },
      hoaHome: '/run/.hoa',
      mockEntry: '/repo/libs/mock-acp-agent/src/main.ts',
      scenario: 'basic-stream',
    });
    assert.strictEqual(env.HOA_HOME, '/run/.hoa');
    assert.strictEqual(env.HOA_MOCK_ACP_ENTRY, '/repo/libs/mock-acp-agent/src/main.ts');
    assert.strictEqual(env.HOA_MOCK_ACP_SCENARIO, 'basic-stream');
    assert.strictEqual(env.HOA_MOCK_ACP_SESSION_COUNT, '50');
    assert.strictEqual(env.PATH, '/usr/bin');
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
