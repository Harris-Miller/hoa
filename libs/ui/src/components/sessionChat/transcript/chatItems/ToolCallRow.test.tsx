// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach } from 'vitest';

import { mockHostLayer } from '../../../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../../../createHostRuntime.ts';
import { bindHostRuntime } from '../../../../hostRuntime.ts';

bindHostRuntime(createHostRuntime(mockHostLayer));
const { ToolCallRow } = await import('./ToolCallRow.tsx');

afterEach(cleanup);

const renderRow = (props: Partial<Parameters<typeof import('./ToolCallRow.tsx').ToolCallRow>[0]> = {}) =>
  render(
    <ToolCallRow
      command="ls -la"
      renderLink={segment => <span data-testid="title-link">{segment.text}</span>}
      resultText="total 0"
      status="completed"
      title={[{ text: 'Read ' }, { href: '/a/b.ts', text: 'b.ts' }]}
      toolKind="read"
      {...props}
    />,
  );

describe('ToolCallRow', () => {
  it('keeps the result unmounted until the row is disclosed, then unmounts it again', () => {
    renderRow();
    assert.isNull(screen.queryByText('total 0'));
    const toggle = screen.getByRole('button');
    assert.strictEqual(toggle.getAttribute('aria-expanded'), 'false');
    fireEvent.click(toggle);
    assert.strictEqual(toggle.getAttribute('aria-expanded'), 'true');
    assert.isNotNull(screen.getByText('total 0'));
    fireEvent.click(toggle);
    assert.strictEqual(toggle.getAttribute('aria-expanded'), 'false');
  });

  it('renders title links through renderLink and shows status only when not completed', () => {
    const { rerender } = renderRow();
    assert.strictEqual(screen.getByTestId('title-link').textContent, 'b.ts');
    assert.isNull(screen.queryByText('completed'));
    rerender(
      <ToolCallRow
        renderLink={() => null}
        resultText="x"
        status="failed"
        title={[{ text: 'Run' }]}
        toolKind="execute"
      />,
    );
    assert.isNotNull(screen.getByText('failed'));
  });

  it('is never expandable as a preview or when there is nothing to show', () => {
    const { unmount } = renderRow({ preview: true });
    assert.isNull(screen.queryByRole('button'));
    unmount();
    renderRow({ command: undefined, resultText: undefined });
    assert.isNull(screen.queryByRole('button'));
  });
});
