import { assert, describe, it } from '@effect/vitest';

import { alpha, darken, lighten } from './colorMath.ts';

describe('colorMath', () => {
  it('alpha sets the alpha channel of hex and rgb colors', () => {
    assert.strictEqual(alpha('#808080', 0.32), 'rgba(128, 128, 128, 0.32)');
    assert.strictEqual(alpha('#80808040', 0.5), 'rgba(128, 128, 128, 0.5)');
    assert.strictEqual(alpha('rgb(1, 2, 3)', 0.1), 'rgba(1, 2, 3, 0.1)');
    assert.strictEqual(alpha('#fff', 0.14), 'rgba(255, 255, 255, 0.14)');
  });

  it('darken scales channels toward black and lighten toward white', () => {
    assert.strictEqual(darken('#0e639c', 0.2), 'rgb(11, 79, 124)');
    assert.strictEqual(lighten('#000000', 0.2), 'rgb(51, 51, 51)');
  });

  it('returns unparseable input unchanged', () => {
    assert.strictEqual(darken('var(--x)', 0.2), 'var(--x)');
    assert.strictEqual(alpha('oklch(0.5 0.1 20)', 0.2), 'oklch(0.5 0.1 20)');
  });
});
