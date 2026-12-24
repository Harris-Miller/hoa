/** A Workstream's default cwd and Additional directories: stored copies that start new sessions, and Unlink and Delete Workstream for sessions without a Project. */
import { resolve } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import { mapFsTestServices } from '@lib/hoa-home/testing';
import type { MapFsEntry } from '@lib/hoa-home/testing';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { Effect, Layer } from 'effect';

import { makeRecordingAnalytics, summarize } from '../analytics/recordingAnalytics.testing.ts';
import { hubStore } from '../host/hubStore.ts';
import { unifiedSessionHistoryAtom } from './backendState.atoms.ts';
import type { SessionRequest } from './fakeAgent.testing.ts';
import { CODEX, enableProviders, freshRegistry, installFakeAgent, setPhase } from './fakeAgent.testing.ts';
import { hubRows, seedHub } from './hubProjects.testing.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { workspaceFilesAtom } from './projectsState.atoms.ts';
import { afterTrackedWrites, settleTrackedSessionWrites, startTrackedSessions } from './trackedSessions/index.ts';
import {
  bindVirtualOnUsable,
  editVirtual,
  ensureVirtualInProject,
  sendVirtual,
  setVirtualLaunchTarget,
  virtualSessionAtom,
} from './virtualSession.atoms.ts';
import {
  createWorkstreamIn,
  deleteWorkstreamIn,
  orphanSessionIn,
  projectDefaultOf,
  setWorkstreamDefaultIn,
  startSessionInWorkstream,
} from './workstreamActions.ts';
import { ownsProjectlessSessionAtom, workstreamsAtom, workstreamsAvailableAtom } from './workstreams.atoms.ts';

const APP = resolve('work', 'app');
const LIB = resolve('work', 'lib');
const DOCS = resolve('work', 'docs');
const ELSEWHERE = resolve('elsewhere');
const WS = resolve('/home/operator/ws/app.code-workspace');

const setup = Effect.fnUntraced(function* () {
  const store = new Map<string, MapFsEntry>();
  const layer = Layer.mergeAll(mockHostLayer, mapFsTestServices(store));
  const requests: SessionRequest[] = [];
  const registry = yield* freshRegistry;
  enableProviders(registry, [CODEX]);
  yield* installFakeAgent([], { additionalDirectories: true, requests });
  registry.set(workspaceFilesAtom, { [WS]: { _tag: 'Resolved', folders: [APP, LIB, DOCS] } });
  const { projects } = yield* seedHub(registry, [{ additionalDirectories: [LIB], cwd: APP }, WS]);
  const [app, workspace] = projects;
  const ws = yield* createWorkstreamIn(registry, 'W');
  const stop = yield* startTrackedSessions(registry, CODEX);
  // A test's queued writes never run into the next one's state.
  yield* Effect.addFinalizer(() => Effect.promise(settleTrackedSessionWrites).pipe(Effect.andThen(Effect.sync(stop))));
  /** Start a session through the public actions, send it, and wait for the hub to hold it. */
  const start = Effect.fnUntraced(function* (target: Parameters<typeof startSessionInWorkstream>[2]) {
    yield* startSessionInWorkstream(registry, ws.id, target).pipe(Effect.provide(layer));
    setPhase(registry, CODEX, 'connecting');
    yield* setVirtualLaunchTarget(registry, CODEX);
    setPhase(registry, CODEX, 'ready');
    yield* bindVirtualOnUsable(registry, CODEX);
    yield* editVirtual(registry, { draft: 'hello' });
    const sent = yield* sendVirtual(registry, () => Effect.void).pipe(Effect.provide(layer));
    yield* afterTrackedWrites(registry, CODEX);
    return sent;
  });
  return { app, layer, registry, requests, start, store, workspace, ws };
});

describe('the Workstream default', () => {
  it.effect('is set, changed and cleared as normalized copies; a Project prefill resolves its directories', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* setWorkstreamDefaultIn(s.registry, s.ws.id, { additionalDirectories: [LIB], cwd: APP });
      const [set] = s.registry.get(workstreamsAtom);
      assert.deepStrictEqual([set?.defaultCwd, set?.defaultAdditionalDirectories], [APP, [LIB]]);

      assert.deepStrictEqual(yield* projectDefaultOf(s.registry, s.app.id).pipe(Effect.provide(s.layer)), {
        additionalDirectories: [LIB],
        cwd: APP,
      });
      // A Workspace project prefills its first folder and the other folders, never the file.
      s.store.set(WS, { kind: 'file', content: JSON.stringify({ folders: [{ path: DOCS }, { path: APP }] }) });
      assert.deepStrictEqual(yield* projectDefaultOf(s.registry, s.workspace.id).pipe(Effect.provide(s.layer)), {
        additionalDirectories: [APP],
        cwd: DOCS,
      });

      yield* setWorkstreamDefaultIn(s.registry, s.ws.id, null);
      const [cleared] = s.registry.get(workstreamsAtom);
      assert.deepStrictEqual([cleared?.defaultCwd, cleared?.defaultAdditionalDirectories], [null, []]);
    }).pipe(Effect.scoped),
  );
});

describe('starting a session in a directory', () => {
  it.effect('a default that matches a Project is tracked in it, owned by the Workstream', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* s.start({ _tag: 'directory', additionalDirectories: [LIB], cwd: APP });
      assert.strictEqual(s.requests[0]?.params.cwd, APP);
      assert.deepStrictEqual(s.requests[0]?.params.additionalDirectories, [LIB]);
      const [row] = yield* hubRows(CODEX);
      assert.strictEqual(row?.projectId, s.app.id);
      assert.strictEqual(row?.workstreamId, s.ws.id);
    }).pipe(Effect.scoped),
  );

  it.effect('a directory that matches no Project is tracked with no Project, owned by the Workstream', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* s.start({ _tag: 'directory', additionalDirectories: [DOCS], cwd: ELSEWHERE });
      assert.strictEqual(s.requests[0]?.params.cwd, ELSEWHERE);
      const [row] = yield* hubRows(CODEX);
      assert.isNull(row?.projectId);
      assert.strictEqual(row?.projectMembership, 'projectless');
      assert.strictEqual(row?.workstreamId, s.ws.id);
      // It is a member of the Workstream, and the Workstreams Page can list it.
      assert.deepStrictEqual(s.registry.get(workstreamsAtom)[0]?.sessions.length, 1);
      assert.strictEqual(s.registry.get(unifiedSessionHistoryAtom)[0]?.projectId, undefined);
    }).pipe(Effect.scoped),
  );

  it.effect('different Additional directories at a Project cwd are not that Project', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      // The Project is APP with [LIB]: neither APP with [DOCS] nor APP alone is it.
      yield* s.start({ _tag: 'directory', additionalDirectories: [DOCS], cwd: APP });
      yield* s.start({ _tag: 'directory', additionalDirectories: [], cwd: APP });
      yield* s.start({ _tag: 'directory', additionalDirectories: [LIB], cwd: APP });
      const rows = yield* hubRows(CODEX);
      assert.lengthOf(rows, 3);
      assert.deepStrictEqual(
        rows.map(row => [row.payload.additionalDirectories, row.projectId]),
        [
          [[DOCS], null],
          [undefined, null],
          [[LIB], s.app.id],
        ],
      );
      assert.isTrue(rows.every(row => row.workstreamId === s.ws.id));
    }).pipe(Effect.scoped),
  );

  it.effect('does not keep the Project or directories of a draft started from a Project', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      s.store.set(WS, { kind: 'file', content: JSON.stringify({ folders: [{ path: APP }, { path: LIB }] }) });
      yield* ensureVirtualInProject(s.registry, { project: s.workspace.id }).pipe(Effect.provide(s.layer));
      assert.strictEqual(s.registry.get(virtualSessionAtom)?.projectId, s.workspace.id);
      yield* startSessionInWorkstream(s.registry, s.ws.id, {
        _tag: 'directory',
        additionalDirectories: [],
        cwd: ELSEWHERE,
      }).pipe(Effect.provide(s.layer));
      const blob = s.registry.get(virtualSessionAtom);
      assert.deepStrictEqual(
        [blob?.cwd, blob?.projectId, blob?.workspaceFile, blob?.additionalDirectories],
        [ELSEWHERE, undefined, undefined, undefined],
      );
    }).pipe(Effect.scoped),
  );

  it.effect('changing the default afterwards never changes existing sessions', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* setWorkstreamDefaultIn(s.registry, s.ws.id, { additionalDirectories: [LIB], cwd: APP });
      yield* s.start({ _tag: 'directory', additionalDirectories: [LIB], cwd: APP });
      yield* setWorkstreamDefaultIn(s.registry, s.ws.id, { additionalDirectories: [], cwd: ELSEWHERE });
      const [row] = yield* hubRows(CODEX);
      assert.strictEqual(row?.cwd, APP);
      assert.deepStrictEqual(row?.payload.additionalDirectories, [LIB]);
      yield* setWorkstreamDefaultIn(s.registry, s.ws.id, null);
      assert.strictEqual((yield* hubRows(CODEX))[0]?.cwd, APP);
    }).pipe(Effect.scoped),
  );
});

describe('Unlinking a session without a Project', () => {
  it.effect(
    'creating the Project it returns under captures project_created once; an existing one captures nothing',
    () =>
      Effect.gen(function* () {
        const s = yield* setup();
        const analytics = makeRecordingAnalytics();
        const layer = Layer.merge(s.layer, analytics.layer);
        for (const cwd of [ELSEWHERE, ELSEWHERE]) {
          yield* s.start({ _tag: 'directory', additionalDirectories: [], cwd });
          const row = (yield* hubRows(CODEX)).find(candidate => candidate.projectId === null);
          yield* orphanSessionIn(s.registry, { launchTarget: CODEX, sessionId: row?.sessionId ?? '' }).pipe(
            Effect.provide(layer),
          );
        }
        assert.deepStrictEqual(summarize(analytics.events), [
          { name: 'project_created', properties: { kind: 'directory' } },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect('deleting the Workstream reads its members from the hub, not a stale cached list', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* s.start({ _tag: 'directory', additionalDirectories: [], cwd: ELSEWHERE });
      // The cached Workstreams (what a window that missed a change holds) do not list the member.
      s.registry.set(
        workstreamsAtom,
        s.registry.get(workstreamsAtom).map(stream => ({ ...stream, sessions: [] })),
      );
      yield* deleteWorkstreamIn(s.registry, s.ws.id).pipe(Effect.provide(s.layer));
      const [row] = yield* hubRows(CODEX);
      const created = (yield* hubStore.listProjects({})).find(project => project.cwd === ELSEWHERE);
      assert.isDefined(created);
      assert.strictEqual(row?.projectId, created?.id);
      assert.isNull(row?.workstreamId);
    }).pipe(Effect.scoped),
  );

  it.effect(
    'Unlink gives the session the Project at its folder, created when missing; one with a Project keeps it',
    () =>
      Effect.gen(function* () {
        const s = yield* setup();
        yield* s.start({ _tag: 'directory', additionalDirectories: [], cwd: ELSEWHERE });
        const projectless = { launchTarget: CODEX, sessionId: (yield* hubRows(CODEX))[0]?.sessionId ?? '' };
        assert.isNull((yield* hubRows(CODEX))[0]?.projectId);
        yield* orphanSessionIn(s.registry, projectless).pipe(Effect.provide(s.layer));
        const [unlinked] = yield* hubRows(CODEX);
        const created = (yield* hubStore.listProjects({})).find(project => project.cwd === ELSEWHERE);
        assert.isDefined(created);
        assert.strictEqual(unlinked?.projectId, created?.id);
        assert.isNull(unlinked?.workstreamId);
        assert.strictEqual(s.registry.get(workstreamsAtom)[0]?.sessions.length, 0);

        yield* s.start({ _tag: 'directory', additionalDirectories: [LIB], cwd: APP });
        const withProject = (yield* hubRows(CODEX)).find(row => row.projectId === s.app.id);
        yield* orphanSessionIn(s.registry, { launchTarget: CODEX, sessionId: withProject?.sessionId ?? '' }).pipe(
          Effect.provide(s.layer),
        );
        assert.strictEqual(s.registry.get(workstreamsAtom)[0]?.sessions.length, 0);
      }).pipe(Effect.scoped),
  );

  it.effect('a Project-less owned session keeps the Workstreams Page available while the flag is off', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      assert.isFalse(s.registry.get(workstreamsAvailableAtom));
      yield* s.start({ _tag: 'directory', additionalDirectories: [LIB], cwd: APP });
      assert.isFalse(s.registry.get(ownsProjectlessSessionAtom));
      assert.isFalse(s.registry.get(workstreamsAvailableAtom));
      yield* s.start({ _tag: 'directory', additionalDirectories: [], cwd: ELSEWHERE });
      assert.isTrue(s.registry.get(ownsProjectlessSessionAtom));
      assert.isTrue(s.registry.get(workstreamsAvailableAtom));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "deleting the Workstream returns a Project-less member under its folder's Project, even when Session History does not list it",
    () =>
      Effect.gen(function* () {
        const s = yield* setup();
        yield* s.start({ _tag: 'directory', additionalDirectories: [], cwd: ELSEWHERE });
        updateHarnessSnapshot(s.registry, CODEX, current => ({ ...current, sessionHistory: [] }));
        yield* deleteWorkstreamIn(s.registry, s.ws.id).pipe(Effect.provide(s.layer));
        assert.lengthOf(s.registry.get(workstreamsAtom), 0);
        const [row] = yield* hubRows(CODEX);
        const created = (yield* hubStore.listProjects({})).find(project => project.cwd === ELSEWHERE);
        assert.strictEqual(row?.projectId, created?.id);
        assert.isNull(row?.workstreamId);
      }).pipe(Effect.scoped),
  );
});
