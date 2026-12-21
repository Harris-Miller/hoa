import { cn } from 'cn';
import type { FC, ReactNode } from 'react';
import type { Components } from 'react-markdown';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

import { chatLinkUrlTransform } from '../../../../host/openChatLink.ts';
import { useChatLinkProps } from '../../useChatLinkProps.ts';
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

/**
 * Prose scale from the Host-aware `--hoa-chat-font-size[-narrow]` variables (desktop: 16px on narrow panes, 14px from
 * 48rem and in print; VS Code: 14px, or the user's VS Code font size when matching its theme); block margins are explicit.
 */
const PROSE_CLASS = [
  'text-[length:var(--hoa-chat-font-size-narrow)] leading-[1.6] text-foreground min-[48rem]:text-[length:var(--hoa-chat-font-size)] print:text-[length:var(--hoa-chat-font-size)]',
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

export const ChatMarkdown: FC<{ className?: string; text: string }> = ({ className, text }) => (
  <div className={cn(PROSE_CLASS, className)}>
    <Markdown
      components={markdownComponents}
      remarkPlugins={remarkPlugins}
      skipHtml
      urlTransform={chatLinkUrlTransform}
    >
      {prepareChatMarkdownText(text)}
    </Markdown>
  </div>
);
