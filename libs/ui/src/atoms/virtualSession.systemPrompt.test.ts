import { resolve } from 'node:path';

/** A System prompt snapshot set on the Virtual blob rides Bind → Materialize → tracking → reopen, unchanged. */
import { assert, describe, it } from '@effect/vitest';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { Effect } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';

import { createHostRuntime } from '../createHostRuntime.ts';
import { backendHarnessSnapshotAtom } from './backendState.atoms.ts';
import type { SessionRequest } from './fakeAgent.testing.ts';
import { advertise, CODEX, enableProviders, freshRegistry, installFakeAgent, setPhase } from './fakeAgent.testing.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { runAtomFn } from './runAtomFn.testing.ts';
import { createSessionLifecycleAtoms } from './sessionLifecycle.atoms.ts';
import { trackedRecordOf } from './trackedSessions/store.ts';
import {
  bindVirtualOnUsable,
  editVirtual,
  ensureVirtual,
  sendVirtual,
  setVirtualLaunchTarget,
  virtualSessionAtom,
} from './virtualSession.atoms.ts';

const CWD = resolve('proj');

type Registry = AtomRegistry.AtomRegistry;

const SNAPSHOT = { name: 'Reviewer', text: ' Focus on security.\n' };
const WIRE = { content: [{ text: ' Focus on security.\n', type: 'text' }], mode: 'append' };

const seed = Effect.fnUntraced(function* (registry: Registry, systemPrompt?: typeof SNAPSHOT) {
  setPhase(registry, CODEX, 'connecting');
  yield* ensureVirtual(registry, { cwd: CWD });
  yield* setVirtualLaunchTarget(registry, CODEX);
  yield* editVirtual(registry, { draft: 'hello', systemPrompt });
  setPhase(registry, CODEX, 'ready');
  yield* bindVirtualOnUsable(registry, CODEX);
});

describe('Virtual session System prompt', () => {
  it.effect('creates with the prompt, tracks the snapshot, and reopens with the original prompt', () =>
    Effect.gen(function* () {
      const requests: SessionRequest[] = [];
      const registry = yield* freshRegistry;
      yield* installFakeAgent([], { requests, systemPrompt: true });
      yield* seed(registry, SNAPSHOT);

      assert.deepStrictEqual(
        requests.map(({ params, rpc }) => [rpc, params.systemPrompt]),
        [['new', WIRE]],
      );

      yield* sendVirtual(registry, () => Effect.void).pipe(Effect.provide(mockHostLayer));

      const snapshot = registry.get(backendHarnessSnapshotAtom(CODEX));
      const entry = snapshot.sessionHistory.find(({ sessionId }) => sessionId === 'bound-1');
      assert.deepStrictEqual(entry?.systemPrompt, SNAPSHOT);
      assert.deepStrictEqual(trackedRecordOf(entry as NonNullable<typeof entry>).systemPrompt, SNAPSHOT);

      advertise(registry, CODEX, { agentCapabilities: { loadSession: true, sessionCapabilities: {} } });
      // Reopen: the live session goes inactive and loses its in-memory snapshot; History still holds it.
      updateHarnessSnapshot(registry, CODEX, current => {
        const { systemPrompt: _dropped, ...rest } = current.sessions['bound-1'];
        return { ...current, sessions: { ...current.sessions, 'bound-1': { ...rest, status: 'inactive' } } };
      });
      requests.length = 0;
      const atoms = createSessionLifecycleAtoms(createHostRuntime(mockHostLayer));
      yield* runAtomFn(registry, atoms.activateSessionAtomFn, { launchTarget: CODEX, sessionId: 'bound-1' });

      assert.deepStrictEqual(
        requests.map(({ params, rpc }) => [rpc, params.systemPrompt]),
        [['load', WIRE]],
      );
    }).pipe(Effect.scoped),
  );

  it.effect('changing the prompt on a Bound blob supersedes the old session with a new one', () =>
    Effect.gen(function* () {
      const requests: SessionRequest[] = [];
      const registry = yield* freshRegistry;
      enableProviders(registry, [CODEX]);
      yield* installFakeAgent([], { requests, systemPrompt: true });
      yield* seed(registry, SNAPSHOT);
      const first = registry.get(virtualSessionAtom)?.sessionId;

      yield* editVirtual(registry, { systemPrompt: { name: 'Other', text: 'x' } });
      yield* bindVirtualOnUsable(registry, CODEX);

      assert.notStrictEqual(registry.get(virtualSessionAtom)?.sessionId, first);
      assert.deepStrictEqual(
        requests.map(({ params }) => params.systemPrompt),
        [WIRE, { content: [{ text: 'x', type: 'text' }], mode: 'append' }],
      );
    }).pipe(Effect.scoped),
  );

  it.effect('an unsupported target refuses before session/new and binds nothing', () =>
    Effect.gen(function* () {
      const requests: SessionRequest[] = [];
      const registry = yield* freshRegistry;
      enableProviders(registry, [CODEX]);
      yield* installFakeAgent([], { requests, systemPrompt: false });
      yield* seed(registry, SNAPSHOT);

      assert.deepStrictEqual(requests, []);
      assert.isUndefined(registry.get(virtualSessionAtom)?.sessionId);
    }).pipe(Effect.scoped),
  );

  it.effect('an unsupported target surfaces an actionable prompt-free error through Bind and Send', () =>
    Effect.gen(function* () {
      const requests: SessionRequest[] = [];
      const registry = yield* freshRegistry;
      enableProviders(registry, [CODEX]);
      yield* installFakeAgent([], { requests, systemPrompt: false });
      yield* seed(registry, SNAPSHOT);

      const shown = registry.get(virtualSessionAtom)?.requestError;
      assert.include(shown?.message, 'does not support system prompts');
      assert.include(shown?.message, 'Provider default');
      assert.notInclude(shown?.message, SNAPSHOT.name);
      assert.notInclude(shown?.message, 'security');
      assert.strictEqual(shown?.method, 'session/new');

      const prompted: unknown[] = [];
      yield* sendVirtual(registry, materialized => Effect.sync(() => prompted.push(materialized))).pipe(
        Effect.provide(mockHostLayer),
        Effect.ignore,
      );
      assert.deepStrictEqual(prompted, []);
      assert.deepStrictEqual(requests, []);
      assert.include(registry.get(virtualSessionAtom)?.requestError?.message, 'does not support system prompts');
    }).pipe(Effect.scoped),
  );

  it.effect('no prompt sends no field', () =>
    Effect.gen(function* () {
      const requests: SessionRequest[] = [];
      const registry = yield* freshRegistry;
      enableProviders(registry, [CODEX]);
      yield* installFakeAgent([], { requests, systemPrompt: true });
      yield* seed(registry);

      assert.isFalse('systemPrompt' in requests[0].params);
    }).pipe(Effect.scoped),
  );
});
