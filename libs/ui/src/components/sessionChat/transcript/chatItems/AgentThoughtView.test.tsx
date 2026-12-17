// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach } from 'vitest';

import { mockHostLayer } from '../../../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../../../createHostRuntime.ts';
import { bindHostRuntime } from '../../../../hostRuntime.ts';

bindHostRuntime(createHostRuntime(mockHostLayer));
const { AgentThoughtView } = await import('./AgentThoughtView.tsx');

afterEach(cleanup);

const renderThought = (props: { running?: boolean; text?: string } = {}) =>
  render(
    <ul>
      <AgentThoughtView text="Checking **callers** first" {...props} />
    </ul>,
  );

const lineStatus = () => document.querySelector('[data-slot="trace-line"]')?.getAttribute('data-status');

describe('AgentThoughtView', () => {
  it('is collapsed to the thought text as its title, then Thought with the full text when expanded', () => {
    renderThought({ text: 'Checking callers first\n\nThen the tests' });
    const toggle = screen.getByRole('button');
    assert.strictEqual(toggle.getAttribute('aria-expanded'), 'false');
    assert.isNotNull(screen.getByText('Checking callers first'));
    assert.isNull(screen.queryByText('Thought'));
    assert.isNull(screen.queryByText('Then the tests'));
    fireEvent.click(toggle);
    assert.strictEqual(toggle.getAttribute('aria-expanded'), 'true');
    assert.isNotNull(screen.getByText('Thought'));
    assert.isNull(screen.queryByText('Checking callers first', { selector: '[data-slot="trace-title"]' }));
    assert.isNotNull(screen.getByText('Then the tests'));
  });

  it('marks the line running while thinking and titles it Thinking once expanded', () => {
    const { rerender } = renderThought({ running: true });
    assert.strictEqual(lineStatus(), 'running');
    assert.isNull(document.querySelector('.animate-spin'));
    fireEvent.click(screen.getByRole('button'));
    assert.isNotNull(screen.getByText('Thinking'));
    rerender(
      <ul>
        <AgentThoughtView running={false} text="Checking **callers** first" />
      </ul>,
    );
    assert.isNotNull(screen.getByText('Thought'));
    assert.isNull(lineStatus());
  });

  it('is a plain line before any text arrives', () => {
    renderThought({ running: true, text: '' });
    assert.isNotNull(screen.getByText('Thinking'));
    assert.isNull(screen.queryByRole('button'));
  });
});
