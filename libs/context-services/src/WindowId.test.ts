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

  it('replaces a stored value that is not an id, and survives storage that throws', () => {
    const saved: string[] = [];
    const id = persistedWindowId({ load: () => 'junk', save: next => saved.push(next) });
    assert.deepStrictEqual(saved, [id]);
    const broken = () => {
      throw new Error('denied');
    };
    assert.match(persistedWindowId({ load: broken, save: broken }), /^[\da-f-]{36}$/);
  });
});
