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

const renderThought = (running?: boolean) =>
  render(
    <ul>
      <AgentThoughtView running={running} text="Checking **callers** first" />
    </ul>,
  );

describe('AgentThoughtView', () => {
  it('folds a finished thought to a Thought line and reveals the text on disclosure', () => {
    renderThought();
    assert.isNotNull(screen.getByText('Thought'));
    assert.isNull(screen.queryByText('callers'));
    const toggle = screen.getByRole('button');
    assert.strictEqual(toggle.getAttribute('aria-expanded'), 'false');
    fireEvent.click(toggle);
    assert.strictEqual(toggle.getAttribute('aria-expanded'), 'true');
    assert.isNotNull(screen.getByText('callers'));
  });

  it('shows Thinking and stays open while running, then folds when it stops', () => {
    const { rerender } = renderThought(true);
    assert.isNotNull(screen.getByText('Thinking'));
    assert.strictEqual(screen.getByRole('button').getAttribute('aria-expanded'), 'true');
    rerender(
      <ul>
        <AgentThoughtView running={false} text="Checking **callers** first" />
      </ul>,
    );
    assert.isNotNull(screen.getByText('Thought'));
    assert.strictEqual(screen.getByRole('button').getAttribute('aria-expanded'), 'false');
  });

  it("keeps the reader's choice when the running state changes", () => {
    const { rerender } = renderThought(true);
    fireEvent.click(screen.getByRole('button'));
    assert.strictEqual(screen.getByRole('button').getAttribute('aria-expanded'), 'false');
    rerender(
      <ul>
        <AgentThoughtView running text="Checking **callers** first more" />
      </ul>,
    );
    assert.strictEqual(screen.getByRole('button').getAttribute('aria-expanded'), 'false');
  });

  it('is a plain line with no disclosure before any text arrives', () => {
    render(
      <ul>
        <AgentThoughtView running text="" />
      </ul>,
    );
    assert.isNotNull(screen.getByText('Thinking'));
    assert.isNull(screen.queryByRole('button'));
  });
});
