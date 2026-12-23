/** Display-only sanitizers for chat markdown (session/load echoes). */
import remarkParse from 'remark-parse';
import { unified } from 'unified';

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

const GENERATED_BLOCK_RE = /\n*<(context|system-reminder|ide_selection|subagent-report)\b[^>]*>[\s\S]*?<\/\1>\n*/gi;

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
const isAppendedContext = (text: string, match: RegExpExecArray): boolean => {
  const ref = /^\n+<context ref="([^"]+)"/.exec(match[0])?.[1];
  return (
    ref !== undefined &&
    text.slice(0, match.index).includes(`](${ref})`) &&
    text.slice(match.index).replace(GENERATED_BLOCK_RE, '').trim() === ''
  );
};

/** The first generated block: appended by an adapter, or its opening tag not quoted in Markdown code. */
const findGeneratedBlock = (text: string): RegExpExecArray | undefined => {
  const pattern = new RegExp(GENERATED_BLOCK_RE);
  let ranges: ReturnType<typeof codeRanges> | undefined;
  for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
    const opening = text.indexOf('<', match.index);
    ranges ??= codeRanges(text);
    if (isAppendedContext(text, match) || !ranges.some(([start, end]) => opening >= start && opening < end)) {
      return match;
    }
    pattern.lastIndex = opening + 1;
  }
  return undefined;
};

/**
 * A replayed prompt as editable Composer text: the generated blocks above removed, except where the user quoted the
 * tags in Markdown code (plain text cannot tell that from an exact copy of an adapter's appended tail); everything else (indentation, repeated spaces, chips' raw syntax) left as typed.
 */
export const recallPromptText = (text: string): string => {
  let recalled = '';
  let rest = text;
  // Re-parsed after each removal: an unclosed fence inside a removed block must not count for what follows it.
  for (let match = findGeneratedBlock(rest); match !== undefined; match = findGeneratedBlock(rest)) {
    const [block] = match;
    recalled += rest.slice(0, match.index) + (block.startsWith('\n') || block.endsWith('\n') ? '\n' : '');
    rest = rest.slice(match.index + block.length);
  }
  if (rest === text) {
    return text;
  }
  // At the end, only the newlines a removed block left behind go: trailing spaces are the prompt as typed.
  const joined = rest === '' ? recalled.replace(/\n+$/, '') : recalled + rest;
  return joined.replace(/^(?:[ \t]*\n)+/, '');
};
