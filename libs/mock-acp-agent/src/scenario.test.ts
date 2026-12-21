import { assert, describe, it } from '@effect/vitest';

import { decodeScenario, withSessionCount } from './scenario.ts';

const minimal = { name: 'minimal', turns: [{ steps: [{ kind: 'message', text: 'hi' }] }] };

describe('withSessionCount', () => {
  it('pads the configured ids with stable generated ones, never shrinking', () => {
    assert.deepStrictEqual(withSessionCount(['a'], 3), ['a', 'mock-session-2', 'mock-session-3']);
    assert.deepStrictEqual(withSessionCount(['a', 'b'], 1), ['a', 'b']);
    assert.deepStrictEqual(withSessionCount(['a'], undefined), ['a']);
  });
});

describe('decodeScenario', () => {
  it('accepts a minimal scenario and applies defaults', () => {
    const scenario = decodeScenario(minimal);
    assert.strictEqual(scenario.name, 'minimal');
    assert.deepStrictEqual(scenario.sessionIds, ['mock-session-1']);
    assert.deepStrictEqual(scenario.sessions, {});
    assert.strictEqual(scenario.ignoreCancel, false);
    assert.strictEqual(scenario.configOptions[0]?.id, 'model');
  });

  it('accepts every step kind', () => {
    const scenario = decodeScenario({
      name: 'all',
      turns: [
        {
          steps: [
            { kind: 'message', messageId: 'm1', text: 'a' },
            { kind: 'thought', text: 'b' },
            { kind: 'toolCall', status: 'in_progress', title: 'Read', toolCallId: 't1' },
            { kind: 'toolCall', status: 'completed', title: 'Read', toolCallId: 't1', update: true },
            { entries: [{ content: 'x', priority: 'high', status: 'pending' }], kind: 'plan' },
            {
              kind: 'permission',
              options: [{ kind: 'allow_once', name: 'Allow', optionId: 'allow' }],
              title: 'Run',
              toolCallId: 't2',
            },
            { kind: 'elicit', message: 'Name?', properties: { name: { type: 'string' } } },
            { kind: 'delay', ms: 5 },
            { kind: 'gate', name: 'g' },
            { kind: 'stop', reason: 'refusal' },
          ],
        },
      ],
    });
    assert.strictEqual(scenario.turns[0]?.steps.length, 10);
  });

  it('rejects an unknown step kind', () => {
    assert.throws(() => decodeScenario({ name: 'bad', turns: [{ steps: [{ kind: 'nope' }] }] }));
  });

  it('rejects a plan entry missing priority (the SDK would throw mid-turn)', () => {
    assert.throws(() =>
      decodeScenario({
        name: 'bad',
        turns: [{ steps: [{ entries: [{ content: 'x', status: 'pending' }], kind: 'plan' }] }],
      }),
    );
  });

  it('rejects a negative delay and a missing name', () => {
    assert.throws(() => decodeScenario({ name: 'bad', turns: [{ steps: [{ kind: 'delay', ms: -1 }] }] }));
    assert.throws(() => decodeScenario({ turns: [] }));
  });

  it('rejects a session history entry without a messageId', () => {
    assert.throws(() => decodeScenario({ ...minimal, sessions: { s1: { history: [{ role: 'user', text: 'q' }] } } }));
  });
});
