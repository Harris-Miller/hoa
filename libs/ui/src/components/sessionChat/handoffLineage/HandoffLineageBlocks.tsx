import { useAtomValue } from '@effect/atom-react';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import { HANDOFF_MODE_DEFINITIONS } from '@lib/orchestration/harness/handoffMode';
import type { FC, ReactNode } from 'react';

import { Badge } from '#ui/badge';
import { Button } from '#ui/button';

import { handoffLineageAtom, handoffLineageKey } from '../../../atoms/handoffLineage.atoms.ts';
import { HandoffLineageLink } from './HandoffLineageLink.tsx';
import { refTarget } from './lineageTarget.ts';
import { useOpenHandoffLineageLink } from './useOpenHandoffLineageLink.ts';

const Block: FC<{ readonly children: ReactNode; readonly label: string }> = ({ children, label }) => (
  <li className="block px-2 py-1">
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-dashed border-border px-3 py-1.5">
      <span className="text-sm text-muted-foreground">{label}</span>
      {children}
    </div>
  </li>
);

const ModeChip: FC<{ readonly mode: keyof typeof HANDOFF_MODE_DEFINITIONS }> = ({ mode }) => (
  <Badge variant="outline">{HANDOFF_MODE_DEFINITIONS[mode].label}</Badge>
);

/** First item of a Handoff target's transcript: the session it continues from. */
export const HandoffContinuesFromBlock: FC<{
  readonly launchTarget: AgentLaunchTarget;
  readonly onClientError: (error: unknown) => void;
  readonly sessionId: string;
}> = ({ launchTarget, onClientError, sessionId }) => {
  const from = useAtomValue(handoffLineageAtom(handoffLineageKey(launchTarget, sessionId)))?.lineage.from;
  const open = useOpenHandoffLineageLink(onClientError);
  if (from === undefined) return null;
  const target = refTarget(from);
  return (
    <Block label="This session continues from">
      <HandoffLineageLink direction="from" onClientError={onClientError} surface="block" target={target} />
      <ModeChip mode={from.mode} />
      {target.available ? (
        <Button
          onClick={() => {
            open({
              direction: 'from',
              launchTarget: target.launchTarget,
              sessionId: target.sessionId,
              surface: 'block',
            });
          }}
          size="sm"
          variant="ghost"
        >
          Open
        </Button>
      ) : null}
    </Block>
  );
};

/** Under a source's "Handed off" marker: every Handoff target created from this session. */
export const HandoffContinuedInBlock: FC<{
  readonly launchTarget: AgentLaunchTarget;
  readonly onClientError: (error: unknown) => void;
  readonly sessionId: string;
}> = ({ launchTarget, onClientError, sessionId }) => {
  const to = useAtomValue(handoffLineageAtom(handoffLineageKey(launchTarget, sessionId)))?.lineage.to ?? [];
  if (to.length === 0) return null;
  return (
    <Block label="Continued in">
      {to.map(ref => (
        <span className="inline-flex items-center gap-1" key={`${ref.launchTarget}:${ref.sessionId}`}>
          <HandoffLineageLink direction="to" onClientError={onClientError} surface="block" target={refTarget(ref)} />
          <ModeChip mode={ref.mode} />
        </span>
      ))}
    </Block>
  );
};
