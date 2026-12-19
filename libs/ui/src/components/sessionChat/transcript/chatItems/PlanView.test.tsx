// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach } from 'vitest';

import { PlanView } from './PlanView.tsx';

afterEach(cleanup);

describe('PlanView', () => {
  it('renders entries with status and priority', () => {
    render(
      <PlanView
        item={{
          entries: [
            { content: 'Write code', priority: 'high', status: 'in_progress' },
            { content: 'Ship it', status: 'pending' },
          ],
          id: 'p1',
          kind: 'plan',
        }}
      />,
    );
    assert.isNotNull(screen.queryByText('Plan'));
    assert.isNotNull(screen.queryByText('Write code'));
    assert.isNotNull(screen.queryByText('Ship it'));
    assert.isNotNull(screen.queryByText('in_progress'));
    assert.isNotNull(screen.queryByText('high'));
    assert.isNotNull(screen.queryByText('pending'));
  });

  it('marks each entry with its status for styling', () => {
    const { container } = render(
      <PlanView
        item={{
          entries: [
            { content: 'Done thing', status: 'completed' },
            { content: 'Broken thing', status: 'failed' },
          ],
          id: 'p2',
          kind: 'plan',
        }}
      />,
    );
    const lines = container.querySelectorAll('[data-slot="trace-line"]');
    assert.strictEqual(lines[0]?.getAttribute('data-status'), null);
    assert.strictEqual(lines[1]?.getAttribute('data-status'), 'error');
    assert.isNotNull(screen.queryByText('completed'));
    assert.isNotNull(screen.queryByText('failed'));
  });
});
