import { resolve } from 'node:path/posix';

/** Import: pages every usable launch target, merges rows, and confirms a row into a Tracked session. */
import { assert, describe, it } from '@effect/vitest';
import type { HostServices } from '@lib/context-services';
import { mapFsTestServices } from '@lib/hoa-home/testing';
import type { MapFsEntry } from '@lib/hoa-home/testing';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { StoreNotReady } from '@lib/orchestration/protocol';
import { Deferred, Effect, Fiber, Layer } from 'effect';

import { createHostRuntime } from '../createHostRuntime.ts';
import { hubStore, installHubStore } from '../host/hubStore.ts';
import { backendHarnessSnapshotAtom, selectedAtom } from './backendState.atoms.ts';
import { advertise, CLAUDE, CODEX, connectFakeAgent, enableProviders, freshRegistry } from './fakeAgent.testing.ts';
import { seedHub } from './hubProjects.testing.ts';
import { createImportSessionsAtoms, importRowsAtom, importStateAtom } from './importSessions.atoms.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { runAtomFn } from './runAtomFn.testing.ts';
import { end, reserveSlot } from './spawnedSubagent/links.ts';

type Page = { readonly nextCursor?: string; readonly sessions: readonly Record<string, unknown>[] } | 'fail';

const row = (sessionId: string, lastPromptAt: string, extra: Record<string, unknown> = {}) => ({
  _meta: { jetbrains: { air: { lastPromptAt } } },
  cwd: '/proj',
  sessionId,
  ...extra,
});

/** Agent serving `pages` by cursor ('' = first) and answering `session/load` (or failing it). */
const pagedAgent = (pages: Record<string, Page>, loads: string[], failLoad = false) => ({
  agent: {
    'session/list': (request: { cursor?: string }) => {
      const page = pages[request.cursor ?? ''];
      return page === 'fail' ? Effect.fail('list-fail') : Effect.succeed(page);
    },
    'session/load': ({ sessionId }: { sessionId: string }) => {
      loads.push(sessionId);
      return failLoad ? Effect.fail('load-fail') : Effect.succeed({ configOptions: [] });
    },
  },
});

/** The seeded Projects' ids, set by `setup` (tests in a file run one after another). */
const ids_ = { proj: '', ws: '' };

const setup = Effect.fnUntraced(function* (layer: Layer.Layer<HostServices> = mockHostLayer) {
  const registry = yield* freshRegistry;
  enableProviders(registry, [CLAUDE, CODEX]);
  // Desktop: Import only confirms into a Project that is still in the Projects list.
  const { hub, projects } = yield* seedHub(registry, ['/proj', resolve('/home/operator/ws/app.code-workspace')]);
  ids_.proj = projects[0].id;
  ids_.ws = projects[1].id;
  const runtime = createHostRuntime(layer);
  const atoms = createImportSessionsAtoms(runtime);
  const ids = () => registry.get(importRowsAtom).map(entry => `${entry.launchTarget}:${entry.sessionId}`);
  return { atoms, hub, ids, projects, registry };
});

describe('Import paging', () => {
  it.effect('discards an old in-flight page after reconnecting and keeps the new result', () =>
    Effect.gen(function* () {
      const { atoms, ids, registry } = yield* setup();
      const oldPage = yield* Deferred.make<{ sessions: readonly Record<string, unknown>[] }>();
      const started = yield* Deferred.make<boolean>();
      let calls = 0;
      yield* connectFakeAgent(CODEX, {
        agent: {
          'session/list': () => {
            calls += 1;
            return calls === 1
              ? Deferred.succeed(started, true).pipe(Effect.andThen(Deferred.await(oldPage)))
              : Effect.succeed({ sessions: [row('new', '2026-01-02T00:00:00Z')] });
          },
        },
      });
      advertise(registry, CODEX, { agentCapabilities: { sessionCapabilities: { list: {} } } });
      const opening = yield* Effect.forkChild(runAtomFn(registry, atoms.openImportAtomFn, ids_.proj));
      yield* Deferred.await(started);
      advertise(registry, CODEX, { agentCapabilities: { sessionCapabilities: { list: {} } } });
      yield* runAtomFn(registry, atoms.importLoadMoreAtomFn, undefined);
      assert.deepStrictEqual(ids(), [`${CODEX}:new`]);
      yield* Deferred.succeed(oldPage, { sessions: [row('old', '2026-01-01T00:00:00Z')] });
      yield* Fiber.join(opening);
      assert.deepStrictEqual(ids(), [`${CODEX}:new`]);
      assert.strictEqual(registry.get(importStateAtom).targets[CODEX].status, 'done');
      assert.strictEqual(calls, 2);
    }).pipe(Effect.scoped),
  );

  it.effect('rechecks a completed target after it reconnects without list support', () =>
    Effect.gen(function* () {
      const { atoms, ids, registry } = yield* setup();
      yield* connectFakeAgent(CODEX, pagedAgent({ '': { sessions: [row('old', '2026-01-01T00:00:00Z')] } }, []));
      advertise(registry, CODEX, { agentCapabilities: { sessionCapabilities: { list: {} } } });
      yield* runAtomFn(registry, atoms.openImportAtomFn, ids_.proj);
      assert.deepStrictEqual(ids(), [`${CODEX}:old`]);
      advertise(registry, CODEX, {});
      yield* runAtomFn(registry, atoms.importLoadMoreAtomFn, undefined);
      assert.strictEqual(registry.get(importStateAtom).targets[CODEX].status, 'unsupported');
      assert.deepStrictEqual(ids(), []);
    }).pipe(Effect.scoped),
  );

  it.effect('does not list an agent that did not advertise session list', () =>
    Effect.gen(function* () {
      const { atoms, registry } = yield* setup();
      let calls = 0;
      yield* connectFakeAgent(CODEX, {
        agent: {
          'session/list': () => {
            calls += 1;
            return Effect.succeed({ sessions: [] });
          },
        },
      });
      advertise(registry, CODEX, {});
      yield* runAtomFn(registry, atoms.openImportAtomFn, ids_.proj);
      assert.strictEqual(calls, 0);
      assert.strictEqual(registry.get(importStateAtom).targets[CODEX].status, 'unsupported');
    }).pipe(Effect.scoped),
  );

  it.effect('merges one cursor per launch target, newest Last prompt time first, paging on demand', () =>
    Effect.gen(function* () {
      const { atoms, ids, registry } = yield* setup();
      yield* connectFakeAgent(
        CODEX,
        pagedAgent(
          {
            '': { nextCursor: 'c1', sessions: [row('x1', '2026-01-01T00:00:00Z')] },
            c1: { sessions: [row('x2', '2026-01-04T00:00:00Z')] },
          },
          [],
        ),
      );
      yield* connectFakeAgent(CLAUDE, pagedAgent({ '': { sessions: [row('y1', '2026-01-02T00:00:00Z')] } }, []));
      advertise(registry, CODEX, { agentCapabilities: { loadSession: true, sessionCapabilities: { list: {} } } });
      advertise(registry, CLAUDE, { agentCapabilities: { loadSession: true, sessionCapabilities: { list: {} } } });

      yield* runAtomFn(registry, atoms.openImportAtomFn, ids_.proj);
      assert.deepStrictEqual(ids(), [`${CLAUDE}:y1`, `${CODEX}:x1`]);

      yield* runAtomFn(registry, atoms.importLoadMoreAtomFn, undefined);
      assert.deepStrictEqual(ids(), [`${CODEX}:x2`, `${CLAUDE}:y1`, `${CODEX}:x1`]);
      assert.strictEqual(registry.get(importStateAtom).targets[CODEX].status, 'done');
    }).pipe(Effect.scoped),
  );

  it.effect('a failing target shows its own error while the other keeps paging; Retry recovers it', () =>
    Effect.gen(function* () {
      const { atoms, ids, registry } = yield* setup();
      const codexPages: Record<string, Page> = { '': 'fail' };
      yield* connectFakeAgent(CODEX, pagedAgent(codexPages, []));
      yield* connectFakeAgent(CLAUDE, pagedAgent({ '': { sessions: [row('y1', '2026-01-02T00:00:00Z')] } }, []));
      advertise(registry, CODEX, { agentCapabilities: { loadSession: true, sessionCapabilities: { list: {} } } });
      advertise(registry, CLAUDE, { agentCapabilities: { loadSession: true, sessionCapabilities: { list: {} } } });

      yield* runAtomFn(registry, atoms.openImportAtomFn, ids_.proj);
      assert.strictEqual(registry.get(importStateAtom).targets[CODEX].status, 'error');
      assert.strictEqual(registry.get(importStateAtom).targets[CLAUDE].status, 'done');
      assert.deepStrictEqual(ids(), [`${CLAUDE}:y1`]);

      codexPages[''] = { sessions: [row('x1', '2026-01-03T00:00:00Z')] };
      yield* runAtomFn(registry, atoms.importRetryTargetAtomFn, CODEX);
      assert.deepStrictEqual(ids(), [`${CODEX}:x1`, `${CLAUDE}:y1`]);
    }).pipe(Effect.scoped),
  );

  it.effect('hides rows that are already tracked, archived ones included', () =>
    Effect.gen(function* () {
      const { atoms, ids, registry } = yield* setup();
      yield* connectFakeAgent(
        CODEX,
        pagedAgent({ '': { sessions: [row('a', '2026-01-01T00:00:00Z'), row('b', '2026-01-02T00:00:00Z')] } }, []),
      );
      advertise(registry, CODEX, { agentCapabilities: { loadSession: true, sessionCapabilities: { list: {} } } });
      updateHarnessSnapshot(registry, CODEX, current => ({
        ...current,
        sessionHistory: [{ archived: true, cwd: '/proj', sessionId: 'a' }],
      }));

      yield* runAtomFn(registry, atoms.openImportAtomFn, ids_.proj);
      assert.deepStrictEqual(ids(), [`${CODEX}:b`]);
    }).pipe(Effect.scoped),
  );

  it.effect('never offers a Spawned subagent session, while linked or after its link ends', () =>
    Effect.gen(function* () {
      const { atoms, ids, registry } = yield* setup();
      yield* connectFakeAgent(
        CODEX,
        pagedAgent({ '': { sessions: [row('a', '2026-01-01T00:00:00Z'), row('kid', '2026-01-02T00:00:00Z')] } }, []),
      );
      advertise(registry, CODEX, { agentCapabilities: { loadSession: true, sessionCapabilities: { list: {} } } });
      const child = { launchTarget: CODEX, sessionId: 'kid' };
      reserveSlot(registry, { launchTarget: CLAUDE, sessionId: 'p' })?.register({
        child,
        description: 'd',
        task: 't',
      });

      yield* runAtomFn(registry, atoms.openImportAtomFn, ids_.proj);
      assert.deepStrictEqual(ids(), [`${CODEX}:a`]);

      yield* end(registry, child);
      assert.deepStrictEqual(ids(), [`${CODEX}:a`]);
    }).pipe(Effect.scoped),
  );
});

describe('Import confirm', () => {
  it.effect('loads the session, tracks it and Selects it', () =>
    Effect.gen(function* () {
      const { atoms, ids, registry } = yield* setup();
      const loads: string[] = [];
      yield* connectFakeAgent(
        CODEX,
        pagedAgent({ '': { sessions: [row('a', '2026-01-01T00:00:00Z', { title: 'Imported' })] } }, loads),
      );
      advertise(registry, CODEX, { agentCapabilities: { loadSession: true, sessionCapabilities: { list: {} } } });
      yield* runAtomFn(registry, atoms.openImportAtomFn, ids_.proj);

      yield* runAtomFn(registry, atoms.importSessionAtomFn, { launchTarget: CODEX, sessionId: 'a' });

      assert.deepStrictEqual(loads, ['a']);
      const snapshot = registry.get(backendHarnessSnapshotAtom(CODEX));
      assert.deepStrictEqual(
        snapshot.sessionHistory.map(entry => [entry.sessionId, entry.title]),
        [['a', 'Imported']],
      );
      assert.strictEqual(snapshot.sessions.a.status, 'active');
      assert.deepStrictEqual(registry.get(selectedAtom), { _tag: 'Session', sessionId: 'a' });
      assert.deepStrictEqual(ids(), []);
    }).pipe(Effect.scoped),
  );

  it.effect('records the fork source reported by the agent', () =>
    Effect.gen(function* () {
      const { atoms, registry } = yield* setup();
      yield* connectFakeAgent(
        CODEX,
        pagedAgent(
          {
            '': {
              sessions: [
                row('a', '2026-01-01T00:00:00Z', {
                  _meta: { jetbrains: { air: { forkedFrom: 'parent' } } },
                }),
              ],
            },
          },
          [],
        ),
      );
      advertise(registry, CODEX, { agentCapabilities: { loadSession: true, sessionCapabilities: { list: {} } } });
      yield* runAtomFn(registry, atoms.openImportAtomFn, ids_.proj);
      yield* runAtomFn(registry, atoms.importSessionAtomFn, { launchTarget: CODEX, sessionId: 'a' });
      const links = yield* hubStore.listSessionLinks({ launchTarget: CODEX, sessionId: 'a' });
      assert.deepStrictEqual(
        links.map(link => [link.kind, link.from.sessionId, link.to.sessionId]),
        [['fork', 'parent', 'a']],
      );
    }).pipe(Effect.scoped),
  );

  it.effect('still imports when the hub cannot record the fork link', () =>
    Effect.gen(function* () {
      const { atoms, hub, registry } = yield* setup();
      yield* connectFakeAgent(
        CODEX,
        pagedAgent(
          {
            '': {
              sessions: [
                row('a', '2026-01-01T00:00:00Z', {
                  _meta: { jetbrains: { air: { forkedFrom: 'parent' } } },
                }),
              ],
            },
          },
          [],
        ),
      );
      advertise(registry, CODEX, { agentCapabilities: { loadSession: true, sessionCapabilities: { list: {} } } });
      yield* runAtomFn(registry, atoms.openImportAtomFn, ids_.proj);
      yield* installHubStore({ ...hub.store, recordSessionLink: () => Effect.fail(new StoreNotReady({})) });
      yield* runAtomFn(registry, atoms.importSessionAtomFn, { launchTarget: CODEX, sessionId: 'a' });
      assert.deepStrictEqual(registry.get(selectedAtom), { _tag: 'Session', sessionId: 'a' });
    }).pipe(Effect.scoped),
  );

  it.effect('unsupported reopening rolls back the import and reports the reason', () =>
    Effect.gen(function* () {
      const { atoms, ids, registry } = yield* setup();
      const loads: string[] = [];
      yield* connectFakeAgent(CODEX, pagedAgent({ '': { sessions: [row('a', '2026-01-01T00:00:00Z')] } }, loads));
      advertise(registry, CODEX, { agentCapabilities: { sessionCapabilities: { list: {} } } });
      yield* runAtomFn(registry, atoms.openImportAtomFn, ids_.proj);
      const error = yield* Effect.flip(
        runAtomFn(registry, atoms.importSessionAtomFn, { launchTarget: CODEX, sessionId: 'a' }),
      );
      assert.include(error.message, 'cannot reopen');
      assert.deepStrictEqual(loads, []);
      assert.deepStrictEqual(registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory, []);
      assert.deepStrictEqual(ids(), [`${CODEX}:a`]);
    }).pipe(Effect.scoped),
  );

  it.effect('a failing session/load tracks nothing and shows an error', () =>
    Effect.gen(function* () {
      const { atoms, ids, registry } = yield* setup();
      const loads: string[] = [];
      yield* connectFakeAgent(CODEX, pagedAgent({ '': { sessions: [row('a', '2026-01-01T00:00:00Z')] } }, loads, true));
      advertise(registry, CODEX, { agentCapabilities: { loadSession: true, sessionCapabilities: { list: {} } } });
      yield* runAtomFn(registry, atoms.openImportAtomFn, ids_.proj);

      const error = yield* Effect.flip(
        runAtomFn(registry, atoms.importSessionAtomFn, { launchTarget: CODEX, sessionId: 'a' }),
      );

      assert.strictEqual(error._tag, 'ImportSessionFailed');
      assert.deepStrictEqual(loads, ['a']);
      const snapshot = registry.get(backendHarnessSnapshotAtom(CODEX));
      assert.deepStrictEqual(snapshot.sessionHistory, []);
      assert.notProperty(snapshot.sessions, 'a');
      assert.isUndefined(registry.get(selectedAtom));
      assert.deepStrictEqual(ids(), [`${CODEX}:a`]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    'importing into a Workspace project lists its first folder and stamps the confirmed row with the file',
    () =>
      Effect.gen(function* () {
        const store = new Map<string, MapFsEntry>([[resolve('/proj'), { kind: 'dir' }]]);
        const workspace = resolve('/home/operator/ws/app.code-workspace');
        store.set(workspace, {
          content: JSON.stringify({ folders: [{ path: '/proj' }, { path: '/lib/a' }] }),
          kind: 'file',
        });
        const { atoms, ids, registry } = yield* setup(Layer.mergeAll(mockHostLayer, mapFsTestServices(store)));
        const listed: unknown[] = [];
        const agent = pagedAgent({ '': { sessions: [row('a', '2026-01-01T00:00:00Z')] } }, []);
        yield* connectFakeAgent(CODEX, {
          agent: {
            ...agent.agent,
            'session/list': (request: { cwd?: string; cursor?: string }) => {
              listed.push(request.cwd);
              return agent.agent['session/list'](request);
            },
          },
        });
        advertise(registry, CODEX, { agentCapabilities: { loadSession: true, sessionCapabilities: { list: {} } } });

        yield* runAtomFn(registry, atoms.openImportAtomFn, ids_.ws);
        assert.deepStrictEqual(listed, [resolve('/proj')]);
        assert.deepStrictEqual(ids(), [`${CODEX}:a`]);

        yield* runAtomFn(registry, atoms.importSessionAtomFn, { launchTarget: CODEX, sessionId: 'a' });
        const [entry] = registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory;
        assert.deepStrictEqual(
          [entry.cwd, entry.workspaceFile, entry.additionalDirectories],
          [resolve('/proj'), workspace, [resolve('/lib/a')]],
        );
      }).pipe(Effect.scoped),
  );

  it.effect('opening Import for an unresolvable Workspace project fails and lists nothing', () =>
    Effect.gen(function* () {
      const { atoms, registry } = yield* setup();
      const error = yield* Effect.flip(runAtomFn(registry, atoms.openImportAtomFn, ids_.ws));
      assert.strictEqual(error._tag, 'ProjectUnresolved');
      assert.isUndefined(registry.get(importStateAtom).cwd);
    }).pipe(Effect.scoped),
  );
});
