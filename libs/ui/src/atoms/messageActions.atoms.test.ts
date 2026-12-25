import { assert, describe, it } from '@effect/vitest';
import { initialBackendHarnessSnapshot, initialSessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { emptySessionTranscript } from '@lib/orchestration/harness/sessionUpdateReducer';
import { initialSubagentSnapshot } from '@lib/orchestration/harness/subagent';
import { AtomRegistry } from 'effect/reactivity';

import { selectedAtom } from './backendState.atoms.ts';
import { messageForkModeAtom, rewindCursorForItemAtom } from './messageActions.atoms.ts';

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
  it('forks at a wire message, falls back to the whole session on the last message, and is hidden otherwise', () => {
    const registry = setup();
    assert.strictEqual(registry.get(messageForkModeAtom('agent')), 'at-message');
    assert.strictEqual(registry.get(messageForkModeAtom('local')), 'session');
    for (const id of ['user', 'missing']) assert.strictEqual(registry.get(messageForkModeAtom(id)), 'hidden');
    updateHarnessSnapshot(registry, 'claude-agent-acp', s => ({
      ...s,
      agentCapabilities: { ...s.agentCapabilities, sessionFork: false },
    }));
    assert.strictEqual(registry.get(messageForkModeAtom('agent')), 'hidden');
    assert.strictEqual(registry.get(messageForkModeAtom('local')), 'hidden');
    registry.set(selectedAtom, { _tag: 'Virtual' });
    assert.strictEqual(registry.get(messageForkModeAtom('agent')), 'hidden');
  });

  it('keeps the whole-session Fork on the last agent message past trailing thoughts and tool calls', () => {
    const registry = setup();
    updateHarnessSnapshot(registry, 'claude-agent-acp', s => {
      const { transcript } = s.sessions.s1;
      return {
        ...s,
        sessions: {
          s1: {
            ...s.sessions.s1,
            transcript: {
              ...transcript,
              items: [
                ...transcript.items,
                { id: 'th', kind: 'agent_thought' as const, text: 'hm' },
                { id: 'tc', kind: 'tool_call' as const, status: 'pending' as const, title: 't', toolCallId: 'tc' },
              ],
            },
          },
        },
      };
    });
    assert.strictEqual(registry.get(messageForkModeAtom('local')), 'session');
  });

  it('keeps unrelated primitive results stable when another message streams', () => {
    const registry = setup();
    const fork = messageForkModeAtom('agent');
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
    for (const patch of [
      { pendingClientRequest: 'config' as const },
      { pendingClientRequest: 'rewind' as const },
      { pendingClientRequest: undefined, status: 'inactive' as const },
    ]) {
      updateHarnessSnapshot(registry, 'claude-agent-acp', s => ({
        ...s,
        sessions: { s1: { ...s.sessions.s1, ...patch } },
      }));
      assert.isUndefined(registry.get(rewindCursorForItemAtom('user')));
    }
    updateHarnessSnapshot(registry, 'claude-agent-acp', s => ({
      ...s,
      sessions: { s1: { ...s.sessions.s1, status: 'active' } },
    }));
    updateHarnessSnapshot(registry, 'claude-agent-acp', s => ({
      ...s,
      agentCapabilities: { ...s.agentCapabilities, sessionRewind: false },
      sessions: { s1: { ...s.sessions.s1, pendingClientRequest: undefined } },
    }));
    assert.isUndefined(registry.get(rewindCursorForItemAtom('user')));
  });

  it('offers rewind and a last-message session fork on codex, and nothing for Virtual', () => {
    const registry = setup('codex-acp');
    assert.strictEqual(registry.get(messageForkModeAtom('agent')), 'hidden');
    assert.strictEqual(registry.get(messageForkModeAtom('local')), 'session');
    assert.strictEqual(registry.get(rewindCursorForItemAtom('user')), 'cursor');
    registry.set(selectedAtom, { _tag: 'Virtual' });
    assert.isUndefined(registry.get(rewindCursorForItemAtom('user')));
  });

  it('hides Edit from here while a subagent works in the background', () => {
    const registry = setup();
    const rewind = rewindCursorForItemAtom('user');
    assert.strictEqual(registry.get(rewind), 'cursor');
    updateHarnessSnapshot(registry, 'claude-agent-acp', s => ({
      ...s,
      subagents: { c1: { ...initialSubagentSnapshot('c1', 's1'), state: { state: 'running' as const } } },
    }));
    assert.isUndefined(registry.get(rewind));
  });
});
