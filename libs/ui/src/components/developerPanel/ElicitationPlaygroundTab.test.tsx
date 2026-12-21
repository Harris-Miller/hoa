// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

import {
  ELICITATION_SECTIONS,
  PERMISSION_SCENARIOS,
} from '../sessionChat/pendingInteractions/pendingInteractionScenarios.ts';
import { ElicitationPlaygroundTab } from './ElicitationPlaygroundTab.tsx';

vi.mock('../../hostRuntime.ts', () => ({ hostRunPromise: vi.fn(() => Promise.resolve()) }));
vi.mock('../../host/openChatLink.ts', () => ({ openChatLink: vi.fn((link: unknown) => link) }));

afterEach(cleanup);

describe('ElicitationPlaygroundTab', () => {
  it('renders a card for every scenario', () => {
    render(<ElicitationPlaygroundTab />);
    const titles = [...PERMISSION_SCENARIOS, ...ELICITATION_SECTIONS.flatMap(section => section.scenarios)].map(
      scenario => scenario.title,
    );
    for (const title of titles) {
      assert.isAtLeast(screen.getAllByText(title).length, 1, title);
    }
  });

  it('shows the permission response after a click', () => {
    render(<ElicitationPlaygroundTab />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Reject' })[0]);
    assert.isNotNull(screen.queryByText('session/request_permission response'));
  });
});
