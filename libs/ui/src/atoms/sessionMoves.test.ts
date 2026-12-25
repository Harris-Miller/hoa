import { join, resolve } from 'node:path';

/** Relocate Project and Move sessions: what the preview proposes, and what saving it leaves in the Hub store. */
import { assert, describe, it } from '@effect/vitest';
import { PathState } from '@lib/context-services';
import { initialSessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { Effect, Layer } from 'effect';
import { FileSystem, layerNoop } from 'effect/FileSystem';
import type { File } from 'effect/FileSystem';

import { fakeGit } from '../host/fakeGit.testing.ts';
import { hubControlAtom, hubSessionModeAtom } from '../host/hubControl.ts';
import type { HubControl } from '../host/hubControl.ts';
import { hubStore } from '../host/hubStore.ts';
import { needsReopen } from '../host/reopenCwd.ts';
import { backendHarnessSnapshotAtom, selectedAtom, selectedPendingReopenAtom } from './backendState.atoms.ts';
import { advertise, CODEX, enableProviders, freshRegistry, installFakeAgent } from './fakeAgent.testing.ts';
import type { SessionRequest } from './fakeAgent.testing.ts';
import { seedHub } from './hubProjects.testing.ts';
import { listedSessionHistoryAtom } from './listedCwds.atoms.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { windowProjectIdAtom } from './projectsState.atoms.ts';
import { sessionListScopeAtom } from './sessionListScope.atoms.ts';
import { projectRelocationInterruptsWorkAtom } from './sessionMoves.atoms.ts';
import { previewMove, previewRelocation, rerootedCwd, saveMove, saveRelocation } from './sessionMoves.ts';
import { syncExternalTracked } from './syncExternalTracked.testing.ts';
import { hydrateTrackedSessions } from './trackedSessions/index.ts';

const OLD = resolve('/work', 'old');
const NEW = resolve('/work', 'new');
const SUB = join(OLD, 'web');
const GONE = join(OLD, 'gone');
const WORKTREE = resolve('/work', 'old-wt');

const FILE = resolve('/work', 'notes.txt');
const LATER = resolve('/work', 'later');

const present = new Set([NEW, join(NEW, 'web'), WORKTREE, FILE]);
/** Every path is a directory but {@link FILE}. */
const files = layerNoop({
  stat: path =>
    path === FILE ? Effect.succeed({ type: 'File' } as File.Info) : Effect.succeed({ type: 'Directory' } as File.Info),
});
const pathState = (path: string) => (present.has(path) ? ('present' as const) : ('absent' as const));
const host = Layer.mergeAll(
  files,
  Layer.succeed(PathState, {
    stateOf: path => Effect.succeed(pathState(path)),
  }),
  fakeGit({}),
);

const setup = Effect.fnUntraced(function* (cwds: Readonly<Record<string, string>>) {
  const registry = yield* freshRegistry;
  const { hub, projects } = yield* seedHub(registry, [OLD]);
  for (const [sessionId, cwd] of Object.entries(cwds)) {
    yield* hubStore.createTrackedSession({
      launchTarget: CODEX,
      membership: { _tag: 'project', projectId: projects[0].id },
      origin: 'created',
      record: { cwd, sessionId, title: sessionId },
    });
  }
  const rows = hubStore
    .listTrackedSessions({ launchTarget: CODEX })
    .pipe(Effect.map(all => Object.fromEntries(all.map(row => [row.sessionId, row]))));
  return { hub, project: projects[0], registry, rows };
});

describe('Relocate Project', () => {
  it.effect('closes and loads active sessions at the new paths and leaves inactive sessions closed', () =>
    Effect.gen(function* () {
      const { project, registry } = yield* setup({ root: OLD, sub: SUB, inactive: OLD });
      enableProviders(registry, [CODEX]);
      const calls: string[] = [];
      const requests: SessionRequest[] = [];
      yield* installFakeAgent(calls, { requests }, CODEX);
      advertise(registry, CODEX, {
        agentCapabilities: { loadSession: true, sessionCapabilities: { close: {}, resume: {} } },
      });
      yield* hydrateTrackedSessions(registry, CODEX);
      updateHarnessSnapshot(registry, CODEX, current => ({
        ...current,
        sessions: {
          root: { ...initialSessionSnapshot('root', 'active'), cwd: OLD },
          sub: { ...initialSessionSnapshot('sub', 'active'), cwd: SUB },
        },
      }));
      const preview = yield* previewRelocation(registry, project.id, NEW);
      assert.deepStrictEqual(yield* saveRelocation(registry, preview), { failed: 0 });
      assert.deepStrictEqual(calls.filter(call => call.startsWith('close:')).sort(), ['close:root', 'close:sub']);
      assert.deepStrictEqual(
        requests.map(({ rpc, params }) => [rpc, params.cwd]).sort(),
        [
          ['load', NEW],
          ['load', join(NEW, 'web')],
        ].sort(),
      );
    }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(host, mockHostLayer))),
  );

  const relocateActive = Effect.fnUntraced(function* (cwd: string, failLoad?: boolean) {
    const { project, registry, rows } = yield* setup({ one: cwd });
    const calls: string[] = [];
    yield* installFakeAgent(calls, { failLoad }, CODEX);
    advertise(registry, CODEX, { agentCapabilities: { loadSession: true, sessionCapabilities: { close: {} } } });
    yield* hydrateTrackedSessions(registry, CODEX);
    updateHarnessSnapshot(registry, CODEX, current => ({
      ...current,
      sessions: { one: { ...initialSessionSnapshot('one', 'active'), cwd } },
    }));
    const result = yield* saveRelocation(registry, yield* previewRelocation(registry, project.id, NEW));
    const status = registry.get(backendHarnessSnapshotAtom(CODEX)).sessions.one?.status;
    return { calls, result, rows: yield* rows, status };
  });

  it.effect('leaves an active session whose folder does not change alone', () =>
    Effect.gen(function* () {
      const { calls, result } = yield* relocateActive(WORKTREE);
      assert.deepStrictEqual(calls, []);
      assert.deepStrictEqual(result, { failed: 0 });
    }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(host, mockHostLayer))),
  );

  it.effect('keeps a session running when its destination subfolder is missing, and saves the path', () =>
    Effect.gen(function* () {
      const { calls, result, rows, status } = yield* relocateActive(GONE);
      assert.deepStrictEqual(calls, []);
      assert.deepStrictEqual(result, { failed: 1 });
      assert.strictEqual(status, 'active');
      assert.strictEqual(rows.one?.reopenCwd, join(NEW, 'gone'));
    }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(host, mockHostLayer))),
  );

  it.effect('counts a load the agent refuses as failed', () =>
    Effect.gen(function* () {
      const { calls, result } = yield* relocateActive(OLD, true);
      assert.include(calls, 'load:one');
      assert.deepStrictEqual(result, { failed: 1 });
    }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(host, mockHostLayer))),
  );

  it.effect('warns only for a busy session that relocation would close', () =>
    Effect.gen(function* () {
      const { project, registry } = yield* setup({ gone: GONE, sub: SUB, tree: WORKTREE });
      advertise(registry, CODEX, { agentCapabilities: { loadSession: true } });
      yield* hydrateTrackedSessions(registry, CODEX);
      const preview = yield* previewRelocation(registry, project.id, NEW);
      const warns = (sessionId: string, cwd: string) => {
        updateHarnessSnapshot(registry, CODEX, current => ({
          ...current,
          sessions: {
            [sessionId]: {
              ...initialSessionSnapshot(sessionId, 'active'),
              cwd,
              pendingClientRequest: 'prompt' as const,
            },
          },
        }));
        return registry.get(projectRelocationInterruptsWorkAtom(preview));
      };
      assert.isTrue(warns('sub', SUB));
      // Stays put: an external worktree, and a session whose destination subfolder is missing.
      assert.isFalse(warns('tree', WORKTREE));
      assert.isFalse(warns('gone', GONE));
    }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(host, mockHostLayer))),
  );

  it.effect('warns for a busy peer-only Session and asks the Hub to reopen it', () =>
    Effect.gen(function* () {
      const { project, registry } = yield* setup({ peer: SUB, tree: WORKTREE, correct: OLD });
      advertise(registry, CODEX, { agentCapabilities: { loadSession: true } });
      registry.set(hubSessionModeAtom, true);
      const requests: Parameters<HubControl['command']>[0][] = [];
      registry.set(hubControlAtom, {
        instance: Symbol('Hub'),
        select: () => Effect.void,
        subscribe: () => Effect.void,
        unsubscribe: () => Effect.void,
        patchSettings: () => Effect.succeed(undefined),
        command: command =>
          Effect.sync(() => {
            requests.push(command);
            return { type: 'commandResult', commandId: 'relocate', status: 'ok' };
          }),
      });
      updateHarnessSnapshot(registry, CODEX, current => ({
        ...current,
        sessions: {
          peer: { ...initialSessionSnapshot('peer', 'active'), pendingClientRequest: 'prompt' },
          tree: { ...initialSessionSnapshot('tree', 'active'), pendingClientRequest: 'prompt' },
          correct: { ...initialSessionSnapshot('correct', 'active'), cwd: NEW, pendingClientRequest: 'prompt' },
        },
      }));
      const preview = yield* previewRelocation(registry, project.id, NEW);
      assert.isTrue(registry.get(projectRelocationInterruptsWorkAtom(preview)));
      assert.deepStrictEqual(yield* saveRelocation(registry, preview, true), { failed: 0 });
      assert.deepStrictEqual(requests, [
        {
          op: 'reopenRelocated',
          input: { launchTarget: CODEX, sessionId: 'peer', cwd: join(NEW, 'web'), allowInterruptions: true },
        },
      ]);
    }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(host, mockHostLayer))),
  );

  it.effect('saves the destination without stopping work that started after confirmation', () =>
    Effect.gen(function* () {
      const { project, registry, rows } = yield* setup({ root: OLD });
      const calls: string[] = [];
      yield* installFakeAgent(calls, {}, CODEX);
      advertise(registry, CODEX, { agentCapabilities: { loadSession: true } });
      yield* hydrateTrackedSessions(registry, CODEX);
      const preview = yield* previewRelocation(registry, project.id, NEW);
      const allowInterruptions = registry.get(projectRelocationInterruptsWorkAtom(preview));
      assert.isFalse(allowInterruptions);
      updateHarnessSnapshot(registry, CODEX, current => ({
        ...current,
        sessions: {
          root: { ...initialSessionSnapshot('root', 'active'), cwd: OLD, pendingClientRequest: 'prompt' },
        },
      }));

      assert.deepStrictEqual(yield* saveRelocation(registry, preview, allowInterruptions), { failed: 1 });
      assert.deepStrictEqual(calls, []);
      assert.strictEqual(registry.get(backendHarnessSnapshotAtom(CODEX)).sessions.root.pendingClientRequest, 'prompt');
      assert.strictEqual((yield* rows).root.reopenCwd, NEW);
    }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(host, mockHostLayer))),
  );

  /** Relocates one active session in {@link SUB}, moving the Project again to `to` when `when` says. */
  const relocateAndMoveAgain = Effect.fnUntraced(function* (when: 'beforeClose' | 'duringClose', to: string) {
    const { project, registry, rows } = yield* setup({ one: SUB });
    const moveAgain = Effect.gen(function* () {
      const row = (yield* rows).one;
      yield* hubStore.relocateProject({
        cwd: to,
        fromCwd: NEW,
        id: project.id,
        sessions: [
          { launchTarget: CODEX, reopenCwd: join(to, 'web'), revision: row.revision, sessionId: row.sessionId },
        ],
      });
    }).pipe(Effect.orDie);
    const calls: string[] = [];
    yield* installFakeAgent(calls, when === 'duringClose' ? { duringClose: moveAgain } : {}, CODEX);
    advertise(registry, CODEX, { agentCapabilities: { loadSession: true, sessionCapabilities: { close: {} } } });
    yield* hydrateTrackedSessions(registry, CODEX);
    updateHarnessSnapshot(registry, CODEX, current => ({
      ...current,
      sessions: { one: { ...initialSessionSnapshot('one', 'active'), cwd: SUB } },
    }));
    const preview = yield* previewRelocation(registry, project.id, NEW);
    let moveOnProbe = when === 'beforeClose';
    const result = yield* saveRelocation(registry, preview).pipe(
      Effect.provideService(PathState, {
        stateOf: path =>
          Effect.gen(function* () {
            if (moveOnProbe && path === join(NEW, 'web')) {
              moveOnProbe = false;
              yield* moveAgain;
            }
            return pathState(path);
          }),
      }),
    );
    const session = () => registry.get(backendHarnessSnapshotAtom(CODEX)).sessions.one;
    return { calls, result, session };
  });

  it.effect('leaves a session running when the Project moved again before it was closed', () =>
    Effect.gen(function* () {
      const { calls, result, session } = yield* relocateAndMoveAgain('beforeClose', LATER);
      assert.deepStrictEqual(calls, []);
      assert.deepStrictEqual(result, { failed: 1 });
      assert.strictEqual(session()?.status, 'active');
    }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(host, mockHostLayer))),
  );

  it.effect.each([LATER, OLD])('loads nothing when the Project moves to %s while the session closes', to =>
    Effect.gen(function* () {
      const { calls, result, session } = yield* relocateAndMoveAgain('duringClose', to);
      assert.deepStrictEqual(calls, ['close:one']);
      assert.deepStrictEqual(result, { failed: 1 });
      assert.strictEqual(session()?.status, 'inactive');
      assert.include(JSON.stringify(session()?.defects), 'moved again');
    }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(host, mockHostLayer))),
  );

  it.effect('keeps the saved destination without loading when it becomes a file during close', () =>
    Effect.gen(function* () {
      const { project, registry, rows } = yield* setup({ one: OLD });
      const calls: string[] = [];
      let replaced = false;
      yield* installFakeAgent(
        calls,
        {
          duringClose: Effect.sync(() => {
            replaced = true;
          }),
        },
        CODEX,
      );
      advertise(registry, CODEX, { agentCapabilities: { loadSession: true, sessionCapabilities: { close: {} } } });
      yield* hydrateTrackedSessions(registry, CODEX);
      updateHarnessSnapshot(registry, CODEX, current => ({
        ...current,
        sessions: { one: { ...initialSessionSnapshot('one', 'active'), cwd: OLD } },
      }));
      const preview = yield* previewRelocation(registry, project.id, NEW);
      const filesystem = yield* FileSystem;
      const result = yield* saveRelocation(registry, preview).pipe(
        Effect.provideService(FileSystem, {
          ...filesystem,
          stat: path => (replaced && path === NEW ? filesystem.stat(FILE) : filesystem.stat(path)),
        }),
      );
      assert.deepStrictEqual(calls, ['close:one']);
      assert.deepStrictEqual(result, { failed: 1 });
      assert.strictEqual((yield* rows).one.reopenCwd, NEW);
      const session = registry.get(backendHarnessSnapshotAtom(CODEX)).sessions.one;
      assert.include(JSON.stringify(session?.defects), 'not a directory');
    }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(host, mockHostLayer))),
  );

  it.effect('maps the root and subfolders, including missing folders, and keeps the external worktree', () =>
    Effect.gen(function* () {
      const { project, registry, rows } = yield* setup({ gone: GONE, root: OLD, sub: SUB, tree: WORKTREE });

      const preview = yield* previewRelocation(registry, project.id, NEW);

      yield* saveRelocation(registry, preview);

      const after = yield* rows;
      assert.deepStrictEqual(
        [after.root?.reopenCwd, after.sub?.reopenCwd, after.tree?.reopenCwd, after.gone?.reopenCwd],
        [NEW, join(NEW, 'web'), null, join(NEW, 'gone')],
      );
      assert.strictEqual((yield* hubStore.listProjects({}))[0]?.cwd, NEW);
    }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(host, mockHostLayer))),
  );
});

describe('Move sessions', () => {
  const target = (sessionId: string) => ({ launchTarget: CODEX, sessionId });

  it.effect('offers to create a Project when none is at the folder', () =>
    Effect.gen(function* () {
      const { registry, rows } = yield* setup({ one: OLD, two: OLD });

      const preview = yield* previewMove(registry, [target('one')], NEW);
      assert.deepStrictEqual(preview.candidates, []);
      assert.deepStrictEqual(
        preview.sessions.map(session => [session.sessionId, session.from, session.honorsReopenCwd]),
        [['one', OLD, true]],
      );

      yield* saveMove(registry, preview, { _tag: 'create', name: 'new' });
      const moved = (yield* rows).one;
      assert.strictEqual(moved.reopenCwd, NEW);
      assert.strictEqual((yield* hubStore.listProjects({})).find(project => project.id === moved.projectId)?.cwd, NEW);
    }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(host, mockHostLayer))),
  );

  it.effect('a move from another window updates a live session without moving it, and out of the VS Code window', () =>
    Effect.gen(function* () {
      const { project, registry } = yield* setup({ one: OLD });
      registry.set(sessionListScopeAtom, { _tag: 'Cwd', cwd: OLD });
      registry.set(windowProjectIdAtom, project.id);
      yield* hydrateTrackedSessions(registry, CODEX);
      yield* syncExternalTracked(registry, CODEX);
      updateHarnessSnapshot(registry, CODEX, current => ({
        ...current,
        sessions: { one: { ...initialSessionSnapshot('one', 'active'), cwd: OLD } },
      }));
      assert.lengthOf(registry.get(listedSessionHistoryAtom), 1);

      yield* saveMove(registry, yield* previewMove(registry, [target('one')], NEW), { _tag: 'create', name: 'new' });
      yield* syncExternalTracked(registry, CODEX);

      const snapshot = registry.get(backendHarnessSnapshotAtom(CODEX));
      assert.strictEqual(snapshot.sessions.one?.status, 'active');
      assert.strictEqual(snapshot.sessions.one?.cwd, OLD);
      assert.isTrue(needsReopen(snapshot.sessions.one, snapshot.sessionHistory[0]));
      // The selected chat says so even though the row left this window's list.
      registry.set(selectedAtom, { _tag: 'Session', sessionId: 'one' });
      assert.include(registry.get(selectedPendingReopenAtom), NEW);
      assert.lengthOf(registry.get(listedSessionHistoryAtom), 0);
    }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(host, mockHostLayer))),
  );

  it.effect('offers the archived Project holding the folder, never a creation that would collide', () =>
    Effect.gen(function* () {
      const { registry } = yield* setup({ one: OLD });
      const held = yield* hubStore.createProject({
        _tag: 'directory',
        additionalDirectories: [],
        cwd: NEW,
        name: 'held',
      });
      yield* hubStore.archiveProject({ id: held.id });
      const preview = yield* previewMove(registry, [target('one')], NEW);
      assert.deepStrictEqual([preview.candidates, preview.archived?.id], [[], held.id]);
    }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(host, mockHostLayer))),
  );

  it.effect('lists every Project at the folder for the user to choose from', () =>
    Effect.gen(function* () {
      const { registry } = yield* setup({ one: OLD });
      yield* hubStore.createProject({ _tag: 'directory', additionalDirectories: [], cwd: NEW, name: 'plain' });
      yield* hubStore.createProject({ _tag: 'directory', additionalDirectories: [SUB], cwd: NEW, name: 'extra' });
      const preview = yield* previewMove(registry, [target('one')], NEW);

      assert.deepStrictEqual(
        preview.candidates.map(project => project.name),
        ['plain', 'extra'],
      );
    }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(host, mockHostLayer))),
  );
});

describe('rerootedCwd', () => {
  it('rebases POSIX and Windows folders, roots included, without taking a sibling', () => {
    const cases = [
      ['/a/b', '/a', '/x', '/x/b'],
      ['/a/b/', '/a/', '/x/', '/x/b'],
      ['/a-wt', '/a', '/x', undefined],
      ['/a', '/', '/x', '/x/a'],
      ['/x/a', '/x', '/', '/a'],
      ['C:\\a\\b', 'C:\\', 'D:\\x', 'D:\\x\\a\\b'],
      ['c:/Repo/sub', 'C:\\repo', 'D:\\', 'D:\\sub'],
      ['C:\\repo-wt', 'C:\\repo', 'D:\\x', undefined],
      ['\\\\host\\share\\app\\web', '\\\\host\\share\\app', 'C:\\app', 'C:\\app\\web'],
      ['C:\\app\\web', 'C:\\app', '/srv/app', '/srv/app/web'],
    ] as const;
    for (const [cwd, from, to, expected] of cases) {
      assert.strictEqual(rerootedCwd(cwd, from, to), expected, `${cwd} from ${from} to ${to}`);
    }
  });
});

describe('destination validation', () => {
  const target = (sessionId: string) => ({ launchTarget: CODEX, sessionId });

  it.effect('relocates to exactly the picked folder of a repo, keeping the Project name', () =>
    Effect.gen(function* () {
      const { project, registry } = yield* setup({});
      const preview = yield* previewRelocation(registry, project.id, NEW).pipe(
        Effect.provide(
          fakeGit({ [NEW]: { commonDir: resolve('/work', '.git'), prefix: 'new/', topLevel: resolve('/work') } }),
        ),
      );
      yield* saveRelocation(registry, preview);
      const [saved] = yield* hubStore.listProjects({});
      assert.deepStrictEqual([saved?.cwd, saved?.name], [NEW, project.name]);
    }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(host, mockHostLayer))),
  );

  it.effect('refuses a file, and a folder gone since the preview, even for a Project with no sessions', () =>
    Effect.gen(function* () {
      const { project, registry } = yield* setup({});
      const file = yield* Effect.flip(previewRelocation(registry, project.id, FILE));
      assert.strictEqual(file._tag, 'MoveDestinationMissing');

      const preview = yield* previewRelocation(registry, project.id, NEW);
      const gone = yield* Effect.flip(saveRelocation(registry, preview)).pipe(
        Effect.provide(Layer.succeed(PathState, { stateOf: () => Effect.succeed('absent' as const) })),
      );
      assert.strictEqual(gone._tag, 'MoveDestinationMissing');
      assert.strictEqual((yield* hubStore.listProjects({}))[0]?.cwd, OLD);

      // A folder the host cannot check is not a missing one.
      yield* saveRelocation(registry, preview).pipe(
        Effect.provide(Layer.succeed(PathState, { stateOf: () => Effect.succeed('inaccessible' as const) })),
      );
      assert.strictEqual((yield* hubStore.listProjects({}))[0]?.cwd, NEW);
    }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(host, mockHostLayer))),
  );

  it.effect('refuses a move whose selected rows are gone, wholly or partly', () =>
    Effect.gen(function* () {
      const { registry } = yield* setup({ one: OLD });
      for (const targets of [[target('one'), target('nope')], [target('nope')]]) {
        const failed = yield* Effect.flip(previewMove(registry, targets, NEW));
        assert.strictEqual(failed._tag, 'StaleMove');
      }
    }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(host, mockHostLayer))),
  );

  it.effect('a failed reload after the save is not a failed save', () =>
    Effect.gen(function* () {
      const { hub, registry, rows } = yield* setup({ one: OLD });
      const preview = yield* previewMove(registry, [target('one')], NEW);
      Object.assign(hub.store, { listProjects: () => Effect.die('offline') });
      yield* saveMove(registry, preview, { _tag: 'create', name: 'new' });
      assert.strictEqual((yield* rows).one?.reopenCwd, NEW);
    }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(host, mockHostLayer))),
  );
});
