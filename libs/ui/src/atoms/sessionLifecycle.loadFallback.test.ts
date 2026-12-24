import { resolve } from 'node:path';

/**
 * Activate loads a session whose folder was deleted (a removed git worktree, kept as the session's cwd after its Project
 * was consolidated into the repo root Project) from its Project's folder (the repo root), for that call only.
 */
import { assert, describe, it } from '@effect/vitest';
import { PathState } from '@lib/context-services';
import { initialSessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { Effect, Layer } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';

import { createHostRuntime } from '../createHostRuntime.ts';
import { backendHarnessSnapshotAtom } from './backendState.atoms.ts';
import type { SessionRequest } from './fakeAgent.testing.ts';
import { advertise, CODEX, enableProviders, freshRegistry, installFakeAgent } from './fakeAgent.testing.ts';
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
  /** Runs while the stored folder's state is being looked up (the yield a reconnect or cleanup can land in). */
  readonly whileLookingUp?: (registry: AtomRegistry.AtomRegistry) => void;
}) {
  const requests: SessionRequest[] = [];
  const registry = yield* freshRegistry;
  enableProviders(registry, [CODEX]);
  yield* installFakeAgent([], { failLoad: options.failLoad, requests });
  const { projects } = yield* seedHub(registry, [options.projectCwd ?? MAIN]);
  const layer = Layer.merge(
    mockHostLayer,
    Layer.succeed(PathState, {
      stateOf: path =>
        Effect.sync(() => {
          if (path === GONE) options.whileLookingUp?.(registry);
          return options.existing.includes(path) ? ('present' as const) : ('absent' as const);
        }),
    }),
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
  it.effect(
    'a session of a removed worktree, under the repo root Project, loads from the root, and the stored cwd is untouched',
    () =>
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

  describe('when the world changes while the folder is looked up', () => {
    it.effect('a reconnect meanwhile rejects: nothing is loaded on the new connection', () =>
      Effect.gen(function* () {
        const s = yield* setup({
          existing: [MAIN],
          whileLookingUp: registry => {
            advertise(registry, CODEX, { agentCapabilities: { loadSession: true } });
          },
        });
        yield* s.run;
        assert.lengthOf(s.requests, 0);
        assert.notStrictEqual(s.snapshot().sessions.s1.status, 'active');
      }).pipe(Effect.scoped),
    );

    it.effect('a History row dropped meanwhile (archive cleanup) is not resurrected by the activation', () =>
      Effect.gen(function* () {
        const s = yield* setup({
          existing: [MAIN],
          whileLookingUp: registry => {
            updateHarnessSnapshot(registry, CODEX, current => ({ ...current, sessionHistory: [] }));
          },
        });
        yield* s.run;
        assert.lengthOf(s.requests, 0);
        assert.notStrictEqual(s.snapshot().sessions.s1.status, 'active');
        assert.lengthOf(s.snapshot().sessionHistory, 0);
      }).pipe(Effect.scoped),
    );

    it.effect('an unavailable folder found after a reconnect is not reported on the new connection', () =>
      Effect.gen(function* () {
        const s = yield* setup({
          existing: [],
          whileLookingUp: registry => {
            advertise(registry, CODEX, { agentCapabilities: { loadSession: true } });
          },
        });
        yield* s.run;
        assert.notInclude(JSON.stringify(s.snapshot().sessions.s1.defects ?? []), 'no longer exists');
      }).pipe(Effect.scoped),
    );
  });

  describe('a concurrent activation of the same Session', () => {
    it.effect('a session that became active during the lookup is neither loaded again nor failed', () =>
      Effect.gen(function* () {
        const s = yield* setup({
          existing: [],
          whileLookingUp: registry => {
            updateHarnessSnapshot(registry, CODEX, current => ({
              ...current,
              sessions: { s1: { ...initialSessionSnapshot('s1', 'active'), cwd: GONE } },
            }));
          },
        });
        yield* s.run;
        assert.lengthOf(s.requests, 0);
        assert.strictEqual(s.snapshot().sessions.s1.status, 'active');
        assert.deepStrictEqual(s.snapshot().sessions.s1.defects ?? [], []);
      }).pipe(Effect.scoped),
    );
  });
});
