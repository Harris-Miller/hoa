// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach } from 'vitest';

import { WorkstreamDialog } from './WorkstreamDialog.tsx';

afterEach(cleanup);

describe('WorkstreamDialog', () => {
  it('creates with a trimmed name and stays disabled while empty', () => {
    const names: string[] = [];
    render(<WorkstreamDialog onClose={() => undefined} onSubmit={name => names.push(name)} />);
    assert.isTrue(screen.getByRole<HTMLButtonElement>('button', { name: 'Create' }).disabled);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: '  Billing ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    assert.deepStrictEqual(names, ['Billing']);
  });

  it('cancel closes without submitting', () => {
    let closed = 0;
    const names: string[] = [];
    render(
      <WorkstreamDialog
        onClose={() => {
          closed += 1;
        }}
        onSubmit={name => names.push(name)}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    assert.strictEqual(closed, 1);
    assert.deepStrictEqual(names, []);
  });
});
