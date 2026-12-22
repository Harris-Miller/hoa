import { assert, describe, it } from '@effect/vitest';

import { parseCli } from './cli.ts';

describe('parseCli', () => {
  it('reads --scenario=<name>', () => {
    assert.deepStrictEqual(parseCli(['--scenario=basic-stream'], {}), {
      _tag: 'run',
      params: {},
      scenario: 'basic-stream',
      sessionCount: undefined,
    });
  });

  it('falls back to HOA_MOCK_ACP_SCENARIO, flag wins', () => {
    assert.deepStrictEqual(parseCli([], { HOA_MOCK_ACP_SCENARIO: 'permission' }), {
      _tag: 'run',
      params: {},
      scenario: 'permission',
      sessionCount: undefined,
    });
    const parsed = parseCli(['--scenario=a'], { HOA_MOCK_ACP_SCENARIO: 'b' });
    assert.deepStrictEqual(parsed._tag === 'run' && parsed.scenario, 'a');
  });

  it('collects repeated --param key=value (value may contain =)', () => {
    assert.deepStrictEqual(parseCli(['--scenario=x', '--param=chunks=10', '--param', 'a=b=c'], {}), {
      _tag: 'run',
      params: { a: 'b=c', chunks: '10' },
      scenario: 'x',
      sessionCount: undefined,
    });
  });

  it('reads HOA_MOCK_ACP_PARAMS as comma-separated key=value, --param wins per key', () => {
    const parsed = parseCli(['--scenario=x', '--param=chunks=5'], { HOA_MOCK_ACP_PARAMS: 'chunks=10,history=200' });
    assert.deepStrictEqual(parsed._tag === 'run' && parsed.params, { chunks: '5', history: '200' });
    assert.strictEqual(parseCli(['--scenario=x'], { HOA_MOCK_ACP_PARAMS: 'novalue' })._tag, 'usage');
  });

  it('reads the session pool size from --session-count or HOA_MOCK_ACP_SESSION_COUNT', () => {
    const flag = parseCli(['--scenario=x', '--session-count=5'], { HOA_MOCK_ACP_SESSION_COUNT: '9' });
    assert.deepStrictEqual(flag._tag === 'run' && flag.sessionCount, 5);
    const env = parseCli(['--scenario=x'], { HOA_MOCK_ACP_SESSION_COUNT: '9' });
    assert.deepStrictEqual(env._tag === 'run' && env.sessionCount, 9);
    const none = parseCli(['--scenario=x'], {});
    assert.deepStrictEqual(none._tag === 'run' && none.sessionCount, undefined);
    assert.strictEqual(parseCli(['--scenario=x', '--session-count=0'], {})._tag, 'usage');
    assert.strictEqual(parseCli(['--scenario=x', '--session-count=abc'], {})._tag, 'usage');
  });

  it('--list-scenarios needs no scenario', () => {
    assert.deepStrictEqual(parseCli(['--list-scenarios'], {}), { _tag: 'list' });
  });

  it('reports usage errors', () => {
    assert.strictEqual(parseCli([], {})._tag, 'usage');
    assert.strictEqual(parseCli(['--scenario=x', '--param=novalue'], {})._tag, 'usage');
    assert.strictEqual(parseCli(['--bogus'], {})._tag, 'usage');
  });
});
