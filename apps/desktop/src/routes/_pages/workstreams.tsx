import { useAtomValue } from '@effect/atom-react';
import { userSettingsLoadedAtom, workstreamsEnabledAtom } from '@lib/ui';
import { createFileRoute, Navigate } from '@tanstack/react-router';
import type { FC } from 'react';

import { WorkstreamsPage } from '../../components/workstreamsPage/WorkstreamsPage.tsx';

const Workstreams: FC = () => {
  const enabled = useAtomValue(workstreamsEnabledAtom);
  const loaded = useAtomValue(userSettingsLoadedAtom);

  // Experimental: Workstreams off → this page does not exist; go back to the Sessions Page.
  if (loaded && !enabled) return <Navigate replace to="/" />;
  return <WorkstreamsPage />;
};

export const Route = createFileRoute('/_pages/workstreams')({
  component: Workstreams,
});
