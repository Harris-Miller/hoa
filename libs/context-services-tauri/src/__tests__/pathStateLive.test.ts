import { assert, describe, it } from '@effect/vitest';
import { PathState } from '@lib/context-services';
import { invoke } from '@tauri-apps/api/core';
import { Effect } from 'effect';
import { beforeEach, vi } from 'vitest';

import { PathStateLive } from '../PathStateLive.ts';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const mockedInvoke = vi.mocked(invoke);

beforeEach(() => {
  mockedInvoke.mockReset();
});

const stateOf = (path: string) =>
  Effect.gen(function* () {
    return yield* (yield* PathState).stateOf(path);
  }).pipe(Effect.provide(PathStateLive));

describe('PathStateLive', () => {
  it.effect('asks the path_state command and passes its answer through', () =>
    Effect.gen(function* () {
      mockedInvoke
        .mockResolvedValueOnce('present')
        .mockResolvedValueOnce('absent')
        .mockResolvedValueOnce('inaccessible');
      assert.strictEqual(yield* stateOf('/a'), 'present');
      assert.strictEqual(yield* stateOf('/b'), 'absent');
      assert.strictEqual(yield* stateOf('/c'), 'inaccessible');
      assert.deepStrictEqual(mockedInvoke.mock.calls[0], ['path_state', { path: '/a' }]);
    }),
  );

  it.effect('a failed invoke or an unknown answer is inaccessible, never absent', () =>
    Effect.gen(function* () {
      mockedInvoke.mockRejectedValueOnce(new Error('command path_state not allowed'));
      assert.strictEqual(yield* stateOf('/a'), 'inaccessible');
      mockedInvoke.mockResolvedValueOnce('nope');
      assert.strictEqual(yield* stateOf('/b'), 'inaccessible');
    }),
  );
});
