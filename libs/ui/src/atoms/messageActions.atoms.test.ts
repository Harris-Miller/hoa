import { assert, describe, it } from '@effect/vitest';
import { AtomRegistry } from 'effect/reactivity';

import { initialBackendHarnessSnapshot, initialSessionSnapshot } from '../host/acpSessionBootstrap.ts';
import { emptySessionTranscript } from '../host/sessionUpdateReducer.ts';
import { selectedAtom } from './backendState.atoms.ts';
import { updateHarnessSnapshot } from './harnessSnapshot.ts';
import { forkFromHereAvailableAtom, rewindCursorForItemAtom } from './messageActions.atoms.ts';

const setup = (target: 'claude-agent-acp' | 'codex-acp' = 'claude-agent-acp') => {
  const registry = AtomRegistry.make();
  const transcript = {
    ...emptySessionTranscript(),
    items: [
      { id: 'user', kind: 'user_message' as const, text: 'hello' },
      { id: 'agent', kind: 'agent_message' as const, text: 'hi', fromWire: true as const },
      { id: 'local', kind: 'agent_message' as const, text: 'local' },
    ],
    messageIndices: new Map([
      ['user', 0],
      ['agent', 1],
      ['local', 2],
    ]),
    cursors: new Map([
      [
        'cursor',
        { anchor: { type: 'user_message' as const, messageId: 'user', position: 'before' as const }, rewindable: true },
      ],
    ]),
  };
  updateHarnessSnapshot(registry, target, () => ({
    ...initialBackendHarnessSnapshot(),
    agentCapabilities: { ...initialBackendHarnessSnapshot().agentCapabilities, sessionFork: true, sessionRewind: true },
    sessions: { s1: { ...initialSessionSnapshot('s1', 'active'), transcript } },
  }));
  registry.set(selectedAtom, { _tag: 'Session', sessionId: 's1' });
  return registry;
};

describe('message action availability', () => {
  it('requires a wire agent message and fork capability', () => {
    const registry = setup();
    assert.isTrue(registry.get(forkFromHereAvailableAtom('agent')));
    for (const id of ['user', 'local', 'missing']) assert.isFalse(registry.get(forkFromHereAvailableAtom(id)));
    updateHarnessSnapshot(registry, 'claude-agent-acp', s => ({
      ...s,
      agentCapabilities: { ...s.agentCapabilities, sessionFork: false },
    }));
    assert.isFalse(registry.get(forkFromHereAvailableAtom('agent')));
    registry.set(selectedAtom, { _tag: 'Virtual' });
    assert.isFalse(registry.get(forkFromHereAvailableAtom('agent')));
  });

  it('keeps unrelated primitive results stable when another message streams', () => {
    const registry = setup();
    const fork = forkFromHereAvailableAtom('agent');
    const rewind = rewindCursorForItemAtom('user');
    const before = [registry.get(fork), registry.get(rewind)];
    let changes = 0;
    const stopFork = registry.subscribe(fork, () => {
      changes += 1;
    });
    const stopRewind = registry.subscribe(rewind, () => {
      changes += 1;
    });
    updateHarnessSnapshot(registry, 'claude-agent-acp', s => {
      const session = s.sessions.s1;
      const items = [...session.transcript.items];
      items[2] = { id: 'local', kind: 'agent_message', text: 'local chunk' };
      return { ...s, sessions: { s1: { ...session, transcript: { ...session.transcript, items } } } };
    });
    assert.deepStrictEqual([registry.get(fork), registry.get(rewind)], before);
    assert.strictEqual(changes, 0);
    stopFork();
    stopRewind();
  });

  it('requires an idle session, rewind capability and a resolvable user cursor', () => {
    const registry = setup();
    assert.strictEqual(registry.get(rewindCursorForItemAtom('user')), 'cursor');
    assert.isUndefined(registry.get(rewindCursorForItemAtom('agent')));
    updateHarnessSnapshot(registry, 'claude-agent-acp', s => ({
      ...s,
      sessions: { s1: { ...s.sessions.s1, pendingClientRequest: 'prompt' } },
    }));
    assert.isUndefined(registry.get(rewindCursorForItemAtom('user')));
    updateHarnessSnapshot(registry, 'claude-agent-acp', s => ({
      ...s,
      agentCapabilities: { ...s.agentCapabilities, sessionRewind: false },
      sessions: { s1: { ...s.sessions.s1, pendingClientRequest: undefined } },
    }));
    assert.isUndefined(registry.get(rewindCursorForItemAtom('user')));
  });

  it('offers rewind but not fork on codex, and nothing for Virtual', () => {
    const registry = setup('codex-acp');
    assert.isFalse(registry.get(forkFromHereAvailableAtom('agent')));
    assert.strictEqual(registry.get(rewindCursorForItemAtom('user')), 'cursor');
    registry.set(selectedAtom, { _tag: 'Virtual' });
    assert.isUndefined(registry.get(rewindCursorForItemAtom('user')));
  });
});
