/**
 * The in-memory fake of the Hub store for tests: the hub's real store service over an in-memory SQLite database (same
 * transactions, uniqueness, revisions and typed errors), installed as the live store. Change notifications are published
 * after the request returns, as the hub does, and `reconnect` replays the connect event readers resync on.
 */
import { makeTestHubStore } from '@apps/hub/testing';
import type { TestHubStore } from '@apps/hub/testing';
import { STORE_OP_NAMES } from '@lib/orchestration/protocol';
import type { StoreApi } from '@lib/orchestration/protocol';
import { Effect } from 'effect';
import type { Scope } from 'effect';

import { emitHubStoreChange, installHubStore } from './hubStore.ts';

export type TestHub = TestHubStore & {
  /** The connection drops and comes back: readers get the `connected` event again. */
  readonly reconnect: Effect.Effect<void, never, Scope.Scope>;
};

/** Installs a fresh in-memory Hub store for the current Scope. */
export const installTestHubStore = Effect.fnUntraced(function* (): Effect.fn.Return<TestHub, never, Scope.Scope> {
  const hub = yield* makeTestHubStore();
  let flushed = 0;
  const flush = () => {
    const pending = hub.changes.slice(flushed);
    flushed = hub.changes.length;
    for (const change of pending) {
      emitHubStoreChange(change);
    }
  };
  const api = Object.fromEntries(
    STORE_OP_NAMES.map(name => [
      name,
      (input: never) =>
        (hub.store[name] as (input: never) => Effect.Effect<unknown, unknown>)(input).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              queueMicrotask(flush);
            }),
          ),
        ),
    ]),
  ) as unknown as StoreApi;
  yield* installHubStore(api);
  return { ...hub, reconnect: installHubStore(api) };
});
