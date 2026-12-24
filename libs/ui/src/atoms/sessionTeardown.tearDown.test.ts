/** Session teardown removes every local trace of a Session, and nothing of its neighbours. */
import { assert, describe, it } from '@effect/vitest';
import { initialSessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { Effect } from 'effect';
import { AsyncResult } from 'effect/reactivity';

import { backendHarnessSnapshotAtom, selectedAtom } from './backendState.atoms.ts';
import { advertise, CODEX, freshRegistry, installFakeAgent } from './fakeAgent.testing.ts';
import { handoffSourceKey, handoffSourcesAtom, updateHandoffSource } from './handoffState.atoms.ts';
import { hubRows, seedHub, seedSession } from './hubProjects.testing.ts';
import { pinnedSessionsAtom, pinsLoadedAtom } from './pinnedSessions.atoms.ts';
import { tearDownSessionLocally } from './sessionTeardown.ts';
import { pinTracked } from './trackedSessions/index.ts';
import { userSettingsDocumentAtom } from './userSettings/userSettingsDocument.atoms.ts';
import { createWorkstreamIn } from './workstreamActions.ts';
import { adoptIntoWorkstream, workstreamsAtom } from './workstreams.atoms.ts';

const gone = { launchTarget: CODEX, sessionId: 'gone' };
const kept = { launchTarget: CODEX, sessionId: 'kept' };

describe('Session teardown', () => {
  it.effect('removes the snapshot row, Selected, Tracked record, Handoff source, pin and Workstream membership', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      yield* installFakeAgent([]);
      advertise(registry, CODEX, {});
      const { projects } = yield* seedHub(registry, ['/proj']);
      const [proj] = projects;
      yield* seedSession(CODEX, proj.id, { cwd: '/proj', sessionId: 'gone' });
      yield* seedSession(CODEX, proj.id, { cwd: '/proj', sessionId: 'kept' });
      registry.set(userSettingsDocumentAtom, AsyncResult.success({ workstreamsEnabled: true }));
      updateHarnessSnapshot(registry, CODEX, current => ({
        ...current,
        sessionHistory: [
          { cwd: '/proj', projectId: proj.id, sessionId: 'gone' },
          { cwd: '/proj', projectId: proj.id, sessionId: 'kept' },
        ],
        sessions: {
          gone: { ...initialSessionSnapshot('gone', 'inactive'), cwd: '/proj' },
          kept: { ...initialSessionSnapshot('kept', 'inactive'), cwd: '/proj' },
        },
      }));
      registry.set(selectedAtom, { _tag: 'Session', sessionId: 'gone' });
      registry.set(pinsLoadedAtom(CODEX), true);
      yield* pinTracked(registry, CODEX, 'gone');
      yield* pinTracked(registry, CODEX, 'kept');
      updateHandoffSource(registry, handoffSourceKey(CODEX, 'gone'), () => ({ archiveOffer: true, cwd: '/w' }));
      updateHandoffSource(registry, handoffSourceKey(CODEX, 'kept'), () => ({ archiveOffer: true, cwd: '/w' }));
      const ws = yield* createWorkstreamIn(registry, 'W');
      yield* adoptIntoWorkstream(registry, ws.id, gone);
      yield* adoptIntoWorkstream(registry, ws.id, kept);

      assert.lengthOf(registry.get(pinnedSessionsAtom(CODEX)), 2);
      yield* tearDownSessionLocally(registry, gone);

      const snapshot = registry.get(backendHarnessSnapshotAtom(CODEX));
      assert.notProperty(snapshot.sessions, 'gone');
      assert.property(snapshot.sessions, 'kept');
      assert.isDefined(snapshot.sessionHistory.find(entry => entry.sessionId === 'kept'));
      assert.isUndefined(snapshot.sessionHistory.find(entry => entry.sessionId === 'gone'));
      assert.isUndefined(registry.get(selectedAtom));
      assert.deepStrictEqual(
        (yield* hubRows(CODEX)).map(row => row.sessionId),
        ['kept'],
      );
      assert.deepStrictEqual(Object.keys(registry.get(handoffSourcesAtom)), [handoffSourceKey(CODEX, 'kept')]);
      assert.deepStrictEqual(
        registry.get(pinnedSessionsAtom(CODEX)).map(pin => pin.sessionId),
        ['kept'],
      );
      assert.deepStrictEqual(registry.get(workstreamsAtom)[0]?.sessions, [kept]);
    }).pipe(Effect.scoped),
  );
});
