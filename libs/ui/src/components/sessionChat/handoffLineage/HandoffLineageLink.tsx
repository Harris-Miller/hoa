import { useAtomSet } from '@effect/atom-react';
import ButtonBase from '@mui/material/ButtonBase';
import Typography from '@mui/material/Typography';
import type { FC } from 'react';

import { openHandoffLineageLinkAtomFn } from '../../../atoms/boundHarnessAtoms.ts';
import type { AgentLaunchTarget } from '../../../host/agentLaunchTarget.ts';
import { DEFAULT_SESSION_TITLE } from '../../sessionHistory/sessionRowMeta.ts';

export type LineageSurface = 'block' | 'chain' | 'marker';

/** Where a lineage link points; `title` is `undefined` when the session is gone from History. */
export type LineageTarget = {
  readonly available: boolean;
  readonly launchTarget: AgentLaunchTarget;
  readonly sessionId: string;
  readonly title: string | undefined;
};

export const UNAVAILABLE_SESSION_LABEL = 'Unavailable session';

export const lineageTitle = (target: LineageTarget): string =>
  target.available ? (target.title ?? DEFAULT_SESSION_TITLE) : UNAVAILABLE_SESSION_LABEL;

/** A link to another session of the lineage; a session no longer in History is muted text, not a link. */
export const HandoffLineageLink: FC<{
  readonly direction: 'from' | 'to';
  readonly onClientError: (error: unknown) => void;
  readonly surface: LineageSurface;
  readonly target: LineageTarget;
}> = ({ direction, onClientError, surface, target }) => {
  const open = useAtomSet(openHandoffLineageLinkAtomFn, { mode: 'promise' });
  if (!target.available) {
    return (
      <Typography color="text.disabled" component="span" sx={{ fontStyle: 'italic' }} variant="body2">
        {UNAVAILABLE_SESSION_LABEL}
      </Typography>
    );
  }
  return (
    <ButtonBase
      onClick={() => {
        open({ direction, launchTarget: target.launchTarget, sessionId: target.sessionId, surface }).catch(
          onClientError,
        );
      }}
      sx={{ color: 'primary.main', textDecoration: 'underline', typography: 'body2' }}
    >
      {lineageTitle(target)}
    </ButtonBase>
  );
};
