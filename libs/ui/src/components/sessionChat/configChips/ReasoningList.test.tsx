// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest';
import type { NormalizedSelectConfigOption } from '@lib/orchestration/harness/acpSessionBootstrap';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach } from 'vitest';

import { ReasoningList } from './ReasoningList.tsx';

afterEach(cleanup);

const effort = (currentValue: string | undefined): NormalizedSelectConfigOption => ({
  choices: ['low', 'high'].map(id => ({ id, name: id })),
  currentValue,
  id: 'effort',
  name: 'effort',
  type: 'select',
});

const tabStops = () =>
  screen
    .getAllByRole('option')
    .filter(o => o.tabIndex === 0)
    .map(o => o.textContent);

describe('ReasoningList tab stop', () => {
  it('uses the selected row', () => {
    render(<ReasoningList effort={effort('high')} onChange={() => undefined} />);
    assert.deepStrictEqual(tabStops(), ['high']);
  });

  it.each([[undefined], ['bogus']])('falls back to the first row when currentValue is %s', value => {
    render(<ReasoningList effort={effort(value)} onChange={() => undefined} />);
    assert.deepStrictEqual(tabStops(), ['low']);
    const [first, second] = screen.getAllByRole('option');
    first?.focus();
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    assert.strictEqual(document.activeElement, second);
  });
});
