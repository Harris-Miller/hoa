import { useAtomValue } from '@effect/atom-react';
import type { BlockNode } from '@tanstack/markdown';
import { autolinksExtension } from '@tanstack/markdown/extensions/autolinks';
import { streamingMarkdownExtension } from '@tanstack/markdown/extensions/streaming';
import { parseMarkdown } from '@tanstack/markdown/parser';
import { renderBlockReact } from '@tanstack/markdown/react';
import type { MarkdownReactOptions } from '@tanstack/markdown/react';
import { cn } from 'cn';
import { Fragment, memo, useState } from 'react';
import type { FC, ReactNode } from 'react';
import type { Components } from 'react-markdown';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

import { chatMarkdownRendererModeAtom } from '../../../../atoms/userSettings/userSettingsDocument.atoms.ts';
import { chatLinkUrlTransform, tanstackChatLinkUrlTransform } from '../../../../host/openChatLink.ts';
import { useChatLinkProps } from '../../useChatLinkProps.ts';
import { splitMarkdownBlocks } from './streamingBlocks.ts';
import type { BlockSplit } from './streamingBlocks.ts';
import { prepareChatMarkdownText } from './stripEmbeddedContextBlocks.ts';

/** Look like a link; never emit a real <a href> (Tauri navigates absolute paths and breaks the shell). */
const MarkdownLink: FC<{ children?: ReactNode; href?: string }> = ({ children, href = '' }) => {
  const linkProps = useChatLinkProps(href);
  return (
    <span className={cn('text-primary underline', linkProps && 'cursor-pointer')} {...linkProps}>
      {children}
    </span>
  );
};

const remarkPlugins = [remarkGfm];

const markdownComponents = { a: MarkdownLink } satisfies Components;

/** Prose scale: `text-sm` (14px; VS Code editor font size when matching, see `.hoa-editor-text`); block margins are explicit. */
const PROSE_CLASS = [
  'hoa-editor-text text-sm leading-[1.6] text-foreground',
  '[&_blockquote]:m-0 [&_blockquote]:mb-2 [&_blockquote]:border-l-[3px] [&_blockquote]:border-border [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground',
  '[&_code]:rounded-sm [&_code]:bg-muted [&_code]:px-1 [&_code]:py-px [&_code]:font-mono [&_code]:text-[0.85em]',
  '[&_:is(h1,h2,h3,h4,h5,h6)]:mt-3 [&_:is(h1,h2,h3,h4,h5,h6)]:mb-2 [&_:is(h1,h2,h3,h4,h5,h6)]:font-semibold [&_:is(h1,h2,h3,h4,h5,h6):first-of-type]:mt-0',
  '[&_h1]:text-[1.75em] [&_h1]:leading-[1.3] [&_h2]:text-[1.25em] [&_h2]:leading-[1.4] [&_h3]:text-[1.125em] [&_h3]:leading-[1.45]',
  '[&_h4]:text-[1em] [&_h4]:leading-normal [&_h5]:text-[0.875em] [&_h5]:leading-normal [&_h5]:font-medium [&_h6]:text-[0.8125em] [&_h6]:leading-normal [&_h6]:font-medium',
  '[&_hr]:my-3 [&_hr]:border-border',
  '[&_ol]:m-0 [&_ol]:mb-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:m-0 [&_ul]:mb-2 [&_ul]:list-disc [&_ul]:pl-5',
  '[&_p]:m-0 [&_p]:mb-2 [&_p:last-child]:mb-0',
  '[&_pre]:mb-2 [&_pre]:overflow-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-3 [&_pre]:text-[0.875em] [&_pre]:leading-normal',
  '[&_pre_code]:block [&_pre_code]:rounded-none [&_pre_code]:bg-transparent! [&_pre_code]:p-0! [&_pre_code]:text-[inherit]',
  '[&_table]:mb-2 [&_table]:border-collapse [&_td]:border [&_td]:border-border [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-border [&_th]:px-2 [&_th]:py-1',
].join(' ');

/** One top-level block; memoized by its text, so a settled block is parsed once however long the message grows. */
export const MarkdownBlock: FC<{ readonly text: string }> = memo(({ text }) => (
  <Markdown components={markdownComponents} remarkPlugins={remarkPlugins} skipHtml urlTransform={chatLinkUrlTransform}>
    {text}
  </Markdown>
));
MarkdownBlock.displayName = 'MarkdownBlock';

/**
 * TanStack Markdown, configured once: `streamingMarkdownExtension` drops empty trailing blocks while text grows and
 * `autolinksExtension` links bare `http(s)://` and `<https://…>` (`www.` and email stay literal). Frontmatter is off so
 * a reply opening with `---` loses no lines, and heading ids are off so DOM ids stay unique across messages. Raw HTML
 * (`allowHtml` unset) renders as inert literal text.
 */
export const tanstackOptions = {
  components: markdownComponents,
  extensions: [streamingMarkdownExtension(), autolinksExtension()],
  frontmatter: false,
  headingIds: false,
  urlTransform: tanstackChatLinkUrlTransform,
} satisfies MarkdownReactOptions;

/**
 * One top-level TanStack block, memoized by its serialized AST. A settled block is serialized identically on every
 * update, so React skips building and committing its elements; only the changed tail re-renders.
 */
const TanstackBlock: FC<{ readonly nodeKey: string; readonly node: BlockNode }> = memo(
  ({ node }) => renderBlockReact(node, tanstackOptions),
  (previous, next) => previous.nodeKey === next.nodeKey,
);
TanstackBlock.displayName = 'TanstackBlock';

/**
 * Re-parses the whole text on every update (ADR 0022 splits at the remark parser's block boundaries, which differ from
 * TanStack's: setext headings, indented code, lists), then renders each block of that single parse through a memo keyed
 * by the block's content. In a headless Chromium proxy (not a real host), a 64 KiB reply spent about 1.5 ms parsing
 * and about 16 ms building and committing elements, and memoizing settled blocks brought p95 from about 29 ms to 13 ms.
 * The issue #721 gate (p95 under 16 ms at 64 KiB in the desktop and VS Code webviews) is still unmeasured there; only if
 * it fails would TanStack-boundary block splitting be needed. Memoizing on the parsed node keeps reference links and
 * footnotes correct, since a block whose resolved content changes serializes differently.
 */
const TanstackChatMarkdown: FC<{ readonly text: string }> = ({ text }) => (
  <>
    {parseMarkdown(text, tanstackOptions).children.map((node, index) => (
      // oxlint-disable-next-line react/no-array-index-key -- blocks keep their position as text grows
      <TanstackBlock key={index} nodeKey={JSON.stringify(node)} node={node} />
    ))}
  </>
);

/**
 * Renders as the blocks of a single full parse (`\n` between top-level blocks, like the full render), re-parsing only
 * the open last block while the text grows. See `splitMarkdownBlocks` for when it falls back to one block.
 *
 * Text that never changes after mount (settled history, reloaded Sessions) renders as one block and is parsed once:
 * splitting is only paid for once the text grows, which is what streaming does.
 */
const DefaultChatMarkdown: FC<{ className?: string; prepared: string }> = ({ className, prepared }) => {
  // `mounted` is the text this component first rendered; `kept` stays unset until the text changes.
  const [state, setState] = useState<{ readonly kept?: BlockSplit; readonly mounted: string }>({ mounted: prepared });
  const { kept, mounted } = state;
  // Derived state: when the text changed, extend the kept split (React re-renders this component before committing).
  const split =
    kept === undefined && prepared === mounted
      ? undefined
      : kept?.text === prepared
        ? kept
        : splitMarkdownBlocks(prepared, kept);
  if (split !== undefined && split !== kept) {
    setState({ kept: split, mounted });
  }
  const blocks = split === undefined || split.whole ? [prepared] : [...split.settled, split.tail];
  return (
    <div className={cn(PROSE_CLASS, className)}>
      {blocks.map((block, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- blocks only ever append; an index is their identity
        <Fragment key={index}>
          {index === 0 ? null : '\n'}
          <MarkdownBlock text={block} />
        </Fragment>
      ))}
    </div>
  );
};

/**
 * Chat Markdown for transcript text, drawn by the Chat Markdown Renderer chosen in Settings (read live, so switching
 * re-renders every open transcript). Context stripping, link handling and prose styling are shared by both renderers.
 * A full reparse per update is the TanStack streaming strategy: block splitting would need TanStack's own boundaries.
 */
export const ChatMarkdown: FC<{ className?: string; text: string }> = ({ className, text }) => {
  const renderer = useAtomValue(chatMarkdownRendererModeAtom);
  const prepared = prepareChatMarkdownText(text);
  return renderer === 'tanstack' ? (
    <div className={cn(PROSE_CLASS, className)}>
      <TanstackChatMarkdown text={prepared} />
    </div>
  ) : (
    <DefaultChatMarkdown className={className} prepared={prepared} />
  );
};
