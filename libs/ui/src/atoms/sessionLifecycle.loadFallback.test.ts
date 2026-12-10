import { resolve } from 'node:path';

/** Activate loads a session whose folder was deleted (a removed git worktree) from its Project's folder, for that call only. */
import { assert, describe, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { layerNoop } from 'effect/FileSystem';

import { createHostRuntime } from '../createHostRuntime.ts';
import { initialSessionSnapshot } from '../host/acpSessionBootstrap.ts';
import { backendHarnessSnapshotAtom } from './backendState.atoms.ts';
import type { SessionRequest } from './fakeAgent.testing.ts';
import { advertise, CODEX, enableProviders, freshRegistry, installFakeAgent } from './fakeAgent.testing.ts';
import { updateHarnessSnapshot } from './harnessSnapshot.ts';
import { seedHub } from './hubProjects.testing.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { runAtomFn } from './runAtomFn.testing.ts';
import { createSessionLifecycleAtoms } from './sessionLifecycle.atoms.ts';

const MAIN = resolve('/repo', 'main');
const GONE = resolve('/repo', 'wt');

const setup = Effect.fnUntraced(function* (options: {
  readonly existing: readonly string[];
  readonly failLoad?: boolean;
  readonly projectCwd?: string;
  readonly stale?: boolean;
}) {
  const requests: SessionRequest[] = [];
  const registry = yield* freshRegistry;
  enableProviders(registry, [CODEX]);
  yield* installFakeAgent([], { failLoad: options.failLoad, requests });
  const { projects } = yield* seedHub(registry, [options.projectCwd ?? MAIN]);
  const layer = Layer.merge(
    mockHostLayer,
    layerNoop({ exists: path => Effect.succeed(options.existing.includes(path)) }),
  );
  const atoms = createSessionLifecycleAtoms(createHostRuntime(layer));
  updateHarnessSnapshot(registry, CODEX, current => ({
    ...current,
    sessionHistory: [
      { cwd: GONE, projectId: options.stale === true ? 'deleted-project' : projects[0].id, sessionId: 's1' },
    ],
    sessions: { s1: { ...initialSessionSnapshot('s1', 'inactive'), cwd: GONE } },
  }));
  advertise(registry, CODEX, { agentCapabilities: { loadSession: true } });
  const run = runAtomFn(registry, atoms.activateSessionAtomFn, { launchTarget: CODEX, sessionId: 's1' });
  const snapshot = () => registry.get(backendHarnessSnapshotAtom(CODEX));
  return { requests, run, snapshot };
});

describe('Activate when the stored folder is gone', () => {
  it.effect('loads from the Project folder, and the stored cwd is untouched', () =>
    Effect.gen(function* () {
      const s = yield* setup({ existing: [MAIN] });
      yield* s.run;
      assert.deepStrictEqual(
        s.requests.map(request => [request.rpc, request.params.cwd]),
        [['load', MAIN]],
      );
      assert.strictEqual(s.snapshot().sessions.s1.status, 'active');
      assert.strictEqual(s.snapshot().sessions.s1.cwd, GONE);
      assert.strictEqual(s.snapshot().sessionHistory[0]?.cwd, GONE);
    }).pipe(Effect.scoped),
  );

  it.effect('a folder that still exists loads as before', () =>
    Effect.gen(function* () {
      const s = yield* setup({ existing: [GONE, MAIN] });
      yield* s.run;
      assert.deepStrictEqual(
        s.requests.map(request => request.params.cwd),
        [GONE],
      );
    }).pipe(Effect.scoped),
  );

  it.effect('a clear error, and no load, when the Project folder is missing too', () =>
    Effect.gen(function* () {
      const s = yield* setup({ existing: [] });
      yield* s.run;
      assert.lengthOf(s.requests, 0);
      assert.strictEqual(s.snapshot().sessions.s1.status, 'inactive');
      assert.include(JSON.stringify(s.snapshot().sessions.s1.defects), 'no longer exists');
    }).pipe(Effect.scoped),
  );

  it.effect('a clear error when the stored Project was deleted: it is never re-derived from the path', () =>
    Effect.gen(function* () {
      const s = yield* setup({ existing: [MAIN], stale: true });
      yield* s.run;
      assert.lengthOf(s.requests, 0);
      assert.include(JSON.stringify(s.snapshot().sessions.s1.defects), 'Project is gone');
    }).pipe(Effect.scoped),
  );

  it.effect('when the agent refuses the Project folder the error says so, and the stored cwd stays', () =>
    Effect.gen(function* () {
      const s = yield* setup({ existing: [MAIN], failLoad: true });
      yield* s.run;
      assert.strictEqual(s.snapshot().sessions.s1.status, 'inactive');
      assert.include(JSON.stringify(s.snapshot().sessions.s1.defects), 'agent may not accept a different folder');
      assert.strictEqual(s.snapshot().sessionHistory[0]?.cwd, GONE);
    }).pipe(Effect.scoped),
  );
});
