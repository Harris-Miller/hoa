import { X } from 'lucide-react';
import type { FC } from 'react';

import { Button } from '#ui/button';
import { cn } from '#ui/hoa/cn';

import type { ChatLinkProps } from '../useChatLinkProps.ts';

/** One composer image thumbnail; `linkProps` makes it clickable (open in the Host editor or a lightbox). */
export const AttachmentTileView: FC<{
  readonly disabled: boolean;
  readonly linkProps?: ChatLinkProps;
  readonly name: string;
  readonly onRemove: () => void;
  readonly previewDataUrl: string;
}> = ({ disabled, linkProps, name, onRemove, previewDataUrl }) => (
  <div
    {...linkProps}
    className={cn('group/tile relative size-14 shrink-0 overflow-hidden rounded-md', linkProps && 'cursor-pointer')}
  >
    <img alt={name} className="block size-full object-cover" src={previewDataUrl} />
    {/* Shown on hover and whenever it has keyboard focus, so it is reachable without a pointer. */}
    <Button
      aria-label={`Remove ${name}`}
      className="absolute top-0.5 right-0.5 bg-background/80 text-foreground opacity-0 hover:bg-background focus-visible:opacity-100 group-hover/tile:opacity-100"
      disabled={disabled}
      onClick={event => {
        event.stopPropagation();
        onRemove();
      }}
      onKeyDown={event => {
        event.stopPropagation();
      }}
      size="icon-xs"
      variant="ghost"
    >
      <X aria-hidden />
    </Button>
  </div>
);
