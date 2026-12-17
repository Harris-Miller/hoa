import Box from '@mui/material/Box';
import type { SxProps, Theme } from '@mui/material/styles';
import { cn } from 'cn';
import type { FC, ReactNode } from 'react';
import type { Components } from 'react-markdown';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

import { chatLinkUrlTransform } from '../../../../host/openChatLink.ts';
import { FONT_FAMILY_MONO } from '../../../../theme/tokens.ts';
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

const baseSx = {
  '& blockquote': {
    borderColor: 'divider',
    borderLeft: 3,
    color: 'text.secondary',
    m: 0,
    mb: 1,
    pl: 1.5,
  },
  '& code': {
    bgcolor: 'action.hover',
    borderRadius: 0.5,
    fontFamily: FONT_FAMILY_MONO,
    fontSize: '0.85em',
    px: 0.5,
    py: 0.125,
  },
  '& h1': { fontSize: '1.75em', lineHeight: 1.3 },
  '& h1, & h2, & h3, & h4, & h5, & h6': {
    '&:first-of-type': { mt: 0 },
    fontWeight: 600,
    mb: 1,
    mt: 1.5,
  },
  '& h2': { fontSize: '1.25em', lineHeight: 1.4 },
  '& h3': { fontSize: '1.125em', lineHeight: 1.45 },
  '& h4': { fontSize: '1em', lineHeight: 1.5 },
  '& h5': { fontSize: '0.875em', fontWeight: 500, lineHeight: 1.5 },
  '& h6': { fontSize: '0.8125em', fontWeight: 500, lineHeight: 1.5 },
  '& hr': { borderColor: 'divider', my: 1.5 },
  '& ol, & ul': { m: 0, mb: 1, pl: 2.5 },
  '& p': { '&:last-child': { mb: 0 }, m: 0, mb: 1 },
  '& pre': {
    '& code': {
      bgcolor: 'transparent',
      borderRadius: 0,
      display: 'block',
      fontSize: 'inherit',
      p: 0,
    },
    bgcolor: 'action.hover',
    borderRadius: 1,
    fontSize: '0.875em',
    lineHeight: 1.5,
    mb: 1,
    overflow: 'auto',
    p: 1.5,
  },
  '& table': { borderCollapse: 'collapse', mb: 1 },
  '& th, & td': { border: 1, borderColor: 'divider', px: 1, py: 0.5 },
  color: 'text.primary',
  typography: 'body1',
  fontSize: 18,
  '@media (min-width: 48rem), print': { fontSize: 16 },
  lineHeight: 1.75,
};

export const ChatMarkdown: FC<{ className?: string; sx?: SxProps<Theme>; text: string }> = ({
  className,
  sx,
  text,
}) => (
  <Box className={className} sx={[baseSx, sx] as SxProps<Theme>}>
    <Markdown
      components={markdownComponents}
      remarkPlugins={remarkPlugins}
      skipHtml
      urlTransform={chatLinkUrlTransform}
    >
      {prepareChatMarkdownText(text)}
    </Markdown>
  </Box>
);
