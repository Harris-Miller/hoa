import { resolve } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import { mapFsTestServices } from '@lib/hoa-home/testing';
import type { HistoryEntry } from '@lib/orchestration/harness/acpSessionBootstrap';
import { toLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { setSessionArchived } from '@lib/orchestration/harness/harnessStateTransitions';
import { StoreNotReady } from '@lib/orchestration/protocol';
import { Effect, Layer } from 'effect';

import type { TestHub } from '../../host/hubStore.testing.ts';
import { installHubStore } from '../../host/hubStore.ts';
import { backendHarnessSnapshotAtom, selectedAtom } from '../backendState.atoms.ts';
import { CODEX, freshRegistry, installFakeAgent } from '../fakeAgent.testing.ts';
import { hydrateHarnessCaches, settleHarnessSync } from '../harnessHydration.ts';
import { hubRows, seedHub } from '../hubProjects.testing.ts';
import { addProject, removeTrackedSession, upsertTrackedSessions } from '../legacyStores.testing.ts';
import { listedSessionHistoryAtom, visibleListedSessionHistoryAtom } from '../listedCwds.atoms.ts';
import { mockHostLayer } from '../mockHostLayer.testing.ts';
import { syncExternalTracked } from '../syncExternalTracked.testing.ts';
import { select } from '../virtualSession.atoms.ts';
import { retryTrackedConflict, trackedConflictsAtom } from './index.ts';
import { reconcileExternalTracked } from './sync.ts';

const codex = toLaunchTarget(CODEX);
const row = (sessionId: string, extra: Partial<HistoryEntry> = {}): HistoryEntry => ({
  cwd: '/a',
  sessionId,
  ...extra,
});
const json = (r: HistoryEntry): string =>
  JSON.stringify({ cwd: r.cwd, sessionId: r.sessionId, ...(r.title === undefined ? {} : { title: r.title }) });

describe('reconcileExternalTracked', () => {
  const scope = (entry: HistoryEntry) => entry.cwd === '/a';
  it('reconciles externally saved configuration on the history row', () => {
    const existing = row('s1', { configValues: { model: 'a' } });
    const incoming = row('s1', { configValues: { model: 'b' } });
    const result = reconcileExternalTracked([incoming], [existing], new Map([['s1', JSON.stringify(existing)]]), scope);
    assert.deepStrictEqual(result.upserts, [incoming]);
  });
  it('reconciles Handoff lineage another instance recorded on a row', () => {
    const existing = row('s1');
    const incoming = row('s1', { handoffTo: [{ launchTarget: 'codex-acp', mode: 'continue', sessionId: 't1' }] });
    const result = reconcileExternalTracked([incoming], [existing], new Map([['s1', JSON.stringify(existing)]]), scope);
    assert.deepStrictEqual(result.upserts, [incoming]);
  });
  it('applies a move elsewhere to a row in memory, even one now out of scope, keeping its pending edit', () => {
    const known = row('s1', { projectId: 'p1', title: 'old' });
    const moved = row('s1', { projectId: 'p2', reopenCwd: resolve('/b'), title: 'old' });
    const out = reconcileExternalTracked(
      [moved],
      [{ ...known, title: 'local' }],
      new Map([['s1', json(known)]]),
      entry => entry.projectId === 'p1',
    );
    assert.deepStrictEqual(out.upserts, [{ ...moved, title: 'local' }]);
    assert.deepStrictEqual(out.removals, []);
  });
  it('adds a record unknown to memory and lastWritten', () => {
    const out = reconcileExternalTracked([row('s1')], [], new Map(), scope);
    assert.deepStrictEqual(
      out.upserts.map(r => r.sessionId),
      ['s1'],
    );
  });
  it('updates a record that differs from lastWritten', () => {
    const mem = row('s1', { title: 'old' });
    const out = reconcileExternalTracked([row('s1', { title: 'new' })], [mem], new Map([['s1', json(mem)]]), scope);
    assert.strictEqual(out.upserts[0]?.title, 'new');
  });
  it('skips a record equal to lastWritten (pending local edit is not reverted)', () => {
    const file = row('s1', { title: 'old' });
    const out = reconcileExternalTracked([file], [row('s1', { title: 'local' })], new Map([['s1', json(file)]]), scope);
    assert.deepStrictEqual(out, { removals: [], synced: [], upserts: [] });
  });
  it('records a hub row equal to memory but unknown to lastWritten, so a later Delete is seen', () => {
    const file = row('s1', { title: 't' });
    const out = reconcileExternalTracked([file], [file], new Map(), scope);
    assert.deepStrictEqual(out.upserts, []);
    assert.deepStrictEqual(
      out.synced.map(r => r.sessionId),
      ['s1'],
    );
  });
  it('removes an in-scope row known to lastWritten but absent from the hub', () => {
    const out = reconcileExternalTracked([], [row('s1')], new Map([['s1', json(row('s1'))]]), scope);
    assert.deepStrictEqual(out.removals, ['s1']);
  });
  it('keeps a pending local create (unknown to lastWritten)', () => {
    assert.deepStrictEqual(reconcileExternalTracked([], [row('s1')], new Map(), scope).removals, []);
  });
  it('keeps a present out-of-scope row and removes it when externally deleted', () => {
    const other = row('s2', { cwd: '/b' });
    const known = new Map([['s2', json(other)]]);
    const out = reconcileExternalTracked([other], [other], known, scope);
    assert.deepStrictEqual(out, { removals: [], synced: [], upserts: [] });
    assert.deepStrictEqual(reconcileExternalTracked([], [other], known, scope).removals, ['s2']);
  });
});

const setup = Effect.fnUntraced(function* () {
  const layer = Layer.mergeAll(mockHostLayer, mapFsTestServices(new Map()));
  const registry = yield* freshRegistry;
  const { hub } = yield* seedHub(registry);
  const calls: string[] = [];
  yield* installFakeAgent(calls);
  const project = yield* addProject('/a');
  const unsubscribe = yield* hydrateHarnessCaches(registry).pipe(Effect.provide(layer));
  yield* Effect.addFinalizer(() => Effect.sync(unsubscribe));
  const ids = () => registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory.map(r => r.sessionId);
  /** What another window writes to the hub. */
  const external = (records: readonly { cwd: string; sessionId: string; title?: string; _meta?: object }[]) =>
    upsertTrackedSessions(codex, records);
  /** Lets notifications, the refetches they trigger and every queued write run. */
  const settle = Effect.promise(settleHarnessSync);
  const edit = (change: (history: readonly HistoryEntry[]) => readonly HistoryEntry[]) => {
    updateHarnessSnapshot(registry, CODEX, current => ({ ...current, sessionHistory: change(current.sessionHistory) }));
  };
  yield* settle;
  return { calls, edit, external, hub, ids, layer, project, registry, settle, unsubscribe };
});

describe('another instance changing Tracked sessions', () => {
  it.effect('shows a session written by another instance, then its title and archive flag', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* s.external([{ cwd: '/a', sessionId: 'x1', title: 'one' }]);
      yield* s.settle;
      assert.deepStrictEqual(s.ids(), ['x1']);
      assert.deepStrictEqual(s.calls, []);
      yield* s.external([
        { _meta: { jetbrains: { air: { archived: true } } }, cwd: '/a', sessionId: 'x1', title: 'two' },
      ]);
      yield* s.settle;
      const rows = s.registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory;
      assert.strictEqual(rows[0]?.title, 'two');
      assert.strictEqual(rows[0]?.archived, true);
      assert.strictEqual(rows[0]?.projectId, s.project.id);
      assert.strictEqual(rows.length, 1);
      assert.deepStrictEqual(s.registry.get(visibleListedSessionHistoryAtom), []);
      assert.deepStrictEqual(
        s.registry.get(listedSessionHistoryAtom).map(r => r.sessionId),
        ['x1'],
      );
      assert.deepStrictEqual(s.calls, []);
    }).pipe(Effect.scoped),
  );

  it.effect('retries marking viewed after the hub rejects the write', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* s.external([{ cwd: '/a', sessionId: 'x1' }]);
      yield* s.settle;
      s.registry.set(selectedAtom, { _tag: 'Session', sessionId: 'x1' });
      yield* s.hub.store.recordActivity({ launchTarget: codex, sessionId: 'x1' });
      let fail = true;
      yield* installHubStore({
        ...s.hub.store,
        markViewed: input => (fail ? Effect.fail(new StoreNotReady({})) : s.hub.store.markViewed(input)),
      });
      yield* syncExternalTracked(s.registry, CODEX).pipe(Effect.provide(mockHostLayer));
      assert.isNull((yield* s.hub.store.listTrackedSessions({ launchTarget: CODEX }))[0].lastViewedAt);
      fail = false;
      yield* syncExternalTracked(s.registry, CODEX).pipe(Effect.provide(mockHostLayer));
      assert.strictEqual(
        typeof (yield* s.hub.store.listTrackedSessions({ launchTarget: CODEX }))[0].lastViewedAt,
        'number',
      );
    }).pipe(Effect.scoped),
  );

  it.effect('marks a session viewed when selected', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* s.external([{ cwd: '/a', sessionId: 'x1' }]);
      yield* s.settle;
      yield* select(s.registry, { _tag: 'Session', sessionId: 'x1' });
      const [updated] = yield* hubRows(CODEX);
      assert.strictEqual(typeof updated?.lastViewedAt, 'number');
    }).pipe(Effect.scoped),
  );

  it.effect('marks the selected session viewed when another instance records activity', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* s.external([{ cwd: '/a', sessionId: 'x1' }]);
      yield* s.settle;
      s.registry.set(selectedAtom, { _tag: 'Session', sessionId: 'x1' });
      yield* s.hub.store.recordActivity({ launchTarget: codex, sessionId: 'x1' });
      yield* syncExternalTracked(s.registry, CODEX).pipe(Effect.provide(mockHostLayer));
      const [updated] = yield* hubRows(CODEX);
      assert.strictEqual(typeof updated?.lastViewedAt, 'number');
    }).pipe(Effect.scoped),
  );

  it.effect('ignores rows of sessions that belong to no listed Project', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* s.external([{ cwd: '/zzz', sessionId: 'z1' }]);
      yield* s.settle;
      assert.deepStrictEqual(s.ids(), []);
    }).pipe(Effect.scoped),
  );

  it.effect('removes a session Deleted elsewhere and clears Selected; no ACP calls, no write-back', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* s.external([{ cwd: '/a', sessionId: 'x1' }]);
      yield* s.settle;
      s.registry.set(selectedAtom, { _tag: 'Session', launchTarget: CODEX, sessionId: 'x1' } as never);
      yield* removeTrackedSession(codex, '/a', 'x1');
      yield* s.settle;
      assert.deepStrictEqual(s.ids(), []);
      assert.isUndefined(s.registry.get(selectedAtom));
      assert.deepStrictEqual(s.calls, []);
      // The removal came from the other instance; applying it wrote nothing back.
      assert.deepStrictEqual(yield* hubRows(CODEX), []);
    }).pipe(Effect.scoped),
  );

  it.effect("does not write an applied external change back: the row's revision stays", () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* s.external([{ cwd: '/a', sessionId: 'x1' }]);
      const [written] = yield* hubRows(CODEX);
      yield* s.settle;
      yield* s.settle;
      const [after] = yield* hubRows(CODEX);
      assert.strictEqual(after?.revision, written?.revision);
      assert.deepStrictEqual(s.ids(), ['x1']);
    }).pipe(Effect.scoped),
  );

  it.effect("a refetch applies the hub's complete snapshot: other rows are untouched by a delete or update", () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* s.external([
        { cwd: '/a', sessionId: 'x1' },
        { cwd: '/a', sessionId: 'x2' },
        { cwd: '/a', sessionId: 'x3' },
      ]);
      yield* s.settle;
      yield* removeTrackedSession(codex, '/a', 'x2');
      yield* s.external([{ cwd: '/a', sessionId: 'x3', title: 'changed' }]);
      yield* s.settle;
      assert.sameMembers(s.ids(), ['x1', 'x3']);
      assert.strictEqual(
        s.registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory.find(r => r.sessionId === 'x3')?.title,
        'changed',
      );
    }).pipe(Effect.scoped),
  );

  it.effect('stops applying changes after unsubscribe', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      s.unsubscribe();
      yield* s.external([{ cwd: '/a', sessionId: 'x1' }]);
      yield* s.settle;
      assert.deepStrictEqual(s.ids(), []);
    }).pipe(Effect.scoped),
  );
});

describe('this instance changing Tracked sessions', () => {
  it.effect('a local create, title change and archive are written once and never echo back', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      s.edit(history => [...history, row('l1', { projectId: s.project.id, title: 'one' })]);
      yield* s.settle;
      s.edit(history => history.map(r => ({ ...r, title: 'two' })));
      yield* s.settle;
      updateHarnessSnapshot(s.registry, CODEX, current => setSessionArchived(current, 'l1', true));
      yield* s.settle;
      const [written] = yield* hubRows(CODEX);
      yield* s.settle;
      yield* s.settle;
      const [after] = yield* hubRows(CODEX);
      assert.strictEqual(after?.revision, written?.revision);
      assert.deepStrictEqual([after?.payload.title, after?.projectId, after?.origin], ['two', s.project.id, 'unknown']);
      const rows = s.registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory;
      assert.deepStrictEqual(
        rows.map(r => [r.sessionId, r.title, r.archived]),
        [['l1', 'two', true]],
      );
      assert.deepStrictEqual(s.calls, []);
    }).pipe(Effect.scoped),
  );

  it.effect('independent edits from two windows are both kept: the local edit is rebased onto the hub row', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* s.external([{ cwd: '/a', sessionId: 'x1', title: 'one' }]);
      yield* s.settle;
      // Another window renames it; this window archives it before the notification reaches it.
      const [hubRow] = yield* hubRows(CODEX);
      yield* s.hub.store.updateTrackedSession({
        launchTarget: CODEX,
        payload: { ...hubRow.payload, title: 'renamed elsewhere' },
        revision: hubRow.revision,
        sessionId: 'x1',
      });
      updateHarnessSnapshot(s.registry, CODEX, current => setSessionArchived(current, 'x1', true));
      yield* s.settle;
      const [merged] = yield* hubRows(CODEX);
      assert.strictEqual(merged?.payload.title, 'renamed elsewhere');
      assert.deepStrictEqual(
        (merged?.payload._meta as { jetbrains?: { air?: { archived?: boolean } } })?.jetbrains?.air,
        {
          archived: true,
        },
      );
      const [local] = s.registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory;
      assert.deepStrictEqual([local?.title, local?.archived], ['renamed elsewhere', true]);
      assert.deepStrictEqual(s.registry.get(trackedConflictsAtom), []);
    }).pipe(Effect.scoped),
  );

  it.effect("the same field changed in two windows keeps the hub's value and surfaces the pending local edit", () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* s.external([{ cwd: '/a', sessionId: 'x1', title: 'one' }]);
      yield* s.settle;
      const [hubRow] = yield* hubRows(CODEX);
      yield* s.hub.store.updateTrackedSession({
        launchTarget: CODEX,
        payload: { ...hubRow.payload, title: 'theirs' },
        revision: hubRow.revision,
        sessionId: 'x1',
      });
      s.edit(history => history.map(r => ({ ...r, title: 'mine' })));
      yield* s.settle;
      const [stored] = yield* hubRows(CODEX);
      assert.strictEqual(stored?.payload.title, 'theirs');
      assert.strictEqual(s.registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory[0]?.title, 'theirs');
      const [conflict] = s.registry.get(trackedConflictsAtom);
      assert.deepStrictEqual(
        [conflict?.sessionId, conflict?.keys, conflict?.pendingFields.title],
        ['x1', ['title'], 'mine'],
      );
    }).pipe(Effect.scoped),
  );

  /** Another window's write to the hub row, bypassing this window's queue. */
  const externalPatch = (s: { readonly hub: TestHub }, patch: object) =>
    Effect.gen(function* () {
      const [current] = yield* hubRows(CODEX);
      yield* s.hub.store.updateTrackedSession({
        launchTarget: CODEX,
        payload: { ...current.payload, ...patch },
        revision: current.revision,
        sessionId: 'x1',
      });
    });

  it.effect('retrying a conflict writes only its fields on top of the hub row, never a stale copy of the rest', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* s.external([{ cwd: '/a', sessionId: 'x1', title: 'one' }]);
      yield* s.settle;
      yield* externalPatch(s, { title: 'theirs' });
      // Local: title conflicts, archive does not.
      s.edit(history => history.map(r => ({ ...r, title: 'mine' })));
      updateHarnessSnapshot(s.registry, CODEX, current => setSessionArchived(current, 'x1', true));
      yield* s.settle;
      const [conflict] = s.registry.get(trackedConflictsAtom);
      assert.deepStrictEqual(conflict?.pendingFields, { title: 'mine' });
      // Meanwhile another window changes a field this edit never touched.
      yield* externalPatch(s, { configValues: { model: 'x' } });
      const outcome = yield* retryTrackedConflict(s.registry, conflict).pipe(Effect.provide(mockHostLayer));
      yield* s.settle;
      assert.strictEqual(outcome, 'saved');
      const [stored] = yield* hubRows(CODEX);
      assert.deepStrictEqual([stored?.payload.title, stored?.payload.configValues], ['mine', { model: 'x' }]);
      assert.deepStrictEqual(s.registry.get(trackedConflictsAtom), []);
      assert.strictEqual(s.registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory[0]?.title, 'mine');
    }).pipe(Effect.scoped),
  );

  it.effect('a failed retry keeps the pending edit, and a later retry saves it', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* s.external([{ cwd: '/a', sessionId: 'x1', title: 'one' }]);
      yield* s.settle;
      yield* externalPatch(s, { title: 'theirs' });
      s.edit(history => history.map(r => ({ ...r, title: 'mine' })));
      yield* s.settle;
      const [conflict] = s.registry.get(trackedConflictsAtom);
      yield* installHubStore({ ...s.hub.store, updateTrackedSession: () => Effect.fail(new StoreNotReady({})) });
      assert.strictEqual(yield* retryTrackedConflict(s.registry, conflict).pipe(Effect.provide(mockHostLayer)), 'kept');
      assert.deepStrictEqual(
        s.registry.get(trackedConflictsAtom).map(c => c.pendingFields),
        [{ title: 'mine' }],
      );
      assert.strictEqual((yield* hubRows(CODEX))[0]?.payload.title, 'theirs');
      yield* installHubStore(s.hub.store);
      assert.strictEqual(
        yield* retryTrackedConflict(s.registry, s.registry.get(trackedConflictsAtom)[0]).pipe(
          Effect.provide(mockHostLayer),
        ),
        'saved',
      );
      assert.strictEqual((yield* hubRows(CODEX))[0]?.payload.title, 'mine');
      assert.deepStrictEqual(s.registry.get(trackedConflictsAtom), []);
    }).pipe(Effect.scoped),
  );

  it.effect('a newer local edit of the same field supersedes the pending one', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* s.external([{ cwd: '/a', sessionId: 'x1', title: 'one' }]);
      yield* s.settle;
      yield* externalPatch(s, { title: 'theirs' });
      s.edit(history => history.map(r => ({ ...r, title: 'mine' })));
      yield* s.settle;
      assert.lengthOf(s.registry.get(trackedConflictsAtom), 1);
      s.edit(history => history.map(r => ({ ...r, title: 'newer' })));
      yield* s.settle;
      assert.strictEqual((yield* hubRows(CODEX))[0]?.payload.title, 'newer');
      assert.deepStrictEqual(s.registry.get(trackedConflictsAtom), []);
    }).pipe(Effect.scoped),
  );

  it.effect('repeated conflicts over other fields keep the local edit pending instead of dropping it', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* s.external([{ cwd: '/a', sessionId: 'x1', title: 'one' }]);
      yield* s.settle;
      // Every write of this window loses to another window's write of an unrelated field.
      let bumps = 0;
      yield* installHubStore({
        ...s.hub.store,
        updateTrackedSession: input =>
          Effect.gen(function* () {
            bumps += 1;
            yield* externalPatch(s, { counter: bumps });
            return yield* s.hub.store.updateTrackedSession(input);
          }),
      });
      s.edit(history => history.map(r => ({ ...r, title: 'mine' })));
      yield* s.settle;
      assert.isAbove(bumps, 1);
      assert.deepStrictEqual(
        s.registry.get(trackedConflictsAtom).map(c => c.pendingFields),
        [{ title: 'mine' }],
      );
      assert.strictEqual((yield* hubRows(CODEX))[0]?.payload.title, 'one');
      yield* installHubStore(s.hub.store);
      assert.strictEqual(
        yield* retryTrackedConflict(s.registry, s.registry.get(trackedConflictsAtom)[0]).pipe(
          Effect.provide(mockHostLayer),
        ),
        'saved',
      );
      const [stored] = yield* hubRows(CODEX);
      assert.deepStrictEqual([stored?.payload.title, stored?.payload.counter], ['mine', bumps]);
    }).pipe(Effect.scoped),
  );

  it.effect('a local edit never resurrects a row another window deleted', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* s.external([{ cwd: '/a', sessionId: 'x1' }]);
      yield* s.settle;
      const [hubRow] = yield* hubRows(CODEX);
      yield* s.hub.store.deleteTrackedSession({ launchTarget: CODEX, revision: hubRow.revision, sessionId: 'x1' });
      s.edit(history => history.map(r => ({ ...r, title: 'late edit' })));
      yield* s.settle;
      assert.deepStrictEqual(yield* hubRows(CODEX), []);
      assert.deepStrictEqual(s.ids(), []);
    }).pipe(Effect.scoped),
  );

  it.effect('applying a lost notification after a reconnect finds the changes', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* s.external([{ cwd: '/a', sessionId: 'x1' }]);
      yield* s.settle;
      yield* removeTrackedSession(codex, '/a', 'x1');
      // The notification is lost: nothing is applied until the connection comes back.
      yield* s.hub.reconnect;
      yield* s.settle;
      const settled = yield* syncExternalTracked(s.registry, CODEX).pipe(Effect.provide(mockHostLayer));
      assert.isTrue(settled);
      assert.deepStrictEqual(s.ids(), []);
    }).pipe(Effect.scoped),
  );
});
