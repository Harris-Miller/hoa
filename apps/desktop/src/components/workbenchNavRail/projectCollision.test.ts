import { assert, describe, it } from '@effect/vitest';

import { collisionOf } from './projectCollision.ts';

describe('collisionOf', () => {
  it('reads a ProjectCollision error', () => {
    assert.deepStrictEqual(collisionOf({ _tag: 'ProjectCollision', archived: true, existingProjectId: 'p1' }), {
      archived: true,
      existingProjectId: 'p1',
    });
  });

  it('is undefined, never a throw, for null, undefined and primitives', () => {
    for (const error of [null, undefined, 'boom', 42, true]) {
      assert.isUndefined(collisionOf(error));
    }
  });

  it('is undefined for other errors and malformed collisions', () => {
    assert.isUndefined(collisionOf(new Error('x')));
    assert.isUndefined(collisionOf({ _tag: 'Other', archived: false, existingProjectId: 'p1' }));
    assert.isUndefined(collisionOf({ _tag: 'ProjectCollision', archived: 'no', existingProjectId: 'p1' }));
    assert.isUndefined(collisionOf({ _tag: 'ProjectCollision', archived: false }));
  });
});
