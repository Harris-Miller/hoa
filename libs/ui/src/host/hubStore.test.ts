import { assert, describe, it } from '@effect/vitest';
import { Effect, Exit } from 'effect';

import { installTestHubStore } from './hubStore.testing.ts';
import { hubStore, hubStoreConnected, onHubStoreEvent } from './hubStore.ts';
import type { HubStoreEvent } from './hubStore.ts';

const directory = (cwd: string) => ({ _tag: 'directory', additionalDirectories: [], cwd, name: 'App' }) as const;

describe('Hub store connection', () => {
  it.effect('every request fails with StoreNotReady while no hub store is installed', () =>
    Effect.gen(function* () {
      assert.isFalse(hubStoreConnected());
      const exit = yield* Effect.exit(hubStore.listProjects({}));
      assert.isTrue(Exit.isFailure(exit));
      const failure = Exit.isFailure(exit) ? exit.cause.reasons.find(reason => reason._tag === 'Fail') : undefined;
      assert.strictEqual(failure?._tag === 'Fail' ? failure.error._tag : undefined, 'StoreNotReady');
    }),
  );

  it.effect(
    'routes requests to the installed store, announces the connection, and publishes changes after the response',
    () =>
      Effect.gen(function* () {
        const events: HubStoreEvent[] = [];
        const unsubscribe = onHubStoreEvent(event => {
          events.push(event);
        });
        yield* Effect.addFinalizer(() => Effect.sync(unsubscribe));
        yield* installTestHubStore();
        assert.deepStrictEqual(events, [{ _tag: 'connected' }]);

        const project = yield* hubStore.createProject(directory('/work/app'));
        assert.deepStrictEqual(events, [{ _tag: 'connected' }]);
        yield* Effect.promise(() => Promise.resolve());

        assert.deepStrictEqual(events.slice(1), [{ _tag: 'changed', change: { ids: [project.id], kind: 'projects' } }]);
        assert.deepStrictEqual(
          (yield* hubStore.listProjects({})).map(listed => listed.id),
          [project.id],
        );
      }).pipe(Effect.scoped),
  );

  it.effect('closing the scope uninstalls the store again', () =>
    Effect.gen(function* () {
      yield* Effect.scoped(installTestHubStore());
      assert.isFalse(hubStoreConnected());
    }),
  );
});
