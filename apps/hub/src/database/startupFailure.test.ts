import { assert, describe, it } from '@effect/vitest';
import { ConnectionError, LockTimeoutError, SqlError, UnknownError } from 'effect/sql/SqlError';

import { classifyOpenFailure } from './startupFailure.ts';

const unknown = (errcode?: number) =>
  new SqlError({
    reason: new UnknownError({ cause: errcode === undefined ? new Error('boom') : { errcode }, message: 'x' }),
  });

describe('classifyOpenFailure', () => {
  it('maps corruption codes (including extended ones) to database-damaged', () => {
    assert.strictEqual(classifyOpenFailure(unknown(11)).code, 'database-damaged');
    assert.strictEqual(classifyOpenFailure(unknown(26)).code, 'database-damaged');
    assert.strictEqual(classifyOpenFailure(unknown(267)).code, 'database-damaged');
  });

  it('maps read-only, disk-full, io and permission codes to home-unwritable, never database-damaged', () => {
    for (const code of [3, 8, 10, 13, 14, 778]) {
      assert.strictEqual(classifyOpenFailure(unknown(code)).code, 'home-unwritable', `errcode ${code}`);
    }
    const connection = new SqlError({ reason: new ConnectionError({ cause: new Error('x'), message: 'x' }) });
    assert.strictEqual(classifyOpenFailure(connection).code, 'home-unwritable');
  });

  it('maps a lock timeout to database-in-use', () => {
    const locked = new SqlError({ reason: new LockTimeoutError({ cause: new Error('x'), message: 'x' }) });
    assert.strictEqual(classifyOpenFailure(locked).code, 'database-in-use');
  });

  it('maps anything unrecognised to database-unavailable, not database-damaged', () => {
    assert.strictEqual(classifyOpenFailure(unknown()).code, 'database-unavailable');
    assert.strictEqual(classifyOpenFailure(unknown(1)).code, 'database-unavailable');
  });
});
