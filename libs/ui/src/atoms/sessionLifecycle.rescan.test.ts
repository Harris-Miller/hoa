/** Rescan models: a changed catalog restarts the live Provider (so it can use the new models and stops re-publishing the stale list). */
import { assert, describe, it } from '@effect/vitest';
import { Effect, Scope } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';

import { initialSessionSnapshot } from '../host/acpSessionBootstrap.ts';
import type { AgentLaunchTarget } from '../host/agentLaunchTarget.ts';
import { effortOption, modelSelectOption } from '../host/configOptionIndexFixtures.ts';
import { mergeConfigOptionIndex } from '../host/configOptionIndexHydrate.ts';
import type { ConfigIndexEvent } from '../host/configOptionIndexHydrate.ts';
import type { ConfigOptionIndex } from '../host/configProbe.ts';
import { reconcileConnectionLost } from '../host/harnessStateTransitions.ts';
import { createSession, setConfigOption } from '../host/sessionRpc.ts';
import { backendHarnessSnapshotAtom, configOptionIndexAtom } from './backendState.atoms.ts';
import { advertise, CLAUDE, CODEX, freshRegistry, installFakeAgent, installFakeHub } from './fakeAgent.testing.ts';
import { updateHarnessSnapshot } from './harnessSnapshot.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { rescanModels } from './sessionLifecycle.ts';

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

const setup = Effect.fnUntraced(function* (options: { readonly sessions?: 'none' | 'idle' | 'turn' } = {}) {
  const calls: string[] = [];
  const scope = yield* Scope.Scope;
  const registry = yield* freshRegistry;
  yield* installFakeHub([]);
  const reports = {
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
  yield* installFakeAgent(calls, { newConfig: advertising(STALE), reports }, CLAUDE);
  advertise(registry, CLAUDE, { agentCapabilities: { loadSession: true } });
  registry.set(configOptionIndexAtom(CLAUDE), indexOf(STALE));
  if (options.sessions !== 'none') {
    updateHarnessSnapshot(registry, CLAUDE, current => ({
      ...current,
      sessions: {
        c1: {
          ...initialSessionSnapshot('c1', 'active'),
          cwd: '/w',
          ...(options.sessions === 'turn' ? { pendingClientRequest: 'prompt' as const } : {}),
        },
      },
    }));
  }
  // Stand-in for `restartBackendAwaitingUsable`: the old process goes, a new one (on the updated runtime) comes up.
  const restartBackend = (launchTarget: AgentLaunchTarget, reg: AtomRegistry.AtomRegistry) =>
    Effect.gen(function* () {
      calls.push(`restart:${launchTarget}`);
      updateHarnessSnapshot(reg, launchTarget, reconcileConnectionLost);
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
        const outcome = yield* rescanModels(registry, restartBackend, CLAUDE, Effect.succeed(indexOf(FRESH)), {
          interruptTurns: false,
        });

        assert.strictEqual(outcome, 'Rescanned');
        assert.deepStrictEqual(modelsOf(registry, CLAUDE), FRESH);
        assert.include(calls, 'restart:claude-agent-acp');
        assert.include(calls, 'load:c1');
        assert.strictEqual(registry.get(backendHarnessSnapshotAtom(CLAUDE)).sessions.c1?.status, 'active');

        // The live Provider now is the updated one: a new session and a model pick keep the fresh catalog.
        yield* createSession(CLAUDE, '/w');
        assert.deepStrictEqual(modelsOf(registry, CLAUDE), FRESH);
        yield* setConfigOption(CLAUDE, 'c1', 'model', { type: 'select', value: 'o3' });
        assert.deepStrictEqual(modelsOf(registry, CLAUDE), FRESH);
      }).pipe(Effect.provide(mockHostLayer), Effect.scoped),
  );

  it.effect('restarts even with no active session (the live process is stale for the next new session)', () =>
    Effect.gen(function* () {
      const { calls, registry, restartBackend } = yield* setup({ sessions: 'none' });
      yield* rescanModels(registry, restartBackend, CLAUDE, Effect.succeed(indexOf(FRESH)), { interruptTurns: false });
      assert.include(calls, 'restart:claude-agent-acp');
      yield* createSession(CLAUDE, '/w');
      assert.deepStrictEqual(modelsOf(registry, CLAUDE), FRESH);
    }).pipe(Effect.provide(mockHostLayer), Effect.scoped),
  );

  it.effect('an unchanged catalog does not restart anything', () =>
    Effect.gen(function* () {
      const { calls, registry, restartBackend } = yield* setup();
      const outcome = yield* rescanModels(registry, restartBackend, CLAUDE, Effect.succeed(indexOf(STALE)), {
        interruptTurns: false,
      });
      assert.strictEqual(outcome, 'Rescanned');
      assert.notInclude(calls, 'restart:claude-agent-acp');
      assert.strictEqual(registry.get(backendHarnessSnapshotAtom(CLAUDE)).sessions.c1?.status, 'active');
    }).pipe(Effect.provide(mockHostLayer), Effect.scoped),
  );

  it.effect('a failed probe keeps the previous models and does not restart', () =>
    Effect.gen(function* () {
      const { calls, registry, restartBackend } = yield* setup();
      const exit = yield* Effect.exit(
        rescanModels(registry, restartBackend, CLAUDE, Effect.fail('probe-failed'), { interruptTurns: false }),
      );
      assert.isTrue(exit._tag === 'Failure');
      assert.deepStrictEqual(modelsOf(registry, CLAUDE), STALE);
      assert.notInclude(calls, 'restart:claude-agent-acp');
      assert.strictEqual(registry.get(backendHarnessSnapshotAtom(CLAUDE)).sessions.c1?.status, 'active');
    }).pipe(Effect.provide(mockHostLayer), Effect.scoped),
  );

  it.effect('an in-flight turn stops the Rescan before it starts unless the caller agreed to interrupt it', () =>
    Effect.gen(function* () {
      const { calls, registry, restartBackend } = yield* setup({ sessions: 'turn' });
      let probed = 0;
      const probe = Effect.sync(() => {
        probed += 1;
        return indexOf(FRESH);
      });

      assert.strictEqual(
        yield* rescanModels(registry, restartBackend, CLAUDE, probe, { interruptTurns: false }),
        'TurnsRunning',
      );
      assert.strictEqual(probed, 0);
      assert.deepStrictEqual(modelsOf(registry, CLAUDE), STALE);
      assert.notInclude(calls, 'restart:claude-agent-acp');
      assert.strictEqual(registry.get(backendHarnessSnapshotAtom(CLAUDE)).sessions.c1?.pendingClientRequest, 'prompt');

      assert.strictEqual(
        yield* rescanModels(registry, restartBackend, CLAUDE, probe, { interruptTurns: true }),
        'Rescanned',
      );
      assert.deepStrictEqual(modelsOf(registry, CLAUDE), FRESH);
      assert.include(calls, 'cancel:c1');
      assert.include(calls, 'restart:claude-agent-acp');
      assert.strictEqual(registry.get(backendHarnessSnapshotAtom(CLAUDE)).sessions.c1?.status, 'active');
    }).pipe(Effect.provide(mockHostLayer), Effect.scoped),
  );

  it.effect("leaves another Provider's sessions alone", () =>
    Effect.gen(function* () {
      const { calls, registry, restartBackend } = yield* setup();
      yield* installFakeAgent(calls, {}, CODEX);
      advertise(registry, CODEX, { agentCapabilities: { loadSession: true } });
      updateHarnessSnapshot(registry, CODEX, current => ({
        ...current,
        sessions: { x1: { ...initialSessionSnapshot('x1', 'active'), cwd: '/w' } },
      }));
      yield* rescanModels(registry, restartBackend, CLAUDE, Effect.succeed(indexOf(FRESH)), { interruptTurns: false });
      assert.notInclude(calls, 'restart:codex-acp');
      assert.notInclude(calls, 'load:x1');
    }).pipe(Effect.provide(mockHostLayer), Effect.scoped),
  );
});
