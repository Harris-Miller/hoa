// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, describe, it } from '@effect/vitest';
import type { MarkdownExtension } from '@tanstack/markdown';
import { autolinksExtension } from '@tanstack/markdown/extensions/autolinks';
import { streamingMarkdownExtension } from '@tanstack/markdown/extensions/streaming';
import { parseMarkdown } from '@tanstack/markdown/parser';
import { act, cleanup, render } from '@testing-library/react';
import { AsyncResult, AtomRegistry } from 'effect/reactivity';
import { afterEach, vi } from 'vitest';

import { mockHostLayer } from '../../../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../../../createHostRuntime.ts';
import { bindHostRuntime } from '../../../../hostRuntime.ts';

const links = vi.hoisted(() => ({ hrefs: [] as string[] }));

vi.mock('../../useChatLinkProps.ts', async importOriginal => {
  const original = await importOriginal<typeof import('../../useChatLinkProps.ts')>();
  return {
    ...original,
    useChatLinkProps: (href: string) => {
      links.hrefs.push(href);
      return undefined;
    },
  };
});

bindHostRuntime(createHostRuntime(mockHostLayer));
const { ChatMarkdown } = await import('./ChatMarkdown.tsx');
const { userSettingsDocumentAtom } = await import('../../../../atoms/userSettings/userSettingsDocument.atoms.ts');
const { prepareChatMarkdownText } = await import('./stripEmbeddedContextBlocks.ts');

afterEach(() => {
  cleanup();
  links.hrefs = [];
});

const registryWith = (renderer: 'default' | 'tanstack' | undefined) => {
  const registry = AtomRegistry.make();
  registry.set(
    userSettingsDocumentAtom,
    AsyncResult.success(renderer === undefined ? {} : { chatMarkdownRenderer: renderer }),
  );
  return registry;
};

const view = (registry: AtomRegistry.AtomRegistry, text: string) => (
  <RegistryContext.Provider value={registry}>
    <ChatMarkdown text={text} />
  </RegistryContext.Provider>
);

const html = (renderer: 'default' | 'tanstack', text: string) => {
  const { container, unmount } = render(view(registryWith(renderer), text));
  const out = container.firstElementChild?.innerHTML ?? '';
  unmount();
  return out;
};

const tanstack = (text: string) => {
  const { container } = render(view(registryWith('tanstack'), text));
  return container;
};

describe('renderer selection', () => {
  it('uses the default renderer when the setting is unset', () => {
    const { container } = render(view(registryWith(undefined), 'a\\\nb\n\nSetext\n==='));
    assert.isNotNull(container.querySelector('br'));
    assert.isNotNull(container.querySelector('h1'));
  });

  it('switches an open transcript live when the setting changes, with the same wrapper', () => {
    const registry = registryWith('default');
    const { container } = render(view(registry, 'Setext\n==='));
    assert.isNotNull(container.querySelector('h1'));
    // Re-render is driven by the atom alone: no rerender() call.
    act(() => {
      registry.set(userSettingsDocumentAtom, AsyncResult.success({ chatMarkdownRenderer: 'tanstack' }));
    });
    assert.isNull(container.querySelector('h1'));
    assert.include(container.firstElementChild?.className, 'hoa-editor-text');
  });

  it('keeps context stripping for both renderers', () => {
    const text = 'hello <system-reminder>secret</system-reminder> world';
    assert.notInclude(tanstack(text).textContent, 'secret');
    assert.strictEqual(
      tanstack(text).textContent?.replaceAll(/\s+/g, ' ').trim(),
      prepareChatMarkdownText(text).replaceAll(/\s+/g, ' ').trim(),
    );
  });
});

describe('TanStack renderer configuration', () => {
  it('shows raw HTML as inert literal text', () => {
    const container = tanstack('<script>alert(1)</script> and <b>x</b>');
    assert.isNull(container.querySelector('script'));
    assert.isNull(container.querySelector('b'));
    assert.include(container.textContent, '<script>alert(1)</script>');
  });

  it('does not treat a leading --- as frontmatter', () => {
    const container = tanstack('---\ntitle: x\n---\n\nbody');
    assert.include(container.textContent, 'title: x');
    assert.include(container.textContent, 'body');
  });

  it('emits no heading ids', () => {
    const container = tanstack('# One\n\n## One');
    for (const heading of container.querySelectorAll('h1,h2')) {
      assert.isFalse(heading.hasAttribute('id'));
    }
  });

  it('links bare and angle-bracket http(s) URLs but leaves www. and email literal', () => {
    tanstack('see https://example.com/a. and <https://example.org/b> www.example.net me@example.com');
    assert.deepStrictEqual(links.hrefs, ['https://example.com/a', 'https://example.org/b']);
  });

  it('never emits a real <a href>', () => {
    const container = tanstack('[x](https://example.com) https://example.org [y](a.ts:3)');
    assert.lengthOf(container.querySelectorAll('a'), 0);
    assert.lengthOf(container.querySelectorAll('span.underline'), 3);
  });
});

describe('TanStack Chat Markdown Links', () => {
  const hrefsOf = (markdown: string) => {
    links.hrefs = [];
    tanstack(markdown);
    return links.hrefs;
  };

  it('passes workspace paths, line suffixes, file: links and paths with spaces through untouched', () => {
    assert.deepStrictEqual(
      hrefsOf(
        [
          '[a](libs/x.ts)',
          '[b](libs/x.ts:14)',
          '[c](libs/x.ts:14-16)',
          '[d](libs/x.ts:14:3)',
          '[e](file:///tmp/x.ts)',
          '[f](file://localhost/tmp/x.ts)',
          '[g](<my file.ts>)',
          '[h](<docs/my file.ts:3>)',
        ].join('\n\n'),
      ),
      [
        'libs/x.ts',
        'libs/x.ts:14',
        'libs/x.ts:14-16',
        'libs/x.ts:14:3',
        'file:///tmp/x.ts',
        'file://localhost/tmp/x.ts',
        'my file.ts',
        'docs/my file.ts:3',
      ],
    );
  });

  it('keeps links inside emphasis', () => {
    assert.deepStrictEqual(hrefsOf('**[a](b.ts:3)**'), ['b.ts:3']);
  });

  it('keeps unsupported schemes inert: only the label renders', () => {
    for (const href of [
      ['java', 'script:alert(1)'].join(''),
      ['java', 'script:alert(1)'].join('').toUpperCase(),
      'vbscript:x',
      'data:text/html,x',
      ` ${['java', 'script:alert(1)'].join('')}`,
    ]) {
      links.hrefs = [];
      const container = tanstack(`[label](<${href}>)`);
      assert.strictEqual(container.textContent, 'label', href);
      assert.deepStrictEqual(links.hrefs, [], href);
      assert.isNull(container.querySelector('[role=link]'), href);
    }
  });
});

describe('TanStack images', () => {
  it('renders http(s) and relative sources and blanks data: and file: ones to their alt text', () => {
    const container = tanstack(
      '![a](https://example.com/a.png) ![b](img/b.png) ![c](data:image/png;base64,AAAA) ![d](file:///tmp/d.png)',
    );
    assert.deepStrictEqual(
      [...container.querySelectorAll('img')].map(img => img.getAttribute('src')),
      ['https://example.com/a.png', 'img/b.png'],
    );
    assert.include(container.textContent, 'c');
    assert.include(container.textContent, 'd');
  });
});

describe('TanStack streaming', () => {
  const FIXTURE = [
    '# Title',
    '',
    'Paragraph with **bold**, `code`, *em* and a [link](https://example.com/x).',
    '',
    '- one',
    '- two',
    '  - nested',
    '',
    '1. first',
    '2. second',
    '',
    '| a | b |',
    '| - | - |',
    '| 1 | 2 |',
    '',
    '```ts',
    'const a = 1;',
    '```',
    '',
    '> quote',
    '',
    'end',
  ].join('\n');

  it('renders every streamed prefix without throwing and with the final text complete', () => {
    const registry = registryWith('tanstack');
    const view0 = render(view(registry, ''));
    for (let end = 0; end <= FIXTURE.length; end += 1) {
      view0.rerender(view(registry, FIXTURE.slice(0, end)));
      assert.isNotNull(view0.container.firstElementChild);
    }
    assert.strictEqual(view0.container.firstElementChild?.innerHTML, html('tanstack', FIXTURE));
  });

  it('the streaming extension only drops an empty trailing heading, list item or quote, at every prefix', () => {
    const docs = [
      FIXTURE,
      '```ts\nconst a = 1;\n\n- not a list\n',
      '| a | b |\n| - | - |',
      'see [x](htt',
      'an **unclosed bold and `code',
      '> quote\n> ',
      '- a\n- b\n- ',
      '1. a\n2.',
      '#\n\n## ',
    ];
    const parse = (extensions: MarkdownExtension[], text: string) =>
      parseMarkdown(text, { extensions, frontmatter: false, headingIds: false });
    const withStreaming = [streamingMarkdownExtension(), autolinksExtension()];
    const without = [autolinksExtension()];
    for (const doc of docs) {
      for (let end = 0; end <= doc.length; end += 1) {
        const prefix = doc.slice(0, end);
        const trimmed = parse(withStreaming, prefix).children;
        const full = parse(without, prefix).children;
        const message = JSON.stringify(prefix);
        // Equal, or the only change is the removal of one empty trailing block (or the empty tail of the last one).
        if (JSON.stringify(trimmed) !== JSON.stringify(full)) {
          assert.isTrue(full.length - trimmed.length === 0 || full.length - trimmed.length === 1, message);
          const dropped = full.length === trimmed.length ? full.at(-1) : full.at(trimmed.length);
          assert.include(
            full.length === trimmed.length ? ['list', 'blockquote'] : ['heading', 'list', 'blockquote'],
            dropped?.type,
            message,
          );
        }
      }
    }
  });

  it('drops only empty trailing blocks relative to the settled text', () => {
    // An empty heading marker is the streaming placeholder; the same text plus content shows the heading.
    assert.strictEqual(tanstack('para\n\n#').querySelectorAll('h1').length, 0);
    assert.strictEqual(tanstack('para\n\n# T').querySelectorAll('h1').length, 1);
    assert.strictEqual(tanstack('- a\n-').querySelectorAll('li').length, 1);
  });
});

describe('side-by-side compatibility (see libs/ui/docs/chat-markdown-renderers.md)', () => {
  const same = (text: string, selector: string) => {
    const a = render(view(registryWith('default'), text));
    const b = render(view(registryWith('tanstack'), text));
    // react-markdown puts newlines around fenced and quoted text, TanStack does not; compare modulo edge whitespace.
    const texts = (container: HTMLElement) =>
      [...container.querySelectorAll(selector)].map(node => (node.textContent ?? '').trim());
    const left = texts(a.container);
    const right = texts(b.container);
    assert.deepStrictEqual(right, left, selector);
    assert.isAbove(left.length, 0, selector);
  };

  it('headings, lists, task lists, fences, emphasis and blockquotes match', () => {
    same('# a\n\n## b\n\n### c', 'h1,h2,h3');
    same('- a\n- b\n\n1. c\n2. d', 'li');
    same('- [x] a\n- [ ] b', 'li');
    same('```ts\nconst a = 1;\n```', 'pre code');
    same('a **b** *c* ~~d~~ `e`', 'strong,em,del,code');
    same('> q\n\nafter', 'blockquote');
  });

  it('backslash hard breaks render as <br> in both renderers', () => {
    assert.isNotNull(render(view(registryWith('default'), 'a\\\nb')).container.querySelector('br'));
    cleanup();
    assert.isNotNull(tanstack('a\\\nb').querySelector('br'));
  });

  it('tables have thead/tbody and alignment', () => {
    const container = tanstack('| a | b |\n|:-|-:|\n| 1 | 2 |');
    assert.lengthOf(container.querySelectorAll('thead th'), 2);
    assert.lengthOf(container.querySelectorAll('tbody td'), 2);
    assert.strictEqual((container.querySelector('th') as HTMLElement).style.textAlign, 'left');
    assert.strictEqual((container.querySelectorAll('th')[1] as HTMLElement).style.textAlign, 'right');
    same('| a | b |\n|:-|-:|\n| 1 | 2 |', 'th,td');
  });

  it('documents the known differences', () => {
    // Setext headings are paragraphs and HTML entities stay literal. (Indented code and two-space hard breaks are
    // already lost to `prepareChatMarkdownText`'s space collapsing in both renderers.)
    const container = tanstack('Setext\n===\n\n&amp; &copy;');
    assert.isNull(container.querySelector('h1'));
    assert.include(container.textContent, '&amp;');
    assert.include(container.textContent, '&copy;');
  });

  it('separates paragraphs into block elements so a native selection copy keeps line breaks', () => {
    const container = tanstack('one\n\ntwo\n\n- a\n- b');
    assert.deepStrictEqual(
      [...container.querySelectorAll('p,li')].map(node => node.textContent),
      ['one', 'two', 'a', 'b'],
    );
  });
});
