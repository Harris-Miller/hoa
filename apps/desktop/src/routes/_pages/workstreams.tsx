import { useAtomValue } from '@effect/atom-react';
import { userSettingsLoadedAtom, workstreamsAvailableAtom } from '@lib/ui';
import { createFileRoute, Navigate } from '@tanstack/react-router';
import type { FC } from 'react';

import { WorkstreamsPage } from '../../components/workstreamsPage/WorkstreamsPage.tsx';

const Workstreams: FC = () => {
  const enabled = useAtomValue(workstreamsAvailableAtom);
  const loaded = useAtomValue(userSettingsLoadedAtom);

  // Not available (flag off, no Project-less owned session) → this page does not exist; go back to the Sessions Page.
  if (loaded && !enabled) return <Navigate replace to="/" />;
  return <WorkstreamsPage />;
};

export const Route = createFileRoute('/_pages/workstreams')({
  component: Workstreams,
});
