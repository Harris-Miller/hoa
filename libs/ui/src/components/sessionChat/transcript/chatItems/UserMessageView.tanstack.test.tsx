// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, describe, it } from '@effect/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AsyncResult, AtomRegistry } from 'effect/reactivity';
import { afterEach } from 'vitest';

import { mockHostLayer } from '../../../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../../../createHostRuntime.ts';
import { bindHostRuntime } from '../../../../hostRuntime.ts';
import { fsMentionMarkdownLink } from '../../composer/menu/mentionMarkdown.ts';
import type { ChatItemOf } from './chatItemOf.ts';

bindHostRuntime(createHostRuntime(mockHostLayer));
const { UserMessageView } = await import('./UserMessageView.tsx');
const { userSettingsDocumentAtom } = await import('../../../../atoms/userSettings/userSettingsDocument.atoms.ts');

afterEach(cleanup);

const mount = (renderer: 'default' | 'tanstack', text: string, registry = AtomRegistry.make()) => {
  registry.set(userSettingsDocumentAtom, AsyncResult.success({ chatMarkdownRenderer: renderer }));
  const item: ChatItemOf<'user_message'> = { id: 'u1', kind: 'user_message', text };
  return {
    registry,
    ...render(
      <RegistryContext.Provider value={registry}>
        <UserMessageView availableCommands={[{ isSkill: false, name: 'review' }]} item={item} />
      </RegistryContext.Provider>,
    ),
  };
};

describe('UserMessageView with the TanStack renderer', () => {
  it('renders standard Markdown: lists and headings, no chips', () => {
    const { container } = mount(
      'tanstack',
      '# Title\n\n- x\n- y\n\nrun /review now with [docs](https://example.com/a)',
    );
    assert.strictEqual(container.querySelector('h1')?.textContent, 'Title');
    assert.lengthOf(container.querySelectorAll('ul > li'), 2);
    assert.isNull(screen.queryByTestId('transcript-command-chip'));
    assert.isNull(screen.queryByTestId('transcript-markdown-link-chip'));
    assert.include(container.textContent, 'run /review now with docs');
  });

  it('renders composer-sourced links as ordinary links without a real <a href>', () => {
    const { container } = mount('tanstack', 'see [docs](https://example.com/a)');
    assert.lengthOf(container.querySelectorAll('a'), 0);
    assert.strictEqual(container.querySelector('span.underline')?.textContent, 'docs');
  });

  it('renders a real composer filesystem mention as a link', () => {
    const { container } = mount(
      'tanstack',
      `open ${fsMentionMarkdownLink('a.ts', '/ws/libs/a.ts')} and ${fsMentionMarkdownLink('b.ts', 'C:\\ws\\b.ts')}`,
    );
    assert.deepStrictEqual(
      [...container.querySelectorAll('span.underline')].map(node => node.textContent),
      ['@a.ts', '@b.ts'],
    );
  });

  it('keeps chips and block-marker escaping on the default renderer', () => {
    const { container } = mount('default', '- x\n\nrun /review now');
    assert.isNull(container.querySelector('ul'));
    assert.strictEqual(screen.getByTestId('transcript-command-chip').getAttribute('data-copy-text'), '/review');
  });

  it('switches an open message live', () => {
    const { container, registry } = mount('default', 'run /review now');
    assert.isNotNull(screen.queryByTestId('transcript-command-chip'));
    act(() => {
      registry.set(userSettingsDocumentAtom, AsyncResult.success({ chatMarkdownRenderer: 'tanstack' }));
    });
    assert.isNull(screen.queryByTestId('transcript-command-chip'));
    assert.include(container.textContent, 'run /review now');
  });

  it('does not take over copy: a multi-paragraph selection is left to the browser', () => {
    const { container } = mount('tanstack', 'one\n\ntwo\n\n- x\n- y');
    const selection = window.getSelection();
    assert.isNotNull(selection);
    selection?.removeAllRanges();
    const range = document.createRange();
    range.selectNodeContents(container.firstElementChild ?? container);
    selection?.addRange(range);
    const data = new Map<string, string>();
    const notPrevented = fireEvent.copy(container.querySelector('p') ?? container, {
      clipboardData: { setData: (type: string, value: string) => data.set(type, value) },
    });
    // No handler calls preventDefault or setData, so the native copy of the whole selection runs.
    assert.isTrue(notPrevented);
    assert.strictEqual(data.size, 0);
    // happy-dom has no layout, so `selection.toString()` cannot show line breaks; the block elements the browser's
    // native copy turns into lines are asserted instead. Real-browser copy output is recorded in the PR notes.
    assert.deepStrictEqual(
      [...container.querySelectorAll('p, li')]
        .filter(node => node.querySelector('p, li') === null)
        .map(node => node.textContent),
      ['one', 'two', 'x', 'y'],
    );
  });
});
