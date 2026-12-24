import type { ElicitationContent } from '@lib/effect-acp';
import type { ElicitationSummary } from '@lib/orchestration/harness/sessionUpdateReducer';
import { useEffect, useRef } from 'react';
import type { FC, KeyboardEvent } from 'react';

import { Button } from '#ui/button';

import { openChatLink } from '../../../host/openChatLink.ts';
import { hostRunPromise } from '../../../hostRuntime.ts';
import { isOpenableUrl } from './isOpenableUrl.ts';
import { PendingCardShell } from './PendingCardShell.tsx';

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
    <PendingCardShell
      agentTitle={agentTitle}
      message={message}
      onCancel={onCancel}
      onKeyDown={onKeyDown}
      ref={ref}
      tabIndex={-1}
    >
      <code className="w-full font-mono text-xs wrap-anywhere">{url}</code>
      <div className="flex flex-wrap items-center gap-2">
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
      </div>
    </PendingCardShell>
  );
};
