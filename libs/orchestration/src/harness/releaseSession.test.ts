import { resolve } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import { AtomRegistry } from 'effect/reactivity';

import { backendHarnessSnapshotAtom, updateHarnessSnapshot } from './harnessSnapshot.ts';
import {
  addCreatedSession,
  raisePermission,
  releaseSession,
  reviveSession,
  setSessionDraft,
} from './harnessStateTransitions.ts';
import { pendingPermission } from './pendingInteractions.ts';
import { initialSubagentSnapshot } from './subagent.ts';

describe('releaseSession', () => {
  it('drops the Session and its native subagents, keeps History and draft, and ignores late updates', () => {
    const registry = AtomRegistry.make();
    const answers: string[] = [];
    const permission = () =>
      pendingPermission({
        request: { options: [], sessionId: 's1', toolCall: { toolCallId: 't' } },
        resolve: response => answers.push(response.outcome.outcome),
        sessionId: 's1',
      });
    const update = (f: Parameters<typeof updateHarnessSnapshot>[2]) => {
      updateHarnessSnapshot(registry, 'mock-acp', f);
    };
    update(current =>
      addCreatedSession(
        current,
        { cwd: resolve('w'), result: { sessionId: 's1' } },
        { cwd: resolve('w'), sessionId: 's1' },
      ),
    );
    update(current => ({
      ...current,
      subagents: { child: initialSubagentSnapshot('child', 's1') },
    }));
    update(current => setSessionDraft(current, 's1', { attachments: [], text: 'unsent' }));
    update(current => raisePermission(current, permission()));
    update(current => releaseSession(current, 's1'));
    // A request that arrives afterwards is answered at once and revives nothing.
    update(current => raisePermission(current, permission()));

    const snapshot = registry.get(backendHarnessSnapshotAtom('mock-acp'));
    assert.deepStrictEqual(answers, ['cancelled', 'cancelled']);
    assert.deepStrictEqual(snapshot.sessions, {});
    assert.deepStrictEqual(snapshot.subagents, {});
    assert.strictEqual(snapshot.drafts?.s1.text, 'unsent');
    assert.strictEqual(snapshot.sessionHistory.length, 1);
    update(current => reviveSession(current, 's1'));
    update(current =>
      addCreatedSession(
        current,
        { cwd: resolve('w'), result: { sessionId: 's1' } },
        { cwd: resolve('w'), sessionId: 's1' },
      ),
    );
    assert.property(registry.get(backendHarnessSnapshotAtom('mock-acp')).sessions, 's1');
    registry.dispose();
  });
});
