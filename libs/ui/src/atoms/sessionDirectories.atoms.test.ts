/** Editing a session's Additional directories: the record changes, a live session is untouched, the next activation sends the edit. */
import { posix } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import { PathState } from '@lib/context-services';
import { mapFsTestServices } from '@lib/hoa-home/testing';
import type { MapFsEntry } from '@lib/hoa-home/testing';
import { initialSessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { SessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { Effect, Layer } from 'effect';

import { makeRecordingAnalytics, summarize } from '../analytics/recordingAnalytics.testing.ts';
import { createHostRuntime } from '../createHostRuntime.ts';
import { backendHarnessSnapshotAtom } from './backendState.atoms.ts';
import type { SessionRequest } from './fakeAgent.testing.ts';
import { advertise, CODEX, enableProviders, freshRegistry, installFakeAgent } from './fakeAgent.testing.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { runAtomFn } from './runAtomFn.testing.ts';
import { createSessionDirectoriesAtoms, setSessionDirectories } from './sessionDirectories.atoms.ts';
import { createSessionLifecycleAtoms } from './sessionLifecycle.atoms.ts';
import { trackedRecordOf } from './trackedSessions/store.ts';

const W = posix.resolve('/ws/app.code-workspace');
const [A, B, C, D] = [posix.resolve('/ws/a'), posix.resolve('/ws/b'), posix.resolve('/ws/c'), posix.resolve('/ws/d')];
const target = { launchTarget: CODEX, sessionId: 's1' };

const setup = Effect.fnUntraced(function* (
  options: {
    readonly active?: boolean;
    readonly capable?: boolean;
    readonly failClose?: boolean;
    readonly failLoad?: boolean;
    readonly missingOriginalFolder?: boolean;
    readonly session?: Partial<SessionSnapshot>;
  } = {},
) {
  const store = new Map<string, MapFsEntry>([
    [W, { content: JSON.stringify({ folders: [{ path: A }, { path: B }, { path: C }] }), kind: 'file' }],
    [A, { kind: 'dir' }],
  ]);
  const analytics = makeRecordingAnalytics();
  const layer = Layer.mergeAll(
    mockHostLayer,
    mapFsTestServices(store),
    analytics.layer,
    Layer.succeed(PathState, {
      stateOf: path => Effect.succeed(path === A && options.missingOriginalFolder === true ? 'absent' : 'present'),
    }),
  );
  const calls: string[] = [];
  const requests: SessionRequest[] = [];
  const registry = yield* freshRegistry;
  enableProviders(registry, [CODEX]);
  yield* installFakeAgent(calls, {
    additionalDirectories: options.capable !== false,
    failClose: options.failClose,
    failLoad: options.failLoad,
    requests,
  });
  advertise(registry, CODEX, {
    agentCapabilities: {
      loadSession: true,
      sessionCapabilities: { ...(options.capable === false ? {} : { additionalDirectories: {} }), close: {} },
    },
  });
  updateHarnessSnapshot(registry, CODEX, current => ({
    ...current,
    sessionHistory: [{ additionalDirectories: [B, C], cwd: A, sessionId: 's1', workspaceFile: W }],
    sessions: {
      s1: {
        ...initialSessionSnapshot('s1', options.active === true ? 'active' : 'inactive'),
        additionalDirectories: [B, C],
        cwd: A,
        ...options.session,
      },
    },
  }));
  const history = () => registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory[0];
  const lifecycle = createSessionLifecycleAtoms(createHostRuntime(layer));
  const directories = createSessionDirectoriesAtoms(createHostRuntime(layer));
  return { analytics, calls, directories, history, layer, lifecycle, registry, requests };
});

describe('setSessionDirectories', () => {
  it.effect('marks the History row edited with the cleaned list, and the persisted record carries both', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const result = setSessionDirectories(s.registry, target, [D, 'relative', A, D, B]);
      assert.deepStrictEqual(result, { changed: true, count: 2 });
      assert.deepStrictEqual(
        [s.history().additionalDirectories, s.history().directoriesEdited, s.history().workspaceFile],
        [[D, B], true, W],
      );
      const record = trackedRecordOf(s.history());
      assert.deepStrictEqual([record.additionalDirectories, record.directoriesEdited], [[D, B], true]);
    }).pipe(Effect.scoped),
  );

  it.effect('changes nothing for an unchanged list or an untracked session', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      assert.deepStrictEqual(setSessionDirectories(s.registry, target, [C, B]), { changed: false, count: 2 });
      assert.isUndefined(s.history().directoriesEdited);
      assert.deepStrictEqual(setSessionDirectories(s.registry, { ...target, sessionId: 'nope' }, [D]), {
        changed: false,
        count: 0,
      });
    }).pipe(Effect.scoped),
  );

  it.effect('a live session is not torn down and keeps the list it started with', () =>
    Effect.gen(function* () {
      const s = yield* setup({ active: true });
      setSessionDirectories(s.registry, target, [D]);
      assert.deepStrictEqual(s.calls, []);
      const session = s.registry.get(backendHarnessSnapshotAtom(CODEX)).sessions.s1;
      assert.strictEqual(session.status, 'active');
      assert.deepStrictEqual(session.additionalDirectories, [B, C]);
      assert.deepStrictEqual(s.history().additionalDirectories, [D]);
    }).pipe(Effect.scoped),
  );

  it.effect('records one event with the count only, and only for a real change', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const { applySessionDirectoriesAtomFn } = s.directories;
      yield* runAtomFn(s.registry, applySessionDirectoriesAtomFn, { ...target, directories: [D] });
      yield* runAtomFn(s.registry, applySessionDirectoriesAtomFn, { ...target, directories: [D] });
      assert.deepStrictEqual(summarize(s.analytics.events), [
        { name: 'session_directories_changed', properties: { directory_count: 1 } },
      ]);
    }).pipe(Effect.scoped),
  );
});

describe('saving on an open session', () => {
  it.effect('an idle open session closes, then loads with the new list; Selection and the active state stay', () =>
    Effect.gen(function* () {
      const s = yield* setup({ active: true });
      yield* runAtomFn(s.registry, s.directories.applySessionDirectoriesAtomFn, { ...target, directories: [D] });
      assert.deepStrictEqual(s.calls, ['close:s1', 'load:s1']);
      assert.deepStrictEqual(s.requests[0].params.additionalDirectories, [D]);
      const state = s.registry.get(backendHarnessSnapshotAtom(CODEX));
      assert.strictEqual(state.sessions.s1.status, 'active');
      assert.deepStrictEqual(state.sessions.s1.additionalDirectories, [D]);
      assert.isTrue(s.history().directoriesEdited);
    }).pipe(Effect.scoped),
  );

  it.effect('a busy open session is refused: no close, no reload, record unchanged', () =>
    Effect.gen(function* () {
      const s = yield* setup({ active: true, session: { pendingClientRequest: 'prompt' } });
      const exit = yield* Effect.exit(
        runAtomFn(s.registry, s.directories.applySessionDirectoriesAtomFn, { ...target, directories: [D] }),
      );
      assert.isTrue(exit._tag === 'Failure');
      assert.deepStrictEqual(s.calls, []);
      assert.deepStrictEqual(s.history().additionalDirectories, [B, C]);
      assert.isUndefined(s.history().directoriesEdited);
    }).pipe(Effect.scoped),
  );

  it.effect('a failed close changes nothing', () =>
    Effect.gen(function* () {
      const s = yield* setup({ active: true, failClose: true });
      const exit = yield* Effect.exit(
        runAtomFn(s.registry, s.directories.applySessionDirectoriesAtomFn, { ...target, directories: [D] }),
      );
      assert.isTrue(exit._tag === 'Failure');
      assert.deepStrictEqual(s.history().additionalDirectories, [B, C]);
      assert.isUndefined(s.history().directoriesEdited);
      assert.strictEqual(s.registry.get(backendHarnessSnapshotAtom(CODEX)).sessions.s1.status, 'active');
    }).pipe(Effect.scoped),
  );

  it.effect('a failed reopen restores the old record, retries with it and raises', () =>
    Effect.gen(function* () {
      const s = yield* setup({ active: true, failLoad: true });
      const exit = yield* Effect.exit(
        runAtomFn(s.registry, s.directories.applySessionDirectoriesAtomFn, { ...target, directories: [D] }),
      );
      assert.isTrue(exit._tag === 'Failure');
      assert.deepStrictEqual(s.calls, ['close:s1', 'load:s1', 'load:s1']);
      assert.deepStrictEqual(s.requests[1].params.additionalDirectories, [B, C]);
      assert.deepStrictEqual(s.history().additionalDirectories, [B, C]);
      assert.isUndefined(s.history().directoriesEdited);
    }).pipe(Effect.scoped),
  );

  it.effect('a session moved while open reloads where it runs, on success and on rollback', () =>
    Effect.gen(function* () {
      for (const failLoad of [false, true]) {
        const s = yield* setup({ active: true, failLoad });
        updateHarnessSnapshot(s.registry, CODEX, current => ({
          ...current,
          sessionHistory: current.sessionHistory.map(row => ({ ...row, reopenCwd: D })),
        }));
        yield* Effect.exit(
          runAtomFn(s.registry, s.directories.applySessionDirectoriesAtomFn, { ...target, directories: [B] }),
        );
        assert.deepStrictEqual(
          s.requests.map(request => request.params.cwd),
          failLoad ? [A, A] : [A],
        );
        assert.strictEqual(s.history().reopenCwd, D);
      }
    }).pipe(Effect.scoped),
  );

  it.effect('keeps a moved session open when its running folder is gone', () =>
    Effect.gen(function* () {
      const s = yield* setup({ active: true, missingOriginalFolder: true });
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessionHistory: current.sessionHistory.map(row => ({ ...row, reopenCwd: D })),
      }));
      const error = yield* Effect.flip(
        runAtomFn(s.registry, s.directories.applySessionDirectoriesAtomFn, { ...target, directories: [B] }),
      );
      assert.match(error instanceof Error ? error.message : '', /current session folder is missing/u);
      assert.deepStrictEqual(s.calls, []);
      assert.strictEqual(s.registry.get(backendHarnessSnapshotAtom(CODEX)).sessions.s1.status, 'active');
      assert.strictEqual(s.history().reopenCwd, D);
      assert.deepStrictEqual(s.history().additionalDirectories, [B, C]);
    }).pipe(Effect.scoped),
  );

  it.effect('an unchanged list makes no call', () =>
    Effect.gen(function* () {
      const s = yield* setup({ active: true });
      yield* runAtomFn(s.registry, s.directories.applySessionDirectoriesAtomFn, { ...target, directories: [C, B] });
      assert.deepStrictEqual(s.calls, []);
    }).pipe(Effect.scoped),
  );

  it.effect('an Agent without additional directories is only recorded', () =>
    Effect.gen(function* () {
      const s = yield* setup({ active: true, capable: false });
      yield* runAtomFn(s.registry, s.directories.applySessionDirectoriesAtomFn, { ...target, directories: [D] });
      assert.deepStrictEqual(s.calls, []);
    }).pipe(Effect.scoped),
  );
});

describe('activating an edited session', () => {
  it.effect('sends the edited list, not the Workspace file’s folders, and keeps the stored cwd', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      setSessionDirectories(s.registry, target, [D]);
      yield* runAtomFn(s.registry, s.lifecycle.activateSessionAtomFn, target);
      assert.strictEqual(s.requests[0].params.cwd, A);
      assert.deepStrictEqual(s.requests[0].params.additionalDirectories, [D]);
    }).pipe(Effect.scoped),
  );

  it.effect('an emptied list stays empty: the file does not bring the folders back', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      setSessionDirectories(s.registry, target, []);
      yield* runAtomFn(s.registry, s.lifecycle.activateSessionAtomFn, target);
      assert.isFalse('additionalDirectories' in s.requests[0].params);
      assert.isUndefined(s.registry.get(backendHarnessSnapshotAtom(CODEX)).sessions.s1.additionalDirectories);
    }).pipe(Effect.scoped),
  );

  it.effect('an unedited session still follows its Workspace file', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* runAtomFn(s.registry, s.lifecycle.activateSessionAtomFn, target);
      assert.deepStrictEqual(s.requests[0].params.additionalDirectories, [B, C]);
    }).pipe(Effect.scoped),
  );
});
