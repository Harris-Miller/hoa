/** Workspace projects: creating, hydrating, listing, grouping and Archive through the Project resolution seam, against the Hub store. */
import { resolve } from 'node:path/posix';

import { assert, describe, it } from '@effect/vitest';
import { mapFsTestServices } from '@lib/hoa-home/testing';
import type { MapFsEntry } from '@lib/hoa-home/testing';
import { initialSessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { Effect, Layer } from 'effect';

import { projectCreated } from '../analytics/catalog.ts';
import { makeRecordingAnalytics, summarize } from '../analytics/recordingAnalytics.testing.ts';
import { trackEvent } from '../analytics/trackEvent.ts';
import { groupAndSortSessionsForNav } from '../host/groupAndSortSessionsForNav.ts';
import { hubSessionModeAtom } from '../host/hubControl.ts';
import { hubStore } from '../host/hubStore.ts';
import { backendHarnessSnapshotAtom } from './backendState.atoms.ts';
import { CODEX, freshRegistry } from './fakeAgent.testing.ts';
import { hydrateHarnessCaches, settleHarnessSync } from './harnessHydration.ts';
import { hubRows, seedHub, seedSession } from './hubProjects.testing.ts';
import { listedSessionHistoryAtom } from './listedCwds.atoms.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import {
  createProjectInApp,
  dropProjectRows,
  projectMembershipAtom,
  refreshProjects,
  repickProject,
} from './projects.atoms.ts';
import { activeProjectsAtom, projectsAtom, workspaceFilesAtom } from './projectsState.atoms.ts';
import { syncExternalTracked } from './syncExternalTracked.testing.ts';
import { settleTrackedSessionWrites } from './trackedSessions/index.ts';
import { refreshWorkspaceProject } from './workspaceFiles.atoms.ts';

const W = resolve('/home/operator/work/app.code-workspace');
const [A, B] = [resolve('/home/operator/a'), resolve('/home/operator/b')];

const setup = Effect.fnUntraced(function* (seeds: readonly string[] = []) {
  const store = new Map<string, MapFsEntry>();
  const analytics = makeRecordingAnalytics();
  const layer = Layer.mergeAll(mockHostLayer, mapFsTestServices(store), analytics.layer);
  const registry = yield* freshRegistry;
  const { projects } = yield* seedHub(registry, seeds);
  const writeWorkspace = (content: string, path = W) => {
    store.set(path, { kind: 'file', content });
  };
  const create = (input: Parameters<typeof createProjectInApp>[1]) =>
    createProjectInApp(registry, input).pipe(
      trackEvent(projectCreated(input._tag === 'workspace' ? 'workspace_file' : 'directory')),
      Effect.provide(layer),
    );
  const history = () => registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory.map(row => row.sessionId);
  const hydrate = Effect.gen(function* () {
    const unsubscribe = yield* hydrateHarnessCaches(registry).pipe(Effect.provide(layer));
    yield* Effect.promise(settleHarnessSync);
    return unsubscribe;
  });
  return { analytics, create, history, hydrate, layer, projects, registry, store, writeWorkspace };
});

describe('creating a Workspace project', () => {
  it.effect('resolves the file, lists its first folder and hydrates the sessions that belong to it', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      s.writeWorkspace('{"folders":[{"path":"/home/operator/a"},{"path":"/home/operator/b"}]}');
      const { project, kind } = yield* s.create({ _tag: 'workspace', workspaceFile: W });
      yield* seedSession(CODEX, project.id, { cwd: A, sessionId: 'in-ws', workspaceFile: W });
      yield* seedSession(CODEX, project.id, { cwd: B, sessionId: 'second-folder' });
      yield* Effect.promise(() => Promise.resolve());

      assert.strictEqual(kind, 'workspace_file');
      assert.strictEqual(project.name, 'app');
      yield* hubStore.listTrackedSessions({ launchTarget: CODEX });
      yield* syncExternalTracked(s.registry, CODEX).pipe(Effect.provide(mockHostLayer));
      assert.sameMembers(s.history(), ['in-ws', 'second-folder']);
      assert.deepStrictEqual(summarize(s.analytics.events), [
        { name: 'project_created', properties: { kind: 'workspace_file' } },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect('retains an errored Project when the file has no usable folder', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      s.writeWorkspace('{"folders":[{"uri":"vscode-remote://box/srv"}]}');
      const result = yield* s.create({ _tag: 'workspace', workspaceFile: W });
      assert.isDefined(result.error);
      assert.deepStrictEqual(
        s.registry.get(projectsAtom).map(project => project.workspaceFile),
        [W],
      );
      assert.lengthOf(yield* hubStore.listProjects({}), 1);
    }).pipe(Effect.scoped),
  );

  it.effect('keeps an outside-home pick errored even when it is readable', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const outside = '/outside/app.code-workspace';
      s.writeWorkspace(JSON.stringify({ folders: [{ path: A }] }), outside);
      const result = yield* s.create({ _tag: 'workspace', workspaceFile: outside });
      assert.isDefined(result.error);
      yield* refreshWorkspaceProject(s.registry, result.project.id).pipe(Effect.provide(s.layer));
      assert.strictEqual(s.registry.get(workspaceFilesAtom)[outside]?._tag, 'Failed');
    }).pipe(Effect.scoped),
  );

  it.effect('refuses the same Workspace file twice and records one event per created Project', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      s.writeWorkspace('{"folders":[{"path":"/home/operator/a"}]}');
      yield* s.create({ _tag: 'workspace', workspaceFile: W });
      const again = yield* Effect.exit(s.create({ _tag: 'workspace', workspaceFile: W }));
      assert.strictEqual(again._tag, 'Failure');
      yield* s.create({ _tag: 'directory', cwd: resolve('/home/operator/dir') });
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
      const s = yield* setup([W]);
      const [project] = s.projects;
      yield* seedSession(CODEX, project.id, { cwd: A, sessionId: 'dormant', workspaceFile: W });
      const unsubscribe = yield* s.hydrate;
      assert.deepStrictEqual(
        s.registry.get(projectsAtom).map(candidate => candidate.id),
        [project.id],
      );
      assert.strictEqual(s.registry.get(workspaceFilesAtom)[W]?._tag, 'Failed');
      assert.deepStrictEqual(s.history(), []);
      unsubscribe();
    }).pipe(Effect.scoped),
  );

  it.effect('a readable file lists its first folder and hydrates its sessions', () =>
    Effect.gen(function* () {
      const s = yield* setup([W]);
      s.writeWorkspace('{"folders":[{"path":"/home/operator/a"},{"path":"/home/operator/b"}]}');
      const [project] = s.projects;
      yield* seedSession(CODEX, project.id, { cwd: A, sessionId: 's1', workspaceFile: W });
      const unsubscribe = yield* s.hydrate;
      assert.deepStrictEqual(s.history(), ['s1']);
      unsubscribe();
    }).pipe(Effect.scoped),
  );
});

describe('another instance tracking a session in a Workspace project', () => {
  it.effect('loads it by the Project it belongs to, wherever its cwd is', () =>
    Effect.gen(function* () {
      const s = yield* setup([W]);
      s.writeWorkspace(JSON.stringify({ folders: [{ path: A }, { path: B }] }));
      const [project] = s.projects;
      yield* refreshWorkspaceProject(s.registry, project.id).pipe(Effect.provide(s.layer));
      yield* seedSession(CODEX, project.id, { cwd: B, sessionId: 'external', workspaceFile: W });

      const settled = yield* syncExternalTracked(s.registry, CODEX).pipe(Effect.provide(mockHostLayer));
      assert.isTrue(settled);
      const [entry] = s.registry.get(listedSessionHistoryAtom);
      assert.deepStrictEqual([entry.sessionId, entry.cwd, entry.workspaceFile], ['external', B, W]);
    }).pipe(Effect.scoped),
  );
});

describe('Projects sharing a first folder', () => {
  const D = A;
  const seed = Effect.fnUntraced(function* () {
    const s = yield* setup([D, W]);
    const [directory, workspace] = s.projects;
    s.registry.set(workspaceFilesAtom, { [W]: { _tag: 'Resolved', folders: [D, B] } });
    updateHarnessSnapshot(s.registry, CODEX, current => ({
      ...current,
      sessionHistory: [
        { cwd: D, projectId: directory.id, sessionId: 'plain' },
        { cwd: D, projectId: workspace.id, sessionId: 'in-ws', workspaceFile: W },
      ],
      sessions: {
        plain: { ...initialSessionSnapshot('plain', 'active'), cwd: D },
        'in-ws': { ...initialSessionSnapshot('in-ws', 'active'), cwd: D, workspaceFile: W },
      },
    }));
    return { ...s, directory, workspace };
  });

  it.effect('groups each session under the Project it belongs to', () =>
    Effect.gen(function* () {
      const s = yield* seed();
      const groups = groupAndSortSessionsForNav(
        s.registry.get(listedSessionHistoryAtom),
        s.registry.get(activeProjectsAtom),
      );
      assert.deepStrictEqual(
        groups.map(group => [group.project.id, group.sessions.map(row => row.sessionId)]),
        [
          [s.directory.id, ['plain']],
          [s.workspace.id, ['in-ws']],
        ],
      );
      assert.deepStrictEqual(
        s.registry.get(projectMembershipAtom(s.workspace.id)).activeSessions.map(t => t.sessionId),
        ['in-ws'],
      );
      assert.deepStrictEqual(
        s.registry.get(projectMembershipAtom(s.directory.id)).activeSessions.map(t => t.sessionId),
        ['plain'],
      );
    }).pipe(Effect.scoped),
  );

  it.effect("dropping one Project's rows keeps the other Project's, and the reverse", () =>
    Effect.gen(function* () {
      const s = yield* seed();
      dropProjectRows(s.registry, s.directory.id);
      assert.deepStrictEqual(s.history(), ['in-ws']);

      const t = yield* seed();
      dropProjectRows(t.registry, t.workspace.id);
      assert.deepStrictEqual(t.history(), ['plain']);
    }).pipe(Effect.scoped),
  );

  it.effect("an archived Workspace project's dormant rows come back when it is unarchived", () =>
    Effect.gen(function* () {
      const s = yield* setup([W]);
      s.writeWorkspace(JSON.stringify({ folders: [{ path: A }] }));
      const [project] = s.projects;
      yield* seedSession(CODEX, project.id, { cwd: A, sessionId: 'dormant', workspaceFile: W });
      yield* hubStore.archiveProject({ id: project.id });
      const unsubscribe = yield* s.hydrate;
      assert.deepStrictEqual(s.history(), []);
      yield* hubStore.unarchiveProject({ id: project.id });
      yield* refreshProjects(s.registry);
      yield* syncExternalTracked(s.registry, CODEX).pipe(Effect.provide(mockHostLayer));
      assert.deepStrictEqual(s.history(), ['dormant']);
      unsubscribe();
    }).pipe(Effect.scoped),
  );
});

describe('re-reading and re-picking a Workspace project', () => {
  it.effect('a fixed file brings an errored Project back and hydrates its sessions', () =>
    Effect.gen(function* () {
      const s = yield* setup([W]);
      const [project] = s.projects;
      yield* seedSession(CODEX, project.id, { cwd: A, sessionId: 'back', workspaceFile: W });
      yield* refreshWorkspaceProject(s.registry, project.id).pipe(Effect.provide(s.layer));
      assert.strictEqual(s.registry.get(workspaceFilesAtom)[W]?._tag, 'Failed');
      assert.deepStrictEqual(s.history(), []);

      s.writeWorkspace(JSON.stringify({ folders: [{ path: A }] }));
      yield* refreshWorkspaceProject(s.registry, project.id).pipe(Effect.provide(s.layer));
      yield* Effect.promise(settleTrackedSessionWrites);
      assert.strictEqual(s.registry.get(workspaceFilesAtom)[W]?._tag, 'Resolved');
      assert.deepStrictEqual(s.history(), ['back']);
    }).pipe(Effect.scoped),
  );

  it.effect("re-pick keeps the Project's id and sessions, and moves their Workspace-file stamp to the new file", () =>
    Effect.gen(function* () {
      const s = yield* setup([W]);
      const [project] = s.projects;
      const moved = resolve('/home/operator/work/moved.code-workspace');
      s.writeWorkspace(JSON.stringify({ folders: [{ path: A }, { path: B }] }), moved);
      yield* seedSession(CODEX, project.id, { cwd: A, sessionId: 'kept', workspaceFile: W });
      s.registry.set(workspaceFilesAtom, { [W]: { _tag: 'Failed', message: 'gone' } });
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessionHistory: [{ cwd: A, projectId: project.id, sessionId: 'kept', workspaceFile: W }],
      }));
      yield* repickProject(s.registry, project.id, moved).pipe(Effect.provide(s.layer));

      const [repicked] = s.registry.get(projectsAtom);
      assert.deepStrictEqual([repicked.id, repicked.workspaceFile], [project.id, moved]);
      const [row] = s.registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory;
      assert.deepStrictEqual([row.sessionId, row.workspaceFile, row.projectId], ['kept', moved, project.id]);
      const [stored] = yield* hubRows(CODEX);
      assert.deepStrictEqual([stored.payload.workspaceFile, stored.projectId], [moved, project.id]);
    }).pipe(Effect.scoped),
  );

  it.effect('refresh and Re-pick leave Hub-owned History to the sync client', () =>
    Effect.gen(function* () {
      const s = yield* setup([W]);
      const [project] = s.projects;
      const moved = resolve('/home/operator/work/moved.code-workspace');
      const content = JSON.stringify({ folders: [{ path: A }] });
      s.writeWorkspace(content);
      s.writeWorkspace(content, moved);
      yield* seedSession(CODEX, project.id, { cwd: A, sessionId: 'tracked', workspaceFile: W });
      s.registry.set(hubSessionModeAtom, true);

      yield* refreshWorkspaceProject(s.registry, project.id).pipe(Effect.provide(s.layer));
      assert.deepStrictEqual(s.history(), []);
      const history = [{ cwd: A, projectId: project.id, sessionId: 'tracked', workspaceFile: W }];
      updateHarnessSnapshot(s.registry, CODEX, current => ({ ...current, sessionHistory: history }));

      yield* repickProject(s.registry, project.id, moved).pipe(Effect.provide(s.layer));
      assert.deepStrictEqual(s.registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory, history);
      const [stored] = yield* hubRows(CODEX);
      assert.strictEqual(stored.payload.workspaceFile, moved);
    }).pipe(Effect.scoped),
  );

  it.effect('re-picking the same file restores dormant sessions', () =>
    Effect.gen(function* () {
      const s = yield* setup([W]);
      const [project] = s.projects;
      yield* seedSession(CODEX, project.id, { cwd: B, sessionId: 'old', workspaceFile: W });
      s.writeWorkspace(JSON.stringify({ folders: [{ path: A }] }));
      yield* repickProject(s.registry, project.id, W).pipe(Effect.provide(s.layer));
      yield* Effect.promise(settleTrackedSessionWrites);
      assert.deepStrictEqual(s.history(), ['old']);
    }).pipe(Effect.scoped),
  );

  it.effect('a re-pick persists dormant sessions with their original cwd and directories', () =>
    Effect.gen(function* () {
      const s = yield* setup([W]);
      const [project] = s.projects;
      const moved = resolve('/home/operator/work/moved.code-workspace');
      s.writeWorkspace(JSON.stringify({ folders: [{ path: A }] }), moved);
      yield* seedSession(CODEX, project.id, { additionalDirectories: [A], cwd: B, sessionId: 'old', workspaceFile: W });
      yield* repickProject(s.registry, project.id, moved).pipe(Effect.provide(s.layer));
      const [stored] = yield* hubRows(CODEX);
      assert.deepStrictEqual(
        [stored.payload.cwd, stored.payload.workspaceFile, stored.payload.additionalDirectories],
        [B, moved, [A]],
      );
    }).pipe(Effect.scoped),
  );

  it.effect("hides errored Projects' rows even when another Project lists the same cwd", () =>
    Effect.gen(function* () {
      const s = yield* setup([W, A]);
      const [workspace, directory] = s.projects;
      yield* seedSession(CODEX, workspace.id, { cwd: A, sessionId: 'bad', workspaceFile: W });
      yield* seedSession(CODEX, directory.id, { cwd: A, sessionId: 'plain' });
      const unsubscribe = yield* s.hydrate;
      assert.deepStrictEqual(s.history(), ['plain']);
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessionHistory: [
          ...current.sessionHistory,
          { cwd: A, projectId: workspace.id, sessionId: 'bad', workspaceFile: W },
        ],
      }));
      assert.deepStrictEqual(
        s.registry.get(listedSessionHistoryAtom).map(row => row.sessionId),
        ['plain'],
      );
      unsubscribe();
    }).pipe(Effect.scoped),
  );
});
