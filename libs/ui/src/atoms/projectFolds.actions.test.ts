/** Existing linked-worktree Projects act as one with their repo's Project across views and actions (host/projectFolds.ts). */
import { assert, describe, it } from '@effect/vitest';
import { defaultSettings } from '@lib/hoa-home';
import { Effect, Fiber } from 'effect';
import { AsyncResult } from 'effect/reactivity';

import { initialSessionSnapshot } from '../host/acpSessionBootstrap.ts';
import { groupAndSortSessionsForNav } from '../host/groupAndSortSessionsForNav.ts';
import { hubStore } from '../host/hubStore.ts';
import { backendHarnessSnapshotAtom } from './backendState.atoms.ts';
import { advertise, CODEX, freshRegistry, installFakeAgent } from './fakeAgent.testing.ts';
import { handoffSourceKey, handoffSourcesAtom, updateHandoffSource } from './handoffState.atoms.ts';
import { updateHarnessSnapshot } from './harnessSnapshot.ts';
import { seedHub } from './hubProjects.testing.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { pinProjectIn, projectMembershipAtom, refreshProjects, unarchiveProjectIn } from './projects.atoms.ts';
import {
  pickerProjectsAtom,
  projectFoldsAtom,
  projectsAtom,
  worktreeFoldsAtom,
  worktreeFoldsLookupAtom,
} from './projectsState.atoms.ts';
import { archiveProject } from './sessionTeardown.ts';
import { userSettingsDocumentAtom } from './userSettings/userSettingsDocument.atoms.ts';

/** A repo with a primary checkout Project, a linked-worktree Project, and an unrelated one; git said wt -> main. */
const setup = Effect.fnUntraced(function* (options: { readonly gitAnswers?: boolean } = {}) {
  const calls: string[] = [];
  const registry = yield* freshRegistry;
  yield* installFakeAgent(calls);
  advertise(registry, CODEX, { agentCapabilities: { sessionCapabilities: { close: {} } } });
  const { projects } = yield* seedHub(registry, ['/repo', '/repo-wt', '/other']);
  const [main, wt, other] = projects;
  if (options.gitAnswers !== false) registry.set(worktreeFoldsAtom, new Map([[wt.id, main.id]]));
  updateHarnessSnapshot(registry, CODEX, current => ({
    ...current,
    sessionHistory: [
      { cwd: '/repo', projectId: main.id, sessionId: 'main-s', updatedAt: '2024-01-01T00:00:00.000Z' },
      { cwd: '/repo-wt', projectId: wt.id, sessionId: 'wt-s', updatedAt: '2024-02-01T00:00:00.000Z' },
      { cwd: '/other', projectId: other.id, sessionId: 'other-s', updatedAt: '2024-03-01T00:00:00.000Z' },
    ],
    sessions: {
      'main-s': { ...initialSessionSnapshot('main-s', 'active'), cwd: '/repo' },
      'wt-s': { ...initialSessionSnapshot('wt-s', 'active'), cwd: '/repo-wt' },
      'other-s': { ...initialSessionSnapshot('other-s', 'active'), cwd: '/other' },
    },
  }));
  const status = (sessionId: string) => registry.get(backendHarnessSnapshotAtom(CODEX)).sessions[sessionId]?.status;
  const archivedAt = (id: string) =>
    hubStore.listProjects({}).pipe(Effect.map(list => list.find(project => project.id === id)?.archivedAt));
  return { archivedAt, calls, main, other, registry, status, wt };
});

describe('a folded linked-worktree Project', () => {
  it.effect('membership of the primary covers the linked Project too', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      assert.sameMembers(
        s.registry.get(projectMembershipAtom(s.main.id)).activeSessions.map(target => target.sessionId),
        ['main-s', 'wt-s'],
      );
      assert.deepStrictEqual(
        s.registry.get(projectMembershipAtom(s.other.id)).activeSessions.map(target => target.sessionId),
        ['other-s'],
      );
    }).pipe(Effect.scoped),
  );

  it.effect('Archive of the primary archives the linked Project, closes both sessions and drops both rows', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      updateHandoffSource(s.registry, handoffSourceKey(CODEX, 'wt-s'), () => ({
        archiveOffer: true,
        projectId: s.wt.id,
      }));
      yield* archiveProject(s.registry, s.main.id);
      assert.isNotNull(yield* s.archivedAt(s.main.id));
      assert.isNotNull(yield* s.archivedAt(s.wt.id));
      assert.isNull(yield* s.archivedAt(s.other.id));
      assert.sameMembers(s.calls, ['close:main-s', 'close:wt-s']);
      assert.strictEqual(s.status('wt-s'), 'inactive');
      assert.strictEqual(s.status('other-s'), 'active');
      assert.deepStrictEqual(
        s.registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory.map(row => row.sessionId),
        ['other-s'],
      );
      assert.deepStrictEqual(Object.keys(s.registry.get(handoffSourcesAtom)), []);
    }).pipe(Effect.scoped),
  );

  it.effect('Archive issued while the fold lookup is pending waits for it and still covers the linked Project', () =>
    Effect.gen(function* () {
      const s = yield* setup({ gitAnswers: false });
      let land!: () => void;
      s.registry.set(
        worktreeFoldsLookupAtom,
        new Promise<void>(resolve => {
          land = () => {
            s.registry.set(worktreeFoldsAtom, new Map([[s.wt.id, s.main.id]]));
            resolve();
          };
        }),
      );
      const archiving = yield* Effect.forkChild(archiveProject(s.registry, s.main.id));
      yield* Effect.promise(
        () =>
          new Promise(resolve => {
            setTimeout(resolve, 20);
          }),
      );
      assert.isNull(yield* s.archivedAt(s.main.id));
      land();
      yield* Fiber.join(archiving);
      assert.isNotNull(yield* s.archivedAt(s.main.id));
      assert.isNotNull(yield* s.archivedAt(s.wt.id));
    }).pipe(Effect.scoped),
  );

  it.effect('Archive waiting on a lookup that is replaced by a newer one waits for the newer one', () =>
    Effect.gen(function* () {
      const s = yield* setup({ gitAnswers: false });
      const sleep = () =>
        Effect.promise(
          () =>
            new Promise(resolve => {
              setTimeout(resolve, 20);
            }),
        );
      let landFirst!: () => void;
      let landSecond!: () => void;
      s.registry.set(
        worktreeFoldsLookupAtom,
        new Promise<void>(resolve => {
          landFirst = resolve;
        }),
      );
      const archiving = yield* Effect.forkChild(archiveProject(s.registry, s.main.id));
      yield* sleep();
      // A newer lookup replaces the pending one; the older one finishes first and its (dropped) result changes nothing.
      s.registry.set(
        worktreeFoldsLookupAtom,
        new Promise<void>(resolve => {
          landSecond = () => {
            s.registry.set(worktreeFoldsAtom, new Map([[s.wt.id, s.main.id]]));
            resolve();
          };
        }),
      );
      landFirst();
      yield* sleep();
      assert.isNull(yield* s.archivedAt(s.main.id));
      landSecond();
      yield* Fiber.join(archiving);
      assert.isNotNull(yield* s.archivedAt(s.main.id));
      assert.isNotNull(yield* s.archivedAt(s.wt.id));
    }).pipe(Effect.scoped),
  );

  it.effect('Unarchive of the primary brings the linked Project back with it; nothing is deleted', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* archiveProject(s.registry, s.main.id);
      yield* unarchiveProjectIn(s.registry, s.main.id).pipe(Effect.provide(mockHostLayer));
      assert.isNull(yield* s.archivedAt(s.main.id));
      assert.isNull(yield* s.archivedAt(s.wt.id));
      assert.strictEqual(s.registry.get(projectsAtom).length, 3);
    }).pipe(Effect.scoped),
  );

  it.effect('the pickers offer the primary only; the linked Project returns once the fold dissolves', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const ids = () => s.registry.get(pickerProjectsAtom).map(project => project.id);
      assert.sameMembers(ids(), [s.main.id, s.other.id]);
      // Git can no longer say (worktree removed, git missing): both are plain Projects again.
      s.registry.set(worktreeFoldsAtom, new Map());
      assert.sameMembers(ids(), [s.main.id, s.wt.id, s.other.id]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    'a linked Project archived on its own stays a separate Project and never lists under the active primary',
    () =>
      Effect.gen(function* () {
        const s = yield* setup();
        yield* hubStore.archiveProject({ id: s.wt.id });
        yield* refreshProjects(s.registry);
        assert.strictEqual(s.registry.get(projectFoldsAtom).size, 0);
        s.registry.set(userSettingsDocumentAtom, AsyncResult.success({ ...defaultSettings, showArchived: true }));
        assert.sameMembers(
          s.registry.get(pickerProjectsAtom).map(project => project.id),
          [s.main.id, s.wt.id, s.other.id],
        );
        const groups = groupAndSortSessionsForNav(
          s.registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory,
          s.registry.get(projectsAtom),
          s.registry.get(projectFoldsAtom),
        );
        const sessionsOf = (id: string) =>
          groups.find(group => group.project.id === id)?.sessions.map(entry => entry.sessionId);
        assert.deepStrictEqual(sessionsOf(s.main.id), ['main-s']);
        assert.deepStrictEqual(sessionsOf(s.wt.id), ['wt-s']);
        // Archiving the primary then only touches the primary, and the archived linked Project is not in its membership.
        assert.deepStrictEqual(
          s.registry.get(projectMembershipAtom(s.main.id)).activeSessions.map(target => target.sessionId),
          ['main-s'],
        );
      }).pipe(Effect.scoped),
  );

  it.effect('pinning the primary pins the whole group, linked sessions included', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* pinProjectIn(s.registry, s.main.id);
      const groups = groupAndSortSessionsForNav(
        s.registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory,
        s.registry.get(projectsAtom),
        s.registry.get(projectFoldsAtom),
      );
      assert.deepStrictEqual(
        groups.map(group => [group.project.id, group.sessions.map(entry => entry.sessionId)]),
        [
          [s.main.id, ['wt-s', 'main-s']],
          [s.other.id, ['other-s']],
        ],
      );
    }).pipe(Effect.scoped),
  );

  it.effect('with git unable to answer, nothing folds: Archive of one Project touches only that Project', () =>
    Effect.gen(function* () {
      const s = yield* setup({ gitAnswers: false });
      yield* archiveProject(s.registry, s.main.id);
      assert.isNotNull(yield* s.archivedAt(s.main.id));
      assert.isNull(yield* s.archivedAt(s.wt.id));
      assert.strictEqual(s.status('wt-s'), 'active');
    }).pipe(Effect.scoped),
  );
});
