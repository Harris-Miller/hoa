/** A failed activation records the defects of the latest inbound failure in the RPC wire log. */
import { assert, describe, it } from '@effect/vitest';
import { initialSessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { appendRpcWireEntry } from '@lib/orchestration/harness/rpcWireLog';
import { Effect } from 'effect';

import { createHostRuntime } from '../createHostRuntime.ts';
import { backendHarnessSnapshotAtom } from './backendState.atoms.ts';
import { advertise, CODEX, freshRegistry, installFakeAgent } from './fakeAgent.testing.ts';
import { makeHarnessEventFold } from './harnessEventFold.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { runAtomFn } from './runAtomFn.testing.ts';
import { createSessionLifecycleAtoms } from './sessionLifecycle.atoms.ts';

const wireFailure = (defect: unknown) => ({
  direction: 'in' as const,
  id: 'seeded',
  message: { _tag: 'Exit', exit: { _tag: 'Failure', cause: [{ _tag: 'Die', defect }] } },
  receivedAt: 1,
});

const failActivation = Effect.fnUntraced(function* (seed: unknown) {
  const runtime = createHostRuntime(mockHostLayer);
  const atoms = createSessionLifecycleAtoms(runtime);
  const registry = yield* freshRegistry;
  yield* installFakeAgent([], { failLoad: true });
  updateHarnessSnapshot(registry, CODEX, current => ({
    ...current,
    sessionHistory: [{ cwd: '/proj', sessionId: 's1' }],
    sessions: { s1: { ...initialSessionSnapshot('s1', 'inactive'), cwd: '/proj' } },
  }));
  advertise(registry, CODEX, { agentCapabilities: { loadSession: true } });
  if (seed !== undefined) {
    appendRpcWireEntry(registry, CODEX, wireFailure(seed));
  }
  yield* runAtomFn(registry, atoms.activateSessionAtomFn, { launchTarget: CODEX, sessionId: 's1' });
  return registry.get(backendHarnessSnapshotAtom(CODEX)).sessions.s1;
});

describe('activation failure defects', () => {
  it.effect('come from the latest inbound failure in the RPC wire log that carries defects', () =>
    Effect.gen(function* () {
      const session = yield* failActivation({ data: 'wire-detail' });
      assert.strictEqual(session.status, 'inactive');
      assert.deepStrictEqual(session.defects, [{ data: 'wire-detail' }]);
    }).pipe(Effect.scoped),
  );

  it.effect('shows a generic failure when the wire log and cause carry no defects', () =>
    Effect.gen(function* () {
      const session = yield* failActivation(undefined);
      assert.strictEqual(session.status, 'inactive');
      assert.deepStrictEqual(session.defects, [{ message: 'Could not load the Session from its Provider.' }]);
    }).pipe(Effect.scoped),
  );
});

describe('AIR loadReplayEnd on a failing session/load', () => {
  const run = (withMarker: boolean) =>
    Effect.gen(function* () {
      const runtime = createHostRuntime(mockHostLayer);
      const atoms = createSessionLifecycleAtoms(runtime);
      const registry = yield* freshRegistry;
      const fold = makeHarnessEventFold({
        setModelPickerPrefs: () => undefined,
        launchTarget: CODEX,
        registry,
        runFork: () => undefined,
      });
      yield* installFakeAgent(
        [],
        {
          duringLoad: Effect.sync(() => {
            fold.onSessionUpdate('s1', {
              content: { text: 'replayed', type: 'text' },
              sessionUpdate: 'agent_message_chunk',
            });
            if (withMarker) {
              fold.onSessionUpdate('s1', {
                _meta: { jetbrains: { air: { loadReplayEnd: true, version: 1 } } },
                sessionUpdate: 'session_info_update',
              });
            }
          }),
          failLoad: true,
        },
        CODEX,
      );
      updateHarnessSnapshot(registry, CODEX, current => ({
        ...current,
        sessionHistory: [{ cwd: '/proj', sessionId: 's1' }],
        sessions: { s1: { ...initialSessionSnapshot('s1', 'inactive'), cwd: '/proj' } },
      }));
      advertise(registry, CODEX, { agentCapabilities: { loadSession: true } });
      yield* runAtomFn(registry, atoms.activateSessionAtomFn, { launchTarget: CODEX, sessionId: 's1' });
      return registry.get(backendHarnessSnapshotAtom(CODEX)).sessions.s1;
    }).pipe(Effect.scoped);

  it.effect('keeps the replayed transcript when the marker arrived before the failure', () =>
    Effect.gen(function* () {
      const session = yield* run(true);
      assert.strictEqual(session.status, 'inactive');
      assert.strictEqual(session.transcript.items.length, 1);
    }),
  );

  it.effect('restores the previous transcript when the failure came before the marker', () =>
    Effect.gen(function* () {
      const session = yield* run(false);
      assert.strictEqual(session.status, 'inactive');
      assert.strictEqual(session.transcript.items.length, 0);
    }),
  );
});
