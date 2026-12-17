import { useAtomValue } from '@effect/atom-react';
import { Archive, ChevronDown } from 'lucide-react';
import { Fragment } from 'react';
import type { FC } from 'react';

import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '#ui/breadcrumb';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '#ui/dropdown-menu';

import { handoffChainAtom, handoffLineageKey } from '../../../atoms/handoffLineage.atoms.ts';
import type { AgentLaunchTarget } from '../../../host/agentLaunchTarget.ts';
import type { HandoffChainNode } from '../../../host/handoffLineage.ts';
import { DEFAULT_SESSION_TITLE } from '../../sessionHistory/sessionRowMeta.ts';
import { UNAVAILABLE_SESSION_LABEL } from './HandoffLineageLink.tsx';
import { useOpenHandoffLineageLink } from './useOpenHandoffLineageLink.ts';

const labelOf = (node: HandoffChainNode) =>
  node.entry === undefined ? UNAVAILABLE_SESSION_LABEL : (node.entry.title ?? DEFAULT_SESSION_TITLE);

const sameNode = (a: HandoffChainNode, b: { readonly launchTarget: AgentLaunchTarget; readonly sessionId: string }) =>
  a.launchTarget === b.launchTarget && a.sessionId === b.sessionId;

export const HandoffLineageChain: FC<{
  readonly launchTarget: AgentLaunchTarget;
  readonly onClientError: (error: unknown) => void;
  readonly sessionId: string;
}> = ({ launchTarget, onClientError, sessionId }) => {
  const chain = useAtomValue(handoffChainAtom(handoffLineageKey(launchTarget, sessionId)));
  const open = useOpenHandoffLineageLink(onClientError);
  if (chain.length === 0) return null;
  const currentGroup = chain.findIndex(group => group.some(node => node.current));
  const path: (HandoffChainNode | undefined)[] = [];
  path[currentGroup] = chain[currentGroup]?.find(node => node.current);
  for (let index = currentGroup - 1; index >= 0; index -= 1) {
    const child = path[index + 1];
    const parent = child?.entry?.handoffFrom;
    path[index] =
      chain[index]?.find(node =>
        parent !== undefined
          ? sameNode(node, parent)
          : child !== undefined && node.entry?.handoffTo?.some(ref => sameNode(child, ref)) === true,
      ) ?? chain[index]?.[0];
  }

  return (
    <Breadcrumb aria-label="Handoff lineage" className="px-2 py-1">
      <BreadcrumbList className="m-0 list-none p-0">
        {chain.map((group, index) => {
          const node = path[index] ?? (group.length === 1 ? group[0] : undefined);
          const siblings = node === undefined ? group : group.filter(sibling => !sameNode(sibling, node));
          const direction = index < currentGroup ? 'from' : 'to';
          return (
            <Fragment key={group.map(item => `${item.launchTarget}:${item.sessionId}`).join(' ')}>
              {index === 0 ? null : <BreadcrumbSeparator />}
              <BreadcrumbItem>
                {node === undefined ? null : node.current ? (
                  <BreadcrumbPage>
                    {node.entry?.archived === true ? (
                      <Archive aria-label="Archived" className="mr-1 inline size-3" />
                    ) : null}
                    {labelOf(node)}
                  </BreadcrumbPage>
                ) : node.entry === undefined ? (
                  <span aria-disabled="true" className="italic">
                    {labelOf(node)}
                  </span>
                ) : (
                  <BreadcrumbLink
                    render={
                      <button
                        aria-label={`${node.entry.archived === true ? 'Archived ' : ''}${labelOf(node)}`}
                        className="cursor-pointer border-0 bg-transparent p-0 text-inherit"
                        type="button"
                      />
                    }
                    onClick={() => {
                      open({ direction, launchTarget: node.launchTarget, sessionId: node.sessionId, surface: 'chain' });
                    }}
                  >
                    {node.entry.archived === true ? (
                      <Archive aria-label="Archived" className="mr-1 inline size-3" />
                    ) : null}
                    {labelOf(node)}
                  </BreadcrumbLink>
                )}
                {siblings.length === 0 ? null : (
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      aria-label={node === undefined ? 'Show continued sessions' : `Show branches for ${labelOf(node)}`}
                      className="inline-flex cursor-pointer items-center border-0 bg-transparent p-0 text-muted-foreground hover:text-foreground"
                    >
                      {node === undefined ? 'Continued sessions' : null}
                      <ChevronDown aria-hidden className="size-4" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent>
                      {siblings.map(sibling => (
                        <DropdownMenuItem
                          disabled={sibling.entry === undefined}
                          key={`${sibling.launchTarget}:${sibling.sessionId}`}
                          onClick={() => {
                            open({
                              direction,
                              launchTarget: sibling.launchTarget,
                              sessionId: sibling.sessionId,
                              surface: 'chain',
                            });
                          }}
                        >
                          {sibling.entry?.archived === true ? <Archive aria-label="Archived" /> : null}
                          {labelOf(sibling)}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </BreadcrumbItem>
            </Fragment>
          );
        })}
      </BreadcrumbList>
    </Breadcrumb>
  );
};
