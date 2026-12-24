/** Tracking a Workspace session makes only the Workspace cwd a Project (no Additional directories, no workspace file), and the session joins it. */
import { join, resolve } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { Effect } from 'effect';

import { hubStore } from '../host/hubStore.ts';
import { backendHarnessSnapshotAtom } from './backendState.atoms.ts';
import { CODEX, freshRegistry } from './fakeAgent.testing.ts';
import { seedHub } from './hubProjects.testing.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { windowProjectIdAtom } from './projectsState.atoms.ts';
import { sessionListScopeAtom } from './sessionListScope.atoms.ts';
import { settleTrackedSessionWrites, startTrackedSessions } from './trackedSessions/index.ts';
import { trackSession } from './trackSession.ts';

const W = resolve('/w');
const LIB_A = resolve('/lib/a');
const LIB_B = resolve('/lib/b');
const WORKSPACE_FILE = join(W, 'app.code-workspace');

describe('trackSession in a Workspace', () => {
  it.effect('forks inherit both Project and Workstream, including a projectless source', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      const { projects } = yield* seedHub(registry, [W]);
      const workstream = yield* hubStore.createWorkstream({ name: 'Stream' });
      for (const [sessionId, projectId] of [
        ['source-project', projects[0].id],
        ['source-projectless', undefined],
      ] as const) {
        yield* hubStore.createTrackedSession({
          launchTarget: CODEX,
          membership: projectId === undefined ? { _tag: 'projectless' } : { _tag: 'project', projectId },
          origin: 'created',
          record: { cwd: W, sessionId },
          workstreamId: workstream.id,
        });
        updateHarnessSnapshot(registry, CODEX, current => ({
          ...current,
          sessionHistory: [
            ...current.sessionHistory,
            { cwd: W, sessionId, ...(projectId === undefined ? {} : { projectId }) },
          ],
        }));
      }
      const stop = yield* startTrackedSessions(registry, CODEX);
      yield* Effect.addFinalizer(() => Effect.sync(stop));
      for (const source of ['source-project', 'source-projectless']) {
        yield* trackSession(
          registry,
          CODEX,
          { cwd: W, sessionId: `fork-${source}` },
          {
            inheritFrom: { launchTarget: CODEX, sessionId: source },
            origin: 'fork',
          },
        );
      }
      yield* Effect.promise(settleTrackedSessionWrites);
      const rows = yield* hubStore.listTrackedSessions({ launchTarget: CODEX });
      const projectFork = rows.find(row => row.sessionId === 'fork-source-project');
      const projectlessFork = rows.find(row => row.sessionId === 'fork-source-projectless');
      assert.strictEqual(projectFork?.projectId, projects[0].id);
      assert.strictEqual(projectFork?.workstreamId, workstream.id);
      assert.isNull(projectlessFork?.projectId);
      assert.strictEqual(projectlessFork?.workstreamId, workstream.id);
    }).pipe(Effect.scoped, Effect.provide(mockHostLayer)),
  );

  it.effect('the window Project is the Workspace cwd only, and the session joins it', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      yield* seedHub(registry);
      registry.set(sessionListScopeAtom, { _tag: 'Cwd', cwd: W });

      yield* trackSession(
        registry,
        CODEX,
        { additionalDirectories: [LIB_A, LIB_B], cwd: W, sessionId: 's1', workspaceFile: WORKSPACE_FILE },
        { origin: 'created' },
      );

      const projects = yield* hubStore.listProjects({});
      assert.deepStrictEqual(
        projects.map(project => [project.cwd, project.additionalDirectories, project.workspaceFile]),
        [[W, [], null]],
      );
      assert.strictEqual(registry.get(windowProjectIdAtom), projects[0]?.id);
      assert.strictEqual(registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory[0]?.projectId, projects[0]?.id);
      const text = JSON.stringify(projects);
      assert.notInclude(text, LIB_A);
      assert.notInclude(text, LIB_B);
      assert.notInclude(text, WORKSPACE_FILE);
    }).pipe(Effect.scoped, Effect.provide(mockHostLayer)),
  );

  it.effect('an archived window Project counts as existing: it is neither unarchived nor duplicated', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      const { projects } = yield* seedHub(registry, [W]);
      yield* hubStore.archiveProject({ id: projects[0].id });
      registry.set(sessionListScopeAtom, { _tag: 'Cwd', cwd: W });

      yield* trackSession(registry, CODEX, { cwd: W, sessionId: 's1' }, { origin: 'created' });

      const after = yield* hubStore.listProjects({});
      assert.lengthOf(after, 1);
      assert.isNotNull(after[0]?.archivedAt);
      assert.strictEqual(registry.get(windowProjectIdAtom), projects[0].id);
    }).pipe(Effect.scoped, Effect.provide(mockHostLayer)),
  );
});
