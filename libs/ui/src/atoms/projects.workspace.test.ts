/** Workspace projects: adding, hydrating, listing, grouping and Stop tracking through the Project resolution seam. */
import { resolve } from 'node:path/posix';

import { assert, describe, it } from '@effect/vitest';
import {
  addProject,
  isWorkspaceFilePath,
  readProjects,
  readTrackedSessions,
  trackedSessionRows,
  trackedSessionsPath,
  upsertTrackedSessions,
} from '@lib/hoa-home';
import { mapFsTestServices } from '@lib/hoa-home/testing';
import type { MapFsEntry } from '@lib/hoa-home/testing';
import { Effect, FileSystem, Layer, PlatformError } from 'effect';

import { makeRecordingAnalytics, summarize } from '../analytics/recordingAnalytics.testing.ts';
import { trackEvent } from '../analytics/trackEvent.ts';
import { projectAdded } from '../analytics/catalog.ts';
import { toLaunchTarget } from '../host/agentLaunchTarget.ts';
import { groupAndSortSessionsForNav } from '../host/groupAndSortSessionsForNav.ts';
import { initialSessionSnapshot } from '../host/acpSessionBootstrap.ts';

import { backendHarnessSnapshotAtom } from './backendState.atoms.ts';
import { CLAUDE, CODEX, freshRegistry } from './fakeAgent.testing.ts';
import { hydrateHarnessCaches } from './harnessHydration.ts';
import { updateHarnessSnapshot } from './harnessSnapshot.ts';
import { listedCwdsAtom, listedSessionHistoryAtom } from './listedCwds.atoms.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import {
  addProjectToApp,
  projectMembershipAtom,
  projectsAtom,
  projectsLoadedAtom,
  removeProjectEverywhere,
  repickProject,
} from './projects.atoms.ts';
import { settleTrackedSessionWrites } from './trackedSessions.ts';
import { applyExternalTrackedSessions } from './trackedSessionsWatch.ts';
import { refreshWorkspaceProject, workspaceFilesAtom } from './workspaceFiles.atoms.ts';

const W = resolve('/home/operator/work/app.code-workspace');
const [A, B] = [resolve('/home/operator/a'), resolve('/home/operator/b')];
const codex = toLaunchTarget(CODEX);

const setup = Effect.fnUntraced(function* () {
  const store = new Map<string, MapFsEntry>();
  const analytics = makeRecordingAnalytics();
  const layer = Layer.mergeAll(mockHostLayer, mapFsTestServices(store), analytics.layer);
  const registry = yield* freshRegistry;
  registry.set(projectsLoadedAtom, true);
  const writeWorkspace = (content: string, path = W) => {
    store.set(path, { kind: 'file', content });
  };
  const add = (project: string) =>
    addProjectToApp(registry, project).pipe(
      trackEvent(projectAdded(isWorkspaceFilePath(project) ? 'workspace_file' : 'directory'), result => result.added),
      Effect.provide(layer),
    );
  const history = () => registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory.map(row => row.sessionId);
  return { add, analytics, history, layer, registry, store, writeWorkspace };
});

describe('adding a Workspace project', () => {
  it.effect('resolves the file, lists its first folder and hydrates the Tracked sessions stamped there', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      s.writeWorkspace('{"folders":[{"path":"/home/operator/a"},{"path":"/home/operator/b"}]}');
      yield* upsertTrackedSessions(codex, [
        { cwd: A, sessionId: 'in-ws', workspaceFile: W },
        { cwd: B, sessionId: 'second-folder' },
      ]).pipe(Effect.provide(s.layer));
      const result = yield* s.add(W);
      assert.deepStrictEqual(result, { added: true, kind: 'workspace_file' });
      assert.deepStrictEqual(s.registry.get(projectsAtom), [W]);
      assert.deepStrictEqual(s.registry.get(listedCwdsAtom), [A]);
      assert.deepStrictEqual(s.history(), ['in-ws']);
      assert.deepStrictEqual(summarize(s.analytics.events), [
        { name: 'project_added', properties: { kind: 'workspace_file' } },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect('retains an errored Project when the file has no usable folder', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      s.writeWorkspace('{"folders":[{"uri":"vscode-remote://box/srv"}]}');
      const result = yield* s.add(W);
      assert.isDefined(result.error);
      assert.deepStrictEqual(s.registry.get(projectsAtom), [W]);
      assert.deepStrictEqual((yield* readProjects().pipe(Effect.provide(s.layer))).projects, [W]);
      assert.deepStrictEqual(summarize(s.analytics.events), [
        { name: 'project_added', properties: { kind: 'workspace_file' } },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect('keeps an outside-home pick errored even when it is readable', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const outside = '/outside/app.code-workspace';
      s.writeWorkspace(JSON.stringify({ folders: [{ path: A }] }), outside);
      const result = yield* s.add(outside);
      assert.isDefined(result.error);
      assert.deepStrictEqual(s.registry.get(projectsAtom), [outside]);
      yield* refreshWorkspaceProject(s.registry, outside).pipe(Effect.provide(s.layer));
      assert.strictEqual(s.registry.get(workspaceFilesAtom)[outside]?._tag, 'Failed');
    }).pipe(Effect.scoped),
  );

  it.effect('counts only a new Project: re-adding records no second event', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      s.writeWorkspace('{"folders":[{"path":"/home/operator/a"}]}');
      yield* s.add(W);
      assert.deepStrictEqual(yield* s.add(W), { added: false, kind: 'workspace_file' });
      yield* s.add(resolve('/home/operator/dir'));
      assert.deepStrictEqual(
        summarize(s.analytics.events).map(event => event.properties),
        [{ kind: 'workspace_file' }, { kind: 'directory' }],
      );
    }).pipe(Effect.scoped),
  );
});

describe('startup with Workspace projects', () => {
  it.effect('an unresolvable file keeps the Project and lists nothing, its rows stay dormant', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* addProject(W).pipe(Effect.provide(s.layer));
      yield* upsertTrackedSessions(codex, [{ cwd: A, sessionId: 'dormant', workspaceFile: W }]).pipe(
        Effect.provide(s.layer),
      );
      const unsubscribe = yield* hydrateHarnessCaches(s.registry).pipe(Effect.provide(s.layer));
      yield* Effect.promise(settleTrackedSessionWrites);
      assert.deepStrictEqual(s.registry.get(projectsAtom), [W]);
      assert.deepStrictEqual(s.registry.get(listedCwdsAtom), []);
      assert.strictEqual(s.registry.get(workspaceFilesAtom)[W]?._tag, 'Failed');
      assert.deepStrictEqual(s.history(), []);
      unsubscribe();
    }).pipe(Effect.scoped),
  );

  it.effect('a readable file lists its first folder and hydrates its sessions', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      s.writeWorkspace('{"folders":[{"path":"/home/operator/a"},{"path":"/home/operator/b"}]}');
      yield* addProject(W).pipe(Effect.provide(s.layer));
      yield* upsertTrackedSessions(codex, [{ cwd: A, sessionId: 's1', workspaceFile: W }]).pipe(
        Effect.provide(s.layer),
      );
      const unsubscribe = yield* hydrateHarnessCaches(s.registry).pipe(Effect.provide(s.layer));
      yield* Effect.promise(settleTrackedSessionWrites);
      assert.deepStrictEqual(s.registry.get(listedCwdsAtom), [A]);
      assert.deepStrictEqual(s.history(), ['s1']);
      unsubscribe();
    }).pipe(Effect.scoped),
  );
});

describe('polling with Workspace projects', () => {
  it.effect('loads an externally tracked session by its workspace stamp after the first folder changes', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      s.writeWorkspace(JSON.stringify({ folders: [{ path: A }, { path: B }] }));
      yield* s.add(W);
      yield* upsertTrackedSessions(codex, [{ cwd: B, sessionId: 'external', workspaceFile: W }]).pipe(
        Effect.provide(s.layer),
      );

      const settled = yield* applyExternalTrackedSessions(s.registry, CODEX).pipe(Effect.provide(s.layer));
      assert.isTrue(settled);
      const [entry] = s.registry.get(listedSessionHistoryAtom);
      assert.deepStrictEqual([entry.sessionId, entry.cwd, entry.workspaceFile], ['external', B, W]);
    }).pipe(Effect.scoped),
  );
});

describe('Projects sharing a first folder', () => {
  const D = A;
  const seed = Effect.fnUntraced(function* () {
    const s = yield* setup();
    s.registry.set(projectsAtom, [D, W]);
    s.registry.set(workspaceFilesAtom, { [W]: { _tag: 'Resolved', folders: [D, B] } });
    updateHarnessSnapshot(s.registry, CODEX, current => ({
      ...current,
      sessionHistory: [
        { cwd: D, sessionId: 'plain' },
        { cwd: D, sessionId: 'in-ws', workspaceFile: W },
      ],
      sessions: {
        plain: { ...initialSessionSnapshot('plain', 'active'), cwd: D },
        'in-ws': { ...initialSessionSnapshot('in-ws', 'active'), cwd: D, workspaceFile: W },
      },
    }));
    return s;
  });

  it.effect('groups each session under the Project it belongs to', () =>
    Effect.gen(function* () {
      const s = yield* seed();
      const groups = groupAndSortSessionsForNav(s.registry.get(listedSessionHistoryAtom), s.registry.get(projectsAtom));
      assert.deepStrictEqual(
        groups.map(group => [group.cwd, group.sessions.map(row => row.sessionId)]),
        [
          [D, ['plain']],
          [W, ['in-ws']],
        ],
      );
      assert.deepStrictEqual(
        s.registry.get(projectMembershipAtom(W)).activeSessions.map(t => t.sessionId),
        ['in-ws'],
      );
      assert.deepStrictEqual(
        s.registry.get(projectMembershipAtom(D)).activeSessions.map(t => t.sessionId),
        ['plain'],
      );
    }).pipe(Effect.scoped),
  );

  it.effect('removing an errored Workspace project restores dormant rows under their cwd Project', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* addProject(D).pipe(Effect.provide(s.layer));
      yield* addProject(W).pipe(Effect.provide(s.layer));
      yield* upsertTrackedSessions(codex, [{ cwd: D, sessionId: 'dormant', workspaceFile: W }]).pipe(
        Effect.provide(s.layer),
      );
      const unsubscribe = yield* hydrateHarnessCaches(s.registry).pipe(Effect.provide(s.layer));
      assert.deepStrictEqual(s.history(), []);
      yield* removeProjectEverywhere(s.registry, W).pipe(Effect.provide(s.layer));
      assert.deepStrictEqual(s.history(), ['dormant']);
      unsubscribe();
    }).pipe(Effect.scoped),
  );

  it.effect('removing the directory Project keeps the Workspace project rows, and the reverse', () =>
    Effect.gen(function* () {
      const s = yield* seed();
      yield* addProject(D).pipe(Effect.provide(s.layer));
      yield* addProject(W).pipe(Effect.provide(s.layer));
      yield* removeProjectEverywhere(s.registry, D).pipe(Effect.provide(s.layer));
      assert.deepStrictEqual(s.history(), ['in-ws']);

      const t = yield* seed();
      yield* addProject(D).pipe(Effect.provide(t.layer));
      yield* addProject(W).pipe(Effect.provide(t.layer));
      yield* removeProjectEverywhere(t.registry, W).pipe(Effect.provide(t.layer));
      assert.deepStrictEqual(t.history(), ['plain', 'in-ws']);
      assert.isUndefined(t.registry.get(workspaceFilesAtom)[W]);
    }).pipe(Effect.scoped),
  );
});

describe('re-reading and re-picking a Workspace project', () => {
  it.effect('a fixed file brings an errored Project back and hydrates its sessions', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* addProject(W).pipe(Effect.provide(s.layer));
      yield* upsertTrackedSessions(codex, [{ cwd: A, sessionId: 'back', workspaceFile: W }]).pipe(
        Effect.provide(s.layer),
      );
      s.registry.set(projectsAtom, [W]);
      yield* refreshWorkspaceProject(s.registry, W).pipe(Effect.provide(s.layer));
      assert.strictEqual(s.registry.get(workspaceFilesAtom)[W]?._tag, 'Failed');
      assert.deepStrictEqual(s.history(), []);

      s.writeWorkspace(JSON.stringify({ folders: [{ path: A }] }));
      yield* refreshWorkspaceProject(s.registry, W).pipe(Effect.provide(s.layer));
      assert.strictEqual(s.registry.get(workspaceFilesAtom)[W]?._tag, 'Resolved');
      assert.deepStrictEqual(s.history(), ['back']);
    }).pipe(Effect.scoped),
  );

  it.effect('re-pick moves the sessions stamped with the old file onto the new one', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const moved = resolve('/home/operator/work/moved.code-workspace');
      s.writeWorkspace(JSON.stringify({ folders: [{ path: A }, { path: B }] }), moved);
      yield* addProject(W).pipe(Effect.provide(s.layer));
      s.registry.set(projectsAtom, [W]);
      s.registry.set(workspaceFilesAtom, { [W]: { _tag: 'Failed', message: 'gone' } });
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessionHistory: [{ cwd: A, sessionId: 'kept', workspaceFile: W }],
      }));
      yield* repickProject(s.registry, W, moved).pipe(Effect.provide(s.layer));

      assert.deepStrictEqual(s.registry.get(projectsAtom), [moved]);
      const [row] = s.registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory;
      assert.deepStrictEqual([row.sessionId, row.workspaceFile, row.additionalDirectories], ['kept', moved, undefined]);
      assert.isUndefined(s.registry.get(workspaceFilesAtom)[W]);
    }).pipe(Effect.scoped),
  );
  it.effect('retries after a later target fails and keeps already moved rows', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const moved = resolve('/home/operator/work/moved.code-workspace');
      const targets = [CODEX, CLAUDE] as const;
      const row = {
        cwd: B,
        sessionId: 'kept',
        workspaceFile: W,
        additionalDirectories: [A],
        directoriesEdited: true as const,
      };
      s.writeWorkspace(JSON.stringify({ folders: [{ path: A }] }), moved);
      yield* addProject(W).pipe(Effect.provide(s.layer));
      s.registry.set(projectsAtom, [W]);
      for (const target of targets) {
        yield* upsertTrackedSessions(toLaunchTarget(target), [row]).pipe(Effect.provide(s.layer));
        if (target === CLAUDE) {
          updateHarnessSnapshot(s.registry, target, current => ({ ...current, sessionHistory: [row] }));
        }
      }
      const path = yield* trackedSessionsPath(toLaunchTarget(CLAUDE)).pipe(Effect.provide(s.layer));
      const fs = yield* FileSystem.FileSystem.pipe(Effect.provide(s.layer));
      const failingFs = FileSystem.FileSystem.of({
        ...fs,
        writeFileString: (file, data, options) =>
          file === path
            ? Effect.fail(
                PlatformError.systemError({
                  _tag: 'Unknown',
                  description: 'disk full',
                  method: 'writeFileString',
                  module: 'FileSystem',
                  pathOrDescriptor: file,
                }),
              )
            : fs.writeFileString(file, data, options),
      });
      yield* Effect.flip(
        repickProject(s.registry, W, moved).pipe(
          Effect.provideService(FileSystem.FileSystem, failingFs),
          Effect.provide(s.layer),
        ),
      );
      assert.include(s.registry.get(projectsAtom), W);
      assert.deepStrictEqual(s.registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory[0], {
        ...row,
        workspaceFile: moved,
      });
      assert.deepStrictEqual(trackedSessionRows(yield* readTrackedSessions(codex).pipe(Effect.provide(s.layer)))[0], {
        ...row,
        workspaceFile: moved,
      });
      assert.deepStrictEqual(
        trackedSessionRows(yield* readTrackedSessions(toLaunchTarget(CLAUDE)).pipe(Effect.provide(s.layer)))[0],
        row,
      );
      yield* repickProject(s.registry, W, moved).pipe(Effect.provide(s.layer));
      assert.notInclude(s.registry.get(projectsAtom), W);
      for (const target of targets) {
        assert.deepStrictEqual(s.registry.get(backendHarnessSnapshotAtom(target)).sessionHistory[0], {
          ...row,
          workspaceFile: moved,
        });
        assert.deepStrictEqual(
          trackedSessionRows(yield* readTrackedSessions(toLaunchTarget(target)).pipe(Effect.provide(s.layer)))[0],
          { ...row, workspaceFile: moved },
        );
      }
    }).pipe(Effect.scoped),
  );

  it.effect('re-picking the same file restores dormant sessions without removing the Project', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* addProject(W).pipe(Effect.provide(s.layer));
      yield* upsertTrackedSessions(codex, [{ cwd: B, sessionId: 'old', workspaceFile: W }]).pipe(
        Effect.provide(s.layer),
      );
      s.registry.set(projectsAtom, [W]);
      s.writeWorkspace(JSON.stringify({ folders: [{ path: A }] }));
      yield* repickProject(s.registry, W, W).pipe(Effect.provide(s.layer));
      assert.deepStrictEqual(s.registry.get(projectsAtom), [W]);
      assert.deepStrictEqual(s.history(), ['old']);
    }).pipe(Effect.scoped),
  );

  it.effect('re-pick persists dormant sessions with their original cwd and directories', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const moved = resolve('/home/operator/work/moved.code-workspace');
      s.writeWorkspace(JSON.stringify({ folders: [{ path: A }] }), moved);
      yield* addProject(W).pipe(Effect.provide(s.layer));
      yield* upsertTrackedSessions(codex, [
        { cwd: B, sessionId: 'old', workspaceFile: W, additionalDirectories: [A] },
      ]).pipe(Effect.provide(s.layer));
      s.registry.set(projectsAtom, [W]);
      yield* repickProject(s.registry, W, moved).pipe(Effect.provide(s.layer));
      const [row] = s.registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory;
      assert.deepStrictEqual([row.cwd, row.workspaceFile, row.additionalDirectories], [B, moved, [A]]);
      const [stored] = trackedSessionRows(yield* readTrackedSessions(codex).pipe(Effect.provide(s.layer)));
      assert.deepStrictEqual([stored.cwd, stored.workspaceFile, stored.additionalDirectories], [B, moved, [A]]);
    }).pipe(Effect.scoped),
  );

  it.effect('hides errored stamped rows even when their cwd has a ready directory Project', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* addProject(W).pipe(Effect.provide(s.layer));
      yield* addProject(A).pipe(Effect.provide(s.layer));
      yield* upsertTrackedSessions(codex, [
        { cwd: A, sessionId: 'bad', workspaceFile: W },
        { cwd: A, sessionId: 'plain' },
      ]).pipe(Effect.provide(s.layer));
      const unsubscribe = yield* hydrateHarnessCaches(s.registry).pipe(Effect.provide(s.layer));
      assert.deepStrictEqual(s.history(), ['plain']);
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessionHistory: [...current.sessionHistory, { cwd: A, sessionId: 'bad', workspaceFile: W }],
      }));
      assert.deepStrictEqual(
        s.registry.get(listedSessionHistoryAtom).map(row => row.sessionId),
        ['plain'],
      );
      unsubscribe();
    }).pipe(Effect.scoped),
  );
  it.effect('an invalid replacement leaves the original Project registered', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const moved = resolve('/home/operator/work/missing.code-workspace');
      yield* addProject(W).pipe(Effect.provide(s.layer));
      s.registry.set(projectsAtom, [W]);
      yield* Effect.flip(repickProject(s.registry, W, moved).pipe(Effect.provide(s.layer)));
      assert.deepStrictEqual(s.registry.get(projectsAtom), [W]);
      assert.deepStrictEqual((yield* readProjects().pipe(Effect.provide(s.layer))).projects, [W]);
    }).pipe(Effect.scoped),
  );
});
