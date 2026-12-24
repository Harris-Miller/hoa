// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, describe, it } from '@effect/vitest';
import { cleanup, render } from '@testing-library/react';
import { AtomRegistry } from 'effect/reactivity';
import { afterEach } from 'vitest';

import { mockHostLayer } from '../../../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../../../createHostRuntime.ts';
import { bindHostRuntime } from '../../../../hostRuntime.ts';

bindHostRuntime(createHostRuntime(mockHostLayer));
const { ChatMarkdown, MarkdownBlock } = await import('./ChatMarkdown.tsx');
const { splitMarkdownBlocks } = await import('./streamingBlocks.ts');
const { prepareChatMarkdownText } = await import('@lib/orchestration/harness/stripEmbeddedContextBlocks');

afterEach(cleanup);

/** Constructs whose boundaries or meaning a naive blank-line split would get wrong, plus ordinary prose. */
const CORPUS: Readonly<Record<string, string>> = {
  basics:
    '## Section 0\n\nParagraph with **bold**, `code` and a [link](https://example.com/0).\n\n- first\n- second\n  - nested\n\n```ts\nexport const a = 1;\n```\n\n| key | value |\n| --- | --- |\n| row | 0 |\n\n',
  blockquotesAndSetext:
    'para\n#x\n\n# real\n\nSetext\n===\n\nOther\n---\n\n> quote\nlazy continuation\n\n***\n\n- a\n- b\n\n  continued\n\n1. one\n2. two\n\nend',
  fences: 'para\n```js`\nnot a fence `` here\n\n~~~\ncode\n\nstill code\n~~~\n\n````md\n```\ninner\n```\n````\n\nafter',
  tables: '| a | b |\n| - | - |\n| 1 | 2 |\n\ntext | not\n--|--\nx|y\n\nlast line',
  nestedAndIndented:
    '- a\n  ```\n  code\n\n  more\n  ```\n- b\n\n\n    indented code\n\ntext\n\n  - loose\n\n  - list\n',
  definitionsAndFootnotes: 'see [x][ref] and a note[^1]\n\n[ref]: https://example.com "title"\n\n[^1]: the note\n\nend',
  nestedMultilineDefinition: 'See [foo bar].\n\n> [foo\n> bar]: https://example.com\n\nend',
  rawHtml: '<div>hi</div>\n\ntext <b>x</b>\n\n<!-- c\n\nstill comment -->\n\nend',
  inlineEdgeCases:
    '[link](https://example.com) and `code` ** unclosed\n\nnext **bold** para\n\n![img](a.png)\n\nhard  \nbreak',
  looseOrderedLists: '1. a\n\n2. b\n\n10. c\n\ntext\n\n1) a\n\n2) b\n\n- x\n\n- y\n\n+ p\n\n+ q',
  nestedAndSpacedLists: '1. a\n\n   continued\n\n2. b\n\n- x\n\n  1. y\n\n  2. z\n\n3. w\n\n\n4. v',
  lineEndingsAndBlanks: 'a\r\n\r\nb\r\n\r\nc\n   \nd\n\t\ne',
};

const registry = AtomRegistry.make();

/** What one full parse of `text` renders to, as markup. */
const fullParse = (text: string) => {
  const reference = render(
    <RegistryContext.Provider value={registry}>
      <MarkdownBlock text={text} />
    </RegistryContext.Provider>,
  );
  const { innerHTML } = reference.container;
  reference.unmount();
  return innerHTML;
};

describe('block-wise ChatMarkdown equals a full parse', () => {
  for (const [name, doc] of Object.entries(CORPUS)) {
    it(`${name}: after every character it renders what a full parse of that prefix renders`, () => {
      const view = render(
        <RegistryContext.Provider value={registry}>
          <ChatMarkdown text="" />
        </RegistryContext.Provider>,
      );
      for (let end = 0; end <= doc.length; end += 1) {
        const prefix = doc.slice(0, end);
        view.rerender(
          <RegistryContext.Provider value={registry}>
            <ChatMarkdown text={prefix} />
          </RegistryContext.Provider>,
        );
        const rendered = view.container.firstElementChild?.innerHTML;
        assert.strictEqual(
          rendered,
          fullParse(prepareChatMarkdownText(prefix)),
          `prefix of ${String(end)} chars: ${JSON.stringify(prefix)}`,
        );
      }
    });
  }
});

describe('splitMarkdownBlocks', () => {
  it('splits at top-level boundaries and its blocks concatenate to the text', () => {
    const text = 'one\n\ntwo\n\n- a\n- b\n\n```\ncode\n\nmore\n```\n\nlast';
    const split = splitMarkdownBlocks(text);
    assert.strictEqual([...split.settled, split.tail].join(''), text);
    assert.deepStrictEqual(split.settled, ['one\n\n', 'two\n\n', '- a\n- b\n\n', '```\ncode\n\nmore\n```\n\n']);
    assert.strictEqual(split.tail, 'last');
  });

  it('reuses settled blocks by reference while the text grows, and restarts when it does not extend', () => {
    const first = splitMarkdownBlocks('one\n\ntwo\n\nthr');
    const second = splitMarkdownBlocks('one\n\ntwo\n\nthree', first);
    assert.strictEqual(second.settled, first.settled);
    assert.strictEqual(second.tail, 'three');
    const replaced = splitMarkdownBlocks('uno\n\ndos\n\nx', second);
    assert.deepStrictEqual(replaced.settled, ['uno\n\n', 'dos\n\n']);
  });

  it('falls back to one block for document-wide syntax, and stays there', () => {
    const defined = splitMarkdownBlocks('see [x][r]\n\n[r]: https://example.com\n\nafter');
    assert.isTrue(defined.whole);
    assert.deepStrictEqual(defined.settled, []);
    const grown = splitMarkdownBlocks('see [x][r]\n\n[r]: https://example.com\n\nafter\n\nmore', defined);
    assert.isTrue(grown.whole);
    assert.isTrue(splitMarkdownBlocks('note[^1]').whole);
    assert.isTrue(splitMarkdownBlocks('<div>x</div>\n\ny').whole);
  });

  it('does not settle a block before the next block starts on a complete line (an unfinished fence opener)', () => {
    assert.deepStrictEqual(splitMarkdownBlocks('para\n```js').settled, []);
    assert.deepStrictEqual(splitMarkdownBlocks('para\n```js\n').settled, ['para\n']);
    assert.deepStrictEqual(splitMarkdownBlocks('para\n\n```js').settled, ['para\n\n']);
    // A list may still be continued by an item whose marker takes more than one character to recognise.
    assert.deepStrictEqual(splitMarkdownBlocks('1. a\n\n2').settled, []);
    assert.deepStrictEqual(splitMarkdownBlocks('1. a\n\n2\n').settled, ['1. a\n\n']);
  });
});
