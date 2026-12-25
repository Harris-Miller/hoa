import { assert, describe, it } from '@effect/vitest';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { Effect } from 'effect';
import { AsyncResult } from 'effect/reactivity';

import { directoryProject } from '../host/project.testing.ts';
import { CODEX, freshRegistry } from './fakeAgent.testing.ts';
import { listedSessionHistoryAtom, visibleListedSessionHistoryAtom } from './listedCwds.atoms.ts';
import { projectsAtom, windowProjectIdAtom } from './projectsState.atoms.ts';
import { sessionListScopeAtom } from './sessionListScope.atoms.ts';
import { userSettingsDocumentAtom } from './userSettings/userSettingsDocument.atoms.ts';
import { workstreamsAtom } from './workstreamsState.atoms.ts';

describe('listed cwds', () => {
  it.effect('restricts Session History rows to listed cwds and tracks Projects', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      const a = directoryProject('/a');
      const other = directoryProject('/other');
      updateHarnessSnapshot(registry, CODEX, current => ({
        ...current,
        sessionHistory: [
          { cwd: '/a', projectId: a.id, sessionId: 'in' },
          { archived: true, cwd: '/a', projectId: a.id, sessionId: 'in-archived' },
          { cwd: '/other', projectId: other.id, sessionId: 'out' },
        ],
      }));
      registry.set(projectsAtom, [a]);
      const all = () => registry.get(listedSessionHistoryAtom).map(entry => entry.sessionId);
      const visible = () => registry.get(visibleListedSessionHistoryAtom).map(entry => entry.sessionId);
      assert.sameMembers(all(), ['in', 'in-archived']);
      assert.deepStrictEqual(visible(), ['in']);
      registry.set(userSettingsDocumentAtom, AsyncResult.success({ showArchived: true }));
      assert.sameMembers(visible(), ['in', 'in-archived']);
      registry.set(projectsAtom, [a, other]);
      assert.sameMembers(all(), ['in', 'in-archived', 'out']);
      registry.set(projectsAtom, [a, { ...other, archivedAt: 1 }]);
      assert.sameMembers(all(), ['in', 'in-archived']);
    }).pipe(Effect.scoped),
  );

  it.effect('lists no Session History rows when the scope is Skip', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      const a = directoryProject('/a');
      updateHarnessSnapshot(registry, CODEX, current => ({
        ...current,
        sessionHistory: [{ cwd: '/a', projectId: a.id, sessionId: 'in' }],
      }));
      registry.set(projectsAtom, [a]);
      registry.set(sessionListScopeAtom, { _tag: 'Skip' });
      assert.deepStrictEqual(registry.get(listedSessionHistoryAtom), []);
      assert.deepStrictEqual(registry.get(visibleListedSessionHistoryAtom), []);
    }).pipe(Effect.scoped),
  );

  it.effect("restricts Session History rows to the window Project's sessions, archived on desktop or not", () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      const window = directoryProject('/w', { archivedAt: 9 });
      const sameCwdOther = directoryProject('/w', { additionalDirectories: ['/lib'] });
      updateHarnessSnapshot(registry, CODEX, current => ({
        ...current,
        sessionHistory: [
          { cwd: '/w', projectId: window.id, sessionId: 'in' },
          { cwd: '/w', projectId: sameCwdOther.id, sessionId: 'same-cwd-other-project' },
          { cwd: '/a', sessionId: 'out' },
        ],
      }));
      registry.set(projectsAtom, [window, sameCwdOther]);
      registry.set(windowProjectIdAtom, window.id);
      registry.set(sessionListScopeAtom, { _tag: 'Cwd', cwd: '/w' });
      assert.deepStrictEqual(
        registry.get(listedSessionHistoryAtom).map(entry => entry.sessionId),
        ['in'],
      );
      assert.deepStrictEqual(
        registry.get(visibleListedSessionHistoryAtom).map(entry => entry.sessionId),
        ['in'],
      );
    }).pipe(Effect.scoped),
  );

  it.effect('keeps Workstream-owned rows in the VS Code window, which has no page for them', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      const a = directoryProject('/a');
      updateHarnessSnapshot(registry, CODEX, current => ({
        ...current,
        sessionHistory: [{ cwd: '/a', projectId: a.id, sessionId: 'owned' }],
      }));
      registry.set(projectsAtom, [a]);
      registry.set(userSettingsDocumentAtom, AsyncResult.success({ workstreamsEnabled: true }));
      registry.set(workstreamsAtom, [
        {
          archived: false,
          createdAt: 0,
          defaultAdditionalDirectories: [],
          defaultCwd: null,
          id: 'w',
          name: 'W',
          ordinal: 0,
          sessions: [{ launchTarget: CODEX, sessionId: 'owned' }],
        },
      ]);
      const ids = () => registry.get(visibleListedSessionHistoryAtom).map(entry => entry.sessionId);
      assert.deepStrictEqual(ids(), []);
      registry.set(windowProjectIdAtom, a.id);
      registry.set(sessionListScopeAtom, { _tag: 'Cwd', cwd: '/a' });
      assert.deepStrictEqual(ids(), ['owned']);
    }).pipe(Effect.scoped),
  );

  it.effect('updates visible rows when Projects are added and removed', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      const a = directoryProject('/a');
      updateHarnessSnapshot(registry, CODEX, current => ({
        ...current,
        sessionHistory: [{ cwd: '/a', projectId: a.id, sessionId: 'in' }],
      }));
      const visible = () => registry.get(visibleListedSessionHistoryAtom).map(entry => entry.sessionId);
      assert.deepStrictEqual(visible(), []);
      registry.set(projectsAtom, [a]);
      assert.deepStrictEqual(visible(), ['in']);
      registry.set(projectsAtom, []);
      assert.deepStrictEqual(visible(), []);
    }).pipe(Effect.scoped),
  );
});
