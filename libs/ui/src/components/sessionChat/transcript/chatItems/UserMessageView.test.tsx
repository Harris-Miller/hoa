// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest';
import { ThemeProvider } from '@mui/material/styles';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach } from 'vitest';

import { mockHostLayer } from '../../../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../../../createHostRuntime.ts';
import { bindHostRuntime } from '../../../../hostRuntime.ts';
import { theme } from '../../../../theme/themes.ts';
import type { ChatItemOf } from './chatItemOf.ts';

bindHostRuntime(createHostRuntime(mockHostLayer));
const { UserMessageView } = await import('./UserMessageView.tsx');
const { ChatMarkdown } = await import('../markdown/ChatMarkdown.tsx');

afterEach(cleanup);

const mount = (item: Partial<ChatItemOf<'user_message'>>) =>
  render(
    <ThemeProvider theme={theme}>
      <UserMessageView
        availableCommands={[{ isSkill: false, name: 'review' }]}
        item={{ id: 'u1', kind: 'user_message', text: '', ...item }}
      />
    </ThemeProvider>,
  );

describe('UserMessageView', () => {
  it('uses the demo prose scale for Markdown headings and code', () => {
    const { container } = render(
      <ThemeProvider theme={theme}>
        <ChatMarkdown
          text={'# One\n\n## Two\n\n### Three\n\n#### Four\n\n##### Five\n\n###### Six\n\n`inline`\n\n```\nblock\n```'}
        />
      </ThemeProvider>,
    );
    assert.lengthOf(container.querySelectorAll('h1,h2,h3,h4,h5,h6'), 6);
    const css = Array.from(document.querySelectorAll('style'), style => style.textContent).join('');
    for (const [index, size] of ['1.75em', '1.25em', '1.125em', '1em', '0.875em', '0.8125em'].entries()) {
      assert.match(css, new RegExp(`h${index + 1}\\{font-size:${size.replace('.', '\\.')}[;}]`));
    }
    assert.match(css, /code\{[^}]*font-size:0\.85em/);
    assert.match(css, /pre\{[^}]*font-size:0\.875em/);
  });

  it('keeps plain and inline markdown text at the demo bubble size', () => {
    mount({ text: 'Hello **world**' });
    const strong = screen.getByText('world');
    assert.strictEqual(getComputedStyle(strong).fontSize, '0.875rem');
  });

  it('renders a command chip with its copy text', () => {
    mount({ text: 'run /review now' });
    assert.strictEqual(screen.getByTestId('transcript-command-chip').getAttribute('data-copy-text'), '/review');
  });

  it('renders a markdown link chip with its copy text', () => {
    mount({ text: 'see [docs](https://example.com/a)' });
    assert.strictEqual(
      screen.getByTestId('transcript-markdown-link-chip').getAttribute('data-copy-text'),
      '[docs](https://example.com/a)',
    );
  });

  it('shows the steering label when steering', () => {
    mount({ steering: true, text: 'hello' });
    assert.isNotNull(screen.queryByTestId('transcript-steering-label'));
  });

  it('omits the steering label otherwise', () => {
    mount({ text: 'hello' });
    assert.isNull(screen.queryByTestId('transcript-steering-label'));
  });

  it('renders nothing for an empty message', () => {
    const { container } = mount({});
    assert.strictEqual(container.innerHTML, '');
  });
});
