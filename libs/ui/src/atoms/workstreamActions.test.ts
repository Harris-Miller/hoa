/** Workstreams: the visibility rule on Sessions Page lists, adopt/orphan, and the archive cascade. */
import { assert, describe, it } from '@effect/vitest';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { Effect } from 'effect';
import { AsyncResult } from 'effect/reactivity';

import { groupAndSortSessionsForNav } from '../host/groupAndSortSessionsForNav.ts';
import { unifiedSessionHistoryAtom } from './backendState.atoms.ts';
import { advertise, CODEX, freshRegistry, installFakeAgent } from './fakeAgent.testing.ts';
import { seedHub, seedSession } from './hubProjects.testing.ts';
import { listedSessionHistoryAtom, visibleListedSessionHistoryAtom } from './listedCwds.atoms.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { projectsAtom } from './projectsState.atoms.ts';
import { userSettingsDocumentAtom, workstreamsEnabledAtom } from './userSettings/userSettingsDocument.atoms.ts';
import { discardVirtual, ensureVirtual, virtualSessionAtom } from './virtualSession.atoms.ts';
import { createWorkstreamIn, deleteWorkstreamIn, setWorkstreamArchivedIn } from './workstreamActions.ts';
import {
  adoptIntoWorkstream,
  orphanFromWorkstream,
  pendingWorkstreamAtom,
  workstreamsAtom,
} from './workstreams.atoms.ts';

const setup = Effect.fnUntraced(function* (flag: boolean) {
  const calls: string[] = [];
  const registry = yield* freshRegistry;
  yield* installFakeAgent(calls);
  advertise(registry, CODEX, {});
  const { projects } = yield* seedHub(registry, ['/proj']);
  const [proj] = projects;
  yield* seedSession('codex-acp', proj.id, { cwd: '/proj', sessionId: 'a' });
  yield* seedSession('codex-acp', proj.id, { cwd: '/proj', sessionId: 'b' });
  registry.set(userSettingsDocumentAtom, AsyncResult.success({ workstreamsEnabled: flag }));
  updateHarnessSnapshot(registry, CODEX, current => ({
    ...current,
    sessionHistory: [
      { cwd: '/proj', projectId: proj.id, sessionId: 'a' },
      { cwd: '/proj', projectId: proj.id, sessionId: 'b' },
    ],
  }));
  const ids = (atom: typeof visibleListedSessionHistoryAtom) => registry.get(atom).map(entry => entry.sessionId);
  return { ids, proj, registry };
});

const a = { launchTarget: 'codex-acp' as const, sessionId: 'a' };
const b = { launchTarget: 'codex-acp' as const, sessionId: 'b' };

describe('Workstreams visibility on the Sessions Page', () => {
  it.effect('flag on hides owned sessions from the lists; adopt and orphan move them between lists', () =>
    Effect.gen(function* () {
      const s = yield* setup(true);
      const ws = yield* createWorkstreamIn(s.registry, 'W');
      assert.deepStrictEqual(s.ids(visibleListedSessionHistoryAtom), ['a', 'b']);
      yield* adoptIntoWorkstream(s.registry, ws.id, a);
      assert.deepStrictEqual(s.ids(visibleListedSessionHistoryAtom), ['b']);
      assert.deepStrictEqual(s.ids(listedSessionHistoryAtom), ['b']);
      assert.deepStrictEqual(s.registry.get(workstreamsAtom)[0]?.sessions, [a]);
      yield* orphanFromWorkstream(s.registry, a);
      assert.deepStrictEqual(s.ids(visibleListedSessionHistoryAtom), ['a', 'b']);
    }).pipe(Effect.scoped),
  );

  it.effect('flag off shows owned sessions under their Project; ownership persists', () =>
    Effect.gen(function* () {
      const s = yield* setup(true);
      const ws = yield* createWorkstreamIn(s.registry, 'W');
      yield* adoptIntoWorkstream(s.registry, ws.id, a);
      s.registry.set(userSettingsDocumentAtom, AsyncResult.success({ workstreamsEnabled: false }));
      assert.isFalse(s.registry.get(workstreamsEnabledAtom));
      const groups = groupAndSortSessionsForNav(
        s.registry.get(visibleListedSessionHistoryAtom),
        s.registry.get(projectsAtom),
      );
      assert.deepStrictEqual(groups.flatMap(group => group.sessions.map(entry => entry.sessionId)).sort(), ['a', 'b']);
      assert.deepStrictEqual(s.registry.get(workstreamsAtom)[0]?.sessions, [a]);
    }).pipe(Effect.scoped),
  );

  it.effect('deleting a Workstream returns its sessions to the lists', () =>
    Effect.gen(function* () {
      const s = yield* setup(true);
      const ws = yield* createWorkstreamIn(s.registry, 'W');
      yield* adoptIntoWorkstream(s.registry, ws.id, a);
      yield* deleteWorkstreamIn(s.registry, ws.id).pipe(Effect.provide(mockHostLayer));
      assert.deepStrictEqual(s.ids(visibleListedSessionHistoryAtom), ['a', 'b']);
    }).pipe(Effect.scoped),
  );

  it.effect('archiving a Workstream archives its sessions; unarchiving restores them', () =>
    Effect.gen(function* () {
      const s = yield* setup(true);
      const ws = yield* createWorkstreamIn(s.registry, 'W');
      yield* adoptIntoWorkstream(s.registry, ws.id, a);
      yield* adoptIntoWorkstream(s.registry, ws.id, b);
      const archived = () => s.registry.get(unifiedSessionHistoryAtom).map(entry => entry.archived === true);
      yield* setWorkstreamArchivedIn(s.registry, ws.id, true);
      assert.isTrue(s.registry.get(workstreamsAtom)[0]?.archived);
      assert.deepStrictEqual(archived(), [true, true]);
      yield* setWorkstreamArchivedIn(s.registry, ws.id, false);
      assert.isFalse(s.registry.get(workstreamsAtom)[0]?.archived);
      assert.deepStrictEqual(archived(), [false, false]);
    }).pipe(Effect.scoped),
  );

  it.effect('deleting a session drops it from its Workstream', () =>
    Effect.gen(function* () {
      const s = yield* setup(true);
      const ws = yield* createWorkstreamIn(s.registry, 'W');
      yield* adoptIntoWorkstream(s.registry, ws.id, a);
      yield* orphanFromWorkstream(s.registry, a);
      assert.deepStrictEqual(s.registry.get(workstreamsAtom)[0]?.sessions, []);
    }).pipe(Effect.scoped),
  );

  it.effect('a pending Workstream join is cleared when its draft is discarded or replaced', () =>
    Effect.gen(function* () {
      const s = yield* setup(true);
      yield* ensureVirtual(s.registry, { cwd: '/proj' });
      const blob = s.registry.get(virtualSessionAtom);
      assert.isNotNull(blob);
      s.registry.set(pendingWorkstreamAtom, { blobId: blob?.id ?? '', workstreamId: 'w' });
      yield* discardVirtual(s.registry);
      assert.isNull(s.registry.get(pendingWorkstreamAtom));
      yield* ensureVirtual(s.registry, { cwd: '/proj' });
      s.registry.set(pendingWorkstreamAtom, { blobId: 'some-other-blob', workstreamId: 'w' });
      yield* discardVirtual(s.registry);
      assert.isNull(s.registry.get(pendingWorkstreamAtom));
    }).pipe(Effect.scoped),
  );
});
