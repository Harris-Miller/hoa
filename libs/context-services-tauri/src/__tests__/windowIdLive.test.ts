import { assert, describe, it } from '@effect/vitest';
import { WindowId } from '@lib/context-services';
import { Effect } from 'effect';
import { vi } from 'vitest';

import { WindowIdLive } from '../WindowIdLive.ts';

const windowId = Effect.gen(function* () {
  return yield* WindowId;
}).pipe(Effect.provide(WindowIdLive, { local: true }));

describe('WindowIdLive', () => {
  it.effect('keeps the same ID across page loads through sessionStorage', () =>
    Effect.gen(function* () {
      const stored = new Map<string, string>();
      vi.stubGlobal('sessionStorage', {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => stored.set(key, value),
      });
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllGlobals()));
      const first = yield* windowId;
      assert.strictEqual(yield* windowId, first);
      assert.strictEqual(stored.get('hoa.windowId'), first);
    }),
  );
});
