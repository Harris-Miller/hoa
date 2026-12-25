/** Temporary, with `worktreeConsolidation.ts`: remove before the first beta (#645). */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import { defaultProjectName } from '@lib/hoa-home/projectPaths';
import type { StoreApi, StoreProject } from '@lib/orchestration/protocol';
import { Effect, Option } from 'effect';
import { TestClock } from 'effect/testing';
import { vi } from 'vitest';

import { BackupFailed } from './database/backups.ts';
import { makeTestHubStore } from './databaseTesting.ts';
import { gitPrimaryRootOf, runWorktreeConsolidation } from './worktreeConsolidation.ts';
import type { PrimaryRootOf } from './worktreeConsolidation.ts';

const TARGET = 'claude-agent-acp';
const MAIN = resolve('/repo/main');
const WT = resolve('/repo/wt');
const WT_PKG = join(WT, 'pkg', 'a');
const MAIN_PKG = join(MAIN, 'pkg', 'b');
const LIB = resolve('/lib');
const GIT = new Map<string, string>([
  [WT, MAIN],
  [WT_PKG, MAIN],
  [MAIN_PKG, MAIN],
]);

const project = (
  store: StoreApi,
  cwd: string,
  name = defaultProjectName(cwd, 'directory'),
  additionalDirectories: readonly string[] = [],
) =>
  Effect.gen(function* () {
    yield* TestClock.adjust(1000);
    return yield* store.createProject({ _tag: 'directory', additionalDirectories, cwd, name });
  });

const session = (store: StoreApi, owner: StoreProject, sessionId: string, cwd: string) =>
  store.createTrackedSession({
    launchTarget: TARGET,
    membership: { _tag: 'project', projectId: owner.id },
    origin: 'created',
    record: { cwd, sessionId, title: sessionId },
  });

const setup = Effect.fnUntraced(function* (
  options: {
    readonly git?: Map<string, string>;
    readonly gone?: readonly string[];
    readonly backupFails?: boolean;
    /** Runs during the backup: after the run listed its candidates, before it writes. */
    readonly duringBackup?: (store: StoreApi) => Effect.Effect<unknown, unknown>;
  } = {},
) {
  const hub = yield* makeTestHubStore();
  const backups: string[] = [];
  const calls: string[] = [];
  const primaryRootOf: PrimaryRootOf = path =>
    Effect.sync(() => {
      calls.push(path);
      return Option.fromNullishOr((options.git ?? GIT).get(path));
    });
  const run = () => {
    hub.changes.length = 0;
    return runWorktreeConsolidation({
      backup:
        options.backupFails === true
          ? Effect.fail(new BackupFailed({ message: 'no space' }))
          : Effect.sync(() => backups.push('copy')).pipe(
              Effect.andThen(options.duringBackup?.(hub.store) ?? Effect.void),
              Effect.orDie,
            ),
      exists: path => Effect.succeed(!(options.gone ?? []).includes(path)),
      notify: change =>
        Effect.sync(() => {
          hub.changes.push(change);
        }),
      primaryRootOf,
      sql: hub.sql,
    });
  };
  const projects = () => hub.store.listProjects({});
  const rows = () => hub.store.listTrackedSessions({ launchTarget: TARGET });
  return { ...hub, backups, calls, projects, rows, run };
});

describe('worktree consolidation', () => {
  it.effect('leaves a relocated Project at the folder the user picked, keeping its name', () =>
    Effect.gen(function* () {
      const { projects, run, store } = yield* setup();
      yield* project(store, MAIN);
      const moved = yield* project(store, resolve('/elsewhere'), 'mine');
      yield* store.relocateProject({ cwd: WT, fromCwd: resolve('/elsewhere'), id: moved.id, sessions: [] });

      yield* run();

      assert.deepStrictEqual(
        (yield* projects()).map(entry => [entry.cwd, entry.name]),
        [
          [MAIN, 'main'],
          [WT, 'mine'],
        ],
      );
    }),
  );

  it.effect('neither moves nor merges a Project relocated to its own folder after the run listed it', () =>
    Effect.gen(function* () {
      const relocate: string[] = [];
      const s = yield* setup({
        duringBackup: store =>
          Effect.forEach(relocate, id => store.relocateProject({ cwd: WT, fromCwd: WT, id, sessions: [] })),
      });
      const wt = yield* project(s.store, WT, 'wt');
      relocate.push(wt.id);
      const moving = yield* s.run();
      assert.deepStrictEqual([moving.moved, (yield* s.projects())[0]?.cwd], [0, WT]);

      // With a root Project the same candidate would be merged away.
      const t = yield* setup({
        duringBackup: store =>
          Effect.forEach(relocate, id => store.relocateProject({ cwd: WT, fromCwd: WT, id, sessions: [] })),
      });
      yield* project(t.store, MAIN, 'main');
      relocate.splice(0, 1, (yield* project(t.store, WT, 'wt')).id);
      const merging = yield* t.run();
      assert.deepStrictEqual([merging.merged, (yield* t.projects()).length], [0, 2]);
    }).pipe(Effect.scoped),
  );

  it.effect('merges a worktree, a worktree subfolder and a primary subfolder Project into the root Project', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const root = yield* project(s.store, MAIN, 'main');
      const wt = yield* project(s.store, WT, 'wt');
      const wtPkg = yield* project(s.store, WT_PKG, 'a');
      const mainPkg = yield* project(s.store, MAIN_PKG, 'b');
      yield* session(s.store, wt, 's-wt', WT);
      yield* session(s.store, wtPkg, 's-pkg', WT_PKG);
      yield* session(s.store, mainPkg, 's-main-pkg', MAIN_PKG);

      const summary = yield* s.run();

      assert.deepStrictEqual(summary, { checked: 4, merged: 3, moved: 0, sessionsMoved: 3, skipped: 1 });
      assert.deepStrictEqual(
        (yield* s.projects()).map(found => found.id),
        [root.id],
      );
      const rows = yield* s.rows();
      assert.deepStrictEqual(rows.map(row => [row.sessionId, row.projectId, row.cwd]).toSorted(), [
        ['s-main-pkg', root.id, MAIN_PKG],
        ['s-pkg', root.id, WT_PKG],
        ['s-wt', root.id, WT],
      ]);
      assert.deepStrictEqual(s.backups, ['copy']);
    }).pipe(Effect.scoped),
  );

  it.effect(
    'with no root Project, the oldest moves to the root (default name renamed) and the others merge into it',
    () =>
      Effect.gen(function* () {
        const s = yield* setup();
        const oldest = yield* project(s.store, WT, 'wt');
        const newer = yield* project(s.store, MAIN_PKG, 'b');
        yield* session(s.store, newer, 's1', MAIN_PKG);

        const summary = yield* s.run();

        assert.deepStrictEqual([summary.moved, summary.merged], [1, 1]);
        const [only] = yield* s.projects();
        assert.strictEqual(only?.id, oldest.id);
        assert.strictEqual(only?.cwd, MAIN);
        assert.strictEqual(only?.name, 'main');
        assert.strictEqual((yield* s.rows())[0]?.projectId, oldest.id);
      }).pipe(Effect.scoped),
  );

  it.effect('a moved Project keeps a custom name', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* project(s.store, WT, 'My app');
      yield* s.run();
      const [only] = yield* s.projects();
      assert.deepStrictEqual([only?.cwd, only?.name], [MAIN, 'My app']);
    }).pipe(Effect.scoped),
  );

  it.effect(
    'skips Projects with Additional directories, Workspace projects, missing folders and git with no answer',
    () =>
      Effect.gen(function* () {
        const s = yield* setup({ gone: [WT_PKG], git: new Map([[WT, MAIN]]) });
        yield* project(s.store, MAIN, 'main');
        yield* project(s.store, WT, 'wt', [LIB]);
        yield* project(s.store, WT_PKG, 'gone');
        yield* project(s.store, MAIN_PKG, 'no git');
        yield* s.store.createProject({ _tag: 'workspace', name: 'ws', workspaceFile: resolve('/x.code-workspace') });

        const summary = yield* s.run();

        assert.deepStrictEqual([summary.moved, summary.merged, summary.sessionsMoved], [0, 0, 0]);
        assert.lengthOf(yield* s.projects(), 5);
        assert.deepStrictEqual(s.backups, []);
        assert.notInclude(s.calls, WT_PKG);
        assert.deepStrictEqual(s.changes, []);
      }).pipe(Effect.scoped),
  );

  it.effect('the root Project keeps its archive state, pin and name; pins and Workstream membership survive', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const root = yield* project(s.store, MAIN, 'Root name');
      const wt = yield* project(s.store, WT, 'wt');
      yield* s.store.archiveProject({ id: root.id });
      yield* s.store.pinProject({ id: root.id });
      const owned = yield* session(s.store, wt, 'owned', WT);
      yield* session(s.store, wt, 'pinned', WT);
      yield* s.store.pinSession({ launchTarget: TARGET, sessionId: 'pinned' });
      const workstream = yield* s.store.createWorkstream({ name: 'W' });
      yield* s.store.adoptSession({
        launchTarget: TARGET,
        sessionId: owned.session.sessionId,
        workstreamId: workstream.id,
      });

      yield* s.run();

      const [only] = yield* s.projects();
      assert.deepStrictEqual(
        [only?.id, only?.name, only?.archivedAt === null, only?.pinnedAt === null],
        [root.id, 'Root name', false, false],
      );
      const rows = yield* s.rows();
      assert.isTrue(rows.every(row => row.projectId === root.id));
      assert.isNotNull(rows.find(row => row.sessionId === 'pinned')?.pinnedAt);
      assert.strictEqual(rows.find(row => row.sessionId === 'owned')?.workstreamId, workstream.id);
    }).pipe(Effect.scoped),
  );

  it.effect('a second run finds nothing to do; the backup is written once per run that changes something', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* project(s.store, MAIN, 'main');
      yield* project(s.store, WT, 'wt');
      yield* s.run();
      const second = yield* s.run();
      assert.deepStrictEqual([second.moved, second.merged, second.sessionsMoved], [0, 0, 0]);
      assert.lengthOf(s.backups, 1);
      assert.deepStrictEqual(s.changes, []);
    }).pipe(Effect.scoped),
  );

  it.effect('announces the changed Projects and the re-parented sessions', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const root = yield* project(s.store, MAIN, 'main');
      const wt = yield* project(s.store, WT, 'wt');
      yield* session(s.store, wt, 's1', WT);
      yield* s.run();
      const projectIds = s.changes.filter(change => change.kind === 'projects').flatMap(change => change.ids);
      assert.sameMembers(projectIds, [root.id, wt.id]);
      assert.deepStrictEqual(
        s.changes.filter(change => change.kind === 'sessions'),
        [{ ids: ['s1'], kind: 'sessions', launchTargets: [TARGET] }],
      );
    }).pipe(Effect.scoped),
  );

  it.effect('a failed backup skips the whole run and changes nothing', () =>
    Effect.gen(function* () {
      const s = yield* setup({ backupFails: true });
      yield* project(s.store, MAIN, 'main');
      yield* project(s.store, WT, 'wt');
      const summary = yield* s.run();
      assert.deepStrictEqual([summary.moved, summary.merged], [0, 0]);
      assert.lengthOf(yield* s.projects(), 2);
    }).pipe(Effect.scoped),
  );
});

/** Real git: a repo, a linked worktree and a subfolder. Skipped when git is not installed. */
const hasGit = (() => {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!hasGit)('worktree consolidation with a real git repo', () => {
  it.effect('merges a real linked worktree and a real subfolder into the primary checkout Project', () =>
    Effect.gen(function* () {
      const base = realpathSync(mkdtempSync(join(tmpdir(), 'hoa-consolidation-')));
      const main = join(base, 'main');
      const wt = join(base, 'wt');
      mkdirSync(join(main, 'pkg'), { recursive: true });
      const git = (...args: string[]) => execFileSync('git', args, { cwd: main, stdio: 'ignore' });
      git('init', '-q');
      git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init');
      git('worktree', 'add', '-q', wt);

      const hub = yield* makeTestHubStore();
      const root = yield* project(hub.store, main, 'main');
      yield* project(hub.store, wt, 'wt');
      yield* project(hub.store, join(main, 'pkg'), 'pkg');
      yield* runWorktreeConsolidation({
        backup: Effect.void,
        exists: () => Effect.succeed(true),
        notify: () => Effect.void,
        primaryRootOf: gitPrimaryRootOf,
        sql: hub.sql,
      });
      assert.deepStrictEqual(
        (yield* hub.store.listProjects({})).map(found => found.id),
        [root.id],
      );
    }).pipe(Effect.scoped),
  );

  it.effect('ignores inherited repo-selection variables, so unrelated Projects are not merged', () =>
    Effect.gen(function* () {
      const base = realpathSync(mkdtempSync(join(tmpdir(), 'hoa-consolidation-')));
      const repos = [join(base, 'one'), join(base, 'two')];
      for (const repo of repos) {
        mkdirSync(repo);
        execFileSync('git', ['init', '-q'], { cwd: repo, stdio: 'ignore' });
      }

      const hub = yield* makeTestHubStore();
      for (const repo of repos) yield* project(hub.store, repo, basename(repo));
      vi.stubEnv('GIT_DIR', join(base, 'one', '.git'));
      vi.stubEnv('GIT_COMMON_DIR', join(base, 'one', '.git'));
      vi.stubEnv('GIT_WORK_TREE', join(base, 'one'));
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllEnvs()));
      const summary = yield* runWorktreeConsolidation({
        backup: Effect.void,
        exists: () => Effect.succeed(true),
        notify: () => Effect.void,
        primaryRootOf: gitPrimaryRootOf,
        sql: hub.sql,
      });
      assert.deepStrictEqual([summary.moved, summary.merged, summary.skipped], [0, 0, 0]);
      assert.lengthOf(yield* hub.store.listProjects({}), 2);
    }).pipe(Effect.scoped),
  );

  it.effect('leaves a Project stored under a symlink to its primary checkout alone', () =>
    Effect.gen(function* () {
      const base = realpathSync(mkdtempSync(join(tmpdir(), 'hoa-consolidation-')));
      const main = join(base, 'main');
      const link = join(base, 'link');
      mkdirSync(main, { recursive: true });
      execFileSync('git', ['init', '-q'], { cwd: main, stdio: 'ignore' });
      symlinkSync(main, link);

      const hub = yield* makeTestHubStore();
      const linked = yield* project(hub.store, link, 'link');
      const summary = yield* runWorktreeConsolidation({
        backup: Effect.void,
        exists: () => Effect.succeed(true),
        notify: () => Effect.void,
        primaryRootOf: gitPrimaryRootOf,
        sql: hub.sql,
      });
      assert.deepStrictEqual([summary.moved, summary.merged], [0, 0]);
      assert.deepStrictEqual(
        (yield* hub.store.listProjects({})).map(found => [found.id, found.cwd]),
        [[linked.id, link]],
      );
    }).pipe(Effect.scoped),
  );
});
