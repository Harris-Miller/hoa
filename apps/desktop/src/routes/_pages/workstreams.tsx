import { createFileRoute } from '@tanstack/react-router';

import { WorkstreamsRoute } from '../../components/workstreamsPage/WorkstreamsRoute.tsx';

export const Route = createFileRoute('/_pages/workstreams')({
  component: WorkstreamsRoute,
});
