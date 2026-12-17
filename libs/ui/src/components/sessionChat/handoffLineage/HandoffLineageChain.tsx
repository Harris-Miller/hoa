import { useAtomValue } from '@effect/atom-react';
import { Archive } from 'lucide-react';
import type { FC } from 'react';

import { Badge, badgeVariants } from '#ui/badge';
import { cn } from '#ui/hoa/cn';
import { Tooltip, TooltipContent, TooltipTrigger } from '#ui/tooltip';

import { handoffChainAtom, handoffLineageKey } from '../../../atoms/handoffLineage.atoms.ts';
import type { AgentLaunchTarget } from '../../../host/agentLaunchTarget.ts';
import type { HandoffChainNode } from '../../../host/handoffLineage.ts';
import { DEFAULT_SESSION_TITLE } from '../../sessionHistory/sessionRowMeta.ts';
import { UNAVAILABLE_SESSION_LABEL } from './HandoffLineageLink.tsx';
import { useOpenHandoffLineageLink } from './useOpenHandoffLineageLink.ts';

const CURRENT_CLASS = 'bg-primary text-primary-foreground';
const OPEN_CLASS = 'cursor-pointer hover:bg-muted';

const ChainChip: FC<{
  readonly direction: 'from' | 'to';
  readonly node: HandoffChainNode;
  readonly onClientError: (error: unknown) => void;
}> = ({ direction, node, onClientError }) => {
  const open = useOpenHandoffLineageLink(onClientError);
  if (node.entry === undefined) {
    return (
      <Badge aria-disabled className="italic opacity-50" variant="outline">
        {UNAVAILABLE_SESSION_LABEL}
      </Badge>
    );
  }
  const label = node.entry.title ?? DEFAULT_SESSION_TITLE;
  const openNode = () => {
    open({ direction, launchTarget: node.launchTarget, sessionId: node.sessionId, surface: 'chain' });
  };
  if (node.entry.archived === true) {
    // Archived sessions collapse to an icon-only pill; the title is on hover and in the accessible name.
    const icon = <Archive aria-hidden className="size-3" />;
    return (
      <Tooltip>
        {node.current ? (
          <TooltipTrigger
            aria-current="true"
            aria-label={label}
            className={cn(badgeVariants(), CURRENT_CLASS)}
            render={<span />}
          >
            {icon}
          </TooltipTrigger>
        ) : (
          <TooltipTrigger
            aria-label={label}
            className={cn(badgeVariants({ variant: 'outline' }), OPEN_CLASS)}
            onClick={openNode}
            render={<button aria-label={label} type="button" />}
          >
            {icon}
          </TooltipTrigger>
        )}
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
    );
  }
  return node.current ? (
    <Badge aria-current="true" className={CURRENT_CLASS}>
      {label}
    </Badge>
  ) : (
    <button className={cn(badgeVariants({ variant: 'outline' }), OPEN_CLASS)} onClick={openNode} type="button">
      {label}
    </button>
  );
};

/**
 * The **Handoff lineage** chain of the selected session, e.g. `S ▸ [T1 · T2]`: every sibling target is a chip, the
 * current session highlighted, a session gone from History muted. Wraps to show them all; nothing without lineage.
 */
export const HandoffLineageChain: FC<{
  readonly launchTarget: AgentLaunchTarget;
  readonly onClientError: (error: unknown) => void;
  readonly sessionId: string;
}> = ({ launchTarget, onClientError, sessionId }) => {
  const chain = useAtomValue(handoffChainAtom(handoffLineageKey(launchTarget, sessionId)));
  if (chain.length === 0) return null;
  const currentGroup = chain.findIndex(group => group.some(node => node.current));
  return (
    <nav aria-label="Handoff lineage" className="flex flex-wrap items-center gap-1 px-2 py-1">
      {chain.map((group, index) => (
        <div
          className="flex flex-wrap items-center gap-1"
          key={group.map(node => `${node.launchTarget}:${node.sessionId}`).join(' ')}
        >
          {index === 0 ? null : <span className="text-sm text-muted-foreground">▸</span>}
          {group.map(node => (
            <ChainChip
              direction={index < currentGroup ? 'from' : 'to'}
              key={`${node.launchTarget}:${node.sessionId}`}
              node={node}
              onClientError={onClientError}
            />
          ))}
        </div>
      ))}
    </nav>
  );
};
