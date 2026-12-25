/** Generated context handling for chat Markdown and prompt recall (session/load echoes). */
import remarkParse from 'remark-parse';
import { unified } from 'unified';

import { opensSubagentReport } from './subagentResult.ts';

const EMBEDDED_CONTEXT_BLOCK_RE = /\n*<context\b[^>]*>[\s\S]*?<\/context>\n*/gi;
const SYSTEM_REMINDER_BLOCK_RE = /\n*<system-reminder\b[^>]*>[\s\S]*?<\/system-reminder>\n*/gi;
const SUBAGENT_REPORT_BLOCK_RE = /\n*<subagent-report\b[^>]*>[\s\S]*?<\/subagent-report>\n*/gi;
const IDE_SELECTION_BLOCK_RE = /\n*<ide_selection\b[^>]*>[\s\S]*?<\/ide_selection>\n*/gi;

const collapseInnerSpaces = (text: string): string => text.replace(/ {2,}/g, ' ');

/**
 * Replace each context block (tags + body + adjacent newlines) with a single space
 * so reloaded prompts stay one readable sentence.
 */
export const stripEmbeddedContextBlocks = (text: string): string =>
  collapseInnerSpaces(text.replace(EMBEDDED_CONTEXT_BLOCK_RE, ' '));

/**
 * Hide agent-injected `<system-reminder>` blocks (e.g. Claude scratch-workspace
 * instructions echoed on `user_message_chunk`) from the chat UI.
 */
export const stripSystemReminderBlocks = (text: string): string =>
  collapseInnerSpaces(text.replace(SYSTEM_REMINDER_BLOCK_RE, ' ')).trim();

/**
 * Hide IDE-injected `<ide_selection>` blocks (Cursor/Claude selection context
 * echoed on `user_message_chunk`) from the chat UI.
 */
export const stripIdeSelectionBlocks = (text: string): string =>
  collapseInnerSpaces(text.replace(IDE_SELECTION_BLOCK_RE, ' ')).trim();

/**
 * Hide Harness-sent `<subagent-report>` blocks (a Spawned subagent's result delivered to its parent as a message; the
 * Subagent chat-line already shows it) from the chat UI.
 */
export const stripSubagentReportBlocks = (text: string): string =>
  collapseInnerSpaces(text.replace(SUBAGENT_REPORT_BLOCK_RE, ' ')).trim();

/** Strip embedded context / system-reminder / ide_selection / subagent-report bodies for ChatMarkdown (FS mention labels keep `@`). */
export const prepareChatMarkdownText = (text: string): string =>
  stripSubagentReportBlocks(stripIdeSelectionBlocks(stripSystemReminderBlocks(stripEmbeddedContextBlocks(text))));

const GENERATED_BLOCK_START = /\n*<(context|system-reminder|ide_selection|subagent-report)\b[^>]*>[\s\S]*?/;
const GENERATED_BLOCK_END = '</\\1>\\n*';
const GENERATED_BLOCK_RE = new RegExp(GENERATED_BLOCK_START.source + GENERATED_BLOCK_END, 'gi');
const STREAMING_GENERATED_BLOCK_RE = new RegExp(`${GENERATED_BLOCK_START.source}(?:${GENERATED_BLOCK_END}|$)`, 'gi');

type MarkdownNode = {
  readonly children?: readonly MarkdownNode[];
  readonly position?: { readonly start: { readonly offset?: number }; readonly end: { readonly offset?: number } };
  readonly type: string;
};

const markdownParser = unified().use(remarkParse);

/** Source ranges of code: fenced and indented blocks at any depth, and inline spans. */
const codeRanges = (text: string): (readonly [number, number])[] => {
  const ranges: (readonly [number, number])[] = [];
  const visit = (node: MarkdownNode) => {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if ((node.type === 'code' || node.type === 'inlineCode') && start !== undefined && end !== undefined) {
      ranges.push([start, end]);
    }
    node.children?.forEach(visit);
  };
  visit(markdownParser.parse(text));
  return ranges;
};

/**
 * Adapters append `<context ref="uri">` on its own line, after a `](uri)` link to the same file. Ending the prompt
 * that way, it is theirs even inside code: the user's unclosed fence swallowed it. A closing fence would follow it.
 */
const isAppendedContext = (text: string, match: RegExpExecArray, blocks: RegExp): boolean => {
  const ref = /^\n+<context ref="([^"]+)"/.exec(match[0])?.[1];
  return (
    ref !== undefined &&
    text.slice(0, match.index).includes(`](${ref})`) &&
    text.slice(match.index).replace(new RegExp(blocks), '').trim() === ''
  );
};

/** The first generated block: appended by an adapter, or its opening tag not quoted in Markdown code. */
const findGeneratedBlock = (text: string, blocks: RegExp): RegExpExecArray | undefined => {
  const pattern = new RegExp(blocks);
  let ranges: ReturnType<typeof codeRanges> | undefined;
  for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
    const opening = text.indexOf('<', match.index);
    ranges ??= codeRanges(text);
    if (isAppendedContext(text, match, blocks) || !ranges.some(([start, end]) => opening >= start && opening < end)) {
      return match;
    }
    pattern.lastIndex = opening + 1;
  }
  return undefined;
};

/** Source ranges of generated blocks. A replay chunk can end before its closing tag arrives. */
export const generatedBlockRanges = (text: string, includeUnclosed = false): (readonly [number, number])[] => {
  const blocks = includeUnclosed ? STREAMING_GENERATED_BLOCK_RE : GENERATED_BLOCK_RE;
  const ranges: (readonly [number, number])[] = [];
  let offset = 0;
  // Re-parsed after each block: an unclosed fence inside one must not count for what follows it.
  for (
    let match = findGeneratedBlock(text, blocks);
    match !== undefined;
    match = findGeneratedBlock(text.slice(offset), blocks)
  ) {
    const start = offset + match.index;
    offset = start + match[0].length;
    ranges.push([start, offset]);
  }
  return ranges;
};

/**
 * A replayed prompt as editable Composer text: the generated blocks above removed, except where the user quoted the
 * tags in Markdown code (plain text cannot tell that from an exact copy of an adapter's appended tail); everything else (indentation, repeated spaces, chips' raw syntax) left as typed.
 */
export const recallPromptText = (text: string): string => {
  let recalled = '';
  let end = 0;
  for (const [start, stop] of generatedBlockRanges(text)) {
    const block = text.slice(start, stop);
    recalled += text.slice(end, start) + (block.startsWith('\n') || block.endsWith('\n') ? '\n' : '');
    end = stop;
  }
  if (end === 0) {
    return text;
  }
  const rest = text.slice(end);
  // At the end, only the newlines a removed block left behind go: trailing spaces are the prompt as typed.
  const joined = rest === '' ? recalled.replace(/\n+$/, '') : recalled + rest;
  return joined.replace(/^(?:[ \t]*\n)+/, '');
};

/** Recover typed text from either a local user message or a replayed prompt. */
export const recallUserMessageText = (message: {
  readonly text: string;
  readonly startedAt?: number;
  readonly steering?: true;
}): string =>
  (message.startedAt !== undefined || message.steering === true) && !opensSubagentReport(message.text)
    ? message.text
    : recallPromptText(message.text);
