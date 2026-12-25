/**
 * The Hub store through its public interface (`StoreApi`): what a client can request and what it sees afterwards, against a
 * real in-memory SQLite database. No SQL, table layout or log assertions.
 */
import { resolve, sep } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import { StoreError } from '@lib/orchestration/protocol';
import type { StoreApi, StoreProject, StoreTrackedSession } from '@lib/orchestration/protocol';
import { Effect, Exit, Schema } from 'effect';
import { TestClock } from 'effect/testing';

import { makeTestHubStore } from '../databaseTesting.ts';
import { findTrackedSession } from './hubStore.ts';

const TARGET = 'claude-agent-acp';
const APP = resolve('work', 'app');
const LIB = resolve('work', 'lib');
const OTHER = resolve('other');
const record = (sessionId: string, cwd = '/work/app', extra: Record<string, unknown> = {}) => ({
  cwd,
  sessionId,
  title: `Session ${sessionId}`,
  ...extra,
});

const directory = (store: StoreApi, cwd: string, additionalDirectories: readonly string[] = [], name = 'App') =>
  store.createProject({ _tag: 'directory', additionalDirectories, cwd, name });

const track = (store: StoreApi, project: StoreProject, sessionId: string, cwd = '/work/app') =>
  store.createTrackedSession({
    launchTarget: TARGET,
    membership: { _tag: 'project', projectId: project.id },
    origin: 'created',
    record: record(sessionId, cwd),
  });

/** The typed error a request failed with, as it goes over the wire (plain data), or `undefined` when it succeeded. */
const failureOf = (effect: Effect.Effect<unknown, StoreError>) =>
  Effect.exit(effect).pipe(
    Effect.map(exit => {
      if (Exit.isSuccess(exit)) {
        return undefined;
      }
      const failure = exit.cause.reasons.find(reason => reason._tag === 'Fail');
      return failure?._tag === 'Fail' ? Schema.encodeSync(StoreError)(failure.error) : undefined;
    }),
  );

describe('Projects', () => {
  it.effect('create, list and keep a stable id through rename and Additional directory edits', () =>
    Effect.gen(function* () {
      const { store } = yield* makeTestHubStore();
      const created = yield* directory(store, '/work/app/', ['/work/lib', '/work/lib/', 'relative', '/work/app']);

      assert.deepStrictEqual(created.additionalDirectories, ['/work/lib']);
      assert.strictEqual(created.cwd, '/work/app');
      assert.strictEqual(created.kind, 'directory');

      const renamed = yield* store.renameProject({ id: created.id, name: ' Renamed ' });
      const edited = yield* store.setProjectDirectories({ additionalDirectories: ['/a', '/b'], id: created.id });

      assert.strictEqual(renamed.id, created.id);
      assert.strictEqual(renamed.name, 'Renamed');
      assert.strictEqual(edited.id, created.id);
      assert.deepStrictEqual((yield* store.listProjects({}))[0]?.additionalDirectories, ['/a', '/b']);
    }).pipe(Effect.scoped),
  );

  it.effect('re-pick changes only records still in the Project with its old Workspace stamp', () =>
    Effect.gen(function* () {
      const { store } = yield* makeTestHubStore();
      const from = resolve('work', 'old.code-workspace');
      const to = resolve('work', 'new.code-workspace');
      const different = resolve('work', 'different.code-workspace');
      const project = yield* store.createProject({ _tag: 'workspace', name: 'Workspace', workspaceFile: from });
      const elsewhere = yield* directory(store, OTHER);
      const create = (sessionId: string, projectId: string, workspaceFile: string) =>
        store.createTrackedSession({
          launchTarget: TARGET,
          membership: { _tag: 'project', projectId },
          origin: 'created',
          record: record(sessionId, APP, { additionalDirectories: [LIB], directoriesEdited: true, workspaceFile }),
        });
      const { session: matching } = yield* create('matching', project.id, from);
      const { session: edited } = yield* create('edited', project.id, different);
      const { session: moved } = yield* create('moved', elsewhere.id, from);

      yield* store.setProjectWorkspaceFile({ id: project.id, workspaceFile: to });
      const [restamped, unchanged, elsewhereRow] = yield* store.listTrackedSessions({ launchTarget: TARGET });
      assert.deepStrictEqual(restamped.payload, { ...matching.payload, workspaceFile: to });
      assert.notStrictEqual(restamped.revision, matching.revision);
      assert.strictEqual(restamped.projectId, project.id);
      assert.deepStrictEqual(unchanged, edited);
      assert.deepStrictEqual(elsewhereRow, moved);
    }).pipe(Effect.scoped),
  );

  it.effect('a Workspace project has its Workspace file and no Additional directories', () =>
    Effect.gen(function* () {
      const { store } = yield* makeTestHubStore();
      const workspace = yield* store.createProject({
        _tag: 'workspace',
        name: 'Mono',
        workspaceFile: '/work/mono.code-workspace',
      });

      assert.strictEqual(workspace.kind, 'workspace');
      assert.strictEqual(workspace.workspaceFile, '/work/mono.code-workspace');
      assert.isNull(workspace.cwd);
      assert.deepStrictEqual(workspace.additionalDirectories, []);

      const duplicate = yield* failureOf(
        store.createProject({ _tag: 'workspace', name: 'Again', workspaceFile: '/work/mono.code-workspace/' }),
      );
      assert.strictEqual(duplicate?._tag, 'ProjectCollision');
    }).pipe(Effect.scoped),
  );

  it.effect(
    're-pointing a Workspace project keeps its id, refuses a taken file, and is only for Workspace projects',
    () =>
      Effect.gen(function* () {
        const { store } = yield* makeTestHubStore();
        const first = yield* store.createProject({
          _tag: 'workspace',
          name: 'A',
          workspaceFile: '/w/a.code-workspace',
        });
        yield* store.createProject({ _tag: 'workspace', name: 'B', workspaceFile: '/w/b.code-workspace' });
        const dir = yield* directory(store, '/work/app');

        const moved = yield* store.setProjectWorkspaceFile({ id: first.id, workspaceFile: '/moved/a.code-workspace/' });
        assert.strictEqual(moved.id, first.id);
        assert.strictEqual(moved.workspaceFile, '/moved/a.code-workspace');
        assert.strictEqual(
          (yield* failureOf(store.setProjectWorkspaceFile({ id: first.id, workspaceFile: '/w/b.code-workspace' })))
            ?._tag,
          'ProjectCollision',
        );
        assert.strictEqual(
          (yield* failureOf(store.setProjectWorkspaceFile({ id: dir.id, workspaceFile: '/x.code-workspace' })))?._tag,
          'InvalidStoreRequest',
        );
      }).pipe(Effect.scoped),
  );

  it.effect('two Projects may share a name and a cwd when their Additional directories differ', () =>
    Effect.gen(function* () {
      const { store } = yield* makeTestHubStore();
      const plain = yield* directory(store, '/work/app');
      const withDirs = yield* directory(store, '/work/app', ['/work/lib']);

      assert.notStrictEqual(plain.id, withDirs.id);
      assert.strictEqual(plain.name, withDirs.name);
      assert.lengthOf(yield* store.listProjects({}), 2);
    }).pipe(Effect.scoped),
  );

  it.effect('refuses a Project with the same cwd and the same set of Additional directories, in any order', () =>
    Effect.gen(function* () {
      const { store } = yield* makeTestHubStore();
      const first = yield* directory(store, '/work/app', ['/a', '/b']);
      yield* store.archiveProject({ id: first.id });

      const same = yield* failureOf(directory(store, '/work/app', ['/b', '/a', '/b']));
      assert.deepStrictEqual(same, { _tag: 'ProjectCollision', archived: true, existingProjectId: first.id });
      assert.lengthOf(yield* store.listProjects({}), 1);
    }).pipe(Effect.scoped),
  );

  it.effect('an edit that would make two Projects identical is refused and changes nothing', () =>
    Effect.gen(function* () {
      const { store } = yield* makeTestHubStore();
      const first = yield* directory(store, '/work/app', ['/a']);
      const second = yield* directory(store, '/work/app', ['/b']);

      const refused = yield* failureOf(store.setProjectDirectories({ additionalDirectories: ['/a'], id: second.id }));
      assert.strictEqual(refused?._tag, 'ProjectCollision');
      assert.strictEqual((refused as { existingProjectId: string }).existingProjectId, first.id);
      const projects = yield* store.listProjects({});
      assert.deepStrictEqual(projects.find(project => project.id === second.id)?.additionalDirectories, ['/b']);
    }).pipe(Effect.scoped),
  );

  it.effect('concurrent identical createProject calls leave exactly one Project', () =>
    Effect.gen(function* () {
      const { store } = yield* makeTestHubStore();
      const results = yield* Effect.all(
        [
          directory(store, '/work/app', ['/a']),
          directory(store, '/work/app', ['/a']),
          directory(store, '/work/app', ['/a']),
        ].map(Effect.exit),
        { concurrency: 'unbounded' },
      );

      assert.strictEqual(results.filter(Exit.isSuccess).length, 1);
      assert.lengthOf(yield* store.listProjects({}), 1);
    }).pipe(Effect.scoped),
  );

  it.effect('pin, unpin, archive and unarchive keep everything else, and are idempotent', () =>
    Effect.gen(function* () {
      const { store } = yield* makeTestHubStore();
      const project = yield* directory(store, '/work/app');
      yield* TestClock.adjust(1000);

      const pinned = yield* store.pinProject({ id: project.id });
      yield* TestClock.adjust(1000);
      const pinnedAgain = yield* store.pinProject({ id: project.id });
      assert.isNotNull(pinned.pinnedAt);
      assert.strictEqual(pinnedAgain.pinnedAt, pinned.pinnedAt);
      assert.isNull((yield* store.unpinProject({ id: project.id })).pinnedAt);

      const archived = yield* store.archiveProject({ id: project.id });
      assert.isNotNull(archived.archivedAt);
      assert.strictEqual((yield* store.archiveProject({ id: project.id })).archivedAt, archived.archivedAt);
      const restored = yield* store.unarchiveProject({ id: project.id });
      assert.isNull(restored.archivedAt);
      assert.strictEqual(restored.name, project.name);
    }).pipe(Effect.scoped),
  );

  it.effect('archiving a Project keeps its sessions, their archived flags and their pins', () =>
    Effect.gen(function* () {
      const { store } = yield* makeTestHubStore();
      const project = yield* directory(store, '/work/app');
      const { session } = yield* store.createTrackedSession({
        launchTarget: TARGET,
        membership: { _tag: 'project', projectId: project.id },
        origin: 'created',
        record: record('s1', '/work/app', { _meta: { archived: true } }),
      });
      yield* store.pinSession({ launchTarget: TARGET, sessionId: 's1' });

      yield* store.archiveProject({ id: project.id });
      const [after] = yield* store.listTrackedSessions({ launchTarget: TARGET });

      assert.strictEqual(after?.projectId, project.id);
      assert.isNotNull(after?.pinnedAt);
      assert.deepStrictEqual(after?.payload, session.payload);
      assert.strictEqual(after?.revision, session.revision);
    }).pipe(Effect.scoped),
  );

  it.effect(
    'ensureProject is get-or-create and idempotent, ignores Projects with Additional directories, and never unarchives',
    () =>
      Effect.gen(function* () {
        const { store } = yield* makeTestHubStore();
        yield* directory(store, '/work/app', ['/work/lib'], 'With dirs');

        const first = yield* store.ensureProject({ cwd: '/work/app/' });
        assert.deepStrictEqual(first.additionalDirectories, []);
        assert.strictEqual(first.name, 'app');
        assert.strictEqual((yield* store.ensureProject({ cwd: '/work/app' })).id, first.id);
        assert.lengthOf(yield* store.listProjects({}), 2);

        yield* store.archiveProject({ id: first.id });
        const archived = yield* store.ensureProject({ cwd: '/work/app' });
        assert.strictEqual(archived.id, first.id);
        assert.isNotNull(archived.archivedAt);
        assert.lengthOf(yield* store.listProjects({}), 2);
      }).pipe(Effect.scoped),
  );

  it.effect('concurrent ensureProject calls create one Project', () =>
    Effect.gen(function* () {
      const { store } = yield* makeTestHubStore();
      const ids = yield* Effect.all(
        [store.ensureProject({ cwd: '/w' }), store.ensureProject({ cwd: '/w' })].map(Effect.map(project => project.id)),
        { concurrency: 'unbounded' },
      );
      assert.strictEqual(ids[0], ids[1]);
      assert.lengthOf(yield* store.listProjects({}), 1);
    }).pipe(Effect.scoped),
  );

  it.effect('rejects a blank name and a request for a Project that does not exist', () =>
    Effect.gen(function* () {
      const { store } = yield* makeTestHubStore();
      assert.strictEqual((yield* failureOf(directory(store, '/w', [], '  ')))?._tag, 'InvalidStoreRequest');
      assert.deepStrictEqual(yield* failureOf(store.pinProject({ id: 'nope' })), {
        _tag: 'StoreNotFound',
        entity: 'project',
      });
    }).pipe(Effect.scoped),
  );
});

describe('Tracked sessions', () => {
  it.effect('createTrackedSession is create-if-absent and returns the existing row unchanged', () =>
    Effect.gen(function* () {
      const { store } = yield* makeTestHubStore();
      const project = yield* directory(store, '/work/app');

      const first = yield* track(store, project, 's1');
      assert.isTrue(first.created);
      assert.strictEqual(first.session.projectId, project.id);
      assert.strictEqual(first.session.projectMembership, 'project');
      assert.strictEqual(first.session.origin, 'created');

      const again = yield* store.createTrackedSession({
        launchTarget: TARGET,
        membership: { _tag: 'projectless' },
        origin: 'imported',
        record: record('s1', '/work/app', { title: 'Other' }),
      });
      assert.isFalse(again.created);
      assert.deepStrictEqual(again.session, first.session);
    }).pipe(Effect.scoped),
  );

  it.effect('a payload update with the last-read revision succeeds and changes the revision', () =>
    Effect.gen(function* () {
      const { store } = yield* makeTestHubStore();
      const project = yield* directory(store, '/work/app');
      const { session } = yield* track(store, project, 's1');

      const updated = yield* store.updateTrackedSession({
        launchTarget: TARGET,
        payload: { ...session.payload, title: 'Renamed' },
        revision: session.revision,
        sessionId: 's1',
      });

      assert.notStrictEqual(updated.revision, session.revision);
      assert.strictEqual(updated.payload.title, 'Renamed');
      assert.deepStrictEqual((yield* store.listTrackedSessions({ launchTarget: TARGET }))[0], updated);
    }).pipe(Effect.scoped),
  );

  it.effect('two clients racing updates: the second gets a conflict carrying the current row', () =>
    Effect.gen(function* () {
      const { store } = yield* makeTestHubStore();
      const project = yield* directory(store, '/work/app');
      const { session } = yield* track(store, project, 's1');
      const update = (title: string) =>
        store.updateTrackedSession({
          launchTarget: TARGET,
          payload: { ...session.payload, title },
          revision: session.revision,
          sessionId: 's1',
        });

      const winner = yield* update('A');
      const loser = yield* failureOf(update('B'));

      assert.strictEqual(loser?._tag, 'RevisionConflict');
      assert.deepStrictEqual((loser as { current: StoreTrackedSession }).current, winner);
    }).pipe(Effect.scoped),
  );

  it.effect('a stale update never resurrects a deleted row, nor updates a recreated one', () =>
    Effect.gen(function* () {
      const { store } = yield* makeTestHubStore();
      const project = yield* directory(store, '/work/app');
      const { session } = yield* track(store, project, 's1');
      const stale = {
        launchTarget: TARGET,
        payload: { ...session.payload, title: 'Stale' },
        revision: session.revision,
        sessionId: 's1',
      };

      yield* store.deleteTrackedSession({ launchTarget: TARGET, revision: session.revision, sessionId: 's1' });
      const afterDelete = yield* failureOf(store.updateTrackedSession(stale));
      assert.deepStrictEqual(afterDelete, { _tag: 'RevisionConflict', current: null });
      assert.lengthOf(yield* store.listTrackedSessions({ launchTarget: TARGET }), 0);

      const recreated = (yield* track(store, project, 's1')).session;
      assert.notStrictEqual(recreated.revision, session.revision);
      const afterRecreate = yield* failureOf(store.updateTrackedSession(stale));
      assert.strictEqual(afterRecreate?._tag, 'RevisionConflict');
      assert.strictEqual((yield* store.listTrackedSessions({ launchTarget: TARGET }))[0]?.payload.title, 'Session s1');
    }).pipe(Effect.scoped),
  );

  it.effect('a delete with a stale revision is a conflict and deletes nothing', () =>
    Effect.gen(function* () {
      const { store } = yield* makeTestHubStore();
      const project = yield* directory(store, '/work/app');
      const { session } = yield* track(store, project, 's1');
      yield* store.updateTrackedSession({
        launchTarget: TARGET,
        payload: { ...session.payload, title: 'Changed' },
        revision: session.revision,
        sessionId: 's1',
      });

      const refused = yield* failureOf(
        store.deleteTrackedSession({ launchTarget: TARGET, revision: session.revision, sessionId: 's1' }),
      );
      assert.strictEqual(refused?._tag, 'RevisionConflict');
      assert.lengthOf(yield* store.listTrackedSessions({ launchTarget: TARGET }), 1);
    }).pipe(Effect.scoped),
  );

  it.effect('pins and Workstream membership are targeted writes that a payload update cannot overwrite', () =>
    Effect.gen(function* () {
      const { store } = yield* makeTestHubStore();
      const project = yield* directory(store, '/work/app');
      const { session } = yield* track(store, project, 's1');
      const workstream = yield* store.createWorkstream({ name: 'Stream' });

      const pinned = yield* store.pinSession({ launchTarget: TARGET, sessionId: 's1' });
      yield* store.adoptSession({ launchTarget: TARGET, sessionId: 's1', workstreamId: workstream.id });
      // A client that read the row before the pin and adoption still updates the payload with the revision it has: the pin
      // and the membership change no revision, so the update succeeds and leaves them alone.
      const updated = yield* store.updateTrackedSession({
        launchTarget: TARGET,
        payload: { ...session.payload, title: 'Changed' },
        revision: session.revision,
        sessionId: 's1',
      });

      assert.strictEqual(updated.pinnedAt, pinned?.pinnedAt);
      assert.strictEqual(updated.workstreamId, workstream.id);
      assert.strictEqual(updated.projectId, project.id);
    }).pipe(Effect.scoped),
  );

  it.effect('pins keep their order, come back on the rows, and unpin clears them', () =>
    Effect.gen(function* () {
      const { store } = yield* makeTestHubStore();
      const project = yield* directory(store, '/work/app');
      for (const id of ['a', 'b', 'c']) {
        yield* track(store, project, id);
      }
      yield* store.pinSession({ launchTarget: TARGET, sessionId: 'c' });
      yield* store.pinSession({ launchTarget: TARGET, sessionId: 'a' });
      yield* store.pinSession({ launchTarget: TARGET, sessionId: 'c' });

      const rows = yield* store.listTrackedSessions({ launchTarget: TARGET });
      const pinOrder = rows
        .filter(row => row.pinOrdinal !== null)
        .toSorted((a, b) => (a.pinOrdinal ?? 0) - (b.pinOrdinal ?? 0));
      assert.deepStrictEqual(
        pinOrder.map(row => row.sessionId),
        ['c', 'a'],
      );

      yield* store.unpinSessions({ launchTarget: TARGET, sessionIds: ['c'] });
      const after = yield* store.listTrackedSessions({ launchTarget: TARGET });
      assert.isNull(after.find(row => row.sessionId === 'c')?.pinnedAt);
      assert.isNotNull(after.find(row => row.sessionId === 'a')?.pinnedAt);
      assert.isNull(yield* store.pinSession({ launchTarget: TARGET, sessionId: 'missing' }));
    }).pipe(Effect.scoped),
  );

  it.effect('lists one launch target, in creation order, optionally limited to Projects', () =>
    Effect.gen(function* () {
      const { store } = yield* makeTestHubStore();
      const one = yield* directory(store, '/one');
      const two = yield* directory(store, '/two');
      yield* track(store, one, 'a', '/one');
      yield* track(store, two, 'b', '/two');
      yield* track(store, one, 'c', '/one');
      yield* store.createTrackedSession({
        launchTarget: 'codex-acp',
        membership: { _tag: 'project', projectId: one.id },
        origin: 'created',
        record: record('x', '/one'),
      });

      const all = yield* store.listTrackedSessions({ launchTarget: TARGET });
      assert.deepStrictEqual(
        all.map(row => row.sessionId),
        ['a', 'b', 'c'],
      );
      const onlyOne = yield* store.listTrackedSessions({ launchTarget: TARGET, projectIds: [one.id] });
      assert.deepStrictEqual(
        onlyOne.map(row => row.sessionId),
        ['a', 'c'],
      );
      assert.deepStrictEqual(
        (yield* store.listTrackedSessions({ launchTarget: TARGET, projectIds: [] })).map(row => row.sessionId),
        [],
      );
    }).pipe(Effect.scoped),
  );

  it.effect(
    'a Handoff target or fork inherits the source Project and Workstream; a Workstream session may be projectless',
    () =>
      Effect.gen(function* () {
        const { store } = yield* makeTestHubStore();
        const project = yield* directory(store, '/work/app');
        const workstream = yield* store.createWorkstream({ name: 'Stream' });
        yield* track(store, project, 'source');
        yield* store.adoptSession({ launchTarget: TARGET, sessionId: 'source', workstreamId: workstream.id });

        const { session } = yield* store.createTrackedSession({
          launchTarget: 'codex-acp',
          membership: { _tag: 'inherit', launchTarget: TARGET, sessionId: 'source' },
          origin: 'handoff',
          record: record('target'),
        });
        assert.strictEqual(session.projectId, project.id);
        assert.strictEqual(session.workstreamId, workstream.id);
        assert.strictEqual(session.origin, 'handoff');

        const free = (yield* store.createTrackedSession({
          launchTarget: TARGET,
          membership: { _tag: 'projectless' },
          origin: 'created',
          record: record('free', '/elsewhere'),
          workstreamId: workstream.id,
        })).session;
        assert.isNull(free.projectId);
        assert.strictEqual(free.projectMembership, 'projectless');
        assert.strictEqual(free.workstreamId, workstream.id);

        assert.deepStrictEqual(
          yield* failureOf(
            store.createTrackedSession({
              launchTarget: TARGET,
              membership: { _tag: 'inherit', launchTarget: TARGET, sessionId: 'nope' },
              origin: 'fork',
              record: record('lost'),
            }),
          ),
          { _tag: 'StoreNotFound', entity: 'session' },
        );
      }).pipe(Effect.scoped),
  );

  it.effect('activity and viewed times are written by the hub and leave the payload and revision alone', () =>
    Effect.gen(function* () {
      const { store } = yield* makeTestHubStore();
      const project = yield* directory(store, '/work/app');
      const { session } = yield* track(store, project, 's1');
      yield* TestClock.adjust(5000);

      yield* store.recordActivity({ launchTarget: TARGET, sessionId: 's1' });
      yield* TestClock.adjust(1000);
      yield* store.markViewed({ launchTarget: TARGET, sessionId: 's1' });
      yield* store.recordActivity({ launchTarget: TARGET, sessionId: 'unknown' });

      const [row] = yield* store.listTrackedSessions({ launchTarget: TARGET });
      assert.strictEqual(row?.lastActivityAt, 5000);
      assert.strictEqual(row?.lastViewedAt, 6000);
      assert.strictEqual(row?.revision, session.revision);
      assert.deepStrictEqual(row?.payload, session.payload);
    }).pipe(Effect.scoped),
  );

  it.effect('resolves a caller session to its Project and Workstream without any client', () =>
    Effect.gen(function* () {
      const { sql, store } = yield* makeTestHubStore();
      const project = yield* directory(store, '/work/app');
      const workstream = yield* store.createWorkstream({ name: 'Stream' });
      yield* track(store, project, 's1');
      yield* store.adoptSession({ launchTarget: TARGET, sessionId: 's1', workstreamId: workstream.id });

      const found = yield* findTrackedSession(sql, TARGET, 's1').pipe(Effect.orDie);
      assert.deepStrictEqual(found._tag === 'Some' ? found.value : undefined, {
        projectId: project.id,
        workstreamId: workstream.id,
      });
      assert.strictEqual((yield* findTrackedSession(sql, TARGET, 'gone').pipe(Effect.orDie))._tag, 'None');
    }).pipe(Effect.scoped),
  );
});

describe('Session links', () => {
  it.effect("records history without duplicates and lists a session's links from either end", () =>
    Effect.gen(function* () {
      const { store } = yield* makeTestHubStore();
      const from = { launchTarget: TARGET, sessionId: 'parent' };
      const to = { launchTarget: 'codex-acp', sessionId: 'child' };

      yield* store.recordSessionLink({ from, handoffMode: 'continue', kind: 'handoff', to, toolCallId: 'call-1' });
      yield* store.recordSessionLink({ from, kind: 'handoff', to });
      yield* store.recordSessionLink({ from, kind: 'subagent', to: { launchTarget: TARGET, sessionId: 'sub' } });

      const parentLinks = yield* store.listSessionLinks(from);
      assert.deepStrictEqual(
        parentLinks.map(link => link.kind),
        ['handoff', 'subagent'],
      );
      assert.strictEqual(parentLinks[0]?.handoffMode, 'continue');
      assert.strictEqual(parentLinks[0]?.toolCallId, 'call-1');
      const childLinks = yield* store.listSessionLinks(to);
      assert.deepStrictEqual(
        childLinks.map(link => link.from),
        [from],
      );
    }).pipe(Effect.scoped),
  );
});

describe('Workstreams', () => {
  it.effect('create, rename, archive, and list members in order across launch targets', () =>
    Effect.gen(function* () {
      const { store } = yield* makeTestHubStore();
      const project = yield* directory(store, '/work/app');
      const workstream = yield* store.createWorkstream({ name: 'Stream' });
      yield* track(store, project, 'a');
      yield* store.createTrackedSession({
        launchTarget: 'codex-acp',
        membership: { _tag: 'project', projectId: project.id },
        origin: 'created',
        record: record('b'),
      });

      yield* store.adoptSession({ launchTarget: 'codex-acp', sessionId: 'b', workstreamId: workstream.id });
      yield* store.adoptSession({ launchTarget: TARGET, sessionId: 'a', workstreamId: workstream.id });
      yield* store.renameWorkstream({ id: workstream.id, name: 'Renamed' });
      yield* store.setWorkstreamArchived({ archived: true, id: workstream.id });

      const [listed] = yield* store.listWorkstreams({});
      assert.strictEqual(listed?.name, 'Renamed');
      assert.isTrue(listed?.archived);
      assert.deepStrictEqual(listed?.sessions, [
        { launchTarget: 'codex-acp', sessionId: 'b' },
        { launchTarget: TARGET, sessionId: 'a' },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect('a session belongs to at most one Workstream: adopting moves it, orphaning frees it', () =>
    Effect.gen(function* () {
      const { store } = yield* makeTestHubStore();
      const project = yield* directory(store, '/work/app');
      const one = yield* store.createWorkstream({ name: 'One' });
      const two = yield* store.createWorkstream({ name: 'Two' });
      yield* track(store, project, 's1');

      yield* store.adoptSession({ launchTarget: TARGET, sessionId: 's1', workstreamId: one.id });
      yield* store.adoptSession({ launchTarget: TARGET, sessionId: 's1', workstreamId: two.id });
      const moved = yield* store.listWorkstreams({});
      assert.deepStrictEqual(
        moved.map(stream => stream.sessions.length),
        [0, 1],
      );

      const orphaned = yield* store.orphanSession({ launchTarget: TARGET, sessionId: 's1' });
      assert.isNull(orphaned?.workstreamId);
      assert.deepStrictEqual(
        (yield* store.listWorkstreams({})).map(stream => stream.sessions.length),
        [0, 0],
      );
      assert.isNull(yield* store.orphanSession({ launchTarget: TARGET, sessionId: 'untracked' }));
      assert.deepStrictEqual(
        yield* failureOf(store.adoptSession({ launchTarget: TARGET, sessionId: 'untracked', workstreamId: one.id })),
        { _tag: 'StoreNotFound', entity: 'session' },
      );
    }).pipe(Effect.scoped),
  );

  it.effect('a default cwd and Additional directories are stored as normalized copies, changed and cleared', () =>
    Effect.gen(function* () {
      const { changes, store } = yield* makeTestHubStore();
      const workstream = yield* store.createWorkstream({ name: 'Stream' });
      assert.isNull(workstream.defaultCwd);
      assert.deepStrictEqual(workstream.defaultAdditionalDirectories, []);

      const set = yield* store.setWorkstreamDefault({
        id: workstream.id,
        value: {
          _tag: 'directories',
          additionalDirectories: [`${LIB}${sep}`, 'relative', APP, LIB],
          cwd: `${APP}${sep}`,
        },
      });
      assert.strictEqual(set.defaultCwd, APP);
      assert.deepStrictEqual(set.defaultAdditionalDirectories, [LIB]);
      assert.deepStrictEqual((yield* store.listWorkstreams({}))[0], set);
      assert.isTrue(changes.some(change => change.kind === 'workstreams' && change.ids.includes(workstream.id)));

      const changed = yield* store.setWorkstreamDefault({
        id: workstream.id,
        value: { _tag: 'directories', additionalDirectories: [], cwd: OTHER },
      });
      assert.strictEqual(changed.defaultCwd, OTHER);
      assert.deepStrictEqual(changed.defaultAdditionalDirectories, []);

      const cleared = yield* store.setWorkstreamDefault({ id: workstream.id, value: { _tag: 'none' } });
      assert.isNull(cleared.defaultCwd);
      assert.deepStrictEqual(cleared.defaultAdditionalDirectories, []);
    }).pipe(Effect.scoped),
  );

  it.effect('a default rejects an unknown Workstream and a relative or empty cwd', () =>
    Effect.gen(function* () {
      const { store } = yield* makeTestHubStore();
      const workstream = yield* store.createWorkstream({ name: 'Stream' });
      assert.deepStrictEqual(
        yield* failureOf(
          store.setWorkstreamDefault({
            id: 'missing',
            value: { _tag: 'directories', additionalDirectories: [], cwd: APP },
          }),
        ),
        { _tag: 'StoreNotFound', entity: 'workstream' },
      );
      for (const cwd of ['', '   ', 'relative']) {
        assert.strictEqual(
          (yield* failureOf(
            store.setWorkstreamDefault({
              id: workstream.id,
              value: { _tag: 'directories', additionalDirectories: [], cwd },
            }),
          ))?._tag,
          'InvalidStoreRequest',
        );
      }
    }).pipe(Effect.scoped),
  );

  it.effect('a default is a copy: archiving or deleting the Project it was prefilled from leaves it unchanged', () =>
    Effect.gen(function* () {
      const { store } = yield* makeTestHubStore();
      const project = yield* directory(store, APP, [LIB]);
      const workstream = yield* store.createWorkstream({ name: 'Stream' });
      const set = yield* store.setWorkstreamDefault({
        id: workstream.id,
        value: { _tag: 'directories', additionalDirectories: project.additionalDirectories, cwd: project.cwd ?? '' },
      });
      yield* store.renameProject({ id: project.id, name: 'Renamed' });
      yield* store.archiveProject({ id: project.id });
      assert.deepStrictEqual((yield* store.listWorkstreams({}))[0], set);
    }).pipe(Effect.scoped),
  );

  it.effect('deleting a Workstream orphans its sessions and keeps them tracked', () =>
    Effect.gen(function* () {
      const { store } = yield* makeTestHubStore();
      const project = yield* directory(store, '/work/app');
      const workstream = yield* store.createWorkstream({ name: 'Stream' });
      yield* track(store, project, 's1');
      yield* store.adoptSession({ launchTarget: TARGET, sessionId: 's1', workstreamId: workstream.id });

      yield* store.deleteWorkstream({ id: workstream.id });

      assert.lengthOf(yield* store.listWorkstreams({}), 0);
      const [row] = yield* store.listTrackedSessions({ launchTarget: TARGET });
      assert.strictEqual(row?.sessionId, 's1');
      assert.isNull(row?.workstreamId);
    }).pipe(Effect.scoped),
  );
});

describe('Workstream sessions with no Project', () => {
  const ownedProjectless = Effect.fnUntraced(function* (
    store: Effect.Success<ReturnType<typeof makeTestHubStore>>['store'],
  ) {
    const workstream = yield* store.createWorkstream({ name: 'Stream' });
    yield* store.createTrackedSession({
      launchTarget: TARGET,
      membership: { _tag: 'projectless' },
      origin: 'created',
      record: record('free', '/elsewhere'),
      workstreamId: workstream.id,
    });
    return workstream;
  });

  it.effect('orphaning one needs the Project it returns under, which must exist', () =>
    Effect.gen(function* () {
      const { store } = yield* makeTestHubStore();
      const workstream = yield* ownedProjectless(store);
      assert.strictEqual(
        (yield* failureOf(store.orphanSession({ launchTarget: TARGET, sessionId: 'free' })))?._tag,
        'InvalidStoreRequest',
      );
      assert.strictEqual(
        (yield* failureOf(store.orphanSession({ launchTarget: TARGET, projectId: 'nope', sessionId: 'free' })))?._tag,
        'StoreNotFound',
      );
      assert.lengthOf((yield* store.listWorkstreams({}))[0].sessions, 1);

      const project = yield* directory(store, '/elsewhere');
      const orphaned = yield* store.orphanSession({ launchTarget: TARGET, projectId: project.id, sessionId: 'free' });
      assert.strictEqual(orphaned?.projectId, project.id);
      assert.strictEqual(orphaned?.projectMembership, 'project');
      assert.isNull(orphaned?.workstreamId);
      assert.lengthOf(
        (yield* store.listWorkstreams({})).find(stream => stream.id === workstream.id)?.sessions ?? [],
        0,
      );
    }).pipe(Effect.scoped),
  );

  it.effect('a session that has a Project keeps it and ignores the one named', () =>
    Effect.gen(function* () {
      const { store } = yield* makeTestHubStore();
      const project = yield* directory(store, '/work/app');
      const other = yield* directory(store, '/work/other');
      const workstream = yield* store.createWorkstream({ name: 'Stream' });
      yield* track(store, project, 's1');
      yield* store.adoptSession({ launchTarget: TARGET, sessionId: 's1', workstreamId: workstream.id });
      const orphaned = yield* store.orphanSession({ launchTarget: TARGET, projectId: other.id, sessionId: 's1' });
      assert.strictEqual(orphaned?.projectId, project.id);
      assert.isNull(orphaned?.workstreamId);
    }).pipe(Effect.scoped),
  );

  it.effect('deleting a Workstream that owns a Project-less session is refused until it has a Project', () =>
    Effect.gen(function* () {
      const { store } = yield* makeTestHubStore();
      const workstream = yield* ownedProjectless(store);
      assert.strictEqual(
        (yield* failureOf(store.deleteWorkstream({ id: workstream.id })))?._tag,
        'InvalidStoreRequest',
      );
      // Nothing changed: the Workstream and its member are still there.
      const [row] = yield* store.listTrackedSessions({ launchTarget: TARGET });
      assert.strictEqual(row?.workstreamId, workstream.id);
      assert.isNull(row?.projectId);
      const project = yield* directory(store, '/elsewhere');
      yield* store.orphanSession({ launchTarget: TARGET, projectId: project.id, sessionId: 'free' });
      yield* store.deleteWorkstream({ id: workstream.id });
      const [after] = yield* store.listTrackedSessions({ launchTarget: TARGET });
      assert.isNull(after?.workstreamId);
      assert.strictEqual(after?.projectId, project.id);
    }).pipe(Effect.scoped),
  );
});

describe('change notifications', () => {
  it.effect('notifies Workstream readers when a member is created or deleted', () =>
    Effect.gen(function* () {
      const { changes, store } = yield* makeTestHubStore();
      const workstream = yield* store.createWorkstream({ name: 'Stream' });
      changes.length = 0;
      const created = yield* store.createTrackedSession({
        launchTarget: TARGET,
        membership: { _tag: 'projectless' },
        origin: 'created',
        record: record('s1'),
        workstreamId: workstream.id,
      });
      assert.includeDeepMembers(changes, [{ ids: [workstream.id], kind: 'workstreams' }]);
      assert.lengthOf((yield* store.listWorkstreams({}))[0].sessions, 1);
      changes.length = 0;
      yield* store.deleteTrackedSession({ launchTarget: TARGET, revision: created.session.revision, sessionId: 's1' });
      assert.includeDeepMembers(changes, [{ ids: [workstream.id], kind: 'workstreams' }]);
      assert.lengthOf((yield* store.listWorkstreams({}))[0].sessions, 0);
    }).pipe(Effect.scoped),
  );

  it.effect('every committed write names what changed, and a failed write publishes nothing', () =>
    Effect.gen(function* () {
      const { changes, store } = yield* makeTestHubStore();
      const project = yield* directory(store, '/work/app');
      yield* track(store, project, 's1');
      const workstream = yield* store.createWorkstream({ name: 'Stream' });
      yield* store.adoptSession({ launchTarget: TARGET, sessionId: 's1', workstreamId: workstream.id });
      yield* failureOf(directory(store, '/work/app'));
      yield* failureOf(store.deleteTrackedSession({ launchTarget: TARGET, revision: 'stale', sessionId: 's1' }));

      assert.deepStrictEqual(changes, [
        { ids: [project.id], kind: 'projects' },
        { ids: ['s1'], kind: 'sessions', launchTargets: [TARGET] },
        { ids: [workstream.id], kind: 'workstreams' },
        { ids: [workstream.id], kind: 'workstreams' },
        { ids: ['s1'], kind: 'sessions', launchTargets: [TARGET] },
      ]);
    }).pipe(Effect.scoped),
  );
});

describe('Project relocation and bulk session moves', () => {
  const ROOT = resolve('work', 'app');
  const MOVED = resolve('work', 'renamed');
  const SUB = resolve(ROOT, 'packages', 'web');
  const WORKTREE = resolve('work', 'app-worktree');

  const sessionsOf = (store: StoreApi) => store.listTrackedSessions({ launchTarget: TARGET });
  const sessionNamed = (store: StoreApi, sessionId: string) =>
    Effect.map(sessionsOf(store), rows => rows.find(row => row.sessionId === sessionId)!);
  const member = (session: StoreTrackedSession, reopenCwd: string) => ({
    launchTarget: session.launchTarget,
    reopenCwd,
    revision: session.revision,
    sessionId: session.sessionId,
  });
  const selected = (session: StoreTrackedSession) => ({
    launchTarget: session.launchTarget,
    projectId: session.projectId,
    revision: session.revision,
    sessionId: session.sessionId,
  });

  it.effect('relocates a Project keeping its id, members, pins, Workstream and original Session cwds', () =>
    Effect.gen(function* () {
      const { changes, store } = yield* makeTestHubStore();
      const project = yield* directory(store, ROOT, [LIB]);
      yield* track(store, project, 'root', ROOT);
      yield* track(store, project, 'sub', SUB);
      yield* track(store, project, 'tree', WORKTREE);
      const workstream = yield* store.createWorkstream({ name: 'W' });
      yield* store.adoptSession({ launchTarget: TARGET, sessionId: 'sub', workstreamId: workstream.id });
      yield* store.pinSession({ launchTarget: TARGET, sessionId: 'sub' });
      const before = yield* sessionsOf(store);
      changes.length = 0;

      const relocated = yield* store.relocateProject({
        cwd: MOVED,
        fromCwd: ROOT,
        id: project.id,
        sessions: before.map(session =>
          member(session, { root: MOVED, sub: resolve(MOVED, 'packages', 'web'), tree: WORKTREE }[session.sessionId]!),
        ),
      });

      assert.strictEqual(relocated.id, project.id);
      assert.strictEqual(relocated.cwd, MOVED);
      assert.deepStrictEqual(relocated.additionalDirectories, [LIB]);
      const after = yield* sessionsOf(store);
      assert.deepStrictEqual(
        after.map(row => [row.sessionId, row.cwd, row.reopenCwd, row.projectId, row.ordinal]),
        [
          ['root', ROOT, MOVED, project.id, 0],
          ['sub', SUB, resolve(MOVED, 'packages', 'web'), project.id, 0],
          // Unchanged destination: nothing to reopen differently.
          ['tree', WORKTREE, null, project.id, 0],
        ],
      );
      const [, sub] = after;
      assert.strictEqual(sub.pinOrdinal, 1);
      assert.strictEqual(sub.workstreamId, workstream.id);
      assert.isTrue(after.every((row, index) => row.revision !== before[index].revision));
      assert.deepStrictEqual(
        changes.map(change => change.kind),
        ['projects', 'sessions'],
      );
    }).pipe(Effect.scoped),
  );

  it.effect('refuses a stale relocation preview or a colliding destination, changing nothing', () =>
    Effect.gen(function* () {
      const { changes, store } = yield* makeTestHubStore();
      const project = yield* directory(store, ROOT);
      yield* track(store, project, 'one', ROOT);
      const preview = (yield* sessionsOf(store)).map(session => member(session, MOVED));
      const relocate = (input: Partial<Parameters<StoreApi['relocateProject']>[0]>) =>
        store.relocateProject({ cwd: MOVED, fromCwd: ROOT, id: project.id, sessions: preview, ...input });

      // Changed membership: a session joined after the preview.
      yield* track(store, project, 'two', ROOT);
      changes.length = 0;
      assert.strictEqual((yield* failureOf(relocate({})))?._tag, 'StaleMove');
      // A changed row.
      const now = (yield* sessionsOf(store)).map(session => member(session, MOVED));
      assert.strictEqual(
        (yield* failureOf(relocate({ sessions: [now[0], { ...now[1], revision: 'old' }] })))?._tag,
        'StaleMove',
      );
      // The Project moved meanwhile.
      assert.strictEqual((yield* failureOf(relocate({ fromCwd: LIB, sessions: now })))?._tag, 'StaleMove');
      yield* directory(store, MOVED);
      changes.length = 0;
      assert.strictEqual((yield* failureOf(relocate({ sessions: now })))?._tag, 'ProjectCollision');

      assert.deepStrictEqual(
        (yield* sessionsOf(store)).map(row => [row.reopenCwd, row.revision]),
        now.map(row => [null, row.revision]),
      );
      assert.strictEqual((yield* store.listProjects({}))[0]?.cwd, ROOT);
      assert.deepStrictEqual(changes, []);
    }).pipe(Effect.scoped),
  );

  it.effect('moves selected sessions to a confirmed Project, and clears the Reopen cwd when moved back', () =>
    Effect.gen(function* () {
      const { store } = yield* makeTestHubStore();
      const source = yield* directory(store, ROOT);
      const destination = yield* directory(store, MOVED);
      yield* track(store, source, 'one', ROOT);
      yield* track(store, source, 'two', ROOT);
      const to = { _tag: 'project', projectCwd: MOVED, projectId: destination.id } as const;

      yield* store.moveSessions({
        cwd: MOVED,
        destination: to,
        sessions: [selected(yield* sessionNamed(store, 'one'))],
      });

      const moved = yield* sessionNamed(store, 'one');
      assert.deepStrictEqual([moved.cwd, moved.reopenCwd, moved.projectId], [ROOT, MOVED, destination.id]);
      assert.strictEqual((yield* sessionNamed(store, 'two')).projectId, source.id);

      yield* store.moveSessions({ cwd: ROOT, destination: to, sessions: [selected(moved)] });
      const restored = yield* sessionNamed(store, 'one');
      assert.deepStrictEqual([restored.reopenCwd, restored.projectId], [null, destination.id]);
    }).pipe(Effect.scoped),
  );

  it.effect('creates the destination Project in the same save, and saves nothing when the preview is stale', () =>
    Effect.gen(function* () {
      const { store } = yield* makeTestHubStore();
      const source = yield* directory(store, ROOT);
      yield* track(store, source, 'one', ROOT);
      yield* track(store, source, 'two', ROOT);
      const [one, two] = yield* sessionsOf(store);
      const destination = { _tag: 'create', cwd: MOVED, name: 'renamed' } as const;

      const stale = yield* failureOf(
        store.moveSessions({
          cwd: MOVED,
          destination,
          sessions: [selected(one), { ...selected(two), projectId: 'elsewhere' }],
        }),
      );
      assert.strictEqual(stale?._tag, 'StaleMove');
      assert.strictEqual((yield* store.listProjects({})).length, 1);
      assert.isNull((yield* sessionNamed(store, 'one')).reopenCwd);

      const created = yield* store.moveSessions({
        cwd: MOVED,
        destination,
        sessions: [selected(one), selected(two)],
      });
      assert.strictEqual(created.cwd, MOVED);
      assert.deepStrictEqual(
        (yield* sessionsOf(store)).map(row => row.projectId),
        [created.id, created.id],
      );
    }).pipe(Effect.scoped),
  );

  it.effect('takes no move into an archived Project', () =>
    Effect.gen(function* () {
      const { store } = yield* makeTestHubStore();
      const source = yield* directory(store, ROOT);
      const archived = yield* directory(store, MOVED);
      yield* track(store, source, 'one', ROOT);
      yield* track(store, source, 'two', ROOT);
      const to = { _tag: 'project', projectCwd: MOVED, projectId: archived.id } as const;
      yield* store.moveSessions({
        cwd: MOVED,
        destination: to,
        sessions: [selected(yield* sessionNamed(store, 'one'))],
      });
      yield* store.archiveProject({ id: archived.id });

      const stale = yield* failureOf(
        store.moveSessions({ cwd: MOVED, destination: to, sessions: [selected(yield* sessionNamed(store, 'two'))] }),
      );
      assert.strictEqual(stale?._tag, 'StaleMove');
    }).pipe(Effect.scoped),
  );

  it.effect('refuses an empty move, and a create once any active Project is at the folder', () =>
    Effect.gen(function* () {
      const { store } = yield* makeTestHubStore();
      const source = yield* directory(store, ROOT);
      yield* track(store, source, 'one', ROOT);
      const destination = { _tag: 'create', cwd: MOVED, name: 'renamed' } as const;

      const empty = yield* failureOf(store.moveSessions({ cwd: MOVED, destination, sessions: [] }));
      assert.strictEqual(empty?._tag, 'InvalidStoreRequest');
      yield* directory(store, MOVED, [LIB]);
      const stale = yield* failureOf(
        store.moveSessions({ cwd: MOVED, destination, sessions: [selected(yield* sessionNamed(store, 'one'))] }),
      );
      assert.strictEqual(stale?._tag, 'StaleMove');
      assert.lengthOf(yield* store.listProjects({}), 2);
    }).pipe(Effect.scoped),
  );
});
