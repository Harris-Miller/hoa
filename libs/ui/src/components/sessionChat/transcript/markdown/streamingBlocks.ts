import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';

/**
 * Splits a growing Markdown text into top-level blocks, so a streaming message re-parses only its open last block.
 *
 * Settled blocks are cut at top-level node boundaries of the real Markdown parser (the same one the renderer uses),
 * which later appended text cannot move. Everything the parser could resolve across blocks, or that would render
 * differently on its own (link reference definitions, footnotes, raw HTML), makes the split `whole`: the text renders
 * as one block, exactly like a full parse.
 */
export type BlockSplit = {
  /** Blocks that appended text cannot change; `settled.join('') + tail` is the text. */
  readonly settled: readonly string[];
  /** The open last block: still growing, re-parsed on every update. */
  readonly tail: string;
  /** The text this split was computed from; the next call reuses it when the new text extends it. */
  readonly text: string;
  /** Document-wide syntax was seen: render the whole text as one block from here on. */
  readonly whole: boolean;
};

const parser = unified().use(remarkParse).use(remarkGfm).freeze();

/**
 * A line, after container markers, that defines something other blocks refer to: `[label]: url` (a link reference
 * definition) or `[^label]` (a footnote). Over-matching only costs the block-wise optimization, never correctness.
 */
const DOCUMENT_WIDE_SYNTAX = /^[\s>*+\-\d.)]*\[[^\]\n]*\]:|\[\^/mu;

/** Top-level node kinds that render nothing or depend on the rest of the document: not safe to render on their own. */
const DOCUMENT_WIDE_NODES = new Set(['definition', 'footnoteDefinition', 'html', 'yaml', 'toml']);

const hasDocumentWideNode = (node: { type: string; children?: readonly unknown[] }): boolean =>
  DOCUMENT_WIDE_NODES.has(node.type) ||
  (node.children?.some(child => hasDocumentWideNode(child as { type: string; children?: readonly unknown[] })) ??
    false);

const whole = (text: string): BlockSplit => ({ settled: [], tail: text, text, whole: true });

const lineStart = (text: string, offset: number): number => text.lastIndexOf('\n', offset - 1) + 1;

/** The line before `boundary` (a line start) is blank: the node there is a new top-level block, however it continues. */
const followsBlankLine = (text: string, boundary: number): boolean =>
  boundary >= 2 && text.slice(text.lastIndexOf('\n', boundary - 2) + 1, boundary - 1).trim() === '';

/**
 * The blocks of `text`, reusing `previous` when `text` only extends what it was computed from. A node settles once the
 * node after it has begun on a line that is already complete, or after a blank line that does not follow a list: a still-typed first line that
 * interrupts a paragraph (an unfinished fence info string, an `#` that may turn out to be a paragraph) must not move a
 * settled boundary.
 */
export const splitMarkdownBlocks = (text: string, previous?: BlockSplit): BlockSplit => {
  const base = previous !== undefined && text.startsWith(previous.text) ? previous : undefined;
  if (base?.whole === true) {
    return whole(text);
  }
  const settled = base?.settled ?? [];
  const settledLength = settled.reduce((sum, block) => sum + block.length, 0);
  const tail = text.slice(settledLength);
  if (DOCUMENT_WIDE_SYNTAX.test(tail)) {
    return whole(text);
  }
  const nodes = parser.parse(tail).children;
  if (nodes.some(hasDocumentWideNode)) {
    return whole(text);
  }
  const next: string[] = [];
  let start = 0;
  for (const [rest, node] of nodes.slice(1).entries()) {
    const index = rest + 1;
    const offset = node.position?.start.offset;
    if (offset === undefined) {
      return whole(text);
    }
    const boundary = lineStart(tail, offset);
    // A blank line ends any block but a list, which a later item continues (`1. a`, blank, `2` then `. b`): after a
    // list the next line must be complete too.
    const certain = nodes[index - 1]?.type !== 'list' && followsBlankLine(tail, boundary);
    if (!certain && !tail.includes('\n', boundary)) {
      break;
    }
    next.push(tail.slice(start, boundary));
    start = boundary;
  }
  return { settled: next.length === 0 ? settled : [...settled, ...next], tail: tail.slice(start), text, whole: false };
};
