import { assert, describe, it } from '@effect/vitest';

import { reachedConfigRestoreNotices, restoreConfigValues } from './configOptionIndexUi.ts';

describe('restoreConfigValues', () => {
  it('restores hidden choices and falls back for unavailable values without restoring modes', () => {
    const options = [
      {
        id: 'model',
        name: 'Model',
        type: 'select' as const,
        currentValue: 'b',
        recommendedValue: 'b',
        choices: [
          { id: 'a', name: 'A' },
          { id: 'b', name: 'B' },
        ],
      },
      {
        id: 'effort',
        name: 'Effort',
        type: 'select' as const,
        currentValue: 'low',
        choices: [{ id: 'low', name: 'Low' }],
      },
      { id: 'mode', name: 'Mode', type: 'boolean' as const, currentValue: false, category: 'mode' },
    ];
    assert.deepStrictEqual(restoreConfigValues(options, { model: 'a' }, []), { values: { model: 'a' }, notices: [] });
    assert.deepStrictEqual(restoreConfigValues(options, { model: 'a', effort: 'high', mode: true }, ['a']), {
      values: { model: 'b', effort: 'low' },
      notices: ['Model is no longer available; using B', 'Effort is no longer available; using Low'],
    });
  });
  it('only reports fallback values reached after a partial apply', () => {
    const options = [
      {
        id: 'first',
        name: 'First',
        type: 'select' as const,
        currentValue: 'old',
        recommendedValue: 'new',
        choices: [
          { id: 'old', name: 'Old' },
          { id: 'new', name: 'New' },
        ],
      },
      {
        id: 'second',
        name: 'Second',
        type: 'select' as const,
        currentValue: 'old',
        recommendedValue: 'new',
        choices: [
          { id: 'old', name: 'Old' },
          { id: 'new', name: 'New' },
        ],
      },
    ];
    assert.deepStrictEqual(
      reachedConfigRestoreNotices(options, options, { first: 'missing', second: 'missing' }, [], 'first'),
      ['First is no longer available; using Old'],
    );
  });
});
