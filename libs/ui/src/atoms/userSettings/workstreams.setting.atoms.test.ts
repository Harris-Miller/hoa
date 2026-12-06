import { assert, describe, it } from '@effect/vitest';

import { nestHandoffTargetsEnabled, workstreamsEnabled } from './userSettingsDocument.atoms.ts';

describe('workstreamsEnabled', () => {
  it('is off when unset or false, on only when true', () => {
    assert.isFalse(workstreamsEnabled({}));
    assert.isFalse(workstreamsEnabled({ workstreamsEnabled: false }));
    assert.isTrue(workstreamsEnabled({ workstreamsEnabled: true }));
  });
});

describe('nestHandoffTargetsEnabled', () => {
  it('is on when unset, off only when false', () => {
    assert.isTrue(nestHandoffTargetsEnabled({}));
    assert.isTrue(nestHandoffTargetsEnabled({ nestHandoffTargets: true }));
    assert.isFalse(nestHandoffTargetsEnabled({ nestHandoffTargets: false }));
  });
});
