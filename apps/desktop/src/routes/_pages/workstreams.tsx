import { useAtomValue } from '@effect/atom-react';
import { ownedSessionKeysAtom, userSettingsLoadedAtom, workstreamsAvailableAtom, workstreamsLoadedAtom } from '@lib/ui';
import { createFileRoute, Navigate } from '@tanstack/react-router';
import type { FC } from 'react';

import { WorkstreamsPage } from '../../components/workstreamsPage/WorkstreamsPage.tsx';

const Workstreams: FC = () => {
  const available = useAtomValue(workstreamsAvailableAtom);
  const settingsLoaded = useAtomValue(userSettingsLoadedAtom);
  const workstreamsLoaded = useAtomValue(workstreamsLoadedAtom);
  const owns = useAtomValue(ownedSessionKeysAtom).size > 0;

  // Not available (flag off, no Project-less owned session) → this page does not exist; go back to the Sessions Page.
  // Availability reads Session History, which loads after a refresh, so while Workstreams own sessions the page stays put.
  if (settingsLoaded && workstreamsLoaded && !owns && !available) return <Navigate replace to="/" />;
  return <WorkstreamsPage />;
};

export const Route = createFileRoute('/_pages/workstreams')({
  component: Workstreams,
});
