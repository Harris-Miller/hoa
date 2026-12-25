import { join, sep } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import { initialSessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import { effortOption, modelSelectOption } from '@lib/orchestration/harness/configOptionIndex.testing';
import { mergeConfigOptionIndex } from '@lib/orchestration/harness/configOptionIndexHydrate';
import type { ConfigIndexEvent } from '@lib/orchestration/harness/configOptionIndexHydrate';
import type { ConfigOptionIndex } from '@lib/orchestration/harness/configProbe';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { reconcileConnectionLost } from '@lib/orchestration/harness/harnessStateTransitions';
import { createSession, setConfigOption } from '@lib/orchestration/harness/sessionRpc';
import { Deferred, Effect, Exit, Fiber, Scope } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';

/** Rescan models: a changed catalog restarts the live Provider (so it can use the new models and stops re-publishing the stale list). */
import { hubMcpSessions } from '../host/hubSessions.ts';
import { backendHarnessSnapshotAtom, configOptionIndexAtom } from './backendState.atoms.ts';
import { advertise, CLAUDE, CODEX, freshRegistry, installFakeAgent, installFakeHub } from './fakeAgent.testing.ts';
import { BackendRestartFailed } from './harness.atoms.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { rescanModels, RescanRestartFailed } from './sessionReactivation.ts';
import { reserveSlot } from './spawnedSubagent/links.ts';

/** Lets forked fibers run to their next suspension (the TestClock never advances on its own). */
const settle = Effect.forEach(Array.from({ length: 50 }), () => Effect.yieldNow, { discard: true });

const STALE = ['gpt', 'o1'];
const FRESH = ['gpt', 'o1', 'o3'];

const indexOf = (modelIds: readonly string[]): ConfigOptionIndex => {
  const index = mergeConfigOptionIndex(undefined, {
    _tag: 'SessionNew',
    response: { configOptions: [modelSelectOption(modelIds[0], modelIds), effortOption('high')], sessionId: 'p' },
  });
  assert.isDefined(index);
  return index;
};
const modelsOf = (registry: AtomRegistry.AtomRegistry, launchTarget: AgentLaunchTarget) => {
  const index = registry.get(configOptionIndexAtom(launchTarget));
  const option = index?.byModel[index.defaultModelId]?.find(entry => entry.id === 'model');
  return option?.type === 'select' ? option.choices.map(choice => choice.id) : [];
};
const advertising = (modelIds: readonly string[]) => ({
  configOptions: [
    {
      ...modelSelectOption(modelIds[0], modelIds),
      type: 'select' as const,
    },
  ],
});

/** An active session with one message: only a session with history can be reopened (`session/load` needs a rollout). */
const withHistory = (sessionId: string) => {
  const snapshot = initialSessionSnapshot(sessionId, 'active');
  return {
    ...snapshot,
    transcript: { ...snapshot.transcript, items: [{ id: 'm', kind: 'user_message' as const, text: 'hi' }] },
  };
};

const setup = Effect.fnUntraced(function* (
  options: {
    readonly sessions?: 'none' | 'idle' | 'turn';
    /** The live (old) Provider answers `session/set_config_option` only once this opens (a Lazy hydrate RPC in flight). */
    readonly staleGate?: Deferred.Deferred<boolean>;
    /** The restart fails with this reason (the old process is gone either way). */
    readonly restartFails?: string;
    /** Holds the restart until this opens. */
    readonly restartGate?: Deferred.Deferred<boolean>;
  } = {},
) {
  const calls: string[] = [];
  const scope = yield* Scope.Scope;
  const registry = yield* freshRegistry;
  yield* installFakeHub([]);
  const reports = {
    mcp: hubMcpSessions,
    onConfigIndexEvent: (event: ConfigIndexEvent) => {
      registry.set(
        configOptionIndexAtom(CLAUDE),
        mergeConfigOptionIndex(registry.get(configOptionIndexAtom(CLAUDE)), event) ??
          registry.get(configOptionIndexAtom(CLAUDE)),
      );
    },
    onConnectionLost: () => undefined,
  };
  // The live (pre-update) Provider advertises the stale catalog.
  const oldScope = yield* Scope.make();
  const { staleGate } = options;
  yield* installFakeAgent(
    calls,
    {
      newConfig: advertising(STALE),
      reports,
      ...(staleGate === undefined
        ? {}
        : { setConfig: () => Deferred.await(staleGate).pipe(Effect.as(advertising(STALE))) }),
    },
    CLAUDE,
  ).pipe(Scope.provide(oldScope));
  advertise(registry, CLAUDE, { agentCapabilities: { loadSession: true } });
  registry.set(configOptionIndexAtom(CLAUDE), indexOf(STALE));
  if (options.sessions !== 'none') {
    updateHarnessSnapshot(registry, CLAUDE, current => ({
      ...current,
      sessions: {
        c1: {
          ...withHistory('c1'),
          cwd: join(sep, 'w'),
          ...(options.sessions === 'turn' ? { pendingClientRequest: 'prompt' as const } : {}),
        },
      },
    }));
  }
  // Stand-in for `restartBackendAwaitingUsable`: the old process goes, a new one (on the updated runtime) comes up.
  const restartBackend = (launchTarget: AgentLaunchTarget, reg: AtomRegistry.AtomRegistry) =>
    Effect.gen(function* () {
      calls.push(`restart:${launchTarget}`);
      if (options.restartGate !== undefined) {
        yield* Deferred.await(options.restartGate);
      }
      yield* Scope.close(oldScope, Exit.void);
      updateHarnessSnapshot(reg, launchTarget, reconcileConnectionLost);
      if (options.restartFails !== undefined) {
        return yield* new BackendRestartFailed({ launchTarget: CLAUDE, reason: options.restartFails });
      }
      yield* installFakeAgent(
        calls,
        { newConfig: advertising(FRESH), reports, setConfig: () => Effect.succeed(advertising(FRESH)) },
        launchTarget,
      ).pipe(Scope.provide(scope));
      advertise(reg, launchTarget, { agentCapabilities: { loadSession: true } });
    });
  return { calls, registry, restartBackend };
});

describe('rescanModels', () => {
  it.effect(
    'a changed catalog restarts the Provider, reactivates its sessions, and later new sessions keep the fresh models',
    () =>
      Effect.gen(function* () {
        const { calls, registry, restartBackend } = yield* setup();
        const outcome = yield* rescanModels(registry, restartBackend, CLAUDE, Effect.succeed(indexOf(FRESH)));

        assert.strictEqual(outcome, 'Rescanned');
        assert.deepStrictEqual(modelsOf(registry, CLAUDE), FRESH);
        assert.include(calls, 'restart:claude-agent-acp');
        assert.include(calls, 'load:c1');
        assert.strictEqual(registry.get(backendHarnessSnapshotAtom(CLAUDE)).sessions.c1?.status, 'active');

        // The live Provider now is the updated one: a new session and a model pick keep the fresh catalog.
        yield* createSession(CLAUDE, join(sep, 'w'));
        assert.deepStrictEqual(modelsOf(registry, CLAUDE), FRESH);
        yield* setConfigOption(CLAUDE, 'c1', 'model', { type: 'select', value: 'o3' });
        assert.deepStrictEqual(modelsOf(registry, CLAUDE), FRESH);
      }).pipe(Effect.provide(mockHostLayer), Effect.scoped),
  );

  it.effect('restarts even with no active session (the live process is stale for the next new session)', () =>
    Effect.gen(function* () {
      const { calls, registry, restartBackend } = yield* setup({ sessions: 'none' });
      yield* rescanModels(registry, restartBackend, CLAUDE, Effect.succeed(indexOf(FRESH)));
      assert.include(calls, 'restart:claude-agent-acp');
      yield* createSession(CLAUDE, join(sep, 'w'));
      assert.deepStrictEqual(modelsOf(registry, CLAUDE), FRESH);
    }).pipe(Effect.provide(mockHostLayer), Effect.scoped),
  );

  it.effect('an unchanged catalog does not restart anything', () =>
    Effect.gen(function* () {
      const { calls, registry, restartBackend } = yield* setup();
      const outcome = yield* rescanModels(registry, restartBackend, CLAUDE, Effect.succeed(indexOf(STALE)));
      assert.strictEqual(outcome, 'Rescanned');
      assert.notInclude(calls, 'restart:claude-agent-acp');
      assert.strictEqual(registry.get(backendHarnessSnapshotAtom(CLAUDE)).sessions.c1?.status, 'active');
    }).pipe(Effect.provide(mockHostLayer), Effect.scoped),
  );

  it.effect('a failed probe keeps the previous models and does not restart', () =>
    Effect.gen(function* () {
      const { calls, registry, restartBackend } = yield* setup();
      const exit = yield* Effect.exit(rescanModels(registry, restartBackend, CLAUDE, Effect.fail('probe-failed')));
      assert.isTrue(exit._tag === 'Failure');
      assert.deepStrictEqual(modelsOf(registry, CLAUDE), STALE);
      assert.notInclude(calls, 'restart:claude-agent-acp');
      assert.strictEqual(registry.get(backendHarnessSnapshotAtom(CLAUDE)).sessions.c1?.status, 'active');
    }).pipe(Effect.provide(mockHostLayer), Effect.scoped),
  );

  it.effect('refuses, touching nothing, when an active session has no messages to reopen', () =>
    Effect.gen(function* () {
      const { calls, registry, restartBackend } = yield* setup({ sessions: 'none' });
      updateHarnessSnapshot(registry, CLAUDE, current => ({
        ...current,
        sessions: { e1: { ...initialSessionSnapshot('e1', 'active'), cwd: join(sep, 'w') } },
      }));
      const error = yield* Effect.flip(rescanModels(registry, restartBackend, CLAUDE, Effect.succeed(indexOf(FRESH))));
      assert.instanceOf(error, RescanRestartFailed);
      assert.notInclude(calls, 'restart:claude-agent-acp');
      assert.deepStrictEqual(modelsOf(registry, CLAUDE), STALE);
      assert.strictEqual(registry.get(backendHarnessSnapshotAtom(CLAUDE)).sessions.e1?.status, 'active');
    }).pipe(Effect.provide(mockHostLayer), Effect.scoped),
  );

  it.effect('turns running before or starting during the scan are cancelled by the (consented) restart', () =>
    Effect.gen(function* () {
      const { calls, registry, restartBackend } = yield* setup({ sessions: 'turn' });
      const probe = Effect.sync(() => {
        // Another session starts a turn while the (long) probe runs.
        updateHarnessSnapshot(registry, CLAUDE, current => ({
          ...current,
          sessions: {
            ...current.sessions,
            c2: { ...withHistory('c2'), cwd: join(sep, 'w'), pendingClientRequest: 'prompt' as const },
          },
        }));
        return indexOf(FRESH);
      });

      assert.strictEqual(yield* rescanModels(registry, restartBackend, CLAUDE, probe), 'Rescanned');
      assert.deepStrictEqual(modelsOf(registry, CLAUDE), FRESH);
      assert.include(calls, 'cancel:c1');
      assert.include(calls, 'cancel:c2');
      assert.include(calls, 'restart:claude-agent-acp');
      assert.strictEqual(registry.get(backendHarnessSnapshotAtom(CLAUDE)).sessions.c1?.status, 'active');
      assert.strictEqual(registry.get(backendHarnessSnapshotAtom(CLAUDE)).sessions.c2?.status, 'active');
    }).pipe(Effect.provide(mockHostLayer), Effect.scoped),
  );

  it.effect('an unchanged catalog never cancels a turn started during the scan', () =>
    Effect.gen(function* () {
      const { calls, registry, restartBackend } = yield* setup({ sessions: 'turn' });
      assert.strictEqual(
        yield* rescanModels(registry, restartBackend, CLAUDE, Effect.succeed(indexOf(STALE))),
        'Rescanned',
      );
      assert.notInclude(calls, 'cancel:c1');
      assert.notInclude(calls, 'restart:claude-agent-acp');
      assert.strictEqual(registry.get(backendHarnessSnapshotAtom(CLAUDE)).sessions.c1?.pendingClientRequest, 'prompt');
    }).pipe(Effect.provide(mockHostLayer), Effect.scoped),
  );

  it.effect("leaves another Provider's sessions alone", () =>
    Effect.gen(function* () {
      const { calls, registry, restartBackend } = yield* setup();
      yield* installFakeAgent(calls, {}, CODEX);
      advertise(registry, CODEX, { agentCapabilities: { loadSession: true } });
      updateHarnessSnapshot(registry, CODEX, current => ({
        ...current,
        sessions: { x1: { ...initialSessionSnapshot('x1', 'active'), cwd: join(sep, 'w') } },
      }));
      yield* rescanModels(registry, restartBackend, CLAUDE, Effect.succeed(indexOf(FRESH)));
      assert.notInclude(calls, 'restart:codex-acp');
      assert.notInclude(calls, 'load:x1');
    }).pipe(Effect.provide(mockHostLayer), Effect.scoped),
  );

  it.effect('a Spawned child created during the scan, on another Provider, is ended by the restart', () =>
    Effect.gen(function* () {
      const { calls, registry, restartBackend } = yield* setup();
      yield* installFakeAgent(calls, {}, CODEX);
      advertise(registry, CODEX, { agentCapabilities: { loadSession: true } });
      const probe = Effect.sync(() => {
        updateHarnessSnapshot(registry, CODEX, current => ({
          ...current,
          sessions: { x9: { ...initialSessionSnapshot('x9', 'active'), cwd: join(sep, 'w') } },
        }));
        reserveSlot(registry, { launchTarget: CLAUDE, sessionId: 'c1' })?.register({
          child: { launchTarget: CODEX, sessionId: 'x9' },
          description: 'child',
          task: 'work',
        });
        return indexOf(FRESH);
      });

      assert.strictEqual(yield* rescanModels(registry, restartBackend, CLAUDE, probe), 'Rescanned');
      assert.include(calls, 'restart:claude-agent-acp');
      assert.include(calls, 'close:x9');
    }).pipe(Effect.provide(mockHostLayer), Effect.scoped),
  );

  it.effect('a stale RPC begun on the old process cannot overwrite the fresh index, before or after the restart', () =>
    Effect.gen(function* () {
      const staleGate = yield* Deferred.make<boolean>();
      const { registry, restartBackend } = yield* setup({ staleGate });
      const pick = yield* Effect.forkChild(setConfigOption(CLAUDE, 'c1', 'model', { type: 'select', value: 'o1' }));
      yield* Effect.yieldNow;

      yield* rescanModels(registry, restartBackend, CLAUDE, Effect.succeed(indexOf(FRESH)));
      assert.deepStrictEqual(modelsOf(registry, CLAUDE), FRESH);

      yield* Deferred.succeed(staleGate, true);
      yield* Effect.exit(Fiber.join(pick));
      assert.deepStrictEqual(modelsOf(registry, CLAUDE), FRESH);
    }).pipe(Effect.provide(mockHostLayer), Effect.scoped),
  );

  it.effect('a stale RPC answering while the restart is in progress cannot make the index stale', () =>
    Effect.gen(function* () {
      const staleGate = yield* Deferred.make<boolean>();
      const restartGate = yield* Deferred.make<boolean>();
      const { registry, restartBackend } = yield* setup({ restartGate, staleGate });
      const pick = yield* Effect.forkChild(setConfigOption(CLAUDE, 'c1', 'model', { type: 'select', value: 'o1' }));
      yield* Effect.yieldNow;
      const run = yield* Effect.forkChild(
        rescanModels(registry, restartBackend, CLAUDE, Effect.succeed(indexOf(FRESH))),
      );
      yield* settle;
      // Mid-restart: the old process answers its RPC; whatever it reports, the final publish comes after.
      yield* Deferred.succeed(staleGate, true);
      yield* Effect.exit(Fiber.join(pick));
      yield* Deferred.succeed(restartGate, true);
      assert.strictEqual(yield* Fiber.join(run), 'Rescanned');
      assert.deepStrictEqual(modelsOf(registry, CLAUDE), FRESH);
    }).pipe(Effect.provide(mockHostLayer), Effect.scoped),
  );

  it.effect('a failed restart fails the Rescan (no success), keeps the previous index and marks sessions failed', () =>
    Effect.gen(function* () {
      const { registry, restartBackend } = yield* setup({ restartFails: 'timed out' });
      const error = yield* Effect.flip(rescanModels(registry, restartBackend, CLAUDE, Effect.succeed(indexOf(FRESH))));
      assert.instanceOf(error, RescanRestartFailed);
      assert.strictEqual(error.reason, 'timed out');
      assert.deepStrictEqual(modelsOf(registry, CLAUDE), STALE);
      const session = registry.get(backendHarnessSnapshotAtom(CLAUDE)).sessions.c1;
      assert.notStrictEqual(session?.status, 'active');
      // The failed Rescan does not hold the slot: a later one gets as far as noticing the Provider is down.
      const next = yield* Effect.flip(rescanModels(registry, restartBackend, CLAUDE, Effect.succeed(indexOf(STALE))));
      assert.strictEqual(next._tag, 'BackendNotConnected');
    }).pipe(Effect.provide(mockHostLayer), Effect.scoped),
  );

  it.effect('a second Rescan of the same Provider while one runs is a no-op; an interrupted one frees the slot', () =>
    Effect.gen(function* () {
      const { registry, restartBackend } = yield* setup({ sessions: 'none' });
      const gate = yield* Deferred.make<boolean>();
      const slow = Deferred.await(gate).pipe(Effect.as(indexOf(STALE)));
      const first = yield* Effect.forkChild(rescanModels(registry, restartBackend, CLAUDE, slow));
      yield* Effect.yieldNow;
      assert.strictEqual(yield* rescanModels(registry, restartBackend, CLAUDE, slow), 'AlreadyRunning');
      yield* Fiber.interrupt(first);
      assert.strictEqual(
        yield* rescanModels(registry, restartBackend, CLAUDE, Effect.succeed(indexOf(STALE))),
        'Rescanned',
      );
    }).pipe(Effect.provide(mockHostLayer), Effect.scoped),
  );
});
