import { assert, describe, it } from '@effect/vitest';

import { persistedWindowId } from './WindowId.ts';

describe('persistedWindowId', () => {
  it('returns the same id after a reload, and a different one for another window', () => {
    const window = () => {
      let saved: string | undefined;
      return {
        load: () => saved,
        save: (id: string) => {
          saved = id;
        },
      };
    };
    const first = window();
    const id = persistedWindowId(first);
    assert.strictEqual(persistedWindowId(first), id);
    assert.notStrictEqual(persistedWindowId(window()), id);
  });
});
