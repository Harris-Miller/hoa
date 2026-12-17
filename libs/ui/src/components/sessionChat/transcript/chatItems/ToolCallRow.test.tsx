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

  it('opens a failed call on its output so the error is the first thing read', () => {
    renderRow({ resultText: 'error TS2322', status: 'failed' });
    assert.strictEqual(screen.getByRole('button').getAttribute('aria-expanded'), 'true');
    assert.isNotNull(screen.getByText('error TS2322'));
  });

  it('opens a running call once its output arrives, and the reader can fold it', () => {
    const { rerender } = renderRow({ resultText: undefined, status: 'in_progress' });
    assert.strictEqual(screen.getByRole('button').getAttribute('aria-expanded'), 'false');
    rerender(
      <ToolCallRow
        command="pnpm test"
        renderLink={() => null}
        resultText="PASS a.test.ts"
        status="in_progress"
        title={[{ text: 'Run tests' }]}
        toolKind="execute"
      />,
    );
    const toggle = screen.getByRole('button');
    assert.strictEqual(toggle.getAttribute('aria-expanded'), 'true');
    fireEvent.click(toggle);
    assert.strictEqual(toggle.getAttribute('aria-expanded'), 'false');
  });

  it('shows the command as a code block and the result as Markdown', () => {
    renderRow({ resultText: 'Found **two** files', status: 'failed' });
    assert.strictEqual(document.querySelectorAll('[data-slot="code-block"]').length, 1);
    assert.isNotNull(screen.getByText('$ ls -la'));
    assert.strictEqual(screen.getByText('two').tagName, 'STRONG');
  });

  it('renders result links as functional chat links, not plain text', () => {
    renderRow({ resultText: 'See [the docs](https://example.com/docs)', status: 'failed' });
    const link = screen.getByText('the docs');
    assert.strictEqual(link.getAttribute('role'), 'link');
    assert.strictEqual(link.getAttribute('tabindex'), '0');
  });

  it('is never expandable as a preview or when there is nothing to show', () => {
    const { unmount } = renderRow({ preview: true });
    assert.isNull(screen.queryByRole('button'));
    unmount();
    renderRow({ command: undefined, resultText: undefined });
    assert.isNull(screen.queryByRole('button'));
  });
});
