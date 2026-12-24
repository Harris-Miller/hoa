import { autolinksExtension } from '@tanstack/markdown/extensions/autolinks';
import { streamingMarkdownExtension } from '@tanstack/markdown/extensions/streaming';
import type { MarkdownReactOptions } from '@tanstack/markdown/react';
import type { Components } from 'react-markdown';

import { tanstackChatLinkUrlTransform } from '../../../../host/openChatLink.ts';
import { MarkdownLink } from './MarkdownLink.tsx';

export const markdownComponents = { a: MarkdownLink } satisfies Components;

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
