import { assert, describe, it } from '@effect/vitest';

import {
  buildComposerPieces,
  composerPiecesEqual,
  composerPieceText,
  mergeAdjacentTextPieces,
} from './composerPieces.ts';
import type { ComposerPiece } from './composerPieces.ts';

const commands = [{ description: 'Show status', isSkill: false, name: 'status' }] as const;

const showPiece = (piece: ComposerPiece): string => {
  switch (piece.kind) {
    case 'command': {
      return `cmd:${piece.value}`;
    }
    case 'linebreak': {
      return 'br';
    }
    case 'markdownLink': {
      return `link:${piece.label}`;
    }
    case 'text': {
      return `text:${piece.value}`;
    }
  }
};

const show = (text: string): readonly string[] => buildComposerPieces(text, commands).map(showPiece);

describe('buildComposerPieces', () => {
  it('returns no pieces for an empty draft', () => {
    assert.deepStrictEqual(buildComposerPieces('', commands), []);
  });

  it('splits chips out of text', () => {
    assert.deepStrictEqual(show('/status more'), ['cmd:/status', 'text: more']);
    assert.deepStrictEqual(show('see [a](/b) now'), ['text:see ', 'link:a', 'text: now']);
  });

  it('leaves Markdown syntax as literal text around chips', () => {
    assert.deepStrictEqual(show('**a /status b**'), ['text:**a ', 'cmd:/status', 'text: b**']);
    assert.deepStrictEqual(show('# h\n> q\n- i\n`c` _e_'), [
      'text:# h',
      'br',
      'text:> q',
      'br',
      'text:- i',
      'br',
      'text:`c` _e_',
    ]);
  });

  it('emits a linebreak piece between lines', () => {
    assert.deepStrictEqual(show('a\n\nb'), ['text:a', 'br', 'br', 'text:b']);
  });

  it('reproduces the draft text exactly', () => {
    for (const text of [
      '',
      'plain',
      '/status **b** and [a](/b)\n> quote `c`\n- item\n```\n/status\n```\nend',
      'src/**/*.ts\n\n\n# h',
      'x [a\nb](c) y',
    ]) {
      assert.strictEqual(buildComposerPieces(text, commands).map(composerPieceText).join(''), text);
    }
  });
});

describe('mergeAdjacentTextPieces and composerPiecesEqual', () => {
  const piece = (value: string): ComposerPiece => ({ kind: 'text', value });

  it('merges adjacent text pieces', () => {
    assert.deepStrictEqual(mergeAdjacentTextPieces([piece('a'), piece('b'), { kind: 'linebreak' }, piece('d')]), [
      piece('ab'),
      { kind: 'linebreak' },
      piece('d'),
    ]);
  });

  it('compares structurally after merging', () => {
    assert.isTrue(composerPiecesEqual([piece('a'), piece('b')], [piece('ab')]));
    assert.isFalse(composerPiecesEqual([piece('ab')], [piece('ac')]));
    assert.isFalse(composerPiecesEqual([piece('ab')], [piece('ab'), { kind: 'linebreak' }]));
  });
});
