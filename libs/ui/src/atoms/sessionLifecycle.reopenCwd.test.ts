import { resolve } from 'node:path';

/** Activate asks for a moved session's Reopen cwd, and says so when that cannot happen (the saved move is kept). */
import { assert, describe, it } from '@effect/vitest';
import { PathState } from '@lib/context-services';
import { Effect, Layer } from 'effect';

import { createHostRuntime } from '../createHostRuntime.ts';
import { initialSessionSnapshot } from '../host/acpSessionBootstrap.ts';
import type { AgentLaunchTarget } from '../host/agentLaunchTarget.ts';
import { backendHarnessSnapshotAtom } from './backendState.atoms.ts';
import type { SessionRequest } from './fakeAgent.testing.ts';
import { advertise, CODEX, enableProviders, freshRegistry, installFakeAgent } from './fakeAgent.testing.ts';
import { updateHarnessSnapshot } from './harnessSnapshot.ts';
import { seedHub } from './hubProjects.testing.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { runAtomFn } from './runAtomFn.testing.ts';
import { createSessionLifecycleAtoms } from './sessionLifecycle.atoms.ts';

const ORIGINAL = resolve('/repo', 'old');
const MOVED = resolve('/repo', 'new');

const setup = Effect.fnUntraced(function* (options: {
  readonly existing?: readonly string[];
  readonly failLoad?: boolean;
  readonly launchTarget?: AgentLaunchTarget;
}) {
  const launchTarget = options.launchTarget ?? CODEX;
  const requests: SessionRequest[] = [];
  const registry = yield* freshRegistry;
  enableProviders(registry, [launchTarget]);
  yield* installFakeAgent([], { failLoad: options.failLoad, requests }, launchTarget);
  const { projects } = yield* seedHub(registry, [MOVED]);
  const existing = options.existing ?? [ORIGINAL, MOVED];
  const layer = Layer.merge(
    mockHostLayer,
    Layer.succeed(PathState, {
      stateOf: path => Effect.succeed(existing.includes(path) ? ('present' as const) : ('absent' as const)),
    }),
  );
  const atoms = createSessionLifecycleAtoms(createHostRuntime(layer));
  updateHarnessSnapshot(registry, launchTarget, current => ({
    ...current,
    sessionHistory: [{ cwd: ORIGINAL, projectId: projects[0].id, reopenCwd: MOVED, sessionId: 's1' }],
    // A cached inactive snapshot still says where it last ran.
    sessions: { s1: { ...initialSessionSnapshot('s1', 'inactive'), cwd: ORIGINAL } },
  }));
  advertise(registry, launchTarget, { agentCapabilities: { loadSession: true } });
  const run = runAtomFn(registry, atoms.activateSessionAtomFn, { launchTarget, sessionId: 's1' });
  const snapshot = () => registry.get(backendHarnessSnapshotAtom(launchTarget));
  const patchSession = (patch: object) => {
    updateHarnessSnapshot(registry, launchTarget, current => ({
      ...current,
      sessions: { s1: { ...current.sessions.s1, ...patch } },
    }));
  };
  return { patchSession, requests, run, snapshot };
});

describe('Activate a moved session', () => {
  it.effect('asks for the Reopen cwd over the cached snapshot, keeping the original Session cwd', () =>
    Effect.gen(function* () {
      const s = yield* setup({});
      yield* s.run;
      assert.deepStrictEqual(
        s.requests.map(request => [request.rpc, request.params.cwd]),
        [['load', MOVED]],
      );
      assert.strictEqual(s.snapshot().sessions.s1.cwd, MOVED);
      assert.strictEqual(s.snapshot().sessionHistory[0]?.cwd, ORIGINAL);
    }).pipe(Effect.scoped),
  );

  it.effect('a missing destination is reported, with no fallback to another folder', () =>
    Effect.gen(function* () {
      const s = yield* setup({ existing: [ORIGINAL] });
      yield* s.run;
      assert.lengthOf(s.requests, 0);
      assert.strictEqual(s.snapshot().sessions.s1.status, 'inactive');
      assert.include(JSON.stringify(s.snapshot().sessions.s1.defects), 'does not exist');
      assert.strictEqual(s.snapshot().sessionHistory[0]?.reopenCwd, MOVED);
    }).pipe(Effect.scoped),
  );

  it.effect('a provider not verified to honor a changed folder is not asked', () =>
    Effect.gen(function* () {
      const s = yield* setup({ launchTarget: 'antigravity-acp' });
      yield* s.run;
      assert.lengthOf(s.requests, 0);
      assert.include(JSON.stringify(s.snapshot().sessions.s1.defects), 'Restore original folder');
    }).pipe(Effect.scoped),
  );

  it.effect('an agent refusal keeps the History entry and the saved destination', () =>
    Effect.gen(function* () {
      const s = yield* setup({ failLoad: true });
      const transcript = { ...s.snapshot().sessions.s1.transcript, items: [{ id: 'kept' }] } as never;
      s.patchSession({ transcript });
      yield* s.run;
      assert.deepStrictEqual(s.snapshot().sessions.s1.transcript, transcript);
      assert.strictEqual(s.snapshot().sessions.s1.status, 'inactive');
      assert.include(JSON.stringify(s.snapshot().sessions.s1.defects), 'saved in HOA');
      assert.strictEqual(s.snapshot().sessionHistory[0]?.reopenCwd, MOVED);
    }).pipe(Effect.scoped),
  );
});
