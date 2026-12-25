import { assert, describe, it } from '@effect/vitest';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { Effect } from 'effect';

import { directoryProject } from '../host/project.testing.ts';
import { CODEX, freshRegistry } from './fakeAgent.testing.ts';
import { pinnedEntriesAtom, pinnedSessionsAtom } from './pinnedSessions.atoms.ts';
import { projectsAtom, windowProjectIdAtom } from './projectsState.atoms.ts';
import { sessionListScopeAtom } from './sessionListScope.atoms.ts';

describe('pinnedEntriesAtom', () => {
  it.effect('shows pins of sessions in a listed Project and hides (but keeps) the others', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      const proj = directoryProject('/proj');
      const scratch = directoryProject('/scratch');
      updateHarnessSnapshot(registry, CODEX, current => ({
        ...current,
        sessionHistory: [
          { cwd: '/proj', projectId: proj.id, sessionId: 'in' },
          { cwd: '/scratch', projectId: scratch.id, sessionId: 'out' },
        ],
      }));
      registry.set(pinnedSessionsAtom(CODEX), [
        { cwd: '/proj', sessionId: 'in' },
        { cwd: '/scratch', sessionId: 'out' },
      ]);
      registry.set(projectsAtom, [proj]);
      const ids = () => registry.get(pinnedEntriesAtom).map(entry => entry.sessionId);
      assert.deepStrictEqual(ids(), ['in']);
      assert.strictEqual(registry.get(pinnedSessionsAtom(CODEX)).length, 2);
      registry.set(projectsAtom, [proj, scratch]);
      assert.sameMembers(ids(), ['in', 'out']);
      registry.set(sessionListScopeAtom, { _tag: 'Cwd', cwd: '/scratch' });
      registry.set(windowProjectIdAtom, scratch.id);
      assert.deepStrictEqual(ids(), ['out']);
    }).pipe(Effect.scoped),
  );

  it.effect("an archived Project's pins are hidden until it is unarchived", () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      const proj = directoryProject('/proj');
      updateHarnessSnapshot(registry, CODEX, current => ({
        ...current,
        sessionHistory: [{ cwd: '/proj', projectId: proj.id, sessionId: 'in' }],
      }));
      registry.set(pinnedSessionsAtom(CODEX), [{ cwd: '/proj', sessionId: 'in' }]);
      registry.set(projectsAtom, [{ ...proj, archivedAt: 5 }]);
      assert.deepStrictEqual(registry.get(pinnedEntriesAtom), []);
      assert.lengthOf(registry.get(pinnedSessionsAtom(CODEX)), 1);
      registry.set(projectsAtom, [proj]);
      assert.deepStrictEqual(
        registry.get(pinnedEntriesAtom).map(entry => entry.sessionId),
        ['in'],
      );
    }).pipe(Effect.scoped),
  );
});
