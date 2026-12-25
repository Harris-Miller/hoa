import { useAtomMount, useAtomValue } from '@effect/atom-react';
import type { FC } from 'react';

import { hubAtom, maintainHubBindAtom } from '../atoms/boundHarnessAtoms.ts';
import { hubAvailabilityAtom } from '../atoms/hub.atoms.ts';
import { requestHubRetry } from '../host/hubConnection.ts';
import { HubUnavailableDialogView } from './gateDialogViews.tsx';

/**
 * Connects to the hub for the app's lifetime. The hub owns HOA's state (Projects, Tracked sessions, Pins, Workstreams), so
 * HOA does not work without it: while it is unavailable a blocking "HOA state unavailable" screen names the specific
 * reason (Node missing or too old, the port taken, a startup code, a connect failure) and offers Retry. There is no offline
 * cache and no read-only fallback; the screen goes away by itself once the hub is reachable.
 */
export const HubMount: FC = () => {
  useAtomMount(hubAtom);
  useAtomMount(maintainHubBindAtom);
  const availability = useAtomValue(hubAvailabilityAtom);
  if (availability._tag !== 'unavailable') {
    return null;
  }
  return <HubUnavailableDialogView onRetry={requestHubRetry} reason={availability.reason} />;
};
