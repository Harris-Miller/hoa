import type { FC } from 'react';

import { Button } from '#ui/button';

import type { AgentLaunchTarget } from '../../../host/agentLaunchTarget.ts';
import type { HandoffLineageRef, HandoffLinkDirection, HandoffLinkSurface } from '../../../host/handoffLineage.ts';
import { DEFAULT_SESSION_TITLE } from '../../sessionHistory/sessionRowMeta.ts';
import { useOpenHandoffLineageLink } from './useOpenHandoffLineageLink.ts';

/** Where a lineage link points; `title` is `undefined` when the session is gone from History. */
export type LineageTarget = {
  readonly available: boolean;
  readonly launchTarget: AgentLaunchTarget;
  readonly sessionId: string;
  readonly title: string | undefined;
};

export const refTarget = (ref: HandoffLineageRef): LineageTarget => ({
  available: ref.entry !== undefined,
  launchTarget: ref.launchTarget,
  sessionId: ref.sessionId,
  title: ref.entry?.title,
});

export const UNAVAILABLE_SESSION_LABEL = 'Unavailable session';

export const lineageTitle = (target: LineageTarget): string =>
  target.available ? (target.title ?? DEFAULT_SESSION_TITLE) : UNAVAILABLE_SESSION_LABEL;

/** A link to another session of the lineage; a session no longer in History is muted text, not a link. */
export const HandoffLineageLink: FC<{
  readonly direction: HandoffLinkDirection;
  readonly onClientError: (error: unknown) => void;
  readonly surface: HandoffLinkSurface;
  readonly target: LineageTarget;
}> = ({ direction, onClientError, surface, target }) => {
  const open = useOpenHandoffLineageLink(onClientError);
  if (!target.available) {
    return <span className="text-sm text-muted-foreground/60 italic">{UNAVAILABLE_SESSION_LABEL}</span>;
  }
  return (
    <Button
      className="h-auto p-0 text-sm"
      onClick={() => {
        open({ direction, launchTarget: target.launchTarget, sessionId: target.sessionId, surface });
      }}
      variant="link"
    >
      {lineageTitle(target)}
    </Button>
  );
};
