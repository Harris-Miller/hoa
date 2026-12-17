import type { ElicitationContent } from '@lib/effect-acp';
import { XIcon } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { FC, KeyboardEvent } from 'react';

import { Button } from '#ui/button';
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from '#ui/item';

import { openChatLink } from '../../../host/openChatLink.ts';
import type { ElicitationSummary } from '../../../host/sessionUpdateReducer.ts';
import { hostRunPromise } from '../../../hostRuntime.ts';
import { isOpenableUrl } from './isOpenableUrl.ts';

export const PendingUrlElicitationCard: FC<{
  readonly agentTitle: string;
  readonly message: string;
  readonly onAccept: (content: ElicitationContent, summary: ElicitationSummary) => void;
  readonly onCancel: () => void;
  readonly onDecline: () => void;
  readonly url: string;
}> = ({ agentTitle, message, onAccept, onCancel, onDecline, url }) => {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') onCancel();
  };
  return (
    <Item className="bg-muted/30" onKeyDown={onKeyDown} ref={ref} size="sm" tabIndex={-1} variant="outline">
      <ItemContent>
        <ItemDescription className="line-clamp-none">{agentTitle} asks</ItemDescription>
        <ItemTitle className="line-clamp-none wrap-anywhere">{message}</ItemTitle>
      </ItemContent>
      <Button aria-label="Cancel" onClick={onCancel} size="icon-sm" variant="ghost">
        <XIcon />
      </Button>
      <code className="w-full font-mono text-xs wrap-anywhere">{url}</code>
      <ItemActions className="w-full flex-wrap">
        <Button
          disabled={!isOpenableUrl(url)}
          onClick={() => {
            hostRunPromise(openChatLink({ kind: 'url', url })).catch(() => undefined);
          }}
          size="sm"
          variant="outline"
        >
          Open link
        </Button>
        <Button
          onClick={() => {
            onAccept({}, { message, rows: [] });
          }}
          size="sm"
        >
          Done
        </Button>
        <Button onClick={onDecline} size="sm" variant="ghost">
          Decline
        </Button>
      </ItemActions>
    </Item>
  );
};
