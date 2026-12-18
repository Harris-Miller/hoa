import { FileText } from 'lucide-react';
import type { FC } from 'react';

import { cn } from '#ui/hoa/cn';
import { Tooltip, TooltipContent, TooltipTrigger } from '#ui/tooltip';

import type { ChatLinkProps } from '../useChatLinkProps.ts';

/** Plan file of a Claude `ExitPlanMode` call; a link where the host can open files (`linkProps`), plain text otherwise. */
export const PlanFileBannerView: FC<{ readonly linkProps?: ChatLinkProps; readonly path: string }> = ({
  linkProps,
  path,
}) => (
  <div className="flex min-w-0 items-center gap-1.5">
    <FileText aria-hidden className="size-3.5 shrink-0" />
    <span className="font-semibold">Plan file</span>
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            {...linkProps}
            className={cn(
              'min-w-0 truncate text-left select-text [direction:rtl]',
              linkProps === undefined ? 'cursor-text' : 'cursor-pointer underline',
            )}
          />
        }
      >
        {/* LRM keeps the leading "/" from being reordered by rtl ellipsis-at-start */}
        {`\u200E${path}`}
      </TooltipTrigger>
      <TooltipContent>{path}</TooltipContent>
    </Tooltip>
  </div>
);
