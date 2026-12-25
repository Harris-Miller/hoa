import { join, resolve } from 'node:path/posix';

import { assert, describe, it } from '@effect/vitest';
import { toLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { emptySessionTranscript } from '@lib/orchestration/harness/sessionUpdateReducer';
import { Effect } from 'effect';
import { AtomRegistry } from 'effect/reactivity';

import { createHostRuntime } from '../createHostRuntime.ts';
import { hubControlAtom, hubSessionModeAtom } from '../host/hubControl.ts';
import { bindHostRuntime } from '../hostRuntime.ts';
import { seedHub } from './hubProjects.testing.ts';
import { addProject, upsertTrackedSessions } from './legacyStores.testing.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { refreshProjects } from './projects.atoms.ts';
import { sessionHistorySearchAtom } from './sessionHistorySearch.atoms.ts';
import { offlineSelectionClearAtom } from './virtualSession.atoms.ts';

const WORKSPACE_FILE = join(resolve('/workspace'), 'x.code-workspace');
const NEW_DIR = resolve('/new');

bindHostRuntime(createHostRuntime(mockHostLayer));

const [
  { backendHarnessSnapshotAtom, selectedAtom },
  { sessionListScopeAtom },
  { workspaceDirectoriesAtom, workspaceFolderPathsAtom },
  workspaceFolders,
] = await Promise.all([
  import('./backendState.atoms.ts'),
  import('./sessionListScope.atoms.ts'),
  import('./workspaceFolderPaths.atoms.ts'),
  import('./workspaceFolders.ts'),
]);

const { bootWorkspaceFolders, handleWorkspaceFoldersChanged } = workspaceFolders;

describe('workspace folder policy', () => {
  it.effect.each([true, false])(
    'clears the Hub Selection when the final folder is removed (connected: %s)',
    connected =>
      Effect.gen(function* () {
        const registry = AtomRegistry.make();
        const selections: unknown[] = [];
        registry.set(workspaceFolderPathsAtom, [resolve('/workspace')]);
        registry.set(selectedAtom, { _tag: 'Session', launchTarget: 'codex-acp', sessionId: 'current' });
        registry.set(hubSessionModeAtom, true);
        if (connected) {
          registry.set(hubControlAtom, {
            instance: Symbol('Hub'),
            select: selection =>
              Effect.sync(() => {
                selections.push(selection);
              }),
            subscribe: () => Effect.void,
            unsubscribe: () => Effect.void,
            patchSettings: () => Effect.succeed(undefined),
            command: () => Effect.die('Clearing Selection must leave the Session attached'),
          });
        }

        yield* handleWorkspaceFoldersChanged(registry, { paths: [] }).pipe(Effect.provide(mockHostLayer));

        assert.isUndefined(registry.get(selectedAtom));
        assert.deepStrictEqual(selections, connected ? [null] : []);
        assert.strictEqual(registry.get(offlineSelectionClearAtom), !connected);
        registry.dispose();
      }),
  );

  it.effect('boot stores folder paths and derived list scope', () =>
    Effect.gen(function* () {
      const registry = AtomRegistry.make();
      yield* bootWorkspaceFolders(registry, { paths: [] }).pipe(Effect.provide(mockHostLayer));

      assert.deepStrictEqual(registry.get(workspaceFolderPathsAtom), []);
      assert.deepStrictEqual(registry.get(sessionListScopeAtom), { _tag: 'Skip' });
      registry.dispose();
    }),
  );

  it.effect('same first folder updates the folder set and directories without tearing down sessions', () =>
    Effect.gen(function* () {
      const registry = AtomRegistry.make();
      registry.set(workspaceFolderPathsAtom, ['/workspace', '/old']);
      updateHarnessSnapshot(registry, 'codex-acp', () => ({
        ...registry.get(backendHarnessSnapshotAtom('codex-acp')),
        phase: 'ready',
        sessions: {
          session: {
            cwd: '/workspace',
            sessionId: 'session',
            status: 'active',
            transcript: emptySessionTranscript(),
          },
        },
      }));

      yield* handleWorkspaceFoldersChanged(registry, {
        paths: [resolve('/workspace'), NEW_DIR],
        workspaceFile: WORKSPACE_FILE,
      }).pipe(Effect.provide(mockHostLayer));

      assert.deepStrictEqual(registry.get(workspaceFolderPathsAtom), [resolve('/workspace'), NEW_DIR]);
      assert.deepStrictEqual(registry.get(workspaceDirectoriesAtom), {
        additionalDirectories: [NEW_DIR],
        workspaceFile: WORKSPACE_FILE,
      });
      assert.strictEqual(registry.get(backendHarnessSnapshotAtom('codex-acp')).sessions.session.status, 'active');
      registry.dispose();
    }),
  );

  it.effect('clears search when the first workspace changes, including while history is hidden', () =>
    Effect.gen(function* () {
      const registry = AtomRegistry.make();
      registry.set(workspaceFolderPathsAtom, ['/workspace']);
      registry.set(sessionHistorySearchAtom, { scope: '/workspace', query: 'old search' });
      yield* handleWorkspaceFoldersChanged(registry, { paths: ['/new'] }).pipe(Effect.provide(mockHostLayer));
      assert.deepStrictEqual(registry.get(sessionHistorySearchAtom), { scope: '/new', query: '' });
      registry.dispose();
    }),
  );

  it.effect('a changed first folder with a ready backend hydrates the new Workspace cwd from the tracked store', () =>
    Effect.gen(function* () {
      const registry = AtomRegistry.make();
      yield* seedHub(registry);
      yield* addProject('/new');
      yield* addProject('/elsewhere');
      yield* refreshProjects(registry);
      registry.set(workspaceFolderPathsAtom, ['/old']);
      updateHarnessSnapshot(registry, 'codex-acp', current => ({ ...current, phase: 'ready' }));
      yield* upsertTrackedSessions(toLaunchTarget('codex-acp'), [
        { cwd: '/new', sessionId: 'tracked' },
        { cwd: '/elsewhere', sessionId: 'other' },
      ]);

      yield* handleWorkspaceFoldersChanged(registry, { paths: ['/new'] }).pipe(Effect.provide(mockHostLayer));

      assert.deepStrictEqual(
        registry.get(backendHarnessSnapshotAtom('codex-acp')).sessionHistory.map(entry => entry.sessionId),
        ['tracked'],
      );
      registry.dispose();
    }).pipe(Effect.scoped),
  );

  it.effect('clearing first folder clears Virtual and Selected without a ready backend', () =>
    Effect.gen(function* () {
      const registry = AtomRegistry.make();
      registry.set(workspaceFolderPathsAtom, ['/workspace']);
      registry.set(selectedAtom, { _tag: 'Virtual' });

      yield* handleWorkspaceFoldersChanged(registry, { paths: [] }).pipe(Effect.provide(mockHostLayer));

      assert.deepStrictEqual(registry.get(workspaceFolderPathsAtom), []);
      assert.isUndefined(registry.get(selectedAtom));
      registry.dispose();
    }),
  );
});
