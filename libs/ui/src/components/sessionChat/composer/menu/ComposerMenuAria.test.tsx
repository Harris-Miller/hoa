// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach } from 'vitest';

import { mockHostLayer } from '../../../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../../../createHostRuntime.ts';
import { bindHostRuntime } from '../../../../hostRuntime.ts';

bindHostRuntime(createHostRuntime(mockHostLayer));
const { ComposerCommandMenu } = await import('./ComposerCommandMenu.tsx');
const { ComposerMentionMenu } = await import('./ComposerMentionMenu.tsx');

afterEach(cleanup);

const noop = () => undefined;

describe('composer menus keep the aria-controls target mounted', () => {
  it.each([
    ['empty', false],
    ['loading', true],
  ] as const)('mention menu %s', (_name, loading) => {
    render(
      <ComposerMentionMenu
        focusedIndex={0}
        listboxId="lb"
        loading={loading}
        matches={[]}
        onFocusIndexChange={noop}
        onSelect={noop}
        open
      />,
    );
    const listbox = screen.getByRole('listbox');
    assert.strictEqual(listbox.id, 'lb');
    assert.strictEqual(listbox.getAttribute('aria-busy'), loading ? 'true' : null);
    assert.isNotNull(screen.getByRole('status'));
  });

  it('command menu with no matches', () => {
    render(
      <ComposerCommandMenu
        focusedIndex={0}
        listboxId="lb"
        matches={[]}
        onFocusIndexChange={noop}
        onSelect={noop}
        open
      />,
    );
    assert.strictEqual(screen.getByRole('listbox').id, 'lb');
    assert.strictEqual(screen.getByRole('status').textContent, 'No matches');
  });

  it('renders nothing when closed', () => {
    render(
      <ComposerCommandMenu
        focusedIndex={0}
        listboxId="lb"
        matches={[]}
        onFocusIndexChange={noop}
        onSelect={noop}
        open={false}
      />,
    );
    assert.isNull(screen.queryByRole('listbox'));
  });
});
