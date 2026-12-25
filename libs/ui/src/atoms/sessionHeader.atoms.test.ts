import { resolve } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import { initialBackendHarnessSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { initialSubagentSnapshot } from '@lib/orchestration/harness/subagent';
import { AtomRegistry } from 'effect/reactivity';

import { selectedAtom, viewedSubagentAtom } from './backendState.atoms.ts';
import { sessionHeaderAtom } from './sessionHeader.atoms.ts';

const cwd = resolve('work');

const setup = () => {
  const registry = AtomRegistry.make();
  updateHarnessSnapshot(registry, 'claude-agent-acp', () => ({
    ...initialBackendHarnessSnapshot(),
    sessionHistory: [{ cwd, sessionId: 's1', title: 'Fix the build' }],
    subagents: { c1: initialSubagentSnapshot('c1', 's1') },
  }));
  return registry;
};

describe('sessionHeaderAtom', () => {
  it('Session with a History entry → entry title, Session actions shown', () => {
    const registry = setup();
    registry.set(selectedAtom, { _tag: 'Session', sessionId: 's1' });
    const header = registry.get(sessionHeaderAtom);
    assert.strictEqual(header.title, 'Fix the build');
    assert.strictEqual(header.launchTarget, 'claude-agent-acp');
    assert.strictEqual(header.entry?.sessionId, 's1');
    assert.strictEqual(header.actionsEntry, header.entry);
  });

  it('uses the Selected launch target when History rows share an id', () => {
    const registry = setup();
    updateHarnessSnapshot(registry, 'codex-acp', () => ({
      ...initialBackendHarnessSnapshot(),
      sessionHistory: [{ cwd, sessionId: 's1', title: 'Codex session' }],
    }));
    registry.set(selectedAtom, { _tag: 'Session', launchTarget: 'claude-agent-acp', sessionId: 's1' });
    const header = registry.get(sessionHeaderAtom);
    assert.strictEqual(header.title, 'Fix the build');
    assert.strictEqual(header.actionsEntry?.launchTarget, 'claude-agent-acp');
  });

  it('Session missing a History row → no entry, Session actions hidden', () => {
    const registry = setup();
    registry.set(selectedAtom, { _tag: 'Session', sessionId: 'no-row' });
    const header = registry.get(sessionHeaderAtom);
    assert.isUndefined(header.entry);
    assert.isUndefined(header.actionsEntry);
  });

  it('Subagent view of the Selected session → Session actions hidden', () => {
    const registry = setup();
    registry.set(selectedAtom, { _tag: 'Session', sessionId: 's1' });
    registry.set(viewedSubagentAtom, { childId: 'c1', selectedLaunchTarget: 'claude-agent-acp', rootSessionId: 's1' });
    const header = registry.get(sessionHeaderAtom);
    assert.strictEqual(header.title, 'Fix the build');
    assert.isUndefined(header.actionsEntry);
  });

  it('viewed child no longer exists → Session actions shown (body shows the root transcript)', () => {
    const registry = setup();
    registry.set(selectedAtom, { _tag: 'Session', sessionId: 's1' });
    registry.set(viewedSubagentAtom, {
      childId: 'gone',
      selectedLaunchTarget: 'claude-agent-acp',
      rootSessionId: 's1',
    });
    assert.isDefined(registry.get(sessionHeaderAtom).actionsEntry);
  });

  it('viewed subagent belongs to another root → Session actions shown', () => {
    const registry = setup();
    registry.set(selectedAtom, { _tag: 'Session', sessionId: 's1' });
    registry.set(viewedSubagentAtom, {
      childId: 'c1',
      selectedLaunchTarget: 'claude-agent-acp',
      rootSessionId: 'other',
    });
    assert.isDefined(registry.get(sessionHeaderAtom).actionsEntry);
  });

  it('Virtual → New Session, Session actions hidden', () => {
    const registry = setup();
    registry.set(selectedAtom, { _tag: 'Virtual' });
    const header = registry.get(sessionHeaderAtom);
    assert.strictEqual(header.title, 'New Session');
    assert.isUndefined(header.entry);
    assert.isUndefined(header.actionsEntry);
  });

  it('Selected unset → Chat, Session actions hidden', () => {
    const registry = setup();
    const header = registry.get(sessionHeaderAtom);
    assert.strictEqual(header.title, 'Chat');
    assert.isUndefined(header.launchTarget);
    assert.isUndefined(header.actionsEntry);
  });
});
