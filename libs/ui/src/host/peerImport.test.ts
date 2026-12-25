import { assert, describe, it } from '@effect/vitest';
import type { PeerImportResult, StoreApi } from '@lib/orchestration/protocol';
import { Effect, Fiber } from 'effect';

import { makeRecordingAnalytics, summarize } from '../analytics/recordingAnalytics.testing.ts';
import { installHubStore } from './hubStore.ts';
import { importFromDev, makeDevAutoPull, retryLegacyBranchImports } from './peerImport.ts';

const imported: PeerImportResult = {
  _tag: 'imported',
  linksAdded: 4,
  projectsAdded: 1,
  sessionsAdded: 2,
  sessionsSkippedExisting: 0,
  sessionsSkippedRemoved: 0,
  source: 'dev',
  sourceState: 'stopped',
  workstreamsAdded: 3,
};

const fakeStore = (result: PeerImportResult) => {
  let calls = 0;
  const api = {
    importFromPeer: () =>
      Effect.sync(() => {
        calls += 1;
        return result;
      }),
  } as unknown as StoreApi;
  return { api, calls: () => calls };
};

describe('cross-home import', () => {
  it.effect('a successful user import captures counts only', () => {
    const recording = makeRecordingAnalytics();
    return Effect.gen(function* () {
      yield* installHubStore(fakeStore(imported).api);
      yield* importFromDev;
      assert.deepStrictEqual(summarize(recording.events), [
        { name: 'dev_history_imported', properties: { projects_added: 1, sessions_added: 2, workstreams_added: 3 } },
      ]);
    }).pipe(Effect.scoped, Effect.provide(recording.layer));
  });

  it.effect('an unavailable source captures nothing', () => {
    const recording = makeRecordingAnalytics();
    return Effect.gen(function* () {
      yield* installHubStore(fakeStore({ _tag: 'unavailable', code: 'source-busy', source: 'dev' }).api);
      yield* importFromDev;
      assert.lengthOf(recording.events, 0);
    }).pipe(Effect.scoped, Effect.provide(recording.layer));
  });

  it.effect('a retry of the legacy imports is captured without properties', () => {
    const recording = makeRecordingAnalytics();
    return Effect.gen(function* () {
      const api = { retryLegacyBranchImports: () => Effect.succeed({ entries: [] }) };
      yield* installHubStore(api as unknown as StoreApi);
      yield* retryLegacyBranchImports;
      assert.deepStrictEqual(
        recording.events.map(event => event.name),
        ['legacy_imports_retried'],
      );
    }).pipe(Effect.scoped, Effect.provide(recording.layer));
  });

  it.effect('the dev pull waits for the hub, runs once per launch and never in production', () =>
    Effect.gen(function* () {
      const store = fakeStore(imported);
      const pull = makeDevAutoPull('dev');
      const waiting = yield* Effect.forkChild(pull, { startImmediately: true });
      assert.strictEqual(store.calls(), 0);
      yield* installHubStore(store.api);
      yield* Fiber.join(waiting);
      yield* pull;
      yield* installHubStore(store.api);
      assert.strictEqual(store.calls(), 1);
      yield* makeDevAutoPull('prod');
      assert.strictEqual(store.calls(), 1);
    }).pipe(Effect.scoped),
  );
});
