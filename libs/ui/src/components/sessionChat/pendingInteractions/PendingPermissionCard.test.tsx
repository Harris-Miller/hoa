// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

import { PERMISSION_SCENARIOS, permissionRequest } from './pendingInteractionScenarios.ts';
import { PendingPermissionCard } from './PendingPermissionCard.tsx';
import { WaitingCount } from './WaitingCount.tsx';

afterEach(cleanup);

describe('PendingPermissionCard', () => {
  it('shows the agent and tool title, and answers with the clicked option id', () => {
    const onSelect = vi.fn();
    render(
      <PendingPermissionCard
        agentTitle="Claude"
        onSelect={onSelect}
        request={permissionRequest('Run tests', [
          { kind: 'allow_once', name: 'Allow once' },
          { kind: 'reject_once', name: 'Reject' },
        ])}
      />,
    );
    assert.isNotNull(screen.queryByText('Claude needs permission'));
    assert.isNotNull(screen.queryByText('Run tests'));
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    assert.deepStrictEqual(onSelect.mock.calls, [['option-1']]);
  });

  it('keeps the agent order and marks only the first allow_once as the default', () => {
    render(<PendingPermissionCard agentTitle="Claude" onSelect={vi.fn()} request={PERMISSION_SCENARIOS[0].request} />);
    const buttons = screen.getAllByRole('button');
    assert.deepStrictEqual(
      buttons.map(button => button.textContent),
      ['Allow once', 'Always allow', 'Reject', 'Always reject'],
    );
    assert.deepStrictEqual(
      buttons.map(button => button.getAttribute('data-variant')),
      ['default', 'outline', 'ghost', 'ghost'],
    );
  });

  it('falls back to the tool call id without a title', () => {
    render(
      <PendingPermissionCard
        agentTitle="Claude"
        onSelect={vi.fn()}
        request={permissionRequest(undefined, [{ kind: 'allow_once', name: 'Allow' }])}
      />,
    );
    assert.isNotNull(screen.queryByText('Tool call call-1'));
  });
});

describe('WaitingCount', () => {
  it('renders nothing for zero and the count otherwise', () => {
    const { container, rerender } = render(<WaitingCount count={0} />);
    assert.strictEqual(container.innerHTML, '');
    rerender(<WaitingCount count={3} />);
    assert.isNotNull(screen.queryByText('3 more waiting'));
  });
});
