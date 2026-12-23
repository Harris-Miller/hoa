import { cn } from 'cn';
import type { FC, ReactNode } from 'react';

import { useChatLinkProps } from '../../useChatLinkProps.ts';

/** Look like a link; never emit a real <a href> (Tauri navigates absolute paths and breaks the shell). */
export const MarkdownLink: FC<{ children?: ReactNode; href?: string }> = ({ children, href = '' }) => {
  const linkProps = useChatLinkProps(href);
  return (
    <span className={cn('text-primary underline', linkProps && 'cursor-pointer')} {...linkProps}>
      {children}
    </span>
  );
};
