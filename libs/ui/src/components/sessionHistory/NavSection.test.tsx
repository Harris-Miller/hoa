// @vitest-environment happy-dom
import { assert, it } from '@effect/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach } from 'vitest';

import { NavSection } from './NavSection.tsx';

afterEach(cleanup);

const Harness = () => {
  const [expanded, setExpanded] = useState(true);
  return (
    <NavSection
      actions={<button type="button">Create</button>}
      expanded={expanded}
      heading="Project"
      icon={null}
      onExpandedChange={setExpanded}
    >
      <p>Session row</p>
    </NavSection>
  );
};

it('the heading collapses and expands the section; its actions stay separate buttons', () => {
  render(<Harness />);
  assert.isNotNull(screen.queryByText('Session row'));
  const heading = screen.getByRole('button', { name: 'Project' });
  assert.strictEqual(heading.getAttribute('aria-expanded'), 'true');
  fireEvent.click(heading);
  assert.isNull(screen.queryByText('Session row'));
  assert.strictEqual(screen.getByRole('button', { name: 'Project' }).getAttribute('aria-expanded'), 'false');
  // Using an action neither toggles the section nor is nested in the heading button.
  fireEvent.click(screen.getByRole('button', { name: 'Create' }));
  assert.strictEqual(screen.getByRole('button', { name: 'Project' }).getAttribute('aria-expanded'), 'false');
  assert.isFalse(heading.contains(screen.getByRole('button', { name: 'Create' })));
  fireEvent.click(screen.getByRole('button', { name: 'Project' }));
  assert.isNotNull(screen.queryByText('Session row'));
});
