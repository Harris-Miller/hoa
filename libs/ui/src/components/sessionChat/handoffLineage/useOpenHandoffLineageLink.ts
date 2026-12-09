import { useAtomSet } from '@effect/atom-react';

import { openHandoffLineageLinkAtomFn } from '../../../atoms/boundHarnessAtoms.ts';
import type { AgentLaunchTarget } from '../../../host/agentLaunchTarget.ts';
import type { HandoffLinkDirection, HandoffLinkSurface } from '../../../host/handoffLineage.ts';

/** Opens the other session of a Handoff lineage link (counting the click); failures go to `onClientError`. */
export const useOpenHandoffLineageLink = (onClientError: (error: unknown) => void) => {
  const open = useAtomSet(openHandoffLineageLinkAtomFn, { mode: 'promise' });
  return (arg: {
    readonly direction: HandoffLinkDirection;
    readonly launchTarget: AgentLaunchTarget;
    readonly sessionId: string;
    readonly surface: HandoffLinkSurface;
  }): void => {
    open(arg).catch(onClientError);
  };
};
