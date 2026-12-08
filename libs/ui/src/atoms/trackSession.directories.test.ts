/** Tracking a Workspace session makes only the Workspace cwd a Project (no Additional directories, no workspace file), and the session joins it. */
import { join, resolve } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import { Effect } from 'effect';

import { hubStore } from '../host/hubStore.ts';
import { backendHarnessSnapshotAtom } from './backendState.atoms.ts';
import { CODEX, freshRegistry } from './fakeAgent.testing.ts';
import { seedHub } from './hubProjects.testing.ts';
import { windowProjectIdAtom } from './projectsState.atoms.ts';
import { sessionListScopeAtom } from './sessionListScope.atoms.ts';
import { trackSession } from './trackSession.ts';

const W = resolve('/w');
const LIB_A = resolve('/lib/a');
const LIB_B = resolve('/lib/b');
const WORKSPACE_FILE = join(W, 'app.code-workspace');

describe('trackSession in a Workspace', () => {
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
    }).pipe(Effect.scoped),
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
    }).pipe(Effect.scoped),
  );
});
