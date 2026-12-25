/** The cleanup of archived Projects: when it runs, when it is retried, and that its state belongs to one instance. */
import { assert, describe, it } from '@effect/vitest';
import { initialSessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { Effect, Fiber } from 'effect';
import { TestClock } from 'effect/testing';
import { vi } from 'vitest';

import { hubStore } from '../host/hubStore.ts';
import {
  ARCHIVE_CLEANUP_MAX_RETRIES,
  ARCHIVE_CLEANUP_RETRY_MS,
  makeArchivedProjectCleanup,
} from './archivedProjectCleanup.ts';
import { advertise, CODEX, freshRegistry, installFakeAgent } from './fakeAgent.testing.ts';
import { handoffSourceKey, handoffSourcesAtom, updateHandoffSource } from './handoffState.atoms.ts';
import { seedHub } from './hubProjects.testing.ts';
import { refreshProjects } from './projects.atoms.ts';

const setup = Effect.fnUntraced(function* (agentOptions: { readonly failClose?: boolean } = {}) {
  const calls: string[] = [];
  const registry = yield* freshRegistry;
  yield* installFakeAgent(calls, { duringClose: Effect.sleep('5 millis'), ...agentOptions });
  advertise(registry, CODEX, { agentCapabilities: { sessionCapabilities: { close: {} } } });
  const { projects } = yield* seedHub(registry, ['/proj']);
  const [proj] = projects;
  const activate = (sessionId: string) => {
    updateHarnessSnapshot(registry, CODEX, current => ({
      ...current,
      sessionHistory: [...current.sessionHistory, { cwd: '/proj', projectId: proj.id, sessionId }],
      sessions: { ...current.sessions, [sessionId]: { ...initialSessionSnapshot(sessionId, 'active'), cwd: '/proj' } },
    }));
  };
  activate('a');
  yield* hubStore.archiveProject({ id: proj.id }).pipe(Effect.orDie);
  const archived = yield* refreshProjects(registry).pipe(Effect.orDie);
  const offerKey = handoffSourceKey(CODEX, 'a');
  const offer = () => {
    updateHandoffSource(registry, offerKey, () => ({ archiveOffer: true, projectId: proj.id }));
  };
  const hasOffer = () => offerKey in registry.get(handoffSourcesAtom);
  return { activate, archived, calls, hasOffer, offer, proj, registry };
});

/** Runs `effect` whose fake agent sleeps on the test clock. */
const settled = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(effect);
    yield* TestClock.adjust('1 second');
    return yield* Fiber.join(fiber);
  });

const withFakeTimers = Effect.acquireRelease(
  Effect.sync(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  }),
  () =>
    Effect.sync(() => {
      vi.useRealTimers();
    }),
);

describe('makeArchivedProjectCleanup', () => {
  it.effect('cleans an archived Project once and not again until it has an Active session again', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const cleanup = makeArchivedProjectCleanup(s.registry, () => undefined);
      assert.isTrue(yield* settled(cleanup.run(s.archived)));
      assert.deepStrictEqual(s.calls, ['close:a']);
      // Clean already: a later run leaves what appeared since alone.
      s.offer();
      assert.isTrue(yield* settled(cleanup.run(s.archived)));
      assert.isTrue(s.hasOffer());
      // An activation that landed after the cleanup makes the Project unclean again.
      s.activate('late');
      assert.isTrue(yield* settled(cleanup.run(s.archived)));
      assert.deepStrictEqual(s.calls, ['close:a', 'close:late']);
      assert.isFalse(s.hasOffer());
    }).pipe(Effect.scoped),
  );

  it.effect('reports a Project whose Deactivate failed as not clean, and tries it again', () =>
    Effect.gen(function* () {
      const s = yield* setup({ failClose: true });
      const cleanup = makeArchivedProjectCleanup(s.registry, () => undefined);
      assert.isFalse(yield* settled(cleanup.run(s.archived)));
      yield* installFakeAgent(s.calls, { duringClose: Effect.sleep('5 millis') });
      assert.isTrue(yield* settled(cleanup.run(s.archived)));
    }).pipe(Effect.scoped),
  );

  it.effect('a failed cleanup is rerun after the pause, up to the budget, and a clean report restores it', () =>
    Effect.gen(function* () {
      yield* withFakeTimers;
      const s = yield* setup();
      let reruns = 0;
      const cleanup = makeArchivedProjectCleanup(s.registry, () => {
        reruns += 1;
      });
      cleanup.report(false);
      vi.advanceTimersByTime(ARCHIVE_CLEANUP_RETRY_MS - 1);
      assert.strictEqual(reruns, 0);
      vi.advanceTimersByTime(1);
      assert.strictEqual(reruns, 1);
      for (let attempt = 0; attempt < 2 * ARCHIVE_CLEANUP_MAX_RETRIES; attempt += 1) {
        cleanup.report(false);
        vi.advanceTimersByTime(ARCHIVE_CLEANUP_RETRY_MS);
      }
      assert.strictEqual(reruns, ARCHIVE_CLEANUP_MAX_RETRIES);
      cleanup.report(true);
      cleanup.report(false);
      vi.advanceTimersByTime(ARCHIVE_CLEANUP_RETRY_MS);
      assert.strictEqual(reruns, ARCHIVE_CLEANUP_MAX_RETRIES + 1);
      for (let attempt = 0; attempt < 2 * ARCHIVE_CLEANUP_MAX_RETRIES; attempt += 1) {
        cleanup.report(false);
        vi.advanceTimersByTime(ARCHIVE_CLEANUP_RETRY_MS);
      }
      assert.strictEqual(reruns, 2 * ARCHIVE_CLEANUP_MAX_RETRIES);
      cleanup.resetRetries();
      cleanup.report(false);
      vi.advanceTimersByTime(ARCHIVE_CLEANUP_RETRY_MS);
      assert.strictEqual(reruns, 2 * ARCHIVE_CLEANUP_MAX_RETRIES + 1);
    }).pipe(Effect.scoped),
  );

  it.effect('one retry is pending at a time', () =>
    Effect.gen(function* () {
      yield* withFakeTimers;
      const s = yield* setup();
      let reruns = 0;
      const cleanup = makeArchivedProjectCleanup(s.registry, () => {
        reruns += 1;
      });
      cleanup.report(false);
      cleanup.report(false);
      vi.advanceTimersByTime(ARCHIVE_CLEANUP_RETRY_MS * 2);
      assert.strictEqual(reruns, 1);
    }).pipe(Effect.scoped),
  );

  it.effect('stop cancels the pending retry and ignores later reports', () =>
    Effect.gen(function* () {
      yield* withFakeTimers;
      const s = yield* setup();
      let reruns = 0;
      const cleanup = makeArchivedProjectCleanup(s.registry, () => {
        reruns += 1;
      });
      const stop = cleanup.start();
      cleanup.report(false);
      stop();
      cleanup.report(false);
      vi.advanceTimersByTime(ARCHIVE_CLEANUP_RETRY_MS * 2);
      assert.strictEqual(reruns, 0);
    }).pipe(Effect.scoped),
  );

  it.effect('an activation landing in an archived Project reruns the cleanup until stopped', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      let reruns = 0;
      const cleanup = makeArchivedProjectCleanup(s.registry, () => {
        reruns += 1;
      });
      assert.isTrue(yield* settled(cleanup.run(s.archived)));
      const stop = cleanup.start();
      s.activate('late');
      assert.strictEqual(reruns, 1);
      stop();
      s.activate('later');
      assert.strictEqual(reruns, 1);
    }).pipe(Effect.scoped),
  );

  it.effect('two instances do not share what they have cleaned', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const first = makeArchivedProjectCleanup(s.registry, () => undefined);
      const second = makeArchivedProjectCleanup(s.registry, () => undefined);
      assert.isTrue(yield* settled(first.run(s.archived)));
      s.offer();
      assert.isTrue(yield* settled(first.run(s.archived)));
      assert.isTrue(s.hasOffer());
      assert.isTrue(yield* settled(second.run(s.archived)));
      assert.isFalse(s.hasOffer());
    }).pipe(Effect.scoped),
  );
});
