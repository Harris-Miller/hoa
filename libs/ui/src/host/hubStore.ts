/**
 * The Hub store as the Harness sees it: the hub's typed requests (`@lib/hub/protocol` `StoreApi`) behind the live hub
 * connection, plus its change notifications. Module state, like `hubConnection.ts`: the real transport (`hubClient.ts`) and
 * the in-memory fake (`hubStore.testing.ts`) both go through {@link installHubStore}, so atoms never know which they have.
 *
 * The hub is required: with no connection every request fails with `StoreNotReady` (the blocking "HOA state unavailable"
 * screen explains why). A (re)connect emits `connected` so every reader does a full resync.
 */
import { STORE_OP_NAMES, StoreNotReady } from '@lib/hub/protocol';
import type { StoreApi, StoreChange, StoreError, StoreInput, StoreOpName, StoreOutput } from '@lib/hub/protocol';
import { Effect } from 'effect';
import type { Duration, Scope } from 'effect';

import { awaitHubSettled } from './hubConnection.ts';

export type HubStoreEvent =
  | { readonly _tag: 'changed'; readonly change: StoreChange }
  /** The store connection is (re)installed: reread everything, notifications in between were missed. */
  | { readonly _tag: 'connected' };

let current: StoreApi | undefined;
const listeners = new Set<(event: HubStoreEvent) => void>();

/** Subscribe to change notifications and (re)connects; returns the unsubscribe. */
export const onHubStoreEvent = (listener: (event: HubStoreEvent) => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Used by the transport on each `storeChanged` frame. */
export const emitHubStoreChange = (change: StoreChange): void => {
  for (const listener of listeners) {
    listener({ _tag: 'changed', change });
  }
};

/** Make `api` the live store until the current Scope closes; announces the connection so readers resync. */
export const installHubStore = (api: StoreApi): Effect.Effect<void, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => {
      current = api;
      for (const listener of listeners) {
        listener({ _tag: 'connected' });
      }
    }),
    () =>
      Effect.sync(() => {
        if (current === api) {
          current = undefined;
        }
      }),
  );

/** Whether a store connection is installed right now. */
export const hubStoreConnected = (): boolean => current !== undefined;

const call = <Name extends StoreOpName>(
  name: Name,
  input: StoreInput<Name>,
): Effect.Effect<StoreOutput<Name>, StoreError> =>
  Effect.suspend(() => {
    const api = current;
    return api === undefined ? Effect.fail(new StoreNotReady({})) : api[name](input);
  });

/** Every request, routed to the live connection (or failing with `StoreNotReady`). */
export const hubStore: StoreApi = Object.fromEntries(
  STORE_OP_NAMES.map(name => [name, (input: never) => call(name, input)]),
) as unknown as StoreApi;

/** Waits (at most `timeout`) for a connection to settle, for callers that run at startup racing the hub client's first connect. */
export const awaitHubStore = (timeout: Duration.Input): Effect.Effect<StoreApi> =>
  awaitHubSettled(timeout).pipe(Effect.as(hubStore));
