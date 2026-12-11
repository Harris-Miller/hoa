import { join } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import { writeCommandCatalogCache } from '@lib/hoa-home';
import { mapFsTestServices } from '@lib/hoa-home/testing';
import type { MapFsEntry } from '@lib/hoa-home/testing';
import { Deferred, Effect, Layer } from 'effect';
import { ChildProcessSpawner } from 'effect/process';
import { vi } from 'vitest';

import { makeRecordingAnalytics } from '../analytics/recordingAnalytics.testing.ts';
import { createHostRuntime } from '../createHostRuntime.ts';
import { initialSessionSnapshot, normalizeConfigOptions } from '../host/acpSessionBootstrap.ts';
import { toLaunchTarget } from '../host/agentLaunchTarget.ts';
import { configValuesFromOptions } from '../host/configProbe.ts';
import { fakeGit } from '../host/fakeGit.testing.ts';
import type { FakeGitAnswer } from '../host/fakeGit.testing.ts';
import {
  beginConfigChange,
  beginPromptTurn,
  endConfigChange,
  endPromptTurn,
  markSessionInactive,
} from '../host/harnessStateTransitions.ts';
import { backendHarnessSnapshotAtom, commandCatalogAtom } from './backendState.atoms.ts';
import { advertise, CLAUDE, CODEX, freshRegistry, installFakeAgent } from './fakeAgent.testing.ts';
import { hydrateCommandCatalog, hydrateHarnessCaches, settleHarnessSync } from './harnessHydration.ts';
import { updateHarnessSnapshot } from './harnessSnapshot.ts';
import { seedHub } from './hubProjects.testing.ts';
import {
  addProject,
  pinSession,
  readTrackedSessions,
  trackedSessionRows,
  upsertTrackedSessions,
} from './legacyStores.testing.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { pinnedSessionsAtom, pinsLoadedAtom } from './pinnedSessions.atoms.ts';
import {
  projectsAtom,
  projectsLoadedAtom,
  windowProjectIdAtom,
  worktreeFoldsAtom,
  worktreeFoldsLookupAtom,
} from './projectsState.atoms.ts';
import { runAtomFn } from './runAtomFn.testing.ts';
import { createSessionLifecycleAtoms } from './sessionLifecycle.atoms.ts';
import { sessionListScopeAtom } from './sessionListScope.atoms.ts';
import { settleTrackedSessionWrites } from './trackedSessions/index.ts';

const codex = toLaunchTarget(CODEX);

const setup = Effect.fnUntraced(function* () {
  const store = new Map<string, MapFsEntry>([['/a', { kind: 'dir' }]]);
  const layer = Layer.mergeAll(mockHostLayer, mapFsTestServices(store));
  const registry = yield* freshRegistry;
  const { hub } = yield* seedHub(registry);
  const history = (launchTarget: typeof CODEX | typeof CLAUDE) =>
    registry.get(backendHarnessSnapshotAtom(launchTarget)).sessionHistory.map(row => row.sessionId);
  const seedIndex = (target: typeof codex, cwds: Record<string, string[]>) =>
    upsertTrackedSessions(
      target,
      Object.entries(cwds).flatMap(([cwd, ids]) => ids.map(sessionId => ({ cwd, sessionId }))),
    ).pipe(Effect.provide(layer));
  const indexed = (target: typeof codex) =>
    readTrackedSessions(target).pipe(Effect.map(document => trackedSessionRows(document).map(row => row.sessionId)));
  const hydrate = hydrateHarnessCaches(registry).pipe(
    Effect.provide(layer),
    Effect.tap(() => Effect.promise(settleHarnessSync)),
  );
  const settle = Effect.promise(settleHarnessSync);
  const setHistory = (rows: readonly { cwd: string; sessionId: string }[]) => {
    updateHarnessSnapshot(registry, CODEX, current => ({ ...current, sessionHistory: rows }));
  };
  return { history, hub, hydrate, indexed, layer, registry, seedIndex, settle, setHistory, store };
});

describe('hydrateHarnessCaches', () => {
  it.effect('hydrates last-prompt configuration from the tracked record', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* addProject('/a').pipe(Effect.provide(s.layer));
      yield* upsertTrackedSessions(codex, [
        { cwd: '/a', sessionId: 's1', configValues: { model: 'a', fast: true } },
      ]).pipe(Effect.provide(s.layer));
      const unsubscribe = yield* s.hydrate;
      assert.deepStrictEqual(s.registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory[0].configValues, {
        model: 'a',
        fast: true,
      });
      unsubscribe();
    }).pipe(Effect.scoped),
  );

  for (const fixture of [
    { target: CODEX, ids: ['model', 'reasoning_effort', 'fast-mode'] },
    { target: CLAUDE, ids: ['model', 'effort', 'fast', 'ultracode'] },
  ] as const) {
    it.effect(`${fixture.target}: Send survives unsent changes, Close and restart`, () =>
      Effect.gen(function* () {
        const s = yield* setup();
        const analytics = makeRecordingAnalytics();
        const layer = Layer.merge(s.layer, analytics.layer);
        const target = toLaunchTarget(fixture.target);
        const calls: string[] = [];
        const wireOptions = fixture.ids.map(id => ({
          id,
          name: id,
          type: 'select' as const,
          currentValue: 'b',
          options: [
            { name: 'A', value: 'a' },
            { name: 'B', value: 'b' },
          ],
        }));
        const saved = Object.fromEntries(fixture.ids.map(id => [id, 'a']));
        yield* addProject('/a').pipe(Effect.provide(layer));
        yield* upsertTrackedSessions(target, [{ cwd: '/a', sessionId: 's1' }]).pipe(Effect.provide(layer));
        const unsubscribe = yield* hydrateHarnessCaches(s.registry).pipe(Effect.provide(layer));
        yield* s.settle;
        yield* installFakeAgent(
          calls,
          { loadConfig: { configOptions: wireOptions }, setConfig: () => Effect.succeed({}) },
          fixture.target,
        );
        advertise(s.registry, fixture.target, { agentCapabilities: { loadSession: true } });
        updateHarnessSnapshot(s.registry, fixture.target, snapshot => ({
          ...snapshot,
          sessions: {
            s1: {
              ...initialSessionSnapshot('s1', 'active'),
              cwd: '/a',
              configuration: normalizeConfigOptions({
                configOptions: wireOptions.map(option => ({ ...option, currentValue: 'a' })),
              }),
            },
          },
        }));
        const begun = beginPromptTurn(s.registry.get(backendHarnessSnapshotAtom(fixture.target)), 's1', {
          startedAt: 1,
          text: 'send',
        });
        assert.strictEqual(begun._tag, 'Begun');
        if (begun._tag !== 'Begun') return;
        updateHarnessSnapshot(s.registry, fixture.target, () => begun.snapshot);
        const refused = beginPromptTurn(begun.snapshot, 's1', { startedAt: 2, text: 'second' });
        assert.strictEqual(refused._tag, 'Refused');
        yield* s.settle;
        updateHarnessSnapshot(s.registry, fixture.target, current => endPromptTurn(current, 's1', begun.turnId, 2));
        yield* s.settle;
        const readValues = readTrackedSessions(target).pipe(
          Effect.provide(layer),
          Effect.map(doc => trackedSessionRows(doc)[0].configValues),
        );
        assert.deepStrictEqual(yield* readValues, saved);
        for (const id of fixture.ids) {
          const change = { configId: id, type: 'select' as const, value: 'b' };
          const result = beginConfigChange(s.registry.get(backendHarnessSnapshotAtom(fixture.target)), 's1', change);
          assert.strictEqual(result._tag, 'Begun');
          if (result._tag !== 'Begun') return;
          updateHarnessSnapshot(s.registry, fixture.target, () => endConfigChange(result.snapshot, 's1'));
        }
        yield* s.settle;
        assert.deepStrictEqual(yield* readValues, saved);
        const atoms = createSessionLifecycleAtoms(createHostRuntime(layer));
        updateHarnessSnapshot(s.registry, fixture.target, snapshot => markSessionInactive(snapshot, 's1'));
        yield* runAtomFn(s.registry, atoms.activateSessionAtomFn, { launchTarget: fixture.target, sessionId: 's1' });
        assert.deepStrictEqual(
          configValuesFromOptions(
            s.registry.get(backendHarnessSnapshotAtom(fixture.target)).sessions.s1.configuration ?? [],
          ),
          saved,
        );
        yield* s.settle;
        assert.deepStrictEqual(yield* readValues, saved);
        // Make another unsent change, then restart with a fresh registry and hydrate the same store.
        const change = { configId: 'model', type: 'select' as const, value: 'b' };
        const changed = beginConfigChange(s.registry.get(backendHarnessSnapshotAtom(fixture.target)), 's1', change);
        assert.strictEqual(changed._tag, 'Begun');
        if (changed._tag !== 'Begun') return;
        updateHarnessSnapshot(s.registry, fixture.target, () => endConfigChange(changed.snapshot, 's1'));
        yield* s.settle;
        unsubscribe();
        const restarted = yield* freshRegistry;
        const unsubscribeRestarted = yield* hydrateHarnessCaches(restarted).pipe(Effect.provide(layer));
        yield* s.settle;
        advertise(restarted, fixture.target, { agentCapabilities: { loadSession: true } });
        updateHarnessSnapshot(restarted, fixture.target, snapshot => ({
          ...snapshot,
          sessions: { s1: { ...initialSessionSnapshot('s1', 'inactive'), cwd: '/a' } },
        }));
        yield* runAtomFn(restarted, atoms.activateSessionAtomFn, { launchTarget: fixture.target, sessionId: 's1' });
        assert.deepStrictEqual(
          configValuesFromOptions(
            restarted.get(backendHarnessSnapshotAtom(fixture.target)).sessions.s1.configuration ?? [],
          ),
          saved,
        );
        yield* s.settle;
        assert.deepStrictEqual(yield* readValues, saved);
        const secondChange = beginConfigChange(restarted.get(backendHarnessSnapshotAtom(fixture.target)), 's1', change);
        assert.strictEqual(secondChange._tag, 'Begun');
        if (secondChange._tag !== 'Begun') return;
        updateHarnessSnapshot(restarted, fixture.target, () => endConfigChange(secondChange.snapshot, 's1'));
        yield* s.settle;
        assert.deepStrictEqual(yield* readValues, saved);
        const secondSend = beginPromptTurn(restarted.get(backendHarnessSnapshotAtom(fixture.target)), 's1', {
          startedAt: 3,
          text: 'send again',
        });
        assert.strictEqual(secondSend._tag, 'Begun');
        if (secondSend._tag !== 'Begun') return;
        updateHarnessSnapshot(restarted, fixture.target, () => secondSend.snapshot);
        yield* s.settle;
        assert.deepStrictEqual(yield* readValues, { ...saved, model: 'b' });
        unsubscribeRestarted();
      }).pipe(Effect.scoped),
    );
  }

  it.effect('fallback on activation changes memory but not the tracked record', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const layer = Layer.merge(s.layer, makeRecordingAnalytics().layer);
      yield* addProject('/a').pipe(Effect.provide(layer));
      yield* upsertTrackedSessions(codex, [{ cwd: '/a', sessionId: 's1', configValues: { model: 'missing' } }]).pipe(
        Effect.provide(layer),
      );
      const unsubscribe = yield* hydrateHarnessCaches(s.registry).pipe(Effect.provide(layer));
      yield* s.settle;
      yield* installFakeAgent([], {}, CODEX);
      advertise(s.registry, CODEX, { agentCapabilities: { loadSession: true } });
      updateHarnessSnapshot(s.registry, CODEX, snapshot => ({
        ...snapshot,
        sessions: { s1: { ...initialSessionSnapshot('s1', 'inactive'), cwd: '/a' } },
      }));
      const atoms = createSessionLifecycleAtoms(createHostRuntime(layer));
      yield* runAtomFn(s.registry, atoms.activateSessionAtomFn, { launchTarget: CODEX, sessionId: 's1' });
      assert.strictEqual(
        configValuesFromOptions(s.registry.get(backendHarnessSnapshotAtom(CODEX)).sessions.s1.configuration ?? [])
          .model,
        'gpt',
      );
      yield* s.settle;
      const stored = yield* readTrackedSessions(codex).pipe(Effect.provide(layer));
      assert.deepStrictEqual(trackedSessionRows(stored)[0].configValues, { model: 'missing' });
      unsubscribe();
    }).pipe(Effect.scoped),
  );

  it.effect('reads Projects first, then hydrates only the Tracked sessions of listed Projects', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* addProject('/a').pipe(Effect.provide(s.layer));
      yield* s.seedIndex(codex, { '/a': ['a1'], '/b': ['b1'] });
      const unsubscribe = yield* s.hydrate;
      assert.deepStrictEqual(
        s.registry.get(projectsAtom).map(project => project.cwd),
        ['/a'],
      );
      assert.strictEqual(s.registry.get(projectsLoadedAtom), true);
      assert.deepStrictEqual(s.history(CODEX), ['a1']);
      assert.isUndefined(s.registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory[0].unavailable);
      unsubscribe();
    }).pipe(Effect.scoped),
  );

  it.effect(
    'desktop: existing Projects of linked worktrees of one repo fold into the primary; nothing is rewritten',
    () =>
      Effect.gen(function* () {
        const git = fakeGit({
          '/repo/main': { commonDir: '/repo/main/.git', topLevel: '/repo/main' },
          '/repo/wt': { commonDir: '/repo/main/.git', topLevel: '/repo/wt' },
        });
        const s = yield* setup();
        const layer = Layer.merge(s.layer, git);
        s.store.set('/repo/main', { kind: 'dir' });
        s.store.set('/repo/wt', { kind: 'dir' });
        yield* addProject('/repo/main').pipe(Effect.provide(layer));
        yield* addProject('/repo/wt').pipe(Effect.provide(layer));
        yield* s.seedIndex(codex, { '/repo/main': ['m1'], '/repo/wt': ['w1'] });
        const unsubscribe = yield* hydrateHarnessCaches(s.registry).pipe(
          Effect.provide(layer),
          Effect.tap(() => Effect.promise(settleHarnessSync)),
        );
        const projects = s.registry.get(projectsAtom);
        assert.lengthOf(projects, 2);
        const main = projects.find(project => project.cwd === '/repo/main');
        const wt = projects.find(project => project.cwd === '/repo/wt');
        assert.deepStrictEqual([...s.registry.get(worktreeFoldsAtom)], [[wt?.id, main?.id]]);
        // Stored membership and cwd are untouched: only the display folds.
        assert.deepStrictEqual(
          s.registry
            .get(backendHarnessSnapshotAtom(CODEX))
            .sessionHistory.map(row => [row.sessionId, row.cwd, row.projectId]),
          [
            ['m1', '/repo/main', main?.id],
            ['w1', '/repo/wt', wt?.id],
          ],
        );
        unsubscribe();
      }).pipe(Effect.scoped),
  );

  it.effect('desktop: a slow fold lookup never blocks the serialized sync, and the newer lookup wins', () =>
    Effect.gen(function* () {
      const answers: Record<string, FakeGitAnswer> = {
        '/repo/main': { commonDir: '/repo/main/.git', topLevel: '/repo/main' },
        '/repo/wt': { commonDir: '/repo/main/.git', topLevel: '/repo/wt' },
      };
      // While `hold`, git calls answer from `answers` as they start, then hang until released.
      const release = yield* Deferred.make<undefined>();
      let spawns = 0;
      let hold = true;
      const slowGit = Layer.effect(
        ChildProcessSpawner.ChildProcessSpawner,
        Effect.gen(function* () {
          const inner = yield* ChildProcessSpawner.ChildProcessSpawner;
          return ChildProcessSpawner.make(command => {
            spawns += 1;
            const answered = inner.spawn(command);
            return hold ? answered.pipe(Effect.tap(() => Deferred.await(release))) : answered;
          });
        }),
      ).pipe(Layer.provide(fakeGit(answers)));
      const s = yield* setup();
      const layer = Layer.merge(s.layer, slowGit);
      s.store.set('/repo/main', { kind: 'dir' });
      s.store.set('/repo/wt', { kind: 'dir' });
      yield* addProject('/repo/main').pipe(Effect.provide(layer));
      yield* addProject('/repo/wt').pipe(Effect.provide(layer));
      const unsubscribe = yield* hydrateHarnessCaches(s.registry).pipe(Effect.provide(layer));
      const until = (done: () => boolean) =>
        Effect.promise(() =>
          vi.waitFor(() => {
            assert.isTrue(done());
          }),
        );
      yield* until(() => spawns > 0);
      yield* Effect.promise(
        () =>
          new Promise(resolve => {
            setTimeout(resolve, 30);
          }),
      );
      const firstLookupSpawns = spawns;
      const firstLookup = s.registry.get(worktreeFoldsLookupAtom);
      // The first lookup is hung in git, yet a later Projects change still syncs (the chain is not held by it) ...
      hold = false;
      answers['/repo/wt'] = 'not-a-repo';
      yield* addProject('/repo/third').pipe(Effect.provide(layer));
      yield* until(() => s.registry.get(projectsAtom).length === 3);
      assert.lengthOf(s.registry.get(projectsAtom), 3);
      // ... and its newer lookup (git now says the worktree is no worktree) lands while the first is still pending.
      yield* until(() => s.registry.get(worktreeFoldsLookupAtom) !== firstLookup);
      assert.notStrictEqual(s.registry.get(worktreeFoldsLookupAtom), firstLookup);
      yield* Effect.promise(() => s.registry.get(worktreeFoldsLookupAtom));
      assert.isAbove(spawns, firstLookupSpawns);
      assert.deepStrictEqual([...s.registry.get(worktreeFoldsAtom)], []);
      // The older lookup finishing last, with its stale answer, is dropped.
      yield* Deferred.succeed(release, undefined);
      yield* Effect.promise(settleHarnessSync);
      assert.deepStrictEqual([...s.registry.get(worktreeFoldsAtom)], []);
      unsubscribe();
    }).pipe(Effect.scoped),
  );

  it.effect('an archived row with a Last prompt time is stored as AIR meta and hydrates back as typed fields', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* addProject('/a').pipe(Effect.provide(s.layer));
      yield* upsertTrackedSessions(codex, [
        {
          _meta: { jetbrains: { air: { archived: true, lastPromptAt: '2026-01-01T00:00:00.000Z', model: 'm' } } },
          cwd: '/a',
          sessionId: 'a1',
        },
      ]).pipe(Effect.provide(s.layer));
      const unsubscribe = yield* s.hydrate;
      const [row] = s.registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory;
      assert.deepStrictEqual<unknown>(
        [row.archived, row.lastPromptTime, row._meta],
        [true, '2026-01-01T00:00:00.000Z', { jetbrains: { air: { model: 'm' } } }],
      );
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessionHistory: current.sessionHistory.map(entry => ({ ...entry, title: 'Renamed' })),
      }));
      yield* s.settle;
      const stored = yield* readTrackedSessions(codex).pipe(Effect.provide(s.layer));
      assert.deepStrictEqual<unknown>(trackedSessionRows(stored)[0], {
        _meta: { jetbrains: { air: { archived: true, lastPromptAt: '2026-01-01T00:00:00.000Z', model: 'm' } } },
        cwd: '/a',
        sessionId: 'a1',
        title: 'Renamed',
      });
      unsubscribe();
    }).pipe(Effect.scoped),
  );

  it.effect('unsubscribe stops persistence', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* addProject('/a').pipe(Effect.provide(s.layer));
      const unsubscribe = yield* s.hydrate;
      s.setHistory([{ cwd: '/a', sessionId: 'a1' }]);
      yield* s.settle;
      assert.deepStrictEqual(yield* s.indexed(codex), ['a1']);
      unsubscribe();
      s.setHistory([{ cwd: '/a', sessionId: 'a2' }]);
      yield* s.settle;
      assert.deepStrictEqual(yield* s.indexed(codex), ['a1']);
    }).pipe(Effect.scoped),
  );

  it.effect('with no hub nothing is loaded and nothing is written; connecting syncs everything', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      const layer = Layer.mergeAll(mockHostLayer, mapFsTestServices(new Map()));
      const unsubscribe = yield* hydrateHarnessCaches(registry).pipe(Effect.provide(layer));
      yield* Effect.promise(settleHarnessSync);
      assert.strictEqual(registry.get(projectsLoadedAtom), false);
      assert.strictEqual(registry.get(pinsLoadedAtom(CODEX)), false);
      updateHarnessSnapshot(registry, CODEX, current => ({
        ...current,
        sessionHistory: [{ cwd: '/a', sessionId: 'x' }],
      }));
      yield* Effect.promise(settleTrackedSessionWrites);

      yield* seedHub(registry, ['/a']);
      yield* Effect.promise(settleHarnessSync);
      assert.strictEqual(registry.get(projectsLoadedAtom), true);
      assert.deepStrictEqual(
        registry.get(projectsAtom).map(project => project.cwd),
        ['/a'],
      );
      assert.strictEqual(registry.get(pinsLoadedAtom(CODEX)), true);
      unsubscribe();
    }).pipe(Effect.scoped),
  );

  it.effect('pins come from the hub rows, in pin order', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* addProject('/a');
      yield* s.seedIndex(codex, { '/a': ['a1', 'a2'] });
      yield* pinSession(codex, { cwd: '/a', sessionId: 'a2' });
      yield* pinSession(codex, { cwd: '/a', sessionId: 'a1' });
      const unsubscribe = yield* s.hydrate;
      assert.strictEqual(s.registry.get(pinsLoadedAtom(CODEX)), true);
      assert.deepStrictEqual(
        s.registry.get(pinnedSessionsAtom(CODEX)).map(pin => pin.sessionId),
        ['a2', 'a1'],
      );
      assert.deepStrictEqual(s.registry.get(pinnedSessionsAtom(CLAUDE)), []);
      unsubscribe();
    }).pipe(Effect.scoped),
  );

  it.effect("Cwd scope hydrates only the window Project's sessions", () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const window = yield* addProject('/ws');
      yield* addProject('/a');
      s.registry.set(sessionListScopeAtom, { _tag: 'Cwd', cwd: '/ws' });
      yield* s.seedIndex(codex, { '/ws': ['w1'], '/a': ['a1'] });
      const unsubscribe = yield* s.hydrate;
      assert.strictEqual(s.registry.get(windowProjectIdAtom), window.id);
      assert.deepStrictEqual(s.history(CODEX), ['w1']);
      unsubscribe();
    }).pipe(Effect.scoped),
  );

  it.effect('Skip scope lists nothing', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* addProject('/a');
      yield* s.seedIndex(codex, { '/a': ['a1'] });
      s.registry.set(sessionListScopeAtom, { _tag: 'Skip' });
      const unsubscribe = yield* s.hydrate;
      assert.deepStrictEqual(s.history(CODEX), []);
      unsubscribe();
    }).pipe(Effect.scoped),
  );

  it.effect('a reconnect resyncs: rows another window tracked while this one was disconnected appear', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* addProject('/a');
      yield* s.seedIndex(codex, { '/a': ['a1'] });
      const unsubscribe = yield* s.hydrate;
      assert.deepStrictEqual(s.history(CODEX), ['a1']);

      // Another window tracks a2 and the notification is lost: nothing arrives until the connection comes back.
      yield* s.seedIndex(codex, { '/a': ['a2'] });
      assert.deepStrictEqual(s.history(CODEX), ['a1']);
      yield* s.hub.reconnect;
      yield* Effect.promise(settleHarnessSync);
      assert.sameMembers(s.history(CODEX), ['a1', 'a2']);
      unsubscribe();
    }).pipe(Effect.scoped),
  );

  it.effect('a reconnect applies changes to an existing tracked session', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const cwd = join('home', 'project');
      yield* addProject(cwd);
      yield* upsertTrackedSessions(codex, [{ cwd, sessionId: 'a1', title: 'Original' }]);
      const unsubscribe = yield* s.hydrate;
      yield* upsertTrackedSessions(codex, [{ cwd, sessionId: 'a1', title: 'Remote' }]);
      yield* s.hub.reconnect;
      yield* s.settle;
      assert.strictEqual(s.registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory[0].title, 'Remote');
      unsubscribe();
    }).pipe(Effect.scoped),
  );
});

describe('hydrateCommandCatalog', () => {
  it.effect('merges the cached catalog into one a session already grew, keeping both', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      const layer = mapFsTestServices(new Map<string, MapFsEntry>());
      yield* writeCommandCatalogCache(toLaunchTarget('codex-acp'), {
        commands: [{ isSkill: false, name: 'old' }],
      }).pipe(Effect.provide(layer));
      registry.set(commandCatalogAtom('codex-acp'), { commands: [{ isSkill: true, name: 'new' }] });
      yield* hydrateCommandCatalog(registry, 'codex-acp').pipe(Effect.provide(layer));
      assert.deepStrictEqual(
        registry
          .get(commandCatalogAtom('codex-acp'))
          .commands.map(command => command.name)
          .toSorted(),
        ['new', 'old'],
      );
    }),
  );
});
